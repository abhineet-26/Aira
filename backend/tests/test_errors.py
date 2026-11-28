from pathlib import Path

from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.core.config import Settings
from app.core.errors import AppError
from app.main import create_app


class _SamplePayload(BaseModel):
    count: int


def test_not_found_returns_standard_error_envelope(client: TestClient) -> None:
    res = client.get("/api/v1/does-not-exist", headers={"X-Request-ID": "req-404"})
    assert res.status_code == 404
    assert res.headers["X-Request-ID"] == "req-404"
    assert res.json() == {
        "code": "http_404",
        "message": "Not Found",
        "details": None,
        "request_id": "req-404",
    }


def test_app_error_validation_and_unhandled_exceptions(tmp_path: Path) -> None:
    settings = Settings(
        env="test",
        database_url=f"sqlite:///{tmp_path / 'err.db'}",
        _env_file=None,
    )
    app = create_app(settings=settings)

    @app.get("/_test/app-error")
    def trigger_app_error() -> None:
        raise AppError(
            code="provider_unavailable",
            message="Upstream station feed unavailable.",
            status_code=503,
            details={"source": "cpcb"},
        )

    @app.post("/_test/validate")
    def trigger_validation(payload: _SamplePayload) -> dict[str, int]:
        return {"count": payload.count}

    @app.get("/_test/crash")
    def trigger_crash() -> None:
        raise RuntimeError("sensitive internal connection string")

    with TestClient(app, raise_server_exceptions=False) as client:
        app_res = client.get("/_test/app-error", headers={"X-Request-ID": "req-app"})
        assert app_res.status_code == 503
        assert app_res.json() == {
            "code": "provider_unavailable",
            "message": "Upstream station feed unavailable.",
            "details": {"source": "cpcb"},
            "request_id": "req-app",
        }

        val_res = client.post("/_test/validate", json={"count": "not-an-int"})
        assert val_res.status_code == 422
        val_body = val_res.json()
        assert val_body["code"] == "validation_error"
        assert isinstance(val_body["details"], list)
        assert val_body["request_id"] == val_res.headers["X-Request-ID"]

        crash_res = client.get("/_test/crash", headers={"X-Request-ID": "req-500"})
        assert crash_res.status_code == 500
        crash_body = crash_res.json()
        assert crash_body == {
            "code": "internal_server_error",
            "message": "An unexpected internal error occurred.",
            "details": None,
            "request_id": "req-500",
        }
        assert "sensitive internal connection string" not in crash_res.text
