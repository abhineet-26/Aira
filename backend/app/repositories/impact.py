from datetime import datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.db.models import HouseholdProfileRecord, ImpactEventRecord


def _commit_or_rollback(session: Session) -> None:
    try:
        session.commit()
    except SQLAlchemyError:
        session.rollback()
        raise


class ImpactRepository:
    """SQLAlchemy ORM repository for user-owned confirmed action impact receipts."""

    def household_exists_for_owner(
        self,
        session: Session,
        household_id: str,
        *,
        owner_user_id: str,
    ) -> bool:
        stmt = select(HouseholdProfileRecord.id).where(
            HouseholdProfileRecord.id == household_id,
            HouseholdProfileRecord.owner_user_id == owner_user_id,
        )
        return session.scalars(stmt).first() is not None

    def get_by_id(
        self,
        session: Session,
        event_id: str,
        *,
        owner_user_id: str,
    ) -> ImpactEventRecord | None:
        stmt = select(ImpactEventRecord).where(
            ImpactEventRecord.id == event_id,
            ImpactEventRecord.owner_user_id == owner_user_id,
        )
        return session.scalars(stmt).first()

    def get_by_idempotency_key(
        self,
        session: Session,
        idempotency_key: str,
        *,
        owner_user_id: str,
    ) -> ImpactEventRecord | None:
        stmt = select(ImpactEventRecord).where(
            ImpactEventRecord.owner_user_id == owner_user_id,
            ImpactEventRecord.idempotency_key == idempotency_key,
        )
        return session.scalars(stmt).first()

    def create_event(
        self,
        session: Session,
        record: ImpactEventRecord,
    ) -> tuple[ImpactEventRecord, bool]:
        """Persist a new impact event, or return the same owner's row on idempotency replay."""
        if record.idempotency_key is not None and record.owner_user_id is not None:
            existing = self.get_by_idempotency_key(
                session,
                record.idempotency_key,
                owner_user_id=record.owner_user_id,
            )
            if existing is not None:
                return existing, True

        session.add(record)
        try:
            _commit_or_rollback(session)
        except IntegrityError:
            if record.idempotency_key is not None and record.owner_user_id is not None:
                existing = self.get_by_idempotency_key(
                    session,
                    record.idempotency_key,
                    owner_user_id=record.owner_user_id,
                )
                if existing is not None:
                    return existing, True
            raise

        session.refresh(record)
        return record, False

    def list_events(
        self,
        session: Session,
        *,
        owner_user_id: str,
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
        household_id: str | None = None,
    ) -> list[ImpactEventRecord]:
        stmt = select(ImpactEventRecord).where(
            ImpactEventRecord.owner_user_id == owner_user_id
        )
        if start_utc is not None:
            stmt = stmt.where(ImpactEventRecord.occurred_at >= start_utc)
        if end_utc is not None:
            stmt = stmt.where(ImpactEventRecord.occurred_at < end_utc)
        if household_id is not None:
            stmt = stmt.where(ImpactEventRecord.household_id == household_id)
        stmt = stmt.order_by(
            ImpactEventRecord.occurred_at.desc(),
            ImpactEventRecord.recorded_at.desc(),
            ImpactEventRecord.id.asc(),
        )
        return list(session.scalars(stmt).all())

    def delete_event(
        self,
        session: Session,
        event_id: str,
        *,
        owner_user_id: str,
    ) -> bool:
        record = self.get_by_id(session, event_id, owner_user_id=owner_user_id)
        if record is None:
            return False
        session.delete(record)
        _commit_or_rollback(session)
        return True
