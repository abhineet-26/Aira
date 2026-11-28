from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.environmental import (
    AvailabilityStatus,
    DataClassification,
    ForecastModelIndex,
    FreshnessMetadata,
    GeoLocation,
    WeatherSnapshot,
)

NaqiCategory = Literal[
    "Good",
    "Satisfactory",
    "Moderate",
    "Poor",
    "Very Poor",
    "Severe",
]

PollutantInterpretationStatus = Literal[
    "valid",
    "missing",
    "stale",
    "unverified_freshness",
    "invalid_value",
    "invalid_unit",
    "invalid_averaging_period",
    "insufficient_data",
    "unverified_coverage",
    "ineligible_source",
    "invalid_fallback_pollutant",
    "mismatched_station",
    "invalid_timestamp",
    "incompatible_window",
]

OverallNaqiStatus = Literal["valid", "insufficient_data", "unavailable"]


class NaqiPollutantInput(BaseModel):
    """Explicit input record for deterministic Indian NAQI sub-index calculation."""

    pollutant: str
    value: float | None = None
    unit: str = "unknown"
    classification: DataClassification = "unavailable"
    averaging_period_hours: int | None = None
    valid_hours_count: int | None = None
    observed_at: datetime | None = None
    window_start: datetime | None = None
    window_end: datetime | None = None
    is_stale: bool | None = None
    coverage_verified: bool = False
    source: str | None = None
    station_id: str | None = None
    fallback_reading: "NaqiPollutantInput | None" = None


class PollutantObservationMetadata(BaseModel):
    """Preserved provenance, truncation, averaging, and coverage metadata."""

    source: str | None = None
    station_id: str | None = None
    classification: DataClassification
    raw_value: float | None = None
    truncated_value: float | None = None
    unit: str = "unknown"
    averaging_period_hours: int | None = None
    valid_hours_count: int | None = None
    observed_at: datetime | None = None
    window_start: datetime | None = None
    window_end: datetime | None = None
    is_stale: bool | None = None
    coverage_verified: bool = False


class PollutantSubIndexResult(BaseModel):
    """Interpretation outcome for a single pollutant (independent of overall NAQI)."""

    pollutant: str
    status: PollutantInterpretationStatus
    classification: DataClassification
    raw_concentration: float | None = None
    concentration: float | None = None
    truncation_precision: str | None = None
    unit: str = "unknown"
    required_unit: str | None = None
    averaging_period_hours: int | None = None
    required_averaging_hours: int | None = None
    valid_hours_count: int | None = None
    observed_at: datetime | None = None
    source: str | None = None
    station_id: str | None = None
    sub_index: int | None = None
    raw_sub_index: float | None = None
    category: NaqiCategory | None = None
    exceeds_severe_threshold: bool = False
    fallback_used: bool = False
    fallback_reason: str | None = None
    primary_metadata: PollutantObservationMetadata | None = None
    fallback_metadata: PollutantObservationMetadata | None = None
    reason: str | None = None


class IndianNaqiResult(BaseModel):
    """Official Indian CPCB National AQI output derived strictly from verified measured data."""

    status: OverallNaqiStatus
    classification: Literal["measured", "unavailable"]
    aqi: int | None = None
    category: NaqiCategory | None = None
    exceeds_severe_threshold: bool = False
    dominant_pollutant: str | None = None
    dominant_pollutants: list[str] = Field(default_factory=list)
    valid_pollutant_count: int = 0
    has_required_particulate: bool = False
    pollutant_results: dict[str, PollutantSubIndexResult] = Field(default_factory=dict)
    reason: str | None = None
    methodology_notes: list[str] = Field(default_factory=list)


class ForecastContextSummary(BaseModel):
    """Model-derived forecast interpretation kept strictly separate from Indian NAQI."""

    status: AvailabilityStatus
    classification: Literal["forecast", "unavailable"]
    source: str
    source_attribution: str
    pm2_5_ugm3: float | None = None
    pm10_ugm3: float | None = None
    model_indices: list[ForecastModelIndex] = Field(default_factory=list)
    weather: WeatherSnapshot | None = None
    freshness: FreshnessMetadata
    note: str


class AirQualityInterpretationResponse(BaseModel):
    """Combined Phase 3 interpretation separating measured Indian NAQI from forecasts."""

    location: GeoLocation | None = None
    indian_naqi: IndianNaqiResult
    ground_station_status: AvailabilityStatus
    ground_station_source: str
    ground_station_name: str | None = None
    ground_freshness: FreshnessMetadata
    forecast_context: ForecastContextSummary
    warnings: list[str] = Field(default_factory=list)
    evaluated_at: datetime


NaqiPollutantInput.model_rebuild()
