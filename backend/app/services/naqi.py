"""Pure, deterministic Indian National Air Quality Index (CPCB NAQI) engine.

No network I/O, no forecast substitution, and no LLMs.

Documented CPCB NAQI (2014) table ambiguities & engineering resolutions:
1. Discrete printed bounds vs. continuous interpolation:
   Printed CPCB summary tables list discrete intervals (e.g., PM2.5 0-30, 31-60;
   CO 0-1.0, 1.1-2.0) with index bands 0-50, 51-100, ..., 401-500. To prevent
   undefined gaps for decimal readings (e.g., PM2.5 = 30.4 or CO = 1.05), this
   engine uses contiguous CPCB segments anchored at category upper breakpoints
   [(0, 30)->(0, 50), (30, 60)->(50, 100), ...] and rounds with standard half-up
   rounding.
2. Open-ended Severe category upper bound (> BP_400):
   CPCB lists Severe (401-500) as '250+', '430+', etc., without publishing an
   official upper concentration for AQI=500. This engine extrapolates linearly
   using the Very Poor bracket width (e.g., PM2.5 250-380 -> 400-500) and caps
   calculated sub-indices above 500 at 500 with `is_capped_at_scale_max=True`.
3. 16-hour data sufficiency for 8-hour rolling pollutants (CO, O3):
   CPCB specifies >=16 valid hours for 24-hour averages and >=16 hours of valid
   daily station capture for rolling 8-hour sub-index publication. This engine
   enforces `valid_hours_count >= 16` (within 0..24) for all pollutants when
   computing official sub-indices.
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
    "Continuous CPCB breakpoints resolve printed decimal gaps (e.g., 30-31 ug/m3) via contiguous linear segments.",
    "Severe (>BP_400) concentrations extrapolate linearly using the Very Poor bracket width and cap at 500.",
    "Official CPCB NAQI requires >=16 valid hours per pollutant and >=3 valid pollutants including PM2.5 or PM10.",
]


@dataclass(frozen=True)
class PollutantSpec:
    canonical_name: str
    required_unit: str
    accepted_units: frozenset[str]
    averaging_period_hours: int
    # Tuple of (bp_low, bp_high, aqi_low, aqi_high)
    breakpoints: tuple[tuple[float, float, int, int], ...]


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
            (50.0, 100.0, 50, 100),
            (100.0, 250.0, 100, 200),
            (250.0, 350.0, 200, 300),
            (350.0, 430.0, 300, 400),
            (430.0, 510.0, 400, 500),
        ),
    ),
    "pm2_5": PollutantSpec(
        canonical_name="pm2_5",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 30.0, 0, 50),
            (30.0, 60.0, 50, 100),
            (60.0, 90.0, 100, 200),
            (90.0, 120.0, 200, 300),
            (120.0, 250.0, 300, 400),
            (250.0, 380.0, 400, 500),
        ),
    ),
    "no2": PollutantSpec(
        canonical_name="no2",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 40.0, 0, 50),
            (40.0, 80.0, 50, 100),
            (80.0, 180.0, 100, 200),
            (180.0, 280.0, 200, 300),
            (280.0, 400.0, 300, 400),
            (400.0, 520.0, 400, 500),
        ),
    ),
    "o3": PollutantSpec(
        canonical_name="o3",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=8,
        breakpoints=(
            (0.0, 50.0, 0, 50),
            (50.0, 100.0, 50, 100),
            (100.0, 168.0, 100, 200),
            (168.0, 208.0, 200, 300),
            (208.0, 748.0, 300, 400),
            (748.0, 1288.0, 400, 500),
        ),
    ),
    "co": PollutantSpec(
        canonical_name="co",
        required_unit="mg/m³",
        accepted_units=_MGM3_UNITS,
        averaging_period_hours=8,
        breakpoints=(
            (0.0, 1.0, 0, 50),
            (1.0, 2.0, 50, 100),
            (2.0, 10.0, 100, 200),
            (10.0, 17.0, 200, 300),
            (17.0, 34.0, 300, 400),
            (34.0, 51.0, 400, 500),
        ),
    ),
    "so2": PollutantSpec(
        canonical_name="so2",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 40.0, 0, 50),
            (40.0, 80.0, 50, 100),
            (80.0, 380.0, 100, 200),
            (380.0, 800.0, 200, 300),
            (800.0, 1600.0, 300, 400),
            (1600.0, 2400.0, 400, 500),
        ),
    ),
    "nh3": PollutantSpec(
        canonical_name="nh3",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 200.0, 0, 50),
            (200.0, 400.0, 50, 100),
            (400.0, 800.0, 100, 200),
            (800.0, 1200.0, 200, 300),
            (1200.0, 1800.0, 300, 400),
            (1800.0, 2400.0, 400, 500),
        ),
    ),
    "pb": PollutantSpec(
        canonical_name="pb",
        required_unit="µg/m³",
        accepted_units=_UGM3_UNITS,
        averaging_period_hours=24,
        breakpoints=(
            (0.0, 0.5, 0, 50),
            (0.5, 1.0, 50, 100),
            (1.0, 2.0, 100, 200),
            (2.0, 3.0, 200, 300),
            (3.0, 3.5, 300, 400),
            (3.5, 4.0, 400, 500),
        ),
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
) -> tuple[int, float, bool]:
    for bp_lo, bp_hi, i_lo, i_hi in spec.breakpoints:
        if concentration <= bp_hi:
            raw = ((i_hi - i_lo) / (bp_hi - bp_lo)) * (concentration - bp_lo) + i_lo
            return _round_half_up(raw), round(raw, 2), False

    # Beyond Severe extrapolation upper bound: cap official scale at 500
    bp_lo, bp_hi, i_lo, i_hi = spec.breakpoints[-1]
    raw = ((i_hi - i_lo) / (bp_hi - bp_lo)) * (concentration - bp_lo) + i_lo
    return 500, round(raw, 2), True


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

    sub_index, raw_sub_index, is_capped = _interpolate_sub_index(spec, item.value)
    return PollutantSubIndexResult(
        **base_kwargs,
        status="valid",
        sub_index=sub_index,
        raw_sub_index=raw_sub_index,
        category=categorize_naqi(sub_index),
        is_capped_at_scale_max=is_capped,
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
        if name in results and results[name].status == "valid" and results[name].sub_index is not None
    ]
    valid_count = len(valid_results)
    has_particulate = any(r.pollutant in REQUIRED_PARTICULATES for r in valid_results)

    if not results or all(r.status in {"missing", "ineligible_source"} for r in results.values()):
        # Distinguish completely unavailable station vs partial/insufficient station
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

    max_aqi = max(r.sub_index for r in valid_results if r.sub_index is not None)
    dominant = [r.pollutant for r in valid_results if r.sub_index == max_aqi]

    return IndianNaqiResult(
        status="valid",
        classification="measured",
        aqi=max_aqi,
        category=categorize_naqi(max_aqi),
        dominant_pollutant=dominant[0],
        dominant_pollutants=dominant,
        valid_pollutant_count=valid_count,
        has_required_particulate=True,
        pollutant_results=results,
        methodology_notes=METHODOLOGY_NOTES,
    )
