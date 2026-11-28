from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
import logging
from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.models import (
    PHASE5_MIGRATION_VERSION,
    HouseholdMemberRecord,
    HouseholdProfileRecord,
    IndoorObservationRecord,
    SchemaMigrationRecord,
    UserRecord,
    apply_phase5_migrations,
)
from app.db.session import create_db_engine, create_session_factory
from app.main import create_app
from app.repositories.household import HouseholdRepository
from app.schemas.decision import DecisionEngineInput
from app.schemas.environmental import (
    Coordinates,
    EnvironmentalSnapshot,
    ForecastBundle,
    FreshnessMetadata,
    GeoLocation,
    PollutantMeasurement,
    StationObservationBundle,
)
from app.schemas.household import HouseholdCreateRequest
from app.services.aqi_interpreter import interpret_environmental_snapshot
from app.services.decision_engine import evaluate_recommendations
from app.services.household import to_decision_engine_household
from app.api.v1 import household as household_api


@pytest.fixture
def household_settings(tmp_path: Path) -> Settings:
    db_file = tmp_path / "household_test.db"
    return Settings(
        env="test",
        log_level="INFO",
        database_url=f"sqlite:///{db_file}",
        cors_origins=["http://localhost:3000"],
        _env_file=None,
    )


@pytest.fixture
def household_client(household_settings: Settings) -> Iterator[TestClient]:
    application = create_app(settings=household_settings)
    with TestClient(application) as test_client:
        reg = test_client.post(
            "/api/v1/auth/register",
            json={
                "email": "household-owner@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "Household Owner",
            },
        )
        assert reg.status_code == 201, reg.text
        token = reg.json()["access_token"]
        test_client.headers["Authorization"] = f"Bearer {token}"
        yield test_client


def test_apply_phase5_migrations_is_idempotent(tmp_path: Path) -> None:
    db_path = tmp_path / "migrations.db"
    engine = create_db_engine(f"sqlite:///{db_path}")
    try:
        first = apply_phase5_migrations(engine)
        second = apply_phase5_migrations(engine)

        assert first == [PHASE5_MIGRATION_VERSION]
        assert second == []

        with Session(engine) as session:
            rows = list(session.scalars(select(SchemaMigrationRecord)).all())
            assert len(rows) == 1
            assert rows[0].version == PHASE5_MIGRATION_VERSION
            assert rows[0].applied_at.tzinfo is not None
    finally:
        engine.dispose()


def test_fk_cascade_delete_and_occupants_check_constraint(tmp_path: Path) -> None:
    engine = create_db_engine(f"sqlite:///{tmp_path / 'cascade.db'}")
    try:
        apply_phase5_migrations(engine)
        session_factory = create_session_factory(engine)

        with session_factory() as session:
            profile = HouseholdProfileRecord(
                household_label="Cascade Home",
                occupants_count=3,
                has_hepa_purifier=False,
            )
            session.add(profile)
            session.flush()
            household_id = profile.id

            session.add(
                HouseholdMemberRecord(
                    household_id=household_id,
                    display_name="Member A",
                    role_group="adult",
                    sensitivity_level="moderate",
                    sensitivity_tags=["dust"],
                )
            )
            session.add(
                IndoorObservationRecord(
                    household_id=household_id,
                    zone_name="Living Room",
                    pm2_5=42.0,
                    classification="measured",
                    observed_at=datetime(2026, 11, 28, 9, 0, tzinfo=timezone.utc),
                    is_stale=False,
                )
            )
            session.commit()

        # Verify SQLite ON DELETE CASCADE via raw core DELETE statement
        with session_factory() as session:
            session.execute(
                delete(HouseholdProfileRecord).where(HouseholdProfileRecord.id == household_id)
            )
            session.commit()

            member_count = session.scalar(select(func.count()).select_from(HouseholdMemberRecord))
            obs_count = session.scalar(select(func.count()).select_from(IndoorObservationRecord))
            assert member_count == 0
            assert obs_count == 0

        # Verify CheckConstraint on occupants_count
        with session_factory() as session:
            session.add(HouseholdProfileRecord(occupants_count=0))
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()
    finally:
        engine.dispose()


def test_household_full_crud_lifecycle(household_client: TestClient) -> None:
    create_resp = household_client.post(
        "/api/v1/household/profiles",
        json={
            "household_label": "  Indiranagar Flat  ",
            "location_query": "Indiranagar, Bengaluru",
            "city_short": "Bengaluru",
            "home_type": "apartment",
            "occupants_count": 3,
            "has_children": True,
            "has_hepa_purifier": False,
            "sensitivity_tags": ["smoke", "Smoke", "dust"],
            "excluded_categories": ["air_purifier"],
            "practical_constraints": ["rented_flat"],
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    household_id = created["id"]
    assert created["household_label"] == "Indiranagar Flat"
    assert created["has_children"] is True
    assert created["has_hepa_purifier"] is False
    assert created["has_kitchen_exhaust"] is None
    assert created["sensitivity_tags"] == ["smoke", "dust"]
    assert created["share_aggregate_circle"] is False
    assert created["alerts_enabled"] is True
    assert created["onboarding_completed"] is False
    assert "authenticated" in created["ownership_notice"].lower()
    assert "single-owner" in created["ownership_notice"].lower()
    assert "medical diagnoses" in created["privacy_notice"].lower()

    list_resp = household_client.get("/api/v1/household/profiles")
    assert list_resp.status_code == 200
    assert [row["id"] for row in list_resp.json()] == [household_id]

    get_resp = household_client.get(f"/api/v1/household/profiles/{household_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["id"] == household_id

    # Add member
    member_resp = household_client.post(
        f"/api/v1/household/profiles/{household_id}/members",
        json={
            "display_name": "Grandma",
            "role_group": "older_adult",
            "sensitivity_level": "high",
            "sensitivity_tags": ["morning_walk"],
        },
    )
    assert member_resp.status_code == 201
    member_id = member_resp.json()["id"]
    assert member_resp.json()["household_id"] == household_id

    # Add indoor observation (explicit offset converted/preserved as UTC-aware)
    obs_resp = household_client.post(
        f"/api/v1/household/profiles/{household_id}/indoor-observations",
        json={
            "zone_name": "Bedroom",
            "pm2_5": 68.5,
            "pm10": 110.0,
            "classification": "measured",
            "observed_at": "2026-11-28T15:30:00+05:30",
            "is_stale": False,
        },
    )
    assert obs_resp.status_code == 201
    obs_id = obs_resp.json()["id"]
    assert obs_resp.json()["pm2_5"] == 68.5

    obs_list_resp = household_client.get(
        f"/api/v1/household/profiles/{household_id}/indoor-observations"
    )
    assert obs_list_resp.status_code == 200
    assert len(obs_list_resp.json()) == 1

    # Delete member & observation
    del_member = household_client.delete(
        f"/api/v1/household/profiles/{household_id}/members/{member_id}"
    )
    assert del_member.status_code == 204

    del_obs = household_client.delete(
        f"/api/v1/household/profiles/{household_id}/indoor-observations/{obs_id}"
    )
    assert del_obs.status_code == 204

    # Delete household
    del_household = household_client.delete(f"/api/v1/household/profiles/{household_id}")
    assert del_household.status_code == 204

    after_del = household_client.get(f"/api/v1/household/profiles/{household_id}")
    assert after_del.status_code == 404
    assert after_del.json()["code"] == "household_not_found"


def test_patch_preserves_explicit_false_vs_null_vs_omitted(household_client: TestClient) -> None:
    create_resp = household_client.post(
        "/api/v1/household/profiles",
        json={
            "household_label": "Tri-state Home",
            "location_query": "Delhi",
            "home_type": "apartment",
            "has_children": True,
            "has_hepa_purifier": False,
            "has_kitchen_exhaust": None,
            "masks_available": False,
            "onboarding_completed": False,
        },
    )
    assert create_resp.status_code == 201
    hid = create_resp.json()["id"]

    # Explicit False on has_children, explicit null on has_hepa_purifier, omitted home_type/location_query/masks_available
    patch_resp = household_client.patch(
        f"/api/v1/household/profiles/{hid}",
        json={
            "has_children": False,
            "has_hepa_purifier": None,
            "has_kitchen_exhaust": True,
            "onboarding_completed": True,
        },
    )
    assert patch_resp.status_code == 200
    patched = patch_resp.json()
    assert patched["has_children"] is False
    assert patched["has_hepa_purifier"] is None
    assert patched["has_kitchen_exhaust"] is True
    assert patched["masks_available"] is False
    assert patched["home_type"] == "apartment"
    assert patched["location_query"] == "Delhi"
    assert patched["onboarding_completed"] is True

    # Non-nullable boolean/list fields reject explicit null
    bad_null_patch = household_client.patch(
        f"/api/v1/household/profiles/{hid}",
        json={"alerts_enabled": None},
    )
    assert bad_null_patch.status_code == 422
    assert bad_null_patch.json()["code"] == "validation_error"


def test_validation_rejects_naive_datetimes_blank_strings_and_medical_fields(
    household_client: TestClient,
) -> None:
    # Blank label
    blank_resp = household_client.post(
        "/api/v1/household/profiles",
        json={"household_label": "   "},
    )
    assert blank_resp.status_code == 422
    assert blank_resp.json()["code"] == "validation_error"

    # Blank tag item
    blank_tag_resp = household_client.post(
        "/api/v1/household/profiles",
        json={"sensitivity_tags": ["   "]},
    )
    assert blank_tag_resp.status_code == 422

    # Out-of-bounds occupants_count
    bad_count = household_client.post(
        "/api/v1/household/profiles",
        json={"occupants_count": 31},
    )
    assert bad_count.status_code == 422

    # Extra medical diagnosis field rejected via extra="forbid"
    medical_field_resp = household_client.post(
        "/api/v1/household/profiles",
        json={"medical_diagnosis": "asthma", "household_label": "Home"},
    )
    assert medical_field_resp.status_code == 422

    # Create valid profile for child validation tests
    hid = household_client.post("/api/v1/household/profiles", json={}).json()["id"]

    # Naive observed_at rejected -> 422
    naive_obs = household_client.post(
        f"/api/v1/household/profiles/{hid}/indoor-observations",
        json={
            "zone_name": "Living Room",
            "pm2_5": 55.0,
            "classification": "measured",
            "observed_at": "2026-11-28T10:00:00",
        },
    )
    assert naive_obs.status_code == 422
    assert naive_obs.json()["code"] == "validation_error"

    # Negative pm2_5 rejected -> 422
    neg_pm = household_client.post(
        f"/api/v1/household/profiles/{hid}/indoor-observations",
        json={"zone_name": "Living Room", "pm2_5": -1.0, "classification": "measured"},
    )
    assert neg_pm.status_code == 422

    # Blank member display_name rejected -> 422
    blank_member = household_client.post(
        f"/api/v1/household/profiles/{hid}/members",
        json={"display_name": "   ", "role_group": "adult"},
    )
    assert blank_member.status_code == 422


def test_repository_rolls_back_transaction_on_commit_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = create_db_engine(f"sqlite:///{tmp_path / 'rollback.db'}")
    try:
        apply_phase5_migrations(engine)
        session_factory = create_session_factory(engine)
        repo = HouseholdRepository()

        with session_factory() as session:
            rollback_calls = 0
            orig_rollback = session.rollback

            def tracking_rollback() -> None:
                nonlocal rollback_calls
                rollback_calls += 1
                orig_rollback()

            def failing_commit() -> None:
                raise SQLAlchemyError("simulated commit failure")

            owner = UserRecord(
                email="rollback@example.com",
                password_hash="$argon2id$stub",
                display_name="Rollback",
            )
            session.add(owner)
            session.commit()
            monkeypatch.setattr(session, "rollback", tracking_rollback)
            monkeypatch.setattr(session, "commit", failing_commit)

            with pytest.raises(SQLAlchemyError):
                repo.create_household(
                    session,
                    HouseholdCreateRequest(household_label="Should Roll Back"),
                    owner_user_id=owner.id,
                )
            assert rollback_calls == 1

        with session_factory() as verify_session:
            count = verify_session.scalar(select(func.count()).select_from(HouseholdProfileRecord))
            assert count == 0
    finally:
        engine.dispose()


def test_privacy_logging_excludes_sensitive_payload_values(
    household_client: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    sensitive_tokens = (
        "Private Sharma Residence",
        "42 Secret Lane, Delhi",
        "Secret Aarav",
        "Private Nursery",
        "secret_dust_tag",
        "secret_constraint_rented",
        "187.25",
    )

    with caplog.at_level(logging.DEBUG, logger="aira.household"):
        create_resp = household_client.post(
            "/api/v1/household/profiles",
            json={
                "household_label": "Private Sharma Residence",
                "location_query": "42 Secret Lane, Delhi",
                "sensitivity_tags": ["secret_dust_tag"],
                "practical_constraints": ["secret_constraint_rented"],
            },
        )
        assert create_resp.status_code == 201
        hid = create_resp.json()["id"]

        household_client.get(f"/api/v1/household/profiles/{hid}")
        household_client.get("/api/v1/household/profiles")
        household_client.patch(
            f"/api/v1/household/profiles/{hid}",
            json={"has_hepa_purifier": False},
        )
        member_resp = household_client.post(
            f"/api/v1/household/profiles/{hid}/members",
            json={"display_name": "Secret Aarav", "role_group": "child", "sensitivity_level": "high"},
        )
        assert member_resp.status_code == 201
        obs_resp = household_client.post(
            f"/api/v1/household/profiles/{hid}/indoor-observations",
            json={
                "zone_name": "Private Nursery",
                "pm2_5": 187.25,
                "classification": "measured",
                "observed_at": "2026-11-28T09:45:00Z",
                "is_stale": False,
            },
        )
        assert obs_resp.status_code == 201
        household_client.get(f"/api/v1/household/profiles/{hid}/indoor-observations")
        household_client.delete(f"/api/v1/household/profiles/{hid}")

    log_output = caplog.text
    assert hid in log_output
    for token in sensitive_tokens:
        assert token not in log_output


def test_404_error_envelopes_and_cross_household_isolation(household_client: TestClient) -> None:
    missing_id = "00000000-0000-0000-0000-000000000000"

    for method, url in (
        ("GET", f"/api/v1/household/profiles/{missing_id}"),
        ("PATCH", f"/api/v1/household/profiles/{missing_id}"),
        ("DELETE", f"/api/v1/household/profiles/{missing_id}"),
        ("GET", f"/api/v1/household/profiles/{missing_id}/indoor-observations"),
        ("DELETE", f"/api/v1/household/profiles/{missing_id}/members/{missing_id}"),
        ("DELETE", f"/api/v1/household/profiles/{missing_id}/indoor-observations/{missing_id}"),
    ):
        resp = household_client.request(method, url, json={} if method == "PATCH" else None)
        assert resp.status_code == 404
        body = resp.json()
        assert body["code"] == "household_not_found"
        assert "request_id" in body

    post_missing_member = household_client.post(
        f"/api/v1/household/profiles/{missing_id}/members",
        json={"display_name": "Test", "role_group": "adult"},
    )
    assert post_missing_member.status_code == 404
    assert post_missing_member.json()["code"] == "household_not_found"

    post_missing_obs = household_client.post(
        f"/api/v1/household/profiles/{missing_id}/indoor-observations",
        json={"zone_name": "Room", "classification": "unavailable"},
    )
    assert post_missing_obs.status_code == 404
    assert post_missing_obs.json()["code"] == "household_not_found"

    # Cross-household isolation: resource created under A cannot be deleted under B
    hid_a = household_client.post("/api/v1/household/profiles", json={"household_label": "A"}).json()["id"]
    hid_b = household_client.post("/api/v1/household/profiles", json={"household_label": "B"}).json()["id"]
    mid_a = household_client.post(
        f"/api/v1/household/profiles/{hid_a}/members",
        json={"display_name": "Member A", "role_group": "adult"},
    ).json()["id"]
    oid_a = household_client.post(
        f"/api/v1/household/profiles/{hid_a}/indoor-observations",
        json={"zone_name": "Room A", "classification": "estimate", "pm2_5": 50.0},
    ).json()["id"]

    cross_del_member = household_client.delete(
        f"/api/v1/household/profiles/{hid_b}/members/{mid_a}"
    )
    assert cross_del_member.status_code == 404
    assert cross_del_member.json()["code"] == "member_not_found"

    cross_del_obs = household_client.delete(
        f"/api/v1/household/profiles/{hid_b}/indoor-observations/{oid_a}"
    )
    assert cross_del_obs.status_code == 404
    assert cross_del_obs.json()["code"] == "observation_not_found"

    # Household A still has both child records intact
    profile_a = household_client.get(f"/api/v1/household/profiles/{hid_a}").json()
    assert len(profile_a["members"]) == 1
    assert len(profile_a["indoor_observations"]) == 1


def test_to_decision_engine_household_adapter_fidelity_with_phase4(tmp_path: Path) -> None:
    now = datetime(2026, 11, 28, 10, 0, tzinfo=timezone.utc)
    engine = create_db_engine(f"sqlite:///{tmp_path / 'adapter.db'}")
    try:
        apply_phase5_migrations(engine)
        session_factory = create_session_factory(engine)
        repo = HouseholdRepository()

        with session_factory() as session:
            owner = UserRecord(
                email="adapter-test@example.com",
                password_hash="$argon2id$stub",
                display_name="Adapter",
            )
            session.add(owner)
            session.commit()
            profile = repo.create_household(
                session,
                HouseholdCreateRequest(
                    household_label="Adapter Test",
                    home_type="apartment",
                    occupants_count=4,
                    has_children=True,
                    has_older_adults=False,
                    respiratory_sensitivity=None,
                    has_hepa_purifier=False,
                    has_kitchen_exhaust=None,
                    supports_cross_ventilation=True,
                    budget_tier="low_cost",
                    commute_mode="public_transit",
                    outdoor_exercise_planned=True,
                    outdoor_window_preference="morning",
                    uses_solid_fuel_or_incense=True,
                    masks_available=False,
                    excluded_categories=["air_purifier"],
                    practical_constraints=["rented_flat"],
                ),
                owner_user_id=owner.id,
            )
            # Add 12 observations to verify deterministic cap at 10 (newest first)
            for idx in range(12):
                classification = (
                    "measured"
                    if idx == 11
                    else ("estimate" if idx == 10 else "unavailable")
                )
                session.add(
                    IndoorObservationRecord(
                        household_id=profile.id,
                        zone_name=f"Zone {idx}",
                        pm2_5=150.0 if idx >= 10 else None,
                        classification=classification,
                        observed_at=now - timedelta(minutes=15 - idx),
                        is_stale=False if classification == "measured" else None,
                    )
                )
            session.commit()
            loaded = repo.get_household(session, profile.id, owner_user_id=owner.id)
            assert loaded is not None

        adapted = to_decision_engine_household(loaded, max_observations=10)
        assert adapted.has_children is True
        assert adapted.has_older_adults is False
        assert adapted.respiratory_sensitivity is None
        assert adapted.has_hepa_purifier is False
        assert adapted.has_kitchen_exhaust is None
        assert adapted.masks_available is False
        assert len(adapted.indoor_observations) == 10
        assert adapted.indoor_observations[0].zone_name == "Zone 11"
        assert adapted.indoor_observations[0].classification == "measured"
        assert adapted.indoor_observations[0].observed_at is not None
        assert adapted.indoor_observations[0].observed_at.tzinfo is not None
        assert adapted.indoor_observations[1].zone_name == "Zone 10"
        assert adapted.indoor_observations[1].classification == "estimate"

        # Feed directly into Phase 4 evaluate_recommendations (pure, zero DB I/O)
        snapshot = EnvironmentalSnapshot(
            location=GeoLocation(
                query="Delhi",
                resolved_name="Delhi",
                city="Delhi",
                country="India",
                country_code="IN",
                timezone="Asia/Kolkata",
                coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
                source="open_meteo_geocoding",
            ),
            ground_observation=StationObservationBundle(
                status="available",
                classification="measured",
                source="cpcb_data_gov_in",
                source_attribution="CPCB",
                pollutants={
                    "pm2_5": PollutantMeasurement(
                        pollutant="pm2_5",
                        raw_parameter="PM2.5",
                        value=165.0,
                        unit="µg/m³",
                        observed_at=now - timedelta(minutes=10),
                        age_minutes=10.0,
                        is_stale=False,
                        classification="measured",
                    )
                },
                freshness=FreshnessMetadata(
                    observed_at=now - timedelta(minutes=10),
                    retrieved_at=now,
                    age_minutes=10.0,
                    is_stale=False,
                    stale_threshold_minutes=120,
                ),
            ),
            forecast=ForecastBundle(
                status="unavailable",
                classification="unavailable",
                source="open_meteo_air_quality",
                source_attribution="Open-Meteo",
                freshness=FreshnessMetadata(
                    observed_at=None,
                    retrieved_at=now,
                    age_minutes=None,
                    is_stale=False,
                    stale_threshold_minutes=180,
                ),
            ),
            retrieved_at=now,
        )
        interpretation = interpret_environmental_snapshot(snapshot)

        decision = evaluate_recommendations(
            DecisionEngineInput(
                snapshot=snapshot,
                interpretation=interpretation,
                household=adapted,
                evaluated_at=now,
            )
        )
        assert decision.evidence.indoor_status == "mixed"
        assert decision.evidence.household_context.fresh_measured_indoor_zones == 1
        assert decision.evidence.household_context.estimated_indoor_zones == 1
        assert decision.evidence.household_context.unavailable_or_invalid_indoor_zones == 8
        assert "has_hepa_purifier" in decision.evidence.household_context.explicit_false_fields
        assert "has_kitchen_exhaust" in decision.evidence.household_context.unknown_fields
        assert len(decision.recommendations) > 0
        assert all(item.category != "air_purifier" for item in decision.recommendations)
    finally:
        engine.dispose()


def test_household_api_fails_closed_in_production(tmp_path: Path) -> None:
    from pydantic import ValidationError

    # 1. Attempting to enable unauthenticated household persistence in production fails startup validation
    with pytest.raises(ValidationError, match="authenticated ownership"):
        Settings(
            env="production",
            database_url="postgresql+psycopg://aira:aira@localhost:5432/aira",
            cors_origins=["https://app.aira.example"],
            enable_unauthenticated_household_api=True,
            _env_file=None,
        )

    # 2. Normal production app omits /api/v1/household/* routes cleanly (returns 404, never lists records)
    prod_settings = Settings(
        env="production",
        database_url="postgresql+psycopg://aira:aira@localhost:5432/aira",
        cors_origins=["https://app.aira.example"],
        _env_file=None,
    )
    prod_app = create_app(settings=prod_settings)
    with TestClient(prod_app) as client:
        assert client.get("/api/v1/household/profiles").status_code == 404
        assert client.post("/api/v1/household/profiles", json={}).status_code == 404

    # 3. Even if household.router is mounted manually on a production app, dependency fails closed (503)
    from fastapi import FastAPI
    from app.core.errors import register_exception_handlers

    manual_prod_app = FastAPI()
    register_exception_handlers(manual_prod_app)
    manual_prod_app.state.settings = prod_settings
    manual_prod_app.include_router(household_api.router, prefix="/api/v1")
    with TestClient(manual_prod_app) as manual_client:
        blocked_list = manual_client.get("/api/v1/household/profiles")
        assert blocked_list.status_code == 503
        assert blocked_list.json()["code"] == "household_disabled_in_production"

        blocked_create = manual_client.post("/api/v1/household/profiles", json={})
        assert blocked_create.status_code == 503
        assert blocked_create.json()["code"] == "household_disabled_in_production"

    # 4. Missing app.state.settings fails closed (never permits access when unconfigured)
    missing_settings_app = FastAPI()
    register_exception_handlers(missing_settings_app)
    missing_settings_app.include_router(household_api.router, prefix="/api/v1")
    with TestClient(missing_settings_app) as missing_client:
        missing_list = missing_client.get("/api/v1/household/profiles")
        assert missing_list.status_code == 503
        assert missing_list.json()["code"] == "household_disabled_in_production"

        missing_create = missing_client.post("/api/v1/household/profiles", json={})
        assert missing_create.status_code == 503
        assert missing_create.json()["code"] == "household_disabled_in_production"

    # 5. Unrecognized / non-(development|test) env rejects access as well
    from types import SimpleNamespace

    unknown_env_app = FastAPI()
    register_exception_handlers(unknown_env_app)
    unknown_env_app.state.settings = SimpleNamespace(env="staging")
    unknown_env_app.include_router(household_api.router, prefix="/api/v1")
    with TestClient(unknown_env_app) as unknown_client:
        unknown_list = unknown_client.get("/api/v1/household/profiles")
        assert unknown_list.status_code == 503
        assert unknown_list.json()["code"] == "household_disabled_in_production"

    # 6. Explicit development and test settings require authenticated ownership (never anonymous access)
    for allowed_env in ("development", "test"):
        allowed_settings = Settings(
            env=allowed_env,
            database_url=f"sqlite:///{tmp_path / f'allowed_{allowed_env}.db'}",
            _env_file=None,
        )
        allowed_app = create_app(settings=allowed_settings)
        with TestClient(allowed_app) as allowed_client:
            anon_list = allowed_client.get("/api/v1/household/profiles")
            assert anon_list.status_code == 401
            reg = allowed_client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"owner-{allowed_env}@example.com",
                    "password": "CorrectHorseBatteryStaple123!",
                    "display_name": "Env Owner",
                },
            )
            assert reg.status_code == 201
            headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
            list_resp = allowed_client.get("/api/v1/household/profiles", headers=headers)
            assert list_resp.status_code == 200
            create_resp = allowed_client.post(
                "/api/v1/household/profiles",
                headers=headers,
                json={"city_short": "Bengaluru"},
            )
            assert create_resp.status_code == 201
