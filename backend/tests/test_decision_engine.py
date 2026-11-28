from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings
from app.core.errors import AppError
from app.main import create_app
from app.schemas.aqi import AirQualityInterpretationResponse, ForecastContextSummary, IndianNaqiResult
from app.schemas.decision import (
    DecisionEngineInput,
    HouseholdContextInput,
    IndoorObservationInput,
    RecommendationRequest,
)
from app.schemas.environmental import (
    Coordinates,
    EnvironmentalSnapshot,
    ForecastBundle,
    ForecastModelIndex,
    FreshnessMetadata,
    GeoLocation,
    HourlyForecastPointNormalized,
    PollutantMeasurement,
    StationObservationBundle,
    WeatherSnapshot,
)
from app.services.decision_engine import evaluate_recommendations
from app.services.decision_rules import DECISION_RULES, DecisionRuleSpec, RuleMatchResult
from app.services.environmental import EnvironmentalDataService

_NOW = datetime(2026, 11, 28, 10, 0, tzinfo=timezone.utc)


def _loc(query: str = "Delhi") -> GeoLocation:
    return GeoLocation(
        query=query,
        resolved_name=query,
        city=query,
        country="India",
        country_code="IN",
        timezone="Asia/Kolkata",
        coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
        source="open_meteo_geocoding",
    )


def _fresh(stale: bool = False, obs_at: datetime | None = _NOW) -> FreshnessMetadata:
    return FreshnessMetadata(
        observed_at=obs_at,
        retrieved_at=_NOW,
        age_minutes=15.0 if not stale else 240.0,
        is_stale=stale,
        stale_threshold_minutes=120,
    )


def _poll(
    name: str,
    val: float | None,
    *,
    unit: str = "µg/m³",
    classification: str = "measured",
    is_stale: bool | None = False,
) -> PollutantMeasurement:
    return PollutantMeasurement(
        pollutant=name,
        raw_parameter=name.upper(),
        value=val,
        unit=unit,
        observed_at=_NOW - timedelta(minutes=15) if not is_stale else _NOW - timedelta(hours=5),
        age_minutes=15.0 if not is_stale else 300.0,
        is_stale=is_stale,
        classification=classification,  # type: ignore[arg-type]
    )


def _build_fixture(
    *,
    naqi_status: str = "valid",
    naqi_value: int | None = 340,
    naqi_category: str | None = "Very Poor",
    naqi_severe: bool = False,
    naqi_dominant: str | None = "pm2_5",
    station_status: str = "available",
    station_pm25: float | None = 170.0,
    station_pm10: float | None = 280.0,
    station_stale: bool | None = False,
    forecast_status: str = "available",
    forecast_stale: bool = False,
    forecast_pm25: float | None = 155.0,
    forecast_pm10: float | None = 260.0,
    wind_kmh: float | None = 4.0,
    blh_m: float | None = 220.0,
    include_lowest_hour: bool = True,
    household: HouseholdContextInput | None = None,
    max_recommendations: int = 20,
    include_general_precaution_when_unavailable: bool = True,
) -> DecisionEngineInput:
    obs_polls: dict[str, PollutantMeasurement] = {}
    if station_status == "available":
        if station_pm25 is not None:
            obs_polls["pm2_5"] = _poll("pm2_5", station_pm25, is_stale=station_stale)
        if station_pm10 is not None:
            obs_polls["pm10"] = _poll("pm10", station_pm10, is_stale=station_stale)

    obs = StationObservationBundle(
        status=station_status,  # type: ignore[arg-type]
        classification="measured" if station_status in {"available", "stale"} else "unavailable",
        source="cpcb_data_gov_in",
        source_attribution="CPCB via data.gov.in",
        station_id="cpcb-dl-01",
        station_name="ITO, Delhi",
        pollutants=obs_polls,
        freshness=_fresh(stale=bool(station_stale), obs_at=_NOW if station_status == "available" else None),
        status_reason=None if station_status == "available" else f"Station status: {station_status}.",
    )

    hourly: list[HourlyForecastPointNormalized] = []
    if forecast_status == "available" and include_lowest_hour:
        hourly = [
            HourlyForecastPointNormalized(
                timestamp=_NOW + timedelta(hours=1),
                pollutants={"pm2_5": _poll("pm2_5", forecast_pm25 or 140.0, classification="forecast")},
            ),
            HourlyForecastPointNormalized(
                timestamp=_NOW + timedelta(hours=5),
                pollutants={"pm2_5": _poll("pm2_5", 82.0, classification="forecast")},
            ),
        ]

    fc_polls: dict[str, PollutantMeasurement] = {}
    if forecast_status == "available":
        if forecast_pm25 is not None:
            fc_polls["pm2_5"] = _poll("pm2_5", forecast_pm25, classification="forecast", is_stale=forecast_stale)
        if forecast_pm10 is not None:
            fc_polls["pm10"] = _poll("pm10", forecast_pm10, classification="forecast", is_stale=forecast_stale)

    fc = ForecastBundle(
        status=forecast_status,  # type: ignore[arg-type]
        classification="forecast" if forecast_status == "available" else "unavailable",
        source="open_meteo",
        source_attribution="Open-Meteo",
        current_pollutants=fc_polls,
        current_model_indices=(
            [ForecastModelIndex(index_system="us_aqi", value=195.0, is_indian_naqi=False)]
            if forecast_status == "available"
            else []
        ),
        current_weather=WeatherSnapshot(wind_speed_kmh=wind_kmh, boundary_layer_height_m=blh_m)
        if forecast_status == "available"
        else None,
        hourly=hourly,
        freshness=_fresh(stale=forecast_stale),
        status_reason=None if forecast_status == "available" else "Forecast unavailable.",
    )

    naqi = IndianNaqiResult(
        status=naqi_status,  # type: ignore[arg-type]
        classification="measured" if naqi_status == "valid" else "unavailable",
        aqi=naqi_value if naqi_status == "valid" and not naqi_severe else None,
        category=naqi_category if naqi_status == "valid" else None,  # type: ignore[arg-type]
        exceeds_severe_threshold=naqi_severe,
        dominant_pollutant=naqi_dominant if naqi_status == "valid" else None,
        valid_pollutant_count=3 if naqi_status == "valid" else 0,
        has_required_particulate=naqi_status == "valid",
        reason=(
            None
            if naqi_status == "valid"
            else "Official CPCB NAQI requires verified >=16h coverage."
        ),
    )

    snapshot = EnvironmentalSnapshot(
        location=_loc(),
        ground_observation=obs,
        forecast=fc,
        retrieved_at=_NOW,
    )
    interp = AirQualityInterpretationResponse(
        location=_loc(),
        indian_naqi=naqi,
        ground_station_status=obs.status,
        ground_station_source=obs.source,
        ground_station_name=obs.station_name,
        ground_freshness=obs.freshness,
        forecast_context=ForecastContextSummary(
            status=fc.status,
            classification=fc.classification,
            source=fc.source,
            source_attribution=fc.source_attribution,
            pm2_5_ugm3=forecast_pm25,
            pm10_ugm3=forecast_pm10,
            model_indices=fc.current_model_indices,
            weather=fc.current_weather,
            freshness=fc.freshness,
            note="Model forecast only.",
        ),
        evaluated_at=_NOW,
    )
    return DecisionEngineInput(
        snapshot=snapshot,
        interpretation=interp,
        household=household or HouseholdContextInput(),
        max_recommendations=max_recommendations,
        include_general_precaution_when_unavailable=include_general_precaution_when_unavailable,
        evaluated_at=_NOW,
    )


def test_every_rule_in_catalogue_can_trigger_deterministically() -> None:
    triggered_ids: set[str] = set()

    # Scenario A: Severe/Very Poor measured NAQI with sensitive household, HEPA, exhaust, incense, car commute, house
    res_high = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=345,
            naqi_category="Very Poor",
            naqi_dominant="pm10",
            station_pm25=175.0,
            station_pm10=360.0,
            household=HouseholdContextInput(
                occupants_count=4,
                has_children=True,
                has_older_adults=True,
                respiratory_sensitivity=True,
                home_type="independent_house",
                has_hepa_purifier=True,
                has_kitchen_exhaust=True,
                budget_tier="flexible",
                commute_mode="car_or_cab",
                outdoor_exercise_planned=True,
                uses_solid_fuel_or_incense=True,
                masks_available=True,
            ),
        )
    )
    triggered_ids.update(r.id for r in res_high.recommendations)

    # Scenario B: Poor NAQI WITHOUT HEPA purifier (triggers low-cost draught gap seal)
    res_no_hepa = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=240,
            naqi_category="Poor",
            station_pm25=102.0,
            household=HouseholdContextInput(has_hepa_purifier=False, budget_tier="low_cost"),
        )
    )
    triggered_ids.update(r.id for r in res_no_hepa.recommendations)

    # Scenario C: Clean Good NAQI (triggers cross-ventilation)
    res_clean = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=38,
            naqi_category="Good",
            station_pm25=22.0,
            station_pm10=40.0,
            forecast_pm25=25.0,
            forecast_pm10=42.0,
            wind_kmh=14.0,
            blh_m=800.0,
            household=HouseholdContextInput(supports_cross_ventilation=True),
        )
    )
    triggered_ids.update(r.id for r in res_clean.recommendations)

    # Scenario D: Unavailable / stale telemetry -> general low-cost precaution
    res_unavail = evaluate_recommendations(
        _build_fixture(
            naqi_status="unavailable",
            station_status="unavailable",
            forecast_status="unavailable",
        )
    )
    triggered_ids.update(r.id for r in res_unavail.recommendations)

    expected_all_rule_ids = {r.rule_id for r in DECISION_RULES}
    assert triggered_ids == expected_all_rule_ids


def test_all_priority_levels_and_goal_separation() -> None:
    res = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=340,
            naqi_category="Very Poor",
            household=HouseholdContextInput(
                has_children=True,
                has_hepa_purifier=True,
                has_kitchen_exhaust=True,
                commute_mode="car_or_cab",
                outdoor_exercise_planned=True,
                uses_solid_fuel_or_incense=True,
                masks_available=True,
            ),
        )
    )
    priorities_seen = {r.priority for r in res.recommendations}
    assert {"critical", "high", "medium"}.issubset(priorities_seen)

    res_low_prio = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=38,
            naqi_category="Good",
            station_pm25=20.0,
            station_pm10=38.0,
            household=HouseholdContextInput(supports_cross_ventilation=True, commute_mode="car_or_cab"),
        )
    )
    priorities_seen.update(r.priority for r in res_low_prio.recommendations)
    assert {"critical", "high", "medium", "low"}.issubset(priorities_seen)

    by_id = {r.id: r for r in res.recommendations}
    assert by_id["EXP-PURIFIER-RUN-HIGH"].goal_type == "exposure_protection"
    assert by_id["EXP-OUTDOOR-CURTAIL-HIGH"].goal_type == "exposure_protection"
    assert by_id["EMI-COMMUTE-PUBLIC-TRANSIT-SHIFT"].goal_type == "emissions_reduction"
    assert by_id["EMI-SOURCE-AVOID-INDOOR-COMBUSTION"].goal_type == "emissions_reduction"
    assert res.exposure_protection_count + res.emissions_reduction_count == len(res.recommendations)


def test_unknown_vs_explicit_false_and_infeasible_household_constraints() -> None:
    res = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=260,
            naqi_category="Poor",
            station_pm25=105.0,
            household=HouseholdContextInput(
                has_hepa_purifier=None,  # unknown -> must NOT assume HEPA ownership
                has_kitchen_exhaust=False,
                outdoor_exercise_planned=False,
                uses_solid_fuel_or_incense=False,
                masks_available=None,
                budget_tier="free",  # cannot assume mask purchase
                commute_mode="work_from_home",
            ),
        )
    )
    hc = res.evidence.household_context
    assert "has_hepa_purifier" in hc.unknown_fields
    assert "has_kitchen_exhaust" in hc.explicit_false_fields
    assert "budget_tier" in hc.provided_fields

    emitted_ids = {r.id for r in res.recommendations}
    suppressed = {s.rule_id: s for s in res.suppressed_rules}
    assert "EXP-PURIFIER-RUN-HIGH" not in emitted_ids
    assert suppressed["EXP-PURIFIER-RUN-HIGH"].suppression_type == "infeasible_for_household"
    assert "not supplied" in suppressed["EXP-PURIFIER-RUN-HIGH"].reason
    assert suppressed["EXP-COOK-EXHAUST-USE"].suppression_type == "infeasible_for_household"
    assert suppressed["EXP-OUTDOOR-RETIME-MODERATE"].suppression_type == "infeasible_for_household"
    assert suppressed["EXP-OUTDOOR-MASK-TRANSIT"].suppression_type == "infeasible_for_household"
    assert suppressed["EMI-SOURCE-AVOID-INDOOR-COMBUSTION"].suppression_type == "infeasible_for_household"
    assert suppressed["EMI-COMMUTE-PUBLIC-TRANSIT-SHIFT"].suppression_type == "infeasible_for_household"


def test_stale_observations_unavailable_pollutants_and_forecast_only() -> None:
    # 1. Both station and forecast stale -> no pollution escalation
    stale_all = evaluate_recommendations(
        _build_fixture(
            naqi_status="insufficient_data",
            station_status="available",
            station_pm25=380.0,
            station_stale=True,
            forecast_status="available",
            forecast_stale=True,
        )
    )
    assert stale_all.evidence.measured_freshness_status == "stale"
    assert [r.id for r in stale_all.recommendations] == ["EXP-LOWCOST-UNVERIFIED-GENERAL"]

    # 2. Station unavailable, fresh Open-Meteo forecast only -> low confidence, explicitly non-NAQI
    fc_only = evaluate_recommendations(
        _build_fixture(
            naqi_status="unavailable",
            station_status="unavailable",
            forecast_status="available",
            forecast_pm25=140.0,
        )
    )
    assert fc_only.evidence.naqi_status == "unavailable"
    assert fc_only.evidence.forecast_is_indian_naqi is False
    assert all(r.confidence == "low" for r in fc_only.recommendations)
    assert any("fresh forecast estimates" in note for note in fc_only.evidence.limitations)


def test_severe_naqi_with_withheld_score_and_conflicting_evidence() -> None:
    # 1. Verified Severe NAQI has aqi=None preserved cleanly
    severe_res = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=None,
            naqi_category="Severe",
            naqi_severe=True,
            station_pm25=320.0,
            forecast_pm25=40.0,  # large measured-vs-forecast disagreement!
            household=HouseholdContextInput(has_children=True),
        )
    )
    assert severe_res.evidence.naqi_value is None
    assert severe_res.evidence.naqi_category == "Severe"
    assert severe_res.recommendations[0].priority == "critical"
    assert any("Measured ground station vs. Open-Meteo" in c.topic for c in severe_res.evidence.conflicts)

    # 2. Measured indoor PM2.5 worse than outdoor without HEPA -> seals suppressed, ventilation wins
    indoor_high = evaluate_recommendations(
        _build_fixture(
            naqi_status="valid",
            naqi_value=230,
            naqi_category="Poor",
            station_pm25=110.0,
            household=HouseholdContextInput(
                has_hepa_purifier=False,
                supports_cross_ventilation=True,
                indoor_observations=[
                    IndoorObservationInput(
                        zone_name="Kitchen",
                        pm2_5=195.0,
                        classification="measured",
                        observed_at=_NOW,
                        is_stale=False,
                    )
                ],
            ),
        )
    )
    emitted_ids = {r.id for r in indoor_high.recommendations}
    suppressed = {s.rule_id: s for s in indoor_high.suppressed_rules}
    assert "EXP-VENT-CROSS-CLEANER-WINDOW" in emitted_ids
    assert "EXP-VENT-SEAL-OUTDOOR-HIGH" not in emitted_ids
    assert suppressed["EXP-VENT-SEAL-OUTDOOR-HIGH"].suppression_type == "conflict_resolution"
    assert any("Indoor PM2.5 higher than outdoor" in c.topic for c in indoor_high.evidence.conflicts)


def test_duplicate_suppression_conflict_group_tie_breaking_and_repeatability() -> None:
    fixture = _build_fixture(naqi_status="valid", naqi_value=150, naqi_category="Moderate")

    def _always_tie(ctx, _hh, _g) -> RuleMatchResult:
        return RuleMatchResult(
            matched=True,
            priority="medium",
            severity_score=20,
            relevance_score=15,
            feasibility_score=20,
            confidence="medium",
            reason="Deterministic tie test.",
        )

    custom_rules = (
        DecisionRuleSpec(
            rule_id="RULE-Z-SECOND",
            rule_version="test",
            goal_type="exposure_protection",
            category="outdoor_activity",
            conflict_group="shared_group",
            effort="minimal",
            cost_classification="free",
            title="Tie winner or loser Z",
            description="Test.",
            evaluator=_always_tie,
        ),
        DecisionRuleSpec(
            rule_id="RULE-A-FIRST",
            rule_version="test",
            goal_type="exposure_protection",
            category="outdoor_activity",
            conflict_group="shared_group",
            effort="minimal",
            cost_classification="free",
            title="Tie winner A",
            description="Test.",
            evaluator=_always_tie,
        ),
        DecisionRuleSpec(
            rule_id="RULE-A-FIRST",
            rule_version="test",
            goal_type="exposure_protection",
            category="outdoor_activity",
            conflict_group="shared_group",
            effort="minimal",
            cost_classification="free",
            title="Duplicate ID",
            description="Test.",
            evaluator=_always_tie,
        ),
    )

    out1 = evaluate_recommendations(fixture, rules=custom_rules)
    out2 = evaluate_recommendations(fixture, rules=custom_rules)
    assert out1.model_dump_json() == out2.model_dump_json()
    assert [r.id for r in out1.recommendations] == ["RULE-A-FIRST"]
    assert [(s.rule_id, s.suppression_type) for s in out1.suppressed_rules] == [
        ("RULE-A-FIRST", "duplicate_group"),
        ("RULE-Z-SECOND", "conflict_resolution"),
    ]


def test_empty_recommendation_sets() -> None:
    empty_limit = evaluate_recommendations(_build_fixture(max_recommendations=0))
    assert empty_limit.recommendations == []
    assert empty_limit.empty_reason is not None

    empty_unavail = evaluate_recommendations(
        _build_fixture(
            naqi_status="unavailable",
            station_status="unavailable",
            forecast_status="unavailable",
            include_general_precaution_when_unavailable=False,
        )
    )
    assert empty_unavail.recommendations == []
    assert "unavailable" in (empty_unavail.empty_reason or "").lower()

    empty_excluded = evaluate_recommendations(
        _build_fixture(
            naqi_status="unavailable",
            station_status="unavailable",
            forecast_status="unavailable",
            household=HouseholdContextInput(excluded_categories=["low_cost_protection"]),
        )
    )
    assert empty_excluded.recommendations == []


def test_request_validation_and_recommendations_endpoint(tmp_path) -> None:
    # Request validator checks
    with pytest.raises(ValueError, match="location query"):
        RecommendationRequest()
    with pytest.raises(ValueError, match="Both latitude and longitude"):
        RecommendationRequest(latitude=28.6)
    with pytest.raises(ValueError, match="timezone-aware"):
        IndoorObservationInput(
            zone_name="Bedroom",
            pm2_5=55.0,
            classification="measured",
            observed_at=datetime(2026, 11, 28, 10, 0),
        )

    settings = Settings(
        env="test",
        log_level="WARNING",
        database_url=f"sqlite:///{tmp_path / 'phase4_api.db'}",
        _env_file=None,
    )
    app = create_app(settings=settings)
    base = _build_fixture(naqi_status="insufficient_data", station_pm25=165.0)

    class _Geo:
        async def geocode(self, q: str):
            if q == "NowherePlace":
                raise AppError("location_not_found", "Could not resolve location.", status_code=404)
            return _loc(q)

    class _Fc:
        async def fetch_forecast(self, _loc):
            return base.snapshot.forecast

    class _Obs:
        source_name = "cpcb_data_gov_in"

        async def fetch_observations(self, _loc):
            return base.snapshot.ground_observation

    with TestClient(app) as client:
        app.state.environmental_service = EnvironmentalDataService(
            geocoder=_Geo(),
            forecast_provider=_Fc(),
            ground_providers=[_Obs()],
        )

        ok_res = client.post(
            "/api/v1/recommendations",
            json={
                "location": "Delhi",
                "household": {
                    "has_children": True,
                    "has_hepa_purifier": True,
                    "commute_mode": "car_or_cab",
                },
                "max_recommendations": 5,
            },
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["engine_version"] == "phase4-v1.0.0"
        assert body["evidence"]["naqi_status"] == "insufficient_data"
        assert body["evidence"]["naqi_value"] is None
        assert body["evidence"]["forecast_is_indian_naqi"] is False
        assert 1 <= len(body["recommendations"]) <= 5

        bad_req = client.post("/api/v1/recommendations", json={"household": {}})
        assert bad_req.status_code == 422
        assert bad_req.json()["code"] == "validation_error"

        not_found = client.post("/api/v1/recommendations", json={"location": "NowherePlace"})
        assert not_found.status_code == 404
        assert not_found.json()["code"] == "location_not_found"


def test_forecast_pollutant_level_freshness_enforced_with_fresh_bundle() -> None:
    # 0a. Stale-status bundle (status="stale", classification="forecast", freshness.is_stale=False)
    #     with individually fresh pollutants and hourly windows -> MUST report 'stale' and exclude all values
    stale_status_fx = _build_fixture(
        naqi_status="unavailable",
        station_status="unavailable",
        forecast_status="available",
        forecast_stale=False,
        forecast_pm25=240.0,
        forecast_pm10=380.0,
    )
    stale_status_fx.snapshot.forecast.status = "stale"
    stale_status_fx.snapshot.forecast.current_pollutants["pm2_5"].is_stale = False
    stale_status_fx.snapshot.forecast.current_pollutants["pm10"].is_stale = False
    for h_pt in stale_status_fx.snapshot.forecast.hourly:
        h_pt.pollutants["pm2_5"].is_stale = False
    res_stale_status = evaluate_recommendations(stale_status_fx)
    assert res_stale_status.evidence.forecast_status == "stale"
    assert res_stale_status.evidence.forecast_bundle_freshness_status == "stale"
    assert res_stale_status.evidence.forecast_pollutant_freshness_status == "stale"
    assert [r.id for r in res_stale_status.recommendations] == ["EXP-LOWCOST-UNVERIFIED-GENERAL"]

    # Also verify stale-status bundle cannot supply hourly windows even when Poor NAQI is valid
    stale_status_with_naqi = _build_fixture(
        naqi_status="valid",
        naqi_value=240,
        naqi_category="Poor",
        station_pm25=105.0,
        forecast_status="available",
        forecast_stale=False,
        forecast_pm25=110.0,
        household=HouseholdContextInput(outdoor_exercise_planned=True),
    )
    stale_status_with_naqi.snapshot.forecast.status = "stale"
    res_stale_hourly = evaluate_recommendations(stale_status_with_naqi)
    assert res_stale_hourly.evidence.forecast_bundle_freshness_status == "stale"
    assert res_stale_hourly.evidence.forecast_pollutant_freshness_status == "stale"
    assert all(r.id != "EXP-OUTDOOR-RETIME-MODERATE" for r in res_stale_hourly.recommendations)

    # 0b. Stale bundle via freshness.is_stale=True + individually fresh pollutant flags -> 'stale'
    stale_bundle_fresh_entries = _build_fixture(
        naqi_status="unavailable",
        station_status="unavailable",
        forecast_status="available",
        forecast_stale=True,  # stale bundle!
        forecast_pm25=240.0,
        forecast_pm10=380.0,
    )
    stale_bundle_fresh_entries.snapshot.forecast.current_pollutants["pm2_5"].is_stale = False
    stale_bundle_fresh_entries.snapshot.forecast.current_pollutants["pm10"].is_stale = False
    for h_pt in stale_bundle_fresh_entries.snapshot.forecast.hourly:
        h_pt.pollutants["pm2_5"].is_stale = False
    res_stale_bundle = evaluate_recommendations(stale_bundle_fresh_entries)
    assert res_stale_bundle.evidence.forecast_status == "available"
    assert res_stale_bundle.evidence.forecast_bundle_freshness_status == "stale"
    assert res_stale_bundle.evidence.forecast_pollutant_freshness_status == "stale"
    assert [r.id for r in res_stale_bundle.recommendations] == ["EXP-LOWCOST-UNVERIFIED-GENERAL"]

    # 1. Fresh bundle + stale current PM2.5 (no other signal) -> ignored, falls back to unavailable precaution
    base_stale_pm25 = _build_fixture(
        naqi_status="unavailable",
        station_status="unavailable",
        forecast_status="available",
        forecast_stale=False,  # bundle claims fresh
        forecast_pm25=240.0,
        forecast_pm10=None,
        include_lowest_hour=False,
    )
    base_stale_pm25.snapshot.forecast.current_pollutants["pm2_5"].is_stale = True
    res_stale = evaluate_recommendations(base_stale_pm25)
    assert res_stale.evidence.forecast_status == "available"
    assert res_stale.evidence.forecast_bundle_freshness_status == "fresh"
    assert res_stale.evidence.forecast_pollutant_freshness_status == "stale"
    assert [r.id for r in res_stale.recommendations] == ["EXP-LOWCOST-UNVERIFIED-GENERAL"]

    # 2. Fresh bundle + unknown (is_stale=None) current PM2.5 -> ignored cleanly
    base_unknown_pm25 = _build_fixture(
        naqi_status="unavailable",
        station_status="unavailable",
        forecast_status="available",
        forecast_stale=False,
        forecast_pm25=240.0,
        forecast_pm10=None,
        include_lowest_hour=False,
    )
    base_unknown_pm25.snapshot.forecast.current_pollutants["pm2_5"].is_stale = None
    res_unknown = evaluate_recommendations(base_unknown_pm25)
    assert res_unknown.evidence.forecast_bundle_freshness_status == "fresh"
    assert res_unknown.evidence.forecast_pollutant_freshness_status == "unverified"
    assert [r.id for r in res_unknown.recommendations] == ["EXP-LOWCOST-UNVERIFIED-GENERAL"]

    # 2b. Fresh bundle + non-finite / negative pollutant values (with is_stale=False) ->
    #     must NOT report "fresh" and must be excluded from scoring
    nonfinite_fx = _build_fixture(
        naqi_status="unavailable",
        station_status="unavailable",
        forecast_status="available",
        forecast_stale=False,
        forecast_pm25=None,
        forecast_pm10=None,
        include_lowest_hour=False,
    )
    nonfinite_fx.snapshot.forecast.current_pollutants["pm2_5"] = PollutantMeasurement.model_construct(
        pollutant="pm2_5",
        raw_parameter="pm2_5",
        value=float("nan"),
        unit="µg/m³",
        observed_at=_NOW,
        age_minutes=5.0,
        is_stale=False,
        classification="forecast",
    )
    nonfinite_fx.snapshot.forecast.current_pollutants["pm10"] = PollutantMeasurement.model_construct(
        pollutant="pm10",
        raw_parameter="pm10",
        value=float("inf"),
        unit="µg/m³",
        observed_at=_NOW,
        age_minutes=5.0,
        is_stale=False,
        classification="forecast",
    )
    res_nonfinite = evaluate_recommendations(nonfinite_fx)
    assert res_nonfinite.evidence.forecast_bundle_freshness_status == "fresh"
    assert res_nonfinite.evidence.forecast_pollutant_freshness_status == "unverified"
    assert [r.id for r in res_nonfinite.recommendations] == ["EXP-LOWCOST-UNVERIFIED-GENERAL"]

    # 3. Fresh bundle + fresh PM2.5 (Moderate 70) + stale PM10 (Severe 450) -> mixed;
    #    stale PM10 must NOT escalate severity or trigger PM10-high cleaning priority
    mixed_pm10_stale = _build_fixture(
        naqi_status="unavailable",
        station_status="unavailable",
        forecast_status="available",
        forecast_stale=False,
        forecast_pm25=70.0,
        forecast_pm10=450.0,
    )
    mixed_pm10_stale.snapshot.forecast.current_pollutants["pm10"].is_stale = True
    res_mixed_pm10 = evaluate_recommendations(mixed_pm10_stale)
    assert res_mixed_pm10.evidence.forecast_pollutant_freshness_status == "mixed"
    by_id_pm10 = {r.id: r for r in res_mixed_pm10.recommendations}
    assert "EXP-OUTDOOR-CURTAIL-HIGH" not in by_id_pm10  # stale PM10 450 did not escalate to severe
    assert by_id_pm10["EXP-CLEAN-WET-MOP"].priority == "low"  # not medium (pm10_high=False)
    for cit in by_id_pm10["EXP-CLEAN-WET-MOP"].supporting_evidence:
        assert "450" not in cit.summary

    # 4. Measured clean station + stale forecast PM2.5 (240) + fresh PM10 (70) ->
    #    stale forecast PM2.5 must NOT create a measured-vs-forecast conflict
    conflict_guard = _build_fixture(
        naqi_status="valid",
        naqi_value=40,
        naqi_category="Good",
        station_pm25=20.0,
        station_pm10=40.0,
        forecast_pm25=240.0,
        forecast_pm10=70.0,
    )
    conflict_guard.snapshot.forecast.current_pollutants["pm2_5"].is_stale = True
    res_no_conflict = evaluate_recommendations(conflict_guard)
    assert res_no_conflict.evidence.conflicts == []
    assert res_no_conflict.evidence.forecast_pollutant_freshness_status == "mixed"


def test_hourly_forecast_pollutant_freshness_for_lowest_window() -> None:
    # Fresh bundle + fresh Poor NAQI, but lowest hourly forecast points are stale or unknown
    fx = _build_fixture(
        naqi_status="valid",
        naqi_value=240,
        naqi_category="Poor",
        station_pm25=105.0,
        forecast_pm25=110.0,
        include_lowest_hour=False,
        household=HouseholdContextInput(outdoor_exercise_planned=True),
    )
    fx.snapshot.forecast.hourly = [
        HourlyForecastPointNormalized(
            timestamp=_NOW + timedelta(hours=2),
            pollutants={"pm2_5": _poll("pm2_5", 20.0, classification="forecast", is_stale=True)},
        ),
        HourlyForecastPointNormalized(
            timestamp=_NOW + timedelta(hours=3),
            pollutants={"pm2_5": _poll("pm2_5", 25.0, classification="forecast", is_stale=None)},
        ),
        HourlyForecastPointNormalized(
            timestamp=_NOW + timedelta(hours=5),
            pollutants={"pm2_5": _poll("pm2_5", 72.0, classification="forecast", is_stale=False)},
        ),
    ]
    res = evaluate_recommendations(fx)
    retime = next(r for r in res.recommendations if r.id == "EXP-OUTDOOR-RETIME-MODERATE")
    # Must select the +5h fresh point (72 ug/m3), never stale 20 or unverified 25
    assert (_NOW + timedelta(hours=5)).isoformat() in retime.description
    assert "PM2.5=72" in retime.description
    assert "PM2.5=20" not in retime.description
    assert "PM2.5=25" not in retime.description

    # When ALL hourly points are stale or None in Poor band, retiming rule does not trigger
    fx.snapshot.forecast.hourly[2].pollutants["pm2_5"].is_stale = True
    res_no_fresh_hour = evaluate_recommendations(fx)
    assert all(r.id != "EXP-OUTDOOR-RETIME-MODERATE" for r in res_no_fresh_hour.recommendations)


def test_indoor_observation_freshness_and_classification_rules() -> None:
    def _eval_with_indoor(obs: list[IndoorObservationInput]):
        return evaluate_recommendations(
            _build_fixture(
                naqi_status="valid",
                naqi_value=38,
                naqi_category="Good",
                station_pm25=20.0,
                station_pm10=35.0,
                forecast_pm25=24.0,
                forecast_pm10=38.0,
                wind_kmh=12.0,
                blh_m=800.0,
                household=HouseholdContextInput(
                    has_hepa_purifier=True,
                    supports_cross_ventilation=True,
                    indoor_observations=obs,
                ),
            )
        )

    # 1. Fresh measured observation (10 min old, <= 60m) -> eligible!
    fresh_res = _eval_with_indoor([
        IndoorObservationInput(
            zone_name="Bedroom", pm2_5=120.0, classification="measured",
            observed_at=_NOW - timedelta(minutes=10), is_stale=False,
        )
    ])
    assert fresh_res.evidence.indoor_status == "fresh_measured"
    assert fresh_res.evidence.household_context.fresh_measured_indoor_zones == 1
    assert any(r.id == "EXP-PURIFIER-RUN-HIGH" for r in fresh_res.recommendations)
    assert any("Indoor PM2.5 higher than outdoor" in c.topic for c in fresh_res.evidence.conflicts)

    # 2. Stale measured observation WITH caller is_stale=False (90m > 60m) -> MUST be excluded!
    old_but_marked_fresh = _eval_with_indoor([
        IndoorObservationInput(
            zone_name="Living Room", pm2_5=200.0, classification="measured",
            observed_at=_NOW - timedelta(minutes=90), is_stale=False,
        )
    ])
    assert old_but_marked_fresh.evidence.indoor_status == "stale_measured"
    assert old_but_marked_fresh.evidence.household_context.fresh_measured_indoor_zones == 0
    assert old_but_marked_fresh.evidence.household_context.stale_measured_indoor_zones == 1
    assert all(r.id != "EXP-PURIFIER-RUN-HIGH" for r in old_but_marked_fresh.recommendations)
    assert old_but_marked_fresh.evidence.conflicts == []

    # 3. Future-dated observation beyond 5m clock skew (+15m) -> excluded as unavailable!
    future_obs = _eval_with_indoor([
        IndoorObservationInput(
            zone_name="Study", pm2_5=180.0, classification="measured",
            observed_at=_NOW + timedelta(minutes=15), is_stale=False,
        )
    ])
    assert future_obs.evidence.indoor_status == "unavailable"
    assert future_obs.evidence.household_context.unavailable_or_invalid_indoor_zones == 1
    assert all(r.id != "EXP-PURIFIER-RUN-HIGH" for r in future_obs.recommendations)

    # 4. Missing timestamp (observed_at=None) with is_stale=False -> excluded as unavailable!
    missing_ts = _eval_with_indoor([
        IndoorObservationInput(
            zone_name="Kitchen", pm2_5=210.0, classification="measured",
            observed_at=None, is_stale=False,
        )
    ])
    assert missing_ts.evidence.indoor_status == "unavailable"
    assert missing_ts.evidence.household_context.unavailable_or_invalid_indoor_zones == 1
    assert all(r.id != "EXP-PURIFIER-RUN-HIGH" for r in missing_ts.recommendations)

    # 5. Explicitly stale (is_stale=True) even with recent timestamp -> excluded as stale_measured!
    explicit_stale = _eval_with_indoor([
        IndoorObservationInput(
            zone_name="Hall", pm2_5=250.0, classification="measured",
            observed_at=_NOW - timedelta(minutes=5), is_stale=True,
        )
    ])
    assert explicit_stale.evidence.indoor_status == "stale_measured"
    assert explicit_stale.evidence.household_context.stale_measured_indoor_zones == 1
    assert all(r.id != "EXP-PURIFIER-RUN-HIGH" for r in explicit_stale.recommendations)

    # 6. Estimated observation -> classified as 'estimated', never triggers measured rules!
    estimated_obs = _eval_with_indoor([
        IndoorObservationInput(
            zone_name="Nursery", pm2_5=190.0, classification="estimate",
            observed_at=_NOW - timedelta(minutes=2), is_stale=False,
        )
    ])
    assert estimated_obs.evidence.indoor_status == "estimated"
    assert estimated_obs.evidence.household_context.estimated_indoor_zones == 1
    assert estimated_obs.evidence.household_context.fresh_measured_indoor_zones == 0
    assert all(r.id != "EXP-PURIFIER-RUN-HIGH" for r in estimated_obs.recommendations)

    # 7. Mixed stale + estimated + fresh -> indoor_status == 'mixed', only fresh influences conflict/purifier
    mixed_obs = _eval_with_indoor([
        IndoorObservationInput(
            zone_name="OldZone", pm2_5=300.0, classification="measured",
            observed_at=_NOW - timedelta(minutes=120), is_stale=False,
        ),
        IndoorObservationInput(
            zone_name="ModelZone", pm2_5=250.0, classification="estimate",
            observed_at=_NOW - timedelta(minutes=5), is_stale=False,
        ),
        IndoorObservationInput(
            zone_name="Bedroom", pm2_5=95.0, classification="measured",
            observed_at=_NOW - timedelta(minutes=10), is_stale=False,
        ),
    ])
    assert mixed_obs.evidence.indoor_status == "mixed"
    assert mixed_obs.evidence.household_context.fresh_measured_indoor_zones == 1
    assert mixed_obs.evidence.household_context.stale_measured_indoor_zones == 1
    assert mixed_obs.evidence.household_context.estimated_indoor_zones == 1
    purifier = next(r for r in mixed_obs.recommendations if r.id == "EXP-PURIFIER-RUN-HIGH")
    assert any("95" in c.summary and "300" not in c.summary and "250" not in c.summary for c in purifier.supporting_evidence)


# ---------------------------------------------------------------------------
# Phase 9 regression — exact indoor stale boundary (60 min threshold)
# ---------------------------------------------------------------------------

def test_indoor_exact_stale_boundary_60_minutes() -> None:
    """An observation exactly at the stale threshold (60 min) must be fresh; 61 min must be stale."""
    def _eval(age_minutes: int):
        return evaluate_recommendations(
            _build_fixture(
                naqi_status="valid",
                naqi_value=38,
                naqi_category="Good",
                station_pm25=20.0,
                station_pm10=35.0,
                forecast_pm25=24.0,
                forecast_pm10=38.0,
                household=HouseholdContextInput(
                    has_hepa_purifier=True,
                    indoor_observations=[
                        IndoorObservationInput(
                            zone_name="Bedroom",
                            pm2_5=180.0,
                            classification="measured",
                            observed_at=_NOW - timedelta(minutes=age_minutes),
                            is_stale=False,
                        )
                    ],
                ),
            )
        )

    at_threshold = _eval(60)
    assert at_threshold.evidence.indoor_status == "fresh_measured", (
        f"60-min-old observation should be fresh; got {at_threshold.evidence.indoor_status}"
    )
    assert at_threshold.evidence.household_context.fresh_measured_indoor_zones == 1

    just_over = _eval(61)
    assert just_over.evidence.indoor_status == "stale_measured", (
        f"61-min-old observation should be stale; got {just_over.evidence.indoor_status}"
    )
    assert just_over.evidence.household_context.fresh_measured_indoor_zones == 0
    assert just_over.evidence.household_context.stale_measured_indoor_zones == 1


def test_indoor_exact_future_clock_skew_boundary_5_minutes() -> None:
    """An observation +5 min ahead is within allowed skew; +6 min ahead is excluded as unavailable."""
    def _eval(skew_minutes: int):
        return evaluate_recommendations(
            _build_fixture(
                naqi_status="valid",
                naqi_value=38,
                naqi_category="Good",
                station_pm25=20.0,
                station_pm10=35.0,
                forecast_pm25=24.0,
                forecast_pm10=38.0,
                household=HouseholdContextInput(
                    has_hepa_purifier=True,
                    indoor_observations=[
                        IndoorObservationInput(
                            zone_name="Bedroom",
                            pm2_5=180.0,
                            classification="measured",
                            observed_at=_NOW + timedelta(minutes=skew_minutes),
                            is_stale=False,
                        )
                    ],
                ),
            )
        )

    at_skew_limit = _eval(5)
    assert at_skew_limit.evidence.indoor_status == "fresh_measured"
    assert at_skew_limit.evidence.household_context.fresh_measured_indoor_zones == 1

    past_skew_limit = _eval(6)
    assert past_skew_limit.evidence.indoor_status == "unavailable"
    assert past_skew_limit.evidence.household_context.fresh_measured_indoor_zones == 0
    assert past_skew_limit.evidence.household_context.unavailable_or_invalid_indoor_zones == 1
