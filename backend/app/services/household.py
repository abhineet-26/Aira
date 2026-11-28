from datetime import datetime, timezone
import logging

from fastapi import status
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.models import (
    HouseholdMemberRecord,
    HouseholdProfileRecord,
    IndoorObservationRecord,
)
from app.repositories.household import HouseholdRepository
from app.schemas.decision import HouseholdContextInput, IndoorObservationInput
from app.schemas.household import (
    HouseholdCreateRequest,
    HouseholdMemberCreateRequest,
    HouseholdPatchRequest,
    IndoorObservationCreateRequest,
)

logger = logging.getLogger("aira.household")


def _to_utc_aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def to_decision_engine_household(
    profile: HouseholdProfileRecord,
    max_observations: int = 10,
) -> HouseholdContextInput:
    """Pure adapter converting a persisted household ORM record into Phase 4 engine input.

    Preserves explicit ``False`` vs ``None`` (unknown) values, ensures UTC timezone-aware
    ``observed_at`` timestamps, and preserves ``measured``/``estimate``/``forecast``/
    ``unavailable`` classifications without performing any database or network I/O.
    """
    bounded_max = max(0, min(max_observations, 10))
    observations = list(profile.indoor_observations or ())
    observations.sort(
        key=lambda obs: (
            obs.observed_at is not None,
            _to_utc_aware(obs.observed_at) or datetime.min.replace(tzinfo=timezone.utc),
            _to_utc_aware(obs.created_at) or datetime.min.replace(tzinfo=timezone.utc),
        ),
        reverse=True,
    )

    mapped_observations = [
        IndoorObservationInput(
            zone_name=obs.zone_name,
            pm2_5=obs.pm2_5,
            pm10=obs.pm10,
            unit=obs.unit,
            classification=obs.classification,  # type: ignore[arg-type]
            observed_at=_to_utc_aware(obs.observed_at),
            is_stale=obs.is_stale,
        )
        for obs in observations[:bounded_max]
    ]

    members = list(profile.members or ())
    has_children = profile.has_children
    if has_children is None and any(member.role_group == "child" for member in members):
        has_children = True

    has_older_adults = profile.has_older_adults
    if has_older_adults is None and any(member.role_group == "older_adult" for member in members):
        has_older_adults = True

    respiratory_sensitivity = profile.respiratory_sensitivity
    if respiratory_sensitivity is None and any(
        member.sensitivity_level == "high" for member in members
    ):
        respiratory_sensitivity = True

    return HouseholdContextInput(
        occupants_count=profile.occupants_count,
        has_children=has_children,
        has_older_adults=has_older_adults,
        respiratory_sensitivity=respiratory_sensitivity,
        home_type=profile.home_type,  # type: ignore[arg-type]
        has_hepa_purifier=profile.has_hepa_purifier,
        has_kitchen_exhaust=profile.has_kitchen_exhaust,
        supports_cross_ventilation=profile.supports_cross_ventilation,
        budget_tier=profile.budget_tier,  # type: ignore[arg-type]
        commute_mode=profile.commute_mode,  # type: ignore[arg-type]
        outdoor_exercise_planned=profile.outdoor_exercise_planned,
        outdoor_window_preference=profile.outdoor_window_preference,  # type: ignore[arg-type]
        uses_solid_fuel_or_incense=profile.uses_solid_fuel_or_incense,
        masks_available=profile.masks_available,
        indoor_observations=mapped_observations,
        excluded_categories=list(profile.excluded_categories or [])[:8],  # type: ignore[arg-type]
        practical_constraints=list(profile.practical_constraints or [])[:10],
    )


def _household_not_found(household_id: str) -> AppError:
    return AppError(
        code="household_not_found",
        message=f"Household profile '{household_id}' was not found.",
        status_code=status.HTTP_404_NOT_FOUND,
    )


class HouseholdService:
    """Application service for household persistence with privacy-safe logging."""

    def __init__(self, repository: HouseholdRepository | None = None) -> None:
        self._repository = repository or HouseholdRepository()

    def create_household(
        self,
        session: Session,
        payload: HouseholdCreateRequest,
        *,
        owner_user_id: str,
    ) -> HouseholdProfileRecord:
        record = self._repository.create_household(
            session,
            payload,
            owner_user_id=owner_user_id,
        )
        logger.info("Created household profile id=%s owner_user_id=%s", record.id, owner_user_id)
        return record

    def get_household(
        self,
        session: Session,
        household_id: str,
        *,
        owner_user_id: str,
    ) -> HouseholdProfileRecord:
        record = self._repository.get_household(
            session,
            household_id,
            owner_user_id=owner_user_id,
        )
        if record is None:
            raise _household_not_found(household_id)
        logger.info(
            "Retrieved household profile id=%s members=%d observations=%d",
            record.id,
            len(record.members),
            len(record.indoor_observations),
        )
        return record

    def list_households(
        self,
        session: Session,
        *,
        owner_user_id: str,
        limit: int = 50,
        offset: int = 0,
    ) -> list[HouseholdProfileRecord]:
        records = self._repository.list_households(
            session,
            owner_user_id=owner_user_id,
            limit=limit,
            offset=offset,
        )
        logger.info("Listed household profiles count=%d", len(records))
        return records

    def update_household(
        self,
        session: Session,
        household_id: str,
        patch: HouseholdPatchRequest,
        *,
        owner_user_id: str,
    ) -> HouseholdProfileRecord:
        record = self._repository.update_household(
            session,
            household_id,
            patch,
            owner_user_id=owner_user_id,
        )
        if record is None:
            raise _household_not_found(household_id)
        logger.info(
            "Updated household profile id=%s changed_fields=%d",
            record.id,
            len(patch.model_fields_set),
        )
        return record

    def delete_household(
        self,
        session: Session,
        household_id: str,
        *,
        owner_user_id: str,
    ) -> None:
        deleted = self._repository.delete_household(
            session,
            household_id,
            owner_user_id=owner_user_id,
        )
        if not deleted:
            raise _household_not_found(household_id)
        logger.info("Deleted household profile id=%s", household_id)

    def add_member(
        self,
        session: Session,
        household_id: str,
        payload: HouseholdMemberCreateRequest,
        *,
        owner_user_id: str,
    ) -> HouseholdMemberRecord:
        member = self._repository.add_member(
            session,
            household_id,
            payload,
            owner_user_id=owner_user_id,
        )
        if member is None:
            raise _household_not_found(household_id)
        logger.info(
            "Added household member id=%s household_id=%s",
            member.id,
            household_id,
        )
        return member

    def delete_member(
        self,
        session: Session,
        household_id: str,
        member_id: str,
        *,
        owner_user_id: str,
    ) -> None:
        if (
            self._repository.get_household(
                session,
                household_id,
                owner_user_id=owner_user_id,
            )
            is None
        ):
            raise _household_not_found(household_id)
        deleted = self._repository.delete_member(
            session,
            household_id,
            member_id,
            owner_user_id=owner_user_id,
        )
        if not deleted:
            raise AppError(
                code="member_not_found",
                message=f"Household member '{member_id}' was not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        logger.info(
            "Deleted household member id=%s household_id=%s",
            member_id,
            household_id,
        )

    def add_indoor_observation(
        self,
        session: Session,
        household_id: str,
        payload: IndoorObservationCreateRequest,
        *,
        owner_user_id: str,
    ) -> IndoorObservationRecord:
        observation = self._repository.add_indoor_observation(
            session,
            household_id,
            payload,
            owner_user_id=owner_user_id,
        )
        if observation is None:
            raise _household_not_found(household_id)
        logger.info(
            "Added indoor observation id=%s household_id=%s",
            observation.id,
            household_id,
        )
        return observation

    def list_indoor_observations(
        self,
        session: Session,
        household_id: str,
        *,
        owner_user_id: str,
        limit: int = 50,
        offset: int = 0,
    ) -> list[IndoorObservationRecord]:
        observations = self._repository.list_indoor_observations(
            session,
            household_id,
            owner_user_id=owner_user_id,
            limit=limit,
            offset=offset,
        )
        if observations is None:
            raise _household_not_found(household_id)
        logger.info(
            "Listed indoor observations household_id=%s count=%d",
            household_id,
            len(observations),
        )
        return observations

    def delete_indoor_observation(
        self,
        session: Session,
        household_id: str,
        observation_id: str,
        *,
        owner_user_id: str,
    ) -> None:
        if (
            self._repository.get_household(
                session,
                household_id,
                owner_user_id=owner_user_id,
            )
            is None
        ):
            raise _household_not_found(household_id)
        deleted = self._repository.delete_indoor_observation(
            session,
            household_id,
            observation_id,
            owner_user_id=owner_user_id,
        )
        if not deleted:
            raise AppError(
                code="observation_not_found",
                message=f"Indoor observation '{observation_id}' was not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        logger.info(
            "Deleted indoor observation id=%s household_id=%s",
            observation_id,
            household_id,
        )
