from functools import lru_cache
import ipaddress
import json
import re
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from app.db.session import is_postgresql_database_url, normalize_database_url

_PUBLIC_SUFFIX_COOKIE_DOMAINS = frozenset(
    {
        "onrender.com",
        "herokuapp.com",
        "vercel.app",
        "netlify.app",
        "pages.dev",
        "fly.dev",
        "github.io",
    }
)
_COOKIE_DOMAIN_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$")


def _parse_string_list(value: object, *, field_name: str) -> list[str]:
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return []
        if raw.startswith("["):
            parsed = json.loads(raw)
            if not isinstance(parsed, list):
                raise ValueError(f"{field_name} JSON must be a list")
            return [str(item).strip() for item in parsed if str(item).strip()]
        return [item.strip() for item in raw.split(",") if item.strip()]
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    raise ValueError(f"{field_name} must be a comma-separated string or list")


def _validate_production_https_origin(origin: str, *, field_name: str) -> tuple[str, str]:
    """Validate that a production origin is explicit HTTPS non-localhost without path/query."""
    cleaned = origin.strip().rstrip("/")
    parsed = urlsplit(cleaned)
    host = (parsed.hostname or "").lower()
    if (
        parsed.scheme != "https"
        or not parsed.netloc
        or not host
        or parsed.path not in ("", "/")
        or parsed.query
        or parsed.fragment
        or host in ("localhost", "127.0.0.1", "::1", "0.0.0.0")
        or host.endswith(".local")
        or host.endswith(".localhost")
    ):
        raise ValueError(
            f"Production {field_name} entry '{origin}' must be an explicit HTTPS "
            "non-localhost origin without path or query."
        )
    return cleaned, host


def _validate_cookie_domain(value: str | None, *, field_name: str) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lower().lstrip(".")
    if not cleaned:
        return None
    if cleaned in _PUBLIC_SUFFIX_COOKIE_DOMAINS or any(
        cleaned.endswith(f".{suffix}") and cleaned == suffix
        for suffix in _PUBLIC_SUFFIX_COOKIE_DOMAINS
    ):
        raise ValueError(
            f"{field_name} cannot target public suffix '{cleaned}'; use custom subdomains "
            "or a same-origin API proxy."
        )
    if not _COOKIE_DOMAIN_RE.fullmatch(cleaned):
        raise ValueError(
            f"{field_name} must be a valid multi-label domain (no scheme, port, or path)."
        )
    return cleaned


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
    render_external_url: str | None = Field(
        default=None, validation_alias="RENDER_EXTERNAL_URL"
    )
    frontend_dist_dir: str | None = None

    database_url: str = "sqlite:///./data/aira.db"
    redis_url: str | None = None
    distributed_rate_limit_enabled: bool = False
    rate_limit_backend: Literal["auto", "memory", "redis"] = "auto"

    # Authentication & session settings (Stage 1B)
    jwt_secret: SecretStr | None = None
    jwt_algorithm: Literal["HS256"] = "HS256"
    access_token_ttl_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_ttl_days: int = Field(default=14, ge=1, le=90)
    auth_cookie_name: str = "aira_refresh_token"
    auth_csrf_cookie_name: str = "aira_csrf_token"
    auth_cookie_secure: bool | None = None
    auth_cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    auth_cookie_domain: str | None = None
    auth_csrf_cookie_domain: str | None = None
    trusted_proxy_cidrs: Annotated[list[str], NoDecode] = Field(default_factory=list)
    require_verified_email_for_writes: bool = False
    email_verification_ttl_hours: int = Field(default=24, ge=1, le=168)
    password_reset_ttl_minutes: int = Field(default=30, ge=5, le=120)
    login_max_failed_attempts: int = Field(default=5, ge=3, le=20)
    login_lockout_minutes: int = Field(default=15, ge=1, le=120)
    auth_rate_limit_per_minute: int = Field(default=20, ge=1, le=200)
    # Per-account limits for identity-keyed operations (hashed identifier, per action)
    auth_account_rate_limit_per_minute: int = Field(default=10, ge=1, le=100)
    # Service-wide route-level global budgets (protect infrastructure regardless of account count)
    # Defaults chosen for expected single-tenant Render capacity; operator can raise for scale.
    route_global_register_per_hour: int = Field(default=200, ge=1, le=10000)
    route_global_login_per_minute: int = Field(default=60, ge=1, le=1000)
    route_global_refresh_per_minute: int = Field(default=120, ge=1, le=2000)
    route_global_verify_email_per_hour: int = Field(default=300, ge=1, le=10000)
    route_global_resend_verification_per_hour: int = Field(default=100, ge=1, le=5000)
    route_global_password_reset_request_per_hour: int = Field(default=100, ge=1, le=5000)
    route_global_password_reset_confirm_per_hour: int = Field(default=200, ge=1, le=10000)
    route_global_logout_per_minute: int = Field(default=60, ge=1, le=1000)
    route_global_logout_all_per_minute: int = Field(default=60, ge=1, le=1000)
    route_global_me_per_minute: int = Field(default=600, ge=1, le=10000)
    auth_me_rate_limit_per_minute: int = Field(default=60, ge=1, le=600)
    assistant_user_rate_limit_per_minute: int = Field(default=10, ge=1, le=120)
    assistant_user_daily_quota: int = Field(default=40, ge=1, le=5000)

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
        return _parse_string_list(value, field_name="AIRA_CORS_ORIGINS")

    @field_validator("cors_origins")
    @classmethod
    def validate_cors_origins(cls, origins: list[str]) -> list[str]:
        if "*" in origins:
            raise ValueError("Wildcard '*' CORS origin is disallowed; specify explicit origins.")
        return origins

    @field_validator("auth_cookie_domain")
    @classmethod
    def validate_auth_cookie_domain(cls, value: str | None) -> str | None:
        return _validate_cookie_domain(value, field_name="AIRA_AUTH_COOKIE_DOMAIN")

    @field_validator("auth_csrf_cookie_domain")
    @classmethod
    def validate_auth_csrf_cookie_domain(cls, value: str | None) -> str | None:
        return _validate_cookie_domain(value, field_name="AIRA_AUTH_CSRF_COOKIE_DOMAIN")

    @field_validator("trusted_proxy_cidrs", mode="before")
    @classmethod
    def parse_trusted_proxy_cidrs(cls, value: object) -> list[str]:
        return _parse_string_list(value, field_name="AIRA_TRUSTED_PROXY_CIDRS")

    @field_validator("trusted_proxy_cidrs")
    @classmethod
    def validate_trusted_proxy_cidrs(cls, cidrs: list[str]) -> list[str]:
        normalized: list[str] = []
        for entry in cidrs:
            if entry == "*":
                raise ValueError("Wildcard '*' is disallowed in AIRA_TRUSTED_PROXY_CIDRS.")
            try:
                net = ipaddress.ip_network(entry, strict=False)
            except ValueError as exc:
                raise ValueError(f"Invalid CIDR '{entry}' in AIRA_TRUSTED_PROXY_CIDRS.") from exc
            if net.prefixlen == 0:
                raise ValueError(
                    f"Overly broad network '{entry}' is disallowed in AIRA_TRUSTED_PROXY_CIDRS."
                )
            normalized.append(str(net))
        return normalized

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str) -> str:
        return normalize_database_url(value)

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
            if self.jwt_secret is not None:
                raw_jwt = self.jwt_secret.get_secret_value().strip()
                if len(raw_jwt) < 32:
                    raise ValueError(
                        "AIRA_JWT_SECRET must be at least 32 characters in production."
                    )
            if self.auth_cookie_secure is False:
                raise ValueError("AIRA_AUTH_COOKIE_SECURE cannot be false in production.")
            if not self.is_postgresql:
                raise ValueError(
                    "AIRA_ENV='production' requires a PostgreSQL AIRA_DATABASE_URL; "
                    "SQLite and ephemeral local databases are prohibited in production."
                )
            if "cors_origins" in self.model_fields_set:
                if not self.cors_origins:
                    raise ValueError(
                        "AIRA_CORS_ORIGINS must be explicitly configured with HTTPS frontend "
                        "origin(s) in production; localhost defaults are disallowed."
                    )
                validated_origins: list[str] = []
                parsed_hosts: list[str] = []
                for origin in self.cors_origins:
                    cleaned_origin, host = _validate_production_https_origin(
                        origin, field_name="AIRA_CORS_ORIGINS"
                    )
                    validated_origins.append(cleaned_origin)
                    parsed_hosts.append(host)
                self.cors_origins = validated_origins
            elif self.render_external_url and self.render_external_url.strip():
                cleaned_origin, host = _validate_production_https_origin(
                    self.render_external_url, field_name="RENDER_EXTERNAL_URL"
                )
                self.cors_origins = [cleaned_origin]
                parsed_hosts = [host]
            else:
                raise ValueError(
                    "AIRA_CORS_ORIGINS must be explicitly configured with HTTPS frontend "
                    "origin(s) in production; localhost defaults are disallowed."
                )
            if self.auth_csrf_cookie_domain is not None:
                csrf_domain = self.auth_csrf_cookie_domain
                if not all(
                    h == csrf_domain or h.endswith(f".{csrf_domain}") for h in parsed_hosts
                ):
                    raise ValueError(
                        "AIRA_AUTH_CSRF_COOKIE_DOMAIN must match or be a parent domain of every "
                        "configured production AIRA_CORS_ORIGINS host."
                    )
        if self.auth_cookie_samesite == "none" and not self.effective_auth_cookie_secure:
            raise ValueError(
                "AIRA_AUTH_COOKIE_SAMESITE='none' requires AIRA_AUTH_COOKIE_SECURE=true."
            )
        return self

    @property
    def is_postgresql(self) -> bool:
        """Return True when the configured database targets PostgreSQL."""
        return is_postgresql_database_url(self.database_url)

    @property
    def is_auth_configured(self) -> bool:
        """Return True when authentication can safely verify/issue tokens in this environment."""
        if self.env in ("development", "test"):
            return True
        if self.env == "production":
            raw = self.jwt_secret.get_secret_value().strip() if self.jwt_secret else ""
            return len(raw) >= 32
        return False

    @property
    def effective_auth_cookie_secure(self) -> bool:
        """Always send Secure cookies in production unless explicitly dev/test HTTP."""
        if self.auth_cookie_secure is not None:
            return self.auth_cookie_secure
        return self.env == "production"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
