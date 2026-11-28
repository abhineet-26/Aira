from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.db.models import (
    HouseholdMemberRecord,
    HouseholdProfileRecord,
    IndoorObservationRecord,
)
from app.schemas.household import (
    HouseholdCreateRequest,
    HouseholdMemberCreateRequest,
    HouseholdPatchRequest,
    IndoorObservationCreateRequest,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _commit_or_rollback(session: Session) -> None:
    try:
        session.commit()
    except SQLAlchemyError:
        session.rollback()
        raise


class HouseholdRepository:
    """SQLAlchemy ORM repository for user-owned household profiles, members, and observations."""

    def create_household(
        self,
        session: Session,
        payload: HouseholdCreateRequest,
        *,
        owner_user_id: str,
    ) -> HouseholdProfileRecord:
        record = HouseholdProfileRecord(
            owner_user_id=owner_user_id,
            **payload.model_dump(),
        )
        session.add(record)
        _commit_or_rollback(session)
        loaded = self.get_household(session, record.id, owner_user_id=owner_user_id)
        if loaded is None:  # pragma: no cover - defensive after successful commit
            return record
        return loaded

    def get_household(
        self,
        session: Session,
        household_id: str,
        *,
        owner_user_id: str,
    ) -> HouseholdProfileRecord | None:
        stmt = (
            select(HouseholdProfileRecord)
            .where(
                HouseholdProfileRecord.id == household_id,
                HouseholdProfileRecord.owner_user_id == owner_user_id,
            )
            .options(
                selectinload(HouseholdProfileRecord.members),
                selectinload(HouseholdProfileRecord.indoor_observations),
            )
            .execution_options(populate_existing=True)
        )
        return session.scalars(stmt).first()

    def list_households(
        self,
        session: Session,
        *,
        owner_user_id: str,
        limit: int = 50,
        offset: int = 0,
    ) -> list[HouseholdProfileRecord]:
        stmt = (
            select(HouseholdProfileRecord)
            .where(HouseholdProfileRecord.owner_user_id == owner_user_id)
            .options(
                selectinload(HouseholdProfileRecord.members),
                selectinload(HouseholdProfileRecord.indoor_observations),
            )
            .order_by(HouseholdProfileRecord.created_at.desc(), HouseholdProfileRecord.id.asc())
            .offset(offset)
            .limit(limit)
            .execution_options(populate_existing=True)
        )
        return list(session.scalars(stmt).all())

    def update_household(
        self,
        session: Session,
        household_id: str,
        patch: HouseholdPatchRequest,
        *,
        owner_user_id: str,
    ) -> HouseholdProfileRecord | None:
        record = self.get_household(session, household_id, owner_user_id=owner_user_id)
        if record is None:
            return None

        updates = patch.to_patch_dict()
        if updates:
            for field_name, value in updates.items():
                setattr(record, field_name, value)
            record.updated_at = _utc_now()
            _commit_or_rollback(session)

        return self.get_household(session, household_id, owner_user_id=owner_user_id)

    def delete_household(
        self,
        session: Session,
        household_id: str,
        *,
        owner_user_id: str,
    ) -> bool:
        stmt = select(HouseholdProfileRecord).where(
            HouseholdProfileRecord.id == household_id,
            HouseholdProfileRecord.owner_user_id == owner_user_id,
        )
        record = session.scalars(stmt).first()
        if record is None:
            return False
        session.delete(record)
        _commit_or_rollback(session)
        return True

    def add_member(
        self,
        session: Session,
        household_id: str,
        payload: HouseholdMemberCreateRequest,
        *,
        owner_user_id: str,
    ) -> HouseholdMemberRecord | None:
        household = self.get_household(session, household_id, owner_user_id=owner_user_id)
        if household is None:
            return None
        member = HouseholdMemberRecord(
            household_id=household_id,
            **payload.model_dump(),
        )
        session.add(member)
        _commit_or_rollback(session)
        session.refresh(member)
        return member

    def delete_member(
        self,
        session: Session,
        household_id: str,
        member_id: str,
        *,
        owner_user_id: str,
    ) -> bool:
        stmt = (
            select(HouseholdMemberRecord)
            .join(HouseholdProfileRecord)
            .where(
                HouseholdMemberRecord.id == member_id,
                HouseholdMemberRecord.household_id == household_id,
                HouseholdProfileRecord.owner_user_id == owner_user_id,
            )
        )
        member = session.scalars(stmt).first()
        if member is None:
            return False
        session.delete(member)
        _commit_or_rollback(session)
        return True

    def add_indoor_observation(
        self,
        session: Session,
        household_id: str,
        payload: IndoorObservationCreateRequest,
        *,
        owner_user_id: str,
    ) -> IndoorObservationRecord | None:
        household = self.get_household(session, household_id, owner_user_id=owner_user_id)
        if household is None:
            return None
        observation = IndoorObservationRecord(
            household_id=household_id,
            **payload.model_dump(),
        )
        session.add(observation)
        _commit_or_rollback(session)
        session.refresh(observation)
        return observation

    def list_indoor_observations(
        self,
        session: Session,
        household_id: str,
        *,
        owner_user_id: str,
        limit: int = 50,
        offset: int = 0,
    ) -> list[IndoorObservationRecord] | None:
        household = self.get_household(session, household_id, owner_user_id=owner_user_id)
        if household is None:
            return None
        stmt = (
            select(IndoorObservationRecord)
            .where(IndoorObservationRecord.household_id == household_id)
            .order_by(
                IndoorObservationRecord.observed_at.desc().nulls_last(),
                IndoorObservationRecord.created_at.desc(),
                IndoorObservationRecord.id.asc(),
            )
            .offset(offset)
            .limit(limit)
        )
        return list(session.scalars(stmt).all())

    def delete_indoor_observation(
        self,
        session: Session,
        household_id: str,
        observation_id: str,
        *,
        owner_user_id: str,
    ) -> bool:
        stmt = (
            select(IndoorObservationRecord)
            .join(HouseholdProfileRecord)
            .where(
                IndoorObservationRecord.id == observation_id,
                IndoorObservationRecord.household_id == household_id,
                HouseholdProfileRecord.owner_user_id == owner_user_id,
            )
        )
        observation = session.scalars(stmt).first()
        if observation is None:
            return False
        session.delete(observation)
        _commit_or_rollback(session)
        return True
