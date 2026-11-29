import asyncio
from datetime import datetime, timezone
import logging
import threading
import weakref

from fastapi import status

from app.core.errors import AppError
from app.providers.base import (
    ForecastProvider,
    GeocodingProvider,
    GroundObservationProvider,
    ProviderError,
)
from app.providers.helpers import CORE_POLLUTANTS, compute_freshness, evaluate_station_freshness
from app.schemas.environmental import (
    Coordinates,
    EnvironmentalSnapshot,
    ForecastBundle,
    GeoLocation,
    StationObservationBundle,
)
from app.services.cache import TTLCache

logger = logging.getLogger("aira.environmental")


class EnvironmentalDataService:
    """Coordinates geocoding, ground-station acquisition, forecast acquisition, and caching."""

    def __init__(
        self,
        geocoder: GeocodingProvider,
        forecast_provider: ForecastProvider,
        ground_providers: list[GroundObservationProvider],
        *,
        geocode_cache_ttl_seconds: int = 86400,
        observation_cache_ttl_seconds: int = 300,
        forecast_cache_ttl_seconds: int = 900,
        observation_stale_minutes: int = 120,
        forecast_stale_minutes: int = 180,
    ) -> None:
        self._geocoder = geocoder
        self._forecast_provider = forecast_provider
        self._ground_providers = ground_providers
        self._observation_stale_minutes = observation_stale_minutes
        self._forecast_stale_minutes = forecast_stale_minutes

        self._geo_cache: TTLCache[GeoLocation] = TTLCache(geocode_cache_ttl_seconds)
        self._obs_cache: TTLCache[StationObservationBundle] = TTLCache(observation_cache_ttl_seconds)
        self._forecast_cache: TTLCache[ForecastBundle] = TTLCache(forecast_cache_ttl_seconds)
        self._locks_guard = threading.Lock()
        self._key_locks: weakref.WeakValueDictionary[tuple[int, str, str], asyncio.Lock] = (
            weakref.WeakValueDictionary()
        )

    def _get_key_lock(self, namespace: str, key: str) -> asyncio.Lock:
        loop_id = id(asyncio.get_running_loop())
        lock_key = (loop_id, namespace, key)
        with self._locks_guard:
            lock = self._key_locks.get(lock_key)
            if lock is None:
                lock = asyncio.Lock()
                self._key_locks[lock_key] = lock
            return lock

    async def resolve_location(
        self,
        *,
        location_query: str | None = None,
        latitude: float | None = None,
        longitude: float | None = None,
    ) -> GeoLocation:
        """Resolve either a location query or explicit coordinates into GeoLocation."""
        if latitude is not None and longitude is not None:
            return GeoLocation(
                query=f"{latitude:.4f},{longitude:.4f}",
                resolved_name=location_query.strip() if location_query else f"{latitude:.4f}, {longitude:.4f}",
                coordinates=Coordinates(latitude=latitude, longitude=longitude),
                source="direct_coordinates",
            )

        cleaned = (location_query or "").strip()
        if not cleaned:
            raise AppError(
                code="invalid_location",
                message="Provide either a non-empty location query or latitude and longitude.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )

        cache_key = cleaned.lower()
        cached = self._geo_cache.get(cache_key)
        if cached is not None:
            return cached.model_copy(deep=True)

        async with self._get_key_lock("geo", cache_key):
            cached = self._geo_cache.get(cache_key)
            if cached is not None:
                return cached.model_copy(deep=True)
            return await self._load_and_cache_location(cleaned, cache_key)

    async def _load_and_cache_location(self, cleaned: str, cache_key: str) -> GeoLocation:

        try:
            resolved = await self._geocoder.geocode(cleaned)
        except ProviderError as exc:
            logger.warning("Geocoding failed provider=%s reason=%s", exc.provider, exc.message)
            raise AppError(
                code="geocoding_unavailable",
                message="Location geocoding service is currently unavailable.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                details={"provider": exc.provider},
            ) from exc

        if resolved is None:
            raise AppError(
                code="location_not_found",
                message=f"Could not resolve location '{cleaned}'.",
                status_code=status.HTTP_404_NOT_FOUND,
            )

        self._geo_cache.set(cache_key, resolved)
        return resolved

    async def get_snapshot(
        self,
        *,
        location_query: str | None = None,
        latitude: float | None = None,
        longitude: float | None = None,
    ) -> EnvironmentalSnapshot:
        """Fetch ground observations and model forecasts separately without conflation."""
        location = await self.resolve_location(
            location_query=location_query,
            latitude=latitude,
            longitude=longitude,
        )
        retrieved_at = datetime.now(timezone.utc)

        ground_obs, forecast = await asyncio.gather(
            self._get_ground_observation(location, retrieved_at),
            self._get_forecast(location, retrieved_at),
        )

        warnings = self._collect_warnings(ground_obs, forecast)
        return EnvironmentalSnapshot(
            location=location,
            ground_observation=ground_obs,
            forecast=forecast,
            warnings=warnings,
            retrieved_at=retrieved_at,
        )

    def _refresh_cached_forecast(
        self, cached: ForecastBundle, retrieved_at: datetime
    ) -> ForecastBundle:
        copied = cached.model_copy(deep=True)
        bundle_freshness = compute_freshness(
            copied.freshness.observed_at,
            retrieved_at,
            self._forecast_stale_minutes,
        )
        copied.freshness = bundle_freshness
        for pollutant in copied.current_pollutants.values():
            p_freshness = compute_freshness(
                pollutant.observed_at,
                retrieved_at,
                self._forecast_stale_minutes,
            )
            pollutant.age_minutes = p_freshness.age_minutes
            pollutant.is_stale = p_freshness.is_stale

        for point in copied.hourly:
            for pollutant in point.pollutants.values():
                if pollutant.observed_at is not None:
                    p_freshness = compute_freshness(
                        pollutant.observed_at,
                        retrieved_at,
                        self._forecast_stale_minutes,
                    )
                    pollutant.age_minutes = p_freshness.age_minutes
                    pollutant.is_stale = p_freshness.is_stale

        copied.status = "stale" if bundle_freshness.is_stale else "available"
        if bundle_freshness.is_stale:
            copied.status_reason = (
                f"Atmospheric model forecast is {bundle_freshness.age_minutes} mins old "
                f"(threshold: {self._forecast_stale_minutes} mins)."
            )
        return copied

    def _refresh_cached_observation(
        self, cached: StationObservationBundle, retrieved_at: datetime
    ) -> StationObservationBundle:
        copied = cached.model_copy(deep=True)
        if copied.pollutants:
            freshness, stale_pollutants = evaluate_station_freshness(
                copied.pollutants,
                retrieved_at,
                self._observation_stale_minutes,
            )
            copied.freshness = freshness
            copied.stale_pollutants = stale_pollutants
        else:
            copied.freshness = compute_freshness(
                copied.freshness.observed_at,
                retrieved_at,
                self._observation_stale_minutes,
            )
            stale_pollutants = list(copied.stale_pollutants)

        copied.status = "stale" if copied.freshness.is_stale else "available"
        if stale_pollutants:
            copied.status_reason = (
                f"Stale measurements ({', '.join(stale_pollutants)}); oldest reading is "
                f"{copied.freshness.age_minutes} mins old "
                f"(threshold: {self._observation_stale_minutes} mins)."
            )
        elif not copied.freshness.is_stale and (copied.status_reason or "").startswith(
            "Stale measurements ("
        ):
            copied.status_reason = None
        return copied

    async def _get_forecast(
        self, location: GeoLocation, retrieved_at: datetime
    ) -> ForecastBundle:
        key = f"fc:{location.coordinates.latitude:.3f}:{location.coordinates.longitude:.3f}"
        cached = self._forecast_cache.get(key)
        if cached is not None:
            return self._refresh_cached_forecast(cached, retrieved_at)

        async with self._get_key_lock("fc", key):
            cached = self._forecast_cache.get(key)
            if cached is not None:
                return self._refresh_cached_forecast(cached, retrieved_at)
            return await self._load_and_cache_forecast(location, retrieved_at, key)

    async def _load_and_cache_forecast(
        self, location: GeoLocation, retrieved_at: datetime, key: str
    ) -> ForecastBundle:

        try:
            bundle = await self._forecast_provider.fetch_forecast(location)
        except ProviderError as exc:
            logger.warning("Forecast provider failure provider=%s msg=%s", exc.provider, exc.message)
            return ForecastBundle(
                status="unavailable",
                classification="unavailable",
                source=exc.provider,
                source_attribution="Open-Meteo Air Quality & Weather Forecast Models",
                coordinates=location.coordinates,
                timezone=location.timezone,
                freshness=compute_freshness(
                    observed_at=None,
                    retrieved_at=retrieved_at,
                    stale_threshold_minutes=self._forecast_stale_minutes,
                ),
                status_reason=exc.message,
            )

        if bundle.status in ("available", "stale"):
            self._forecast_cache.set(key, bundle.model_copy(deep=True))
        return bundle

    async def _get_ground_observation(
        self, location: GeoLocation, retrieved_at: datetime
    ) -> StationObservationBundle:
        city_key = (location.city or location.resolved_name or "").strip().lower()
        locality_key = location.query.split(",")[0].strip().lower()
        key = (
            f"obs:{city_key}:{locality_key}:"
            f"{location.coordinates.latitude:.2f}:{location.coordinates.longitude:.2f}"
        )
        cached = self._obs_cache.get(key)
        if cached is not None:
            return self._refresh_cached_observation(cached, retrieved_at)

        async with self._get_key_lock("obs", key):
            cached = self._obs_cache.get(key)
            if cached is not None:
                return self._refresh_cached_observation(cached, retrieved_at)
            return await self._load_and_cache_observation(location, retrieved_at, key)

    async def _load_and_cache_observation(
        self, location: GeoLocation, retrieved_at: datetime, key: str
    ) -> StationObservationBundle:

        reasons: list[str] = []
        last_unconfigured: StationObservationBundle | None = None

        for provider in self._ground_providers:
            # Skip CPCB outside India when country_code is explicitly non-IN
            if (
                provider.source_name == "cpcb_data_gov_in"
                and location.country_code
                and location.country_code.upper() != "IN"
            ):
                continue

            try:
                obs = await provider.fetch_observations(location)
            except ProviderError as exc:
                logger.warning(
                    "Ground observation failure provider=%s msg=%s", exc.provider, exc.message
                )
                reasons.append(f"{exc.provider}: {exc.message}")
                continue

            if obs.status in ("available", "stale"):
                self._obs_cache.set(key, obs.model_copy(deep=True))
                return obs

            if obs.status == "unconfigured":
                last_unconfigured = obs
            if obs.status_reason:
                reasons.append(f"{obs.source}: {obs.status_reason}")

        if last_unconfigured is not None and len(reasons) <= 1:
            return last_unconfigured

        return StationObservationBundle(
            status="unavailable" if reasons else "unconfigured",
            classification="unavailable",
            source="none",
            source_attribution="No authoritative ground station feed available",
            missing_pollutants=list(CORE_POLLUTANTS),
            freshness=compute_freshness(
                observed_at=None,
                retrieved_at=retrieved_at,
                stale_threshold_minutes=self._observation_stale_minutes,
            ),
            status_reason="; ".join(reasons) if reasons else "No ground observation providers configured.",
        )

    @staticmethod
    def _collect_warnings(
        ground_obs: StationObservationBundle,
        forecast: ForecastBundle,
    ) -> list[str]:
        warnings: list[str] = []
        if ground_obs.status == "unconfigured":
            warnings.append(
                "Ground-station API keys are not configured; measured Indian CPCB/station readings are unavailable. Forecast values are model outputs only."
            )
        elif ground_obs.status == "unavailable":
            warnings.append(
                f"Ground-station observations unavailable ({ground_obs.status_reason or 'upstream failure'}). Forecast values must not be treated as measured CPCB AQI."
            )
        elif ground_obs.status == "stale":
            stale_detail = (
                f" ({', '.join(ground_obs.stale_pollutants)})"
                if ground_obs.stale_pollutants
                else ""
            )
            warnings.append(
                f"Ground-station observations from {ground_obs.source} contain stale measurements{stale_detail} (oldest reading {ground_obs.freshness.age_minutes} mins old)."
            )

        if ground_obs.classification == "measured" and ground_obs.missing_pollutants:
            warnings.append(
                f"Missing ground-station pollutants: {', '.join(ground_obs.missing_pollutants)}."
            )

        if forecast.status == "unavailable":
            warnings.append(
                f"Atmospheric model forecast unavailable ({forecast.status_reason or 'upstream failure'})."
            )
        elif forecast.status == "stale":
            warnings.append("Atmospheric model forecast is older than freshness threshold.")

        return warnings
