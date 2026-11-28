from datetime import datetime
import math
import re
from typing import Any, Literal
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

IMPACT_SCHEMA_VERSION = "phase7-v1"
IMPACT_METHOD_VERSION = "phase7-v1.0.0"

ActionDomain = Literal["exposure_protection", "emissions_reduction"]
ImpactEventType = Literal[
    "indoor_source_control",
    "clean_window_shift",
    "mask_or_route_protection",
    "commute_mode_shift",
    "idling_avoidance",
]
QuantificationStatus = Literal["quantified", "qualitative", "unquantified"]

IndoorActionKind = Literal[
    "ran_hepa_purifier",
    "used_kitchen_exhaust",
    "closed_windows_high_aqi",
    "avoided_incense_or_solid_fuel",
    "wet_mopped_dust",
]
WindowShiftKind = Literal[
    "shifted_outdoor_exercise",
    "shifted_errands_or_commute",
    "opened_windows_clean_hour",
    "rescheduled_outdoor_play",
]
ProtectionMeasureKind = Literal[
    "wore_n95_or_kn95_mask",
    "chose_lower_traffic_route",
    "combined_mask_and_route",
]
CommuteReplacementMode = Literal[
    "walk",
    "cycle",
    "suburban_rail",
    "metro_mrts",
    "bus_city",
    "carpool",
]
DisplacedVehicleMode = Literal[
    "small_petrol_car",
    "petrol_hatchback",
    "diesel_hatchback",
    "petrol_sedan",
    "diesel_sedan",
    "petrol_suv",
    "diesel_suv",
    "two_wheeler_scooter",
    "two_wheeler_motorcycle",
    "auto_rickshaw_petrol",
    "auto_rickshaw_cng",
    "unspecified",
]
IdlingContextKind = Literal[
    "traffic_signal_engine_off",
    "pickup_wait_engine_off",
    "parking_ac_idle_avoided",
]
ClientContextTag = Literal[
    "recommendation_card",
    "quick_log",
    "commute_check",
    "morning_routine",
    "evening_routine",
    "high_aqi_alert",
]
ReceiptPeriod = Literal["today", "week", "all"]

EVENT_DOMAIN_MAP: dict[ImpactEventType, ActionDomain] = {
    "indoor_source_control": "exposure_protection",
    "clean_window_shift": "exposure_protection",
    "mask_or_route_protection": "exposure_protection",
    "commute_mode_shift": "emissions_reduction",
    "idling_avoidance": "emissions_reduction",
}

DEFAULT_IMPACT_OWNERSHIP_NOTICE = (
    "Single-workspace unauthenticated access: impact receipts stored in this backend instance "
    "belong to this local workspace without user authentication, tenant isolation, or "
    "community/global aggregation."
)
DEFAULT_IMPACT_PRIVACY_NOTICE = (
    "Data minimization policy: only allowlisted action categories, durations, trip distances, "
    "and timezone-aligned timestamps are stored. Free-text notes, addresses, and medical/health "
    "claims are neither collected nor inferred."
)
DEFAULT_CLAIM_GUARDRAILS = (
    "Confirmed action receipt only. Exposure-protection actions do not claim CO2 reductions, "
    "emissions-reduction actions do not claim personal inhaled PM2.5 dose reductions or "
    "clinical health outcomes, and no individual action claims neighborhood or citywide AQI improvement."
)

_IDEMPOTENCY_KEY_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")


def validate_iana_timezone(value: str) -> str:
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 64:
        raise ValueError("timezone must be a valid IANA timezone identifier (1..64 chars).")
    try:
        ZoneInfo(cleaned)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError(f"Unknown IANA timezone '{cleaned}'.") from exc
    return cleaned


def validate_tz_aware_datetime(value: datetime, field_name: str) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{field_name} must be timezone-aware (explicit offset or UTC).")
    return value


class ImpactEventCreateRequest(BaseModel):
    """Strict allowlisted request payload for recording a user-confirmed completed action."""

    model_config = ConfigDict(extra="forbid")

    confirmed_completed: Literal[True]
    event_type: ImpactEventType
    action_domain: ActionDomain | None = None
    occurred_at: datetime
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=64)
    household_id: str | None = Field(default=None, min_length=36, max_length=36)
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=128)
    client_context_tag: ClientContextTag | None = None

    indoor_action_kind: IndoorActionKind | None = None
    window_shift_kind: WindowShiftKind | None = None
    shifted_minutes: int | None = Field(default=None, ge=5, le=720)
    protection_measure: ProtectionMeasureKind | None = None
    replacement_mode: CommuteReplacementMode | None = None
    displaced_mode: DisplacedVehicleMode | None = None
    distance_km: float | None = Field(default=None, gt=0.0, le=500.0)
    idling_context: IdlingContextKind | None = None
    duration_minutes: int | None = Field(default=None, ge=1, le=1440)

    @field_validator("occurred_at")
    @classmethod
    def check_occurred_at_tz(cls, value: datetime) -> datetime:
        return validate_tz_aware_datetime(value, "occurred_at")

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, value: str) -> str:
        return validate_iana_timezone(value)

    @field_validator("household_id")
    @classmethod
    def check_household_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            return str(uuid.UUID(value.strip()))
        except ValueError as exc:
            raise ValueError("household_id must be a valid UUID string.") from exc

    @field_validator("idempotency_key")
    @classmethod
    def check_idempotency_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not _IDEMPOTENCY_KEY_PATTERN.fullmatch(cleaned):
            raise ValueError(
                "idempotency_key must be 8..128 characters matching ^[A-Za-z0-9._:-]+$."
            )
        return cleaned

    @field_validator("distance_km")
    @classmethod
    def check_distance_finite(cls, value: float | None) -> float | None:
        if value is not None and not math.isfinite(value):
            raise ValueError("distance_km must be a finite number.")
        return value

    @model_validator(mode="after")
    def validate_event_domain_and_fields(self) -> "ImpactEventCreateRequest":
        expected_domain = EVENT_DOMAIN_MAP[self.event_type]
        if self.action_domain is None:
            self.action_domain = expected_domain
        elif self.action_domain != expected_domain:
            raise ValueError(
                f"event_type '{self.event_type}' belongs to action_domain '{expected_domain}', "
                f"got '{self.action_domain}'."
            )

        if self.event_type == "indoor_source_control":
            if self.indoor_action_kind is None:
                raise ValueError("indoor_action_kind is required for indoor_source_control.")
            self._forbid_fields(
                (
                    "window_shift_kind",
                    "shifted_minutes",
                    "protection_measure",
                    "replacement_mode",
                    "displaced_mode",
                    "distance_km",
                    "idling_context",
                )
            )
        elif self.event_type == "clean_window_shift":
            if self.window_shift_kind is None:
                raise ValueError("window_shift_kind is required for clean_window_shift.")
            if self.shifted_minutes is None:
                raise ValueError("shifted_minutes is required for clean_window_shift.")
            self._forbid_fields(
                (
                    "indoor_action_kind",
                    "protection_measure",
                    "replacement_mode",
                    "displaced_mode",
                    "distance_km",
                    "idling_context",
                    "duration_minutes",
                )
            )
        elif self.event_type == "mask_or_route_protection":
            if self.protection_measure is None:
                raise ValueError("protection_measure is required for mask_or_route_protection.")
            self._forbid_fields(
                (
                    "indoor_action_kind",
                    "window_shift_kind",
                    "shifted_minutes",
                    "replacement_mode",
                    "displaced_mode",
                    "distance_km",
                    "idling_context",
                )
            )
        elif self.event_type == "commute_mode_shift":
            if self.replacement_mode is None:
                raise ValueError("replacement_mode is required for commute_mode_shift.")
            if self.displaced_mode is None:
                self.displaced_mode = "unspecified"
            self._forbid_fields(
                (
                    "indoor_action_kind",
                    "window_shift_kind",
                    "shifted_minutes",
                    "protection_measure",
                    "idling_context",
                    "duration_minutes",
                )
            )
        elif self.event_type == "idling_avoidance":
            if self.idling_context is None:
                raise ValueError("idling_context is required for idling_avoidance.")
            if self.displaced_mode is None:
                self.displaced_mode = "unspecified"
            self._forbid_fields(
                (
                    "indoor_action_kind",
                    "window_shift_kind",
                    "shifted_minutes",
                    "protection_measure",
                    "replacement_mode",
                    "distance_km",
                )
            )
        return self

    def _forbid_fields(self, field_names: tuple[str, ...]) -> None:
        unexpected = [name for name in field_names if getattr(self, name) is not None]
        if unexpected:
            raise ValueError(
                f"Fields {', '.join(unexpected)} are not valid for event_type '{self.event_type}'."
            )

    def to_structured_inputs(self) -> dict[str, Any]:
        """Return canonical allowlisted user-reported inputs."""
        inputs: dict[str, Any] = {
            "client_context_tag": self.client_context_tag,
        }
        if self.event_type == "indoor_source_control":
            inputs["indoor_action_kind"] = self.indoor_action_kind
            inputs["duration_minutes"] = self.duration_minutes
        elif self.event_type == "clean_window_shift":
            inputs["window_shift_kind"] = self.window_shift_kind
            inputs["shifted_minutes"] = self.shifted_minutes
        elif self.event_type == "mask_or_route_protection":
            inputs["protection_measure"] = self.protection_measure
            inputs["duration_minutes"] = self.duration_minutes
        elif self.event_type == "commute_mode_shift":
            inputs["replacement_mode"] = self.replacement_mode
            inputs["displaced_mode"] = self.displaced_mode or "unspecified"
            inputs["distance_km"] = self.distance_km
        elif self.event_type == "idling_avoidance":
            inputs["idling_context"] = self.idling_context
            inputs["displaced_mode"] = self.displaced_mode or "unspecified"
            inputs["duration_minutes"] = self.duration_minutes
        return {key: value for key, value in inputs.items() if value is not None}


class FactorProvenanceResponse(BaseModel):
    """Authoritative source metadata for each emission factor or unquantified boundary."""

    factor_id: str
    role: Literal["displaced_mode", "replacement_mode", "unavailable"]
    value: float | None
    unit: str | None
    source_title: str
    publisher: str
    version: str
    geography: str
    reference_year: str
    gas_boundary: str
    limitations: str


class ImpactUserFactsResponse(BaseModel):
    """User-reported facts preserved separately from derived estimates."""

    input_provenance: Literal["user_reported"] = "user_reported"
    confirmed_completed: Literal[True] = True
    occurred_at: datetime
    event_timezone: str
    local_date: str
    structured_inputs: dict[str, Any]


class ImpactDerivedEstimatesResponse(BaseModel):
    """Derived calculation outputs, formula, method version, and honest unavailable reasons."""

    quantification_status: QuantificationStatus
    avoided_emissions_kg_co2: float | None
    avoided_emissions_unit: Literal["kg CO₂"] | None
    hours_shifted: float | None
    hours_shifted_unit: Literal["hours"] | None
    formula: str
    method_version: str
    unavailable_reason: str | None
    assumptions: list[str]
    scope_boundary_notice: str


class ImpactReceiptResponse(BaseModel):
    """Versioned confirmed-action receipt with strict separation of facts, estimates, and provenance."""

    schema_version: str = IMPACT_SCHEMA_VERSION
    id: str
    household_id: str | None
    idempotency_key: str | None
    idempotent_replay: bool = False
    event_type: ImpactEventType
    action_domain: ActionDomain
    confirmed_completed: Literal[True] = True
    occurred_at: datetime
    recorded_at: datetime
    event_timezone: str
    local_date: str
    quantification_status: QuantificationStatus
    avoided_emissions_kg_co2: float | None
    hours_shifted: float | None
    factor_id: str | None
    method_version: str
    user_facts: ImpactUserFactsResponse
    derived_estimates: ImpactDerivedEstimatesResponse
    unavailable_fields: list[str]
    factor_provenance: list[FactorProvenanceResponse]
    claim_guardrails: str = DEFAULT_CLAIM_GUARDRAILS


class ImpactPeriodTotalsResponse(BaseModel):
    """Aggregated totals keeping exposure-protection counts, shifted hours, and CO2 separate."""

    total_confirmed_actions: int
    exposure_protection_count: int
    emissions_reduction_count: int
    hours_shifted: float
    hours_shifted_unit: Literal["hours"] = "hours"
    quantified_emissions_events_count: int
    unquantified_events_count: int
    unquantified_emissions_events_count: int
    quantified_avoided_emissions_kg_co2: float | None
    avoided_emissions_unit: Literal["kg CO₂"] = "kg CO₂"
    method_version: str = IMPACT_METHOD_VERSION


class ImpactReceiptsListResponse(BaseModel):
    """Period-filtered receipts list and separated domain totals."""

    schema_version: str = IMPACT_SCHEMA_VERSION
    period: ReceiptPeriod
    timezone: str
    as_of: datetime
    window_start_local_date: str | None
    window_end_local_date: str | None
    total_matching_items: int
    items: list[ImpactReceiptResponse]
    totals: ImpactPeriodTotalsResponse
    claim_guardrails: str = DEFAULT_CLAIM_GUARDRAILS
    ownership_notice: str = DEFAULT_IMPACT_OWNERSHIP_NOTICE
    privacy_notice: str = DEFAULT_IMPACT_PRIVACY_NOTICE


class ImpactRhythmDayBucketResponse(BaseModel):
    """Single timezone-aligned local calendar day bucket."""

    date: str
    total_confirmed_actions: int
    exposure_protection_count: int
    emissions_reduction_count: int
    hours_shifted: float
    quantified_emissions_events_count: int
    unquantified_events_count: int
    avoided_emissions_kg_co2: float | None


class ImpactRhythmResponse(BaseModel):
    """Multi-day timezone-aligned rhythm summary with separated domain totals."""

    schema_version: str = IMPACT_SCHEMA_VERSION
    days: int
    timezone: str
    as_of: datetime
    window_start_local_date: str
    window_end_local_date: str
    buckets: list[ImpactRhythmDayBucketResponse]
    totals: ImpactPeriodTotalsResponse
    claim_guardrails: str = DEFAULT_CLAIM_GUARDRAILS
    ownership_notice: str = DEFAULT_IMPACT_OWNERSHIP_NOTICE
    privacy_notice: str = DEFAULT_IMPACT_PRIVACY_NOTICE
