"""Pure, deterministic Indian National Air Quality Index (CPCB NAQI) engine.

No network I/O, no forecast substitution, and no LLMs.

Official CPCB NAQI methodology vs. audited workbook & engineering decisions:
1. Breakpoints & sub-index rounding (0-400 across Good..Very Poor):
   Uses published CPCB stepped brackets (CUPS/82/2014-15) and the official
   sub-index formula I_p = ((I_Hi - I_Lo) / (BP_Hi - BP_Lo)) * (Cp - BP_Lo) + I_Lo
   with ROUND_HALF_UP integer rounding (verified against Excel ROUND(..., 0) in
   https://app.cpcbccr.com/ccr_docs/AQI-Calculator.xlsx).
2. Input concentration truncation (Cp):
   CPCB NAQI defines Cp as the truncated pollutant concentration. Consistent with
   the CPCB breakpoint table precision (and avoiding the un-truncated MATCH gap in
   AQI-Calculator.xlsx), concentrations are truncated toward zero BEFORE breakpoint
   lookup:
   - Integer (0 decimals): PM2.5, PM10, NO2, SO2, O3, NH3
   - 1 decimal place (0.1): CO (mg/m3), Pb (ug/m3)
   Because Cp matches the table's exact step precision, every valid reading falls
   directly into a published CPCB bracket without inter-bracket gaps.
3. Ozone (O3) 1-hour fallback above 208 ug/m3:
   Per CPCB methodology, 8-hour O3 is used when truncated Cp <= 208 ug/m3. When
   truncated 8-hour O3 > 208 ug/m3, the 1-hour O3 average (also subject to
   measured classification, unit, freshness, explicit coverage_verified, and
   >=16h station sufficiency) must be used instead; if unavailable, O3 reports
   insufficient_data rather than falling back to the 8-hour average.
4. Open-ended Severe category (> BP_400):
   Although the openpyxl-generated AQI-Calculator.xlsx workbook includes Band 6
   upper bounds (e.g., PM2.5 251-380, O3 749-1000) without capping >500, CPCB's
   published CUPS/82/2014-15 report defines Severe as open-ended ('250+', '430+',
   etc.) without an official upper concentration breakpoint. This engine retains
   the measured/truncated concentration, sets category='Severe' and
   exceeds_severe_threshold=True, and withholds an unverified numeric score (None).
"""

from dataclasses import dataclass
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP
import math

from app.schemas.aqi import (
    IndianNaqiResult,
    NaqiCategory,
    NaqiPollutantInput,
    PollutantObservationMetadata,
    PollutantSubIndexResult,
)

MIN_VALID_HOURS = 16
MAX_HOURS_IN_DAY = 24
MIN_POLLUTANTS_REQUIRED = 3
REQUIRED_PARTICULATES = frozenset({"pm2_5", "pm10"})
O3_ONE_HOUR_FALLBACK_THRESHOLD = 208.0

METHODOLOGY_NOTES: list[str] = [
    "Official CPCB stepped breakpoints (Good through Very Poor, AQI 0-400) with ROUND_HALF_UP integer rounding (verified against AQI-Calculator.xlsx ROUND(..., 0)).",
    "Concentration truncation (Cp) applied before breakpoint lookup: integer (0 decimals) for PM2.5, PM10, NO2, SO2, O3, NH3; 0.1 (1 decimal) for CO and Pb.",
    "O3 fallback rule: 8-hour O3 is used when <= 208 ug/m3; when > 208 ug/m3, a verified 1-hour O3 reading (>=16h station capture) is required and 8-hour scoring is withheld.",
    "Severe (>BP_400) intervals are open-ended in published CPCB CUPS/82/2014-15 tables; category='Severe' and measured concentration are retained while exact numeric AQI is withheld.",
    "Fail-closed sufficiency: coverage_verified=True, >=16 valid hours, and >=3 valid pollutants including PM2.5 or PM10 are required.",
]


@dataclass(frozen=True)
class PollutantSpec:
    canonical_name: str
    required_unit: str
    accepted_units: frozenset[str]
    averaging_period_hours: int
    truncation_decimals: int
    truncation_label: str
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
        truncation_decimals=0,
        truncation_label="integer",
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
        truncation_decimals=0,
        truncation_label="integer",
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
        truncation_decimals=0,
        truncation_label="integer",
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
        truncation_decimals=0,
        truncation_label="integer",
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
        truncation_decimals=1,
        truncation_label="0.1",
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
        truncation_decimals=0,
        truncation_label="integer",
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
        truncation_decimals=0,
        truncation_label="integer",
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
        truncation_decimals=1,
        truncation_label="0.1",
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


def truncate_concentration(value: float, decimals: int) -> float:
    """Truncate concentration toward zero to CPCB breakpoint precision."""
    quant = Decimal("1") if decimals == 0 else Decimal(f"1e-{decimals}")
    truncated = Decimal(str(value)).quantize(quant, rounding=ROUND_DOWN)
    return float(truncated)


def _round_half_up(value: float) -> int:
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _build_metadata(
    item: NaqiPollutantInput, truncated_value: float | None
) -> PollutantObservationMetadata:
    return PollutantObservationMetadata(
        source=item.source,
        classification=item.classification,
        raw_value=item.value if (item.value is not None and math.isfinite(item.value)) else None,
        truncated_value=truncated_value,
        unit=item.unit,
        averaging_period_hours=item.averaging_period_hours,
        valid_hours_count=item.valid_hours_count,
        observed_at=item.observed_at,
        is_stale=item.is_stale,
        coverage_verified=item.coverage_verified,
    )


def _interpolate_sub_index(
    spec: PollutantSpec, truncated_concentration: float
) -> tuple[int | None, float | None, NaqiCategory, bool]:
    """Interpolate truncated Cp onto official CPCB brackets (0-400), withholding Severe >BP_400."""
    if truncated_concentration > spec.severe_lower_threshold:
        return None, None, "Severe", True

    for bp_lo, bp_hi, i_lo, i_hi in spec.breakpoints:
        if bp_lo <= truncated_concentration <= bp_hi:
            raw = ((i_hi - i_lo) / (bp_hi - bp_lo)) * (truncated_concentration - bp_lo) + i_lo
            rounded = _round_half_up(raw)
            return rounded, round(raw, 2), categorize_naqi(rounded), False

    return None, None, "Severe", True


def _validate_observation(
    item: NaqiPollutantInput,
    spec: PollutantSpec,
    expected_avg_hours: int,
    primary_metadata: PollutantObservationMetadata | None = None,
    fallback_metadata: PollutantObservationMetadata | None = None,
    fallback_used: bool = False,
    fallback_reason: str | None = None,
) -> tuple[float | None, PollutantSubIndexResult | None]:
    """Validate provenance, units, freshness, averaging period, and 16h coverage."""
    key = spec.canonical_name
    truncated: float | None = None
    if item.value is not None and math.isfinite(item.value) and item.value >= 0:
        truncated = truncate_concentration(item.value, spec.truncation_decimals)

    base_kwargs = {
        "pollutant": key,
        "classification": item.classification,
        "raw_concentration": item.value if (item.value is not None and math.isfinite(item.value)) else None,
        "concentration": truncated,
        "truncation_precision": spec.truncation_label,
        "unit": item.unit,
        "required_unit": spec.required_unit,
        "averaging_period_hours": item.averaging_period_hours,
        "required_averaging_hours": expected_avg_hours,
        "valid_hours_count": item.valid_hours_count,
        "observed_at": item.observed_at,
        "source": item.source,
        "fallback_used": fallback_used,
        "fallback_reason": fallback_reason,
        "primary_metadata": primary_metadata,
        "fallback_metadata": fallback_metadata,
    }

    if item.classification != "measured":
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="ineligible_source",
            reason="Only measured ground-station observations can enter Indian NAQI; forecast/estimate/unavailable data is excluded.",
        )

    if item.value is None:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="missing",
            reason="Concentration value is missing.",
        )

    if not math.isfinite(item.value) or item.value < 0 or truncated is None:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_value",
            reason="Concentration must be a finite, non-negative number.",
        )

    if item.is_stale is True:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="stale",
            reason="Measurement exceeds freshness threshold.",
        )

    normalized_unit = item.unit.strip().lower()
    if normalized_unit not in {u.lower() for u in spec.accepted_units}:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_unit",
            reason=f"Expected unit '{spec.required_unit}' for {key.upper()}, got '{item.unit}'.",
        )

    if not item.coverage_verified:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="unverified_coverage",
            reason=(
                f"Upstream source does not establish {expected_avg_hours}h averaging period or >={MIN_VALID_HOURS}h valid data coverage."
            ),
        )

    if item.averaging_period_hours != expected_avg_hours:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_averaging_period",
            reason=(
                f"CPCB NAQI requires {expected_avg_hours}-hour average for {key.upper()}, got {item.averaging_period_hours}."
            ),
        )

    if (
        item.valid_hours_count is None
        or item.valid_hours_count < MIN_VALID_HOURS
        or item.valid_hours_count > MAX_HOURS_IN_DAY
    ):
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="insufficient_data",
            reason=(
                f"CPCB NAQI requires {MIN_VALID_HOURS}-{MAX_HOURS_IN_DAY} valid hours of coverage, got {item.valid_hours_count}."
            ),
        )

    return truncated, None


def evaluate_pollutant_sub_index(item: NaqiPollutantInput) -> PollutantSubIndexResult:
    """Validate eligibility, apply CPCB truncation, and compute sub-index for one pollutant."""
    key = item.pollutant.strip().lower()
    spec = NAQI_SPECS.get(key)
    if spec is None:
        return PollutantSubIndexResult(
            pollutant=key,
            status="invalid_value",
            classification=item.classification,
            raw_concentration=item.value if (item.value is not None and math.isfinite(item.value)) else None,
            unit=item.unit,
            observed_at=item.observed_at,
            source=item.source,
            reason=f"Pollutant '{item.pollutant}' is not part of the 8-pollutant CPCB NAQI specification.",
        )

    primary_trunc = (
        truncate_concentration(item.value, spec.truncation_decimals)
        if (item.value is not None and math.isfinite(item.value) and item.value >= 0)
        else None
    )
    primary_meta = _build_metadata(item, primary_trunc)

    truncated, rejection = _validate_observation(
        item,
        spec,
        spec.averaging_period_hours,
        primary_metadata=primary_meta,
    )
    if rejection is not None or truncated is None:
        assert rejection is not None
        return rejection

    active_item = item
    active_truncated = truncated
    fallback_used = False
    fallback_reason: str | None = None
    fallback_meta: PollutantObservationMetadata | None = None

    # Official CPCB O3 rule: when 8-hour O3 exceeds 208 ug/m3, use the 1-hour average instead
    if key == "o3" and truncated > O3_ONE_HOUR_FALLBACK_THRESHOLD:
        fallback_reason = (
            f"8-hour O3 ({truncated:g} µg/m³) exceeds {O3_ONE_HOUR_FALLBACK_THRESHOLD:g} µg/m³; 1-hour O3 average is required."
        )
        fb = item.fallback_reading
        if fb is None or fb.value is None:
            return PollutantSubIndexResult(
                pollutant=key,
                status="insufficient_data",
                classification=item.classification,
                raw_concentration=item.value,
                concentration=truncated,
                truncation_precision=spec.truncation_label,
                unit=item.unit,
                required_unit=spec.required_unit,
                averaging_period_hours=item.averaging_period_hours,
                required_averaging_hours=1,
                valid_hours_count=item.valid_hours_count,
                observed_at=item.observed_at,
                source=item.source,
                fallback_used=False,
                fallback_reason=fallback_reason,
                primary_metadata=primary_meta,
                fallback_metadata=_build_metadata(fb, None) if fb is not None else None,
                reason=f"{fallback_reason} Required 1-hour O3 average is unavailable; high-concentration O3 cannot be scored from the 8-hour value.",
            )

        fb_trunc = (
            truncate_concentration(fb.value, spec.truncation_decimals)
            if (fb.value is not None and math.isfinite(fb.value) and fb.value >= 0)
            else None
        )
        fallback_meta = _build_metadata(fb, fb_trunc)
        fb_validated, fb_rejection = _validate_observation(
            fb,
            spec,
            expected_avg_hours=1,
            primary_metadata=primary_meta,
            fallback_metadata=fallback_meta,
            fallback_used=True,
            fallback_reason=fallback_reason,
        )
        if fb_rejection is not None or fb_validated is None:
            assert fb_rejection is not None
            return fb_rejection

        active_item = fb
        active_truncated = fb_validated
        fallback_used = True

    sub_index, raw_sub_index, category, exceeds_severe = _interpolate_sub_index(
        spec, active_truncated
    )
    reason = (
        f"Concentration {active_truncated:g} {spec.required_unit} exceeds CPCB Severe threshold (>{spec.severe_lower_threshold:g} {spec.required_unit}); exact numeric sub-index withheld because CPCB publishes no upper concentration bound."
        if exceeds_severe
        else None
    )
    return PollutantSubIndexResult(
        pollutant=key,
        status="valid",
        classification=active_item.classification,
        raw_concentration=active_item.value,
        concentration=active_truncated,
        truncation_precision=spec.truncation_label,
        unit=active_item.unit,
        required_unit=spec.required_unit,
        averaging_period_hours=active_item.averaging_period_hours,
        required_averaging_hours=1 if fallback_used else spec.averaging_period_hours,
        valid_hours_count=active_item.valid_hours_count,
        observed_at=active_item.observed_at,
        source=active_item.source,
        sub_index=sub_index,
        raw_sub_index=raw_sub_index,
        category=category,
        exceeds_severe_threshold=exceeds_severe,
        fallback_used=fallback_used,
        fallback_reason=fallback_reason,
        primary_metadata=primary_meta,
        fallback_metadata=fallback_meta,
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
