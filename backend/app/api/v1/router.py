from fastapi import APIRouter

from app.api.v1 import air_quality, assistant, environmental, health, household, recommendations


def build_api_v1_router(*, include_household: bool = True) -> APIRouter:
    """Build the versioned /api/v1 router with explicit production exposure toggles."""
    router = APIRouter(prefix="/api/v1")
    router.include_router(health.router)
    router.include_router(environmental.router)
    router.include_router(air_quality.router)
    if include_household:
        router.include_router(household.router)
    router.include_router(recommendations.router)
    router.include_router(assistant.router)
    return router


api_v1_router = build_api_v1_router()
