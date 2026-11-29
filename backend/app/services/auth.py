from datetime import datetime, timedelta, timezone
import logging
import uuid

from fastapi import status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import AppError
from app.core.security import (
    create_access_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.db.models import UserRecord
from app.repositories.auth import AuthRepository
from app.schemas.auth import AuthSessionResponse, UserResponse
from app.services.email import EmailProvider, MetadataOnlyEmailProvider

logger = logging.getLogger("aira.auth")


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None or dt.utcoffset() is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


class AuthService:
    """User registration, email verification, password reset, login, and rotating session service."""

    def __init__(self, repository: AuthRepository | None = None) -> None:
        self._repository = repository or AuthRepository()

    def _issue_session(
        self,
        db: Session,
        *,
        user: UserRecord,
        settings: Settings,
        jwt_secret: str,
        commit: bool = True,
    ) -> tuple[AuthSessionResponse, str, str]:
        raw_refresh = generate_opaque_token()
        csrf_token = generate_opaque_token()
        refresh_expires = _utc_now() + timedelta(days=settings.refresh_token_ttl_days)
        self._repository.create_session(
            db,
            user_id=user.id,
            family_id=str(uuid.uuid4()),
            token_hash=hash_token(raw_refresh),
            expires_at=refresh_expires,
            commit=commit,
        )
        access_token, expires_in = create_access_token(
            user_id=user.id,
            token_version=user.token_version,
            secret=jwt_secret,
            ttl_minutes=settings.access_token_ttl_minutes,
            algorithm=settings.jwt_algorithm,
        )
        return (
            AuthSessionResponse(
                access_token=access_token,
                expires_in_seconds=expires_in,
                user=UserResponse.model_validate(user),
            ),
            raw_refresh,
            csrf_token,
        )

    def _prepare_verification_token(
        self,
        db: Session,
        *,
        user_id: str,
        settings: Settings,
        commit: bool,
    ) -> tuple[str, datetime]:
        raw_token = generate_opaque_token()
        expires_at = _utc_now() + timedelta(hours=settings.email_verification_ttl_hours)
        self._repository.create_verification_token(
            db,
            user_id=user_id,
            purpose="email_verification",
            token_hash=hash_token(raw_token),
            expires_at=expires_at,
            commit=commit,
        )
        return raw_token, expires_at

    def register(
        self,
        db: Session,
        *,
        email: str,
        password: str,
        display_name: str,
        settings: Settings,
        jwt_secret: str,
        email_provider: EmailProvider | None = None,
    ) -> tuple[AuthSessionResponse, str, str]:
        normalized_email = email.strip().lower()
        existing = self._repository.get_user_by_email(db, normalized_email)
        if existing is not None:
            raise AppError(
                code="email_already_registered",
                message="An account with that email address already exists.",
                status_code=status.HTTP_409_CONFLICT,
            )

        pw_hash = hash_password(password)
        try:
            user = self._repository.create_user(
                db,
                email=normalized_email,
                password_hash=pw_hash,
                display_name=display_name,
                commit=False,
            )
            raw_verification_token, expires_at = self._prepare_verification_token(
                db,
                user_id=user.id,
                settings=settings,
                commit=False,
            )
            session_resp, raw_refresh, csrf_token = self._issue_session(
                db,
                user=user,
                settings=settings,
                jwt_secret=jwt_secret,
                commit=False,
            )
            self._repository.commit(db)
            db.refresh(user)
            session_resp = AuthSessionResponse(
                access_token=session_resp.access_token,
                expires_in_seconds=session_resp.expires_in_seconds,
                user=UserResponse.model_validate(user),
            )
        except IntegrityError as exc:
            db.rollback()
            raise AppError(
                code="email_already_registered",
                message="An account with that email address already exists.",
                status_code=status.HTTP_409_CONFLICT,
            ) from exc
        except Exception:
            db.rollback()
            raise

        mailer = email_provider or MetadataOnlyEmailProvider()
        mailer.send_verification_email(
            recipient_email=user.email,
            display_name=user.display_name,
            token=raw_verification_token,
            expires_at=expires_at,
        )
        logger.info("Registered user account id=%s", user.id)
        return session_resp, raw_refresh, csrf_token

    def login(
        self,
        db: Session,
        *,
        email: str,
        password: str,
        settings: Settings,
        jwt_secret: str,
    ) -> tuple[AuthSessionResponse, str, str]:
        now = _utc_now()
        user = self._repository.get_user_by_email(db, email.strip().lower())

        if user is not None and user.locked_until is not None and _as_utc(user.locked_until) > now:
            # Run dummy verify for timing symmetry before rejecting locked account
            verify_password(password, None)
            raise AppError(
                code="account_locked",
                message="Too many failed login attempts. Please try again later.",
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        matched = verify_password(password, user.password_hash if user is not None else None)
        if user is None or not matched:
            if user is not None:
                user.failed_login_attempts += 1
                if user.failed_login_attempts >= settings.login_max_failed_attempts:
                    user.locked_until = now + timedelta(minutes=settings.login_lockout_minutes)
                # Security event: persist lockout counter before raising AppError.
                self._repository.save_user(db, user, commit=True)
            raise AppError(
                code="invalid_credentials",
                message="Invalid email or password.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        if not user.is_active:
            raise AppError(
                code="account_inactive",
                message="User account is inactive.",
                status_code=status.HTTP_403_FORBIDDEN,
            )

        try:
            if user.failed_login_attempts > 0 or user.locked_until is not None:
                user.failed_login_attempts = 0
                user.locked_until = None
                user = self._repository.save_user(db, user, commit=False)

            session_resp, raw_refresh, csrf_token = self._issue_session(
                db,
                user=user,
                settings=settings,
                jwt_secret=jwt_secret,
                commit=False,
            )
            self._repository.commit(db)
            db.refresh(user)
            session_resp = AuthSessionResponse(
                access_token=session_resp.access_token,
                expires_in_seconds=session_resp.expires_in_seconds,
                user=UserResponse.model_validate(user),
            )
        except Exception:
            db.rollback()
            raise

        logger.info("User logged in id=%s", user.id)
        return session_resp, raw_refresh, csrf_token

    def refresh(
        self,
        db: Session,
        *,
        raw_refresh_token: str | None,
        settings: Settings,
        jwt_secret: str,
    ) -> tuple[AuthSessionResponse, str, str]:
        if not raw_refresh_token or not raw_refresh_token.strip():
            raise AppError(
                code="missing_refresh_token",
                message="Refresh session cookie is missing.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        token_digest = hash_token(raw_refresh_token.strip())
        auth_session = self._repository.get_session_by_token_hash(db, token_digest)
        if auth_session is None:
            raise AppError(
                code="invalid_session",
                message="Authentication session is invalid.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        # Replay / reuse detection: revoking the entire session family stops token theft.
        if auth_session.revoked_at is not None:
            revoked_count = self._repository.revoke_session_family(
                db,
                family_id=auth_session.family_id,
                reason="reuse_detected",
            )
            logger.warning(
                "Refresh token reuse detected family_id=%s revoked_sessions=%d",
                auth_session.family_id,
                revoked_count,
            )
            raise AppError(
                code="session_revoked",
                message="Session token reuse detected; session family revoked. Please sign in again.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        now = _utc_now()
        if _as_utc(auth_session.expires_at) <= now:
            self._repository.revoke_session(db, auth_session, reason="expired")
            raise AppError(
                code="session_expired",
                message="Session has expired. Please sign in again.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        user = self._repository.get_user_by_id(db, auth_session.user_id)
        if user is None or not user.is_active:
            self._repository.revoke_session_family(
                db,
                family_id=auth_session.family_id,
                reason="account_inactive",
            )
            raise AppError(
                code="account_inactive",
                message="User account is unavailable.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        new_raw_refresh = generate_opaque_token()
        new_csrf = generate_opaque_token()
        new_expires = now + timedelta(days=settings.refresh_token_ttl_days)
        self._repository.rotate_session(
            db,
            current_session=auth_session,
            new_token_hash=hash_token(new_raw_refresh),
            new_expires_at=new_expires,
        )
        access_token, expires_in = create_access_token(
            user_id=user.id,
            token_version=user.token_version,
            secret=jwt_secret,
            ttl_minutes=settings.access_token_ttl_minutes,
            algorithm=settings.jwt_algorithm,
        )
        return (
            AuthSessionResponse(
                access_token=access_token,
                expires_in_seconds=expires_in,
                user=UserResponse.model_validate(user),
            ),
            new_raw_refresh,
            new_csrf,
        )

    def logout(self, db: Session, *, raw_refresh_token: str | None) -> None:
        if not raw_refresh_token or not raw_refresh_token.strip():
            return
        token_digest = hash_token(raw_refresh_token.strip())
        auth_session = self._repository.get_session_by_token_hash(db, token_digest)
        if auth_session is not None:
            self._repository.revoke_session(db, auth_session, reason="logout")

    def logout_all(self, db: Session, *, user: UserRecord) -> int:
        revoked = self._repository.revoke_all_user_sessions(
            db,
            user=user,
            reason="logout_all",
        )
        logger.info("Revoked all sessions user_id=%s count=%d", user.id, revoked)
        return revoked

    def resend_verification(
        self,
        db: Session,
        *,
        email: str,
        settings: Settings,
        email_provider: EmailProvider | None = None,
    ) -> None:
        user = self._repository.get_user_by_email(db, email.strip().lower())
        if user is None or user.is_verified or not user.is_active:
            return
        raw_token, expires_at = self._prepare_verification_token(
            db,
            user_id=user.id,
            settings=settings,
            commit=True,
        )
        mailer = email_provider or MetadataOnlyEmailProvider()
        mailer.send_verification_email(
            recipient_email=user.email,
            display_name=user.display_name,
            token=raw_token,
            expires_at=expires_at,
        )

    def verify_email(self, db: Session, *, raw_token: str) -> UserRecord:
        token_digest = hash_token(raw_token)
        record = self._repository.get_verification_token_by_hash(
            db,
            token_hash=token_digest,
            purpose="email_verification",
        )
        now = _utc_now()
        if (
            record is None
            or record.consumed_at is not None
            or _as_utc(record.expires_at) <= now
        ):
            raise AppError(
                code="invalid_verification_token",
                message="Email verification token is invalid or expired.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )

        user = self._repository.get_user_by_id(db, record.user_id)
        if user is None or not user.is_active:
            raise AppError(
                code="invalid_verification_token",
                message="Email verification token is invalid or expired.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )

        try:
            self._repository.consume_verification_token(db, record, commit=False)
            user.is_verified = True
            updated = self._repository.save_user(db, user, commit=False)
            self._repository.commit(db)
            db.refresh(updated)
        except Exception:
            db.rollback()
            raise

        logger.info("Verified user email id=%s", updated.id)
        return updated

    def request_password_reset(
        self,
        db: Session,
        *,
        email: str,
        settings: Settings,
        email_provider: EmailProvider | None = None,
    ) -> None:
        user = self._repository.get_user_by_email(db, email.strip().lower())
        if user is None or not user.is_active:
            return
        raw_token = generate_opaque_token()
        expires_at = _utc_now() + timedelta(minutes=settings.password_reset_ttl_minutes)
        self._repository.create_verification_token(
            db,
            user_id=user.id,
            purpose="password_reset",
            token_hash=hash_token(raw_token),
            expires_at=expires_at,
            commit=True,
        )
        mailer = email_provider or MetadataOnlyEmailProvider()
        mailer.send_password_reset_email(
            recipient_email=user.email,
            display_name=user.display_name,
            token=raw_token,
            expires_at=expires_at,
        )

    def confirm_password_reset(
        self,
        db: Session,
        *,
        raw_token: str,
        new_password: str,
    ) -> None:
        token_digest = hash_token(raw_token)
        record = self._repository.get_verification_token_by_hash(
            db,
            token_hash=token_digest,
            purpose="password_reset",
        )
        now = _utc_now()
        if (
            record is None
            or record.consumed_at is not None
            or _as_utc(record.expires_at) <= now
        ):
            raise AppError(
                code="invalid_reset_token",
                message="Password reset token is invalid or expired.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )

        user = self._repository.get_user_by_id(db, record.user_id)
        if user is None or not user.is_active:
            raise AppError(
                code="invalid_reset_token",
                message="Password reset token is invalid or expired.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )

        try:
            self._repository.consume_verification_token(db, record, commit=False)
            user.password_hash = hash_password(new_password)
            user.failed_login_attempts = 0
            user.locked_until = None
            self._repository.revoke_all_user_sessions(
                db,
                user=user,
                reason="password_reset",
                commit=False,
            )
            self._repository.commit(db)
        except Exception:
            db.rollback()
            raise

        logger.info("Password reset completed and sessions revoked user_id=%s", user.id)
