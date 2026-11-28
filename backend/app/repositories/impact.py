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
    """SQLAlchemy ORM repository for confirmed user impact receipts."""

    def household_exists(self, session: Session, household_id: str) -> bool:
        return session.get(HouseholdProfileRecord, household_id) is not None

    def get_by_id(self, session: Session, event_id: str) -> ImpactEventRecord | None:
        return session.get(ImpactEventRecord, event_id)

    def get_by_idempotency_key(
        self,
        session: Session,
        idempotency_key: str,
    ) -> ImpactEventRecord | None:
        stmt = select(ImpactEventRecord).where(
            ImpactEventRecord.idempotency_key == idempotency_key
        )
        return session.scalars(stmt).first()

    def create_event(
        self,
        session: Session,
        record: ImpactEventRecord,
    ) -> tuple[ImpactEventRecord, bool]:
        """Persist a new impact event, or return an existing row on idempotency collision."""
        if record.idempotency_key is not None:
            existing = self.get_by_idempotency_key(session, record.idempotency_key)
            if existing is not None:
                return existing, True

        session.add(record)
        try:
            _commit_or_rollback(session)
        except IntegrityError:
            if record.idempotency_key is not None:
                existing = self.get_by_idempotency_key(session, record.idempotency_key)
                if existing is not None:
                    return existing, True
            raise

        session.refresh(record)
        return record, False

    def list_events(
        self,
        session: Session,
        *,
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
        household_id: str | None = None,
    ) -> list[ImpactEventRecord]:
        stmt = select(ImpactEventRecord)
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

    def delete_event(self, session: Session, event_id: str) -> bool:
        record = session.get(ImpactEventRecord, event_id)
        if record is None:
            return False
        session.delete(record)
        _commit_or_rollback(session)
        return True
