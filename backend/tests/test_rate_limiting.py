"""Comprehensive tests for layered Render-safe rate limiting and proxy trust boundaries."""

import asyncio
import json
import os
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import pytest
from redis import Redis
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.core.config import Settings
from app.core.rate_limit import (
    InMemoryRateLimiter,
    RateLimitBackend,
    RateLimitDecision,
    RedisRateLimiter,
    build_rate_limiter,
)
from app.core.security import hash_token
from app.main import create_app


class _RecordingRateLimiter:
    """Wrapper around any RateLimitBackend recording all keys inspected during requests."""

    def __init__(self, inner: RateLimitBackend) -> None:
        self._inner = inner
        self.keys_seen: list[str] = []

    @property
    def is_distributed(self) -> bool:
        return self._inner.is_distributed

    def check_and_increment(
        self, *, key: str, limit: int, window_seconds: int
    ) -> RateLimitDecision:
        self.keys_seen.append(key)
        return self._inner.check_and_increment(
            key=key, limit=limit, window_seconds=window_seconds
        )


def _make_settings(tmp_path: Path, name: str = "rl.db", **overrides: Any) -> Settings:
    overrides.setdefault("jwt_secret", "shared-worker-rate-limit-secret-key-32-chars")
    return Settings(
        env="test",
        log_level="DEBUG",
        database_url=f"sqlite:///{tmp_path / name}",
        cors_origins=["http://localhost:5173"],
        _env_file=None,
        **overrides,
    )


async def _asgi_request(
    asgi_app: Any,
    *,
    method: str,
    path: str,
    peer_ip: str = "10.20.30.50",
    headers: dict[str, str] | None = None,
    payload: dict[str, object] | None = None,
    cookies: dict[str, str] | None = None,
) -> tuple[int, dict[str, Any]]:
    body_bytes = json.dumps(payload).encode("utf-8") if payload is not None else b""
    raw_headers: list[tuple[bytes, bytes]] = [
        (k.lower().encode("latin1"), v.encode("latin1")) for k, v in (headers or {}).items()
    ]
    if cookies:
        cookie_str = "; ".join(f"{k}={v}" for k, v in cookies.items())
        raw_headers.append((b"cookie", cookie_str.encode("latin1")))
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
        "method": method,
        "scheme": "https",
        "path": path,
        "raw_path": path.encode("latin1"),
        "query_string": b"",
        "headers": raw_headers,
        "client": (peer_ip, 45123),
        "server": ("api.aira.example", 443),
    }
    sent = False

    async def _receive() -> dict[str, Any]:
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    status_code = 500
    chunks: list[bytes] = []

    async def _send(msg: dict[str, Any]) -> None:
        nonlocal status_code
        if msg["type"] == "http.response.start":
            status_code = int(msg["status"])
        elif msg["type"] == "http.response.body":
            chunks.append(msg.get("body", b""))

    await asgi_app(scope, _receive, _send)
    raw_body = b"".join(chunks).decode("utf-8")
    parsed_body = json.loads(raw_body) if raw_body else {}
    return status_code, parsed_body


def test_two_users_behind_same_render_proxy_have_independent_quotas(tmp_path: Path) -> None:
    """1. Legitimate users sharing Render's proxy peer IP must NOT exhaust each other's quotas."""
    settings = _make_settings(
        tmp_path,
        trusted_proxy_cidrs=[],
        auth_account_rate_limit_per_minute=2,
        route_global_login_per_minute=50,
        login_max_failed_attempts=10,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        for email in ("alice@example.com", "bob@example.com"):
            r = client.post(
                "/api/v1/auth/register",
                json={
                    "email": email,
                    "password": "CorrectHorseBatteryStaple123!",
                    "display_name": "User",
                },
            )
            assert r.status_code == 201

        wrapped = ProxyHeadersMiddleware(app, trusted_hosts="127.0.0.1")
        # Alice exhausts her 2-request login quota via simulated shared Render peer 10.20.30.50
        for _ in range(2):
            sc, _ = asyncio.run(
                _asgi_request(
                    wrapped,
                    method="POST",
                    path="/api/v1/auth/login",
                    peer_ip="10.20.30.50",
                    payload={"email": "alice@example.com", "password": "wrong-password-123"},
                )
            )
            assert sc == 401
        sc_alice_blocked, body_alice_blocked = asyncio.run(
            _asgi_request(
                wrapped,
                method="POST",
                path="/api/v1/auth/login",
                peer_ip="10.20.30.50",
                payload={"email": "alice@example.com", "password": "CorrectHorseBatteryStaple123!"},
            )
        )
        assert sc_alice_blocked == 429
        assert body_alice_blocked["code"] == "rate_limit_exceeded"

        # Bob, arriving from the EXACT SAME shared proxy peer 10.20.30.50, still logs in cleanly!
        sc_bob_ok, body_bob = asyncio.run(
            _asgi_request(
                wrapped,
                method="POST",
                path="/api/v1/auth/login",
                peer_ip="10.20.30.50",
                payload={"email": "bob@example.com", "password": "CorrectHorseBatteryStaple123!"},
            )
        )
        assert sc_bob_ok == 200
        assert body_bob["user"]["email"] == "bob@example.com"


def test_casing_whitespace_and_header_spoofing_cannot_bypass_limits(tmp_path: Path) -> None:
    """2, 3, 4. Email normalization and rejection of XFF, CF-Connecting-IP, True-Client-IP, CF-Ray."""
    settings = _make_settings(
        tmp_path,
        trusted_proxy_cidrs=[],
        auth_account_rate_limit_per_minute=3,
        route_global_password_reset_request_per_hour=100,
    )
    app = create_app(settings=settings)
    with TestClient(app):
        wrapped = ProxyHeadersMiddleware(app, trusted_hosts="127.0.0.1")
        variants = [
            "Victim@Example.COM",
            "  victim@example.com ",
            "\tVICTIM@example.COM\n",
        ]
        for idx, email_variant in enumerate(variants):
            sc, _ = asyncio.run(
                _asgi_request(
                    wrapped,
                    method="POST",
                    path="/api/v1/auth/password-reset/request",
                    peer_ip=f"10.20.30.{10 + idx}",
                    headers={
                        "X-Forwarded-For": f"198.51.100.{idx + 1}",
                        "CF-Connecting-IP": f"203.0.113.{idx + 1}",
                        "True-Client-IP": f"192.0.2.{idx + 1}",
                        "CF-Ray": f"ray-{idx}-SJC",
                    },
                    payload={"email": email_variant},
                )
            )
            assert sc == 202

        # 4th attempt (even for non-existent or mixed-case account) is blocked identically (no enumeration)
        sc_blocked, body_blocked = asyncio.run(
            _asgi_request(
                wrapped,
                method="POST",
                path="/api/v1/auth/password-reset/request",
                peer_ip="10.20.30.99",
                headers={
                    "X-Forwarded-For": "198.51.100.250",
                    "CF-Connecting-IP": "203.0.113.250",
                    "True-Client-IP": "192.0.2.250",
                    "CF-Ray": "ray-99-LAX",
                },
                payload={"email": "  vIcTiM@eXaMpLe.CoM  "},
            )
        )
        assert sc_blocked == 429
        assert body_blocked["code"] == "rate_limit_exceeded"


def test_token_based_and_user_id_operations_hash_identifiers_and_throttle(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """5 & 12. Verify-email, reset-confirm, refresh, logout use digests; /me and /logout-all use uid; zero leaks."""
    secret = "super-secret-jwt-key-minimum-32-characters!!"
    settings = _make_settings(
        tmp_path,
        jwt_secret=secret,
        auth_account_rate_limit_per_minute=2,
        auth_me_rate_limit_per_minute=2,
        route_global_verify_email_per_hour=50,
        route_global_password_reset_confirm_per_hour=50,
        route_global_refresh_per_minute=50,
        route_global_logout_per_minute=50,
        route_global_logout_all_per_minute=50,
        route_global_me_per_minute=50,
    )
    app = create_app(settings=settings)
    recorder = _RecordingRateLimiter(InMemoryRateLimiter())

    with caplog.at_level("DEBUG"), TestClient(app) as client:
        app.state.rate_limiter = recorder
        target_email = "token-hygiene@example.com"
        raw_pw = "CorrectHorseBatteryStaple123!"
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": target_email, "password": raw_pw, "display_name": "TokenTester"},
        )
        assert reg.status_code == 201
        access_token = reg.json()["access_token"]
        user_id = reg.json()["user"]["id"]
        csrf_cookie = client.cookies.get(settings.auth_csrf_cookie_name)
        refresh_cookie = client.cookies.get(settings.auth_cookie_name)
        assert csrf_cookie and refresh_cookie

        # A. Opaque verify-email token throttling (uses digest, not raw token)
        bogus_verify_tok = "opaque-verify-token-secret-1234567890"
        for _ in range(2):
            r = client.post("/api/v1/auth/verify-email", json={"token": bogus_verify_tok})
            assert r.status_code == 400
        blocked_v = client.post("/api/v1/auth/verify-email", json={"token": bogus_verify_tok})
        assert blocked_v.status_code == 429
        assert blocked_v.json()["code"] == "rate_limit_exceeded"

        # B. Opaque password-reset/confirm token throttling
        bogus_reset_tok = "opaque-reset-token-secret-1234567890"
        for _ in range(2):
            r = client.post(
                "/api/v1/auth/password-reset/confirm",
                json={"token": bogus_reset_tok, "new_password": "AnotherStrongPassword123!"},
            )
            assert r.status_code == 400
        blocked_pr = client.post(
            "/api/v1/auth/password-reset/confirm",
            json={"token": bogus_reset_tok, "new_password": "AnotherStrongPassword123!"},
        )
        assert blocked_pr.status_code == 429
        assert blocked_pr.json()["code"] == "rate_limit_exceeded"

        # C. Authenticated /me uses user-ID bucket (2 allowed -> 3rd blocked), distinct from /logout-all
        for _ in range(2):
            me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_token}"})
            assert me.status_code == 200
        me_blocked = client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {access_token}"}
        )
        assert me_blocked.status_code == 429
        assert me_blocked.json()["code"] == "rate_limit_exceeded"

        # D. Exhausting logout-all bucket per user ID still preserves independent action namespace
        la_res = client.post(
            "/api/v1/auth/logout-all", headers={"Authorization": f"Bearer {access_token}"}
        )
        assert la_res.status_code == 204

        # E. Verify raw refresh token bucket throttling (invalid/stale token)
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, "stale-refresh-secret-token-xyz", path="/api/v1/auth")
        client.cookies.set(settings.auth_csrf_cookie_name, "csrf-val-abc", path="/")
        for _ in range(2):
            ref = client.post("/api/v1/auth/refresh", headers={"X-CSRF-Token": "csrf-val-abc"})
            assert ref.status_code == 401
        ref_blocked = client.post("/api/v1/auth/refresh", headers={"X-CSRF-Token": "csrf-val-abc"})
        assert ref_blocked.status_code == 429
        assert ref_blocked.json()["code"] == "rate_limit_exceeded"

        # F. Verify /logout token digest bucket throttling
        for _ in range(2):
            lo = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": "csrf-val-abc"})
            assert lo.status_code == 204
        lo_blocked = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": "csrf-val-abc"})
        assert lo_blocked.status_code == 429
        assert lo_blocked.json()["code"] == "rate_limit_exceeded"

    # Secret & PII hygiene audit across ALL limiter keys and ALL captured application logs
    all_keys = "\n".join(recorder.keys_seen)
    sensitive_values = [
        target_email,
        "token-hygiene",
        raw_pw,
        secret,
        bogus_verify_tok,
        hash_token(bogus_verify_tok),
        bogus_reset_tok,
        hash_token(bogus_reset_tok),
        "stale-refresh-secret-token-xyz",
        hash_token("stale-refresh-secret-token-xyz"),
        refresh_cookie,
        hash_token(refresh_cookie),
        access_token,
        user_id,
    ]
    for secret_val in sensitive_values:
        assert secret_val not in all_keys, f"Sensitive value leaked into limiter keys: {secret_val[:12]}"

    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    for secret_val in [
        target_email,
        raw_pw,
        secret,
        bogus_verify_tok,
        bogus_reset_tok,
        refresh_cookie,
        access_token,
    ]:
        assert secret_val not in log_blob, f"Sensitive value leaked into logs: {secret_val[:12]}"


def test_route_global_limits_stop_rotating_accounts_with_independent_budgets(tmp_path: Path) -> None:
    """6 & 7. Distinct route-global limits catch account rotation and never exhaust sibling routes."""
    settings = _make_settings(
        tmp_path,
        trusted_proxy_cidrs=[],
        auth_account_rate_limit_per_minute=5,
        route_global_register_per_hour=2,
        route_global_login_per_minute=2,
        route_global_resend_verification_per_hour=2,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        # Exhaust register global limit using rotating fresh emails
        for i in range(2):
            r = client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"rot-reg-{i}@example.com",
                    "password": "CorrectHorseBatteryStaple123!",
                    "display_name": "Rot",
                },
            )
            assert r.status_code == 201
        reg_global_blocked = client.post(
            "/api/v1/auth/register",
            json={
                "email": "rot-reg-overflow@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "Rot",
            },
        )
        assert reg_global_blocked.status_code == 429
        assert reg_global_blocked.json()["code"] == "service_rate_limit_exceeded"

        # Sibling routes (/login and /resend-verification) retain full independent global budgets!
        login_ok = client.post(
            "/api/v1/auth/login",
            json={"email": "rot-reg-0@example.com", "password": "CorrectHorseBatteryStaple123!"},
        )
        assert login_ok.status_code == 200

        resend_ok = client.post(
            "/api/v1/auth/resend-verification",
            json={"email": "rot-reg-0@example.com"},
        )
        assert resend_ok.status_code == 202


def test_trusted_proxy_ip_limiting_and_lockout_replay_coexistence(tmp_path: Path) -> None:
    """10 & 11. Explicit trusted proxies use verified XFF; lockouts and refresh replay remain intact."""
    settings = _make_settings(
        tmp_path,
        trusted_proxy_cidrs=["10.0.0.0/8"],
        auth_rate_limit_per_minute=5,
        auth_account_rate_limit_per_minute=10,
        login_max_failed_attempts=3,
        login_lockout_minutes=15,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={
                "email": "lockreplay@example.com",
                "password": "CorrectHorseBatteryStaple123!",
                "display_name": "Tester",
            },
        )
        assert reg.status_code == 201
        refresh_1 = client.cookies.get(settings.auth_cookie_name)
        csrf_1 = client.cookies.get(settings.auth_csrf_cookie_name)
        assert refresh_1 and csrf_1

        # Refresh once -> rotate token
        ref_ok = client.post("/api/v1/auth/refresh", headers={"X-CSRF-Token": csrf_1})
        assert ref_ok.status_code == 200
        csrf_2 = client.cookies.get(settings.auth_csrf_cookie_name)
        assert csrf_2 and csrf_2 != csrf_1

        # Replaying old refresh token triggers session_revoked family revocation
        client.cookies.clear()
        client.cookies.set(settings.auth_cookie_name, refresh_1, path="/api/v1/auth")
        client.cookies.set(settings.auth_csrf_cookie_name, csrf_2, path="/")
        replay_res = client.post("/api/v1/auth/refresh", headers={"X-CSRF-Token": csrf_2})
        assert replay_res.status_code == 401
        assert replay_res.json()["code"] == "session_revoked"

        # Failed logins lock account cleanly (even across email casing)
        for bad_email in ("lockreplay@example.com", "LOCKREPLAY@example.com", " lockreplay@example.com "):
            bad = client.post(
                "/api/v1/auth/login",
                json={"email": bad_email, "password": "WrongPassword123!"},
            )
            assert bad.status_code == 401
        locked = client.post(
            "/api/v1/auth/login",
            json={"email": "LockReplay@Example.com", "password": "CorrectHorseBatteryStaple123!"},
        )
        assert locked.status_code == 429
        assert locked.json()["code"] == "account_locked"

        # Trusted-proxy XFF enforcement ignores CF-Connecting-IP/True-Client-IP
        wrapped = ProxyHeadersMiddleware(app, trusted_hosts="10.0.0.0/8")
        # Reset limiter so earlier TestClient calls don't occupy IP bucket
        app.state.rate_limiter = InMemoryRateLimiter()
        for i in range(5):
            sc, _ = asyncio.run(
                _asgi_request(
                    wrapped,
                    method="POST",
                    path="/api/v1/auth/resend-verification",
                    peer_ip="10.1.2.3",
                    headers={
                        "X-Forwarded-For": "198.51.100.42",
                        "CF-Connecting-IP": f"203.0.113.{i}",
                        "True-Client-IP": f"192.0.2.{i}",
                    },
                    payload={"email": f"xffuser{i}@example.com"},
                )
            )
            assert sc == 202
        sc_ip_blocked, body_ip_blocked = asyncio.run(
            _asgi_request(
                wrapped,
                method="POST",
                path="/api/v1/auth/resend-verification",
                peer_ip="10.1.2.4",
                headers={
                    "X-Forwarded-For": "198.51.100.42",
                    "CF-Connecting-IP": "203.0.113.200",
                    "True-Client-IP": "192.0.2.200",
                },
                payload={"email": "xffuser99@example.com"},
            )
        )
        assert sc_ip_blocked == 429
        assert body_ip_blocked["code"] == "rate_limit_exceeded"


def test_production_redis_failure_fails_closed(tmp_path: Path) -> None:
    """9. Production rate limiter rejects unreachable Redis with 503 rather than falling back to memory."""
    pg_url = "postgresql+psycopg://aira:aira@localhost:5432/aira"
    prod_settings = Settings(
        env="production",
        database_url=pg_url,
        cors_origins=["https://app.aira.example"],
        jwt_secret="prod-jwt-secret-key-at-least-32-chars!!",
        redis_url="redis://127.0.0.1:6399/0",
        distributed_rate_limit_enabled=True,
        trusted_proxy_cidrs=[],
        _env_file=None,
    )
    limiter = build_rate_limiter(prod_settings)
    assert isinstance(limiter, RedisRateLimiter)

    # Wire a test app using production fail-closed limiter directly on auth route
    test_settings = _make_settings(tmp_path, name="failclosed.db")
    app = create_app(settings=test_settings)
    with TestClient(app) as client:
        app.state.rate_limiter = limiter
        resp = client.post(
            "/api/v1/auth/login",
            json={"email": "anyone@example.com", "password": "SomePassword123!"},
        )
        assert resp.status_code == 503
        assert resp.json()["code"] == "rate_limiter_unavailable"


def test_multi_worker_shared_rate_limiting_and_redis_ci(tmp_path: Path) -> None:
    """8. Multi-worker instances share counters cleanly; executed against real Redis in CI."""
    shared_secret = "multi-worker-hmac-secret-at-least-32-chars"
    # A. Local multi-worker consistency check across two independent create_app instances
    w1_settings = _make_settings(
        tmp_path,
        name="mw1.db",
        jwt_secret=shared_secret,
        auth_account_rate_limit_per_minute=2,
        route_global_login_per_minute=3,
    )
    w2_settings = _make_settings(
        tmp_path,
        name="mw1.db",
        jwt_secret=shared_secret,
        auth_account_rate_limit_per_minute=2,
        route_global_login_per_minute=3,
    )
    shared_backend = InMemoryRateLimiter()
    app1 = create_app(settings=w1_settings)
    app2 = create_app(settings=w2_settings)
    with TestClient(app1) as c1, TestClient(app2) as c2:
        app1.state.rate_limiter = shared_backend
        app2.state.rate_limiter = shared_backend
        assert (
            c1.post(
                "/api/v1/auth/login",
                json={"email": "mw@example.com", "password": "wrong-password-123"},
            ).status_code
            == 401
        )
        assert (
            c2.post(
                "/api/v1/auth/login",
                json={"email": "  MW@Example.com ", "password": "wrong-password-123"},
            ).status_code
            == 401
        )
        blocked = c1.post(
            "/api/v1/auth/login",
            json={"email": "mw@example.com", "password": "wrong-password-123"},
        )
        assert blocked.status_code == 429
        assert blocked.json()["code"] == "rate_limit_exceeded"

    # B. Live Redis multi-worker test in CI when AIRA_TEST_REDIS_URL is present
    redis_url = os.environ.get("AIRA_TEST_REDIS_URL", "").strip()
    if os.environ.get("AIRA_REQUIRE_REDIS_TESTS") == "1" and not redis_url:
        pytest.fail("AIRA_REQUIRE_REDIS_TESTS=1 but AIRA_TEST_REDIS_URL is not set.")
    if not redis_url:
        return

    pg_url = os.environ.get("AIRA_TEST_POSTGRES_URL") or f"sqlite:///{tmp_path / 'redis_mw.db'}"
    env_mode = "production" if pg_url.startswith("postgresql") else "test"
    redis_client = Redis.from_url(redis_url, decode_responses=True)
    # Clean any existing test keys before assertion
    for old_key in redis_client.keys("aira:rl:*"):
        redis_client.delete(old_key)

    settings_w1 = Settings(
        env=env_mode,
        database_url=pg_url,
        cors_origins=["https://app.aira.example"],
        jwt_secret=shared_secret,
        redis_url=redis_url,
        distributed_rate_limit_enabled=True,
        trusted_proxy_cidrs=[],
        auth_account_rate_limit_per_minute=2,
        route_global_login_per_minute=5,
        _env_file=None,
    )
    settings_w2 = Settings(
        env=env_mode,
        database_url=pg_url,
        cors_origins=["https://app.aira.example"],
        jwt_secret=shared_secret,
        redis_url=redis_url,
        distributed_rate_limit_enabled=True,
        trusted_proxy_cidrs=[],
        auth_account_rate_limit_per_minute=2,
        route_global_login_per_minute=5,
        _env_file=None,
    )
    r_app1 = create_app(settings=settings_w1)
    r_app2 = create_app(settings=settings_w2)
    with TestClient(r_app1) as rc1, TestClient(r_app2) as rc2:
        r1 = rc1.post(
            "/api/v1/auth/login",
            json={"email": "redis-secret-user@example.com", "password": "wrong-password-123"},
        )
        r2 = rc2.post(
            "/api/v1/auth/login",
            json={"email": "  REDIS-SECRET-USER@example.com ", "password": "wrong-password-123"},
        )
        assert r1.status_code == 401
        assert r2.status_code == 401
        r3 = rc1.post(
            "/api/v1/auth/login",
            json={"email": "redis-secret-user@example.com", "password": "wrong-password-123"},
        )
        assert r3.status_code == 429
        assert r3.json()["code"] == "rate_limit_exceeded"

    # Verify Redis keys have positive TTLs and NEVER contain plaintext email or raw secret
    created_keys = redis_client.keys("aira:rl:*")
    assert len(created_keys) >= 2
    for key in created_keys:
        assert "redis-secret-user" not in key
        assert shared_secret not in key
        ttl = redis_client.ttl(key)
        assert 1 <= ttl <= 3600
        redis_client.delete(key)
