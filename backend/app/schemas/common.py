from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel


class ErrorResponse(BaseModel):
    """Standardized error envelope returned across all API endpoints."""

    code: str
    message: str
    details: dict[str, Any] | list[Any] | None = None
    request_id: str | None = None


class HealthResponse(BaseModel):
    """Liveness payload confirming API process availability."""

    status: Literal["ok"]
    service: str
    version: str
    environment: str
    timestamp: datetime


class ReadinessChecks(BaseModel):
    """Dependency readiness flags reported by /ready."""

    database: Literal["ok", "unavailable"]


class ReadinessResponse(BaseModel):
    """Readiness payload reflecting downstream database connectivity."""

    status: Literal["ready", "degraded"]
    checks: ReadinessChecks
    timestamp: datetime
