from fastapi import APIRouter

from app.api.v1 import air_quality, assistant, environmental, health, household, recommendations

api_v1_router = APIRouter(prefix="/api/v1")
api_v1_router.include_router(health.router)
api_v1_router.include_router(environmental.router)
api_v1_router.include_router(air_quality.router)
api_v1_router.include_router(household.router)
api_v1_router.include_router(recommendations.router)
api_v1_router.include_router(assistant.router)
