from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.db.models import AuthSessionRecord, UserRecord, VerificationTokenRecord


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _commit_or_rollback(session: Session) -> None:
    try:
        session.commit()
    except SQLAlchemyError:
        session.rollback()
        raise


def _finalize_write(
    session: Session,
    record: object | None = None,
    *,
    commit: bool = True,
) -> None:
    if commit:
        _commit_or_rollback(session)
        if record is not None:
            session.refresh(record)
    else:
        session.flush()


class AuthRepository:
    """SQLAlchemy persistence repository for users, rotating refresh sessions, and one-time tokens."""

    def commit(self, session: Session) -> None:
        _commit_or_rollback(session)

    def get_user_by_id(self, session: Session, user_id: str) -> UserRecord | None:
        return session.get(UserRecord, user_id)

    def get_user_by_email(self, session: Session, email: str) -> UserRecord | None:
        stmt = select(UserRecord).where(UserRecord.email == email)
        return session.scalars(stmt).first()

    def create_user(
        self,
        session: Session,
        *,
        email: str,
        password_hash: str,
        display_name: str,
        commit: bool = True,
    ) -> UserRecord:
        user = UserRecord(
            email=email,
            password_hash=password_hash,
            display_name=display_name,
            is_active=True,
            is_verified=False,
            token_version=1,
            failed_login_attempts=0,
        )
        session.add(user)
        _finalize_write(session, user, commit=commit)
        return user

    def save_user(
        self,
        session: Session,
        user: UserRecord,
        *,
        commit: bool = True,
    ) -> UserRecord:
        user.updated_at = _utc_now()
        session.add(user)
        _finalize_write(session, user, commit=commit)
        return user

    def create_session(
        self,
        session: Session,
        *,
        user_id: str,
        family_id: str,
        token_hash: str,
        expires_at: datetime,
        commit: bool = True,
    ) -> AuthSessionRecord:
        record = AuthSessionRecord(
            user_id=user_id,
            family_id=family_id,
            token_hash=token_hash,
            expires_at=expires_at,
        )
        session.add(record)
        _finalize_write(session, record, commit=commit)
        return record

    def get_session_by_token_hash(
        self,
        session: Session,
        token_hash: str,
    ) -> AuthSessionRecord | None:
        stmt = select(AuthSessionRecord).where(AuthSessionRecord.token_hash == token_hash)
        return session.scalars(stmt).first()

    def rotate_session(
        self,
        session: Session,
        *,
        current_session: AuthSessionRecord,
        new_token_hash: str,
        new_expires_at: datetime,
        commit: bool = True,
    ) -> AuthSessionRecord:
        now = _utc_now()
        replacement = AuthSessionRecord(
            user_id=current_session.user_id,
            family_id=current_session.family_id,
            token_hash=new_token_hash,
            expires_at=new_expires_at,
        )
        session.add(replacement)
        session.flush()
        current_session.revoked_at = now
        current_session.revoked_reason = "rotated"
        current_session.replaced_by_session_id = replacement.id
        _finalize_write(session, replacement, commit=commit)
        return replacement

    def revoke_session(
        self,
        session: Session,
        auth_session: AuthSessionRecord,
        *,
        reason: str,
        commit: bool = True,
    ) -> None:
        if auth_session.revoked_at is None:
            auth_session.revoked_at = _utc_now()
            auth_session.revoked_reason = reason
            _finalize_write(session, commit=commit)

    def revoke_session_family(
        self,
        session: Session,
        *,
        family_id: str,
        reason: str,
        commit: bool = True,
    ) -> int:
        now = _utc_now()
        stmt = (
            update(AuthSessionRecord)
            .where(
                AuthSessionRecord.family_id == family_id,
                AuthSessionRecord.revoked_at.is_(None),
            )
            .values(revoked_at=now, revoked_reason=reason)
        )
        result = session.execute(stmt)
        _finalize_write(session, commit=commit)
        return int(result.rowcount or 0)

    def revoke_all_user_sessions(
        self,
        session: Session,
        *,
        user: UserRecord,
        reason: str,
        commit: bool = True,
    ) -> int:
        now = _utc_now()
        stmt = (
            update(AuthSessionRecord)
            .where(
                AuthSessionRecord.user_id == user.id,
                AuthSessionRecord.revoked_at.is_(None),
            )
            .values(revoked_at=now, revoked_reason=reason)
        )
        result = session.execute(stmt)
        user.token_version += 1
        user.updated_at = now
        _finalize_write(session, user, commit=commit)
        return int(result.rowcount or 0)

    def create_verification_token(
        self,
        session: Session,
        *,
        user_id: str,
        purpose: str,
        token_hash: str,
        expires_at: datetime,
        commit: bool = True,
    ) -> VerificationTokenRecord:
        now = _utc_now()
        # Invalidate any unconsumed older tokens for the same user + purpose
        invalidate_stmt = (
            update(VerificationTokenRecord)
            .where(
                VerificationTokenRecord.user_id == user_id,
                VerificationTokenRecord.purpose == purpose,
                VerificationTokenRecord.consumed_at.is_(None),
            )
            .values(consumed_at=now)
        )
        session.execute(invalidate_stmt)

        record = VerificationTokenRecord(
            user_id=user_id,
            purpose=purpose,
            token_hash=token_hash,
            expires_at=expires_at,
        )
        session.add(record)
        _finalize_write(session, record, commit=commit)
        return record

    def get_verification_token_by_hash(
        self,
        session: Session,
        *,
        token_hash: str,
        purpose: str,
    ) -> VerificationTokenRecord | None:
        stmt = select(VerificationTokenRecord).where(
            VerificationTokenRecord.token_hash == token_hash,
            VerificationTokenRecord.purpose == purpose,
        )
        return session.scalars(stmt).first()

    def consume_verification_token(
        self,
        session: Session,
        record: VerificationTokenRecord,
        *,
        commit: bool = True,
    ) -> None:
        record.consumed_at = _utc_now()
        _finalize_write(session, commit=commit)
