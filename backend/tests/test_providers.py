import asyncio
from datetime import datetime, timedelta, timezone
import json

import httpx2
import pytest

from app.providers.base import (
    ProviderAuthError,
    ProviderMalformedResponseError,
    ProviderRateLimitError,
    ProviderTimeoutError,
)
from app.providers.cpcb import CpcbDataGovProvider
from app.providers.helpers import IST
from app.providers.open_meteo import OpenMeteoForecastProvider, OpenMeteoGeocodingProvider
from app.providers.openaq import OpenAqV3Provider
from app.schemas.environmental import Coordinates, GeoLocation


def _mock_client(handler) -> httpx2.AsyncClient:
    return httpx2.AsyncClient(transport=httpx2.MockTransport(handler))


def test_open_meteo_geocoding_locality_fallback() -> None:
    seen_queries: list[str] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        q = request.url.params.get("name", "")
        seen_queries.append(q)
        if q in {"Indiranagar, Bengaluru", "Indiranagar"}:
            return httpx2.Response(200, json={"generationtime_ms": 0.4})
        return httpx2.Response(
            200,
            json={
                "results": [
                    {
                        "name": "Bengaluru",
                        "latitude": 12.97194,
                        "longitude": 77.59369,
                        "elevation": 920.0,
                        "timezone": "Asia/Kolkata",
                        "country_code": "IN",
                        "country": "India",
                        "admin1": "Karnataka",
                    }
                ]
            },
        )

    async def run() -> GeoLocation | None:
        async with _mock_client(handler) as client:
            provider = OpenMeteoGeocodingProvider(client)
            return await provider.geocode("Indiranagar, Bengaluru")

    loc = asyncio.run(run())
    assert seen_queries == ["Indiranagar, Bengaluru", "Indiranagar", "Bengaluru"]
    assert loc is not None
    assert loc.city == "Bengaluru"
    assert loc.country_code == "IN"
    assert loc.timezone == "Asia/Kolkata"
    assert loc.coordinates.latitude == pytest.approx(12.97194)


def test_open_meteo_geocoding_city_state_prefers_city_before_state() -> None:
    seen_queries: list[str] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        q = request.url.params.get("name", "")
        seen_queries.append(q)
        if q == "Bengaluru, Karnataka":
            return httpx2.Response(200, json={"generationtime_ms": 0.2})
        return httpx2.Response(
            200,
            json={
                "results": [
                    {
                        "name": "Bengaluru",
                        "latitude": 12.97194,
                        "longitude": 77.59369,
                        "timezone": "Asia/Kolkata",
                        "country_code": "IN",
                        "country": "India",
                        "admin1": "Karnataka",
                    }
                ]
            },
        )

    async def run() -> GeoLocation | None:
        async with _mock_client(handler) as client:
            return await OpenMeteoGeocodingProvider(client).geocode("Bengaluru, Karnataka")

    loc = asyncio.run(run())
    assert seen_queries == ["Bengaluru, Karnataka", "Bengaluru"]
    assert loc is not None
    assert loc.city == "Bengaluru"
    assert loc.state == "Karnataka"


def test_open_meteo_geocoding_prefers_secondary_token_match() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        q = request.url.params.get("name", "")
        if q == "Indiranagar, Karnataka":
            return httpx2.Response(200, json={"generationtime_ms": 0.2})
        return httpx2.Response(
            200,
            json={
                "results": [
                    {
                        "name": "Indiranagar",
                        "latitude": 26.87,
                        "longitude": 80.99,
                        "timezone": "Asia/Kolkata",
                        "country_code": "IN",
                        "country": "India",
                        "admin1": "Uttar Pradesh",
                    },
                    {
                        "name": "Indiranagar",
                        "latitude": 12.9784,
                        "longitude": 77.6408,
                        "timezone": "Asia/Kolkata",
                        "country_code": "IN",
                        "country": "India",
                        "admin1": "Karnataka",
                    },
                ]
            },
        )

    async def run() -> GeoLocation | None:
        async with _mock_client(handler) as client:
            return await OpenMeteoGeocodingProvider(client).geocode("Indiranagar, Karnataka")

    loc = asyncio.run(run())
    assert loc is not None
    assert loc.state == "Karnataka"
    assert loc.coordinates.latitude == pytest.approx(12.9784)


def test_open_meteo_forecast_preserves_units_and_never_labels_indian_naqi() -> None:
    now_iso = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0).strftime(
        "%Y-%m-%dT%H:%M"
    )
    next_iso = (
        datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    ).strftime("%Y-%m-%dT%H:%M")

    def handler(request: httpx2.Request) -> httpx2.Response:
        if "air-quality-api.open-meteo.com" in str(request.url):
            return httpx2.Response(
                200,
                json={
                    "current_units": {"pm2_5": "µg/m³", "european_aqi": "EAQI", "us_aqi": "USAQI"},
                    "current": {
                        "time": now_iso,
                        "pm2_5": 62.5,
                        "pm10": 95.0,
                        "nitrogen_dioxide": 28.4,
                        "ozone": 44.1,
                        "sulphur_dioxide": 8.0,
                        "carbon_monoxide": 410.0,
                        "european_aqi": 72,
                        "us_aqi": 154,
                    },
                    "hourly_units": {"pm2_5": "µg/m³", "pm10": "µg/m³", "european_aqi": "EAQI", "us_aqi": "USAQI"},
                    "hourly": {
                        "time": [now_iso, next_iso],
                        "pm2_5": [62.5, 51.0],
                        "pm10": [95.0, 80.0],
                        "nitrogen_dioxide": [28.4, 24.0],
                        "ozone": [44.1, 52.0],
                        "sulphur_dioxide": [8.0, 7.5],
                        "carbon_monoxide": [410.0, 380.0],
                        "european_aqi": [72, 65],
                        "us_aqi": [154, 139],
                    },
                },
            )
        return httpx2.Response(
            200,
            json={
                "current_units": {"temperature_2m": "°C", "wind_speed_10m": "km/h"},
                "current": {
                    "time": now_iso,
                    "temperature_2m": 21.4,
                    "relative_humidity_2m": 64,
                    "wind_speed_10m": 8.5,
                    "wind_direction_10m": 95,
                },
                "hourly_units": {
                    "temperature_2m": "°C",
                    "relative_humidity_2m": "%",
                    "wind_speed_10m": "km/h",
                    "wind_direction_10m": "°",
                    "boundary_layer_height": "m",
                },
                "hourly": {
                    "time": [now_iso, next_iso],
                    "temperature_2m": [21.4, 22.8],
                    "relative_humidity_2m": [64, 58],
                    "wind_speed_10m": [8.5, 11.2],
                    "wind_direction_10m": [95, 100],
                    "boundary_layer_height": [420.0, 780.0],
                },
            },
        )

    loc = GeoLocation(
        query="Delhi",
        resolved_name="Delhi",
        city="Delhi",
        country_code="IN",
        timezone="Asia/Kolkata",
        coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
        source="test",
    )

    async def run():
        async with _mock_client(handler) as client:
            return await OpenMeteoForecastProvider(client).fetch_forecast(loc)

    bundle = asyncio.run(run())
    assert bundle.status == "available"
    assert bundle.classification == "forecast"
    assert bundle.current_pollutants["pm2_5"].value == 62.5
    assert bundle.current_pollutants["pm2_5"].unit == "µg/m³"
    assert bundle.current_pollutants["pm2_5"].classification == "forecast"
    assert bundle.current_pollutants["pm2_5"].is_stale is False
    assert bundle.hourly[1].pollutants["pm2_5"].is_stale is False
    assert len(bundle.current_model_indices) == 2
    assert all(idx.is_indian_naqi is False for idx in bundle.current_model_indices)
    assert bundle.hourly[0].weather.boundary_layer_height_m == 420.0
    assert bundle.freshness.is_stale is False


def test_cpcb_provider_parses_ist_timestamps_missing_na_and_staleness() -> None:
    fresh_ist = (datetime.now(IST) - timedelta(minutes=25)).strftime("%d-%m-%Y %H:%M:%S")
    stale_ist = (datetime.now(IST) - timedelta(minutes=240)).strftime("%d-%m-%Y %H:%M:%S")

    def make_handler(ts_str: str):
        def handler(_request: httpx2.Request) -> httpx2.Response:
            return httpx2.Response(
                200,
                json={
                    "records": [
                        {
                            "country": "India",
                            "state": "Karnataka",
                            "city": "Bengaluru",
                            "station": "BTM Layout, Bengaluru - CPCB",
                            "last_update": ts_str,
                            "latitude": "12.9135",
                            "longitude": "77.5950",
                            "pollutant_id": "PM2.5",
                            "pollutant_min": "48",
                            "pollutant_max": "112",
                            "pollutant_avg": "84",
                            "pollutant_unit": "µg/m³",
                        },
                        {
                            "country": "India",
                            "state": "Karnataka",
                            "city": "Bengaluru",
                            "station": "BTM Layout, Bengaluru - CPCB",
                            "last_update": ts_str,
                            "pollutant_id": "CO",
                            "pollutant_min": "0.6",
                            "pollutant_max": "1.4",
                            "pollutant_avg": "0.9",
                            "pollutant_unit": "mg/m³",
                        },
                        {
                            "country": "India",
                            "state": "Karnataka",
                            "city": "Bengaluru",
                            "station": "BTM Layout, Bengaluru - CPCB",
                            "last_update": ts_str,
                            "pollutant_id": "SO2",
                            "pollutant_min": "NA",
                            "pollutant_max": "NA",
                            "pollutant_avg": "NA",
                            "pollutant_unit": "µg/m³",
                        },
                    ]
                },
            )

        return handler

    loc = GeoLocation(
        query="BTM, Bengaluru",
        resolved_name="Bengaluru",
        city="Bengaluru",
        country_code="IN",
        timezone="Asia/Kolkata",
        coordinates=Coordinates(latitude=12.9716, longitude=77.5946),
        source="test",
    )

    async def run(ts_str: str):
        async with _mock_client(make_handler(ts_str)) as client:
            return await CpcbDataGovProvider(
                client, api_key="secret-demo-key", stale_threshold_minutes=120
            ).fetch_observations(loc)

    fresh_obs = asyncio.run(run(fresh_ist))
    assert fresh_obs.status == "available"
    assert fresh_obs.classification == "measured"
    assert fresh_obs.pollutants["pm2_5"].value == 84.0
    assert fresh_obs.pollutants["pm2_5"].unit == "µg/m³"
    assert fresh_obs.pollutants["co"].value == 0.9
    assert fresh_obs.pollutants["co"].unit == "mg/m³"
    assert fresh_obs.pollutants["so2"].value is None
    assert fresh_obs.pollutants["so2"].classification == "unavailable"
    assert "so2" in fresh_obs.missing_pollutants
    assert "pm10" in fresh_obs.missing_pollutants
    assert fresh_obs.freshness.is_stale is False

    stale_obs = asyncio.run(run(stale_ist))
    assert stale_obs.status == "stale"
    assert stale_obs.freshness.is_stale is True
    assert stale_obs.status_reason is not None


def test_cpcb_unknown_unit_and_mixed_freshness_not_concealed() -> None:
    fresh_ist = (datetime.now(IST) - timedelta(minutes=10)).strftime("%d-%m-%Y %H:%M:%S")
    stale_ist = (datetime.now(IST) - timedelta(minutes=240)).strftime("%d-%m-%Y %H:%M:%S")

    def handler(_req: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(
            200,
            json={
                "records": [
                    {
                        "city": "Delhi",
                        "state": "Delhi",
                        "station": "ITO, Delhi - CPCB",
                        "last_update": fresh_ist,
                        "pollutant_id": "CO",
                        "pollutant_avg": "1.1",
                        "pollutant_unit": "NA",
                    },
                    {
                        "city": "Delhi",
                        "state": "Delhi",
                        "station": "ITO, Delhi - CPCB",
                        "last_update": stale_ist,
                        "pollutant_id": "PM2.5",
                        "pollutant_avg": "140",
                        "pollutant_unit": "µg/m³",
                    },
                ]
            },
        )

    loc = GeoLocation(
        query="Delhi",
        resolved_name="Delhi",
        city="Delhi",
        country_code="IN",
        coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
        source="test",
    )

    async def run():
        async with _mock_client(handler) as client:
            return await CpcbDataGovProvider(
                client, api_key="k", stale_threshold_minutes=120
            ).fetch_observations(loc)

    obs = asyncio.run(run())
    assert obs.pollutants["co"].unit == "unknown"
    assert obs.pollutants["co"].is_stale is False
    assert obs.pollutants["pm2_5"].is_stale is True
    assert obs.stale_pollutants == ["pm2_5"]
    assert obs.freshness.is_stale is True
    assert obs.status == "stale"


def test_openaq_falls_back_to_next_nearby_station_when_nearest_has_no_usable_values() -> None:
    obs_utc = (datetime.now(timezone.utc) - timedelta(minutes=20)).strftime("%Y-%m-%dT%H:%M:%SZ")

    def handler(request: httpx2.Request) -> httpx2.Response:
        path = str(request.url.path)
        if path == "/v3/locations":
            return httpx2.Response(
                200,
                json={
                    "results": [
                        {
                            "id": 1001,
                            "name": "Nearest Empty Station",
                            "coordinates": {"latitude": 28.6140, "longitude": 77.2091},
                            "sensors": [{"id": 1, "parameter": {"name": "pm25", "units": ""}}],
                        },
                        {
                            "id": 1002,
                            "name": "Second Station With Data",
                            "locality": "New Delhi",
                            "provider": {"name": "CPCB"},
                            "coordinates": {"latitude": 28.6200, "longitude": 77.2200},
                            "sensors": [{"id": 2, "parameter": {"name": "pm25", "units": ""}}],
                        },
                    ]
                },
            )
        if path == "/v3/locations/1001/latest":
            return httpx2.Response(
                200,
                json={"results": [{"sensorsId": 1, "value": None, "datetime": {"utc": obs_utc}}]},
            )
        return httpx2.Response(
            200,
            json={"results": [{"sensorsId": 2, "value": 165.0, "datetime": {"utc": obs_utc}}]},
        )

    loc = GeoLocation(
        query="Delhi",
        resolved_name="Delhi",
        city="Delhi",
        country_code="IN",
        coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
        source="test",
    )

    async def run():
        async with _mock_client(handler) as client:
            return await OpenAqV3Provider(client, api_key="k").fetch_observations(loc)

    obs = asyncio.run(run())
    assert obs.status == "available"
    assert obs.station_id == "1002"
    assert obs.station_name == "Second Station With Data"
    assert obs.pollutants["pm2_5"].unit == "unknown"
    assert obs.pollutants["pm2_5"].value == 165.0


def test_openaq_prefers_broader_usable_coverage_and_ignores_stale_or_missing() -> None:
    fresh_utc = (datetime.now(timezone.utc) - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")
    stale_utc = (datetime.now(timezone.utc) - timedelta(minutes=240)).strftime("%Y-%m-%dT%H:%M:%SZ")

    def handler(request: httpx2.Request) -> httpx2.Response:
        path = str(request.url.path)
        if path == "/v3/locations":
            return httpx2.Response(
                200,
                json={
                    "results": [
                        {
                            "id": 2001,
                            "name": "Nearest Single-Pollutant + Stale Station",
                            "locality": "New Delhi",
                            "provider": {"name": "CPCB"},
                            "coordinates": {"latitude": 28.6140, "longitude": 77.2091},
                            "licenses": [{"name": "CC BY 4.0 DEED"}],
                            "sensors": [
                                {"id": 11, "parameter": {"name": "pm25", "units": "µg/m³"}},
                                {"id": 12, "parameter": {"name": "pm10", "units": "µg/m³"}},
                                {"id": 13, "parameter": {"name": "no2", "units": "µg/m³"}},
                            ],
                        },
                        {
                            "id": 2002,
                            "name": "Farther Broad Coverage Station",
                            "locality": "New Delhi",
                            "provider": {"name": "CPCB"},
                            "coordinates": {"latitude": 28.6400, "longitude": 77.2400},
                            "licenses": [{"name": "CC BY 4.0 DEED"}],
                            "sensors": [
                                {"id": 21, "parameter": {"name": "pm25", "units": "µg/m³"}},
                                {"id": 22, "parameter": {"name": "pm10", "units": "µg/m³"}},
                                {"id": 23, "parameter": {"name": "no2", "units": "µg/m³"}},
                            ],
                        },
                    ]
                },
            )
        if path == "/v3/locations/2001/latest":
            # Only PM2.5 is fresh; PM10 is stale and NO2 is missing -> usable fresh count = 1
            return httpx2.Response(
                200,
                json={
                    "results": [
                        {"sensorsId": 11, "value": 150.0, "datetime": {"utc": fresh_utc}},
                        {"sensorsId": 12, "value": 240.0, "datetime": {"utc": stale_utc}},
                        {"sensorsId": 13, "value": None, "datetime": {"utc": fresh_utc}},
                    ]
                },
            )
        # Station 2002 has fresh PM2.5, PM10, NO2 -> usable fresh count = 3
        return httpx2.Response(
            200,
            json={
                "results": [
                    {"sensorsId": 21, "value": 148.0, "datetime": {"utc": fresh_utc}},
                    {"sensorsId": 22, "value": 255.0, "datetime": {"utc": fresh_utc}},
                    {"sensorsId": 23, "value": 72.0, "datetime": {"utc": fresh_utc}},
                ]
            },
        )

    loc = GeoLocation(
        query="Delhi",
        resolved_name="Delhi",
        city="Delhi",
        country_code="IN",
        coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
        source="test",
    )

    async def run():
        async with _mock_client(handler) as client:
            return await OpenAqV3Provider(
                client, api_key="k", stale_threshold_minutes=120
            ).fetch_observations(loc)

    obs = asyncio.run(run())
    assert obs.status == "available"
    assert obs.station_id == "2002"
    assert obs.station_name == "Farther Broad Coverage Station"
    assert obs.license_note == "CC BY 4.0 DEED"
    assert obs.source_attribution == "CPCB via OpenAQ v3"
    assert set(obs.pollutants.keys()) == {"pm2_5", "pm10", "no2"}
    assert all(m.is_stale is False for m in obs.pollutants.values())


def test_cpcb_and_openaq_unconfigured_without_api_keys() -> None:
    loc = GeoLocation(
        query="Delhi",
        resolved_name="Delhi",
        city="Delhi",
        country_code="IN",
        coordinates=Coordinates(latitude=28.61, longitude=77.21),
        source="test",
    )

    async def run():
        async with _mock_client(lambda _r: httpx2.Response(500)) as client:
            cpcb = await CpcbDataGovProvider(client, api_key=None).fetch_observations(loc)
            oaq = await OpenAqV3Provider(client, api_key="  ").fetch_observations(loc)
            return cpcb, oaq

    cpcb_obs, oaq_obs = asyncio.run(run())
    assert cpcb_obs.status == "unconfigured"
    assert cpcb_obs.classification == "unavailable"
    assert oaq_obs.status == "unconfigured"
    assert oaq_obs.classification == "unavailable"


def test_openaq_provider_preserves_license_units_and_distance() -> None:
    obs_utc = (datetime.now(timezone.utc) - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")

    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.headers.get("X-API-Key") == "openaq-key"
        path = str(request.url.path)
        if path == "/v3/locations":
            return httpx2.Response(
                200,
                json={
                    "results": [
                        {
                            "id": 8118,
                            "name": "R K Puram, Delhi - DPCC",
                            "locality": "New Delhi",
                            "provider": {"name": "CPCB"},
                            "coordinates": {"latitude": 28.5632, "longitude": 77.1869},
                            "licenses": [{"name": "CC BY 4.0 DEED", "attributionRequired": True}],
                            "sensors": [
                                {
                                    "id": 101,
                                    "name": "pm25 µg/m³",
                                    "parameter": {"name": "pm25", "units": "µg/m³"},
                                },
                                {
                                    "id": 102,
                                    "name": "no2 µg/m³",
                                    "parameter": {"name": "no2", "units": "µg/m³"},
                                },
                            ],
                        }
                    ]
                },
            )
        return httpx2.Response(
            200,
            json={
                "results": [
                    {"sensorsId": 101, "value": 192.4, "datetime": {"utc": obs_utc}},
                    {"sensorsId": 102, "value": None, "datetime": {"utc": obs_utc}},
                ]
            },
        )

    loc = GeoLocation(
        query="Delhi",
        resolved_name="Delhi",
        city="Delhi",
        country_code="IN",
        coordinates=Coordinates(latitude=28.6139, longitude=77.2090),
        source="test",
    )

    async def run():
        async with _mock_client(handler) as client:
            return await OpenAqV3Provider(client, api_key="openaq-key").fetch_observations(loc)

    obs = asyncio.run(run())
    assert obs.status == "available"
    assert obs.classification == "measured"
    assert obs.station_id == "8118"
    assert obs.license_note == "CC BY 4.0 DEED"
    assert obs.source_attribution == "CPCB via OpenAQ v3"
    assert obs.distance_km is not None and obs.distance_km > 0
    assert obs.pollutants["pm2_5"].value == 192.4
    assert obs.pollutants["pm2_5"].unit == "µg/m³"
    assert obs.pollutants["no2"].classification == "unavailable"


def test_http_error_mapping_handles_timeout_rate_limit_auth_and_malformed_json() -> None:
    loc = GeoLocation(
        query="Delhi",
        resolved_name="Delhi",
        city="Delhi",
        country_code="IN",
        coordinates=Coordinates(latitude=28.61, longitude=77.21),
        source="test",
    )

    def timeout_handler(_req: httpx2.Request) -> httpx2.Response:
        raise httpx2.ReadTimeout("timed out")

    def rate_limit_handler(_req: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(429, json={"error": "too many requests"})

    def auth_handler(_req: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(403, json={"error": "forbidden"})

    def bad_json_handler(_req: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(200, content=b"<html>not-json</html>")

    async def run_with(handler, provider_cls):
        async with _mock_client(handler) as client:
            return await provider_cls(client, api_key="k").fetch_observations(loc)

    with pytest.raises(ProviderTimeoutError):
        asyncio.run(run_with(timeout_handler, CpcbDataGovProvider))
    with pytest.raises(ProviderRateLimitError):
        asyncio.run(run_with(rate_limit_handler, CpcbDataGovProvider))
    with pytest.raises(ProviderAuthError):
        asyncio.run(run_with(auth_handler, OpenAqV3Provider))
    with pytest.raises(ProviderMalformedResponseError):
        asyncio.run(run_with(bad_json_handler, CpcbDataGovProvider))


def test_environmental_service_refreshes_cached_freshness_without_mutation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Cached ground observations and forecasts recompute staleness cleanly as time passes."""
    import app.services.environmental as env_module
    from app.providers.base import ForecastProvider, GeocodingProvider, GroundObservationProvider
    from app.schemas.environmental import (
        ForecastBundle,
        FreshnessMetadata,
        HourlyForecastPointNormalized,
        PollutantMeasurement,
        StationObservationBundle,
        WeatherSnapshot,
    )
    from app.services.environmental import EnvironmentalDataService

    t0 = datetime(2026, 11, 29, 10, 0, tzinfo=timezone.utc)
    obs_at = t0 - timedelta(minutes=10)
    current_clock = t0

    class _ClockDatetime:
        @staticmethod
        def now(_tz=None):
            return current_clock

    monkeypatch.setattr(env_module, "datetime", _ClockDatetime)

    loc = GeoLocation(
        query="Indiranagar, Bengaluru",
        resolved_name="Bengaluru",
        city="Bengaluru",
        country_code="IN",
        coordinates=Coordinates(latitude=12.9716, longitude=77.5946),
        source="test-geo",
    )

    class _StubGeo(GeocodingProvider):
        source_name = "test-geo"

        async def geocode(self, query: str) -> GeoLocation | None:
            return loc

    class _StubGround(GroundObservationProvider):
        source_name = "test-cpcb"

        def __init__(self) -> None:
            self.calls = 0

        async def fetch_observations(self, location: GeoLocation) -> StationObservationBundle:
            self.calls += 1
            return StationObservationBundle(
                status="available",
                classification="measured",
                source="test-cpcb",
                source_attribution="Test CPCB",
                city="Bengaluru",
                pollutants={
                    "pm2_5": PollutantMeasurement(
                        pollutant="pm2_5",
                        raw_parameter="PM2.5",
                        value=55.0,
                        unit="µg/m³",
                        observed_at=obs_at,
                        age_minutes=10,
                        is_stale=False,
                        classification="measured",
                    )
                },
                freshness=FreshnessMetadata(
                    observed_at=obs_at,
                    retrieved_at=t0,
                    age_minutes=10,
                    is_stale=False,
                    stale_threshold_minutes=60,
                ),
            )

    class _StubForecast(ForecastProvider):
        source_name = "test-om"

        def __init__(self) -> None:
            self.calls = 0

        async def fetch_forecast(self, location: GeoLocation) -> ForecastBundle:
            self.calls += 1
            return ForecastBundle(
                status="available",
                classification="forecast",
                source="test-om",
                source_attribution="Test OM",
                coordinates=location.coordinates,
                current_pollutants={
                    "pm2_5": PollutantMeasurement(
                        pollutant="pm2_5",
                        raw_parameter="PM2.5",
                        value=42.0,
                        unit="µg/m³",
                        observed_at=obs_at,
                        age_minutes=10,
                        is_stale=False,
                        classification="forecast",
                    )
                },
                current_weather=WeatherSnapshot(temperature_c=24.0),
                hourly=[
                    HourlyForecastPointNormalized(
                        timestamp=t0 + timedelta(hours=1),
                        pollutants={
                            "pm2_5": PollutantMeasurement(
                                pollutant="pm2_5",
                                raw_parameter="PM2.5",
                                value=40.0,
                                unit="µg/m³",
                                observed_at=obs_at,
                                age_minutes=10,
                                is_stale=False,
                                classification="forecast",
                            )
                        },
                    )
                ],
                freshness=FreshnessMetadata(
                    observed_at=obs_at,
                    retrieved_at=t0,
                    age_minutes=10,
                    is_stale=False,
                    stale_threshold_minutes=90,
                ),
            )

    ground = _StubGround()
    forecast = _StubForecast()
    service = EnvironmentalDataService(
        geocoder=_StubGeo(),
        forecast_provider=forecast,
        ground_providers=[ground],
        observation_stale_minutes=60,
        forecast_stale_minutes=90,
        observation_cache_ttl_seconds=600,
        forecast_cache_ttl_seconds=600,
    )

    snap_fresh = asyncio.run(service.get_snapshot(location_query="Indiranagar, Bengaluru"))
    assert ground.calls == 1
    assert forecast.calls == 1
    assert snap_fresh.ground_observation.status == "available"
    assert snap_fresh.ground_observation.freshness.is_stale is False
    assert snap_fresh.forecast.status == "available"

    # Advance past both stale thresholds while cache entries stay within TTL
    current_clock = t0 + timedelta(minutes=120)
    snap_stale = asyncio.run(service.get_snapshot(location_query="Indiranagar, Bengaluru"))
    assert ground.calls == 1
    assert forecast.calls == 1
    assert snap_stale.ground_observation.status == "stale"
    assert snap_stale.ground_observation.freshness.is_stale is True
    assert snap_stale.ground_observation.stale_pollutants == ["pm2_5"]
    assert snap_stale.ground_observation.freshness.age_minutes == 130
    assert snap_stale.forecast.status == "stale"
    assert snap_stale.forecast.freshness.is_stale is True
    assert snap_stale.forecast.current_pollutants["pm2_5"].is_stale is True
    assert snap_stale.forecast.hourly[0].pollutants["pm2_5"].is_stale is True
    # Original snapshot returned on first call was never mutated
    assert snap_fresh.ground_observation.status == "available"
    assert snap_fresh.forecast.status == "available"


def test_environmental_service_separates_ground_cache_by_locality() -> None:
    """Nearby localities sharing city and rounded coords get distinct ground-cache keys."""
    from app.providers.base import ForecastProvider, GeocodingProvider, GroundObservationProvider
    from app.schemas.environmental import ForecastBundle, FreshnessMetadata, StationObservationBundle
    from app.services.environmental import EnvironmentalDataService

    now = datetime(2026, 11, 29, 10, 0, tzinfo=timezone.utc)

    class _Geo(GeocodingProvider):
        source_name = "geo"

        async def geocode(self, query: str) -> GeoLocation | None:
            return GeoLocation(
                query=query,
                resolved_name="Bengaluru",
                city="Bengaluru",
                country_code="IN",
                coordinates=Coordinates(latitude=12.9711, longitude=77.5941),
                source="geo",
            )

    class _Ground(GroundObservationProvider):
        source_name = "cpcb"

        def __init__(self) -> None:
            self.queries: list[str] = []

        async def fetch_observations(self, location: GeoLocation) -> StationObservationBundle:
            self.queries.append(location.query)
            return StationObservationBundle(
                status="available",
                classification="measured",
                source="cpcb",
                source_attribution="CPCB",
                station_name=f"Station for {location.query}",
                freshness=FreshnessMetadata(
                    observed_at=now, retrieved_at=now, age_minutes=0, is_stale=False, stale_threshold_minutes=120
                ),
            )

    class _Fc(ForecastProvider):
        source_name = "om"

        async def fetch_forecast(self, location: GeoLocation) -> ForecastBundle:
            return ForecastBundle(
                status="available",
                classification="forecast",
                source="om",
                source_attribution="OM",
                coordinates=location.coordinates,
                freshness=FreshnessMetadata(
                    observed_at=now, retrieved_at=now, age_minutes=0, is_stale=False, stale_threshold_minutes=180
                ),
            )

    ground = _Ground()
    svc = EnvironmentalDataService(
        geocoder=_Geo(),
        forecast_provider=_Fc(),
        ground_providers=[ground],
        observation_cache_ttl_seconds=300,
    )

    s1 = asyncio.run(svc.get_snapshot(location_query="Indiranagar, Bengaluru"))
    s2 = asyncio.run(svc.get_snapshot(location_query="Koramangala, Bengaluru"))
    assert ground.queries == ["Indiranagar, Bengaluru", "Koramangala, Bengaluru"]
    assert s1.ground_observation.station_name == "Station for Indiranagar, Bengaluru"
    assert s2.ground_observation.station_name == "Station for Koramangala, Bengaluru"


def test_environmental_service_coalesces_concurrent_cache_misses() -> None:
    """Concurrent cold-cache requests for the same key share one provider invocation."""
    from app.providers.base import ForecastProvider, GeocodingProvider, GroundObservationProvider
    from app.schemas.environmental import ForecastBundle, FreshnessMetadata, StationObservationBundle
    from app.services.cache import TTLCache
    from app.services.environmental import EnvironmentalDataService

    now = datetime(2026, 11, 29, 10, 0, tzinfo=timezone.utc)

    class _SlowGeo(GeocodingProvider):
        source_name = "geo"

        def __init__(self) -> None:
            self.calls = 0

        async def geocode(self, query: str) -> GeoLocation | None:
            self.calls += 1
            await asyncio.sleep(0.04)
            return GeoLocation(
                query=query,
                resolved_name="Delhi",
                city="Delhi",
                country_code="IN",
                coordinates=Coordinates(latitude=28.61, longitude=77.21),
                source="geo",
            )

    class _SlowGround(GroundObservationProvider):
        source_name = "cpcb"

        def __init__(self) -> None:
            self.calls = 0

        async def fetch_observations(self, location: GeoLocation) -> StationObservationBundle:
            self.calls += 1
            await asyncio.sleep(0.04)
            return StationObservationBundle(
                status="available",
                classification="measured",
                source="cpcb",
                source_attribution="CPCB",
                station_name="RK Puram",
                freshness=FreshnessMetadata(
                    observed_at=now, retrieved_at=now, age_minutes=0, is_stale=False, stale_threshold_minutes=120
                ),
            )

    class _SlowFc(ForecastProvider):
        source_name = "om"

        def __init__(self) -> None:
            self.calls = 0

        async def fetch_forecast(self, location: GeoLocation) -> ForecastBundle:
            self.calls += 1
            await asyncio.sleep(0.04)
            return ForecastBundle(
                status="available",
                classification="forecast",
                source="om",
                source_attribution="OM",
                coordinates=location.coordinates,
                freshness=FreshnessMetadata(
                    observed_at=now, retrieved_at=now, age_minutes=0, is_stale=False, stale_threshold_minutes=180
                ),
            )

    geo, ground, fc = _SlowGeo(), _SlowGround(), _SlowFc()
    svc = EnvironmentalDataService(
        geocoder=geo,
        forecast_provider=fc,
        ground_providers=[ground],
        geocode_cache_ttl_seconds=300,
        observation_cache_ttl_seconds=300,
        forecast_cache_ttl_seconds=300,
    )

    async def run_all():
        return await asyncio.gather(*(svc.get_snapshot(location_query="Delhi") for _ in range(5)))

    snapshots = asyncio.run(run_all())
    assert len(snapshots) == 5
    assert geo.calls == 1
    assert ground.calls == 1
    assert fc.calls == 1

    # Verify TTLCache(0) increments misses safely
    disabled_cache: TTLCache[str] = TTLCache(ttl_seconds=0)
    disabled_cache.set("k", "v")
    assert disabled_cache.get("k") is None
    assert disabled_cache.get("k") is None
    assert disabled_cache.misses == 2
