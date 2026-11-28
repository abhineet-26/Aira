from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.aqi import IndianNaqiResult
from app.schemas.decision import HouseholdContextInput, RecommendationItem


def _strip_optional_text(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


def _strip_required_text(value: object) -> object:
    if isinstance(value, str):
        return value.strip()
    return value


class ConversationTurn(BaseModel):
    """Bounded prior conversation turn supplied by the client for conversational continuity."""

    sender: Literal["user", "aira"]
    text: str = Field(..., min_length=1, max_length=400)

    @field_validator("text", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return _strip_required_text(value)


class AskAiraRequest(BaseModel):
    """Request contract for the Ask Aira grounded air-quality assistant endpoint."""

    query: str = Field(..., min_length=1, max_length=500)
    location: str | None = Field(default=None, min_length=1, max_length=120)
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)
    household_id: str | None = Field(default=None, max_length=64)
    household_summary: str | None = Field(default=None, max_length=200)
    household_context: HouseholdContextInput | None = None
    history: list[ConversationTurn] = Field(default_factory=list, max_length=6)

    @field_validator("query", mode="before")
    @classmethod
    def strip_query(cls, value: object) -> object:
        return _strip_required_text(value)

    @field_validator("location")
    @classmethod
    def strip_location(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("household_summary", mode="before")
    @classmethod
    def strip_household_summary(cls, value: object) -> object:
        return _strip_optional_text(value)

    @model_validator(mode="after")
    def validate_location_target(self) -> "AskAiraRequest":
        has_coords = self.latitude is not None or self.longitude is not None
        if has_coords and (self.latitude is None or self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        if self.location is None and not has_coords:
            raise ValueError("Provide either a location query or both latitude and longitude.")
        return self


class GeminiStructuredExplanation(BaseModel):
    """Bounded JSON structure returned by the Gemini Interactions model."""

    answer: str = Field(..., min_length=1, max_length=1200)
    secondary_note: str | None = Field(default=None, max_length=500)
    highlighted_recommendation_ids: list[str] = Field(default_factory=list, max_length=5)

    @field_validator("answer", mode="before")
    @classmethod
    def strip_answer(cls, value: object) -> object:
        return _strip_required_text(value)

    @field_validator("secondary_note", mode="before")
    @classmethod
    def strip_secondary_note(cls, value: object) -> object:
        return _strip_optional_text(value)

    @field_validator("highlighted_recommendation_ids", mode="before")
    @classmethod
    def clean_highlighted_ids(cls, value: object) -> object:
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        return value


class AssistantActionCard(BaseModel):
    """Deterministic action card surfaced alongside the assistant's explanation."""

    id: str
    eyebrow: str
    badge: str
    title: str
    description: str
    footer_left: str
    tone: Literal["secondary", "tertiary"]
    action_kind: Literal["park-alert", "purifier-boost", "info"]
    recommendation_id: str | None = None


class AskAiraResponse(BaseModel):
    """Grounded assistant response preserving authoritative NAQI and Phase 4 recommendations."""

    answer: str
    secondary_note: str | None = None
    source_attribution: str
    mode: Literal["gemini_grounded", "deterministic_fallback"]
    fallback_reason: str | None = None
    model_used: str | None = None
    authoritative_naqi: IndianNaqiResult
    authoritative_recommendations: list[RecommendationItem]
    cards: list[AssistantActionCard] = Field(default_factory=list)
    safety_disclaimers: list[str]
    generated_at: datetime
