from datetime import datetime

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.session import get_db
from app.schemas.impact import (
    ImpactEventCreateRequest,
    ImpactReceiptResponse,
    ImpactReceiptsListResponse,
    ImpactRhythmResponse,
    ReceiptPeriod,
)
from app.services.impact import ImpactService


_ALLOWED_NON_PRODUCTION_ENVS = ("development", "test")


def _require_non_production_impact_access(request: Request) -> None:
    """Fail closed unless explicit development or test settings are active."""
    settings = getattr(request.app.state, "settings", None)
    env = getattr(settings, "env", None)
    if env not in _ALLOWED_NON_PRODUCTION_ENVS:
        raise AppError(
            code="impact_disabled_in_production",
            message=(
                "Unauthenticated impact tracking endpoints require explicit development or test "
                "configuration and are disabled in production or unconfigured runtimes until "
                "user authentication and per-household ownership authorization are implemented."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )


router = APIRouter(
    prefix="/impact",
    tags=["impact"],
    dependencies=[Depends(_require_non_production_impact_access)],
)
_service = ImpactService()


@router.post(
    "/events",
    response_model=ImpactReceiptResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Record a user-confirmed completed air-quality or commute action receipt",
)
def create_impact_event(
    payload: ImpactEventCreateRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> ImpactReceiptResponse:
    receipt, is_replay = _service.record_event(db, payload)
    if is_replay:
        response.status_code = status.HTTP_200_OK
    return receipt


@router.get(
    "/receipts",
    response_model=ImpactReceiptsListResponse,
    summary="List confirmed action receipts and separated domain totals for a period",
)
def list_impact_receipts(
    period: ReceiptPeriod = Query(default="week"),
    tz: str = Query(default="Asia/Kolkata", min_length=1, max_length=64),
    as_of: datetime | None = Query(default=None),
    household_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> ImpactReceiptsListResponse:
    return _service.list_receipts(
        db,
        period=period,
        tz_name=tz,
        as_of=as_of,
        household_id=household_id,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/rhythm",
    response_model=ImpactRhythmResponse,
    summary="Return timezone-aligned daily action rhythm buckets and separated totals",
)
def get_impact_rhythm(
    days: int = Query(default=7, ge=1, le=30),
    tz: str = Query(default="Asia/Kolkata", min_length=1, max_length=64),
    as_of: datetime | None = Query(default=None),
    household_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> ImpactRhythmResponse:
    return _service.get_rhythm(
        db,
        days=days,
        tz_name=tz,
        as_of=as_of,
        household_id=household_id,
    )


@router.delete(
    "/events/{event_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a confirmed action receipt by ID",
)
def delete_impact_event(
    event_id: str,
    db: Session = Depends(get_db),
) -> Response:
    _service.delete_event(db, event_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
