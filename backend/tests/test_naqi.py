from datetime import datetime, timedelta, timezone
import math

from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings
from app.main import create_app
from app.schemas.aqi import NaqiPollutantInput
from app.schemas.environmental import (
    Coordinates,
    EnvironmentalSnapshot,
    ForecastBundle,
    ForecastModelIndex,
    FreshnessMetadata,
    GeoLocation,
    PollutantMeasurement,
    StationObservationBundle,
)
from app.services.aqi_interpreter import interpret_environmental_snapshot
from app.services.environmental import EnvironmentalDataService
from app.services.naqi import (
    NAQI_SPECS,
    categorize_naqi,
    compute_indian_naqi,
    evaluate_pollutant_sub_index,
    truncate_concentration,
)


_DEFAULT_OBS_TIME = datetime(2026, 11, 28, 8, 0, tzinfo=timezone.utc)


def _measured(
    pollutant: str,
    value: float | None,
    unit: str | None = None,
    avg_hours: int | None = None,
    valid_hours: int | None = 20,
    is_stale: bool | None = False,
    coverage_verified: bool = True,
    source: str = "verified_station",
    station_id: str | None = "cpcb-dl-004",
    observed_at: datetime | None = _DEFAULT_OBS_TIME,
    window_start: datetime | None = None,
    window_end: datetime | None = None,
    fallback_reading: NaqiPollutantInput | None = None,
) -> NaqiPollutantInput:
    spec = NAQI_SPECS.get(pollutant)
    return NaqiPollutantInput(
        pollutant=pollutant,
        value=value,
        unit=unit if unit is not None else (spec.required_unit if spec else "unknown"),
        classification="measured",
        averaging_period_hours=avg_hours if avg_hours is not None else (spec.averaging_period_hours if spec else 24),
        valid_hours_count=valid_hours,
        observed_at=observed_at,
        window_start=window_start,
        window_end=window_end,
        is_stale=is_stale,
        coverage_verified=coverage_verified,
        source=source,
        station_id=station_id,
        fallback_reading=fallback_reading,
    )


@pytest.mark.parametrize(
    ("pollutant", "unit", "avg_hours", "points"),
    [
        ("pm10", "µg/m³", 24, [(0, 0), (50, 50), (51, 51), (100, 100), (101, 101), (250, 200), (251, 201), (350, 300), (351, 301), (430, 400)]),
        ("pm2_5", "µg/m³", 24, [(0, 0), (30, 50), (31, 51), (60, 100), (61, 101), (90, 200), (91, 201), (120, 300), (121, 301), (250, 400)]),
        ("no2", "µg/m³", 24, [(0, 0), (40, 50), (41, 51), (80, 100), (81, 101), (180, 200), (181, 201), (280, 300), (281, 301), (400, 400)]),
        ("o3", "µg/m³", 8, [(0, 0), (50, 50), (51, 51), (100, 100), (101, 101), (168, 200), (169, 201), (208, 300)]),
        ("co", "mg/m³", 8, [(0.0, 0), (1.0, 50), (1.1, 51), (2.0, 100), (2.1, 101), (10.0, 200), (10.1, 201), (17.0, 300), (17.1, 301), (34.0, 400)]),
        ("so2", "µg/m³", 24, [(0, 0), (40, 50), (41, 51), (80, 100), (81, 101), (380, 200), (381, 201), (800, 300), (801, 301), (1600, 400)]),
        ("nh3", "µg/m³", 24, [(0, 0), (200, 50), (201, 51), (400, 100), (401, 101), (800, 200), (801, 201), (1200, 300), (1201, 301), (1800, 400)]),
        ("pb", "µg/m³", 24, [(0.0, 0), (0.5, 50), (0.6, 51), (1.0, 100), (1.1, 101), (2.0, 200), (2.1, 201), (3.0, 300), (3.1, 301), (3.5, 400)]),
    ],
)
def test_all_eight_pollutant_breakpoint_boundaries(
    pollutant: str,
    unit: str,
    avg_hours: int,
    points: list[tuple[float, int]],
) -> None:
    for conc, expected_aqi in points:
        res = evaluate_pollutant_sub_index(
            _measured(pollutant, conc, unit=unit, avg_hours=avg_hours, valid_hours=18)
        )
        assert res.status == "valid"
        assert res.sub_index == expected_aqi
        assert res.category == categorize_naqi(expected_aqi)
        assert res.exceeds_severe_threshold is False


def test_cpcb_published_and_workbook_reference_examples() -> None:
    # CPCB AQI-Calculator.xlsx stepped formula results for all four Sept 2016 PM2.5 values + 58:
    # Engine returns 31->51, 34->56, 45->75, 58->97, 60->100 (documented engineering interpretation).
    for conc, expected in [(31.0, 51), (34.0, 56), (45.0, 75), (58.0, 97), (60.0, 100)]:
        res = evaluate_pollutant_sub_index(_measured("pm2_5", conc))
        assert res.status == "valid"
        assert res.sub_index == expected

    # Exact values verified inside app.cpcbccr.com/ccr_docs/AQI-Calculator.xlsx
    workbook_cases = [
        ("pm2_5", 85.0, "µg/m³", 24, 183),
        ("pm10", 160.0, "µg/m³", 24, 140),
        ("no2", 45.0, "µg/m³", 24, 56),
        ("co", 1.4, "mg/m³", 8, 67),
        ("o3", 60.0, "µg/m³", 8, 60),
    ]
    for pol, val, unit, avg_h, expected_aqi in workbook_cases:
        res = evaluate_pollutant_sub_index(_measured(pol, val, unit=unit, avg_hours=avg_h))
        assert res.status == "valid"
        assert res.sub_index == expected_aqi


def test_cpcb_source_conflict_reconciliation_pm25_and_surrounding_breakpoints() -> None:
    """Reconcile Sept 2016 bulletin (31->51, 34->57, 45->75, 60->100), Report Sec 3.5 ILO-1, workbook ROUND, and ceil."""
    from decimal import Decimal, ROUND_HALF_UP

    def rhu(val: float) -> int:
        return int(Decimal(str(val)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

    sept_2016_inputs = [31.0, 34.0, 45.0, 60.0]

    # 1. Stepped workbook formula (selected engineering interpretation in Aira):
    engine_scores = {c: evaluate_pollutant_sub_index(_measured("pm2_5", c)).sub_index for c in sept_2016_inputs}
    assert engine_scores == {31.0: 51, 34.0: 56, 45.0: 75, 60.0: 100}

    # 2. CPCB Final Report Section 3.5 literal "subtract one from ILO, if ILO > 50" (50..100 over 31..60):
    # violates 31->51, 34->57, and 45->75.
    ilo_minus_one_only = {c: rhu(((100 - 50) / (60 - 31)) * (c - 31) + 50) for c in sept_2016_inputs}
    assert ilo_minus_one_only == {31.0: 50, 34.0: 55, 45.0: 74, 60.0: 100}

    # 3. Continuous prior-category lower anchor (30..60 -> 50..100, i.e., subtracting 1 from both I_LO and BP_LO):
    # Reproduces 34->57, 45->75, 60->100 cleanly, while producing 31->52 (conflicting with 31->51).
    continuous_anchor = {c: rhu(((100 - 50) / (60 - 30)) * (c - 30) + 50) for c in sept_2016_inputs}
    assert continuous_anchor == {31.0: 52, 34.0: 57, 45.0: 75, 60.0: 100}

    # 4. Stepped workbook bounds with ceil (matches Sept 2016 34->57 but conflicts with workbook ROUND(..., 0)):
    stepped_ceil = {c: math.ceil(((100 - 51) / (60 - 31)) * (c - 31) + 51) for c in sept_2016_inputs}
    assert stepped_ceil == {31.0: 51, 34.0: 57, 45.0: 75, 60.0: 100}

    # 5. Surrounding PM2.5 breakpoint transitions under Aira's truncation + workbook formula:
    surrounding = [(29.9, 48), (30.0, 50), (30.999, 50), (31.0, 51), (59.999, 98), (60.0, 100), (60.999, 100), (61.0, 101)]
    for conc, expected_aqi in surrounding:
        res = evaluate_pollutant_sub_index(_measured("pm2_5", conc))
        assert res.status == "valid"
        assert res.sub_index == expected_aqi


@pytest.mark.parametrize(
    ("pollutant", "below_val", "below_aqi", "above_val", "above_aqi"),
    [
        ("pm2_5", 30.999, 50, 31.001, 51),
        ("pm10", 100.95, 100, 101.05, 101),
        ("no2", 40.99, 50, 41.01, 51),
        ("so2", 80.9, 100, 81.1, 101),
        ("nh3", 200.9, 50, 201.1, 51),
        ("o3", 50.9, 50, 51.1, 51),
        ("co", 1.099, 50, 1.101, 51),
        ("pb", 0.599, 50, 0.601, 51),
    ],
)
def test_cpcb_truncation_precision_across_all_eight_pollutants(
    pollutant: str,
    below_val: float,
    below_aqi: int,
    above_val: float,
    above_aqi: int,
) -> None:
    below_res = evaluate_pollutant_sub_index(_measured(pollutant, below_val))
    above_res = evaluate_pollutant_sub_index(_measured(pollutant, above_val))

    assert below_res.status == "valid" and below_res.sub_index == below_aqi
    assert above_res.status == "valid" and above_res.sub_index == above_aqi
    assert below_res.raw_concentration == below_val
    assert below_res.concentration == truncate_concentration(
        below_val, NAQI_SPECS[pollutant].truncation_decimals
    )


def test_truncation_changes_resulting_sub_index_vs_raw_or_rounded_input() -> None:
    # PM2.5: 45.9 truncates to 45 -> sub-index 75 (without truncation, 46 -> 77)
    pm25_res = evaluate_pollutant_sub_index(_measured("pm2_5", 45.9))
    assert pm25_res.concentration == 45.0
    assert pm25_res.sub_index == 75

    # CO: 1.49 truncates to 1.4 -> sub-index 67 (without truncation, 1.5 -> 73)
    co_res = evaluate_pollutant_sub_index(_measured("co", 1.49, unit="mg/m³", avg_hours=8))
    assert co_res.concentration == 1.4
    assert co_res.sub_index == 67

    # PM2.5: 58.999 truncates to 58 -> sub-index 97
    pm25_multi = evaluate_pollutant_sub_index(_measured("pm2_5", 58.999))
    assert pm25_multi.concentration == 58.0
    assert pm25_multi.sub_index == 97


def test_ozone_one_hour_fallback_at_and_above_208() -> None:
    now = _DEFAULT_OBS_TIME
    fb_time = now - timedelta(minutes=30)

    # 208.9 truncates to 208 -> does NOT exceed 208 -> stays on 8-hour O3 (300 Poor)
    at_208 = evaluate_pollutant_sub_index(_measured("o3", 208.9, avg_hours=8))
    assert at_208.status == "valid"
    assert at_208.concentration == 208.0
    assert at_208.sub_index == 300
    assert at_208.category == "Poor"
    assert at_208.fallback_used is False

    # Valid paired observations from two different endpoints of the same monitoring station
    fallback_1h = _measured(
        "o3",
        240.8,
        avg_hours=1,
        valid_hours=18,
        source="cpcb_1h_endpoint",
        station_id="CPCB-DL-004",
        observed_at=fb_time,
    )
    above_208 = evaluate_pollutant_sub_index(
        _measured(
            "o3",
            209.2,
            avg_hours=8,
            valid_hours=20,
            source="cpcb_8h_endpoint",
            station_id="cpcb-dl-004",
            observed_at=now,
            fallback_reading=fallback_1h,
        )
    )
    assert above_208.status == "valid"
    assert above_208.fallback_used is True
    assert above_208.averaging_period_hours == 1
    assert above_208.concentration == 240.0
    assert above_208.raw_concentration == 240.8
    assert above_208.sub_index == 307
    assert above_208.category == "Very Poor"
    assert above_208.source == "cpcb_1h_endpoint"
    assert above_208.station_id == "CPCB-DL-004"
    assert above_208.observed_at == fb_time
    assert above_208.primary_metadata is not None
    assert above_208.primary_metadata.source == "cpcb_8h_endpoint"
    assert above_208.primary_metadata.station_id == "cpcb-dl-004"
    assert above_208.primary_metadata.truncated_value == 209.0
    assert above_208.primary_metadata.averaging_period_hours == 8
    assert above_208.fallback_metadata is not None
    assert above_208.fallback_metadata.source == "cpcb_1h_endpoint"
    assert above_208.fallback_metadata.truncated_value == 240.0
    assert above_208.fallback_metadata.averaging_period_hours == 1


def test_ozone_fallback_pairing_rejects_mismatched_pollutant_station_and_window() -> None:
    now = _DEFAULT_OBS_TIME

    # Wrong fallback pollutant
    wrong_pol = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, observed_at=now,
            fallback_reading=_measured("no2", 240.0, avg_hours=1, observed_at=now),
        )
    )
    assert wrong_pol.status == "invalid_fallback_pollutant"
    assert wrong_pol.sub_index is None

    # Different station IDs
    diff_station = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, station_id="cpcb-dl-004", observed_at=now,
            fallback_reading=_measured("o3", 240.0, avg_hours=1, station_id="cpcb-dl-009", observed_at=now),
        )
    )
    assert diff_station.status == "mismatched_station"
    assert diff_station.sub_index is None

    # Missing station ID
    no_station = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, station_id=None, observed_at=now,
            fallback_reading=_measured("o3", 240.0, avg_hours=1, station_id="cpcb-dl-004", observed_at=now),
        )
    )
    assert no_station.status == "mismatched_station"

    # Incompatible evaluation window (>8h prior, >1h future, or missing timestamp)
    too_old = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, observed_at=now,
            fallback_reading=_measured("o3", 240.0, avg_hours=1, observed_at=now - timedelta(hours=10)),
        )
    )
    assert too_old.status == "incompatible_window"
    assert too_old.sub_index is None

    too_future = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, observed_at=now,
            fallback_reading=_measured("o3", 240.0, avg_hours=1, observed_at=now + timedelta(hours=2)),
        )
    )
    assert too_future.status == "incompatible_window"

    missing_ts = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, observed_at=now,
            fallback_reading=_measured("o3", 240.0, avg_hours=1, observed_at=None),
        )
    )
    assert missing_ts.status == "incompatible_window"


def test_timezone_naive_timestamps_rejected_and_offsets_preserved() -> None:
    ist = timezone(timedelta(hours=5, minutes=30))
    naive_dt = datetime(2026, 11, 28, 13, 30)
    aware_ist = datetime(2026, 11, 28, 13, 30, tzinfo=ist)
    aware_utc = datetime(2026, 11, 28, 7, 30, tzinfo=timezone.utc)  # 13:00 IST == -30m before primary

    # 1. Naive primary observed_at rejected across pollutants
    naive_primary = evaluate_pollutant_sub_index(_measured("pm2_5", 45.0, observed_at=naive_dt))
    assert naive_primary.status == "invalid_timestamp"
    assert naive_primary.sub_index is None

    # 2. Naive fallback observed_at rejected (never silently coerced to UTC)
    naive_fb = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, observed_at=aware_utc,
            fallback_reading=_measured("o3", 240.0, avg_hours=1, observed_at=naive_dt),
        )
    )
    assert naive_fb.status == "invalid_timestamp"
    assert naive_fb.sub_index is None

    # 3. Naive window bounds rejected
    naive_win = evaluate_pollutant_sub_index(
        _measured("pm2_5", 45.0, observed_at=aware_ist, window_start=naive_dt, window_end=aware_ist)
    )
    assert naive_win.status == "invalid_timestamp"

    # 4. Mixed explicit timezone offsets (+05:30 primary vs UTC fallback) compare cleanly & preserve offsets
    mixed_tz = evaluate_pollutant_sub_index(
        _measured(
            "o3", 220.0, avg_hours=8, observed_at=aware_ist,
            fallback_reading=_measured("o3", 240.0, avg_hours=1, observed_at=aware_utc),
        )
    )
    assert mixed_tz.status == "valid"
    assert mixed_tz.fallback_used is True
    assert mixed_tz.observed_at == aware_utc
    assert mixed_tz.primary_metadata is not None
    assert mixed_tz.primary_metadata.observed_at is not None
    assert mixed_tz.primary_metadata.observed_at.utcoffset() == timedelta(hours=5, minutes=30)


def test_o3_explicit_evaluation_window_precedes_single_timestamp_heuristic() -> None:
    ist = timezone(timedelta(hours=5, minutes=30))
    p_start = datetime(2026, 11, 28, 0, 0, tzinfo=timezone.utc)
    p_end = datetime(2026, 11, 28, 8, 0, tzinfo=timezone.utc)

    # 1. Explicit matching windows accept valid 1h sub-window (even in +05:30 offset and omitted observed_at)
    fb_start_ist = datetime(2026, 11, 28, 12, 30, tzinfo=ist)  # 07:00 UTC
    fb_end_ist = datetime(2026, 11, 28, 13, 30, tzinfo=ist)    # 08:00 UTC
    valid_explicit = evaluate_pollutant_sub_index(
        _measured(
            "o3", 225.0, avg_hours=8, observed_at=None, window_start=p_start, window_end=p_end,
            fallback_reading=_measured(
                "o3", 240.0, avg_hours=1, observed_at=None, window_start=fb_start_ist, window_end=fb_end_ist,
            ),
        )
    )
    assert valid_explicit.status == "valid"
    assert valid_explicit.fallback_used is True
    assert valid_explicit.sub_index == 307
    assert valid_explicit.fallback_metadata is not None
    assert valid_explicit.fallback_metadata.window_start == fb_start_ist
    assert valid_explicit.fallback_metadata.window_end == fb_end_ist

    # 2. Disjoint explicit window (08:00..09:00 UTC) MUST be rejected even though observed_at (08:45)
    #    would fall inside single-timestamp [T-8h, T+1h] around p_end (08:00 UTC).
    disjoint_explicit = evaluate_pollutant_sub_index(
        _measured(
            "o3", 225.0, avg_hours=8, observed_at=p_end, window_start=p_start, window_end=p_end,
            fallback_reading=_measured(
                "o3", 240.0, avg_hours=1,
                observed_at=datetime(2026, 11, 28, 8, 45, tzinfo=timezone.utc),
                window_start=datetime(2026, 11, 28, 8, 0, tzinfo=timezone.utc),
                window_end=datetime(2026, 11, 28, 9, 0, tzinfo=timezone.utc),
            ),
        )
    )
    assert disjoint_explicit.status == "incompatible_window"
    assert disjoint_explicit.sub_index is None

    # 3. Same-station, freshness, coverage_verified, and >=16h checks remain enforced even with valid windows
    bad_station = evaluate_pollutant_sub_index(
        _measured(
            "o3", 225.0, avg_hours=8, station_id="cpcb-dl-004", window_start=p_start, window_end=p_end,
            fallback_reading=_measured(
                "o3", 240.0, avg_hours=1, station_id="cpcb-dl-999",
                window_start=fb_start_ist, window_end=fb_end_ist,
            ),
        )
    )
    assert bad_station.status == "mismatched_station"

    unverified_cov = evaluate_pollutant_sub_index(
        _measured(
            "o3", 225.0, avg_hours=8, window_start=p_start, window_end=p_end,
            fallback_reading=_measured(
                "o3", 240.0, avg_hours=1, coverage_verified=False,
                window_start=fb_start_ist, window_end=fb_end_ist,
            ),
        )
    )
    assert unverified_cov.status == "unverified_coverage"


def test_unknown_freshness_fails_closed_for_primary_overall_and_fallback() -> None:
    # Primary reading with is_stale=None cannot be scored
    unknown_pm25 = evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, is_stale=None))
    assert unknown_pm25.status == "unverified_freshness"
    assert unknown_pm25.sub_index is None

    # Overall NAQI blocks when unknown freshness drops valid count below 3
    overall = compute_indian_naqi([
        _measured("pm2_5", 75.0, is_stale=None),
        _measured("pm10", 120.0, is_stale=False),
        _measured("no2", 50.0, is_stale=False),
    ])
    assert overall.status == "insufficient_data"
    assert overall.aqi is None
    assert overall.pollutant_results["pm2_5"].status == "unverified_freshness"

    # O3 1-hour fallback with is_stale=None also fails closed
    fb_unknown_freshness = _measured("o3", 240.0, avg_hours=1, is_stale=None)
    o3_res = evaluate_pollutant_sub_index(
        _measured("o3", 220.0, avg_hours=8, is_stale=False, fallback_reading=fb_unknown_freshness)
    )
    assert o3_res.status == "unverified_freshness"
    assert o3_res.sub_index is None


def test_ozone_fallback_missing_or_insufficient_coverage_blocks_8h_scoring() -> None:
    # 8h O3 > 208 without 1h fallback -> must NOT score from 8h value
    no_fb = evaluate_pollutant_sub_index(_measured("o3", 230.0, avg_hours=8))
    assert no_fb.status == "insufficient_data"
    assert no_fb.sub_index is None
    assert "1-hour" in (no_fb.reason or "")

    # 1h fallback with <16h station coverage is blocked under conservative engineering safeguard
    for invalid_fb_hours in (1, 14):
        insufficient_fb = _measured("o3", 250.0, avg_hours=1, valid_hours=invalid_fb_hours)
        blocked = evaluate_pollutant_sub_index(
            _measured("o3", 220.0, avg_hours=8, valid_hours=20, fallback_reading=insufficient_fb)
        )
        assert blocked.status == "insufficient_data"
        assert blocked.sub_index is None
        assert "conservative engineering safeguard" in (blocked.reason or "").lower()

    # 1h fallback with exactly 16h station coverage passes
    borderline_fb = _measured("o3", 250.0, avg_hours=1, valid_hours=16)
    accepted_16h = evaluate_pollutant_sub_index(
        _measured("o3", 220.0, avg_hours=8, valid_hours=20, fallback_reading=borderline_fb)
    )
    assert accepted_16h.status == "valid"
    assert accepted_16h.fallback_used is True
    assert accepted_16h.sub_index == 309

    # 1h fallback exceeding Severe threshold (>748) -> Severe category, score withheld
    severe_fb = _measured("o3", 760.4, avg_hours=1, valid_hours=18)
    severe_o3 = evaluate_pollutant_sub_index(
        _measured("o3", 225.0, avg_hours=8, valid_hours=20, fallback_reading=severe_fb)
    )
    assert severe_o3.status == "valid"
    assert severe_o3.fallback_used is True
    assert severe_o3.category == "Severe"
    assert severe_o3.exceeds_severe_threshold is True
    assert severe_o3.sub_index is None


@pytest.mark.parametrize(
    ("pollutant", "at_threshold", "just_above"),
    [
        ("pm2_5", 250.9, 251.0),
        ("pm10", 430.9, 431.0),
        ("no2", 400.9, 401.0),
        ("co", 34.09, 34.1),
        ("so2", 1600.9, 1601.0),
        ("nh3", 1800.9, 1801.0),
        ("pb", 3.59, 3.6),
    ],
)
def test_severe_thresholds_and_withheld_numeric_scores(
    pollutant: str, at_threshold: float, just_above: float
) -> None:
    below = evaluate_pollutant_sub_index(_measured(pollutant, at_threshold))
    assert below.status == "valid"
    assert below.sub_index == 400
    assert below.category == "Very Poor"
    assert below.exceeds_severe_threshold is False

    above = evaluate_pollutant_sub_index(_measured(pollutant, just_above))
    assert above.status == "valid"
    assert above.category == "Severe"
    assert above.exceeds_severe_threshold is True
    assert above.sub_index is None


def test_coverage_verified_defaults_to_false_fail_closed() -> None:
    default_input = NaqiPollutantInput(
        pollutant="pm2_5",
        value=75.0,
        unit="µg/m³",
        classification="measured",
        averaging_period_hours=24,
        valid_hours_count=20,
        is_stale=False,
    )
    assert default_input.coverage_verified is False
    sub = evaluate_pollutant_sub_index(default_input)
    assert sub.status == "unverified_coverage"
    assert sub.sub_index is None

    overall = compute_indian_naqi([
        default_input,
        NaqiPollutantInput(
            pollutant="pm10", value=120.0, unit="µg/m³", classification="measured",
            averaging_period_hours=24, valid_hours_count=20, is_stale=False,
        ),
        NaqiPollutantInput(
            pollutant="no2", value=60.0, unit="µg/m³", classification="measured",
            averaging_period_hours=24, valid_hours_count=20, is_stale=False,
        ),
    ])
    assert overall.status == "insufficient_data"
    assert overall.aqi is None


def test_severe_overall_withholds_unverified_numeric_extrapolation() -> None:
    overall = compute_indian_naqi([
        _measured("pm2_5", 310.4),
        _measured("pm10", 260.0),
        _measured("no2", 90.0),
    ])
    assert overall.status == "valid"
    assert overall.classification == "measured"
    assert overall.category == "Severe"
    assert overall.exceeds_severe_threshold is True
    assert overall.aqi is None
    assert overall.dominant_pollutant == "pm2_5"
    assert "withheld" in (overall.reason or "").lower()


def test_unit_validation_rejects_wrong_or_unknown_units() -> None:
    co_ug = evaluate_pollutant_sub_index(_measured("co", 2000.0, unit="µg/m³", avg_hours=8))
    assert co_ug.status == "invalid_unit"
    assert co_ug.sub_index is None

    pm_mg = evaluate_pollutant_sub_index(_measured("pm2_5", 0.05, unit="mg/m³", avg_hours=24))
    assert pm_mg.status == "invalid_unit"

    unknown_unit = evaluate_pollutant_sub_index(_measured("no2", 40.0, unit="unknown", avg_hours=24))
    assert unknown_unit.status == "invalid_unit"

    co_ascii = evaluate_pollutant_sub_index(_measured("co", 1.5, unit="mg/m3", avg_hours=8))
    assert co_ascii.status == "valid"
    assert co_ascii.sub_index == 73


def test_averaging_period_validation() -> None:
    assert evaluate_pollutant_sub_index(_measured("pm2_5", 80.0, avg_hours=8)).status == "invalid_averaging_period"
    assert evaluate_pollutant_sub_index(_measured("co", 2.0, unit="mg/m³", avg_hours=24)).status == "invalid_averaging_period"
    assert evaluate_pollutant_sub_index(_measured("o3", 90.0, unit="µg/m³", avg_hours=1)).status == "invalid_averaging_period"


def test_sixteen_hour_sufficiency_enforcement() -> None:
    assert evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=15)).status == "insufficient_data"
    boundary_ok = evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=16))
    assert boundary_ok.status == "valid" and boundary_ok.sub_index == 149
    assert evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=25)).status == "insufficient_data"
    assert evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=None)).status == "insufficient_data"


def test_stale_missing_and_invalid_values() -> None:
    assert evaluate_pollutant_sub_index(_measured("pm2_5", 90.0, is_stale=True)).status == "stale"
    assert evaluate_pollutant_sub_index(_measured("pm2_5", None)).status == "missing"
    assert evaluate_pollutant_sub_index(_measured("pm10", -5.0)).status == "invalid_value"
    assert evaluate_pollutant_sub_index(_measured("no2", math.nan)).status == "invalid_value"
    assert evaluate_pollutant_sub_index(_measured("methane", 12.0)).status == "invalid_value"


def test_minimum_three_pollutants_and_particulate_inclusion_rules() -> None:
    two_only = compute_indian_naqi([
        _measured("pm2_5", 90.0),
        _measured("no2", 80.0),
        _measured("so2", 40.0, valid_hours=12),
    ])
    assert two_only.status == "insufficient_data"
    assert two_only.aqi is None
    assert two_only.pollutant_results["pm2_5"].sub_index == 200
    assert two_only.pollutant_results["no2"].sub_index == 100

    gases_only = compute_indian_naqi([
        _measured("no2", 80.0),
        _measured("so2", 80.0),
        _measured("co", 2.0, unit="mg/m³", avg_hours=8),
    ])
    assert gases_only.status == "insufficient_data"
    assert gases_only.has_required_particulate is False
    assert gases_only.aqi is None

    with_pm10 = compute_indian_naqi([
        _measured("pm10", 250.0),
        _measured("no2", 80.0),
        _measured("co", 2.0, unit="mg/m³", avg_hours=8),
    ])
    assert with_pm10.status == "valid"
    assert with_pm10.aqi == 200
    assert with_pm10.dominant_pollutant == "pm10"


def test_overall_aqi_dominant_pollutant_and_ties() -> None:
    res = compute_indian_naqi([
        _measured("pm2_5", 185.0),
        _measured("pm10", 250.0),
        _measured("no2", 80.0),
        _measured("o3", 100.0, avg_hours=8),
    ])
    assert res.status == "valid"
    assert res.aqi == 350
    assert res.category == "Very Poor"
    assert res.dominant_pollutant == "pm2_5"

    tied = compute_indian_naqi([
        _measured("pm2_5", 60.0),
        _measured("pm10", 100.0),
        _measured("no2", 40.0),
    ])
    assert tied.status == "valid"
    assert tied.aqi == 100
    assert tied.dominant_pollutants == ["pm2_5", "pm10"]


def test_forecast_data_never_enters_indian_naqi() -> None:
    forecast_inputs = [
        NaqiPollutantInput(
            pollutant=pol,
            value=val,
            unit="µg/m³",
            classification="forecast",
            averaging_period_hours=24,
            valid_hours_count=24,
            coverage_verified=True,
        )
        for pol, val in [("pm2_5", 150.0), ("pm10", 220.0), ("no2", 90.0)]
    ]
    res = compute_indian_naqi(forecast_inputs)
    assert res.status == "insufficient_data"
    assert res.classification == "unavailable"
    assert res.aqi is None
    assert all(p.status == "ineligible_source" for p in res.pollutant_results.values())


def test_cpcb_single_timestamp_snapshot_refuses_official_naqi_without_coverage_proof() -> None:
    now = datetime.now(timezone.utc)
    snapshot = EnvironmentalSnapshot(
        location=GeoLocation(
            query="Delhi",
            resolved_name="Delhi",
            city="Delhi",
            country_code="IN",
            coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
            source="open_meteo_geocoding",
        ),
        ground_observation=StationObservationBundle(
            status="available",
            classification="measured",
            source="cpcb_data_gov_in",
            source_attribution="CPCB via data.gov.in",
            station_name="ITO, Delhi - CPCB",
            pollutants={
                "pm2_5": PollutantMeasurement(
                    pollutant="pm2_5", raw_parameter="PM2.5", value=160.0, unit="µg/m³",
                    observed_at=now, is_stale=False, classification="measured",
                ),
                "pm10": PollutantMeasurement(
                    pollutant="pm10", raw_parameter="PM10", value=270.0, unit="µg/m³",
                    observed_at=now, is_stale=False, classification="measured",
                ),
                "no2": PollutantMeasurement(
                    pollutant="no2", raw_parameter="NO2", value=95.0, unit="µg/m³",
                    observed_at=now, is_stale=False, classification="measured",
                ),
            },
            freshness=FreshnessMetadata(
                observed_at=now, retrieved_at=now, age_minutes=10.0, is_stale=False, stale_threshold_minutes=120
            ),
        ),
        forecast=ForecastBundle(
            status="available",
            classification="forecast",
            source="open_meteo",
            source_attribution="Open-Meteo",
            current_pollutants={
                "pm2_5": PollutantMeasurement(
                    pollutant="pm2_5", raw_parameter="pm2_5", value=145.0, unit="µg/m³",
                    observed_at=now, classification="forecast",
                )
            },
            current_model_indices=[
                ForecastModelIndex(index_system="us_aqi", value=198.0, is_indian_naqi=False)
            ],
            freshness=FreshnessMetadata(
                observed_at=now, retrieved_at=now, age_minutes=0.0, is_stale=False, stale_threshold_minutes=180
            ),
        ),
        warnings=[],
        retrieved_at=now,
    )

    interp = interpret_environmental_snapshot(snapshot)
    assert interp.indian_naqi.status == "insufficient_data"
    assert interp.indian_naqi.classification == "unavailable"
    assert interp.indian_naqi.aqi is None
    assert interp.indian_naqi.pollutant_results["pm2_5"].status == "unverified_coverage"
    assert interp.forecast_context.model_indices[0].is_indian_naqi is False


def test_air_quality_interpretation_endpoint(tmp_path) -> None:
    now = datetime.now(timezone.utc)
    settings = Settings(
        env="test",
        log_level="WARNING",
        database_url=f"sqlite:///{tmp_path / 'aqi_api.db'}",
        _env_file=None,
    )
    app = create_app(settings=settings)

    class _Geo:
        async def geocode(self, _q: str):
            return GeoLocation(
                query="Bengaluru", resolved_name="Bengaluru", city="Bengaluru", country_code="IN",
                coordinates=Coordinates(latitude=12.97, longitude=77.59), source="stub",
            )

    class _Fc:
        async def fetch_forecast(self, _loc):
            return ForecastBundle(
                status="available", classification="forecast", source="open_meteo",
                source_attribution="Open-Meteo",
                current_model_indices=[
                    ForecastModelIndex(index_system="european_aqi", value=48.0, is_indian_naqi=False)
                ],
                freshness=FreshnessMetadata(
                    observed_at=now, retrieved_at=now, age_minutes=0.0, is_stale=False, stale_threshold_minutes=180
                ),
            )

    class _Obs:
        source_name = "cpcb_data_gov_in"

        async def fetch_observations(self, _loc):
            return StationObservationBundle(
                status="unconfigured", classification="unavailable", source="cpcb_data_gov_in",
                source_attribution="CPCB",
                freshness=FreshnessMetadata(
                    observed_at=None, retrieved_at=now, age_minutes=None, is_stale=True, stale_threshold_minutes=120
                ),
                status_reason="DATA_GOV_IN_API_KEY is not configured.",
            )

    with TestClient(app) as client:
        app.state.environmental_service = EnvironmentalDataService(
            geocoder=_Geo(), forecast_provider=_Fc(), ground_providers=[_Obs()],
        )
        res = client.get("/api/v1/air-quality/interpretation", params={"location": "Bengaluru"})
        assert res.status_code == 200
        body = res.json()
        assert body["indian_naqi"]["status"] == "unavailable"
        assert body["indian_naqi"]["aqi"] is None
        assert body["forecast_context"]["model_indices"][0]["is_indian_naqi"] is False


# ---------------------------------------------------------------------------
# Phase 9 regression — float("inf") and negative concentration edge cases
# ---------------------------------------------------------------------------

def test_inf_and_very_negative_concentration_treated_as_invalid_value() -> None:
    """float('inf'), float('-inf'), and large negative values must yield 'invalid_value'."""
    assert evaluate_pollutant_sub_index(_measured("pm2_5", float("inf"))).status == "invalid_value"
    assert evaluate_pollutant_sub_index(_measured("pm2_5", float("-inf"))).status == "invalid_value"
    assert evaluate_pollutant_sub_index(_measured("pm10", -1.0)).status == "invalid_value"
    # Inf propagated into overall NAQI must not produce a numeric AQI
    overall = compute_indian_naqi([
        _measured("pm2_5", float("inf")),
        _measured("pm10", 120.0),
        _measured("no2", 60.0),
    ])
    assert overall.aqi is None
