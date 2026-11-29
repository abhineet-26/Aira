from collections.abc import Callable
from datetime import datetime, timezone
import ipaddress

from fastapi import Depends, Request, status
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import AppError
from app.core.rate_limit import RateLimitBackend, build_rate_limiter
from app.core.security import decode_access_token, derive_pseudonymous_key, resolve_jwt_secret
from app.db.models import UserRecord
from app.db.session import get_db
from app.repositories.auth import AuthRepository
from app.services.email import EmailProvider, MetadataOnlyEmailProvider

_ALLOWED_ENVS = ("development", "test", "production")
_AUTH_REPO = AuthRepository()


def require_configured_settings(request: Request) -> Settings:
    """Fail closed when application settings are absent or unrecognized."""
    settings = getattr(request.app.state, "settings", None)
    env = getattr(settings, "env", None)
    if settings is None or env not in _ALLOWED_ENVS:
        raise AppError(
            code="service_not_configured",
            message="Application settings are unavailable or unconfigured.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    return settings


def require_auth_configured(request: Request) -> Settings:
    """Fail closed if settings are missing or production JWT secrets are unconfigured."""
    settings = require_configured_settings(request)
    if not settings.is_auth_configured:
        raise AppError(
            code="auth_disabled_in_production",
            message=(
                "Authentication is disabled in production until AIRA_JWT_SECRET (>=32 chars) "
                "is configured."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    return settings


def get_rate_limiter(request: Request) -> RateLimitBackend:
    limiter = getattr(request.app.state, "rate_limiter", None)
    if limiter is not None:
        return limiter
    settings = require_configured_settings(request)
    built = build_rate_limiter(settings)
    request.app.state.rate_limiter = built
    return built


def get_email_provider(request: Request) -> EmailProvider:
    provider = getattr(request.app.state, "email_provider", None)
    if provider is not None:
        return provider
    return MetadataOnlyEmailProvider()


def _parse_ip_candidate(raw: str | None) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    """Parse an exact IPv4/IPv6 address (with optional port or IPv6 brackets), failing closed."""
    if not raw:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    if cleaned.startswith("["):
        end = cleaned.find("]")
        if end <= 1:
            return None
        rest = cleaned[end + 1 :]
        if rest and (not rest.startswith(":") or not rest[1:].isdigit()):
            return None
        cleaned = cleaned[1:end]
    elif cleaned.count(":") == 1:
        host, port = cleaned.rsplit(":", 1)
        if not port.isdigit():
            return None
        cleaned = host
    try:
        return ipaddress.ip_address(cleaned)
    except ValueError:
        return None


def _is_trusted_proxy(
    ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address,
    trusted_networks: list[ipaddress.IPv4Network | ipaddress.IPv6Network],
) -> bool:
    return any(ip_obj in net for net in trusted_networks)


def resolve_trusted_visitor_ip(request: Request) -> str | None:
    """Resolve a validated visitor IP ONLY when trusted proxies are explicitly configured.

    When ``AIRA_TRUSTED_PROXY_CIDRS`` is empty (as on Render's loopback-only setup), the
    peer IP is an unverified shared proxy address and caller-supplied ``X-Forwarded-For``,
    ``CF-Connecting-IP``, and ``True-Client-IP`` headers cannot be authenticated. Rather than
    pretending a shared proxy peer identifies an individual visitor, return ``None`` so
    callers fall back to account/token/global buckets instead of throttling all users together.
    """
    settings = getattr(request.app.state, "settings", None)
    raw_cidrs = getattr(settings, "trusted_proxy_cidrs", ()) if settings else ()
    if not raw_cidrs:
        return None

    client = request.client
    raw_peer = client.host if client and client.host else None
    if raw_peer == "testclient":
        return "testclient"
    peer_ip = _parse_ip_candidate(raw_peer)
    if peer_ip is None:
        return None

    trusted_networks = [ipaddress.ip_network(c, strict=False) for c in raw_cidrs]
    if not _is_trusted_proxy(peer_ip, trusted_networks):
        # Ignore caller-controlled X-Forwarded-For / True-Client-IP / CF-Connecting-IP headers
        return peer_ip.compressed

    xff_values = request.headers.getlist("x-forwarded-for")
    if not xff_values:
        return peer_ip.compressed

    tokens: list[str] = []
    for header_val in xff_values:
        tokens.extend(part.strip() for part in header_val.split(","))

    last_trusted_proxy: ipaddress.IPv4Address | ipaddress.IPv6Address | None = None
    for token in reversed(tokens):
        parsed_ip = _parse_ip_candidate(token)
        if parsed_ip is None:
            # Stop right-to-left traversal on malformed entry; never read unverified left values
            return (last_trusted_proxy or peer_ip).compressed
        if _is_trusted_proxy(parsed_ip, trusted_networks):
            last_trusted_proxy = parsed_ip
            continue
        return parsed_ip.compressed

    return (last_trusted_proxy or peer_ip).compressed


def extract_client_key(request: Request) -> str | None:
    """Backward-compatible wrapper returning the trusted visitor IP, or ``None`` if unavailable."""
    return resolve_trusted_visitor_ip(request)


def enforce_trusted_ip_rate_limit(request: Request, *, action: str) -> None:
    """Apply per-IP throttling ONLY when a trustworthy visitor IP is configured and resolved."""
    visitor_ip = resolve_trusted_visitor_ip(request)
    if visitor_ip is None:
        return
    settings = require_auth_configured(request)
    limiter = get_rate_limiter(request)
    decision = limiter.check_and_increment(
        key=f"auth:ip:{action}:{visitor_ip}",
        limit=settings.auth_rate_limit_per_minute,
        window_seconds=60,
    )
    if not decision.allowed:
        raise AppError(
            code="rate_limit_exceeded",
            message="Too many authentication requests from this address. Please wait before trying again.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": decision.retry_after_seconds},
        )


def enforce_route_global_limit(
    request: Request,
    *,
    route_key: str,
    limit: int,
    window_seconds: int,
) -> None:
    """Apply a service-wide global counter per route slug, independent of account identity.

    This protects infrastructure against rotating-account attacks. The key is not tied to
    any user, email, or IP; it is a fixed slug that all requests to the route share.
    Redis is required in production; memory limiter is used in development/test.
    """
    require_auth_configured(request)
    limiter = get_rate_limiter(request)
    decision = limiter.check_and_increment(
        key=f"route:global:{route_key}",
        limit=limit,
        window_seconds=window_seconds,
    )
    if not decision.allowed:
        raise AppError(
            code="service_rate_limit_exceeded",
            message="Service is temporarily at capacity. Please try again shortly.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": decision.retry_after_seconds},
        )


def build_auth_route_guard(
    *,
    action: str,
    limit_attr: str,
    window_seconds: int,
) -> Callable[[Request], None]:
    """Build a FastAPI dependency enforcing global route protection and optional trusted-IP limits."""

    def _guard(request: Request) -> None:
        settings = require_auth_configured(request)
        limit = int(getattr(settings, limit_attr))
        enforce_route_global_limit(
            request,
            route_key=action,
            limit=limit,
            window_seconds=window_seconds,
        )
        enforce_trusted_ip_rate_limit(request, action=action)

    return _guard


def enforce_account_auth_rate_limit(
    request: Request,
    *,
    email: str | None = None,
    token_digest: str | None = None,
    user_id: str | None = None,
    action: str,
    limit: int | None = None,
    window_seconds: int = 60,
) -> None:
    """Apply non-spoofable keyed pseudonymous per-account rate limiting independent of headers.

    Identity resolution priority (first non-None used):
      1. ``email`` — trimmed, lowercased, and HMAC-SHA256 keyed.
      2. ``token_digest`` — SHA-256 hex digest of an opaque token, then HMAC-SHA256 keyed.
         Callers must pass ``hash_token(raw_token)``; raw tokens must never be passed here.
      3. ``user_id`` — authenticated user ID, HMAC-SHA256 keyed.

    Plaintext emails, passwords, tokens, and secrets never appear in Redis keys or logs.
    """
    if not any([email is not None, token_digest is not None, user_id is not None]):
        raise ValueError("enforce_account_auth_rate_limit requires at least one identity argument")
    settings = require_auth_configured(request)
    limiter = get_rate_limiter(request)

    if email is not None:
        digest = derive_pseudonymous_key(
            email.strip().lower(),
            namespace="email",
            settings=settings,
            app_state=request.app.state,
        )
        identity = f"e:{digest}"
    elif token_digest is not None:
        digest = derive_pseudonymous_key(
            token_digest.strip().lower(),
            namespace="tok",
            settings=settings,
            app_state=request.app.state,
        )
        identity = f"t:{digest}"
    else:
        digest = derive_pseudonymous_key(
            str(user_id),
            namespace="uid",
            settings=settings,
            app_state=request.app.state,
        )
        identity = f"u:{digest}"

    effective_limit = (
        limit if limit is not None else settings.auth_account_rate_limit_per_minute
    )
    decision = limiter.check_and_increment(
        key=f"auth:acct:{action}:{identity}",
        limit=effective_limit,
        window_seconds=window_seconds,
    )
    if not decision.allowed:
        raise AppError(
            code="rate_limit_exceeded",
            message="Too many authentication requests for this account. Please wait before trying again.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": decision.retry_after_seconds},
        )


def _extract_bearer_token(request: Request) -> str:
    auth_header = (request.headers.get("Authorization") or "").strip()
    if not auth_header:
        raise AppError(
            code="authentication_required",
            message="Authentication credentials are required.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    scheme, _, token = auth_header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise AppError(
            code="authentication_required",
            message="Valid Bearer authorization header is required.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    return token.strip()


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
) -> UserRecord:
    """Resolve and validate the authenticated active user from Bearer access JWT."""
    settings = require_auth_configured(request)
    secret = resolve_jwt_secret(settings, request.app.state)
    token = _extract_bearer_token(request)
    payload = decode_access_token(
        token=token,
        secret=secret,
        algorithm=settings.jwt_algorithm,
    )

    user_id = str(payload["sub"])
    try:
        token_version = int(payload["tv"])
    except (TypeError, ValueError) as exc:
        raise AppError(
            code="invalid_or_expired_token",
            message="Authentication token is invalid.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        ) from exc

    user = _AUTH_REPO.get_user_by_id(db, user_id)
    if user is None or not user.is_active or user.token_version != token_version:
        raise AppError(
            code="invalid_or_expired_token",
            message="Session is no longer valid. Please sign in again.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    if settings.require_verified_email_for_writes and request.method in {
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
    } and not user.is_verified:
        raise AppError(
            code="email_verification_required",
            message="Please verify your email address before modifying account data.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return user


def enforce_assistant_user_quota(request: Request, user: UserRecord) -> None:
    """Enforce authenticated per-user minute rate and daily spending quotas for Ask Aira."""
    settings = require_configured_settings(request)
    limiter = get_rate_limiter(request)

    minute_decision = limiter.check_and_increment(
        key=f"assistant:min:{user.id}",
        limit=settings.assistant_user_rate_limit_per_minute,
        window_seconds=60,
    )
    if not minute_decision.allowed:
        raise AppError(
            code="assistant_rate_limited",
            message="Ask Aira per-minute rate limit exceeded. Please wait briefly.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": minute_decision.retry_after_seconds},
        )

    day_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    daily_decision = limiter.check_and_increment(
        key=f"assistant:day:{user.id}:{day_key}",
        limit=settings.assistant_user_daily_quota,
        window_seconds=86400,
    )
    if not daily_decision.allowed:
        raise AppError(
            code="assistant_quota_exceeded",
            message="Daily Ask Aira allowance reached for this account.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            details={"retry_after_seconds": daily_decision.retry_after_seconds},
        )


def enforce_assistant_quota_dependency(
    request: Request,
    current_user: UserRecord = Depends(get_current_user),
) -> UserRecord:
    """Synchronous FastAPI dependency enforcing Ask Aira quotas in the threadpool."""
    enforce_assistant_user_quota(request, current_user)
    return current_user
