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

    local_engine = create_db_engine(f"sqlite:///{tmp_path / 'prod_no_ddl.db'}")
    monkeypatch.setattr("app.main.create_db_engine", lambda _url: local_engine)

    prod_settings = Settings(
        env="production",
        database_url="postgresql+psycopg://aira:aira@localhost:5432/aira",
        cors_origins=["https://app.aira.example"],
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


_CORS_PROD = ["https://app.aira.example"]


def test_rate_limit_production_forbids_memory_fallback() -> None:
    pg_url = "postgresql+psycopg://aira:aira@localhost:5432/aira"
    with pytest.raises(ValidationError, match="Per-process memory rate limiting"):
        Settings(
            env="production",
            database_url=pg_url,
            cors_origins=_CORS_PROD,
            rate_limit_backend="memory",
            _env_file=None,
        )

    with pytest.raises(ValidationError, match="AIRA_REDIS_URL is required"):
        Settings(
            env="production",
            database_url=pg_url,
            cors_origins=_CORS_PROD,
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
            database_url=pg_url,
            cors_origins=_CORS_PROD,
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
        cors_origins=["https://app.aira.example"],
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
            database_url=os.environ.get("AIRA_TEST_POSTGRES_URL")
            or "postgresql+psycopg://aira:aira@localhost:5432/aira",
            cors_origins=["https://app.aira.example"],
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


def _parse_yaml_subset(text: str) -> dict[str, object]:
    """Minimal strict YAML block parser (mappings, sequences, scalars) for validating render.yaml."""
    raw_lines: list[tuple[int, str]] = []
    for lineno, line in enumerate(text.splitlines(), start=1):
        assert "\t" not in line, f"render.yaml line {lineno} contains tab indentation"
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        raw_lines.append((indent, stripped))

    def _scalar(val: str) -> object:
        v = val.split(" #", 1)[0].strip()
        if v == "[]":
            return []
        if v == "true":
            return True
        if v == "false":
            return False
        if (v.startswith('"') and v.endswith('"')) or (v.startswith("'") and v.endswith("'")):
            return v[1:-1]
        return v

    def _parse_block(idx: int, min_indent: int) -> tuple[object, int]:
        assert idx < len(raw_lines)
        first_indent, first_text = raw_lines[idx]
        assert first_indent >= min_indent
        if first_text.startswith("- "):
            items: list[object] = []
            while idx < len(raw_lines):
                indent, content = raw_lines[idx]
                if indent < first_indent or not (indent == first_indent and content.startswith("- ")):
                    break
                after_dash = content[2:].strip()
                idx += 1
                if ":" in after_dash and not after_dash.startswith(("http://", "https://")):
                    k, _, v = after_dash.partition(":")
                    k = k.strip()
                    v = v.strip()
                    item: dict[str, object] = {}
                    if v:
                        item[k] = _scalar(v)
                    else:
                        nested, idx = _parse_block(idx, first_indent + 1)
                        item[k] = nested
                    while idx < len(raw_lines) and raw_lines[idx][0] > first_indent:
                        n_indent, n_text = raw_lines[idx]
                        assert n_indent == first_indent + 2, f"Misaligned key: {n_text}"
                        nk, _, nv = n_text.partition(":")
                        nk = nk.strip()
                        nv = nv.strip()
                        idx += 1
                        if nv:
                            item[nk] = _scalar(nv)
                        else:
                            nested, idx = _parse_block(idx, n_indent + 1)
                            item[nk] = nested
                    items.append(item)
                else:
                    items.append(_scalar(after_dash))
            return items, idx

        mapping: dict[str, object] = {}
        while idx < len(raw_lines):
            indent, content = raw_lines[idx]
            if indent < first_indent:
                break
            assert indent == first_indent and not content.startswith("- "), f"Bad mapping line: {content}"
            k, _, v = content.partition(":")
            k = k.strip()
            v = v.strip()
            idx += 1
            if v:
                mapping[k] = _scalar(v)
            else:
                nested, idx = _parse_block(idx, first_indent + 1)
                mapping[k] = nested
        return mapping, idx

    parsed, next_idx = _parse_block(0, 0)
    assert next_idx == len(raw_lines)
    assert isinstance(parsed, dict)
    return parsed


def test_production_enforces_postgresql_and_https_cors_unconditionally(tmp_path: Path) -> None:
    # Supported URIs normalize postgres:// and postgresql:// -> postgresql+psycopg://
    assert (
        normalize_database_url("postgres://user:pass@dpg-123:5432/aira")
        == "postgresql+psycopg://user:pass@dpg-123:5432/aira"
    )
    assert (
        normalize_database_url("postgresql://user:pass@dpg-123:5432/aira")
        == "postgresql+psycopg://user:pass@dpg-123:5432/aira"
    )
    assert normalize_database_url("sqlite:///./data/aira.db") == "sqlite:///./data/aira.db"

    pg_url = "postgres://aira_user:secret@dpg-xyz.singapore-postgres.render.com/aira"
    pg_settings = Settings(
        env="production",
        database_url=pg_url,
        cors_origins=["https://app.aira.example"],
        _env_file=None,
    )
    assert pg_settings.database_url.startswith("postgresql+psycopg://")
    assert pg_settings.is_postgresql is True

    # ALL SQLite variants must be rejected whenever AIRA_ENV=production
    sqlite_candidates = [
        None,  # omitted default sqlite:///./data/aira.db
        "sqlite:///./data/aira.db",
        f"sqlite:///{tmp_path / 'alternate_prod.db'}",
        "sqlite:///:memory:",
    ]
    for candidate in sqlite_candidates:
        kwargs: dict[str, object] = {
            "env": "production",
            "cors_origins": ["https://app.aira.example"],
            "_env_file": None,
        }
        if candidate is not None:
            kwargs["database_url"] = candidate
        with pytest.raises(ValidationError, match="PostgreSQL AIRA_DATABASE_URL"):
            Settings(**kwargs)  # type: ignore[arg-type]

    # Direct create_app() guard rejects non-PostgreSQL production settings even via model_construct
    constructed_sqlite = Settings.model_construct(
        env="production",
        database_url="sqlite:///:memory:",
        cors_origins=["https://app.aira.example"],
    )
    assert constructed_sqlite.is_postgresql is False
    with pytest.raises(RuntimeError, match="PostgreSQL AIRA_DATABASE_URL"):
        create_app(settings=constructed_sqlite)

    # Unsupported schemes and malformed URLs rejected in every environment
    for bad_url in ("mysql://u:p@host/db", "http://example.com/db", "postgresql://[::1"):
        with pytest.raises(ValidationError):
            Settings(env="development", database_url=bad_url, _env_file=None)
        with pytest.raises(ValidationError):
            Settings(
                env="production",
                database_url=bad_url,
                cors_origins=["https://app.aira.example"],
                _env_file=None,
            )

    # Production MUST explicitly set HTTPS non-localhost CORS origins OR a valid RENDER_EXTERNAL_URL
    with pytest.raises(ValidationError, match="AIRA_CORS_ORIGINS must be explicitly configured"):
        Settings(env="production", database_url=pg_url, _env_file=None)

    # Exact Render-assigned URL satisfies production CORS without hardcoding a hostname
    render_origin_settings = Settings(
        env="production",
        database_url=pg_url,
        render_external_url="https://aira-web-test.onrender.com/",
        _env_file=None,
    )
    assert render_origin_settings.cors_origins == ["https://aira-web-test.onrender.com"]

    # Insecure or malformed RENDER_EXTERNAL_URL is strictly rejected
    for bad_render_url in (
        "http://aira-web-test.onrender.com",
        "https://localhost:8000",
        "https://aira-web-test.onrender.com/subpath",
    ):
        with pytest.raises(ValidationError, match="RENDER_EXTERNAL_URL"):
            Settings(
                env="production",
                database_url=pg_url,
                render_external_url=bad_render_url,
                _env_file=None,
            )

    for bad_origin in (
        [],
        ["http://localhost:5173"],
        ["http://127.0.0.1:3000"],
        ["https://localhost:5173"],
        ["http://app.aira.example"],
        ["https://app.aira.example/path"],
    ):
        with pytest.raises(ValidationError, match="AIRA_CORS_ORIGINS"):
            Settings(env="production", database_url=pg_url, cors_origins=bad_origin, _env_file=None)

    # Mismatched CSRF cookie domain against production frontend origin rejected at startup
    with pytest.raises(ValidationError, match="AIRA_AUTH_CSRF_COOKIE_DOMAIN"):
        Settings(
            env="production",
            database_url=pg_url,
            cors_origins=["https://app.aira.example"],
            auth_csrf_cookie_domain="otherdomain.example",
            _env_file=None,
        )

    # SameSite=none without Secure cookie is rejected
    with pytest.raises(ValidationError, match="AIRA_AUTH_COOKIE_SECURE"):
        Settings(
            env="development",
            auth_cookie_samesite="none",
            auth_cookie_secure=False,
            _env_file=None,
        )


def test_integrated_uvicorn_proxy_middleware_and_rate_limit_architecture(tmp_path: Path) -> None:
    """Exercise the real Uvicorn ProxyHeadersMiddleware + FastAPI extraction + account throttling together."""
    import asyncio
    from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware
    from app.core.rate_limit import InMemoryRateLimiter

    async def _asgi_post(asgi_app, *, peer_ip: str, headers: dict[str, str], payload: dict[str, object]) -> tuple[int, dict[str, object]]:
        import json as _json

        body_bytes = _json.dumps(payload).encode("utf-8")
        raw_headers = [
            (k.lower().encode("latin1"), v.encode("latin1")) for k, v in headers.items()
        ]
        raw_headers.extend(
            [
                (b"host", b"api.aira.example"),
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body_bytes)).encode("latin1")),
            ]
        )
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/v1/auth/login",
            "raw_path": b"/api/v1/auth/login",
            "query_string": b"",
            "headers": raw_headers,
            "client": (peer_ip, 45000),
            "server": ("api.aira.example", 443),
        }
        sent = False

        async def _receive():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body_bytes, "more_body": False}
            return {"type": "http.disconnect"}

        status_code = 500
        resp_chunks: list[bytes] = []

        async def _send(msg):
            nonlocal status_code
            if msg["type"] == "http.response.start":
                status_code = int(msg["status"])
            elif msg["type"] == "http.response.body":
                resp_chunks.append(msg.get("body", b""))

        await asgi_app(scope, _receive, _send)
        return status_code, _json.loads(b"".join(resp_chunks).decode("utf-8"))

    # 1. Prove WHY broad 10.0.0.0/8 trust allows sibling private-network services on Render to spoof
    #    X-Forwarded-For BEFORE FastAPI even runs (reproducing the multi-layer trust flaw).
    broad_settings = Settings(
        env="test",
        database_url=f"sqlite:///{tmp_path / 'broad_proxy.db'}",
        trusted_proxy_cidrs=["10.0.0.0/8"],
        auth_rate_limit_per_minute=2,
        login_max_failed_attempts=20,
        _env_file=None,
    )
    broad_app = create_app(settings=broad_settings)
    with TestClient(broad_app):  # initialize lifespan cleanly
        pass
    # Keep fresh app initialized with lifespan manually via TestClient context
    with TestClient(broad_app):
        broad_wrapped = ProxyHeadersMiddleware(broad_app, trusted_hosts="10.0.0.0/8")
        # A sibling workspace service (10.20.30.50) rotating X-Forwarded-For evades IP rate limits
        for spoof_idx in range(1, 4):
            status_c, _ = asyncio.run(
                _asgi_post(
                    broad_wrapped,
                    peer_ip="10.20.30.50",
                    headers={"X-Forwarded-For": f"203.0.113.{spoof_idx}"},
                    payload={"email": f"u{spoof_idx}@example.com", "password": "wrong-password-123"},
                )
            )
            assert status_c == 401

    # 2. Hardened Render config: Uvicorn trusts ONLY loopback (127.0.0.1) and FastAPI
    #    trusted_proxy_cidrs=[]:
    #    - Shared Render proxy peer (10.20.30.50) does NOT cause distinct legitimate users
    #      to throttle each other on an aggregate peer-IP bucket!
    #    - Spoofing X-Forwarded-For / True-Client-IP / CF-Connecting-IP cannot alter identity
    #      or bypass per-account rate limits.
    #    - Route-global protection independently caps rotating-account attacks.
    hardened_settings = Settings(
        env="test",
        database_url=f"sqlite:///{tmp_path / 'hardened_proxy.db'}",
        trusted_proxy_cidrs=[],
        auth_account_rate_limit_per_minute=2,
        route_global_login_per_minute=6,
        login_max_failed_attempts=10,
        _env_file=None,
    )
    hardened_app = create_app(settings=hardened_settings)
    with TestClient(hardened_app):
        hardened_app.state.rate_limiter = InMemoryRateLimiter()
        hardened_wrapped = ProxyHeadersMiddleware(hardened_app, trusted_hosts="127.0.0.1")

        # 3 distinct legitimate users behind the SAME shared proxy IP (10.20.30.50)
        # do NOT consume each other's per-account login quota.
        for i in range(1, 4):
            sc, _ = asyncio.run(
                _asgi_post(
                    hardened_wrapped,
                    peer_ip="10.20.30.50",
                    headers={
                        "X-Forwarded-For": f"198.18.0.{i}",
                        "True-Client-IP": f"1.1.1.{i}",
                        "CF-Connecting-IP": f"8.8.8.{i}",
                    },
                    payload={"email": f"acct{i}@example.com", "password": "wrong-password-123"},
                )
            )
            assert sc == 401

        # Repeating a single victim account across rotated peer IPs and forged headers hits
        # the per-account bucket after 2 attempts.
        for i in range(1, 3):
            sc, _ = asyncio.run(
                _asgi_post(
                    hardened_wrapped,
                    peer_ip=f"10.20.31.{i}",
                    headers={
                        "X-Forwarded-For": f"203.0.113.{i}",
                        "CF-Connecting-IP": f"9.9.9.{i}",
                        "True-Client-IP": f"8.8.4.{i}",
                    },
                    payload={"email": "victim@example.com", "password": "wrong-password-123"},
                )
            )
            assert sc == 401
        acct_blocked_sc, acct_blocked_body = asyncio.run(
            _asgi_post(
                hardened_wrapped,
                peer_ip="10.20.31.99",
                headers={"X-Forwarded-For": "203.0.113.99"},
                payload={"email": "  VICTIM@Example.COM ", "password": "wrong-password-123"},
            )
        )
        assert acct_blocked_sc == 429
        assert acct_blocked_body["code"] == "rate_limit_exceeded"

        # Rotating distinct emails on the 6th total login hits the route-global protection!
        global_blocked_sc, global_blocked_body = asyncio.run(
            _asgi_post(
                hardened_wrapped,
                peer_ip="10.20.30.50",
                headers={"X-Forwarded-For": "198.18.0.200"},
                payload={"email": "rotator@example.com", "password": "wrong-password-123"},
            )
        )
        assert global_blocked_sc == 429
        assert global_blocked_body["code"] == "service_rate_limit_exceeded"

    # 3. Verify rejecting unsafe CIDR wildcards in trusted_proxy_cidrs
    for bad_cidr in (["*"], ["0.0.0.0/0"], ["::/0"], ["not-a-cidr"]):
        with pytest.raises(ValidationError):
            Settings(trusted_proxy_cidrs=bad_cidr, _env_file=None)


def test_render_blueprint_schema_and_proxy_topology() -> None:
    """Validate zero-cost 2-service Render Blueprint schema, Neon DB config, loopback proxy, and host-only cookies."""
    raw = (_BACKEND_ROOT.parent / "render.yaml").read_text(encoding="utf-8")
    spec = _parse_yaml_subset(raw)
    assert set(spec.keys()) == {"services"}
    assert "databases" not in spec  # Neon Free PostgreSQL replaces paid Render Postgres

    services = spec["services"]
    assert isinstance(services, list) and len(services) == 2

    svc_by_name = {s["name"]: s for s in services if isinstance(s, dict)}
    assert set(svc_by_name.keys()) == {"aira-redis", "aira-web"}

    redis_svc = svc_by_name["aira-redis"]
    assert redis_svc["type"] == "keyvalue"
    assert redis_svc["plan"] == "free"
    assert redis_svc["ipAllowList"] == []

    web_svc = svc_by_name["aira-web"]
    assert web_svc["type"] == "web"
    assert web_svc["runtime"] == "python"
    assert web_svc["plan"] == "free"
    assert web_svc["region"] == redis_svc["region"]
    assert "rootDir" not in web_svc
    assert "preDeployCommand" not in web_svc  # Unavailable on Render Free Web Services
    assert (
        web_svc["buildCommand"]
        == "npm ci && npm run build && pip install -r backend/requirements.txt"
    )
    assert web_svc["healthCheckPath"] == "/api/v1/ready"
    start_cmd = str(web_svc["startCommand"])
    assert "alembic upgrade head && uvicorn app.main:app" in start_cmd
    assert "--host 0.0.0.0 --port $PORT" in start_cmd
    assert "--workers 1" in start_cmd
    assert '--forwarded-allow-ips="127.0.0.1"' in start_cmd
    assert "10.0.0.0/8" not in start_cmd
    assert "100.64.0.0/10" not in start_cmd

    web_envs = {e["key"]: e for e in web_svc["envVars"] if isinstance(e, dict)}  # type: ignore[index]
    assert web_envs["AIRA_ENV"]["value"] == "production"
    assert web_envs["NODE_VERSION"]["value"] == "22"
    assert web_envs["AIRA_DATABASE_URL"].get("sync") is False
    assert "fromDatabase" not in web_envs["AIRA_DATABASE_URL"]
    assert web_envs["AIRA_REDIS_URL"]["fromService"] == {
        "type": "keyvalue",
        "name": "aira-redis",
        "property": "connectionString",
    }
    assert web_envs["AIRA_DISTRIBUTED_RATE_LIMIT_ENABLED"]["value"] == "true"
    assert web_envs["AIRA_RATE_LIMIT_BACKEND"]["value"] == "redis"
    assert web_envs["AIRA_TRUSTED_PROXY_CIDRS"]["value"] == "[]"
    assert web_envs["AIRA_AUTH_COOKIE_SECURE"]["value"] == "true"
    assert web_envs["AIRA_AUTH_COOKIE_SAMESITE"]["value"] == "lax"
    # Same-origin cookies must stay strictly host-only
    assert "AIRA_AUTH_COOKIE_DOMAIN" not in web_envs
    assert "AIRA_AUTH_CSRF_COOKIE_DOMAIN" not in web_envs
    # Do not hardcode invented hostnames; Render injects RENDER_EXTERNAL_URL dynamically
    assert "AIRA_CORS_ORIGINS" not in web_envs
    assert web_envs["VITE_AIRA_DATA_MODE"]["value"] == "live"
    assert "VITE_API_BASE_URL" not in web_envs
    assert web_envs["AIRA_GEMINI_PUBLIC_ACCESS_MODE"]["value"] == "disabled"
    Settings(trusted_proxy_cidrs=web_envs["AIRA_TRUSTED_PROXY_CIDRS"]["value"], _env_file=None)


def test_same_origin_frontend_serving_spa_fallback_and_api_boundaries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FastAPI serves built Vite dist/ and SPA fallback without swallowing /api/*, /docs, or traversal."""
    dist_dir = tmp_path / "dist"
    (dist_dir / "assets").mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><html><body>AIRA_SPA_SHELL</body></html>", encoding="utf-8")
    (dist_dir / "assets" / "app-abc123.js").write_text("console.log('aira');", encoding="utf-8")
    secret_outside = tmp_path / "secret.txt"
    secret_outside.write_text("TOP_SECRET", encoding="utf-8")

    local_engine = create_db_engine(f"sqlite:///{tmp_path / 'spa_prod.db'}")
    monkeypatch.setattr("app.main.create_db_engine", lambda _url: local_engine)

    prod_settings = Settings(
        env="production",
        database_url="postgresql+psycopg://aira:aira@localhost:5432/aira",
        render_external_url="https://aira-free.onrender.com",
        jwt_secret="same-origin-spa-test-jwt-secret-32chars!",
        frontend_dist_dir=str(dist_dir),
        _env_file=None,
    )
    app = create_app(settings=prod_settings)
    with TestClient(app) as client:
        # 1. Root and client-side SPA routes serve index.html with security headers
        root_res = client.get("/")
        assert root_res.status_code == 200
        assert "AIRA_SPA_SHELL" in root_res.text
        assert root_res.headers["cache-control"] == "no-cache"
        assert root_res.headers["x-content-type-options"] == "nosniff"
        assert root_res.headers["x-frame-options"] == "DENY"

        spa_res = client.get("/household/rooms/plan")
        assert spa_res.status_code == 200
        assert "AIRA_SPA_SHELL" in spa_res.text

        # 2. Built assets under dist/assets/ serve cleanly with immutable cache header
        asset_res = client.get("/assets/app-abc123.js")
        assert asset_res.status_code == 200
        assert "console.log('aira')" in asset_res.text
        assert "immutable" in asset_res.headers["cache-control"]

        # 3. Missing static asset returns JSON 404 rather than silently serving index.html
        missing_asset = client.get("/assets/missing-chunk.js")
        assert missing_asset.status_code == 404
        assert missing_asset.json()["code"] == "http_404"

        # 4. Unknown /api/* paths (GET and POST) MUST return JSON 404, never SPA HTML
        for path in ("/api", "/api/v1/nonexistent", "/api/unknown/route"):
            r_get = client.get(path)
            assert r_get.status_code == 404
            assert r_get.json()["code"] == "http_404"
        r_post = client.post("/api/v1/nonexistent", json={})
        assert r_post.status_code == 404

        # 5. Disabled production OpenAPI docs stay 404 (not swallowed by SPA fallback)
        for doc_path in ("/docs", "/redoc", "/openapi.json"):
            doc_res = client.get(doc_path)
            assert doc_res.status_code == 404
            assert doc_res.json()["code"] == "http_404"

        # 6. Directory traversal outside dist/ is blocked
        traversal_res = client.get("/assets/../../secret.txt")
        assert traversal_res.status_code == 404
        assert "TOP_SECRET" not in traversal_res.text

        # 7. Real API routes remain intact
        health_res = client.get("/api/v1/health")
        assert health_res.status_code == 200
        assert health_res.json()["status"] == "ok"


def test_repeated_startup_alembic_migrations_and_pg_advisory_lock(tmp_path: Path) -> None:
    """Repeated pre-start `alembic upgrade head` runs are idempotent and lock Postgres safely."""
    db_file = tmp_path / "startup_repeat.db"
    db_url = f"sqlite:///{db_file}"
    for _ in range(3):
        up = _run_alembic(db_url, "upgrade", "head")
        assert up.returncode == 0, up.stderr + up.stdout
    env_source = (_BACKEND_ROOT / "alembic" / "env.py").read_text(encoding="utf-8")
    assert "pg_advisory_xact_lock" in env_source
