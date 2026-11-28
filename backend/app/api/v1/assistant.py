from datetime import datetime, timezone

from fastapi import APIRouter, Request, status

from app.core.errors import AppError
from app.providers.gemini import DEFAULT_GEMINI_MODEL, GeminiInteractionsProvider
from app.schemas.assistant import AskAiraRequest, AskAiraResponse
from app.schemas.decision import (
    DEFAULT_INDOOR_FUTURE_SKEW_MINUTES,
    DEFAULT_INDOOR_STALE_MINUTES,
    DecisionEngineInput,
    HouseholdContextInput,
)
from app.services.aqi_interpreter import interpret_environmental_snapshot
from app.services.assistant import AssistantService
from app.services.decision_engine import evaluate_recommendations
from app.services.environmental import EnvironmentalDataService

router = APIRouter(prefix="/assistant", tags=["assistant"])


def _resolve_assistant_service(request: Request) -> AssistantService:
    injected = getattr(request.app.state, "assistant_service", None)
    if injected is not None:
        return injected

    settings = getattr(request.app.state, "settings", None)
    http_client = getattr(request.app.state, "http_client", None)
    model_name = getattr(settings, "gemini_model", DEFAULT_GEMINI_MODEL)
    timeout_seconds = getattr(settings, "gemini_timeout_seconds", 12.0)
    max_output_tokens = getattr(settings, "gemini_max_output_tokens", 512)

    gemini_secret = getattr(settings, "gemini_api_key", None)
    api_key = gemini_secret.get_secret_value() if gemini_secret is not None else None

    if http_client is not None and api_key:
        provider = GeminiInteractionsProvider(
            http_client,
            api_key=api_key,
            model=model_name,
            timeout_seconds=timeout_seconds,
            max_output_tokens=max_output_tokens,
        )
        return AssistantService(model_provider=provider, model_name=model_name)

    return AssistantService(model_provider=None, model_name=model_name)


@router.post(
    "/ask",
    response_model=AskAiraResponse,
    summary="Ask Aira grounded environmental and clean-air assistant",
)
async def post_ask_aira(
    request: Request,
    payload: AskAiraRequest,
) -> AskAiraResponse:
    """Answer user air-quality questions grounded strictly in Phase 3 NAQI and Phase 4 rules."""
    environmental_service: EnvironmentalDataService | None = getattr(
        request.app.state, "environmental_service", None
    )
    if environmental_service is None:
        raise AppError(
            code="service_unavailable",
            message="Environmental service is not initialized.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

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

    snapshot = await environmental_service.get_snapshot(
        location_query=payload.location,
        latitude=payload.latitude,
        longitude=payload.longitude,
    )
    interpretation = interpret_environmental_snapshot(snapshot)
    recommendation_response = evaluate_recommendations(
        DecisionEngineInput(
            snapshot=snapshot,
            interpretation=interpretation,
            household=payload.household_context or HouseholdContextInput(),
            evaluated_at=datetime.now(timezone.utc),
            indoor_stale_minutes=indoor_stale_minutes,
            indoor_future_skew_minutes=indoor_skew_minutes,
        )
    )

    assistant_service = _resolve_assistant_service(request)
    return await assistant_service.answer(
        request=payload,
        snapshot=snapshot,
        interpretation=interpretation,
        recommendation_response=recommendation_response,
    )
