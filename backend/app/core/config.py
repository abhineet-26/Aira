from functools import lru_cache
import json
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Centralized, validated application configuration loaded from environment."""

    model_config = SettingsConfigDict(
        env_prefix="AIRA_",
        env_file=("../.env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "Aira Clean Air API"
    app_version: str = "0.1.0"
    env: Literal["development", "test", "production"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"

    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
    )
    cors_allow_credentials: bool = True

    database_url: str = "sqlite:///./data/aira.db"
    redis_url: str | None = None
    distributed_rate_limit_enabled: bool = False
    rate_limit_backend: Literal["auto", "memory", "redis"] = "auto"

    # Environmental data provider settings
    provider_timeout_seconds: float = Field(default=8.0, gt=0.0, le=60.0)
    geocode_cache_ttl_seconds: int = Field(default=86400, ge=0)
    observation_cache_ttl_seconds: int = Field(default=300, ge=0)
    forecast_cache_ttl_seconds: int = Field(default=900, ge=0)
    observation_stale_minutes: int = Field(default=120, ge=1)
    forecast_stale_minutes: int = Field(default=180, ge=1)
    # Conservative indoor sensor window: household indoor spikes change sub-hourly
    indoor_observation_stale_minutes: int = Field(default=60, ge=1, le=1440)
    indoor_future_clock_skew_minutes: int = Field(default=5, ge=0, le=60)
    # Must remain False in production until real user authentication & ownership ACLs exist
    enable_unauthenticated_household_api: bool = False
    enable_unauthenticated_impact_api: bool = False

    # Server-only secrets (never serialized in responses or logs)
    data_gov_in_api_key: SecretStr | None = Field(
        default=None, validation_alias="DATA_GOV_IN_API_KEY"
    )
    openaq_api_key: SecretStr | None = Field(default=None, validation_alias="OPENAQ_API_KEY")
    gemini_api_key: SecretStr | None = Field(default=None, validation_alias="GEMINI_API_KEY")
    gemini_model: str = Field(default="gemini-4-hydrogen", min_length=1, max_length=80)
    gemini_timeout_seconds: float = Field(default=12.0, gt=0.0, le=60.0)
    gemini_max_output_tokens: int = Field(default=512, ge=64, le=4096)
    gemini_public_access_mode: Literal["disabled", "upstream_gateway_enforced"] = "disabled"
    assistant_gateway_token: SecretStr | None = None

    @field_validator("log_level", mode="before")
    @classmethod
    def normalize_log_level(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: object) -> list[str]:
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            if raw.startswith("["):
                parsed = json.loads(raw)
                if not isinstance(parsed, list):
                    raise ValueError("AIRA_CORS_ORIGINS JSON must be a list of origins")
                return [str(item).strip() for item in parsed if str(item).strip()]
            return [item.strip() for item in raw.split(",") if item.strip()]
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        raise ValueError("AIRA_CORS_ORIGINS must be a comma-separated string or list")

    @field_validator("cors_origins")
    @classmethod
    def validate_cors_origins(cls, origins: list[str]) -> list[str]:
        if "*" in origins:
            raise ValueError("Wildcard '*' CORS origin is disallowed; specify explicit origins.")
        return origins

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("AIRA_DATABASE_URL cannot be empty")
        return cleaned

    @model_validator(mode="after")
    def validate_production_safety(self) -> "Settings":
        if self.env == "production" and self.enable_unauthenticated_household_api:
            raise ValueError(
                "Unauthenticated household persistence API cannot be enabled in production; "
                "implement authenticated ownership enforcement first."
            )
        if self.env == "production" and self.enable_unauthenticated_impact_api:
            raise ValueError(
                "Unauthenticated impact tracking API cannot be enabled in production; "
                "implement authenticated ownership enforcement first."
            )
        if (
            self.env == "production"
            and self.gemini_public_access_mode == "upstream_gateway_enforced"
        ):
            token = (
                self.assistant_gateway_token.get_secret_value().strip()
                if self.assistant_gateway_token is not None
                else ""
            )
            if len(token) < 16:
                raise ValueError(
                    "AIRA_ASSISTANT_GATEWAY_TOKEN (>=16 chars) is required in production when "
                    "AIRA_GEMINI_PUBLIC_ACCESS_MODE='upstream_gateway_enforced'."
                )
        if self.env == "production":
            if self.rate_limit_backend == "memory":
                raise ValueError(
                    "Per-process memory rate limiting cannot be configured in production; "
                    "configure AIRA_REDIS_URL with Redis rate limiting."
                )
            has_redis = bool(self.redis_url and self.redis_url.strip())
            if self.distributed_rate_limit_enabled and not has_redis:
                raise ValueError(
                    "AIRA_REDIS_URL is required in production when "
                    "AIRA_DISTRIBUTED_RATE_LIMIT_ENABLED=true; refusing per-process memory fallback."
                )
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
