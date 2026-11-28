from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.errors import AppError
from app.db.models import UserRecord
from app.db.session import get_db
from app.schemas.household import (
    HouseholdCreateRequest,
    HouseholdMemberCreateRequest,
    HouseholdMemberResponse,
    HouseholdPatchRequest,
    HouseholdProfileResponse,
    IndoorObservationCreateRequest,
    IndoorObservationResponse,
)
from app.services.household import HouseholdService

_ALLOWED_ENVS = ("development", "test", "production")


def _require_household_access(request: Request) -> None:
    """Fail closed unless explicit settings exist and prod auth is configured."""
    settings = getattr(request.app.state, "settings", None)
    env = getattr(settings, "env", None)
    if settings is None or env not in _ALLOWED_ENVS:
        raise AppError(
            code="household_disabled_in_production",
            message=(
                "Household endpoints require explicit server settings and authenticated "
                "ownership enforcement; unavailable in unconfigured runtimes."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    if env == "production" and not getattr(settings, "is_auth_configured", False):
        raise AppError(
            code="household_disabled_in_production",
            message=(
                "Household endpoints are disabled in production until AIRA_JWT_SECRET "
                "is configured to enforce per-user ownership ACLs."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )


router = APIRouter(
    prefix="/household",
    tags=["household"],
    dependencies=[Depends(_require_household_access)],
)
_service = HouseholdService()


@router.post(
    "/profiles",
    response_model=HouseholdProfileResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a voluntary household air-quality profile owned by the caller",
)
def create_household_profile(
    payload: HouseholdCreateRequest,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HouseholdProfileResponse:
    record = _service.create_household(db, payload, owner_user_id=current_user.id)
    return HouseholdProfileResponse.model_validate(record)


@router.get(
    "/profiles",
    response_model=list[HouseholdProfileResponse],
    summary="List saved household profiles owned by the authenticated user",
)
def list_household_profiles(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[HouseholdProfileResponse]:
    records = _service.list_households(
        db,
        owner_user_id=current_user.id,
        limit=limit,
        offset=offset,
    )
    return [HouseholdProfileResponse.model_validate(record) for record in records]


@router.get(
    "/profiles/{household_id}",
    response_model=HouseholdProfileResponse,
    summary="Fetch an owned household profile by ID",
)
def get_household_profile(
    household_id: str,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HouseholdProfileResponse:
    record = _service.get_household(db, household_id, owner_user_id=current_user.id)
    return HouseholdProfileResponse.model_validate(record)


@router.patch(
    "/profiles/{household_id}",
    response_model=HouseholdProfileResponse,
    summary="Partially update an owned household profile while preserving False vs null",
)
def patch_household_profile(
    household_id: str,
    payload: HouseholdPatchRequest,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HouseholdProfileResponse:
    record = _service.update_household(
        db,
        household_id,
        payload,
        owner_user_id=current_user.id,
    )
    return HouseholdProfileResponse.model_validate(record)


@router.delete(
    "/profiles/{household_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an owned household profile and cascade child records",
)
def delete_household_profile(
    household_id: str,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    _service.delete_household(db, household_id, owner_user_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/profiles/{household_id}/members",
    response_model=HouseholdMemberResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a non-clinical member profile to an owned household",
)
def add_household_member(
    household_id: str,
    payload: HouseholdMemberCreateRequest,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HouseholdMemberResponse:
    member = _service.add_member(
        db,
        household_id,
        payload,
        owner_user_id=current_user.id,
    )
    return HouseholdMemberResponse.model_validate(member)


@router.delete(
    "/profiles/{household_id}/members/{member_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a member from an owned household",
)
def delete_household_member(
    household_id: str,
    member_id: str,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    _service.delete_member(
        db,
        household_id,
        member_id,
        owner_user_id=current_user.id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/profiles/{household_id}/indoor-observations",
    response_model=IndoorObservationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Record a room-level indoor air-quality observation for an owned household",
)
def add_indoor_observation(
    household_id: str,
    payload: IndoorObservationCreateRequest,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> IndoorObservationResponse:
    observation = _service.add_indoor_observation(
        db,
        household_id,
        payload,
        owner_user_id=current_user.id,
    )
    return IndoorObservationResponse.model_validate(observation)


@router.get(
    "/profiles/{household_id}/indoor-observations",
    response_model=list[IndoorObservationResponse],
    summary="List indoor observations for an owned household",
)
def list_indoor_observations(
    household_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[IndoorObservationResponse]:
    observations = _service.list_indoor_observations(
        db,
        household_id,
        owner_user_id=current_user.id,
        limit=limit,
        offset=offset,
    )
    return [IndoorObservationResponse.model_validate(obs) for obs in observations]


@router.delete(
    "/profiles/{household_id}/indoor-observations/{observation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an indoor observation from an owned household",
)
def delete_indoor_observation(
    household_id: str,
    observation_id: str,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    _service.delete_indoor_observation(
        db,
        household_id,
        observation_id,
        owner_user_id=current_user.id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
