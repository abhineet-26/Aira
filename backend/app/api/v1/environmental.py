from fastapi import APIRouter, Query, Request

from app.schemas.environmental import EnvironmentalSnapshot
from app.services.environmental import EnvironmentalDataService

router = APIRouter(prefix="/environmental", tags=["environmental"])


@router.get(
    "/snapshot",
    response_model=EnvironmentalSnapshot,
    summary="Fetch normalized ground-station observations and model forecasts",
)
async def get_environmental_snapshot(
    request: Request,
    location: str | None = Query(
        default=None,
        min_length=1,
        max_length=120,
        description="Locality or city name (e.g., 'Indiranagar, Bengaluru' or 'Delhi').",
    ),
    latitude: float | None = Query(default=None, ge=-90.0, le=90.0),
    longitude: float | None = Query(default=None, ge=-180.0, le=180.0),
) -> EnvironmentalSnapshot:
    """Return raw-normalized environmental data preserving source, units, and freshness."""
    service: EnvironmentalDataService = request.app.state.environmental_service
    return await service.get_snapshot(
        location_query=location,
        latitude=latitude,
        longitude=longitude,
    )
