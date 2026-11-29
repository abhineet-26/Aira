from collections import defaultdict, deque
from dataclasses import dataclass
import logging
import threading
import time
from typing import Protocol

from fastapi import status
from redis import Redis
from redis.exceptions import RedisError

from app.core.config import Settings
from app.core.errors import AppError

logger = logging.getLogger("aira.rate_limit")

_REDIS_FIXED_WINDOW_LUA = """
local current = redis.call("INCR", KEYS[1])
if current == 1 then
    redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call("TTL", KEYS[1])
if ttl == -1 then
    redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
    ttl = tonumber(ARGV[1])
end
return {current, ttl}
"""


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    remaining: int
    retry_after_seconds: int
    backend: str


class RateLimitBackend(Protocol):
    is_distributed: bool

    def check_and_increment(
        self, *, key: str, limit: int, window_seconds: int
    ) -> RateLimitDecision: ...


class InMemoryRateLimiter:
    """Thread-safe per-process sliding-window limiter for development/tests ONLY."""

    is_distributed = False

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check_and_increment(
        self, *, key: str, limit: int, window_seconds: int
    ) -> RateLimitDecision:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                oldest = bucket[0]
                retry_after = max(1, int(oldest + window_seconds - now) + 1)
                return RateLimitDecision(
                    allowed=False,
                    remaining=0,
                    retry_after_seconds=retry_after,
                    backend="memory",
                )
            bucket.append(now)
            remaining = max(0, limit - len(bucket))
            return RateLimitDecision(
                allowed=True,
                remaining=remaining,
                retry_after_seconds=0,
                backend="memory",
            )


class RedisRateLimiter:
    """Distributed Redis fixed-window rate limiter; fails closed when fail_closed=True."""

    is_distributed = True

    def __init__(self, redis_client: Redis, *, fail_closed: bool = True) -> None:
        self._redis = redis_client
        self._fail_closed = fail_closed
        self._script = self._redis.register_script(_REDIS_FIXED_WINDOW_LUA)

    def ping(self) -> bool:
        try:
            return bool(self._redis.ping())
        except RedisError as exc:
            logger.warning("Redis ping failed: %s", exc.__class__.__name__)
            return False

    def check_and_increment(
        self, *, key: str, limit: int, window_seconds: int
    ) -> RateLimitDecision:
        try:
            result = self._script(keys=[f"aira:rl:{key}"], args=[str(window_seconds)])
            count = int(result[0])
            ttl = max(1, int(result[1]) if int(result[1]) > 0 else window_seconds)
            if count > limit:
                return RateLimitDecision(
                    allowed=False,
                    remaining=0,
                    retry_after_seconds=ttl,
                    backend="redis",
                )
            return RateLimitDecision(
                allowed=True,
                remaining=max(0, limit - count),
                retry_after_seconds=0,
                backend="redis",
            )
        except RedisError as exc:
            logger.error("Redis rate limit error: %s", exc.__class__.__name__)
            if self._fail_closed:
                raise AppError(
                    code="rate_limiter_unavailable",
                    message="Distributed rate limiter is unavailable.",
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                ) from exc
            return RateLimitDecision(
                allowed=True,
                remaining=limit,
                retry_after_seconds=0,
                backend="redis_bypassed_dev",
            )


class FailClosedRateLimiter:
    """Fail-closed rate limiter used in production when Redis is unconfigured."""

    is_distributed = False

    def check_and_increment(
        self, *, key: str, limit: int, window_seconds: int
    ) -> RateLimitDecision:
        raise AppError(
            code="rate_limiter_unavailable",
            message="Distributed Redis rate limiter is required in production.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )


def build_rate_limiter(settings: Settings) -> RateLimitBackend:
    """Construct rate-limiter backend, never degrading silently to memory in production."""
    backend = settings.rate_limit_backend
    redis_url = (settings.redis_url or "").strip()

    if settings.env == "production":
        if backend == "memory":
            raise RuntimeError(
                "Per-process memory rate limiting cannot be configured in production; "
                "configure AIRA_REDIS_URL with Redis rate limiting."
            )
        if not redis_url:
            if settings.distributed_rate_limit_enabled:
                raise RuntimeError(
                    "Production distributed rate limiting requires AIRA_REDIS_URL and forbids "
                    "per-process memory fallback."
                )
            return FailClosedRateLimiter()
        client = Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=2.0,
            socket_timeout=2.0,
        )
        return RedisRateLimiter(client, fail_closed=True)

    if backend == "redis" or (backend == "auto" and redis_url):
        if not redis_url:
            raise RuntimeError("AIRA_RATE_LIMIT_BACKEND='redis' requires AIRA_REDIS_URL.")
        client = Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=2.0,
            socket_timeout=2.0,
        )
        return RedisRateLimiter(client, fail_closed=(backend == "redis"))

    return InMemoryRateLimiter()
