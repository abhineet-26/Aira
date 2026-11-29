from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import subprocess
import sys

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.rate_limit import InMemoryRateLimiter
from app.core.security import create_access_token, hash_token, resolve_jwt_secret
from app.db.models import (
    AuthSessionRecord,
    HouseholdProfileRecord,
    ImpactEventRecord,
    UserRecord,
    VerificationTokenRecord,
    apply_phase5_migrations,
    apply_phase7_migrations,
)
from app.db.session import create_db_engine, create_session_factory
from app.main import create_app
from app.services.email import InMemoryEmailProvider

_BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _make_auth_app(tmp_path: Path, **overrides: object):
    db_file = tmp_path / "auth_test.db"
    settings = Settings(
        env="test",
        log_level="WARNING",
        database_url=f"sqlite:///{db_file}",
        cors_origins=["http://localhost:3000", "http://localhost:5173"],
        _env_file=None,
        **overrides,  # type: ignore[arg-type]
    )
    app = create_app(settings=settings)
    return app, settings


def _register_user(
    client: TestClient,
    *,
    email: str,
    password: str = "CorrectHorseBatteryStaple123!",
    display_name: str = "Aira User",
) -> dict:
    res = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": display_name},
    )
    assert res.status_code == 201, res.text
    return res.json()


def test_registration_verification_password_reset_and_secret_hygiene(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    app, settings = _make_auth_app(tmp_path, require_verified_email_for_writes=True)
    raw_password = "MySuperSecretPassphrase!2026"
    with caplog.at_level("DEBUG"), TestClient(app) as client:
        reg = _register_user(client, email="  Alice@Example.COM ", password=raw_password, display_name="Alice")
        token_a = reg["access_token"]
        assert reg["user"]["email"] == "alice@example.com"
        assert reg["user"]["is_verified"] is False

        # Duplicate email rejected cleanly
        dup = client.post(
            "/api/v1/auth/register",
            json={"email": "alice@example.com", "password": raw_password, "display_name": "Alice2"},
        )
        assert dup.status_code == 409
        assert dup.json()["code"] == "email_already_registered"

        # DB stores Argon2id hash and SHA-256 token digests — never plaintext password or raw tokens
        mailer: InMemoryEmailProvider = app.state.email_provider
        assert len(mailer.outbox) == 1
        verify_token = mailer.outbox[0].token

        with app.state.session_factory() as db:
            user = db.scalar(select(UserRecord).where(UserRecord.email == "alice@example.com"))
            assert user is not None
            assert user.password_hash.startswith("$argon2id$")
            assert raw_password not in user.password_hash

            vt = db.scalar(select(VerificationTokenRecord))
            assert vt is not None
            assert vt.token_hash == hash_token(verify_token)
            assert verify_token not in vt.token_hash

        # require_verified_email_for_writes blocks writes before verification
        blocked_write = client.post(
            "/api/v1/household/profiles",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"city_short": "Bengaluru"},
        )
        assert blocked_write.status_code == 403
        assert blocked_write.json()["code"] == "email_verification_required"

        # Verify email once -> succeeds; second reuse fails 400
        verified = client.post("/api/v1/auth/verify-email", json={"token": verify_token})
        assert verified.status_code == 200
        assert verified.json()["is_verified"] is True

        reused_verify = client.post("/api/v1/auth/verify-email", json={"token": verify_token})
        assert reused_verify.status_code == 400

        # Now verified user can create household profile
        created = client.post(
            "/api/v1/household/profiles",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"city_short": "Bengaluru"},
        )
        assert created.status_code == 201

        # Password reset request is non-enumerating for unknown & known emails
        unknown_reset = client.post(
            "/api/v1/auth/password-reset/request",
            json={"email": "nobody@example.com"},
        )
        assert unknown_reset.status_code == 202
        known_reset = client.post(
            "/api/v1/auth/password-reset/request",
            json={"email": "alice@example.com"},
        )
        assert known_reset.status_code == 202
        reset_token = mailer.outbox[-1].token

        new_password = "BrandNewStrongPassphrase!2027"
        confirm = client.post(
            "/api/v1/auth/password-reset/confirm",
            json={"token": reset_token, "new_password": new_password},
        )
        assert confirm.status_code == 200

        # Old access token was immediately invalidated by token_version increment
        stale_access = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {token_a}"},
        )
        assert stale_access.status_code == 401

        # Old password fails; new password logs in
        old_login = client.post(
            "/api/v1/auth/login",
            json={"email": "alice@example.com", "password": raw_password},
        )
        assert old_login.status_code == 401

        new_login = client.post(
            "/api/v1/auth/login",
            json={"email": "alice@example.com", "password": new_password},
        )
        assert new_login.status_code == 200

        # Ensure sensitive secrets never landed in logs
        log_blob = "\n".join(r.getMessage() for r in caplog.records)
        assert raw_password not in log_blob
        assert new_password not in log_blob
        assert verify_token not in log_blob
        assert reset_token not in log_blob


def test_refresh_rotation_reuse_detection_expiry_csrf_and_logout(tmp_path: Path) -> None:
    app, settings = _make_auth_app(tmp_path)
    with TestClient(app) as client:
        reg = _register_user(client, email="bob@example.com")
        access_1 = reg["access_token"]
        refresh_1 = client.cookies.get(settings.auth_cookie_name)
        csrf_1 = client.cookies.get(settings.auth_csrf_cookie_name)
        assert refresh_1 is not None and csrf_1 is not None

        # Verify Set-Cookie security attributes on registration/login
        set_cookie_headers = client.post(
            "/api/v1/auth/login",
            json={"email": "bob@example.com", "password": "CorrectHorseBatteryStaple123!"},
        ).headers.get_list("set-cookie")
        refresh_header = next(h for h in set_cookie_headers if settings.auth_cookie_name in h)
        assert "httponly" in refresh_header.lower()
        assert "samesite=lax" in refresh_header.lower()
        assert "path=/api/v1/auth" in refresh_header.lower()

        refresh_2 = client.cookies.get(settings.auth_cookie_name)
        csrf_2 = client.cookies.get(settings.auth_csrf_cookie_name)
        assert refresh_2 is not None and csrf_2 is not None

        # Refresh without CSRF header -> 403
        no_csrf = client.post("/api/v1/auth/refresh")
        assert no_csrf.status_code == 403
        assert no_csrf.json()["code"] == "csrf_validation_failed"

        # Refresh with invalid Origin -> 403
        bad_origin = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "https://evil.attacker.example", "X-CSRF-Token": csrf_2},
        )
        assert bad_origin.status_code == 403
        assert bad_origin.json()["code"] == "csrf_origin_invalid"

        # Valid refresh rotates token and issues new pair
        rotated = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "http://localhost:5173", "X-CSRF-Token": csrf_2},
        )
        assert rotated.status_code == 200
        refresh_3 = client.cookies.get(settings.auth_cookie_name)
        csrf_3 = client.cookies.get(settings.auth_csrf_cookie_name)
        assert refresh_3 is not None and refresh_3 != refresh_2
        assert csrf_3 is not None and csrf_3 != csrf_2

        # Replay detection: presenting already-rotated refresh_2 revokes the entire session family!
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_2, path="/api/v1/auth")
        client.cookies.set(settings.auth_csrf_cookie_name, csrf_2, path="/")
        replay = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "http://localhost:5173", "X-CSRF-Token": csrf_2},
        )
        assert replay.status_code == 401
        assert replay.json()["code"] == "session_revoked"

        # Even the previously valid child refresh_3 must now be revoked too!
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_3, path="/api/v1/auth")
        client.cookies.set(settings.auth_csrf_cookie_name, csrf_3, path="/")
        after_family_revoke = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "http://localhost:5173", "X-CSRF-Token": csrf_3},
        )
        assert after_family_revoke.status_code == 401

        # Fresh login + logout revokes session
        client.cookies.clear()
        login_res = client.post(
            "/api/v1/auth/login",
            json={"email": "bob@example.com", "password": "CorrectHorseBatteryStaple123!"},
        )
        assert login_res.status_code == 200
        access_live = login_res.json()["access_token"]
        csrf_live = client.cookies.get(settings.auth_csrf_cookie_name)
        logout_res = client.post(
            "/api/v1/auth/logout",
            headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf_live or ""},
        )
        assert logout_res.status_code == 204

        # logout-all invalidates even an active short-lived access JWT via token_version
        login_res_2 = client.post(
            "/api/v1/auth/login",
            json={"email": "bob@example.com", "password": "CorrectHorseBatteryStaple123!"},
        )
        access_2 = login_res_2.json()["access_token"]
        assert (
            client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_2}"}).status_code
            == 200
        )
        assert (
            client.post(
                "/api/v1/auth/logout-all",
                headers={"Authorization": f"Bearer {access_2}"},
            ).status_code
            == 204
        )
        assert (
            client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_2}"}).status_code
            == 401
        )
        # Also confirm earlier access_1 stays rejected
        assert (
            client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_1}"}).status_code
            == 401
        )

        # Expired JWT and expired refresh session both rejected 401
        secret = resolve_jwt_secret(settings, app.state)
        expired_jwt, _ = create_access_token(
            user_id=reg["user"]["id"],
            token_version=99,
            secret=secret,
            ttl_minutes=-5,
        )
        assert (
            client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_jwt}"}).status_code
            == 401
        )

        # Force an expired refresh session row in DB
        client.cookies.clear()
        login_res_3 = client.post(
            "/api/v1/auth/login",
            json={"email": "bob@example.com", "password": "CorrectHorseBatteryStaple123!"},
        )
        assert login_res_3.status_code == 200
        exp_refresh = client.cookies.get(settings.auth_cookie_name)
        exp_csrf = client.cookies.get(settings.auth_csrf_cookie_name)
        with app.state.session_factory() as db:
            row = db.scalar(
                select(AuthSessionRecord).where(
                    AuthSessionRecord.token_hash == hash_token(exp_refresh or "")
                )
            )
            assert row is not None
            row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            db.commit()
        exp_resp = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "http://localhost:3000", "X-CSRF-Token": exp_csrf or ""},
        )
        assert exp_resp.status_code == 401
        assert exp_resp.json()["code"] == "session_expired"
        assert access_live  # silence unused check


def test_login_lockout_and_auth_rate_limits(tmp_path: Path) -> None:
    app, _ = _make_auth_app(
        tmp_path,
        login_max_failed_attempts=3,
        login_lockout_minutes=15,
        auth_rate_limit_per_minute=20,
    )
    with TestClient(app) as client:
        _register_user(client, email="locktest@example.com")
        for _ in range(3):
            bad = client.post(
                "/api/v1/auth/login",
                json={"email": "locktest@example.com", "password": "WrongPassword123!"},
            )
            assert bad.status_code == 401

        # 4th attempt is locked out (even with right password)
        locked = client.post(
            "/api/v1/auth/login",
            json={"email": "locktest@example.com", "password": "CorrectHorseBatteryStaple123!"},
        )
        assert locked.status_code == 429
        assert locked.json()["code"] == "account_locked"

    # Per-account auth rate limit + route-global limit + trusted-proxy IP limit
    rl_app, _ = _make_auth_app(
        tmp_path,
        auth_account_rate_limit_per_minute=2,
        route_global_register_per_hour=5,
    )
    with TestClient(rl_app) as rl_client:
        # Different users behind unconfigured/shared ingress do NOT share an account quota
        for idx in range(3):
            r = rl_client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"rl{idx}@example.com",
                    "password": "CorrectHorseBatteryStaple123!",
                    "display_name": "RL",
                },
            )
            assert r.status_code == 201

        # Repeated attempts against the SAME normalized email hit account limit (429 rate_limit_exceeded)
        for idx in range(2):
            r = rl_client.post(
                "/api/v1/auth/resend-verification",
                json={"email": "rl0@example.com"},
            )
            assert r.status_code == 202
        acct_blocked = rl_client.post(
            "/api/v1/auth/resend-verification",
            json={"email": "  RL0@Example.COM "},
        )
        assert acct_blocked.status_code == 429
        assert acct_blocked.json()["code"] == "rate_limit_exceeded"

        # Exhausting remaining route-global register budget across distinct emails hits 429 service_rate_limit_exceeded
        for idx in range(3, 5):
            r = rl_client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"rl{idx}@example.com",
                    "password": "CorrectHorseBatteryStaple123!",
                    "display_name": "RL",
                },
            )
            assert r.status_code == 201
        global_blocked = rl_client.post(
            "/api/v1/auth/register",
            json={
                "email": "rl-global-blocked@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "RL",
            },
        )
        assert global_blocked.status_code == 429
        assert global_blocked.json()["code"] == "service_rate_limit_exceeded"

    # Explicit trusted-proxy IP rate limiting still applies when trusted_proxy_cidrs is configured
    ip_rl_app, _ = _make_auth_app(
        tmp_path / "ip_rl",
        trusted_proxy_cidrs=["127.0.0.1/32"],
        auth_rate_limit_per_minute=2,
    )
    (tmp_path / "ip_rl").mkdir(exist_ok=True)
    with TestClient(ip_rl_app) as ip_client:
        for idx in range(2):
            r = ip_client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"iprl{idx}@example.com",
                    "password": "CorrectHorseBatteryStaple123!",
                    "display_name": "IP",
                },
            )
            assert r.status_code == 201
        ip_blocked = ip_client.post(
            "/api/v1/auth/register",
            json={
                "email": "iprl-blocked@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "IP",
            },
        )
        assert ip_blocked.status_code == 429
        assert ip_blocked.json()["code"] == "rate_limit_exceeded"


def test_comprehensive_idor_and_ownership_authorization_matrix(tmp_path: Path) -> None:
    app, _ = _make_auth_app(tmp_path)
    with TestClient(app) as client:
        # Also seed a legacy quarantined unowned row (owner_user_id=None) -> unreachable by anyone
        with app.state.session_factory() as db:
            legacy_home = HouseholdProfileRecord(
                owner_user_id=None,
                household_label="Legacy Quarantined Workspace",
            )
            db.add(legacy_home)
            db.flush()
            legacy_home_id = legacy_home.id
            db.add(
                ImpactEventRecord(
                    owner_user_id=None,
                    household_id=legacy_home_id,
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
            db.commit()

        user_a = _register_user(client, email="owner-a@example.com", display_name="Owner A")
        user_b = _register_user(client, email="owner-b@example.com", display_name="Owner B")
        h_a = {"Authorization": f"Bearer {user_a['access_token']}"}
        h_b = {"Authorization": f"Bearer {user_b['access_token']}"}

        # 1. Anonymous requests rejected 401 across protected endpoints
        assert client.get("/api/v1/auth/me").status_code == 401
        assert client.get("/api/v1/household/profiles").status_code == 401
        assert client.post("/api/v1/household/profiles", json={}).status_code == 401
        assert client.get("/api/v1/impact/receipts").status_code == 401
        assert client.get("/api/v1/impact/rhythm").status_code == 401
        assert client.post("/api/v1/impact/events", json={}).status_code == 401

        # 2. Owner A creates household + member + indoor observation + impact event
        a_home = client.post(
            "/api/v1/household/profiles",
            headers=h_a,
            json={"household_label": "Home A", "city_short": "Bengaluru"},
        )
        assert a_home.status_code == 201
        a_hid = a_home.json()["id"]

        a_member = client.post(
            f"/api/v1/household/profiles/{a_hid}/members",
            headers=h_a,
            json={"display_name": "Child A", "role_group": "child", "sensitivity_level": "high"},
        )
        assert a_member.status_code == 201
        a_mid = a_member.json()["id"]

        a_obs = client.post(
            f"/api/v1/household/profiles/{a_hid}/indoor-observations",
            headers=h_a,
            json={
                "zone_name": "Nursery",
                "pm2_5": 42.0,
                "classification": "measured",
                "observed_at": "2026-11-28T09:00:00Z",
            },
        )
        assert a_obs.status_code == 201
        a_oid = a_obs.json()["id"]

        shared_idem_key = "shared-client-key-0001"
        a_event = client.post(
            "/api/v1/impact/events",
            headers=h_a,
            json={
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "household_id": a_hid,
                "idempotency_key": shared_idem_key,
                "replacement_mode": "walk",
                "displaced_mode": "petrol_hatchback",
                "distance_km": 5.0,
            },
        )
        assert a_event.status_code == 201
        a_eid = a_event.json()["id"]

        # 3. Cross-user B cannot read/mutate/delete ANY of A's or legacy quarantined resources (non-disclosing 404)
        for method, path, body in [
            ("GET", f"/api/v1/household/profiles/{a_hid}", None),
            ("GET", f"/api/v1/household/profiles/{legacy_home_id}", None),
            ("PATCH", f"/api/v1/household/profiles/{a_hid}", {"city_short": "Hacked"}),
            ("DELETE", f"/api/v1/household/profiles/{a_hid}", None),
            (
                "POST",
                f"/api/v1/household/profiles/{a_hid}/members",
                {"display_name": "Intruder", "role_group": "adult"},
            ),
            ("DELETE", f"/api/v1/household/profiles/{a_hid}/members/{a_mid}", None),
            (
                "POST",
                f"/api/v1/household/profiles/{a_hid}/indoor-observations",
                {"zone_name": "Hall", "pm2_5": 10.0, "classification": "estimate"},
            ),
            ("GET", f"/api/v1/household/profiles/{a_hid}/indoor-observations", None),
            ("DELETE", f"/api/v1/household/profiles/{a_hid}/indoor-observations/{a_oid}", None),
            (
                "POST",
                "/api/v1/impact/events",
                {
                    "confirmed_completed": True,
                    "event_type": "indoor_source_control",
                    "occurred_at": "2026-11-28T09:00:00Z",
                    "household_id": a_hid,
                    "indoor_action_kind": "ran_hepa_purifier",
                },
            ),
            ("GET", f"/api/v1/impact/receipts?household_id={a_hid}", None),
            ("GET", f"/api/v1/impact/rhythm?household_id={a_hid}", None),
            ("DELETE", f"/api/v1/impact/events/{a_eid}", None),
        ]:
            resp = client.request(method, path, headers=h_b, json=body)
            assert resp.status_code == 404, f"Expected 404 for {method} {path}, got {resp.status_code}"

        # 4. Listing returns ONLY own rows (B sees 0; A sees only A, never legacy quarantined row)
        assert client.get("/api/v1/household/profiles", headers=h_b).json() == []
        assert client.get("/api/v1/impact/receipts?period=all", headers=h_b).json()["items"] == []
        assert (
            client.get("/api/v1/impact/rhythm", headers=h_b).json()["totals"]["total_confirmed_actions"]
            == 0
        )
        a_profiles = client.get("/api/v1/household/profiles", headers=h_a).json()
        assert [p["id"] for p in a_profiles] == [a_hid]

        # 5. Cross-user idempotency key isolation: B reusing shared_idem_key creates B's OWN receipt cleanly!
        b_event = client.post(
            "/api/v1/impact/events",
            headers=h_b,
            json={
                "confirmed_completed": True,
                "event_type": "mask_or_route_protection",
                "occurred_at": "2026-11-28T10:00:00Z",
                "idempotency_key": shared_idem_key,
                "protection_measure": "wore_n95_or_kn95_mask",
            },
        )
        assert b_event.status_code == 201
        assert b_event.json()["id"] != a_eid
        assert b_event.json()["event_type"] == "mask_or_route_protection"

        # Same user A replaying same key with same payload returns A's receipt (200)
        a_replay = client.post(
            "/api/v1/impact/events",
            headers=h_a,
            json={
                "confirmed_completed": True,
                "event_type": "commute_mode_shift",
                "occurred_at": "2026-11-28T09:00:00+05:30",
                "household_id": a_hid,
                "idempotency_key": shared_idem_key,
                "replacement_mode": "walk",
                "displaced_mode": "petrol_hatchback",
                "distance_km": 5.0,
            },
        )
        assert a_replay.status_code == 200
        assert a_replay.json()["id"] == a_eid

        # 6. Deleting A's household preserves A's impact receipt (household_id=None) owned by A, hidden from B
        assert client.delete(f"/api/v1/household/profiles/{a_hid}", headers=h_a).status_code == 204
        a_receipts = client.get("/api/v1/impact/receipts?period=all", headers=h_a).json()["items"]
        assert len(a_receipts) == 1
        assert a_receipts[0]["id"] == a_eid
        assert a_receipts[0]["household_id"] is None
        assert len(client.get("/api/v1/impact/receipts?period=all", headers=h_b).json()["items"]) == 1


def test_production_authenticated_mode_and_fail_closed_boundaries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pg_dummy_url = "postgresql+psycopg://aira:aira@localhost:5432/aira"
    prod_cors = ["https://app.aira.example"]

    # Weak JWT secret rejected in production
    with pytest.raises(ValidationError, match="AIRA_JWT_SECRET"):
        Settings(
            env="production",
            database_url=pg_dummy_url,
            cors_origins=prod_cors,
            jwt_secret="short-secret",
            _env_file=None,
        )

    with pytest.raises(ValidationError, match="AIRA_AUTH_COOKIE_SECURE"):
        Settings(
            env="production",
            database_url=pg_dummy_url,
            cors_origins=prod_cors,
            auth_cookie_secure=False,
            _env_file=None,
        )

    # Configured production app enables auth + household + impact ONLY behind real auth/ACLs
    eng = create_db_engine(f"sqlite:///{tmp_path / 'prod_auth.db'}")
    apply_phase5_migrations(eng)
    apply_phase7_migrations(eng)
    monkeypatch.setattr("app.main.create_db_engine", lambda _url: eng)

    prod_settings = Settings(
        env="production",
        database_url=pg_dummy_url,
        cors_origins=prod_cors,
        jwt_secret="super-secure-production-jwt-secret-key-2026",
        _env_file=None,
    )
    prod_app = create_app(settings=prod_settings)
    with TestClient(prod_app) as prod_client:
        prod_app.state.rate_limiter = InMemoryRateLimiter()
        assert prod_client.get("/docs").status_code == 404
        assert prod_client.get("/api/v1/household/profiles").status_code == 401
        assert prod_client.get("/api/v1/impact/receipts").status_code == 401

        reg = _register_user(prod_client, email="prod-user@example.com")
        cookies_hdr = prod_client.post(
            "/api/v1/auth/login",
            json={"email": "prod-user@example.com", "password": "CorrectHorseBatteryStaple123!"},
        ).headers.get_list("set-cookie")
        refresh_cookie = next(h for h in cookies_hdr if prod_settings.auth_cookie_name in h)
        assert "secure" in refresh_cookie.lower()

        headers = {"Authorization": f"Bearer {reg['access_token']}"}
        assert prod_client.get("/api/v1/household/profiles", headers=headers).status_code == 200
        assert prod_client.get("/api/v1/impact/receipts", headers=headers).status_code == 200


def test_stage1b_postgres_migration_and_cross_user_idempotency_in_ci() -> None:
    pg_url = os.environ.get("AIRA_TEST_POSTGRES_URL", "").strip()
    require_pg = os.environ.get("AIRA_REQUIRE_POSTGRES_TESTS", "") == "1"
    if not pg_url:
        if require_pg:
            pytest.fail("AIRA_REQUIRE_POSTGRES_TESTS=1 but AIRA_TEST_POSTGRES_URL is not set.")
        pytest.skip("AIRA_TEST_POSTGRES_URL not configured locally (executed in CI Postgres job).")

    env = dict(os.environ)
    env["AIRA_DATABASE_URL"] = pg_url
    up = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(_BACKEND_ROOT),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert up.returncode == 0, up.stderr + up.stdout

    settings = Settings(
        env="production",
        database_url=pg_url,
        cors_origins=["https://app.aira.example"],
        jwt_secret="postgres-ci-production-jwt-secret-key-2026",
        redis_url=os.environ.get("AIRA_TEST_REDIS_URL") or None,
        distributed_rate_limit_enabled=bool(os.environ.get("AIRA_TEST_REDIS_URL")),
        _env_file=None,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        if not os.environ.get("AIRA_TEST_REDIS_URL"):
            app.state.rate_limiter = InMemoryRateLimiter()
        ts = datetime.now(timezone.utc).timestamp()
        ua = _register_user(client, email=f"pg-a-{ts}@example.com")
        ub = _register_user(client, email=f"pg-b-{ts}@example.com")
        ha = {"Authorization": f"Bearer {ua['access_token']}"}
        hb = {"Authorization": f"Bearer {ub['access_token']}"}

        ra = client.post(
            "/api/v1/impact/events",
            headers=ha,
            json={
                "confirmed_completed": True,
                "event_type": "indoor_source_control",
                "occurred_at": "2026-11-28T09:00:00Z",
                "idempotency_key": f"pg-idem-{ts}",
                "indoor_action_kind": "ran_hepa_purifier",
            },
        )
        rb = client.post(
            "/api/v1/impact/events",
            headers=hb,
            json={
                "confirmed_completed": True,
                "event_type": "indoor_source_control",
                "occurred_at": "2026-11-28T09:00:00Z",
                "idempotency_key": f"pg-idem-{ts}",
                "indoor_action_kind": "ran_hepa_purifier",
            },
        )
        assert ra.status_code == 201 and rb.status_code == 201
        assert ra.json()["id"] != rb.json()["id"]
        assert client.delete(f"/api/v1/impact/events/{ra.json()['id']}", headers=hb).status_code == 404


def test_custom_subdomain_cookie_topology_and_third_party_cookie_restriction(tmp_path: Path) -> None:
    """Verify separated host-only HttpOnly refresh cookie + apex CSRF cookie under custom subdomains."""
    from http.cookies import SimpleCookie

    # Public suffix sharing (.onrender.com) is explicitly prohibited
    for bad_domain in ("onrender.com", ".onrender.com", "vercel.app", "localhost"):
        with pytest.raises(ValidationError):
            Settings(auth_csrf_cookie_domain=bad_domain, _env_file=None)
        with pytest.raises(ValidationError):
            Settings(auth_cookie_domain=bad_domain, _env_file=None)

    db_url = f"sqlite:///{tmp_path / 'subdomain_auth.db'}"
    settings = Settings(
        env="test",
        database_url=db_url,
        cors_origins=["https://app.aira.example"],
        auth_cookie_secure=True,
        auth_cookie_samesite="lax",
        auth_cookie_domain=None,
        auth_csrf_cookie_domain="aira.example",
        jwt_secret="subdomain-test-jwt-secret-key-at-least-32-chars",
        _env_file=None,
    )
    app = create_app(settings=settings)
    base_api_url = "https://api.aira.example"

    def _parse_set_cookies(headers: list[str]) -> dict[str, dict[str, object]]:
        parsed: dict[str, dict[str, object]] = {}
        for hdr in headers:
            jar = SimpleCookie()
            jar.load(hdr)
            for key, morsel in jar.items():
                parsed[key] = {
                    "value": morsel.value,
                    "domain": morsel["domain"],
                    "path": morsel["path"],
                    "httponly": "httponly" in hdr.lower(),
                    "secure": "secure" in hdr.lower(),
                    "samesite": morsel["samesite"],
                    "max_age": morsel["max-age"],
                }
        return parsed

    with TestClient(app, base_url=base_api_url) as client:
        # 1. Registration sets host-only HttpOnly refresh cookie on api.aira.example
        #    and JS-readable CSRF cookie scoped to Domain=aira.example (shared with app.aira.example)
        reg = client.post(
            "/api/v1/auth/register",
            headers={"Origin": "https://app.aira.example"},
            json={
                "email": "subdomain-user@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "Subdomain User",
            },
        )
        assert reg.status_code == 201
        reg_cookies = _parse_set_cookies(reg.headers.get_list("set-cookie"))

        refresh_meta = reg_cookies[settings.auth_cookie_name]
        assert refresh_meta["httponly"] is True
        assert refresh_meta["secure"] is True
        assert str(refresh_meta["samesite"]).lower() == "lax"
        assert refresh_meta["path"] == "/api/v1/auth"
        assert refresh_meta["domain"] == ""  # Strictly host-only on api.aira.example

        csrf_meta = reg_cookies[settings.auth_csrf_cookie_name]
        assert csrf_meta["httponly"] is False  # Readable by document.cookie on app.aira.example
        assert csrf_meta["secure"] is True
        assert str(csrf_meta["samesite"]).lower() == "lax"
        assert csrf_meta["path"] == "/"
        assert csrf_meta["domain"] == "aira.example"

        # 2. Simulate browser with third-party cookies blocked:
        #    app.aira.example (eTLD+1 == aira.example == api.aira.example) is first-party same-site,
        #    so SameSite=Lax cookies are sent on fetch to api.aira.example and document.cookie reads CSRF cookie.
        client.cookies.clear()
        login_res = client.post(
            "/api/v1/auth/login",
            headers={"Origin": "https://app.aira.example"},
            json={
                "email": "subdomain-user@example.com",
                "password": "CorrectHorseBatteryStaple123!",
            },
        )
        assert login_res.status_code == 200
        login_cookies = _parse_set_cookies(login_res.headers.get_list("set-cookie"))
        refresh_1 = str(login_cookies[settings.auth_cookie_name]["value"])
        csrf_1 = str(login_cookies[settings.auth_csrf_cookie_name]["value"])

        # Untrusted cross-site Origin rejected even with CSRF cookie
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_1, path="/api/v1/auth")
        client.cookies.set(
            settings.auth_csrf_cookie_name, csrf_1, domain="aira.example", path="/"
        )
        evil_refresh = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "https://evil.example", "X-CSRF-Token": csrf_1},
        )
        assert evil_refresh.status_code == 403
        assert evil_refresh.json()["code"] == "csrf_origin_invalid"

        # 3. Browser reload / silent session restore via /refresh with app.aira.example Origin + CSRF
        restored = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "https://app.aira.example", "X-CSRF-Token": csrf_1},
        )
        assert restored.status_code == 200
        restored_cookies = _parse_set_cookies(restored.headers.get_list("set-cookie"))
        refresh_2 = str(restored_cookies[settings.auth_cookie_name]["value"])
        csrf_2 = str(restored_cookies[settings.auth_csrf_cookie_name]["value"])
        access_2 = restored.json()["access_token"]
        assert refresh_2 != refresh_1
        assert csrf_2 != csrf_1
        assert (
            client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_2}"}).status_code
            == 200
        )

        # 4. Logout clears BOTH host-only refresh cookie and apex-scoped CSRF cookie cleanly
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_2, path="/api/v1/auth")
        client.cookies.set(
            settings.auth_csrf_cookie_name, csrf_2, domain="aira.example", path="/"
        )
        logout_res = client.post(
            "/api/v1/auth/logout",
            headers={"Origin": "https://app.aira.example", "X-CSRF-Token": csrf_2},
        )
        assert logout_res.status_code == 204
        cleared = _parse_set_cookies(logout_res.headers.get_list("set-cookie"))
        assert cleared[settings.auth_cookie_name]["domain"] == ""
        assert cleared[settings.auth_cookie_name]["path"] == "/api/v1/auth"
        assert cleared[settings.auth_csrf_cookie_name]["domain"] == "aira.example"
        assert cleared[settings.auth_csrf_cookie_name]["path"] == "/"

        # 5. Re-login and verify /logout-all invalidates both active access JWT and refresh sessions
        client.cookies.clear()
        login_2 = client.post(
            "/api/v1/auth/login",
            headers={"Origin": "https://app.aira.example"},
            json={
                "email": "subdomain-user@example.com",
                "password": "CorrectHorseBatteryStaple123!",
            },
        )
        assert login_2.status_code == 200
        access_3 = login_2.json()["access_token"]
        cookies_3 = _parse_set_cookies(login_2.headers.get_list("set-cookie"))
        refresh_3 = str(cookies_3[settings.auth_cookie_name]["value"])
        csrf_3 = str(cookies_3[settings.auth_csrf_cookie_name]["value"])

        assert (
            client.post(
                "/api/v1/auth/logout-all",
                headers={"Origin": "https://app.aira.example", "Authorization": f"Bearer {access_3}"},
            ).status_code
            == 204
        )
        assert (
            client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_3}"}).status_code
            == 401
        )
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_3, path="/api/v1/auth")
        client.cookies.set(
            settings.auth_csrf_cookie_name, csrf_3, domain="aira.example", path="/"
        )
        assert (
            client.post(
                "/api/v1/auth/refresh",
                headers={"Origin": "https://app.aira.example", "X-CSRF-Token": csrf_3},
            ).status_code
            == 401
        )


def test_refresh_error_clears_auth_cookies_on_response(tmp_path: Path) -> None:
    """Expired, invalid, and reused refresh tokens emit cleared auth cookies on 401 responses."""
    from http.cookies import SimpleCookie

    def _parse_cookies(headers: list[str]) -> dict[str, dict[str, str]]:
        parsed: dict[str, dict[str, str]] = {}
        for hdr in headers:
            jar = SimpleCookie()
            jar.load(hdr)
            for key, morsel in jar.items():
                parsed[key] = {
                    "value": morsel.value,
                    "domain": morsel["domain"],
                    "path": morsel["path"],
                    "max_age": morsel["max-age"],
                }
        return parsed

    settings = Settings(
        env="test",
        log_level="WARNING",
        database_url=f"sqlite:///{tmp_path / 'cookie_clear.db'}",
        auth_csrf_cookie_domain="aira.example",
        cors_origins=["https://app.aira.example"],
        _env_file=None,
    )
    app = create_app(settings=settings)

    with TestClient(app, base_url="https://api.aira.example") as client:
        reg = client.post(
            "/api/v1/auth/register",
            headers={"Origin": "https://app.aira.example"},
            json={
                "email": "cookie-clear@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "Cookie User",
            },
        )
        assert reg.status_code == 201
        reg_cookies = _parse_cookies(reg.headers.get_list("set-cookie"))
        refresh_1 = reg_cookies[settings.auth_cookie_name]["value"]
        csrf_1 = reg_cookies[settings.auth_csrf_cookie_name]["value"]

        # 1. Invalid / unknown refresh token emits cookie-clearing Set-Cookie headers
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, "nonexistent-refresh-token", path="/api/v1/auth")
        client.cookies.set(
            settings.auth_csrf_cookie_name, csrf_1, domain="aira.example", path="/"
        )
        bad_res = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "https://app.aira.example", "X-CSRF-Token": csrf_1},
        )
        assert bad_res.status_code == 401
        assert bad_res.json()["code"] == "invalid_session"
        cleared_bad = _parse_cookies(bad_res.headers.get_list("set-cookie"))
        assert cleared_bad[settings.auth_cookie_name]["max_age"] == "0"
        assert cleared_bad[settings.auth_cookie_name]["path"] == "/api/v1/auth"
        assert cleared_bad[settings.auth_csrf_cookie_name]["max_age"] == "0"
        assert cleared_bad[settings.auth_csrf_cookie_name]["domain"] == "aira.example"

        # 2. Rotate validly once, then reuse old token -> 401 + cleared cookies
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_1, path="/api/v1/auth")
        client.cookies.set(
            settings.auth_csrf_cookie_name, csrf_1, domain="aira.example", path="/"
        )
        rot_res = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "https://app.aira.example", "X-CSRF-Token": csrf_1},
        )
        assert rot_res.status_code == 200
        rot_cookies = _parse_cookies(rot_res.headers.get_list("set-cookie"))
        refresh_2 = rot_cookies[settings.auth_cookie_name]["value"]
        csrf_2 = rot_cookies[settings.auth_csrf_cookie_name]["value"]

        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_1, path="/api/v1/auth")
        client.cookies.set(
            settings.auth_csrf_cookie_name, csrf_2, domain="aira.example", path="/"
        )
        reuse_res = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "https://app.aira.example", "X-CSRF-Token": csrf_2},
        )
        assert reuse_res.status_code == 401
        assert reuse_res.json()["code"] == "session_revoked"
        cleared_reuse = _parse_cookies(reuse_res.headers.get_list("set-cookie"))
        assert cleared_reuse[settings.auth_cookie_name]["max_age"] == "0"
        assert cleared_reuse[settings.auth_csrf_cookie_name]["max_age"] == "0"

        # 3. Expired refresh token emits cleared cookies
        client.cookies.clear()
        login_res = client.post(
            "/api/v1/auth/login",
            headers={"Origin": "https://app.aira.example"},
            json={
                "email": "cookie-clear@example.com",
                "password": "CorrectHorseBatteryStaple123!",
            },
        )
        assert login_res.status_code == 200
        login_cookies = _parse_cookies(login_res.headers.get_list("set-cookie"))
        refresh_3 = login_cookies[settings.auth_cookie_name]["value"]
        csrf_3 = login_cookies[settings.auth_csrf_cookie_name]["value"]

        with app.state.session_factory() as db:
            session_row = db.execute(
                select(AuthSessionRecord).where(
                    AuthSessionRecord.token_hash == hash_token(refresh_3)
                )
            ).scalar_one()
            session_row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
            db.commit()

        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_3, path="/api/v1/auth")
        client.cookies.set(
            settings.auth_csrf_cookie_name, csrf_3, domain="aira.example", path="/"
        )
        exp_res = client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": "https://app.aira.example", "X-CSRF-Token": csrf_3},
        )
        assert exp_res.status_code == 401
        assert exp_res.json()["code"] == "session_expired"
        cleared_exp = _parse_cookies(exp_res.headers.get_list("set-cookie"))
        assert cleared_exp[settings.auth_cookie_name]["max_age"] == "0"
        assert cleared_exp[settings.auth_csrf_cookie_name]["max_age"] == "0"
        assert refresh_2 != refresh_3


def test_auth_service_atomicity_and_post_commit_email_dispatch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Multi-step auth writes roll back atomically, skip emails on commit error, and keep security commits."""
    from app.core.errors import AppError
    from app.repositories.auth import AuthRepository
    from app.services.auth import AuthService

    app, settings = _make_auth_app(tmp_path)
    with TestClient(app):
        session_factory = app.state.session_factory
        emailer = InMemoryEmailProvider()
        svc = AuthService()

        # 1. Registration failure mid-workflow rolls back user + token and sends zero emails
        orig_create_session = AuthRepository.create_session
        monkeypatch.setattr(
            AuthRepository,
            "create_session",
            lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("session failure")),
        )
        with session_factory() as db:
            with pytest.raises(RuntimeError, match="session failure"):
                svc.register(
                    db,
                    email="atomic-fail@example.com",
                    password="CorrectHorseBatteryStaple123!",
                    display_name="Fail User",
                    settings=settings,
                    jwt_secret=resolve_jwt_secret(settings),
                    email_provider=emailer,
                )
        monkeypatch.setattr(AuthRepository, "create_session", orig_create_session)
        assert emailer.outbox == []
        with session_factory() as db:
            assert db.execute(select(UserRecord)).scalars().all() == []
            assert db.execute(select(VerificationTokenRecord)).scalars().all() == []

        # 2. Commit failure on register prevents verification email dispatch
        orig_commit = AuthRepository.commit
        monkeypatch.setattr(
            AuthRepository,
            "commit",
            lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("commit failure")),
        )
        with session_factory() as db:
            with pytest.raises(RuntimeError, match="commit failure"):
                svc.register(
                    db,
                    email="commit-fail@example.com",
                    password="CorrectHorseBatteryStaple123!",
                    display_name="Commit Fail",
                    settings=settings,
                    jwt_secret=resolve_jwt_secret(settings),
                    email_provider=emailer,
                )
        monkeypatch.setattr(AuthRepository, "commit", orig_commit)
        assert emailer.outbox == []

        # 3. Valid registration succeeds cleanly and dispatches email post-commit
        with session_factory() as db:
            _sess, raw_refresh_1, _ = svc.register(
                db,
                email="atomic-ok@example.com",
                password="CorrectHorseBatteryStaple123!",
                display_name="Atomic OK",
                settings=settings,
                jwt_secret=resolve_jwt_secret(settings),
                email_provider=emailer,
            )
        assert len(emailer.outbox) == 1
        verify_token = emailer.outbox[-1].token

        # 4. verify_email rollback if token consumption fails after save_user(is_verified=True)
        orig_consume = AuthRepository.consume_verification_token
        monkeypatch.setattr(
            AuthRepository,
            "consume_verification_token",
            lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("consume boom")),
        )
        with session_factory() as db:
            with pytest.raises(RuntimeError, match="consume boom"):
                svc.verify_email(db, raw_token=verify_token)
        monkeypatch.setattr(AuthRepository, "consume_verification_token", orig_consume)
        with session_factory() as db:
            user = db.execute(select(UserRecord)).scalar_one()
            tok = db.execute(
                select(VerificationTokenRecord).where(
                    VerificationTokenRecord.token_hash == hash_token(verify_token)
                )
            ).scalar_one()
            assert user.is_verified is False
            assert tok.consumed_at is None

        # 5. Password reset rollback if revoke_all_user_sessions fails leaves old password + session intact
        with session_factory() as db:
            svc.request_password_reset(
                db,
                email="atomic-ok@example.com",
                settings=settings,
                email_provider=emailer,
            )
        reset_token = emailer.outbox[-1].token

        orig_revoke_all = AuthRepository.revoke_all_user_sessions
        monkeypatch.setattr(
            AuthRepository,
            "revoke_all_user_sessions",
            lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("revoke boom")),
        )
        with session_factory() as db:
            with pytest.raises(RuntimeError, match="revoke boom"):
                svc.confirm_password_reset(
                    db,
                    raw_token=reset_token,
                    new_password="BrandNewPasswordValue123!",
                )
        monkeypatch.setattr(AuthRepository, "revoke_all_user_sessions", orig_revoke_all)

        with session_factory() as db:
            # Original password still works and existing refresh token is still active
            _login_sess, raw_refresh_2, _ = svc.login(
                db,
                email="atomic-ok@example.com",
                password="CorrectHorseBatteryStaple123!",
                settings=settings,
                jwt_secret=resolve_jwt_secret(settings),
            )
            reset_tok = db.execute(
                select(VerificationTokenRecord).where(
                    VerificationTokenRecord.token_hash == hash_token(reset_token)
                )
            ).scalar_one()
            assert reset_tok.consumed_at is None

        # 6. Security event commits persist despite AppError 401/423 (wrong password + reuse revocation)
        with session_factory() as db:
            with pytest.raises(AppError) as exc_login:
                svc.login(
                    db,
                    email="atomic-ok@example.com",
                    password="WrongPassword123!",
                    settings=settings,
                    jwt_secret=resolve_jwt_secret(settings),
                )
            assert exc_login.value.status_code == 401
        with session_factory() as db:
            user = db.execute(select(UserRecord)).scalar_one()
            assert user.failed_login_attempts == 1

        # Rotate raw_refresh_1 -> replay raw_refresh_1 -> reuse family revocation commits despite 401
        with session_factory() as db:
            _rot, _raw_refresh_rot, _ = svc.refresh(
                db,
                raw_refresh_token=raw_refresh_1,
                settings=settings,
                jwt_secret=resolve_jwt_secret(settings),
            )
        with session_factory() as db:
            with pytest.raises(AppError) as exc_reuse:
                svc.refresh(
                    db,
                    raw_refresh_token=raw_refresh_1,
                    settings=settings,
                    jwt_secret=resolve_jwt_secret(settings),
                )
            assert exc_reuse.value.code == "session_revoked"
        with session_factory() as db:
            reused_sess = db.execute(
                select(AuthSessionRecord).where(
                    AuthSessionRecord.token_hash == hash_token(raw_refresh_2)
                )
            ).scalar_one()
            assert reused_sess.revoked_at is None  # raw_refresh_2 belonged to login family, not register family
            rot_row = db.execute(
                select(AuthSessionRecord).where(
                    AuthSessionRecord.token_hash == hash_token(raw_refresh_1)
                )
            ).scalar_one()
            family_rows = db.execute(
                select(AuthSessionRecord).where(AuthSessionRecord.family_id == rot_row.family_id)
            ).scalars().all()
            assert all(row.revoked_at is not None for row in family_rows)
