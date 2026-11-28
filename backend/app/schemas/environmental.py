from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

DataClassification = Literal["measured", "forecast", "estimate", "unavailable"]
AvailabilityStatus = Literal["available", "stale", "unavailable", "unconfigured"]


class Coordinates(BaseModel):
    """Geographic WGS-84 coordinates."""

    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    elevation_m: float | None = None


class GeoLocation(BaseModel):
    """Normalized location resolved via geocoding."""

    query: str
    resolved_name: str
    city: str | None = None
    state: str | None = None
    country: str | None = None
    country_code: str | None = None
    timezone: str = "UTC"
    coordinates: Coordinates
    source: str


class PollutantMeasurement(BaseModel):
    """Single pollutant reading or forecast point preserving original unit and timestamp."""

    pollutant: str
    raw_parameter: str
    value: float | None = None
    unit: str
    min_value: float | None = None
    max_value: float | None = None
    observed_at: datetime | None = None
    age_minutes: float | None = None
    is_stale: bool | None = None
    classification: DataClassification


class FreshnessMetadata(BaseModel):
    """Observation/model timestamp, retrieval timestamp, and staleness state."""

    observed_at: datetime | None = None
    retrieved_at: datetime
    age_minutes: float | None = None
    is_stale: bool = False
    stale_threshold_minutes: int


class StationObservationBundle(BaseModel):
    """Normalized ground-station observations (never populated from model forecasts)."""

    status: AvailabilityStatus
    classification: Literal["measured", "unavailable"]
    source: str
    source_attribution: str
    license_note: str | None = None
    station_id: str | None = None
    station_name: str | None = None
    city: str | None = None
    state: str | None = None
    coordinates: Coordinates | None = None
    distance_km: float | None = None
    pollutants: dict[str, PollutantMeasurement] = Field(default_factory=dict)
    missing_pollutants: list[str] = Field(default_factory=list)
    stale_pollutants: list[str] = Field(default_factory=list)
    freshness: FreshnessMetadata
    status_reason: str | None = None


class ForecastModelIndex(BaseModel):
    """Model-derived index (EAQI or US AQI), explicitly never labeled as Indian CPCB NAQI."""

    index_system: Literal["european_aqi", "us_aqi"]
    value: float | None = None
    unit: str = "index"
    is_indian_naqi: Literal[False] = False


class WeatherSnapshot(BaseModel):
    """Normalized meteorological metrics preserving units."""

    temperature_c: float | None = None
    temperature_unit: str = "°C"
    humidity_pct: float | None = None
    humidity_unit: str = "%"
    wind_speed_kmh: float | None = None
    wind_speed_unit: str = "km/h"
    wind_direction_deg: float | None = None
    wind_direction_unit: str = "°"
    boundary_layer_height_m: float | None = None
    boundary_layer_height_unit: str = "m"


class HourlyForecastPointNormalized(BaseModel):
    """Single hourly model forecast record combining pollutants, model indices, and weather."""

    timestamp: datetime
    classification: Literal["forecast"] = "forecast"
    pollutants: dict[str, PollutantMeasurement] = Field(default_factory=dict)
    model_indices: list[ForecastModelIndex] = Field(default_factory=list)
    weather: WeatherSnapshot = Field(default_factory=WeatherSnapshot)


class ForecastBundle(BaseModel):
    """Normalized atmospheric forecast payload (explicitly separate from measured stations)."""

    status: AvailabilityStatus
    classification: Literal["forecast", "unavailable"]
    source: str
    source_attribution: str
    coordinates: Coordinates | None = None
    timezone: str = "UTC"
    current_pollutants: dict[str, PollutantMeasurement] = Field(default_factory=dict)
    current_model_indices: list[ForecastModelIndex] = Field(default_factory=list)
    current_weather: WeatherSnapshot | None = None
    hourly: list[HourlyForecastPointNormalized] = Field(default_factory=list)
    freshness: FreshnessMetadata
    status_reason: str | None = None


class EnvironmentalSnapshot(BaseModel):
    """Combined raw-normalized environmental snapshot across ground stations and forecasts."""

    location: GeoLocation | None = None
    ground_observation: StationObservationBundle
    forecast: ForecastBundle
    warnings: list[str] = Field(default_factory=list)
    retrieved_at: datetime
