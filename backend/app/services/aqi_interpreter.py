from datetime import datetime, timezone

from app.schemas.aqi import (
    AirQualityInterpretationResponse,
    ForecastContextSummary,
    IndianNaqiResult,
    NaqiPollutantInput,
)
from app.schemas.environmental import EnvironmentalSnapshot, StationObservationBundle
from app.services.naqi import NAQI_SPECS, compute_indian_naqi


def _station_supports_naqi_coverage(obs: StationObservationBundle) -> bool:
    """Validate whether the upstream feed establishes averaging period & >=16h coverage.

    Neither `cpcb_data_gov_in` (single `last_update` per `pollutant_avg` row) nor
    `openaq_v3` (`/locations/{id}/latest` instantaneous/hourly reading) exposes
    hourly sample counts or averaging-period proof in their payloads.
    """
    return False


def interpret_station_naqi(obs: StationObservationBundle) -> IndianNaqiResult:
    """Evaluate Indian NAQI strictly from measured station observations with source checks."""
    if obs.status in {"unavailable", "unconfigured"} or obs.classification != "measured":
        return IndianNaqiResult(
            status="unavailable",
            classification="unavailable",
            reason=obs.status_reason or "Measured ground-station observations are unavailable.",
        )

    coverage_verified = _station_supports_naqi_coverage(obs)
    inputs: list[NaqiPollutantInput] = []
    for key, measurement in obs.pollutants.items():
        if key not in NAQI_SPECS:
            continue
        inputs.append(
            NaqiPollutantInput(
                pollutant=key,
                value=measurement.value,
                unit=measurement.unit,
                classification=measurement.classification,
                averaging_period_hours=None,
                valid_hours_count=None,
                observed_at=measurement.observed_at,
                is_stale=measurement.is_stale,
                coverage_verified=coverage_verified,
                source=obs.source,
                station_id=obs.station_id or obs.station_name,
            )
        )

    result = compute_indian_naqi(inputs)
    if result.status == "insufficient_data" and not coverage_verified:
        result.reason = (
            f"Source '{obs.source}' provides single-timestamp values without 16-hour data-capture or averaging-period verification; official Indian NAQI cannot be computed."
        )
    return result


def interpret_environmental_snapshot(
    snapshot: EnvironmentalSnapshot,
) -> AirQualityInterpretationResponse:
    """Produce separate measured Indian NAQI evaluation and model forecast context."""
    indian_naqi = interpret_station_naqi(snapshot.ground_observation)

    fc = snapshot.forecast
    pm25_fc = fc.current_pollutants.get("pm2_5")
    pm10_fc = fc.current_pollutants.get("pm10")
    forecast_context = ForecastContextSummary(
        status=fc.status,
        classification=fc.classification,
        source=fc.source,
        source_attribution=fc.source_attribution,
        pm2_5_ugm3=pm25_fc.value if pm25_fc else None,
        pm10_ugm3=pm10_fc.value if pm10_fc else None,
        model_indices=fc.current_model_indices,
        weather=fc.current_weather,
        freshness=fc.freshness,
        note="Open-Meteo model forecasts (EAQI/US AQI) are atmospheric model estimates and are never used to compute Indian CPCB NAQI.",
    )

    warnings = list(snapshot.warnings)
    if indian_naqi.reason and indian_naqi.reason not in warnings:
        warnings.append(indian_naqi.reason)

    return AirQualityInterpretationResponse(
        location=snapshot.location,
        indian_naqi=indian_naqi,
        ground_station_status=snapshot.ground_observation.status,
        ground_station_source=snapshot.ground_observation.source,
        ground_station_name=snapshot.ground_observation.station_name,
        ground_freshness=snapshot.ground_observation.freshness,
        forecast_context=forecast_context,
        warnings=warnings,
        evaluated_at=datetime.now(timezone.utc),
    )
