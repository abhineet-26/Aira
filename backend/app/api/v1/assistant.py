from datetime import datetime, timezone
import hmac
from typing import Any

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.api.deps import enforce_assistant_quota_dependency, get_current_user
from app.core.errors import AppError
from app.db.models import UserRecord
from app.db.session import get_db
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
from app.services.household import HouseholdService, to_decision_engine_household

router = APIRouter(prefix="/assistant", tags=["assistant"])

_ALLOWED_NON_PRODUCTION_ENVS = ("development", "test")
_HOUSEHOLD_SERVICE = HouseholdService()


def _require_production_assistant_access(request: Request) -> None:
    """Fail closed against unrestricted anonymous Gemini spend in production or unconfigured runtimes."""
    settings = getattr(request.app.state, "settings", None)
    env = getattr(settings, "env", None)
    if env in _ALLOWED_NON_PRODUCTION_ENVS:
        return

    mode = getattr(settings, "gemini_public_access_mode", "disabled")
    if mode != "upstream_gateway_enforced":
        raise AppError(
            code="assistant_disabled_in_production",
            message=(
                "Unauthenticated Ask Aira Gemini access is disabled in production; place the "
                "endpoint behind an authenticated, rate-limited reverse proxy and configure "
                "AIRA_GEMINI_PUBLIC_ACCESS_MODE='upstream_gateway_enforced' with AIRA_ASSISTANT_GATEWAY_TOKEN."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    configured_secret = getattr(settings, "assistant_gateway_token", None)
    expected_token = configured_secret.get_secret_value().strip() if configured_secret else ""
    provided_token = (request.headers.get("X-Aira-Gateway-Token") or "").strip()
    if not expected_token or not hmac.compare_digest(provided_token, expected_token):
        raise AppError(
            code="assistant_gateway_auth_required",
            message="Valid upstream gateway verification token is required for Ask Aira in production.",
            status_code=status.HTTP_403_FORBIDDEN,
        )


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


def _resolve_owned_household_context(
    db: Session,
    *,
    household_id: str,
    owner_user_id: str,
    explicit_context: Any,
) -> Any:
    owned_profile = _HOUSEHOLD_SERVICE.get_household(
        db,
        household_id,
        owner_user_id=owner_user_id,
    )
    if explicit_context is None:
        return to_decision_engine_household(owned_profile)
    return explicit_context


@router.post(
    "/ask",
    response_model=AskAiraResponse,
    summary="Ask Aira grounded environmental and clean-air assistant",
)
async def post_ask_aira(
    request: Request,
    payload: AskAiraRequest,
    _: None = Depends(_require_production_assistant_access),
    current_user: UserRecord = Depends(enforce_assistant_quota_dependency),
    db: Session = Depends(get_db),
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

    resolved_household_context = payload.household_context
    if payload.household_id:
        resolved_household_context = await run_in_threadpool(
            _resolve_owned_household_context,
            db,
            household_id=payload.household_id,
            owner_user_id=current_user.id,
            explicit_context=resolved_household_context,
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
            household=resolved_household_context or HouseholdContextInput(),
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
