from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_health_endpoint(client: TestClient) -> None:
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "Aira Clean Air API"
    assert body["environment"] == "test"
    assert "timestamp" in body
    assert res.headers["X-Content-Type-Options"] == "nosniff"
    assert res.headers["X-Frame-Options"] == "DENY"
    assert len(res.headers["X-Request-ID"]) == 32


def test_request_id_echo_and_sanitization(client: TestClient) -> None:
    valid_res = client.get("/api/v1/health", headers={"X-Request-ID": "trace-abc_123"})
    assert valid_res.headers["X-Request-ID"] == "trace-abc_123"

    invalid_res = client.get("/api/v1/health", headers={"X-Request-ID": "bad\nheader value!"})
    assert invalid_res.headers["X-Request-ID"] != "bad\nheader value!"
    assert len(invalid_res.headers["X-Request-ID"]) == 32


def test_readiness_endpoint_ready(client: TestClient) -> None:
    res = client.get("/api/v1/ready")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ready"
    assert body["checks"] == {"database": "ok"}
    assert "timestamp" in body


def test_readiness_endpoint_degraded_when_db_unavailable(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setattr("app.api.v1.health.check_db_ready", lambda _engine: False)
    res = client.get("/api/v1/ready")
    assert res.status_code == 503
    body = res.json()
    assert body["status"] == "degraded"
    assert body["checks"] == {"database": "unavailable"}


def test_cors_allows_configured_origin_and_blocks_unknown(client: TestClient) -> None:
    for origin in ("http://localhost:3000", "http://localhost:5173"):
        allowed = client.options(
            "/api/v1/health",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
            },
        )
        assert allowed.status_code == 200
        assert allowed.headers.get("access-control-allow-origin") == origin

    blocked = client.options(
        "/api/v1/health",
        headers={
            "Origin": "https://untrusted.example.com",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert "access-control-allow-origin" not in blocked.headers


def test_production_hides_openapi_docs() -> None:
    prod_settings = Settings(
        env="production",
        database_url="postgresql+psycopg://aira:aira@localhost:5432/aira",
        cors_origins=["https://app.aira.example"],
        _env_file=None,
    )
    with TestClient(create_app(settings=prod_settings)) as prod_client:
        assert prod_client.get("/api/v1/health").status_code == 200
        assert prod_client.get("/docs").status_code == 404
        assert prod_client.get("/openapi.json").status_code == 404
