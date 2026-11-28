from typing import Protocol

from app.schemas.environmental import (
    ForecastBundle,
    GeoLocation,
    StationObservationBundle,
)


class ProviderError(Exception):
    """Base error raised by environmental provider adapters."""

    def __init__(self, provider: str, message: str) -> None:
        super().__init__(message)
        self.provider = provider
        self.message = message


class ProviderTimeoutError(ProviderError):
    """Raised when an upstream environmental API times out."""


class ProviderRateLimitError(ProviderError):
    """Raised when an upstream environmental API returns HTTP 429."""


class ProviderAuthError(ProviderError):
    """Raised when an upstream provider rejects credentials (HTTP 401/403)."""


class ProviderMalformedResponseError(ProviderError):
    """Raised when an upstream provider returns invalid JSON or unexpected structure."""


class GeocodingProvider(Protocol):
    """Contract for resolving location queries to coordinates."""

    async def geocode(self, query: str) -> GeoLocation | None:
        """Resolve a location string into coordinates, or return None if not found."""


class ForecastProvider(Protocol):
    """Contract for fetching atmospheric and meteorological model forecasts."""

    async def fetch_forecast(self, location: GeoLocation) -> ForecastBundle:
        """Return normalized forecast observations for the resolved coordinates."""


class GroundObservationProvider(Protocol):
    """Contract for fetching authoritative ground-station pollutant measurements."""

    source_name: str

    async def fetch_observations(self, location: GeoLocation) -> StationObservationBundle:
        """Return normalized ground-station measurements or an explicit unavailable state."""
