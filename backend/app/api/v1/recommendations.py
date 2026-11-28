from datetime import datetime, timezone

from fastapi import APIRouter, Request

from app.schemas.decision import (
    DEFAULT_INDOOR_FUTURE_SKEW_MINUTES,
    DEFAULT_INDOOR_STALE_MINUTES,
    DecisionEngineInput,
    RecommendationRequest,
    RecommendationResponse,
)
from app.services.aqi_interpreter import interpret_environmental_snapshot
from app.services.decision_engine import evaluate_recommendations
from app.services.environmental import EnvironmentalDataService

router = APIRouter(prefix="/recommendations", tags=["recommendations"])


@router.post(
    "",
    response_model=RecommendationResponse,
    summary="Generate deterministic, personalized clean-air recommendations",
)
async def post_recommendations(
    request: Request,
    payload: RecommendationRequest,
) -> RecommendationResponse:
    """Fetch separated measured/forecast context and evaluate deterministic household rules.

    Uses POST so voluntary household sensitivity and indoor observation payloads stay out
    of URL query strings and server access logs.
    """
    service: EnvironmentalDataService = request.app.state.environmental_service
    settings = getattr(request.app.state, "settings", None)
    indoor_stale_minutes = (
        settings.indoor_observation_stale_minutes
        if settings is not None
        else DEFAULT_INDOOR_STALE_MINUTES
    )
    indoor_skew_minutes = (
        settings.indoor_future_clock_skew_minutes
        if settings is not None
        else DEFAULT_INDOOR_FUTURE_SKEW_MINUTES
    )

    snapshot = await service.get_snapshot(
        location_query=payload.location,
        latitude=payload.latitude,
        longitude=payload.longitude,
    )
    interpretation = interpret_environmental_snapshot(snapshot)
    return evaluate_recommendations(
        DecisionEngineInput(
            snapshot=snapshot,
            interpretation=interpretation,
            household=payload.household,
            max_recommendations=payload.max_recommendations,
            include_general_precaution_when_unavailable=(
                payload.include_general_precaution_when_unavailable
            ),
            evaluated_at=datetime.now(timezone.utc),
            indoor_stale_minutes=indoor_stale_minutes,
            indoor_future_skew_minutes=indoor_skew_minutes,
        )
    )
