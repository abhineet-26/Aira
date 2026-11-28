"""Pure, deterministic Indian National Air Quality Index (CPCB NAQI) engine.

No network I/O, no forecast substitution, and no LLMs.

Primary CPCB references inspected directly:
- CPCB National Air Quality Index Final Report (`FINAL-REPORT_AQI_.pdf`,
  https://www.cpcb.gov.in/displaypdf.php?id=bmF0aW9uYWwtYWlyLXF1YWxpdHktaW5kZXgvRklOQUwtUkVQT1JUX0FRSV8ucGRm):
  * Section 3.3.4 (pp. 30-32) & Table 3.11 (p. 35): 8-pollutant breakpoints; 8-hour O3 for
    Good..Poor (0-208 ug/m3) and `*One hourly monitoring (for mathematical calculation only)` for
    Very Poor (209-748*) and Severe (748+*).
  * Section 3.5 (p. 37): `Ip = [{(I_HI - I_LO)/(B_HI - B_LO)} * (Cp - B_LO)] + I_LO`, defining
    `B_HI >= Cp`, `B_LO <= Cp`, `I_HI`, and `I_LO` with `"subtract one from ILO, if ILO is
    greater than 50"`.
  * Section 3.7 (p. 44): overall AQI requires >=3 pollutants including PM2.5 or PM10, and
    `"a minimum of 16 hours' data is considered necessary for calculating subindex"`.
- Official CPCB Excel calculator (`https://app.cpcbccr.com/ccr_docs/AQI-Calculator.xlsx`,
  `sheet1.xml` & `sheet2.xml`).

Documented methodology comparisons & engineering interpretations:
1. Sub-index formula reconciliation (genuine conflict across CPCB sources; retains inspected
   workbook formula as an explicit **engineering interpretation**):
   - Inspected `AQI-Calculator.xlsx` evaluates `ROUND(((I_Hi - I_Lo)/(BP_Hi - BP_Lo)) *
     (Cp - BP_Lo) + I_Lo, 0)` on discrete stepped breakpoints without subtracting 1 from `I_Lo`
     (`PM2.5` Band 2: `31..60 -> 51..100`), giving `31 -> 51`, `34 -> 56` (`56.07`), `45 -> 75`
     (`74.66`), `58 -> 97` (`96.62`), `60 -> 100`.
   - CPCB Final Report Section 3.5 instructs `"subtract one from ILO, if ILO is greater than 50"`.
     Applied literally to `I_LO` alone over stepped `B_LO` (`50..100` over `31..60`), this yields
     `31 -> 50`, `34 -> 55`, `45 -> 74`, contradicting both `31 -> 51` and `45 -> 75`.
   - CPCB's September 2016 AQI bulletin gives PM2.5 examples `31 -> 51`, `34 -> 57`, `45 -> 75`,
     `60 -> 100`.
   - Alternatives reconciling parts of the conflict:
       * Continuous prior-category lower anchor (`I_Lo - 1` AND `BP_Lo = prev_BP_Hi`, i.e.,
         `50..100` over `30..60`, or `50/30 * Cp`): reproduces `34 -> 57` (`56.67`), `45 -> 75`,
         `58 -> 97` (`96.67`), `60 -> 100`, but yields `31 -> 52` (`51.67`), contradicting `31 -> 51`.
       * Stepped workbook bounds with `ceil` (`ceil(56.07) = 57`) matches all four integers, but
         contradicts the workbook's explicit `ROUND(..., 0)` formula.
   - No single linear rule with `ROUND_HALF_UP` reproduces all four 2016 examples simultaneously.
     Aira retains the directly executable `AQI-Calculator.xlsx` formula and labels it a documented
     **engineering interpretation** rather than claiming universal equivalence across all CPCB docs.
2. Concentration precision / truncation (engineering precision assumption):
   Neither CPCB Final Report (Sections 2.2.1 / 3.5) nor `AQI-Calculator.xlsx` specifies an
   explicit `TRUNC`/`ROUNDDOWN` step before interpolation. However, un-truncated fractional values
   (e.g. `PM2.5 = 30.999`, `CO = 1.099`, `Pb = 0.599`) fall into gaps between discrete stepped
   table bounds (`30/31`, `1.0/1.1`, `0.5/0.6`) or overshoot categories under Excel `MATCH`. Aira
   truncates `Cp` toward zero (`integer` for PM2.5/PM10/NO2/SO2/O3/NH3; `0.1` for CO/Pb) before
   lookup as an explicit engineering precision safeguard.
3. Freshness, timezone, & coverage fail-closed policy:
   Requires explicit `is_stale=False`, `coverage_verified=True`, prescribed averaging period,
   `valid_hours_count` in `16..24` (per Final Report Section 3.7), and timezone-aware timestamps
   (rejecting naive `datetime` and preserving explicit offsets such as `+05:30`).
4. Ozone (O3) 1-hour fallback (`> 208 ug/m3`) & conservative 16-hour safeguard:
   Per Section 3.3.4 and Table 3.11 footnote (`*One hourly monitoring (for mathematical
   calculation only)`), 8-hour O3 is used for `<= 208 ug/m3` and 1-hour O3 is required when
   truncated 8-hour `O3 > 208 ug/m3`. CPCB Sections 3.3.4, Table 3.11, and 3.7 do not conclusively
   settle whether the general 16-hour sub-index rule applies to this special 1-hour O3 fallback,
   nor do they specify a fixed pairing window. Accordingly, Aira retains same-station identity,
   explicit `is_stale=False`, `coverage_verified=True`, `16-24` valid station hours (as an
   explicitly labeled **conservative engineering safeguard**), and window compatibility preferring
   explicit `[window_start, window_end]` metadata over the fallback `[T-8h, T+1h]` assumption.
5. Severe category boundary convention (> BP_400):
   Table 3.11 lists Very Poor ending at `BP_400` and Severe as open-ended (`250+`, `430+`,
   `748+*`, etc.), whereas `AQI-Calculator.xlsx` Band 6 supplies workbook-specific finite upper
   bounds. Aira treats truncated `Cp <= BP_400` as Very Poor (`<=400`) and `Cp > BP_400` as Severe
   with measured concentration retained and numeric score withheld (`None`).
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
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
O3_WINDOW_LOOKBACK = timedelta(hours=8)
O3_WINDOW_FUTURE_SKEW = timedelta(hours=1)

METHODOLOGY_NOTES: list[str] = [
    "Engineering interpretation for sub-index interpolation: uses discrete stepped breakpoints and ROUND_HALF_UP from inspected CPCB AQI-Calculator.xlsx (PM2.5: 31->51, 34->56, 45->75, 60->100), documented transparently alongside CPCB Final Report Section 3.5 ('subtract one from ILO, if ILO > 50') and Sept 2016 bulletin (34->57 under continuous (30, 50) anchors, which yields 31->52).",
    "Engineering precision assumption: concentrations are truncated toward zero to published table precision (integer for PM2.5/PM10/NO2/SO2/O3/NH3; 0.1 for CO/Pb) before lookup; neither Final Report Sections 2.2.1/3.5 nor AQI-Calculator.xlsx calls TRUNC.",
    "Fail-closed freshness, timezone, & coverage (Final Report Section 3.7): explicit is_stale=False, coverage_verified=True, 16-24 valid hours, and timezone-aware timestamps are required.",
    "O3 fallback rule (Section 3.3.4 / Table 3.11): 8-hour O3 is used when <= 208 ug/m3; when > 208 ug/m3, a same-station 1-hour O3 reading is required. Retaining 16-24h station coverage on the 1-hour fallback is a conservative engineering safeguard because Sections 3.7 and 3.11 do not conclusively exempt it; pairing prefers explicit [window_start, window_end] bounds and otherwise uses [T-8h, T+1h].",
    "Severe (>BP_400, Table 3.11 open-ended category) convention: truncated Cp <= BP_400 stays Very Poor (<=400); Cp > BP_400 is Severe with measured concentration retained and exact numeric AQI withheld.",
]


@dataclass(frozen=True)
class PollutantSpec:
    canonical_name: str
    required_unit: str
    accepted_units: frozenset[str]
    averaging_period_hours: int
    truncation_decimals: int
    truncation_label: str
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
    """Truncate concentration toward zero to configured breakpoint precision."""
    quant = Decimal("1") if decimals == 0 else Decimal(f"1e-{decimals}")
    truncated = Decimal(str(value)).quantize(quant, rounding=ROUND_DOWN)
    return float(truncated)


def _round_half_up(value: float) -> int:
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _is_tz_aware(dt: datetime | None) -> bool:
    return dt is not None and dt.tzinfo is not None and dt.utcoffset() is not None


def _to_utc(dt: datetime, label: str = "timestamp") -> datetime:
    """Convert timezone-aware datetime to UTC; reject timezone-naive datetimes."""
    if not _is_tz_aware(dt):
        raise ValueError(f"{label} is timezone-naive; an explicit timezone offset or UTC is required.")
    return dt.astimezone(timezone.utc)


def _validate_item_timestamps(item: NaqiPollutantInput) -> str | None:
    """Reject timezone-naive timestamps or inverted/partial explicit evaluation windows."""
    for field_name, dt in (
        ("observed_at", item.observed_at),
        ("window_start", item.window_start),
        ("window_end", item.window_end),
    ):
        if dt is not None and not _is_tz_aware(dt):
            return (
                f"{field_name} is timezone-naive; an explicit timezone offset (e.g. +05:30 or UTC) is required."
            )

    if (item.window_start is None) != (item.window_end is None):
        return "Both window_start and window_end are required when explicit evaluation-window bounds are supplied."

    if item.window_start is not None and item.window_end is not None:
        if _to_utc(item.window_start, "window_start") > _to_utc(item.window_end, "window_end"):
            return "window_start cannot be later than window_end."

    return None


def _build_metadata(
    item: NaqiPollutantInput, truncated_value: float | None
) -> PollutantObservationMetadata:
    return PollutantObservationMetadata(
        source=item.source,
        station_id=item.station_id,
        classification=item.classification,
        raw_value=item.value if (item.value is not None and math.isfinite(item.value)) else None,
        truncated_value=truncated_value,
        unit=item.unit,
        averaging_period_hours=item.averaging_period_hours,
        valid_hours_count=item.valid_hours_count,
        observed_at=item.observed_at,
        window_start=item.window_start,
        window_end=item.window_end,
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
        "station_id": item.station_id,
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

    if item.is_stale is None:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="unverified_freshness",
            reason="Measurement freshness could not be verified (is_stale is None); explicit is_stale=False is required.",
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
        coverage_msg = (
            f"Conservative engineering safeguard for 1-hour O3 fallback: upstream source must verify {expected_avg_hours}h averaging period and >={MIN_VALID_HOURS}h valid station coverage (CPCB Final Report Sections 3.7 and 3.11 do not conclusively exempt 1-hour O3)."
            if fallback_reason is not None
            else f"Upstream source does not establish {expected_avg_hours}h averaging period or >={MIN_VALID_HOURS}h valid data coverage."
        )
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="unverified_coverage",
            reason=coverage_msg,
        )

    if item.averaging_period_hours != expected_avg_hours:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_averaging_period",
            reason=(
                f"CPCB NAQI requires {expected_avg_hours}-hour average for {key.upper()}, got {item.averaging_period_hours}."
            ),
        )

    ts_error = _validate_item_timestamps(item)
    if ts_error is not None:
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_timestamp",
            reason=ts_error,
        )

    if (
        item.valid_hours_count is None
        or item.valid_hours_count < MIN_VALID_HOURS
        or item.valid_hours_count > MAX_HOURS_IN_DAY
    ):
        hours_msg = (
            f"Conservative engineering safeguard: 1-hour O3 fallback also requires {MIN_VALID_HOURS}-{MAX_HOURS_IN_DAY} valid hours of station coverage (got {item.valid_hours_count}) because CPCB Final Report Section 3.7 states a general 16-hour sub-index rule without explicitly exempting Table 3.11's one-hourly O3 calculation."
            if fallback_reason is not None
            else f"CPCB Final Report Section 3.7 requires {MIN_VALID_HOURS}-{MAX_HOURS_IN_DAY} valid hours of coverage, got {item.valid_hours_count}."
        )
        return None, PollutantSubIndexResult(
            **base_kwargs,
            status="insufficient_data",
            reason=hours_msg,
        )

    return truncated, None


def _validate_o3_fallback_pairing(
    primary: NaqiPollutantInput,
    fallback: NaqiPollutantInput,
    spec: PollutantSpec,
    primary_meta: PollutantObservationMetadata,
    fallback_meta: PollutantObservationMetadata,
    fallback_reason: str,
) -> PollutantSubIndexResult | None:
    """Verify pollutant identity, station identity, timezone-aware timestamps, and window compatibility."""
    fb_truncated = fallback_meta.truncated_value
    base_kwargs = {
        "pollutant": spec.canonical_name,
        "classification": fallback.classification,
        "raw_concentration": fallback_meta.raw_value,
        "concentration": fb_truncated,
        "truncation_precision": spec.truncation_label,
        "unit": fallback.unit,
        "required_unit": spec.required_unit,
        "averaging_period_hours": fallback.averaging_period_hours,
        "required_averaging_hours": 1,
        "valid_hours_count": fallback.valid_hours_count,
        "observed_at": fallback.observed_at,
        "source": fallback.source,
        "station_id": fallback.station_id,
        "fallback_used": False,
        "fallback_reason": fallback_reason,
        "primary_metadata": primary_meta,
        "fallback_metadata": fallback_meta,
    }

    if fallback.pollutant.strip().lower() != "o3":
        return PollutantSubIndexResult(
            **base_kwargs,
            status="invalid_fallback_pollutant",
            reason=f"O3 1-hour fallback must have pollutant 'o3', got '{fallback.pollutant}'.",
        )

    p_station = (primary.station_id or "").strip()
    fb_station = (fallback.station_id or "").strip()
    if not p_station or not fb_station:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="mismatched_station",
            reason="Both 8-hour and 1-hour O3 readings must carry a verified station_id.",
        )
    if p_station.lower() != fb_station.lower():
        return PollutantSubIndexResult(
            **base_kwargs,
            status="mismatched_station",
            reason=f"O3 1-hour fallback station_id '{fb_station}' does not match 8-hour station_id '{p_station}'.",
        )

    # Validate timezone awareness on primary and fallback timestamps/windows before comparing instants.
    for role_label, obs in (("8-hour O3", primary), ("1-hour O3 fallback", fallback)):
        ts_error = _validate_item_timestamps(obs)
        if ts_error is not None:
            return PollutantSubIndexResult(
                **base_kwargs,
                status="invalid_timestamp",
                reason=f"{role_label} timestamp error: {ts_error}",
            )

    has_primary_window = primary.window_start is not None and primary.window_end is not None
    has_fb_window = fallback.window_start is not None and fallback.window_end is not None

    if has_primary_window:
        p_start = _to_utc(primary.window_start, "primary.window_start")  # type: ignore[arg-type]
        p_end = _to_utc(primary.window_end, "primary.window_end")  # type: ignore[arg-type]
        if has_fb_window:
            fb_start = _to_utc(fallback.window_start, "fallback.window_start")  # type: ignore[arg-type]
            fb_end = _to_utc(fallback.window_end, "fallback.window_end")  # type: ignore[arg-type]
            if not (p_start <= fb_start and fb_end <= p_end):
                return PollutantSubIndexResult(
                    **base_kwargs,
                    status="incompatible_window",
                    reason=(
                        f"Explicit 1-hour O3 window [{fb_start.isoformat()}, {fb_end.isoformat()}] falls outside the explicit 8-hour evaluation window [{p_start.isoformat()}, {p_end.isoformat()}]."
                    ),
                )
            return None

        if fallback.observed_at is None:
            return PollutantSubIndexResult(
                **base_kwargs,
                status="incompatible_window",
                reason="1-hour O3 fallback must provide explicit window bounds or observed_at to verify compatibility with the 8-hour evaluation window.",
            )
        fb_obs = _to_utc(fallback.observed_at, "fallback.observed_at")
        if not (p_start <= fb_obs <= p_end):
            return PollutantSubIndexResult(
                **base_kwargs,
                status="incompatible_window",
                reason=(
                    f"1-hour O3 timestamp ({fb_obs.isoformat()}) falls outside the explicit 8-hour evaluation window [{p_start.isoformat()}, {p_end.isoformat()}]."
                ),
            )
        return None

    # No explicit primary window: fall back to engineering pairing assumption [T-8h, T+1h] around primary observed_at.
    if primary.observed_at is None:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="incompatible_window",
            reason="8-hour O3 reading must include explicit [window_start, window_end] or observed_at to verify evaluation window compatibility.",
        )

    p_obs = _to_utc(primary.observed_at, "primary.observed_at")
    inferred_start = p_obs - O3_WINDOW_LOOKBACK
    inferred_end = p_obs + O3_WINDOW_FUTURE_SKEW

    if has_fb_window:
        fb_start = _to_utc(fallback.window_start, "fallback.window_start")  # type: ignore[arg-type]
        fb_end = _to_utc(fallback.window_end, "fallback.window_end")  # type: ignore[arg-type]
        if not (inferred_start <= fb_start and fb_end <= inferred_end):
            return PollutantSubIndexResult(
                **base_kwargs,
                status="incompatible_window",
                reason=(
                    f"1-hour O3 window [{fb_start.isoformat()}, {fb_end.isoformat()}] falls outside inferred [T-8h, T+1h] pairing window [{inferred_start.isoformat()}, {inferred_end.isoformat()}]."
                ),
            )
        return None

    if fallback.observed_at is None:
        return PollutantSubIndexResult(
            **base_kwargs,
            status="incompatible_window",
            reason="Both 8-hour and 1-hour O3 readings must include timestamps (or explicit evaluation windows) to verify compatibility.",
        )

    fb_utc = _to_utc(fallback.observed_at, "fallback.observed_at")
    if not (inferred_start <= fb_utc <= inferred_end):
        return PollutantSubIndexResult(
            **base_kwargs,
            status="incompatible_window",
            reason=(
                f"1-hour O3 timestamp ({fb_utc.isoformat()}) falls outside the engineering [T-8h, T+1h] pairing window ending at {p_obs.isoformat()}."
            ),
        )

    return None


def evaluate_pollutant_sub_index(item: NaqiPollutantInput) -> PollutantSubIndexResult:
    """Validate eligibility, apply truncation, and compute sub-index for one pollutant."""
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
            station_id=item.station_id,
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
                station_id=item.station_id,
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

        pair_error = _validate_o3_fallback_pairing(
            item, fb, spec, primary_meta, fallback_meta, fallback_reason
        )
        if pair_error is not None:
            return pair_error

        fb_validated, fb_rejection = _validate_observation(
            fb,
            spec,
            expected_avg_hours=1,
            primary_metadata=primary_meta,
            fallback_metadata=fallback_meta,
            fallback_used=False,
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
        station_id=active_item.station_id,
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
