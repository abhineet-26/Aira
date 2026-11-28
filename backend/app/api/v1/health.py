from datetime import datetime, timezone

from fastapi import APIRouter, Request, Response, status

from app.core.config import Settings
from app.db.session import check_db_ready
from app.schemas.common import HealthResponse, ReadinessChecks, ReadinessResponse

router = APIRouter(tags=["system"])


@router.get("/health", response_model=HealthResponse, summary="Service liveness check")
def health_check(request: Request) -> HealthResponse:
    """Return process liveness metadata without external I/O."""
    settings: Settings = request.app.state.settings
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.env,
        timestamp=datetime.now(timezone.utc),
    )


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    responses={status.HTTP_503_SERVICE_UNAVAILABLE: {"model": ReadinessResponse}},
    summary="Service readiness check",
)
def readiness_check(request: Request, response: Response) -> ReadinessResponse:
    """Verify downstream database readiness before accepting dependent traffic."""
    db_ok = check_db_ready(request.app.state.db_engine)
    if not db_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return ReadinessResponse(
        status="ready" if db_ok else "degraded",
        checks=ReadinessChecks(database="ok" if db_ok else "unavailable"),
        timestamp=datetime.now(timezone.utc),
    )
