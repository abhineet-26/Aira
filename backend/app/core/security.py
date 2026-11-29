from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
from typing import Any

from fastapi import Request, status
import jwt
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from app.core.config import Settings
from app.core.errors import AppError

_PASSWORD_HASHER = PasswordHash((Argon2Hasher(),))
# Dummy Argon2id hash generated cleanly for timing-safe unknown-user login rejection
_DUMMY_ARGON2_HASH = _PASSWORD_HASHER.hash("aira-timing-defense-placeholder-secret")


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _PASSWORD_HASHER.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    """Verify a password in constant-ish time, running a dummy Argon2 verify when absent."""
    target_hash = password_hash if password_hash else _DUMMY_ARGON2_HASH
    try:
        matched = _PASSWORD_HASHER.verify(password, target_hash)
    except Exception:
        return False
    return bool(password_hash) and matched


def generate_opaque_token() -> str:
    """Generate a 256-bit cryptographically random URL-safe token."""
    return secrets.token_urlsafe(32)


def hash_token(raw_token: str) -> str:
    """Return lowercase SHA-256 hex digest of an opaque token for storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def derive_pseudonymous_key(
    value: str,
    *,
    namespace: str,
    settings: Settings | None,
    app_state: object | None = None,
) -> str:
    """Return a keyed HMAC-SHA256 pseudonymous digest (32 hex chars) for rate-limit keys."""
    secret = resolve_jwt_secret(settings, app_state)
    hmac_key = hashlib.sha256(f"aira:rate-limit-hmac:v1:{secret}".encode("utf-8")).digest()
    return hmac.new(
        hmac_key,
        f"{namespace}:{value}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]


def resolve_jwt_secret(settings: Settings | None, app_state: object | None = None) -> str:
    """Return configured JWT secret or fail closed in production/unconfigured runtimes."""
    if settings is None or settings.env not in ("development", "test", "production"):
        raise AppError(
            code="auth_not_configured",
            message="Authentication settings are unavailable.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    configured = (
        settings.jwt_secret.get_secret_value().strip()
        if settings.jwt_secret is not None
        else ""
    )
    if settings.env == "production":
        if len(configured) < 32:
            raise AppError(
                code="auth_disabled_in_production",
                message=(
                    "Authentication is disabled in production until AIRA_JWT_SECRET (>=32 chars) "
                    "is configured."
                ),
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return configured

    if len(configured) >= 32:
        return configured

    # Development/test convenience: ephemeral per-process secret stored on app.state (never hardcoded)
    if app_state is not None:
        cached = getattr(app_state, "_ephemeral_dev_jwt_secret", None)
        if isinstance(cached, str) and len(cached) >= 32:
            return cached
        ephemeral = secrets.token_urlsafe(48)
        setattr(app_state, "_ephemeral_dev_jwt_secret", ephemeral)
        return ephemeral

    return secrets.token_urlsafe(48)


def create_access_token(
    *,
    user_id: str,
    token_version: int,
    secret: str,
    ttl_minutes: int,
    algorithm: str = "HS256",
) -> tuple[str, int]:
    """Mint a short-lived signed JWT access token bound to user_id and token_version."""
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=ttl_minutes)
    payload: dict[str, Any] = {
        "sub": user_id,
        "tv": token_version,
        "jti": secrets.token_hex(16),
        "iat": int(now.timestamp()),
        "nbf": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
        "typ": "access",
    }
    encoded = jwt.encode(payload, secret, algorithm=algorithm)
    return encoded, ttl_minutes * 60


def decode_access_token(
    *,
    token: str,
    secret: str,
    algorithm: str = "HS256",
) -> dict[str, Any]:
    """Verify signature, expiration, and claims of an access JWT."""
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[algorithm],
            leeway=30,
            options={"require": ["sub", "tv", "exp", "iat", "typ"]},
        )
    except jwt.PyJWTError as exc:
        raise AppError(
            code="invalid_or_expired_token",
            message="Authentication token is invalid or expired.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        ) from exc

    if payload.get("typ") != "access" or not isinstance(payload.get("sub"), str):
        raise AppError(
            code="invalid_or_expired_token",
            message="Authentication token is invalid.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    return payload


def _extract_origin_from_headers(request: Request) -> str | None:
    origin = (request.headers.get("Origin") or "").strip().rstrip("/")
    if origin:
        return origin
    referer = (request.headers.get("Referer") or "").strip()
    if referer and "://" in referer:
        scheme, rest = referer.split("://", 1)
        host = rest.split("/", 1)[0]
        if scheme and host:
            return f"{scheme}://{host}".rstrip("/")
    return None


def validate_csrf_and_origin(request: Request, settings: Settings) -> None:
    """Validate Origin/Referer allowlist and double-submit CSRF header on cookie endpoints."""
    allowed_origins = {o.strip().rstrip("/") for o in settings.cors_origins if o.strip()}
    # Also allow same-host request base URL for direct same-origin reverse-proxy setups
    req_origin = f"{request.url.scheme}://{request.url.netloc}".rstrip("/")
    if req_origin:
        allowed_origins.add(req_origin)

    candidate_origin = _extract_origin_from_headers(request)
    if candidate_origin is not None and candidate_origin not in allowed_origins:
        raise AppError(
            code="csrf_origin_invalid",
            message="Request origin is not permitted for session mutation.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    cookie_csrf = (request.cookies.get(settings.auth_csrf_cookie_name) or "").strip()
    header_csrf = (request.headers.get("X-CSRF-Token") or "").strip()
    if not cookie_csrf or not header_csrf or not hmac.compare_digest(cookie_csrf, header_csrf):
        raise AppError(
            code="csrf_validation_failed",
            message="Valid X-CSRF-Token header matching CSRF cookie is required.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
