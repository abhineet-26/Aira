from fastapi import APIRouter, Query, Request

from app.schemas.aqi import AirQualityInterpretationResponse
from app.services.aqi_interpreter import interpret_environmental_snapshot
from app.services.environmental import EnvironmentalDataService

router = APIRouter(prefix="/air-quality", tags=["air-quality"])


@router.get(
    "/interpretation",
    response_model=AirQualityInterpretationResponse,
    summary="Deterministic Indian NAQI and separated model forecast interpretation",
)
async def get_air_quality_interpretation(
    request: Request,
    location: str | None = Query(
        default=None,
        min_length=1,
        max_length=120,
        description="Locality or city name (e.g., 'Indiranagar, Bengaluru' or 'Delhi').",
    ),
    latitude: float | None = Query(default=None, ge=-90.0, le=90.0),
    longitude: float | None = Query(default=None, ge=-180.0, le=180.0),
) -> AirQualityInterpretationResponse:
    """Evaluate CPCB Indian NAQI on verified ground observations while separating forecasts."""
    service: EnvironmentalDataService = request.app.state.environmental_service
    snapshot = await service.get_snapshot(
        location_query=location,
        latitude=latitude,
        longitude=longitude,
    )
    return interpret_environmental_snapshot(snapshot)
