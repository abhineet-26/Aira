from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.aqi import AirQualityInterpretationResponse, NaqiCategory, OverallNaqiStatus
from app.schemas.environmental import (
    AvailabilityStatus,
    DataClassification,
    EnvironmentalSnapshot,
    GeoLocation,
)

RecommendationGoal = Literal["exposure_protection", "emissions_reduction"]
RecommendationCategory = Literal[
    "outdoor_activity",
    "ventilation_indoor",
    "air_purifier",
    "source_reduction",
    "cooking_cleaning",
    "commuting_routines",
    "low_cost_protection",
    "sustainable_emissions",
]
PriorityLevel = Literal["critical", "high", "medium", "low"]
EffortLevel = Literal["minimal", "low", "moderate", "high"]
CostTier = Literal["free", "low_cost", "moderate", "equipment_required"]
ConfidenceLevel = Literal["high", "medium", "low"]
EvidenceBasis = Literal[
    "measured_naqi",
    "measured_station_snapshot",
    "measured_indoor",
    "forecast_model",
    "weather_context",
    "household_context",
    "general_precaution",
]
HouseholdBudgetTier = Literal["free", "low_cost", "flexible"]
HomeType = Literal["apartment", "independent_house", "shared_housing", "other"]
CommuteMode = Literal[
    "car_or_cab",
    "two_wheeler",
    "public_transit",
    "walk_or_cycle",
    "work_from_home",
    "mixed",
]
SuppressionReasonType = Literal[
    "duplicate_group",
    "conflict_resolution",
    "infeasible_for_household",
    "missing_evidence",
    "excluded_by_preference",
    "max_limit",
]


def _validate_optional_tz_aware(value: datetime | None, field_name: str) -> datetime | None:
    if value is not None and (value.tzinfo is None or value.utcoffset() is None):
        raise ValueError(f"{field_name} must be timezone-aware (explicit offset or UTC).")
    return value


DEFAULT_INDOOR_STALE_MINUTES = 60
DEFAULT_INDOOR_FUTURE_SKEW_MINUTES = 5


class IndoorObservationInput(BaseModel):
    """User-supplied room-level indoor air quality observation with explicit provenance.

    Note on `is_stale`: retained only as an additional exclusion signal (`is_stale=True`
    excludes the reading). `is_stale=False` is never trusted as proof of recency; actual
    freshness is evaluated from `observed_at` against the engine's `evaluated_at` timestamp.
    """

    zone_name: str = Field(..., min_length=1, max_length=64)
    pm2_5: float | None = Field(default=None, ge=0.0, le=5000.0)
    pm10: float | None = Field(default=None, ge=0.0, le=5000.0)
    unit: str = Field(default="µg/m³", min_length=1, max_length=16)
    classification: DataClassification = "unavailable"
    observed_at: datetime | None = None
    is_stale: bool | None = None

    @field_validator("zone_name", "unit")
    @classmethod
    def strip_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank.")
        return cleaned

    @field_validator("observed_at")
    @classmethod
    def validate_observed_at_tz(cls, value: datetime | None) -> datetime | None:
        return _validate_optional_tz_aware(value, "indoor_observations.observed_at")


class HouseholdContextInput(BaseModel):
    """Voluntary household context preserving explicit distinction between unknown (None) and false.

    Collects practical living and sensitivity preferences without clinical diagnoses,
    medical histories, or direct personal identifiers.
    """

    occupants_count: int | None = Field(default=None, ge=1, le=30)
    has_children: bool | None = None
    has_older_adults: bool | None = None
    respiratory_sensitivity: bool | None = None
    home_type: HomeType | None = None
    has_hepa_purifier: bool | None = None
    has_kitchen_exhaust: bool | None = None
    supports_cross_ventilation: bool | None = None
    budget_tier: HouseholdBudgetTier | None = None
    commute_mode: CommuteMode | None = None
    outdoor_exercise_planned: bool | None = None
    outdoor_window_preference: Literal["morning", "midday", "evening", "flexible"] | None = None
    uses_solid_fuel_or_incense: bool | None = None
    masks_available: bool | None = None
    indoor_observations: list[IndoorObservationInput] = Field(default_factory=list, max_length=10)
    excluded_categories: list[RecommendationCategory] = Field(default_factory=list, max_length=8)
    practical_constraints: list[str] = Field(default_factory=list, max_length=10)


class RecommendationRequest(BaseModel):
    """API request combining location target with voluntary household context."""

    location: str | None = Field(default=None, min_length=1, max_length=120)
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)
    household: HouseholdContextInput = Field(default_factory=HouseholdContextInput)
    max_recommendations: int = Field(default=10, ge=0, le=20)
    include_general_precaution_when_unavailable: bool = True

    @field_validator("location")
    @classmethod
    def strip_location(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_location_target(self) -> "RecommendationRequest":
        has_coords = self.latitude is not None or self.longitude is not None
        if has_coords and (self.latitude is None or self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        if self.location is None and not has_coords:
            raise ValueError("Provide either a location query or both latitude and longitude.")
        return self


class DecisionEngineInput(BaseModel):
    """Pure in-memory domain input for deterministic rule evaluation without I/O or LLMs."""

    snapshot: EnvironmentalSnapshot
    interpretation: AirQualityInterpretationResponse
    household: HouseholdContextInput = Field(default_factory=HouseholdContextInput)
    max_recommendations: int = Field(default=10, ge=0, le=20)
    include_general_precaution_when_unavailable: bool = True
    evaluated_at: datetime | None = None
    indoor_stale_minutes: int = Field(default=DEFAULT_INDOOR_STALE_MINUTES, ge=1, le=1440)
    indoor_future_skew_minutes: int = Field(default=DEFAULT_INDOOR_FUTURE_SKEW_MINUTES, ge=0, le=60)

    @field_validator("evaluated_at")
    @classmethod
    def validate_evaluated_at_tz(cls, value: datetime | None) -> datetime | None:
        return _validate_optional_tz_aware(value, "evaluated_at")


class EvidenceCitation(BaseModel):
    """Explicit attribution linking a recommendation to measured, forecast, or household facts."""

    basis: EvidenceBasis
    classification: DataClassification
    source: str | None = None
    summary: str
    observed_at: datetime | None = None
    is_stale: bool | None = None


class PrioritizationScore(BaseModel):
    """Transparent deterministic breakdown governing ordering and tie-breaking."""

    priority_level: PriorityLevel
    priority_rank: int = Field(..., ge=1)
    severity_score: int
    relevance_score: int
    feasibility_score: int
    total_score: int
    rule_id: str


class RecommendationItem(BaseModel):
    """Explainable, goal-separated recommendation derived strictly from deterministic rules."""

    id: str
    rule_version: str
    goal_type: RecommendationGoal
    category: RecommendationCategory
    title: str
    description: str
    reason: str
    supporting_evidence: list[EvidenceCitation]
    applicable_conditions: list[str]
    required_household_context: list[str]
    priority: PriorityLevel
    priority_order: int = Field(..., ge=1)
    effort: EffortLevel
    cost_classification: CostTier
    confidence: ConfidenceLevel
    evidence_bases: list[EvidenceBasis]
    limitations: list[str]
    prerequisites: list[str]
    prioritization: PrioritizationScore


class SuppressedRuleNote(BaseModel):
    """Audit note recording why a candidate rule was not emitted."""

    rule_id: str
    suppression_type: SuppressionReasonType
    reason: str


class EvidenceConflict(BaseModel):
    """Explicit record of disagreement between independent environmental streams."""

    topic: str
    measured_summary: str
    forecast_summary: str
    resolution: str


class HouseholdContextSummary(BaseModel):
    """Explicit breakdown of supplied, explicitly false, and unknown household inputs."""

    provided_fields: list[str] = Field(default_factory=list)
    explicit_false_fields: list[str] = Field(default_factory=list)
    unknown_fields: list[str] = Field(default_factory=list)
    indoor_zones_count: int = 0
    fresh_measured_indoor_zones: int = 0
    stale_measured_indoor_zones: int = 0
    estimated_indoor_zones: int = 0
    unavailable_or_invalid_indoor_zones: int = 0


class EvidenceAssessment(BaseModel):
    """Consolidated assessment of environmental evidence quality, staleness, and conflicts."""

    naqi_status: OverallNaqiStatus
    naqi_value: int | None = None
    naqi_category: NaqiCategory | None = None
    measured_station_status: AvailabilityStatus
    measured_freshness_status: Literal["fresh", "stale", "mixed", "unverified", "unavailable"]
    measured_source: str | None = None
    measured_observed_at: datetime | None = None
    forecast_status: AvailabilityStatus
    forecast_bundle_freshness_status: Literal["fresh", "stale", "unavailable"]
    forecast_pollutant_freshness_status: Literal[
        "fresh", "stale", "mixed", "unverified", "unavailable"
    ]
    forecast_source: str | None = None
    forecast_observed_at: datetime | None = None
    forecast_is_indian_naqi: Literal[False] = False
    indoor_status: Literal[
        "fresh_measured", "stale_measured", "estimated", "mixed", "unavailable"
    ]
    indoor_max_age_minutes: int = DEFAULT_INDOOR_STALE_MINUTES
    indoor_future_skew_minutes: int = DEFAULT_INDOOR_FUTURE_SKEW_MINUTES
    household_context: HouseholdContextSummary
    conflicts: list[EvidenceConflict] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class RecommendationResponse(BaseModel):
    """Versioned API contract for Phase 4 deterministic personalized recommendations."""

    engine_version: str
    rule_catalogue_version: str
    location: GeoLocation | None = None
    evidence: EvidenceAssessment
    recommendations: list[RecommendationItem] = Field(default_factory=list)
    exposure_protection_count: int = 0
    emissions_reduction_count: int = 0
    suppressed_rules: list[SuppressedRuleNote] = Field(default_factory=list)
    empty_reason: str | None = None
    safety_disclaimers: list[str] = Field(default_factory=list)
    evaluated_at: datetime
