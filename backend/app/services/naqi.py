"""Pure, deterministic Indian National Air Quality Index (CPCB NAQI) engine.

No network I/O, no forecast substitution, and no LLMs.

Official CPCB NAQI (2014, 'About National Air Quality Index') methodology vs. engineering handling:
1. Official CPCB breakpoint intervals & interpolation (0-400 across Good..Very Poor):
   Uses the published CPCB stepped breakpoint intervals directly, e.g. for PM2.5:
   Good (0-30 -> 0-50), Satisfactory (31-60 -> 51-100), Moderate (61-90 -> 101-200),
   Poor (91-120 -> 201-300), Very Poor (121-250 -> 301-400), applying
   I_p = ((I_Hi - I_Lo) / (BP_Hi - BP_Lo)) * (C - BP_Lo) + I_Lo with half-up
   integer rounding. This reproduces CPCB's worked PM2.5 examples:
   31 -> 51, 45 -> 75, 58 -> 97, 60 -> 100.
2. Engineering handling for inter-bracket decimal gaps (e.g., PM2.5 in (30, 31)):
   Because printed CPCB tables step by 1 ug/m3 (or 0.1 for CO/Pb), continuous
   readings strictly between adjacent brackets (e.g., 30.4 ug/m3) are interpolated
   linearly across the gap (30..31 -> 50..51) so no valid reading is dropped.
3. Open-ended Severe category (> BP_400, e.g., PM2.5 > 250, PM10 > 430):
   CPCB publishes Severe (401-500) as open-ended ('250+', '430+', etc.) without
   an official upper concentration bound for AQI=500. Rather than fabricating an
   unverified upper concentration breakpoint, this engine retains the measured
   concentration, sets category='Severe' and exceeds_severe_threshold=True, and
   withholds an exact numeric sub_index / aqi (None).
4. Fail-closed data sufficiency:
   Callers must explicitly set coverage_verified=True and supply valid_hours_count
   in 16..24 with the prescribed averaging period (24h; 8h for CO and O3).
"""

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
import math

from app.schemas.aqi import (
    IndianNaqiResult,
    NaqiCategory,
    NaqiPollutantInput,
    PollutantSubIndexResult,
)

MIN_VALID_HOURS = 16
MAX_HOURS_IN_DAY = 24
MIN_POLLUTANTS_REQUIRED = 3
REQUIRED_PARTICULATES = frozenset({"pm2_5", "pm10"})

METHODOLOGY_NOTES: list[str] = [
    "Official CPCB stepped breakpoints (Good through Very Poor, AQI 0-400) with half-up integer rounding.",
    "Engineering assumption: decimal readings in printed inter-bracket gaps (e.g., 30 < PM2.5 < 31) interpolate linearly across the adjacent boundary.",
    "Severe (>BP_400) intervals are open-ended in official CPCB tables; category='Severe' and concentration are retained while exact numeric AQI is withheld.",
    "Official CPCB NAQI requires explicit coverage verification (>=16 valid hours) and >=3 valid pollutants including PM2.5 or PM10.",
]


@dataclass(frozen=True)
class PollutantSpec:
    canonical_name: str
    required_unit: str
    accepted_units: frozenset[str]
    averaging_period_hours: int
    # Tuple of (bp_low, bp_high, aqi_low, aqi_high) for Good .. Very Poor (0-400)
    breakpoints: tuple[tuple[float, float, int, int], ...]
    severe_lower_threshold: float


_UGM3_UNITS = frozenset({"µg/m³", "μg/m³", "ug/m3"})
_MGM3_UNITS = frozenset({"mg/m³", "mg/m3"})

NAQI_SPECS: dict[str, PollutantSpec] = {
    "pm10": PollutantSpec(
        canonical_name="pm10",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 50.0, 0, 50),
            (51.0, 100.0, 51, 100),
            (101.0, 250.0, 101, 200),
            (251.0, 350.0, 201, 300),
            (351.0, 430.0, 301, 400),
        ),
        severe_lower_threshold=430.0,
    ),
    "pm2_5": PollutantSpec(
        canonical_name="pm2_5",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 30.0, 0, 50),
            (31.0, 60.0, 51, 100),
            (61.0, 90.0, 101, 200),
            (91.0, 120.0, 201, 300),
            (121.0, 250.0, 301, 400),
        ),
        severe_lower_threshold=250.0,
    ),
    "no2": PollutantSpec(
        canonical_name="no2",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 40.0, 0, 50),
            (41.0, 80.0, 51, 100),
            (81.0, 180.0, 101, 200),
            (181.0, 280.0, 201, 300),
            (281.0, 400.0, 301, 400),
        ),
        severe_lower_threshold=400.0,
    ),
    "o3": PollutantSpec(
        canonical_name="o3",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=8,
        breakpoints=(
            (0.0, 50.0, 0, 50),
            (51.0, 100.0, 51, 100),
            (101.0, 168.0, 101, 200),
            (169.0, 208.0, 201, 300),
            (209.0, 748.0, 301, 400),
        ),
        severe_lower_threshold=748.0,
    ),
    "co": PollutantSpec(
        canonical_name="co",
        required_unit="mg/m³",
        accepted_units=_MGM3_UNITS,
        averaging_period_hours=8,
        breakpoints=(
            (0.0, 1.0, 0, 50),
            (1.1, 2.0, 51, 100),
            (2.1, 10.0, 101, 200),
            (10.1, 17.0, 201, 300),
            (17.1, 34.0, 301, 400),
        ),
        severe_lower_threshold=34.0,
    ),
    "so2": PollutantSpec(
        canonical_name="so2",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 40.0, 0, 50),
            (41.0, 80.0, 51, 100),
            (81.0, 380.0, 101, 200),
            (381.0, 800.0, 201, 300),
            (801.0, 1600.0, 301, 400),
        ),
        severe_lower_threshold=1600.0,
    ),
    "nh3": PollutantSpec(
        canonical_name="nh3",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 200.0, 0, 50),
            (201.0, 400.0, 51, 100),
            (401.0, 800.0, 101, 200),
            (801.0, 1200.0, 201, 300),
            (1201.0, 1800.0, 301, 400),
        ),
        severe_lower_threshold=1800.0,
    ),
    "pb": PollutantSpec(
        canonical_name="pb",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 0.5, 0, 50),
            (0.6, 1.0, 51, 100),
            (1.1, 2.0, 101, 200),
            (2.1, 3.0, 201, 300),
            (3.1, 3.5, 301, 400),
        ),
        severe_lower_threshold=3.5,
    ),
}

POLLUTANT_EVAL_ORDER: tuple[str, ...] = (
    "pm2_5",
    "pm10",
    "no2",
    "o3",
    "co",
    "so2",
    "nh3",
    "pb",
)


def categorize_naqi(aqi_value: int) -> NaqiCategory:
    """Map an integer Indian NAQI score (0-500) to its official category."""
    if aqi_value <= 50:
        return "Good"
    if aqi_value <= 100:
        return "Satisfactory"
    if aqi_value <= 200:
        return "Moderate"
    if aqi_value <= 300:
        return "Poor"
    if aqi_value <= 400:
        return "Very Poor"
    return "Severe"


def _round_half_up(value: float) -> int:
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _interpolate_sub_index(
    spec: PollutantSpec, concentration: float
) -> tuple[int | None, float | None, NaqiCategory, bool]:
    """Interpolate concentration onto official CPCB brackets (0-400), withholding Severe >BP_400."""
    if concentration > spec.severe_lower_threshold:
        return None, None, "Severe", True

    for idx, (bp_lo, bp_hi, i_lo, i_hi) in enumerate(spec.breakpoints):
        if concentration < bp_lo and idx > 0:
            # Decimal reading inside printed inter-bracket gap (e.g., 30 < C < 31)
            prev_bp_hi = spec.breakpoints[idx - 1][1]
            prev_i_hi = spec.breakpoints[idx - 1][3]
            raw = ((i_lo - prev_i_hi) / (bp_lo - prev_bp_hi)) * (concentration - prev_bp_hi) + prev_i_hi
            rounded = _round_half_up(raw)
            return rounded, round(raw, 2), categorize_naqi(rounded), False

        if bp_lo <= concentration <= bp_hi:
            raw = ((i_hi - i_lo) / (bp_hi - bp_lo)) * (concentration - bp_lo) + i_lo
            rounded = _round_half_up(raw)
            return rounded, round(raw, 2), categorize_naqi(rounded), False

    return None, None, "Severe", True


def evaluate_pollutant_sub_index(item: NaqiPollutantInput) -> PollutantSubIndexResult:
    """Validate eligibility and compute the Indian CPCB sub-index for a single pollutant."""
    key = item.pollutant.strip().lower()
    spec = NAQI_SPECS.get(key)
    if spec is None:
        return PollutantSubIndexResult(
            pollutant=key,
            status="invalid_value",
            classification=item.classification,
            concentration=item.value,
            unit=item.unit,
            reason=f"Pollutant '{item.pollutant}' is not part of the 8-pollutant CPCB NAQI specification.",
        )

    base_kwargs = {
        "pollutant": key,
        "classification": item.classification,
        "concentration": item.value,
        "unit": item.unit,
        "required_unit": spec.required_unit,
        "averaging_period_hours": item.averaging_period_hours,
        "required_averaging_hours": spec.averaging_period_hours,
        "valid_hours_count": item.valid_hours_count,
    }

    if item.classification != "measured":
        return PollutantSubIndexResult(
            **base_kwargs,
            status="ineligible_source",
            reason="Only measured ground-station observations can enter Indian NAQI; forecast/estimate/unavailable data is excluded.",
        )

    if item.value is None:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="missing",
            reason="Concentration value is missing.",
        )

    if not math.isfinite(item.value) or item.value < 0:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_value",
            reason="Concentration must be a finite, non-negative number.",
        )

    if item.is_stale is True:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="stale",
            reason="Measurement exceeds freshness threshold.",
        )

    normalized_unit = item.unit.strip().lower()
    if normalized_unit not in {u.lower() for u in spec.accepted_units}:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_unit",
            reason=f"Expected unit '{spec.required_unit}' for {key.upper()}, got '{item.unit}'.",
        )

    if not item.coverage_verified:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="unverified_coverage",
            reason=(
                f"Upstream source does not establish {spec.averaging_period_hours}h averaging period or >={MIN_VALID_HOURS}h valid data coverage."
            ),
        )

    if item.averaging_period_hours != spec.averaging_period_hours:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_averaging_period",
            reason=(
                f"CPCB NAQI requires {spec.averaging_period_hours}-hour average for {key.upper()}, got {item.averaging_period_hours}."
            ),
        )

    if (
        item.valid_hours_count is None
        or item.valid_hours_count < MIN_VALID_HOURS
        or item.valid_hours_count > MAX_HOURS_IN_DAY
    ):
        return PollutantSubIndexResult(
            **base_kwargs,
            status="insufficient_data",
            reason=(
                f"CPCB NAQI requires {MIN_VALID_HOURS}-{MAX_HOURS_IN_DAY} valid hours of coverage, got {item.valid_hours_count}."
            ),
        )

    sub_index, raw_sub_index, category, exceeds_severe = _interpolate_sub_index(spec, item.value)
    reason = (
        f"Concentration {item.value} {spec.required_unit} exceeds CPCB Severe threshold (>{spec.severe_lower_threshold} {spec.required_unit}); exact numeric sub-index withheld because CPCB publishes no upper concentration bound."
        if exceeds_severe
        else None
    )
    return PollutantSubIndexResult(
        **base_kwargs,
        status="valid",
        sub_index=sub_index,
        raw_sub_index=raw_sub_index,
        category=category,
        exceeds_severe_threshold=exceeds_severe,
        reason=reason,
    )


def compute_indian_naqi(inputs: list[NaqiPollutantInput]) -> IndianNaqiResult:
    """Compute overall Indian NAQI from verified pollutant inputs using CPCB rules."""
    results: dict[str, PollutantSubIndexResult] = {}
    for item in inputs:
        res = evaluate_pollutant_sub_index(item)
        results[res.pollutant] = res

    valid_results = [
        results[name]
        for name in POLLUTANT_EVAL_ORDER
        if name in results and results[name].status == "valid"
    ]
    valid_count = len(valid_results)
    has_particulate = any(r.pollutant in REQUIRED_PARTICULATES for r in valid_results)

    if not inputs or all(i.classification == "unavailable" and i.value is None for i in inputs):
        return IndianNaqiResult(
            status="unavailable",
            classification="unavailable",
            valid_pollutant_count=0,
            has_required_particulate=False,
            pollutant_results=results,
            reason="No measured ground-station pollutants available.",
            methodology_notes=METHODOLOGY_NOTES,
        )

    if valid_count < MIN_POLLUTANTS_REQUIRED:
        return IndianNaqiResult(
            status="insufficient_data",
            classification="unavailable",
            valid_pollutant_count=valid_count,
            has_required_particulate=has_particulate,
            pollutant_results=results,
            reason=(
                f"Official Indian NAQI requires at least {MIN_POLLUTANTS_REQUIRED} valid pollutants (got {valid_count})."
            ),
            methodology_notes=METHODOLOGY_NOTES,
        )

    if not has_particulate:
        return IndianNaqiResult(
            status="insufficient_data",
            classification="unavailable",
            valid_pollutant_count=valid_count,
            has_required_particulate=False,
            pollutant_results=results,
            reason="Official Indian NAQI requires at least one valid particulate pollutant (PM2.5 or PM10).",
            methodology_notes=METHODOLOGY_NOTES,
        )

    severe_results = [r for r in valid_results if r.exceeds_severe_threshold]
    if severe_results:
        dominant = [r.pollutant for r in severe_results]
        return IndianNaqiResult(
            status="valid",
            classification="measured",
            aqi=None,
            category="Severe",
            exceeds_severe_threshold=True,
            dominant_pollutant=dominant[0],
            dominant_pollutants=dominant,
            valid_pollutant_count=valid_count,
            has_required_particulate=True,
            pollutant_results=results,
            reason=(
                "One or more pollutants exceed CPCB's open-ended Severe threshold (>BP_400); category is Severe and exact numeric NAQI is withheld rather than extrapolated."
            ),
            methodology_notes=METHODOLOGY_NOTES,
        )

    max_aqi = max(r.sub_index for r in valid_results if r.sub_index is not None)
    dominant = [r.pollutant for r in valid_results if r.sub_index == max_aqi]

    return IndianNaqiResult(
        status="valid",
        classification="measured",
        aqi=max_aqi,
        category=categorize_naqi(max_aqi),
        exceeds_severe_threshold=False,
        dominant_pollutant=dominant[0],
        dominant_pollutants=dominant,
        valid_pollutant_count=valid_count,
        has_required_particulate=True,
        pollutant_results=results,
        methodology_notes=METHODOLOGY_NOTES,
    )
