from datetime import datetime, timezone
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
)


def _measured(
    pollutant: str,
    value: float | None,
    unit: str | None = None,
    avg_hours: int | None = None,
    valid_hours: int | None = 20,
    is_stale: bool = False,
) -> NaqiPollutantInput:
    spec = NAQI_SPECS.get(pollutant)
    return NaqiPollutantInput(
        pollutant=pollutant,
        value=value,
        unit=unit if unit is not None else (spec.required_unit if spec else "unknown"),
        classification="measured",
        averaging_period_hours=avg_hours if avg_hours is not None else (spec.averaging_period_hours if spec else 24),
        valid_hours_count=valid_hours,
        is_stale=is_stale,
        coverage_verified=True,
    )


@pytest.mark.parametrize(
    ("pollutant", "unit", "avg_hours", "points"),
    [
        ("pm10", "µg/m³", 24, [(0, 0), (50, 50), (51, 51), (100, 100), (101, 101), (250, 200), (251, 201), (350, 300), (351, 301), (430, 400)]),
        ("pm2_5", "µg/m³", 24, [(0, 0), (30, 50), (31, 51), (60, 100), (61, 101), (90, 200), (91, 201), (120, 300), (121, 301), (250, 400)]),
        ("no2", "µg/m³", 24, [(0, 0), (40, 50), (41, 51), (80, 100), (81, 101), (180, 200), (181, 201), (280, 300), (281, 301), (400, 400)]),
        ("o3", "µg/m³", 8, [(0, 0), (50, 50), (51, 51), (100, 100), (101, 101), (168, 200), (169, 201), (208, 300), (209, 301), (748, 400)]),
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


def test_cpcb_published_reference_examples_and_gap_interpolation() -> None:
    # CPCB "About National AQI" PM2.5 reference points: 31 -> 51, 45 -> 75, 58 -> 97, 60 -> 100
    for conc, expected in [(31.0, 51), (45.0, 75), (58.0, 97), (60.0, 100)]:
        res = evaluate_pollutant_sub_index(_measured("pm2_5", conc))
        assert res.status == "valid"
        assert res.sub_index == expected
        assert res.category == "Satisfactory"

    # Engineering gap interpolation for continuous reading strictly between 30 and 31
    gap_low = evaluate_pollutant_sub_index(_measured("pm2_5", 30.2))
    gap_mid = evaluate_pollutant_sub_index(_measured("pm2_5", 30.5))
    assert gap_low.status == "valid" and gap_low.sub_index == 50
    assert gap_mid.status == "valid" and gap_mid.sub_index == 51

    # CO interpolation inside Moderate bracket [2.1, 10.0] -> [101, 200]
    co_mid = evaluate_pollutant_sub_index(_measured("co", 6.05, unit="mg/m³", avg_hours=8))
    assert co_mid.sub_index == 151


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


def test_severe_exceedance_withholds_unverified_numeric_extrapolation() -> None:
    severe_pm25 = evaluate_pollutant_sub_index(_measured("pm2_5", 310.0))
    assert severe_pm25.status == "valid"
    assert severe_pm25.concentration == 310.0
    assert severe_pm25.category == "Severe"
    assert severe_pm25.exceeds_severe_threshold is True
    assert severe_pm25.sub_index is None

    overall = compute_indian_naqi([
        _measured("pm2_5", 310.0),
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
    bad_pm25 = evaluate_pollutant_sub_index(_measured("pm2_5", 80.0, avg_hours=8))
    assert bad_pm25.status == "invalid_averaging_period"

    bad_co = evaluate_pollutant_sub_index(_measured("co", 2.0, unit="mg/m³", avg_hours=24))
    assert bad_co.status == "invalid_averaging_period"

    bad_o3 = evaluate_pollutant_sub_index(_measured("o3", 90.0, unit="µg/m³", avg_hours=1))
    assert bad_o3.status == "invalid_averaging_period"


def test_sixteen_hour_sufficiency_enforcement() -> None:
    too_few = evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=15))
    assert too_few.status == "insufficient_data"
    assert too_few.sub_index is None

    boundary_ok = evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=16))
    assert boundary_ok.status == "valid"
    assert boundary_ok.sub_index == 149

    over_24 = evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=25))
    assert over_24.status == "insufficient_data"

    missing_hours = evaluate_pollutant_sub_index(_measured("pm2_5", 75.0, valid_hours=None))
    assert missing_hours.status == "insufficient_data"


def test_stale_missing_and_invalid_values() -> None:
    stale = evaluate_pollutant_sub_index(_measured("pm2_5", 90.0, is_stale=True))
    assert stale.status == "stale"
    assert stale.sub_index is None

    missing = evaluate_pollutant_sub_index(_measured("pm2_5", None))
    assert missing.status == "missing"

    neg = evaluate_pollutant_sub_index(_measured("pm10", -5.0))
    assert neg.status == "invalid_value"

    nan_val = evaluate_pollutant_sub_index(_measured("no2", math.nan))
    assert nan_val.status == "invalid_value"

    unknown_pol = evaluate_pollutant_sub_index(_measured("methane", 12.0))
    assert unknown_pol.status == "invalid_value"


def test_minimum_three_pollutants_and_particulate_inclusion_rules() -> None:
    # Only 2 valid pollutants: individual sub-indices calculated, overall NAQI insufficient
    two_only = compute_indian_naqi([
        _measured("pm2_5", 90.0),
        _measured("no2", 80.0),
        _measured("so2", 40.0, valid_hours=12),
    ])
    assert two_only.status == "insufficient_data"
    assert two_only.aqi is None
    assert two_only.pollutant_results["pm2_5"].sub_index == 200
    assert two_only.pollutant_results["no2"].sub_index == 100
    assert two_only.pollutant_results["so2"].status == "insufficient_data"

    # 3 valid gaseous pollutants WITHOUT PM2.5 or PM10 -> overall NAQI insufficient
    gases_only = compute_indian_naqi([
        _measured("no2", 80.0),
        _measured("so2", 80.0),
        _measured("co", 2.0, unit="mg/m³", avg_hours=8),
    ])
    assert gases_only.status == "insufficient_data"
    assert gases_only.has_required_particulate is False
    assert gases_only.valid_pollutant_count == 3
    assert gases_only.aqi is None

    # Adding valid PM10 satisfies minimum 3 + particulate rule
    with_pm10 = compute_indian_naqi([
        _measured("pm10", 250.0),
        _measured("no2", 80.0),
        _measured("co", 2.0, unit="mg/m³", avg_hours=8),
    ])
    assert with_pm10.status == "valid"
    assert with_pm10.classification == "measured"
    assert with_pm10.aqi == 200
    assert with_pm10.category == "Moderate"
    assert with_pm10.dominant_pollutant == "pm10"


def test_overall_aqi_dominant_pollutant_and_ties() -> None:
    res = compute_indian_naqi([
        _measured("pm2_5", 185.0),  # 350 Very Poor
        _measured("pm10", 250.0),   # 200 Moderate
        _measured("no2", 80.0),     # 100 Satisfactory
        _measured("o3", 100.0, avg_hours=8),  # 100 Satisfactory
    ])
    assert res.status == "valid"
    assert res.aqi == 350
    assert res.category == "Very Poor"
    assert res.dominant_pollutant == "pm2_5"
    assert res.dominant_pollutants == ["pm2_5"]

    tied = compute_indian_naqi([
        _measured("pm2_5", 60.0),  # 100
        _measured("pm10", 100.0),  # 100
        _measured("no2", 40.0),    # 50
    ])
    assert tied.status == "valid"
    assert tied.aqi == 100
    assert tied.dominant_pollutants == ["pm2_5", "pm10"]


def test_forecast_data_never_enters_indian_naqi() -> None:
    forecast_inputs = [
        NaqiPollutantInput(
            pollutant="pm2_5",
            value=150.0,
            unit="µg/m³",
            classification="forecast",
            averaging_period_hours=24,
            valid_hours_count=24,
        ),
        NaqiPollutantInput(
            pollutant="pm10",
            value=220.0,
            unit="µg/m³",
            classification="forecast",
            averaging_period_hours=24,
            valid_hours_count=24,
        ),
        NaqiPollutantInput(
            pollutant="no2",
            value=90.0,
            unit="µg/m³",
            classification="forecast",
            averaging_period_hours=24,
            valid_hours_count=24,
        ),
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
                    pollutant="pm2_5",
                    raw_parameter="PM2.5",
                    value=160.0,
                    unit="µg/m³",
                    observed_at=now,
                    is_stale=False,
                    classification="measured",
                ),
                "pm10": PollutantMeasurement(
                    pollutant="pm10",
                    raw_parameter="PM10",
                    value=270.0,
                    unit="µg/m³",
                    observed_at=now,
                    is_stale=False,
                    classification="measured",
                ),
                "no2": PollutantMeasurement(
                    pollutant="no2",
                    raw_parameter="NO2",
                    value=95.0,
                    unit="µg/m³",
                    observed_at=now,
                    is_stale=False,
                    classification="measured",
                ),
            },
            freshness=FreshnessMetadata(
                observed_at=now,
                retrieved_at=now,
                age_minutes=10.0,
                is_stale=False,
                stale_threshold_minutes=120,
            ),
        ),
        forecast=ForecastBundle(
            status="available",
            classification="forecast",
            source="open_meteo",
            source_attribution="Open-Meteo",
            current_pollutants={
                "pm2_5": PollutantMeasurement(
                    pollutant="pm2_5",
                    raw_parameter="pm2_5",
                    value=145.0,
                    unit="µg/m³",
                    observed_at=now,
                    classification="forecast",
                )
            },
            current_model_indices=[
                ForecastModelIndex(index_system="us_aqi", value=198.0, is_indian_naqi=False)
            ],
            freshness=FreshnessMetadata(
                observed_at=now,
                retrieved_at=now,
                age_minutes=0.0,
                is_stale=False,
                stale_threshold_minutes=180,
            ),
        ),
        warnings=[],
        retrieved_at=now,
    )

    interp = interpret_environmental_snapshot(snapshot)
    assert interp.indian_naqi.status == "insufficient_data"
    assert interp.indian_naqi.classification == "unavailable"
    assert interp.indian_naqi.aqi is None
    assert "16-hour" in (interp.indian_naqi.reason or "")
    assert interp.indian_naqi.pollutant_results["pm2_5"].status == "unverified_coverage"
    assert interp.forecast_context.classification == "forecast"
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
                query="Bengaluru",
                resolved_name="Bengaluru",
                city="Bengaluru",
                country_code="IN",
                coordinates=Coordinates(latitude=12.97, longitude=77.59),
                source="stub",
            )

    class _Fc:
        async def fetch_forecast(self, _loc):
            return ForecastBundle(
                status="available",
                classification="forecast",
                source="open_meteo",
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
                status="unconfigured",
                classification="unavailable",
                source="cpcb_data_gov_in",
                source_attribution="CPCB",
                freshness=FreshnessMetadata(
                    observed_at=None, retrieved_at=now, age_minutes=None, is_stale=True, stale_threshold_minutes=120
                ),
                status_reason="DATA_GOV_IN_API_KEY is not configured.",
            )

    with TestClient(app) as client:
        app.state.environmental_service = EnvironmentalDataService(
            geocoder=_Geo(),
            forecast_provider=_Fc(),
            ground_providers=[_Obs()],
        )
        res = client.get("/api/v1/air-quality/interpretation", params={"location": "Bengaluru"})
        assert res.status_code == 200
        body = res.json()
        assert body["indian_naqi"]["status"] == "unavailable"
        assert body["indian_naqi"]["aqi"] is None
        assert body["forecast_context"]["model_indices"][0]["is_indian_naqi"] is False
