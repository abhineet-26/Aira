from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import (
    build_auth_route_guard,
    enforce_account_auth_rate_limit,
    get_current_user,
    get_email_provider,
    require_auth_configured,
)
from app.core.config import Settings
from app.core.errors import AppError, build_app_error_response
from app.core.security import hash_token, resolve_jwt_secret, validate_csrf_and_origin
from app.db.models import UserRecord
from app.db.session import get_db
from app.schemas.auth import (
    AuthMessageResponse,
    AuthSessionResponse,
    EmailAddressRequest,
    LoginRequest,
    PasswordResetConfirmRequest,
    RegisterRequest,
    UserResponse,
    VerifyEmailRequest,
)
from app.services.auth import AuthService

router = APIRouter(
    prefix="/auth",
    tags=["auth"],
    dependencies=[Depends(require_auth_configured)],
)
_service = AuthService()

_guard_register = build_auth_route_guard(
    action="register", limit_attr="route_global_register_per_hour", window_seconds=3600
)
_guard_login = build_auth_route_guard(
    action="login", limit_attr="route_global_login_per_minute", window_seconds=60
)
_guard_refresh = build_auth_route_guard(
    action="refresh", limit_attr="route_global_refresh_per_minute", window_seconds=60
)
_guard_logout = build_auth_route_guard(
    action="logout", limit_attr="route_global_logout_per_minute", window_seconds=60
)
_guard_logout_all = build_auth_route_guard(
    action="logout_all", limit_attr="route_global_logout_all_per_minute", window_seconds=60
)
_guard_me = build_auth_route_guard(
    action="me", limit_attr="route_global_me_per_minute", window_seconds=60
)
_guard_verify_email = build_auth_route_guard(
    action="verify_email", limit_attr="route_global_verify_email_per_hour", window_seconds=3600
)
_guard_resend_verification = build_auth_route_guard(
    action="resend_verification",
    limit_attr="route_global_resend_verification_per_hour",
    window_seconds=3600,
)
_guard_password_reset_request = build_auth_route_guard(
    action="password_reset_request",
    limit_attr="route_global_password_reset_request_per_hour",
    window_seconds=3600,
)
_guard_password_reset_confirm = build_auth_route_guard(
    action="password_reset_confirm",
    limit_attr="route_global_password_reset_confirm_per_hour",
    window_seconds=3600,
)


def _set_auth_cookies(
    response: Response,
    *,
    settings: Settings,
    refresh_token: str,
    csrf_token: str,
) -> None:
    max_age = settings.refresh_token_ttl_days * 86400
    response.set_cookie(
        key=settings.auth_cookie_name,
        value=refresh_token,
        max_age=max_age,
        httponly=True,
        secure=settings.effective_auth_cookie_secure,
        samesite=settings.auth_cookie_samesite,
        domain=settings.auth_cookie_domain,
        path="/api/v1/auth",
    )
    # Readable double-submit CSRF cookie paired with X-CSRF-Token header
    response.set_cookie(
        key=settings.auth_csrf_cookie_name,
        value=csrf_token,
        max_age=max_age,
        httponly=False,
        secure=settings.effective_auth_cookie_secure,
        samesite=settings.auth_cookie_samesite,
        domain=settings.auth_csrf_cookie_domain or settings.auth_cookie_domain,
        path="/",
    )


def _clear_auth_cookies(response: Response, *, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.auth_cookie_name,
        domain=settings.auth_cookie_domain,
        path="/api/v1/auth",
    )
    response.delete_cookie(
        key=settings.auth_csrf_cookie_name,
        domain=settings.auth_csrf_cookie_domain or settings.auth_cookie_domain,
        path="/",
    )


@router.post(
    "/register",
    response_model=AuthSessionResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_guard_register)],
    summary="Register a new user account and start an authenticated session",
)
def register_account(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthSessionResponse:
    settings = require_auth_configured(request)
    enforce_account_auth_rate_limit(request, email=payload.email, action="register")
    jwt_secret = resolve_jwt_secret(settings, request.app.state)
    email_provider = get_email_provider(request)
    session_payload, raw_refresh, csrf_token = _service.register(
        db,
        email=payload.email,
        password=payload.password,
        display_name=payload.display_name,
        settings=settings,
        jwt_secret=jwt_secret,
        email_provider=email_provider,
    )
    _set_auth_cookies(
        response,
        settings=settings,
        refresh_token=raw_refresh,
        csrf_token=csrf_token,
    )
    return session_payload


@router.post(
    "/login",
    response_model=AuthSessionResponse,
    dependencies=[Depends(_guard_login)],
    summary="Authenticate user credentials and issue rotating refresh cookies",
)
def login_account(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthSessionResponse:
    settings = require_auth_configured(request)
    enforce_account_auth_rate_limit(request, email=payload.email, action="login")
    jwt_secret = resolve_jwt_secret(settings, request.app.state)
    session_payload, raw_refresh, csrf_token = _service.login(
        db,
        email=payload.email,
        password=payload.password,
        settings=settings,
        jwt_secret=jwt_secret,
    )
    _set_auth_cookies(
        response,
        settings=settings,
        refresh_token=raw_refresh,
        csrf_token=csrf_token,
    )
    return session_payload


@router.post(
    "/refresh",
    response_model=AuthSessionResponse,
    dependencies=[Depends(_guard_refresh)],
    summary="Rotate refresh token cookie and mint a fresh short-lived access JWT",
)
def refresh_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthSessionResponse:
    settings = require_auth_configured(request)
    validate_csrf_and_origin(request, settings)
    raw_refresh = request.cookies.get(settings.auth_cookie_name)
    if raw_refresh and raw_refresh.strip():
        enforce_account_auth_rate_limit(
            request,
            token_digest=hash_token(raw_refresh.strip()),
            action="refresh",
        )
    jwt_secret = resolve_jwt_secret(settings, request.app.state)
    try:
        session_payload, new_refresh, new_csrf = _service.refresh(
            db,
            raw_refresh_token=raw_refresh,
            settings=settings,
            jwt_secret=jwt_secret,
        )
    except AppError as exc:
        err_response = build_app_error_response(request, exc)
        _clear_auth_cookies(err_response, settings=settings)
        return err_response
    except Exception:
        _clear_auth_cookies(response, settings=settings)
        raise
    _set_auth_cookies(
        response,
        settings=settings,
        refresh_token=new_refresh,
        csrf_token=new_csrf,
    )
    return session_payload


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(_guard_logout)],
    summary="Revoke the active refresh session and clear authentication cookies",
)
def logout_session(
    request: Request,
    db: Session = Depends(get_db),
) -> Response:
    settings = require_auth_configured(request)
    validate_csrf_and_origin(request, settings)
    raw_refresh = request.cookies.get(settings.auth_cookie_name)
    if raw_refresh and raw_refresh.strip():
        enforce_account_auth_rate_limit(
            request,
            token_digest=hash_token(raw_refresh.strip()),
            action="logout",
        )
    _service.logout(db, raw_refresh_token=raw_refresh)
    res = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_auth_cookies(res, settings=settings)
    return res


@router.post(
    "/logout-all",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(_guard_logout_all)],
    summary="Revoke all sessions for the current user and invalidate active access tokens",
)
def logout_all_sessions(
    request: Request,
    current_user: UserRecord = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    settings = require_auth_configured(request)
    enforce_account_auth_rate_limit(request, user_id=current_user.id, action="logout_all")
    _service.logout_all(db, user=current_user)
    res = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_auth_cookies(res, settings=settings)
    return res


@router.get(
    "/me",
    response_model=UserResponse,
    dependencies=[Depends(_guard_me)],
    summary="Return the authenticated user profile",
)
def get_me(
    request: Request,
    current_user: UserRecord = Depends(get_current_user),
) -> UserResponse:
    settings = require_auth_configured(request)
    enforce_account_auth_rate_limit(
        request,
        user_id=current_user.id,
        action="me",
        limit=settings.auth_me_rate_limit_per_minute,
    )
    return UserResponse.model_validate(current_user)


@router.post(
    "/verify-email",
    response_model=UserResponse,
    dependencies=[Depends(_guard_verify_email)],
    summary="Verify a user email address using a single-use verification token",
)
def verify_email(
    payload: VerifyEmailRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> UserResponse:
    enforce_account_auth_rate_limit(
        request,
        token_digest=hash_token(payload.token.strip()),
        action="verify_email",
    )
    user = _service.verify_email(db, raw_token=payload.token)
    return UserResponse.model_validate(user)


@router.post(
    "/resend-verification",
    response_model=AuthMessageResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(_guard_resend_verification)],
    summary="Request a fresh email verification message (non-enumerating)",
)
def resend_verification(
    payload: EmailAddressRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthMessageResponse:
    settings = require_auth_configured(request)
    enforce_account_auth_rate_limit(
        request, email=payload.email, action="resend_verification"
    )
    email_provider = get_email_provider(request)
    _service.resend_verification(
        db,
        email=payload.email,
        settings=settings,
        email_provider=email_provider,
    )
    return AuthMessageResponse(
        message="If the account exists and is unverified, a verification message has been queued."
    )


@router.post(
    "/password-reset/request",
    response_model=AuthMessageResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(_guard_password_reset_request)],
    summary="Request a password reset token (non-enumerating)",
)
def request_password_reset(
    payload: EmailAddressRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthMessageResponse:
    settings = require_auth_configured(request)
    enforce_account_auth_rate_limit(
        request, email=payload.email, action="password_reset_request"
    )
    email_provider = get_email_provider(request)
    _service.request_password_reset(
        db,
        email=payload.email,
        settings=settings,
        email_provider=email_provider,
    )
    return AuthMessageResponse(
        message="If the account exists, a password reset link has been queued."
    )


@router.post(
    "/password-reset/confirm",
    response_model=AuthMessageResponse,
    dependencies=[Depends(_guard_password_reset_confirm)],
    summary="Reset password with a single-use token and revoke all active sessions",
)
def confirm_password_reset(
    payload: PasswordResetConfirmRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthMessageResponse:
    settings = require_auth_configured(request)
    enforce_account_auth_rate_limit(
        request,
        token_digest=hash_token(payload.token.strip()),
        action="password_reset_confirm",
    )
    _service.confirm_password_reset(
        db,
        raw_token=payload.token,
        new_password=payload.new_password,
    )
    _clear_auth_cookies(response, settings=settings)
    return AuthMessageResponse(
        message="Password updated and all active sessions revoked. Please sign in."
    )
