from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

import httpx2

from app.providers.base import ProviderMalformedResponseError
from app.providers.helpers import (
    CORE_POLLUTANTS,
    compute_freshness,
    haversine_km,
    normalize_pollutant_key,
    parse_cpcb_timestamp,
    safe_float,
)
from app.providers.http import fetch_json
from app.schemas.environmental import (
    Coordinates,
    GeoLocation,
    PollutantMeasurement,
    StationObservationBundle,
)

CPCB_RESOURCE_URL = (
    "https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"
)


class CpcbDataGovProvider:
    """Official Indian CPCB real-time station provider via data.gov.in Open Data API."""

    source_name = "cpcb_data_gov_in"
    source_attribution = "Central Pollution Control Board (CPCB) via data.gov.in"

    def __init__(
        self,
        client: httpx2.AsyncClient,
        api_key: str | None,
        timeout_seconds: float = 8.0,
        stale_threshold_minutes: int = 120,
    ) -> None:
        self._client = client
        self._api_key = api_key.strip() if api_key else None
        self._timeout_seconds = timeout_seconds
        self._stale_threshold_minutes = stale_threshold_minutes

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
                "DATA_GOV_IN_API_KEY is not configured.",
                unconfigured=True,
            )

        city_filter = (location.city or location.resolved_name or "").strip()
        params: dict[str, Any] = {
            "api-key": self._api_key,
            "format": "json",
            "limit": 100,
        }
        if city_filter:
            params["filters[city]"] = city_filter

        payload = await fetch_json(
            self._client,
            self.source_name,
            CPCB_RESOURCE_URL,
            params=params,
            timeout_seconds=self._timeout_seconds,
        )

        records = payload.get("records")
        if not isinstance(records, list):
            raise ProviderMalformedResponseError(
                self.source_name, "CPCB response missing 'records' list"
            )
        if not records:
            return self._unavailable(
                retrieved_at,
                f"No CPCB monitoring records returned for '{city_filter or location.query}'.",
            )

        return self._normalize_records(location, records, retrieved_at)

    def _normalize_records(
        self,
        location: GeoLocation,
        records: list[Any],
        retrieved_at: datetime,
    ) -> StationObservationBundle:
        grouped: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
        for rec in records:
            if not isinstance(rec, dict):
                continue
            station_name = str(rec.get("station") or "").strip()
            if not station_name:
                continue
            city = str(rec.get("city") or "").strip()
            state = str(rec.get("state") or "").strip()
            grouped[(station_name, city, state)].append(rec)

        if not grouped:
            return self._unavailable(retrieved_at, "CPCB records contained no valid stations.")

        # Prefer station matching user locality hint or nearest coordinates when provided
        locality_hint = location.query.split(",")[0].strip().lower()
        selected_key, selected_rows = self._pick_best_station(
            grouped, locality_hint, location.coordinates
        )
        station_name, city, state = selected_key

        pollutants: dict[str, PollutantMeasurement] = {}
        latest_observed_at: datetime | None = None
        station_coords: Coordinates | None = None

        for row in selected_rows:
            raw_param = str(row.get("pollutant_id") or "").strip()
            if not raw_param:
                continue
            norm_key = normalize_pollutant_key(raw_param)
            obs_dt = parse_cpcb_timestamp(row.get("last_update"))
            if obs_dt and (latest_observed_at is None or obs_dt > latest_observed_at):
                latest_observed_at = obs_dt

            if station_coords is None:
                lat = safe_float(row.get("latitude"))
                lon = safe_float(row.get("longitude"))
                if lat is not None and lon is not None:
                    station_coords = Coordinates(latitude=lat, longitude=lon)

            unit_raw = str(row.get("pollutant_unit") or "").strip()
            unit = unit_raw if unit_raw and unit_raw.upper() != "NA" else "µg/m³"
            avg_val = safe_float(row.get("pollutant_avg"))

            pollutants[norm_key] = PollutantMeasurement(
                pollutant=norm_key,
                raw_parameter=raw_param,
                value=avg_val,
                unit=unit,
                min_value=safe_float(row.get("pollutant_min")),
                max_value=safe_float(row.get("pollutant_max")),
                observed_at=obs_dt,
                classification="measured" if avg_val is not None else "unavailable",
            )

        missing = [
            p for p in CORE_POLLUTANTS if p not in pollutants or pollutants[p].value is None
        ]
        freshness = compute_freshness(
            observed_at=latest_observed_at,
            retrieved_at=retrieved_at,
            stale_threshold_minutes=self._stale_threshold_minutes,
        )
        has_any_value = any(m.value is not None for m in pollutants.values())
        if not has_any_value:
            return StationObservationBundle(
                status="unavailable",
                classification="unavailable",
                source=self.source_name,
                source_attribution=self.source_attribution,
                station_name=station_name,
                city=city or None,
                state=state or None,
                coordinates=station_coords,
                pollutants=pollutants,
                missing_pollutants=missing,
                freshness=freshness,
                status_reason="Station reported only missing/NA pollutant values.",
            )

        distance_km = (
            haversine_km(
                location.coordinates.latitude,
                location.coordinates.longitude,
                station_coords.latitude,
                station_coords.longitude,
            )
            if station_coords is not None
            else None
        )

        return StationObservationBundle(
            status="stale" if freshness.is_stale else "available",
            classification="measured",
            source=self.source_name,
            source_attribution=self.source_attribution,
            license_note="Government Open Data India (GODL-India)",
            station_name=station_name,
            city=city or None,
            state=state or None,
            coordinates=station_coords,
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

    @staticmethod
    def _pick_best_station(
        grouped: dict[tuple[str, str, str], list[dict[str, Any]]],
        locality_hint: str,
        target_coords: Coordinates,
    ) -> tuple[tuple[str, str, str], list[dict[str, Any]]]:
        def _score(item: tuple[tuple[str, str, str], list[dict[str, Any]]]) -> tuple[int, float, int]:
            (st_name, _city, _state), rows = item
            name_match = 0 if (locality_hint and locality_hint in st_name.lower()) else 1

            dist = 9999.0
            for r in rows:
                lat = safe_float(r.get("latitude"))
                lon = safe_float(r.get("longitude"))
                if lat is not None and lon is not None:
                    dist = haversine_km(target_coords.latitude, target_coords.longitude, lat, lon)
                    break

            valid_count = sum(1 for r in rows if safe_float(r.get("pollutant_avg")) is not None)
            return (name_match, dist, -valid_count)

        return min(grouped.items(), key=_score)
