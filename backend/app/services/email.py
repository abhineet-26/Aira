from dataclasses import dataclass, field
from datetime import datetime
import logging
from typing import Protocol

logger = logging.getLogger("aira.email")


@dataclass(frozen=True)
class DispatchedEmail:
    recipient_email: str
    subject: str
    purpose: str
    token: str
    expires_at: datetime


class EmailProvider(Protocol):
    """Provider abstraction for transactional authentication emails (verification & password reset)."""

    def send_verification_email(
        self,
        *,
        recipient_email: str,
        display_name: str,
        token: str,
        expires_at: datetime,
    ) -> None: ...

    def send_password_reset_email(
        self,
        *,
        recipient_email: str,
        display_name: str,
        token: str,
        expires_at: datetime,
    ) -> None: ...


class InMemoryEmailProvider:
    """In-memory sink for automated tests; never log tokens to stdout."""

    def __init__(self) -> None:
        self.outbox: list[DispatchedEmail] = []

    def send_verification_email(
        self,
        *,
        recipient_email: str,
        display_name: str,
        token: str,
        expires_at: datetime,
    ) -> None:
        self.outbox.append(
            DispatchedEmail(
                recipient_email=recipient_email,
                subject="Verify your Aira account email",
                purpose="email_verification",
                token=token,
                expires_at=expires_at,
            )
        )

    def send_password_reset_email(
        self,
        *,
        recipient_email: str,
        display_name: str,
        token: str,
        expires_at: datetime,
    ) -> None:
        self.outbox.append(
            DispatchedEmail(
                recipient_email=recipient_email,
                subject="Reset your Aira password",
                purpose="password_reset",
                token=token,
                expires_at=expires_at,
            )
        )


@dataclass
class MetadataOnlyEmailProvider:
    """Safe default non-SMTP provider that logs redacted metadata without token secrets."""

    mode: str = "unconfigured"
    dispatched_count: int = field(default=0, init=False)

    def send_verification_email(
        self,
        *,
        recipient_email: str,
        display_name: str,
        token: str,
        expires_at: datetime,
    ) -> None:
        self.dispatched_count += 1
        logger.info(
            "Transactional email queued purpose=email_verification provider_mode=%s expires_at=%s",
            self.mode,
            expires_at.isoformat(),
        )

    def send_password_reset_email(
        self,
        *,
        recipient_email: str,
        display_name: str,
        token: str,
        expires_at: datetime,
    ) -> None:
        self.dispatched_count += 1
        logger.info(
            "Transactional email queued purpose=password_reset provider_mode=%s expires_at=%s",
            self.mode,
            expires_at.isoformat(),
        )
