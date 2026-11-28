from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.core.errors import AppError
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


_ALLOWED_NON_PRODUCTION_ENVS = ("development", "test")


def _require_non_production_household_access(request: Request) -> None:
    """Fail closed unless explicit development or test settings are active."""
    settings = getattr(request.app.state, "settings", None)
    env = getattr(settings, "env", None)
    if env not in _ALLOWED_NON_PRODUCTION_ENVS:
        raise AppError(
            code="household_disabled_in_production",
            message=(
                "Unauthenticated household endpoints require explicit development or test "
                "configuration and are disabled in production or unconfigured runtimes until "
                "user authentication and per-household ownership authorization are implemented."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )


router = APIRouter(
    prefix="/household",
    tags=["household"],
    dependencies=[Depends(_require_non_production_household_access)],
)
_service = HouseholdService()


@router.post(
    "/profiles",
    response_model=HouseholdProfileResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a voluntary household air-quality profile",
)
def create_household_profile(
    payload: HouseholdCreateRequest,
    db: Session = Depends(get_db),
) -> HouseholdProfileResponse:
    record = _service.create_household(db, payload)
    return HouseholdProfileResponse.model_validate(record)


@router.get(
    "/profiles",
    response_model=list[HouseholdProfileResponse],
    summary="List saved household profiles in the current workspace",
)
def list_household_profiles(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> list[HouseholdProfileResponse]:
    records = _service.list_households(db, limit=limit, offset=offset)
    return [HouseholdProfileResponse.model_validate(record) for record in records]


@router.get(
    "/profiles/{household_id}",
    response_model=HouseholdProfileResponse,
    summary="Fetch a household profile by ID",
)
def get_household_profile(
    household_id: str,
    db: Session = Depends(get_db),
) -> HouseholdProfileResponse:
    record = _service.get_household(db, household_id)
    return HouseholdProfileResponse.model_validate(record)


@router.patch(
    "/profiles/{household_id}",
    response_model=HouseholdProfileResponse,
    summary="Partially update a household profile while preserving False vs null",
)
def patch_household_profile(
    household_id: str,
    payload: HouseholdPatchRequest,
    db: Session = Depends(get_db),
) -> HouseholdProfileResponse:
    record = _service.update_household(db, household_id, payload)
    return HouseholdProfileResponse.model_validate(record)


@router.delete(
    "/profiles/{household_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a household profile and cascade child records",
)
def delete_household_profile(
    household_id: str,
    db: Session = Depends(get_db),
) -> Response:
    _service.delete_household(db, household_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/profiles/{household_id}/members",
    response_model=HouseholdMemberResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a non-clinical member profile to a household",
)
def add_household_member(
    household_id: str,
    payload: HouseholdMemberCreateRequest,
    db: Session = Depends(get_db),
) -> HouseholdMemberResponse:
    member = _service.add_member(db, household_id, payload)
    return HouseholdMemberResponse.model_validate(member)


@router.delete(
    "/profiles/{household_id}/members/{member_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a member from a household",
)
def delete_household_member(
    household_id: str,
    member_id: str,
    db: Session = Depends(get_db),
) -> Response:
    _service.delete_member(db, household_id, member_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/profiles/{household_id}/indoor-observations",
    response_model=IndoorObservationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Record a room-level indoor air-quality observation",
)
def add_indoor_observation(
    household_id: str,
    payload: IndoorObservationCreateRequest,
    db: Session = Depends(get_db),
) -> IndoorObservationResponse:
    observation = _service.add_indoor_observation(db, household_id, payload)
    return IndoorObservationResponse.model_validate(observation)


@router.get(
    "/profiles/{household_id}/indoor-observations",
    response_model=list[IndoorObservationResponse],
    summary="List indoor observations for a household",
)
def list_indoor_observations(
    household_id: str,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> list[IndoorObservationResponse]:
    observations = _service.list_indoor_observations(
        db,
        household_id,
        limit=limit,
        offset=offset,
    )
    return [IndoorObservationResponse.model_validate(obs) for obs in observations]


@router.delete(
    "/profiles/{household_id}/indoor-observations/{observation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an indoor observation from a household",
)
def delete_indoor_observation(
    household_id: str,
    observation_id: str,
    db: Session = Depends(get_db),
) -> Response:
    _service.delete_indoor_observation(db, household_id, observation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
