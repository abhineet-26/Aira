from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import subprocess
import sys

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from redis import Redis
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import AppError
from app.core.rate_limit import (
    InMemoryRateLimiter,
    RedisRateLimiter,
    build_rate_limiter,
)
from app.db.migrations_policy import (
    LEGACY_UNOWNED_DATA_POLICY,
    inspect_legacy_unowned_data,
)
from app.db.models import (
    HouseholdMemberRecord,
    HouseholdProfileRecord,
    ImpactEventRecord,
    IndoorObservationRecord,
    apply_phase5_migrations,
    apply_phase7_migrations,
)
from app.db.session import create_db_engine, create_session_factory, normalize_database_url
from app.main import create_app


_BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _run_alembic(db_url: str, *args: str) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ)
    env["AIRA_DATABASE_URL"] = db_url
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(_BACKEND_ROOT),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def _assert_schema_roundtrip_and_constraints(db_url: str) -> None:
    """Exercise FKs, CHECK constraints, indexes, UTC timestamps, and cascades on any SQL engine."""
    engine = create_db_engine(db_url)
    session_factory = create_session_factory(engine)
    try:
        # Clean slate for shared Postgres test DBs
        with session_factory() as cleanup:
            cleanup.query(ImpactEventRecord).delete()
            cleanup.query(IndoorObservationRecord).delete()
            cleanup.query(HouseholdMemberRecord).delete()
            cleanup.query(HouseholdProfileRecord).delete()
            cleanup.commit()

        insp = inspect(engine)
        tables = set(insp.get_table_names())
        assert {
            "alembic_version",
            "schema_migrations",
            "household_profiles",
            "household_members",
            "indoor_observations",
            "impact_events",
        }.issubset(tables)

        impact_indexes = {idx["name"] for idx in insp.get_indexes("impact_events")}
        assert "ix_impact_events_occurred_at" in impact_indexes
        assert "ix_impact_events_local_date" in impact_indexes
        assert "ix_impact_events_domain_occurred" in impact_indexes
        assert "ix_impact_events_household_occurred" in impact_indexes

        # 1. Foreign key + CASCADE + UTC round-trip
        ist = timezone(timedelta(hours=5, minutes=30))
        observed_ist = datetime(2026, 11, 28, 14, 30, tzinfo=ist)
        with session_factory() as session:
            home = HouseholdProfileRecord(
                household_label="Stage1A Verify Home",
                location_query="Bengaluru",
                occupants_count=3,
                has_hepa_purifier=False,
            )
            session.add(home)
            session.flush()
            home_id = home.id

            session.add(
                HouseholdMemberRecord(
                    household_id=home_id,
                    display_name="Member 1",
                    role_group="adult",
                    sensitivity_level="standard",
                )
            )
            session.add(
                IndoorObservationRecord(
                    household_id=home_id,
                    zone_name="Bedroom",
                    pm2_5=28.5,
                    unit="µg/m³",
                    classification="measured",
                    observed_at=observed_ist,
                    is_stale=False,
                )
            )
            session.commit()

        with session_factory() as session:
            obs = session.scalar(select(IndoorObservationRecord))
            assert obs is not None and obs.observed_at is not None
            assert obs.observed_at.tzinfo == timezone.utc
            assert obs.observed_at.hour == 9 and obs.observed_at.minute == 0

            # Impact event linked to household + NULL idempotency_key distinctness
            e1 = ImpactEventRecord(
                household_id=home_id,
                idempotency_key=None,
                event_type="indoor_source_control",
                action_domain="exposure_protection",
                confirmed_completed=True,
                occurred_at=observed_ist,
                event_timezone="Asia/Kolkata",
                local_date="2026-11-28",
                quantification_status="qualitative",
                method_version="phase7-v1.0.0",
                structured_inputs={"indoor_action_kind": "ran_hepa_purifier"},
                calculation_audit={},
            )
            e2 = ImpactEventRecord(
                household_id=None,
                idempotency_key=None,
                event_type="mask_or_route_protection",
                action_domain="exposure_protection",
                confirmed_completed=True,
                occurred_at=observed_ist,
                event_timezone="Asia/Kolkata",
                local_date="2026-11-28",
                quantification_status="qualitative",
                method_version="phase7-v1.0.0",
                structured_inputs={"protection_measure": "wore_n95_or_kn95_mask"},
                calculation_audit={},
            )
            session.add_all([e1, e2])
            session.commit()
            e1_id = e1.id

        # 2. CheckConstraint ck_impact_events_confirmed_only rejects False on BOTH SQLite & Postgres
        with session_factory() as session:
            session.add(
                ImpactEventRecord(
                    event_type="indoor_source_control",
                    action_domain="exposure_protection",
                    confirmed_completed=False,
                    occurred_at=observed_ist,
                    event_timezone="Asia/Kolkata",
                    local_date="2026-11-28",
                    quantification_status="qualitative",
                    method_version="phase7-v1.0.0",
                    structured_inputs={"indoor_action_kind": "ran_hepa_purifier"},
                    calculation_audit={},
                )
            )
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()

        # 3. FK enforcement rejects non-existent household_id
        with session_factory() as session:
            session.add(
                HouseholdMemberRecord(
                    household_id="00000000-0000-0000-0000-000000009999",
                    display_name="Orphan Member",
                    role_group="adult",
                    sensitivity_level="standard",
                )
            )
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()

        # 4. Deleting household cascades members/observations and sets impact_events.household_id=NULL
        with session_factory() as session:
            profile = session.get(HouseholdProfileRecord, home_id)
            assert profile is not None
            session.delete(profile)
            session.commit()

        with session_factory() as session:
            assert list(session.scalars(select(HouseholdMemberRecord)).all()) == []
            assert list(session.scalars(select(IndoorObservationRecord)).all()) == []
            preserved = session.get(ImpactEventRecord, e1_id)
            assert preserved is not None
            assert preserved.household_id is None
    finally:
        engine.dispose()


def test_alembic_empty_sqlite_upgrade_repeatability_and_constraints(tmp_path: Path) -> None:
    db_file = tmp_path / "alembic_empty.db"
    db_url = f"sqlite:///{db_file}"

    up1 = _run_alembic(db_url, "upgrade", "head")
    assert up1.returncode == 0, up1.stderr + up1.stdout

    # Repeat upgrade must be a clean no-op
    up2 = _run_alembic(db_url, "upgrade", "head")
    assert up2.returncode == 0, up2.stderr + up2.stdout

    _assert_schema_roundtrip_and_constraints(db_url)

    # Downgrade -> re-upgrade must stay clean
    down = _run_alembic(db_url, "downgrade", "base")
    assert down.returncode == 0, down.stderr + down.stdout

    up3 = _run_alembic(db_url, "upgrade", "head")
    assert up3.returncode == 0, up3.stderr + up3.stdout


def test_production_lifespan_never_calls_create_all(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def _forbid_create_all(*_args, **_kwargs) -> None:
        raise AssertionError("Base.metadata.create_all must not run in production!")

    monkeypatch.setattr("sqlalchemy.MetaData.create_all", _forbid_create_all)
    monkeypatch.setattr(
        "app.db.session.init_db",
        lambda *_a, **_kw: (_ for _ in ()).throw(AssertionError("init_db must not run in production!")),
    )

    prod_settings = Settings(
        env="production",
        database_url=f"sqlite:///{tmp_path / 'prod_no_ddl.db'}",
        _env_file=None,
    )
    app = create_app(settings=prod_settings)
    with TestClient(app) as client:
        assert client.get("/api/v1/health").status_code == 200
        assert client.get("/api/v1/ready").status_code == 200


def test_legacy_unowned_data_policy_detects_without_auto_assignment(tmp_path: Path) -> None:
    db_file = tmp_path / "legacy_pre_alembic.db"
    engine = create_db_engine(f"sqlite:///{db_file}")
    try:
        apply_phase5_migrations(engine)
        apply_phase7_migrations(engine)
        session_factory = create_session_factory(engine)
        with session_factory() as session:
            home = HouseholdProfileRecord(household_label="Legacy Workspace")
            session.add(home)
            session.flush()
            session.add(
                ImpactEventRecord(
                    household_id=home.id,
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
                )
            )
            session.commit()

        report = inspect_legacy_unowned_data(engine)
        assert report.has_alembic_version is False
        assert report.has_legacy_schema_migrations is True
        assert report.legacy_versions == ("2026.05.1", "2026.07.1")
        assert report.household_profiles_count == 1
        assert report.impact_events_count == 1
        assert report.unowned_household_count == 1
        assert report.unowned_impact_count == 1
        assert "MUST NOT silently assign" in LEGACY_UNOWNED_DATA_POLICY
    finally:
        engine.dispose()


def test_rate_limit_production_forbids_memory_fallback() -> None:
    with pytest.raises(ValidationError, match="Per-process memory rate limiting"):
        Settings(env="production", rate_limit_backend="memory", _env_file=None)

    with pytest.raises(ValidationError, match="AIRA_REDIS_URL is required"):
        Settings(
            env="production",
            distributed_rate_limit_enabled=True,
            redis_url=None,
            _env_file=None,
        )

    dev_limiter = build_rate_limiter(Settings(env="development", _env_file=None))
    assert isinstance(dev_limiter, InMemoryRateLimiter)
    assert dev_limiter.is_distributed is False
    assert dev_limiter.check_and_increment(key="dev-k", limit=2, window_seconds=60).allowed is True
    assert dev_limiter.check_and_increment(key="dev-k", limit=2, window_seconds=60).allowed is True
    blocked = dev_limiter.check_and_increment(key="dev-k", limit=2, window_seconds=60)
    assert blocked.allowed is False
    assert blocked.retry_after_seconds >= 1

    # Production with fail-closed Redis limiter rejects unreachable Redis rather than falling back to memory
    prod_limiter = build_rate_limiter(
        Settings(
            env="production",
            redis_url="redis://127.0.0.1:6399/0",
            distributed_rate_limit_enabled=True,
            _env_file=None,
        )
    )
    assert isinstance(prod_limiter, RedisRateLimiter)
    assert prod_limiter.is_distributed is True
    with pytest.raises(AppError) as exc_info:
        prod_limiter.check_and_increment(key="prod-k", limit=5, window_seconds=60)
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "rate_limiter_unavailable"


def test_postgres_migrations_constraints_and_api_smoke_in_ci() -> None:
    pg_url = os.environ.get("AIRA_TEST_POSTGRES_URL", "").strip()
    require_pg = os.environ.get("AIRA_REQUIRE_POSTGRES_TESTS", "") == "1"
    if not pg_url:
        if require_pg:
            pytest.fail("AIRA_REQUIRE_POSTGRES_TESTS=1 but AIRA_TEST_POSTGRES_URL is not set.")
        pytest.skip("AIRA_TEST_POSTGRES_URL not configured locally (executed in CI Postgres job).")

    up = _run_alembic(pg_url, "upgrade", "head")
    assert up.returncode == 0, up.stderr + up.stdout
    up_again = _run_alembic(pg_url, "upgrade", "head")
    assert up_again.returncode == 0, up_again.stderr + up_again.stdout

    _assert_schema_roundtrip_and_constraints(pg_url)

    # Verify create_app(env='test') + ready + household/impact APIs work end-to-end on Postgres 16
    test_pg_settings = Settings(
        env="test",
        database_url=pg_url,
        _env_file=None,
    )
    app = create_app(settings=test_pg_settings)
    with TestClient(app) as client:
        assert client.get("/api/v1/ready").status_code == 200
        assert client.get("/api/v1/household/profiles").status_code == 401
        reg = client.post(
            "/api/v1/auth/register",
            json={
                "email": f"pg-ci-{datetime.now(timezone.utc).timestamp()}@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "PG CI User",
            },
        )
        assert reg.status_code == 201, reg.text
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        h_resp = client.post(
            "/api/v1/household/profiles",
            headers=headers,
            json={"household_label": "PG CI Home", "city_short": "Bengaluru"},
        )
        assert h_resp.status_code == 201
        hid = h_resp.json()["id"]

        i_resp = client.post(
            "/api/v1/impact/events",
            headers=headers,
            json={
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "household_id": hid,
                "replacement_mode": "walk",
                "displaced_mode": "petrol_hatchback",
                "distance_km": 4.0,
            },
        )
        assert i_resp.status_code == 201
        assert client.delete(f"/api/v1/household/profiles/{hid}", headers=headers).status_code == 204

    # Production app on Postgres must start without running create_all and pass readiness check
    prod_pg_settings = Settings(
        env="production",
        database_url=pg_url,
        _env_file=None,
    )
    with TestClient(create_app(settings=prod_pg_settings)) as prod_client:
        assert prod_client.get("/api/v1/ready").status_code == 200
        assert prod_client.get("/api/v1/household/profiles").status_code == 404


def test_redis_distributed_rate_limiter_in_ci() -> None:
    redis_url = os.environ.get("AIRA_TEST_REDIS_URL", "").strip()
    require_redis = os.environ.get("AIRA_REQUIRE_REDIS_TESTS", "") == "1"
    if not redis_url:
        if require_redis:
            pytest.fail("AIRA_REQUIRE_REDIS_TESTS=1 but AIRA_TEST_REDIS_URL is not set.")
        pytest.skip("AIRA_TEST_REDIS_URL not configured locally (executed in CI Redis job).")

    limiter = build_rate_limiter(
        Settings(
            env="production",
            redis_url=redis_url,
            distributed_rate_limit_enabled=True,
            _env_file=None,
        )
    )
    assert isinstance(limiter, RedisRateLimiter)
    assert limiter.ping() is True
    test_key = f"ci-test-{datetime.now(timezone.utc).timestamp()}"
    assert limiter.check_and_increment(key=test_key, limit=2, window_seconds=30).allowed is True
    assert limiter.check_and_increment(key=test_key, limit=2, window_seconds=30).allowed is True
    denied = limiter.check_and_increment(key=test_key, limit=2, window_seconds=30)
    assert denied.allowed is False
    assert denied.backend == "redis"

    # Clean up key
    Redis.from_url(redis_url).delete(f"aira:rl:{test_key}")


def test_render_database_url_normalization_and_production_sqlite_guard() -> None:
    assert (
        normalize_database_url("postgres://user:pass@dpg-123:5432/aira")
        == "postgresql+psycopg://user:pass@dpg-123:5432/aira"
    )
    assert (
        normalize_database_url("postgresql://user:pass@dpg-123:5432/aira")
        == "postgresql+psycopg://user:pass@dpg-123:5432/aira"
    )
    assert normalize_database_url("sqlite:///./data/aira.db") == "sqlite:///./data/aira.db"

    pg_settings = Settings(
        env="test",
        database_url="postgres://aira_user:secret@dpg-xyz.singapore-postgres.render.com/aira",
        _env_file=None,
    )
    assert pg_settings.database_url.startswith("postgresql+psycopg://")
    assert pg_settings.is_postgresql is True

    # Explicit default local SQLite is rejected in production Settings
    with pytest.raises(ValidationError, match="Default local SQLite"):
        Settings(env="production", database_url="sqlite:///./data/aira.db", _env_file=None)

    # Omitting AIRA_DATABASE_URL in production must fail create_app() instead of using SQLite fallback
    prod_missing_db = Settings(env="production", _env_file=None)
    assert prod_missing_db.is_postgresql is False
    with pytest.raises(RuntimeError, match="AIRA_DATABASE_URL"):
        create_app(settings=prod_missing_db)

    # SameSite=none without Secure cookie is rejected
    with pytest.raises(ValidationError, match="AIRA_AUTH_COOKIE_SECURE"):
        Settings(
            env="development",
            auth_cookie_samesite="none",
            auth_cookie_secure=False,
            _env_file=None,
        )


def test_render_blueprint_matches_repository_entrypoints() -> None:
    blueprint = (_BACKEND_ROOT.parent / "render.yaml").read_text(encoding="utf-8")
    assert "postgresMajorVersion: \"16\"" in blueprint
    assert "plan: basic-256mb" in blueprint
    assert "type: keyvalue" in blueprint
    assert "rootDir: backend" in blueprint
    assert "buildCommand: pip install -r requirements.txt" in blueprint
    assert "preDeployCommand: alembic upgrade head" in blueprint
    assert "startCommand: uvicorn app.main:app --host 0.0.0.0 --port $PORT" in blueprint
    assert "healthCheckPath: /api/v1/ready" in blueprint
    assert "buildCommand: npm ci && npm run build" in blueprint
    assert "staticPublishPath: dist" in blueprint
    assert "source: /*" in blueprint
    assert "destination: /index.html" in blueprint
    assert "AIRA_ENV" in blueprint
    assert "VITE_AIRA_DATA_MODE" in blueprint
