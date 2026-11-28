from typing import Any

import httpx2

from app.providers.base import (
    ProviderAuthError,
    ProviderError,
    ProviderMalformedResponseError,
    ProviderRateLimitError,
    ProviderTimeoutError,
)


async def fetch_json(
    client: httpx2.AsyncClient,
    provider_name: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout_seconds: float = 8.0,
) -> dict[str, Any]:
    """Perform an async HTTP GET and map transport/status failures to typed ProviderErrors."""
    try:
        response = await client.get(
            url,
            params=params,
            headers=headers,
            timeout=timeout_seconds,
        )
    except httpx2.TimeoutException as exc:
        raise ProviderTimeoutError(provider_name, f"{provider_name} request timed out") from exc
    except httpx2.HTTPError as exc:
        raise ProviderError(
            provider_name, f"{provider_name} transport error: {exc.__class__.__name__}"
        ) from exc

    if response.status_code == 429:
        raise ProviderRateLimitError(provider_name, f"{provider_name} rate limit exceeded")
    if response.status_code in (401, 403):
        raise ProviderAuthError(provider_name, f"{provider_name} authentication failed")
    if response.status_code >= 400:
        raise ProviderError(
            provider_name, f"{provider_name} returned HTTP {response.status_code}"
        )

    try:
        payload = response.json()
    except ValueError as exc:
        raise ProviderMalformedResponseError(
            provider_name, f"{provider_name} returned invalid JSON"
        ) from exc

    if not isinstance(payload, dict):
        raise ProviderMalformedResponseError(
            provider_name, f"{provider_name} returned non-object JSON payload"
        )
    return payload
