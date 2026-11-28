import asyncio
from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.errors import AppError
from app.main import create_app
from app.providers.base import ProviderRateLimitError, ProviderTimeoutError
from app.schemas.environmental import (
    Coordinates,
    ForecastBundle,
    ForecastModelIndex,
    FreshnessMetadata,
    GeoLocation,
    PollutantMeasurement,
    StationObservationBundle,
)
from app.services.cache import TTLCache
from app.services.environmental import EnvironmentalDataService


class _StubGeocoder:
    def __init__(self, result: GeoLocation | None = None, exc: Exception | None = None) -> None:
        self.calls = 0
        self._result = result
        self._exc = exc

    async def geocode(self, _query: str) -> GeoLocation | None:
        self.calls += 1
        if self._exc:
            raise self._exc
        return self._result


class _StubForecast:
    def __init__(self, bundle: ForecastBundle | None = None, exc: Exception | None = None) -> None:
        self.calls = 0
        self._bundle = bundle
        self._exc = exc

    async def fetch_forecast(self, _location: GeoLocation) -> ForecastBundle:
        self.calls += 1
        if self._exc:
            raise self._exc
        assert self._bundle is not None
        return self._bundle


class _StubGround:
    def __init__(
        self,
        source_name: str,
        bundle: StationObservationBundle | None = None,
        exc: Exception | None = None,
    ) -> None:
        self.source_name = source_name
        self.calls = 0
        self._bundle = bundle
        self._exc = exc

    async def fetch_observations(self, _location: GeoLocation) -> StationObservationBundle:
        self.calls += 1
        if self._exc:
            raise self._exc
        assert self._bundle is not None
        return self._bundle


def _sample_location() -> GeoLocation:
    return GeoLocation(
        query="Koramangala, Bengaluru",
        resolved_name="Bengaluru",
        city="Bengaluru",
        country_code="IN",
        timezone="Asia/Kolkata",
        coordinates=Coordinates(latitude=12.9716, longitude=77.5946),
        source="stub_geo",
    )


def _sample_forecast() -> ForecastBundle:
    now = datetime.now(timezone.utc)
    return ForecastBundle(
        status="available",
        classification="forecast",
        source="open_meteo",
        source_attribution="Open-Meteo Model",
        coordinates=Coordinates(latitude=12.9716, longitude=77.5946),
        timezone="Asia/Kolkata",
        current_pollutants={
            "pm2_5": PollutantMeasurement(
                pollutant="pm2_5",
                raw_parameter="pm2_5",
                value=42.0,
                unit="µg/m³",
                observed_at=now,
                classification="forecast",
            )
        },
        current_model_indices=[
            ForecastModelIndex(index_system="us_aqi", value=117.0, is_indian_naqi=False)
        ],
        freshness=FreshnessMetadata(
            observed_at=now, retrieved_at=now, age_minutes=0.0, is_stale=False, stale_threshold_minutes=180
        ),
    )


def test_ttl_cache_respects_expiry_and_eviction() -> None:
    now = 100.0
    cache: TTLCache[str] = TTLCache(ttl_seconds=60, max_entries=2, clock=lambda: now)
    cache.set("a", "1")
    cache.set("b", "2")
    assert cache.get("a") == "1"
    cache.set("c", "3")  # evicts "b" because "a" was touched
    assert cache.get("b") is None
    assert cache.get("c") == "3"

    now += 61.0
    assert cache.get("a") is None
    assert cache.hits == 2


def test_environmental_service_caches_and_falls_back_cleanly() -> None:
    now = datetime.now(timezone.utc)
    loc = _sample_location()
    geo = _StubGeocoder(result=loc)
    forecast = _StubForecast(bundle=_sample_forecast())
    cpcb_timeout = _StubGround("cpcb_data_gov_in", exc=ProviderTimeoutError("cpcb_data_gov_in", "timeout"))
    openaq_ok = _StubGround(
        "openaq_v3",
        bundle=StationObservationBundle(
            status="available",
            classification="measured",
            source="openaq_v3",
            source_attribution="CPCB via OpenAQ v3",
            station_name="Silk Board",
            pollutants={
                "pm2_5": PollutantMeasurement(
                    pollutant="pm2_5",
                    raw_parameter="pm25",
                    value=64.0,
                    unit="µg/m³",
                    observed_at=now,
                    classification="measured",
                )
            },
            missing_pollutants=["pm10"],
            freshness=FreshnessMetadata(
                observed_at=now, retrieved_at=now, age_minutes=5.0, is_stale=False, stale_threshold_minutes=120
            ),
        ),
    )

    service = EnvironmentalDataService(
        geocoder=geo,
        forecast_provider=forecast,
        ground_providers=[cpcb_timeout, openaq_ok],
    )

    first = asyncio.run(service.get_snapshot(location_query="Koramangala, Bengaluru"))
    second = asyncio.run(service.get_snapshot(location_query="Koramangala, Bengaluru"))

    assert geo.calls == 1
    assert forecast.calls == 1
    assert cpcb_timeout.calls == 1
    assert openaq_ok.calls == 1
    assert first.ground_observation.source == "openaq_v3"
    assert second.ground_observation.station_name == "Silk Board"
    assert any("Missing ground-station pollutants" in w for w in first.warnings)


def test_environmental_service_never_substitutes_forecast_when_all_stations_fail() -> None:
    geo = _StubGeocoder(result=_sample_location())
    forecast = _StubForecast(bundle=_sample_forecast())
    cpcb = _StubGround("cpcb_data_gov_in", exc=ProviderRateLimitError("cpcb_data_gov_in", "429"))
    service = EnvironmentalDataService(
        geocoder=geo,
        forecast_provider=forecast,
        ground_providers=[cpcb],
    )

    snap = asyncio.run(service.get_snapshot(location_query="Koramangala, Bengaluru"))
    assert snap.ground_observation.classification == "unavailable"
    assert snap.ground_observation.status == "unavailable"
    assert snap.ground_observation.pollutants == {}
    assert snap.forecast.classification == "forecast"
    assert any("Forecast values must not be treated as measured CPCB AQI" in w for w in snap.warnings)


def test_environmental_service_raises_404_when_location_unknown() -> None:
    service = EnvironmentalDataService(
        geocoder=_StubGeocoder(result=None),
        forecast_provider=_StubForecast(bundle=_sample_forecast()),
        ground_providers=[],
    )
    try:
        asyncio.run(service.get_snapshot(location_query="NowhereNonexistentCityXYZ"))
        raise AssertionError("Expected AppError for unknown location")
    except AppError as exc:
        assert exc.status_code == 404
        assert exc.code == "location_not_found"


def test_snapshot_endpoint_integrates_with_fastapi_and_reports_unconfigured_stations(
    tmp_path,
) -> None:
    settings = Settings(
        env="test",
        log_level="WARNING",
        database_url=f"sqlite:///{tmp_path / 'env_api.db'}",
        _env_file=None,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        # Swap app.state.environmental_service with deterministic stubbed service
        app.state.environmental_service = EnvironmentalDataService(
            geocoder=_StubGeocoder(result=_sample_location()),
            forecast_provider=_StubForecast(bundle=_sample_forecast()),
            ground_providers=[
                _StubGround(
                    "cpcb_data_gov_in",
                    bundle=StationObservationBundle(
                        status="unconfigured",
                        classification="unavailable",
                        source="cpcb_data_gov_in",
                        source_attribution="CPCB via data.gov.in",
                        freshness=FreshnessMetadata(
                            observed_at=None,
                            retrieved_at=datetime.now(timezone.utc),
                            age_minutes=None,
                            is_stale=True,
                            stale_threshold_minutes=120,
                        ),
                        status_reason="DATA_GOV_IN_API_KEY is not configured.",
                    ),
                )
            ],
        )

        res = client.get("/api/v1/environmental/snapshot", params={"location": "Bengaluru"})
        assert res.status_code == 200
        body = res.json()
        assert body["location"]["city"] == "Bengaluru"
        assert body["ground_observation"]["status"] == "unconfigured"
        assert body["ground_observation"]["classification"] == "unavailable"
        assert body["forecast"]["classification"] == "forecast"
        assert body["forecast"]["current_model_indices"][0]["is_indian_naqi"] is False

        bad = client.get("/api/v1/environmental/snapshot")
        assert bad.status_code == 400
        assert bad.json()["code"] == "invalid_location"
