from datetime import datetime
import math
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.decision import (
    CommuteMode,
    HomeType,
    HouseholdBudgetTier,
    RecommendationCategory,
)
from app.schemas.environmental import DataClassification

MemberRoleGroup = Literal["adult", "child", "older_adult"]
MemberSensitivityLevel = Literal["standard", "moderate", "high"]
OutdoorWindowPreference = Literal["morning", "midday", "evening", "flexible"]

HOUSEHOLD_SCHEMA_VERSION = "phase5-v1"

DEFAULT_OWNERSHIP_NOTICE = (
    "Authenticated single-owner isolation: household profiles, members, and observations belong "
    "strictly to the owning authenticated user account (shared household ACLs are disabled in v1)."
)
DEFAULT_PRIVACY_NOTICE = (
    "Data minimization policy: store only voluntary air-quality living context, non-clinical "
    "sensitivity preferences, and optional room readings. Medical diagnoses are not collected, "
    "and neighborhood sharing remains disabled unless explicitly opted in."
)


def _validate_optional_tz_aware(value: datetime | None, field_name: str) -> datetime | None:
    if value is not None and (value.tzinfo is None or value.utcoffset() is None):
        raise ValueError(f"{field_name} must be timezone-aware (explicit offset or UTC).")
    return value


def _clean_optional_text(value: str | None, max_length: int) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Field cannot be blank.")
    if len(cleaned) > max_length:
        raise ValueError(f"Field cannot exceed {max_length} characters.")
    return cleaned


def _clean_required_text(value: str, max_length: int) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Field cannot be blank.")
    if len(cleaned) > max_length:
        raise ValueError(f"Field cannot exceed {max_length} characters.")
    return cleaned


def _clean_string_list(values: list[str] | None, *, max_item_length: int) -> list[str] | None:
    if values is None:
        return None
    cleaned_items: list[str] = []
    seen: set[str] = set()
    for item in values:
        cleaned = item.strip()
        if not cleaned:
            raise ValueError("List entries cannot be blank.")
        if len(cleaned) > max_item_length:
            raise ValueError(f"List entry cannot exceed {max_item_length} characters.")
        key = cleaned.lower()
        if key not in seen:
            seen.add(key)
            cleaned_items.append(cleaned)
    return cleaned_items


def _validate_finite_concentration(value: float | None) -> float | None:
    if value is not None and not math.isfinite(value):
        raise ValueError("Particulate concentration must be a finite number.")
    return value


class HouseholdCreateRequest(BaseModel):
    """Versioned request payload for creating a voluntary household air-quality profile."""

    model_config = ConfigDict(extra="forbid")

    household_label: str | None = Field(default=None, min_length=1, max_length=80)
    location_query: str | None = Field(default=None, min_length=1, max_length=120)
    city_short: str | None = Field(default=None, min_length=1, max_length=64)
    home_type: HomeType | None = None
    occupants_count: int | None = Field(default=None, ge=1, le=30)

    has_children: bool | None = None
    has_older_adults: bool | None = None
    respiratory_sensitivity: bool | None = None
    has_hepa_purifier: bool | None = None
    has_kitchen_exhaust: bool | None = None
    supports_cross_ventilation: bool | None = None
    uses_solid_fuel_or_incense: bool | None = None
    masks_available: bool | None = None

    budget_tier: HouseholdBudgetTier | None = None
    commute_mode: CommuteMode | None = None
    outdoor_exercise_planned: bool | None = None
    outdoor_window_preference: OutdoorWindowPreference | None = None

    sensitivity_tags: list[str] = Field(default_factory=list, max_length=12)
    routine_tags: list[str] = Field(default_factory=list, max_length=12)
    equipment_tags: list[str] = Field(default_factory=list, max_length=12)
    excluded_categories: list[RecommendationCategory] = Field(default_factory=list, max_length=8)
    practical_constraints: list[str] = Field(default_factory=list, max_length=10)

    share_aggregate_circle: bool = False
    alerts_enabled: bool = True
    onboarding_completed: bool = False

    @field_validator("household_label")
    @classmethod
    def validate_household_label(cls, value: str | None) -> str | None:
        return _clean_optional_text(value, 80)

    @field_validator("location_query")
    @classmethod
    def validate_location_query(cls, value: str | None) -> str | None:
        return _clean_optional_text(value, 120)

    @field_validator("city_short")
    @classmethod
    def validate_city_short(cls, value: str | None) -> str | None:
        return _clean_optional_text(value, 64)

    @field_validator("sensitivity_tags", "routine_tags", "equipment_tags")
    @classmethod
    def validate_short_tags(cls, value: list[str]) -> list[str]:
        return _clean_string_list(value, max_item_length=48) or []

    @field_validator("practical_constraints")
    @classmethod
    def validate_practical_constraints(cls, value: list[str]) -> list[str]:
        return _clean_string_list(value, max_item_length=80) or []

    @field_validator("excluded_categories")
    @classmethod
    def deduplicate_excluded_categories(
        cls, value: list[RecommendationCategory]
    ) -> list[RecommendationCategory]:
        return list(dict.fromkeys(value))


class HouseholdPatchRequest(BaseModel):
    """Partial update schema distinguishing omitted fields from explicit False and explicit null."""

    model_config = ConfigDict(extra="forbid")

    household_label: str | None = Field(default=None, min_length=1, max_length=80)
    location_query: str | None = Field(default=None, min_length=1, max_length=120)
    city_short: str | None = Field(default=None, min_length=1, max_length=64)
    home_type: HomeType | None = None
    occupants_count: int | None = Field(default=None, ge=1, le=30)

    has_children: bool | None = None
    has_older_adults: bool | None = None
    respiratory_sensitivity: bool | None = None
    has_hepa_purifier: bool | None = None
    has_kitchen_exhaust: bool | None = None
    supports_cross_ventilation: bool | None = None
    uses_solid_fuel_or_incense: bool | None = None
    masks_available: bool | None = None

    budget_tier: HouseholdBudgetTier | None = None
    commute_mode: CommuteMode | None = None
    outdoor_exercise_planned: bool | None = None
    outdoor_window_preference: OutdoorWindowPreference | None = None

    sensitivity_tags: list[str] | None = Field(default=None, max_length=12)
    routine_tags: list[str] | None = Field(default=None, max_length=12)
    equipment_tags: list[str] | None = Field(default=None, max_length=12)
    excluded_categories: list[RecommendationCategory] | None = Field(default=None, max_length=8)
    practical_constraints: list[str] | None = Field(default=None, max_length=10)

    share_aggregate_circle: bool | None = None
    alerts_enabled: bool | None = None
    onboarding_completed: bool | None = None

    @field_validator("household_label")
    @classmethod
    def validate_household_label(cls, value: str | None) -> str | None:
        return _clean_optional_text(value, 80)

    @field_validator("location_query")
    @classmethod
    def validate_location_query(cls, value: str | None) -> str | None:
        return _clean_optional_text(value, 120)

    @field_validator("city_short")
    @classmethod
    def validate_city_short(cls, value: str | None) -> str | None:
        return _clean_optional_text(value, 64)

    @field_validator("sensitivity_tags", "routine_tags", "equipment_tags")
    @classmethod
    def validate_short_tags(cls, value: list[str] | None) -> list[str] | None:
        return _clean_string_list(value, max_item_length=48)

    @field_validator("practical_constraints")
    @classmethod
    def validate_practical_constraints(cls, value: list[str] | None) -> list[str] | None:
        return _clean_string_list(value, max_item_length=80)

    @field_validator("excluded_categories")
    @classmethod
    def deduplicate_excluded_categories(
        cls, value: list[RecommendationCategory] | None
    ) -> list[RecommendationCategory] | None:
        if value is None:
            return None
        return list(dict.fromkeys(value))

    @model_validator(mode="after")
    def reject_null_on_required_fields(self) -> "HouseholdPatchRequest":
        non_nullable_fields = (
            "sensitivity_tags",
            "routine_tags",
            "equipment_tags",
            "excluded_categories",
            "practical_constraints",
            "share_aggregate_circle",
            "alerts_enabled",
            "onboarding_completed",
        )
        for field_name in non_nullable_fields:
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null.")
        return self

    def to_patch_dict(self) -> dict[str, Any]:
        """Return only fields explicitly supplied in the PATCH payload."""
        return {field_name: getattr(self, field_name) for field_name in self.model_fields_set}


class HouseholdMemberCreateRequest(BaseModel):
    """Voluntary non-clinical household member summary."""

    model_config = ConfigDict(extra="forbid")

    display_name: str = Field(..., min_length=1, max_length=64)
    role_group: MemberRoleGroup
    sensitivity_level: MemberSensitivityLevel = "standard"
    sensitivity_tags: list[str] = Field(default_factory=list, max_length=12)

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str) -> str:
        return _clean_required_text(value, 64)

    @field_validator("sensitivity_tags")
    @classmethod
    def validate_sensitivity_tags(cls, value: list[str]) -> list[str]:
        return _clean_string_list(value, max_item_length=48) or []


class HouseholdMemberResponse(BaseModel):
    """Persisted household member representation."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    household_id: str
    display_name: str
    role_group: MemberRoleGroup
    sensitivity_level: MemberSensitivityLevel
    sensitivity_tags: list[str]
    created_at: datetime
    updated_at: datetime


class IndoorObservationCreateRequest(BaseModel):
    """Voluntary room-level indoor air-quality reading with explicit provenance."""

    model_config = ConfigDict(extra="forbid")

    zone_name: str = Field(..., min_length=1, max_length=64)
    pm2_5: float | None = Field(default=None, ge=0.0, le=5000.0)
    pm10: float | None = Field(default=None, ge=0.0, le=5000.0)
    unit: str = Field(default="µg/m³", min_length=1, max_length=16)
    classification: DataClassification = "unavailable"
    observed_at: datetime | None = None
    is_stale: bool | None = None

    @field_validator("zone_name")
    @classmethod
    def validate_zone_name(cls, value: str) -> str:
        return _clean_required_text(value, 64)

    @field_validator("unit")
    @classmethod
    def validate_unit(cls, value: str) -> str:
        return _clean_required_text(value, 16)

    @field_validator("pm2_5", "pm10")
    @classmethod
    def validate_concentrations(cls, value: float | None) -> float | None:
        return _validate_finite_concentration(value)

    @field_validator("observed_at")
    @classmethod
    def validate_observed_at_tz(cls, value: datetime | None) -> datetime | None:
        return _validate_optional_tz_aware(value, "observed_at")


class IndoorObservationResponse(BaseModel):
    """Persisted room-level indoor observation with provenance metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    household_id: str
    zone_name: str
    pm2_5: float | None
    pm10: float | None
    unit: str
    classification: DataClassification
    observed_at: datetime | None
    is_stale: bool | None
    created_at: datetime


class HouseholdProfileResponse(BaseModel):
    """Versioned household profile API response with honest ownership and privacy notices."""

    model_config = ConfigDict(from_attributes=True)

    schema_version: str = HOUSEHOLD_SCHEMA_VERSION
    id: str
    household_label: str | None
    location_query: str | None
    city_short: str | None
    home_type: HomeType | None
    occupants_count: int | None

    has_children: bool | None
    has_older_adults: bool | None
    respiratory_sensitivity: bool | None
    has_hepa_purifier: bool | None
    has_kitchen_exhaust: bool | None
    supports_cross_ventilation: bool | None
    uses_solid_fuel_or_incense: bool | None
    masks_available: bool | None

    budget_tier: HouseholdBudgetTier | None
    commute_mode: CommuteMode | None
    outdoor_exercise_planned: bool | None
    outdoor_window_preference: OutdoorWindowPreference | None

    sensitivity_tags: list[str]
    routine_tags: list[str]
    equipment_tags: list[str]
    excluded_categories: list[RecommendationCategory]
    practical_constraints: list[str]

    share_aggregate_circle: bool
    alerts_enabled: bool
    onboarding_completed: bool

    members: list[HouseholdMemberResponse] = Field(default_factory=list)
    indoor_observations: list[IndoorObservationResponse] = Field(default_factory=list)

    ownership_notice: str = DEFAULT_OWNERSHIP_NOTICE
    privacy_notice: str = DEFAULT_PRIVACY_NOTICE

    created_at: datetime
    updated_at: datetime
