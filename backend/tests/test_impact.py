from collections.abc import Iterator
from datetime import datetime, timezone
import logging
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.v1 import impact as impact_api
from app.core.config import Settings
from app.core.errors import register_exception_handlers
from app.db.models import (
    PHASE5_MIGRATION_VERSION,
    PHASE7_MIGRATION_VERSION,
    HouseholdProfileRecord,
    ImpactEventRecord,
    SchemaMigrationRecord,
    apply_phase5_migrations,
    apply_phase7_migrations,
)
from app.db.session import create_db_engine, create_session_factory, init_db
from app.main import create_app
from app.repositories.impact import ImpactRepository
from app.services.impact_factors import (
    DISPLACED_ROAD_FACTORS,
    QUANTIFIED_REPLACEMENT_FACTORS,
    REJECTED_UNVERIFIED_MOCK_FACTORS,
    reject_unverified_mock_factor,
)


@pytest.fixture
def impact_settings(tmp_path: Path) -> Settings:
    db_file = tmp_path / "impact_test.db"
    return Settings(
        env="test",
        log_level="INFO",
        database_url=f"sqlite:///{db_file}",
        cors_origins=["http://localhost:3000"],
        _env_file=None,
    )


@pytest.fixture
def impact_client(impact_settings: Settings) -> Iterator[TestClient]:
    application = create_app(settings=impact_settings)
    with TestClient(application) as test_client:
        reg = test_client.post(
            "/api/v1/auth/register",
            json={
                "email": "impact-owner@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "Impact Owner",
            },
        )
        assert reg.status_code == 201, reg.text
        token = reg.json()["access_token"]
        test_client.headers["Authorization"] = f"Bearer {token}"
        yield test_client


def test_phase7_migration_is_additive_idempotent_and_preserves_phase5_data(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "upgrade_from_phase5.db"
    engine = create_db_engine(f"sqlite:///{db_path}")
    try:
        # 1. Start with Phase 5 schema and persisted household data
        assert apply_phase5_migrations(engine) == [PHASE5_MIGRATION_VERSION]
        session_factory = create_session_factory(engine)
        with session_factory() as session:
            session.add(
                HouseholdProfileRecord(
                    household_label="Existing Phase 5 Home",
                    city_short="Pune",
                    has_hepa_purifier=False,
                )
            )
            session.commit()

        # 2. Run init_db (Phase 5 + Phase 7) twice to confirm additive idempotency
        init_db(engine)
        init_db(engine)
        assert apply_phase7_migrations(engine) == []

        with Session(engine) as session:
            versions = sorted(
                row.version for row in session.scalars(select(SchemaMigrationRecord)).all()
            )
            assert versions == [PHASE5_MIGRATION_VERSION, PHASE7_MIGRATION_VERSION]

            profiles = list(session.scalars(select(HouseholdProfileRecord)).all())
            assert len(profiles) == 1
            assert profiles[0].household_label == "Existing Phase 5 Home"
            assert profiles[0].has_hepa_purifier is False
    finally:
        engine.dispose()


def test_sqlite_null_idempotency_keys_distinct_and_household_delete_sets_null(
    impact_client: TestClient,
) -> None:
    # Create a household, link an impact event, plus two standalone events with idempotency_key=None
    hid = impact_client.post(
        "/api/v1/household/profiles",
        json={"household_label": "Linked Home"},
    ).json()["id"]

    r1 = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "indoor_source_control",
            "occurred_at": "2026-11-28T09:00:00+05:30",
            "household_id": hid,
            "indoor_action_kind": "ran_hepa_purifier",
            "duration_minutes": 60,
        },
    )
    assert r1.status_code == 201
    event_id = r1.json()["id"]
    assert r1.json()["household_id"] == hid

    # Second standalone event also with idempotency_key=None must succeed (SQLite NULL distinct)
    r2 = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "mask_or_route_protection",
            "occurred_at": "2026-11-28T10:00:00+05:30",
            "protection_measure": "wore_n95_or_kn95_mask",
        },
    )
    assert r2.status_code == 201
    assert r2.json()["idempotency_key"] is None

    # Deleting the household sets impact_events.household_id to NULL instead of deleting the receipt
    del_h = impact_client.delete(f"/api/v1/household/profiles/{hid}")
    assert del_h.status_code == 204

    receipts = impact_client.get(
        "/api/v1/impact/receipts",
        params={"period": "all"},
    ).json()
    matched = [item for item in receipts["items"] if item["id"] == event_id]
    assert len(matched) == 1
    assert matched[0]["household_id"] is None


def test_explicit_rejection_of_unverified_mock_factors() -> None:
    for mock_val in REJECTED_UNVERIFIED_MOCK_FACTORS:
        with pytest.raises(ValueError, match="unverified mock default"):
            reject_unverified_mock_factor(mock_val)

    for factor in (*DISPLACED_ROAD_FACTORS.values(), *QUANTIFIED_REPLACEMENT_FACTORS.values()):
        assert factor.value not in REJECTED_UNVERIFIED_MOCK_FACTORS


@pytest.mark.parametrize(
    ("displaced_mode", "expected_road_factor"),
    [
        ("small_petrol_car", 0.111),
        ("petrol_hatchback", 0.140),
        ("diesel_hatchback", 0.126),
        ("petrol_sedan", 0.153),
        ("diesel_sedan", 0.141),
        ("petrol_suv", 0.213),
        ("diesel_suv", 0.210),
        ("two_wheeler_scooter", 0.0368),
        ("two_wheeler_motorcycle", 0.0319),
        ("auto_rickshaw_petrol", 0.1135),
        ("auto_rickshaw_cng", 0.10768),
    ],
)
@pytest.mark.parametrize(
    ("replacement_mode", "expected_repl_factor"),
    [
        ("walk", 0.0),
        ("cycle", 0.0),
        ("suburban_rail", 0.007976),
    ],
)
def test_all_verified_indian_road_and_rail_factors_calculate_accurately(
    impact_client: TestClient,
    displaced_mode: str,
    expected_road_factor: float,
    replacement_mode: str,
    expected_repl_factor: float,
) -> None:
    distance_km = 10.0
    expected_avoided = round(distance_km * (expected_road_factor - expected_repl_factor), 4)

    resp = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "commute_mode_shift",
            "occurred_at": "2026-11-28T09:00:00+05:30",
            "replacement_mode": replacement_mode,
            "displaced_mode": displaced_mode,
            "distance_km": distance_km,
            "client_context_tag": "commute_check",
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["action_domain"] == "emissions_reduction"
    assert body["quantification_status"] == "quantified"
    assert body["avoided_emissions_kg_co2"] == expected_avoided
    assert body["hours_shifted"] is None
    assert body["method_version"] == "phase7-v1.0.0"
    assert body["derived_estimates"]["avoided_emissions_unit"] == "kg CO₂"
    assert len(body["factor_provenance"]) == 2
    assert body["factor_provenance"][0]["geography"] == "India"
    assert body["factor_provenance"][0]["publisher"] == "WRI India / CII / TERI — India GHG Program"
    assert body["factor_provenance"][0]["value"] == expected_road_factor
    assert body["factor_provenance"][1]["value"] == expected_repl_factor


@pytest.mark.parametrize(
    ("payload", "expected_fragment"),
    [
        (
            {
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "replacement_mode": "metro_mrts",
                "displaced_mode": "petrol_hatchback",
                "distance_km": 12.0,
            },
            "MRTS",
        ),
        (
            {
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "replacement_mode": "bus_city",
                "displaced_mode": "petrol_hatchback",
                "distance_km": 8.0,
            },
            "0.19",
        ),
        (
            {
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "replacement_mode": "carpool",
                "displaced_mode": "petrol_sedan",
                "distance_km": 15.0,
            },
            "0.04",
        ),
        (
            {
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "replacement_mode": "cycle",
                "displaced_mode": "unspecified",
                "distance_km": 5.0,
            },
            "unspecified",
        ),
        (
            {
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "replacement_mode": "walk",
                "displaced_mode": "petrol_hatchback",
            },
            "distance_km",
        ),
        (
            {
                "confirmed_completed": True,
                "event_type": "idling_avoidance",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "idling_context": "traffic_signal_engine_off",
                "displaced_mode": "petrol_suv",
                "duration_minutes": 10,
            },
            "unobserved engine displacement",
        ),
    ],
)
def test_unquantified_emissions_cases_store_null_avoided_emissions_and_cite_reason(
    impact_client: TestClient,
    payload: dict[str, object],
    expected_fragment: str,
) -> None:
    resp = impact_client.post("/api/v1/impact/events", json=payload)
    assert resp.status_code == 201
    body = resp.json()
    assert body["action_domain"] == "emissions_reduction"
    assert body["quantification_status"] == "unquantified"
    assert body["avoided_emissions_kg_co2"] is None
    assert body["factor_id"] is None
    assert "avoided_emissions_kg_co2" in body["unavailable_fields"]
    reason = body["derived_estimates"]["unavailable_reason"]
    assert reason is not None
    assert expected_fragment in reason


def test_exposure_protection_events_and_hours_shifted_never_claim_co2(
    impact_client: TestClient,
) -> None:
    indoor_resp = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "indoor_source_control",
            "occurred_at": "2026-11-28T08:00:00+05:30",
            "indoor_action_kind": "avoided_incense_or_solid_fuel",
            "duration_minutes": 120,
            "client_context_tag": "morning_routine",
        },
    )
    assert indoor_resp.status_code == 201
    indoor = indoor_resp.json()
    assert indoor["action_domain"] == "exposure_protection"
    assert indoor["quantification_status"] == "qualitative"
    assert indoor["avoided_emissions_kg_co2"] is None
    assert indoor["hours_shifted"] is None

    shift_resp = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "clean_window_shift",
            "occurred_at": "2026-11-28T07:00:00+05:30",
            "window_shift_kind": "shifted_outdoor_exercise",
            "shifted_minutes": 45,
        },
    )
    assert shift_resp.status_code == 201
    shifted = shift_resp.json()
    assert shifted["action_domain"] == "exposure_protection"
    assert shifted["quantification_status"] == "qualitative"
    assert shifted["hours_shifted"] == 0.75
    assert shifted["derived_estimates"]["hours_shifted_unit"] == "hours"
    assert shifted["avoided_emissions_kg_co2"] is None

    mask_resp = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "mask_or_route_protection",
            "occurred_at": "2026-11-28T11:00:00+05:30",
            "protection_measure": "combined_mask_and_route",
            "duration_minutes": 35,
        },
    )
    assert mask_resp.status_code == 201
    mask = mask_resp.json()
    assert mask["action_domain"] == "exposure_protection"
    assert mask["quantification_status"] == "qualitative"
    assert mask["avoided_emissions_kg_co2"] is None
    assert "neighborhood or citywide AQI" in mask["claim_guardrails"]


def test_validation_rejects_unconfirmed_free_text_naive_dt_and_domain_mismatches(
    impact_client: TestClient,
) -> None:
    # 1. confirmed_completed=False rejected
    unconfirmed = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": False,
            "event_type": "indoor_source_control",
            "occurred_at": "2026-11-28T09:00:00Z",
            "indoor_action_kind": "ran_hepa_purifier",
        },
    )
    assert unconfirmed.status_code == 422
    assert unconfirmed.json()["code"] == "validation_error"

    # 2. Free-text notes / medical / address fields rejected via extra="forbid"
    for bad_key in ("notes", "address", "medical_condition"):
        extra_resp = impact_client.post(
            "/api/v1/impact/events",
            json={
                "confirmed_completed": True,
                "event_type": "indoor_source_control",
                "occurred_at": "2026-11-28T09:00:00Z",
                "indoor_action_kind": "ran_hepa_purifier",
                bad_key: "something",
            },
        )
        assert extra_resp.status_code == 422

    # 3. Domain mismatch rejected
    domain_mismatch = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "clean_window_shift",
            "action_domain": "emissions_reduction",
            "occurred_at": "2026-11-28T09:00:00Z",
            "window_shift_kind": "shifted_outdoor_exercise",
            "shifted_minutes": 30,
        },
    )
    assert domain_mismatch.status_code == 422

    # 4. Cross-event field rejected (distance_km on exposure action)
    cross_field = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "mask_or_route_protection",
            "occurred_at": "2026-11-28T09:00:00Z",
            "protection_measure": "wore_n95_or_kn95_mask",
            "distance_km": 4.0,
        },
    )
    assert cross_field.status_code == 422

    # 5. Naive occurred_at rejected
    naive_dt = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "indoor_source_control",
            "occurred_at": "2026-11-28T09:00:00",
            "indoor_action_kind": "ran_hepa_purifier",
        },
    )
    assert naive_dt.status_code == 422

    # 6. Invalid IANA timezone rejected
    bad_tz = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "indoor_source_control",
            "occurred_at": "2026-11-28T09:00:00Z",
            "timezone": "Mars/Olympus_Mons",
            "indoor_action_kind": "ran_hepa_purifier",
        },
    )
    assert bad_tz.status_code == 422

    # 7. Missing household_id returns 404 household_not_found
    missing_hh = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "indoor_source_control",
            "occurred_at": "2026-11-28T09:00:00Z",
            "household_id": "00000000-0000-0000-0000-000000000000",
            "indoor_action_kind": "ran_hepa_purifier",
        },
    )
    assert missing_hh.status_code == 404
    assert missing_hh.json()["code"] == "household_not_found"


def test_idempotency_replay_and_conflict(impact_client: TestClient) -> None:
    payload = {
        "confirmed_completed": True,
        "event_type": "commute_mode_shift",
        "occurred_at": "2026-11-28T09:00:00+05:30",
        "idempotency_key": "idem-commute-0001",
        "replacement_mode": "cycle",
        "displaced_mode": "petrol_hatchback",
        "distance_km": 5.0,
    }
    first = impact_client.post("/api/v1/impact/events", json=payload)
    assert first.status_code == 201
    first_body = first.json()
    assert first_body["idempotent_replay"] is False

    # Replay with equivalent UTC representation of same instant returns 200 and same ID
    replay_payload = {
        **payload,
        "occurred_at": "2026-11-28T03:30:00Z",
    }
    second = impact_client.post("/api/v1/impact/events", json=replay_payload)
    assert second.status_code == 200
    second_body = second.json()
    assert second_body["idempotent_replay"] is True
    assert second_body["id"] == first_body["id"]
    assert second_body["avoided_emissions_kg_co2"] == 0.7

    # Reusing the same idempotency_key with changed parameters returns 409 Conflict
    conflict_payload = {
        **payload,
        "distance_km": 7.5,
    }
    conflict = impact_client.post("/api/v1/impact/events", json=conflict_payload)
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "impact_idempotency_conflict"
    assert "request_id" in conflict.json()


def test_timezone_boundaries_and_weekly_rhythm_aggregation(impact_client: TestClient) -> None:
    # 2026-11-29T00:30:00+05:30 == 2026-11-28T19:00:00Z
    # In Asia/Kolkata this belongs to 2026-11-29; in UTC it belongs to 2026-11-28!
    ist_midnight_crossed = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "clean_window_shift",
            "occurred_at": "2026-11-29T00:30:00+05:30",
            "timezone": "Asia/Kolkata",
            "window_shift_kind": "opened_windows_clean_hour",
            "shifted_minutes": 90,
        },
    )
    assert ist_midnight_crossed.status_code == 201
    assert ist_midnight_crossed.json()["local_date"] == "2026-11-29"

    # Also log 23:30+05:30 on 2026-11-28 (== 18:00Z on 2026-11-28)
    quantified_trip = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "commute_mode_shift",
            "occurred_at": "2026-11-28T23:30:00+05:30",
            "timezone": "Asia/Kolkata",
            "replacement_mode": "walk",
            "displaced_mode": "petrol_hatchback",
            "distance_km": 4.0,
        },
    )
    assert quantified_trip.status_code == 201
    assert quantified_trip.json()["local_date"] == "2026-11-28"

    # Unquantified metro trip on 2026-11-25
    unquantified_metro = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "commute_mode_shift",
            "occurred_at": "2026-11-25T09:15:00+05:30",
            "timezone": "Asia/Kolkata",
            "replacement_mode": "metro_mrts",
            "displaced_mode": "petrol_sedan",
            "distance_km": 10.0,
        },
    )
    assert unquantified_metro.status_code == 201

    # Query period=today in Asia/Kolkata for 2026-11-29 -> only the 00:30+05:30 event
    ist_today = impact_client.get(
        "/api/v1/impact/receipts",
        params={
            "period": "today",
            "tz": "Asia/Kolkata",
            "as_of": "2026-11-29T12:00:00+05:30",
        },
    )
    assert ist_today.status_code == 200
    ist_today_body = ist_today.json()
    assert ist_today_body["window_start_local_date"] == "2026-11-29"
    assert ist_today_body["total_matching_items"] == 1
    assert ist_today_body["totals"]["hours_shifted"] == 1.5
    assert ist_today_body["totals"]["quantified_avoided_emissions_kg_co2"] is None

    # Query period=today in UTC for 2026-11-28 -> BOTH 18:00Z and 19:00Z events!
    utc_today = impact_client.get(
        "/api/v1/impact/receipts",
        params={
            "period": "today",
            "tz": "UTC",
            "as_of": "2026-11-28T23:59:00Z",
        },
    )
    assert utc_today.status_code == 200
    utc_today_body = utc_today.json()
    assert utc_today_body["window_start_local_date"] == "2026-11-28"
    assert utc_today_body["total_matching_items"] == 2
    assert utc_today_body["totals"]["exposure_protection_count"] == 1
    assert utc_today_body["totals"]["emissions_reduction_count"] == 1
    assert utc_today_body["totals"]["quantified_avoided_emissions_kg_co2"] == 0.56

    # Weekly rhythm for 7 days ending 2026-11-29 in Asia/Kolkata
    rhythm = impact_client.get(
        "/api/v1/impact/rhythm",
        params={
            "days": 7,
            "tz": "Asia/Kolkata",
            "as_of": "2026-11-29T12:00:00+05:30",
        },
    )
    assert rhythm.status_code == 200
    rhythm_body = rhythm.json()
    assert rhythm_body["window_start_local_date"] == "2026-11-23"
    assert rhythm_body["window_end_local_date"] == "2026-11-29"
    assert len(rhythm_body["buckets"]) == 7

    by_date = {b["date"]: b for b in rhythm_body["buckets"]}
    assert by_date["2026-11-25"]["unquantified_events_count"] == 1
    assert by_date["2026-11-25"]["avoided_emissions_kg_co2"] is None
    assert by_date["2026-11-28"]["avoided_emissions_kg_co2"] == 0.56
    assert by_date["2026-11-29"]["hours_shifted"] == 1.5

    totals = rhythm_body["totals"]
    assert totals["total_confirmed_actions"] == 3
    assert totals["exposure_protection_count"] == 1
    assert totals["emissions_reduction_count"] == 2
    assert totals["hours_shifted"] == 1.5
    assert totals["quantified_emissions_events_count"] == 1
    assert totals["unquantified_events_count"] == 1
    assert totals["unquantified_emissions_events_count"] == 1
    assert totals["quantified_avoided_emissions_kg_co2"] == 0.56
    assert "authenticated single-owner" in rhythm_body["ownership_notice"].lower()
    assert "medical" in rhythm_body["privacy_notice"].lower()

    # Invalid query timezone and naive as_of rejected with 422
    assert (
        impact_client.get("/api/v1/impact/rhythm", params={"tz": "Invalid/Zone"}).status_code
        == 422
    )
    assert (
        impact_client.get(
            "/api/v1/impact/receipts", params={"as_of": "2026-11-29T12:00:00"}
        ).status_code
        == 422
    )


def test_delete_event_and_404_envelope(impact_client: TestClient) -> None:
    created = impact_client.post(
        "/api/v1/impact/events",
        json={
            "confirmed_completed": True,
            "event_type": "indoor_source_control",
            "occurred_at": "2026-11-28T09:00:00Z",
            "indoor_action_kind": "wet_mopped_dust",
        },
    )
    assert created.status_code == 201
    event_id = created.json()["id"]

    deleted = impact_client.delete(f"/api/v1/impact/events/{event_id}")
    assert deleted.status_code == 204
    assert deleted.content == b""

    missing = impact_client.delete(f"/api/v1/impact/events/{event_id}")
    assert missing.status_code == 404
    assert missing.json()["code"] == "impact_event_not_found"
    assert "request_id" in missing.json()


def test_privacy_logging_excludes_idempotency_keys_and_payload_details(
    impact_client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    secret_idem = "secret-idem-token-9999"
    with caplog.at_level(logging.DEBUG, logger="aira.impact"):
        resp = impact_client.post(
            "/api/v1/impact/events",
            json={
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00Z",
                "idempotency_key": secret_idem,
                "replacement_mode": "cycle",
                "displaced_mode": "petrol_hatchback",
                "distance_km": 12.34,
            },
        )
        assert resp.status_code == 201
        event_id = resp.json()["id"]
        impact_client.get("/api/v1/impact/receipts")
        impact_client.get("/api/v1/impact/rhythm")
        impact_client.delete(f"/api/v1/impact/events/{event_id}")

    log_output = caplog.text
    assert event_id in log_output
    assert secret_idem not in log_output
    assert "12.34" not in log_output


def test_repository_rolls_back_on_commit_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = create_db_engine(f"sqlite:///{tmp_path / 'impact_rollback.db'}")
    try:
        init_db(engine)
        session_factory = create_session_factory(engine)
        repo = ImpactRepository()

        with session_factory() as session:
            rollback_calls = 0
            orig_rollback = session.rollback

            def tracking_rollback() -> None:
                nonlocal rollback_calls
                rollback_calls += 1
                orig_rollback()

            def failing_commit() -> None:
                raise SQLAlchemyError("simulated commit failure")

            monkeypatch.setattr(session, "rollback", tracking_rollback)
            monkeypatch.setattr(session, "commit", failing_commit)

            with pytest.raises(SQLAlchemyError):
                repo.create_event(
                    session,
                    ImpactEventRecord(
                        event_type="indoor_source_control",
                        action_domain="exposure_protection",
                        confirmed_completed=True,
                        occurred_at=datetime(2026, 11, 28, 9, 0, tzinfo=timezone.utc),
                        event_timezone="Asia/Kolkata",
                        local_date="2026-11-28",
                        quantification_status="qualitative",
                        method_version="phase7-v1.0.0",
                        structured_inputs={"indoor_action_kind": "ran_hepa_purifier"},
                        calculation_audit={},
                    ),
                )
            assert rollback_calls == 1

        with session_factory() as verify_session:
            count = verify_session.scalar(select(func.count()).select_from(ImpactEventRecord))
            assert count == 0
    finally:
        engine.dispose()


def test_impact_api_fails_closed_in_production(tmp_path: Path) -> None:
    with pytest.raises(ValidationError, match="authenticated ownership"):
        Settings(
            env="production",
            database_url="postgresql+psycopg://aira:aira@localhost:5432/aira",
            cors_origins=["https://app.aira.example"],
            enable_unauthenticated_impact_api=True,
            _env_file=None,
        )

    prod_settings = Settings(
        env="production",
        database_url="postgresql+psycopg://aira:aira@localhost:5432/aira",
        cors_origins=["https://app.aira.example"],
        _env_file=None,
    )
    prod_app = create_app(settings=prod_settings)
    with TestClient(prod_app) as client:
        assert client.get("/api/v1/impact/receipts").status_code == 404
        assert client.get("/api/v1/impact/rhythm").status_code == 404
        assert client.post("/api/v1/impact/events", json={}).status_code == 404
        assert (
            client.delete("/api/v1/impact/events/00000000-0000-0000-0000-000000000000").status_code
            == 404
        )

    manual_prod_app = FastAPI()
    register_exception_handlers(manual_prod_app)
    manual_prod_app.state.settings = prod_settings
    manual_prod_app.include_router(impact_api.router, prefix="/api/v1")
    with TestClient(manual_prod_app) as manual_client:
        blocked_receipts = manual_client.get("/api/v1/impact/receipts")
        assert blocked_receipts.status_code == 503
        assert blocked_receipts.json()["code"] == "impact_disabled_in_production"

        blocked_create = manual_client.post("/api/v1/impact/events", json={})
        assert blocked_create.status_code == 503
        assert blocked_create.json()["code"] == "impact_disabled_in_production"

    # Missing app.state.settings must also fail closed (never permit access when unconfigured)
    missing_settings_app = FastAPI()
    register_exception_handlers(missing_settings_app)
    missing_settings_app.include_router(impact_api.router, prefix="/api/v1")
    with TestClient(missing_settings_app) as missing_client:
        missing_receipts = missing_client.get("/api/v1/impact/receipts")
        assert missing_receipts.status_code == 503
        assert missing_receipts.json()["code"] == "impact_disabled_in_production"

        missing_rhythm = missing_client.get("/api/v1/impact/rhythm")
        assert missing_rhythm.status_code == 503
        assert missing_rhythm.json()["code"] == "impact_disabled_in_production"

        missing_create = missing_client.post("/api/v1/impact/events", json={})
        assert missing_create.status_code == 503
        assert missing_create.json()["code"] == "impact_disabled_in_production"

        missing_delete = missing_client.delete(
            "/api/v1/impact/events/00000000-0000-0000-0000-000000000000"
        )
        assert missing_delete.status_code == 503
        assert missing_delete.json()["code"] == "impact_disabled_in_production"

    # Unrecognized env values must also fail closed
    from types import SimpleNamespace

    unknown_env_app = FastAPI()
    register_exception_handlers(unknown_env_app)
    unknown_env_app.state.settings = SimpleNamespace(env="staging")
    unknown_env_app.include_router(impact_api.router, prefix="/api/v1")
    with TestClient(unknown_env_app) as unknown_client:
        unknown_resp = unknown_client.get("/api/v1/impact/receipts")
        assert unknown_resp.status_code == 503
        assert unknown_resp.json()["code"] == "impact_disabled_in_production"

    # Explicit development and test settings require authenticated ownership (never anonymous access)
    for allowed_env in ("development", "test"):
        allowed_settings = Settings(
            env=allowed_env,
            database_url=f"sqlite:///{tmp_path / f'allowed_{allowed_env}.db'}",
            _env_file=None,
        )
        allowed_app = create_app(settings=allowed_settings)
        with TestClient(allowed_app) as allowed_client:
            assert allowed_client.get("/api/v1/impact/receipts").status_code == 401
            reg = allowed_client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"impact-{allowed_env}@example.com",
                    "password": "CorrectHorseBatteryStaple123!",
                    "display_name": "Impact Owner",
                },
            )
            assert reg.status_code == 201
            headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
            list_resp = allowed_client.get("/api/v1/impact/receipts", headers=headers)
            assert list_resp.status_code == 200
            rhythm_resp = allowed_client.get("/api/v1/impact/rhythm", headers=headers)
            assert rhythm_resp.status_code == 200
            create_resp = allowed_client.post(
                "/api/v1/impact/events",
                headers=headers,
                json={
                    "confirmed_completed": True,
                    "event_type": "indoor_source_control",
                    "occurred_at": "2026-11-28T09:00:00Z",
                    "indoor_action_kind": "ran_hepa_purifier",
                },
            )
            assert create_resp.status_code == 201


# ---------------------------------------------------------------------------
# Phase 9 regression — non-finite distance_km values rejected at schema level
# ---------------------------------------------------------------------------

def test_distance_km_nan_and_inf_rejected_by_schema(impact_client: TestClient) -> None:
    """NaN and Inf for distance_km must be rejected with 422 (schema validation error)."""
    for bad_value in ("NaN", "Infinity", "-Infinity"):
        resp = impact_client.post(
            "/api/v1/impact/events",
            content=f'{{"confirmed_completed": true, "event_type": "commute_mode_shift", '
                    f'"occurred_at": "2026-11-28T09:00:00Z", "replacement_mode": "walk", '
                    f'"distance_km": {bad_value}}}',
            headers={"Content-Type": "application/json"},
        )
        assert resp.status_code == 422, (
            f"Expected 422 for distance_km={bad_value}, got {resp.status_code}: {resp.text}"
        )
        body = resp.json()
        assert body.get("code") == "validation_error", (
            f"Expected validation_error code for {bad_value}, got: {body}"
        )


def test_period_all_pagination_limit_offset_and_total_matching_items(
    impact_client: TestClient,
) -> None:
    """period='all' must paginate stably via limit/offset while preserving total_matching_items."""
    for idx in range(4):
        resp = impact_client.post(
            "/api/v1/impact/events",
            json={
                "confirmed_completed": True,
                "event_type": "indoor_source_control",
                "occurred_at": f"2026-11-2{idx + 1}T09:00:00Z",
                "indoor_action_kind": "ran_hepa_purifier",
            },
        )
        assert resp.status_code == 201

    page_1 = impact_client.get(
        "/api/v1/impact/receipts",
        params={"period": "all", "limit": 2, "offset": 0},
    )
    assert page_1.status_code == 200
    body_1 = page_1.json()
    assert body_1["total_matching_items"] == 4
    assert body_1["window_start_local_date"] is None
    assert len(body_1["items"]) == 2

    page_2 = impact_client.get(
        "/api/v1/impact/receipts",
        params={"period": "all", "limit": 2, "offset": 2},
    )
    assert page_2.status_code == 200
    body_2 = page_2.json()
    assert body_2["total_matching_items"] == 4
    assert len(body_2["items"]) == 2
    assert {item["id"] for item in body_1["items"]}.isdisjoint(
        {item["id"] for item in body_2["items"]}
    )
