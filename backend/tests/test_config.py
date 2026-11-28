from pydantic import ValidationError
import pytest

from app.core.config import Settings


def test_settings_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AIRA_ENV", raising=False)
    monkeypatch.delenv("AIRA_LOG_LEVEL", raising=False)
    monkeypatch.delenv("AIRA_CORS_ORIGINS", raising=False)
    monkeypatch.delenv("AIRA_DATABASE_URL", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    settings = Settings(_env_file=None)
    assert settings.env == "development"
    assert settings.log_level == "INFO"
    assert settings.cors_origins == [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
    assert settings.database_url == "sqlite:///./data/aira.db"
    assert settings.gemini_api_key is None


def test_settings_env_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AIRA_ENV", "production")
    monkeypatch.setenv("AIRA_LOG_LEVEL", "debug")
    monkeypatch.setenv("AIRA_CORS_ORIGINS", "https://aira.example.com, https://app.aira.example.com")
    monkeypatch.setenv("AIRA_DATABASE_URL", "postgres://aira_user:secret@db.internal:5432/aira")
    monkeypatch.setenv("GEMINI_API_KEY", "test-secret-value")

    settings = Settings(_env_file=None)
    assert settings.env == "production"
    assert settings.log_level == "DEBUG"
    assert settings.cors_origins == ["https://aira.example.com", "https://app.aira.example.com"]
    assert settings.database_url == "postgresql+psycopg://aira_user:secret@db.internal:5432/aira"
    assert settings.is_postgresql is True
    assert settings.gemini_api_key is not None
    assert "test-secret-value" not in repr(settings)


def test_settings_json_cors_list(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AIRA_CORS_ORIGINS", '["http://localhost:3000", "http://localhost:5173"]')
    settings = Settings(_env_file=None)
    assert settings.cors_origins == ["http://localhost:3000", "http://localhost:5173"]


def test_settings_rejects_wildcard_cors() -> None:
    with pytest.raises(ValidationError):
        Settings(cors_origins=["*"], _env_file=None)


def test_settings_rejects_empty_database_url() -> None:
    with pytest.raises(ValidationError):
        Settings(database_url="   ", _env_file=None)
