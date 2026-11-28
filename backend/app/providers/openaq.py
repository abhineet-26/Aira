from datetime import datetime, timezone
from typing import Any

import httpx2

from app.providers.base import ProviderMalformedResponseError
from app.providers.helpers import (
    CORE_POLLUTANTS,
    compute_freshness,
    haversine_km,
    normalize_pollutant_key,
    parse_iso_utc,
    safe_float,
)
from app.providers.http import fetch_json
from app.schemas.environmental import (
    Coordinates,
    GeoLocation,
    PollutantMeasurement,
    StationObservationBundle,
)

OPENAQ_BASE_URL = "https://api.openaq.org/v3"


class OpenAqV3Provider:
    """Secondary ground-station provider using OpenAQ v3 (requires X-API-Key)."""

    source_name = "openaq_v3"
    source_attribution = "OpenAQ v3 Ground Monitoring Network"

    def __init__(
        self,
        client: httpx2.AsyncClient,
        api_key: str | None,
        timeout_seconds: float = 8.0,
        stale_threshold_minutes: int = 120,
        search_radius_m: int = 25000,
    ) -> None:
        self._client = client
        self._api_key = api_key.strip() if api_key else None
        self._timeout_seconds = timeout_seconds
        self._stale_threshold_minutes = stale_threshold_minutes
        self._search_radius_m = min(max(search_radius_m, 1000), 25000)

    def _unavailable(
        self,
        retrieved_at: datetime,
        reason: str,
        *,
        unconfigured: bool = False,
    ) -> StationObservationBundle:
        return StationObservationBundle(
            status="unconfigured" if unconfigured else "unavailable",
            classification="unavailable",
            source=self.source_name,
            source_attribution=self.source_attribution,
            missing_pollutants=list(CORE_POLLUTANTS),
            freshness=compute_freshness(
                observed_at=None,
                retrieved_at=retrieved_at,
                stale_threshold_minutes=self._stale_threshold_minutes,
            ),
            status_reason=reason,
        )

    async def fetch_observations(self, location: GeoLocation) -> StationObservationBundle:
        retrieved_at = datetime.now(timezone.utc)
        if not self._api_key:
            return self._unavailable(
                retrieved_at,
                "OPENAQ_API_KEY is not configured.",
                unconfigured=True,
            )

        headers = {"X-API-Key": self._api_key, "Accept": "application/json"}
        coords = location.coordinates
        locations_payload = await fetch_json(
            self._client,
            self.source_name,
            f"{OPENAQ_BASE_URL}/locations",
            params={
                "coordinates": f"{coords.latitude:.6f},{coords.longitude:.6f}",
                "radius": self._search_radius_m,
                "limit": 10,
            },
            headers=headers,
            timeout_seconds=self._timeout_seconds,
        )

        results = locations_payload.get("results")
        if not isinstance(results, list):
            raise ProviderMalformedResponseError(
                self.source_name, "OpenAQ /locations response missing 'results' list"
            )
        if not results:
            return self._unavailable(
                retrieved_at,
                f"No OpenAQ monitoring station found within {self._search_radius_m // 1000} km.",
            )

        best_loc, distance_km = self._pick_nearest_location(results, coords)
        if best_loc is None:
            return self._unavailable(retrieved_at, "OpenAQ returned no valid station metadata.")

        loc_id = best_loc.get("id")
        if loc_id is None:
            raise ProviderMalformedResponseError(self.source_name, "OpenAQ station missing id")

        latest_payload = await fetch_json(
            self._client,
            self.source_name,
            f"{OPENAQ_BASE_URL}/locations/{loc_id}/latest",
            headers=headers,
            timeout_seconds=self._timeout_seconds,
        )
        latest_results = latest_payload.get("results")
        if not isinstance(latest_results, list):
            raise ProviderMalformedResponseError(
                self.source_name, "OpenAQ /latest response missing 'results' list"
            )

        return self._normalize_station(best_loc, latest_results, distance_km, retrieved_at)

    @staticmethod
    def _pick_nearest_location(
        results: list[Any], target: Coordinates
    ) -> tuple[dict[str, Any] | None, float | None]:
        candidates: list[tuple[float, dict[str, Any]]] = []
        for entry in results:
            if not isinstance(entry, dict):
                continue
            c = entry.get("coordinates") or {}
            lat = safe_float(c.get("latitude"))
            lon = safe_float(c.get("longitude"))
            dist = (
                haversine_km(target.latitude, target.longitude, lat, lon)
                if lat is not None and lon is not None
                else 9999.0
            )
            candidates.append((dist, entry))

        if not candidates:
            return None, None
        dist, best = min(candidates, key=lambda pair: pair[0])
        return best, (None if dist == 9999.0 else dist)

    def _normalize_station(
        self,
        station: dict[str, Any],
        latest_rows: list[Any],
        distance_km: float | None,
        retrieved_at: datetime,
    ) -> StationObservationBundle:
        sensor_meta: dict[int, tuple[str, str]] = {}
        for sensor in station.get("sensors") or []:
            if not isinstance(sensor, dict) or sensor.get("id") is None:
                continue
            param = sensor.get("parameter") or {}
            raw_name = str(param.get("name") or sensor.get("name") or "").strip()
            unit = str(param.get("units") or "µg/m³").strip()
            if raw_name:
                sensor_meta[int(sensor["id"])] = (raw_name, unit)

        pollutants: dict[str, PollutantMeasurement] = {}
        latest_observed_at: datetime | None = None

        for item in latest_rows:
            if not isinstance(item, dict):
                continue
            sid = item.get("sensorsId")
            if sid is None or int(sid) not in sensor_meta:
                continue
            raw_param, unit = sensor_meta[int(sid)]
            norm_key = normalize_pollutant_key(raw_param)
            dt_block = item.get("datetime") or {}
            obs_dt = parse_iso_utc(dt_block.get("utc")) if isinstance(dt_block, dict) else None
            if obs_dt and (latest_observed_at is None or obs_dt > latest_observed_at):
                latest_observed_at = obs_dt

            val = safe_float(item.get("value"))
            pollutants[norm_key] = PollutantMeasurement(
                pollutant=norm_key,
                raw_parameter=raw_param,
                value=val,
                unit=unit,
                observed_at=obs_dt,
                classification="measured" if val is not None else "unavailable",
            )

        missing = [
            p for p in CORE_POLLUTANTS if p not in pollutants or pollutants[p].value is None
        ]
        freshness = compute_freshness(
            observed_at=latest_observed_at,
            retrieved_at=retrieved_at,
            stale_threshold_minutes=self._stale_threshold_minutes,
        )

        provider_name = (station.get("provider") or {}).get("name")
        attribution = (
            f"{provider_name} via OpenAQ v3" if provider_name else self.source_attribution
        )
        licenses = station.get("licenses") or []
        license_names = [
            str(lic.get("name")).strip()
            for lic in licenses
            if isinstance(lic, dict) and lic.get("name")
        ]
        license_note = ", ".join(license_names) if license_names else None

        coords_obj = station.get("coordinates") or {}
        st_lat = safe_float(coords_obj.get("latitude"))
        st_lon = safe_float(coords_obj.get("longitude"))
        st_coords = (
            Coordinates(latitude=st_lat, longitude=st_lon)
            if st_lat is not None and st_lon is not None
            else None
        )

        has_any_value = any(m.value is not None for m in pollutants.values())
        if not has_any_value:
            return StationObservationBundle(
                status="unavailable",
                classification="unavailable",
                source=self.source_name,
                source_attribution=attribution,
                license_note=license_note,
                station_id=str(station.get("id")),
                station_name=station.get("name"),
                city=station.get("locality"),
                coordinates=st_coords,
                distance_km=distance_km,
                pollutants=pollutants,
                missing_pollutants=missing,
                freshness=freshness,
                status_reason="OpenAQ station returned no valid pollutant values.",
            )

        return StationObservationBundle(
            status="stale" if freshness.is_stale else "available",
            classification="measured",
            source=self.source_name,
            source_attribution=attribution,
            license_note=license_note,
            station_id=str(station.get("id")),
            station_name=station.get("name"),
            city=station.get("locality"),
            coordinates=st_coords,
            distance_km=distance_km,
            pollutants=pollutants,
            missing_pollutants=missing,
            freshness=freshness,
            status_reason=(
                f"Observation is {freshness.age_minutes} mins old (stale threshold: {self._stale_threshold_minutes} mins)."
                if freshness.is_stale
                else None
            ),
        )
