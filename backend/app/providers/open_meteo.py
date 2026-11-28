import asyncio
from datetime import datetime, timezone
from typing import Any

import httpx2

from app.providers.base import ProviderMalformedResponseError
from app.providers.helpers import (
    compute_freshness,
    normalize_pollutant_key,
    normalize_unit,
    parse_iso_utc,
    safe_float,
)
from app.providers.http import fetch_json
from app.schemas.environmental import (
    Coordinates,
    ForecastBundle,
    ForecastModelIndex,
    GeoLocation,
    HourlyForecastPointNormalized,
    PollutantMeasurement,
    WeatherSnapshot,
)

GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"
AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
WEATHER_URL = "https://api.open-meteo.com/v1/forecast"

AQ_VARIABLES = (
    "pm2_5",
    "pm10",
    "nitrogen_dioxide",
    "ozone",
    "sulphur_dioxide",
    "carbon_monoxide",
    "european_aqi",
    "us_aqi",
)
AQ_POLLUTANT_VARS = (
    "pm2_5",
    "pm10",
    "nitrogen_dioxide",
    "ozone",
    "sulphur_dioxide",
    "carbon_monoxide",
)
WEATHER_VARIABLES = (
    "temperature_2m",
    "relative_humidity_2m",
    "wind_speed_10m",
    "wind_direction_10m",
    "boundary_layer_height",
)


def _build_query_candidates(query: str) -> list[str]:
    """Generate ordered search candidates: full query, primary city/locality, then secondary region."""
    cleaned = query.strip()
    if not cleaned:
        return []
    candidates = [cleaned]
    if "," in cleaned:
        parts = [part.strip() for part in cleaned.split(",") if part.strip()]
        for part in parts:
            candidates.append(part)

    seen: set[str] = set()
    deduped: list[str] = []
    for candidate in candidates:
        lowered = candidate.lower()
        if lowered not in seen:
            seen.add(lowered)
            deduped.append(candidate)
    return deduped


def _pick_geocoding_result(results: list[Any], raw_query: str) -> dict[str, Any]:
    """Prefer a geocoding result matching secondary comma tokens (city/state/country)."""
    tokens = [part.strip().lower() for part in raw_query.split(",")[1:] if part.strip()]
    best_entry: dict[str, Any] | None = None
    best_score = -1

    for entry in results:
        if not isinstance(entry, dict):
            raise ProviderMalformedResponseError(
                "open_meteo_geocoding", "Invalid geocoding result entry"
            )
        haystack = " ".join(
            str(entry.get(field) or "").lower()
            for field in ("name", "admin1", "admin2", "admin3", "country")
        )
        score = sum(1 for tok in tokens if tok in haystack)
        if score > best_score:
            best_score = score
            best_entry = entry

    assert best_entry is not None
    return best_entry


class OpenMeteoGeocodingProvider:
    """Resolves free-form location queries to coordinates using Open-Meteo Geocoding."""

    source_name = "open_meteo_geocoding"

    def __init__(self, client: httpx2.AsyncClient, timeout_seconds: float = 8.0) -> None:
        self._client = client
        self._timeout_seconds = timeout_seconds

    async def geocode(self, query: str) -> GeoLocation | None:
        candidates = _build_query_candidates(query)
        if not candidates:
            return None

        for candidate in candidates:
            payload = await fetch_json(
                self._client,
                self.source_name,
                GEOCODING_URL,
                params={"name": candidate, "count": 5, "language": "en", "format": "json"},
                timeout_seconds=self._timeout_seconds,
            )
            results = payload.get("results")
            if not isinstance(results, list) or not results:
                continue

            best = _pick_geocoding_result(results, query)
            lat = safe_float(best.get("latitude"))
            lon = safe_float(best.get("longitude"))
            if lat is None or lon is None:
                raise ProviderMalformedResponseError(
                    self.source_name, "Geocoding result missing coordinates"
                )

            name = str(best.get("name") or candidate).strip()
            admin1 = str(best.get("admin1")).strip() if best.get("admin1") else None
            country = str(best.get("country")).strip() if best.get("country") else None
            country_code = (
                str(best.get("country_code")).strip().upper() if best.get("country_code") else None
            )
            tz_name = str(best.get("timezone") or "UTC").strip()
            elevation = safe_float(best.get("elevation"))

            return GeoLocation(
                query=query.strip(),
                resolved_name=name,
                city=name,
                state=admin1,
                country=country,
                country_code=country_code,
                timezone=tz_name,
                coordinates=Coordinates(latitude=lat, longitude=lon, elevation_m=elevation),
                source=self.source_name,
            )

        return None


class OpenMeteoForecastProvider:
    """Fetches hourly + current air-quality and meteorological forecasts from Open-Meteo."""

    source_name = "open_meteo"

    def __init__(
        self,
        client: httpx2.AsyncClient,
        timeout_seconds: float = 8.0,
        stale_threshold_minutes: int = 180,
    ) -> None:
        self._client = client
        self._timeout_seconds = timeout_seconds
        self._stale_threshold_minutes = stale_threshold_minutes

    async def fetch_forecast(self, location: GeoLocation) -> ForecastBundle:
        lat = location.coordinates.latitude
        lon = location.coordinates.longitude
        aq_params = {
            "latitude": lat,
            "longitude": lon,
            "hourly": ",".join(AQ_VARIABLES),
            "current": ",".join(AQ_VARIABLES),
            "timezone": "GMT",
            "forecast_days": 2,
        }
        weather_params = {
            "latitude": lat,
            "longitude": lon,
            "hourly": ",".join(WEATHER_VARIABLES),
            "current": "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m",
            "wind_speed_unit": "kmh",
            "timezone": "GMT",
            "forecast_days": 2,
        }

        aq_payload, weather_payload = await asyncio.gather(
            fetch_json(
                self._client,
                "open_meteo_air_quality",
                AIR_QUALITY_URL,
                params=aq_params,
                timeout_seconds=self._timeout_seconds,
            ),
            fetch_json(
                self._client,
                "open_meteo_weather",
                WEATHER_URL,
                params=weather_params,
                timeout_seconds=self._timeout_seconds,
            ),
        )
        retrieved_at = datetime.now(timezone.utc)
        return self._normalize(location, aq_payload, weather_payload, retrieved_at)

    def _normalize(
        self,
        location: GeoLocation,
        aq_payload: dict[str, Any],
        weather_payload: dict[str, Any],
        retrieved_at: datetime,
    ) -> ForecastBundle:
        aq_hourly = aq_payload.get("hourly")
        aq_hourly_units = aq_payload.get("hourly_units")
        if not isinstance(aq_hourly, dict) or not isinstance(aq_hourly_units, dict):
            raise ProviderMalformedResponseError(
                self.source_name, "Open-Meteo air-quality response missing hourly series"
            )

        aq_times = aq_hourly.get("time")
        if not isinstance(aq_times, list) or not aq_times:
            raise ProviderMalformedResponseError(
                self.source_name, "Open-Meteo air-quality hourly.time is empty or invalid"
            )

        weather_hourly = weather_payload.get("hourly") or {}
        weather_units = weather_payload.get("hourly_units") or {}
        weather_times = weather_hourly.get("time") or []
        weather_index = {
            str(t): idx for idx, t in enumerate(weather_times) if isinstance(t, str)
        }

        current_aq = aq_payload.get("current") or {}
        current_aq_units = aq_payload.get("current_units") or aq_hourly_units
        observed_at = parse_iso_utc(current_aq.get("time")) or parse_iso_utc(str(aq_times[0]))

        current_pollutants = _extract_pollutants(
            source_obj=current_aq,
            units_obj=current_aq_units,
            observed_at=observed_at,
            retrieved_at=retrieved_at,
            stale_threshold_minutes=self._stale_threshold_minutes,
        )
        current_indices = _extract_model_indices(current_aq, current_aq_units)

        current_weather_raw = weather_payload.get("current") or {}
        current_weather_units = weather_payload.get("current_units") or weather_units
        current_weather = _extract_weather_point(current_weather_raw, current_weather_units)

        hourly_points: list[HourlyForecastPointNormalized] = []
        for idx, raw_time in enumerate(aq_times[:48]):
            ts = parse_iso_utc(str(raw_time))
            if ts is None:
                continue

            ts_freshness = compute_freshness(
                observed_at=ts,
                retrieved_at=retrieved_at,
                stale_threshold_minutes=self._stale_threshold_minutes,
            )
            point_pollutants: dict[str, PollutantMeasurement] = {}
            for var in AQ_POLLUTANT_VARS:
                series = aq_hourly.get(var)
                val = safe_float(series[idx]) if isinstance(series, list) and idx < len(series) else None
                key = normalize_pollutant_key(var)
                point_pollutants[key] = PollutantMeasurement(
                    pollutant=key,
                    raw_parameter=var,
                    value=val,
                    unit=normalize_unit(aq_hourly_units.get(var)),
                    observed_at=ts,
                    age_minutes=ts_freshness.age_minutes if val is not None else None,
                    is_stale=ts_freshness.is_stale if val is not None else None,
                    classification="forecast",
                )

            point_indices: list[ForecastModelIndex] = []
            for idx_key in ("european_aqi", "us_aqi"):
                series = aq_hourly.get(idx_key)
                val = safe_float(series[idx]) if isinstance(series, list) and idx < len(series) else None
                if val is not None:
                    point_indices.append(
                        ForecastModelIndex(
                            index_system=idx_key,  # type: ignore[arg-type]
                            value=val,
                            unit=str(aq_hourly_units.get(idx_key) or "index"),
                            is_indian_naqi=False,
                        )
                    )

            w_idx = weather_index.get(str(raw_time))
            point_weather = WeatherSnapshot()
            if w_idx is not None:
                point_weather = _extract_weather_series_at(weather_hourly, weather_units, w_idx)

            hourly_points.append(
                HourlyForecastPointNormalized(
                    timestamp=ts,
                    pollutants=point_pollutants,
                    model_indices=point_indices,
                    weather=point_weather,
                )
            )

        return ForecastBundle(
            status="available",
            classification="forecast",
            source=self.source_name,
            source_attribution="Open-Meteo Air Quality & Weather Forecast Models (CAMS/IFS)",
            coordinates=location.coordinates,
            timezone=location.timezone,
            current_pollutants=current_pollutants,
            current_model_indices=current_indices,
            current_weather=current_weather,
            hourly=hourly_points,
            freshness=compute_freshness(
                observed_at=observed_at,
                retrieved_at=retrieved_at,
                stale_threshold_minutes=self._stale_threshold_minutes,
            ),
        )


def _extract_pollutants(
    source_obj: dict[str, Any],
    units_obj: dict[str, Any],
    observed_at: datetime | None,
    retrieved_at: datetime,
    stale_threshold_minutes: int,
) -> dict[str, PollutantMeasurement]:
    pollutants: dict[str, PollutantMeasurement] = {}
    freshness = compute_freshness(
        observed_at=observed_at,
        retrieved_at=retrieved_at,
        stale_threshold_minutes=stale_threshold_minutes,
    )
    for var in AQ_POLLUTANT_VARS:
        key = normalize_pollutant_key(var)
        val = safe_float(source_obj.get(var))
        pollutants[key] = PollutantMeasurement(
            pollutant=key,
            raw_parameter=var,
            value=val,
            unit=normalize_unit(units_obj.get(var)),
            observed_at=observed_at,
            age_minutes=freshness.age_minutes if val is not None else None,
            is_stale=freshness.is_stale if val is not None else None,
            classification="forecast",
        )
    return pollutants


def _extract_model_indices(
    source_obj: dict[str, Any],
    units_obj: dict[str, Any],
) -> list[ForecastModelIndex]:
    indices: list[ForecastModelIndex] = []
    for idx_key in ("european_aqi", "us_aqi"):
        val = safe_float(source_obj.get(idx_key))
        if val is not None:
            indices.append(
                ForecastModelIndex(
                    index_system=idx_key,  # type: ignore[arg-type]
                    value=val,
                    unit=str(units_obj.get(idx_key) or "index"),
                    is_indian_naqi=False,
                )
            )
    return indices


def _extract_weather_point(
    raw: dict[str, Any],
    units: dict[str, Any],
) -> WeatherSnapshot:
    return WeatherSnapshot(
        temperature_c=safe_float(raw.get("temperature_2m")),
        temperature_unit=str(units.get("temperature_2m") or "°C"),
        humidity_pct=safe_float(raw.get("relative_humidity_2m")),
        humidity_unit=str(units.get("relative_humidity_2m") or "%"),
        wind_speed_kmh=safe_float(raw.get("wind_speed_10m")),
        wind_speed_unit=str(units.get("wind_speed_10m") or "km/h"),
        wind_direction_deg=safe_float(raw.get("wind_direction_10m")),
        wind_direction_unit=str(units.get("wind_direction_10m") or "°"),
        boundary_layer_height_m=safe_float(raw.get("boundary_layer_height")),
        boundary_layer_height_unit=str(units.get("boundary_layer_height") or "m"),
    )


def _extract_weather_series_at(
    hourly: dict[str, Any],
    units: dict[str, Any],
    idx: int,
) -> WeatherSnapshot:
    def _val(key: str) -> float | None:
        series = hourly.get(key)
        if isinstance(series, list) and idx < len(series):
            return safe_float(series[idx])
        return None

    return WeatherSnapshot(
        temperature_c=_val("temperature_2m"),
        temperature_unit=str(units.get("temperature_2m") or "°C"),
        humidity_pct=_val("relative_humidity_2m"),
        humidity_unit=str(units.get("relative_humidity_2m") or "%"),
        wind_speed_kmh=_val("wind_speed_10m"),
        wind_speed_unit=str(units.get("wind_speed_10m") or "km/h"),
        wind_direction_deg=_val("wind_direction_10m"),
        wind_direction_unit=str(units.get("wind_direction_10m") or "°"),
        boundary_layer_height_m=_val("boundary_layer_height"),
        boundary_layer_height_unit=str(units.get("boundary_layer_height") or "m"),
    )
