"""Pure, deterministic Phase 4 Personalized Decision Engine.

Zero network calls, zero database writes, zero LLM usage.
Converts EnvironmentalSnapshot + AirQualityInterpretationResponse + HouseholdContextInput
into ordered, explainable, provenance-preserving RecommendationResponse outputs.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math

from app.schemas.decision import (
    DEFAULT_INDOOR_FUTURE_SKEW_MINUTES,
    DEFAULT_INDOOR_STALE_MINUTES,
    DecisionEngineInput,
    EvidenceAssessment,
    EvidenceBasis,
    EvidenceConflict,
    HouseholdContextInput,
    HouseholdContextSummary,
    IndoorObservationInput,
    PrioritizationScore,
    RecommendationItem,
    RecommendationResponse,
    SuppressedRuleNote,
)
from app.schemas.environmental import (
    EnvironmentalSnapshot,
    HourlyForecastPointNormalized,
    PollutantMeasurement,
)
from app.services.decision_rules import (
    DECISION_RULES,
    RULE_CATALOGUE_VERSION,
    DecisionRuleSpec,
    EvaluatedEnvironmentalContext,
    priority_weight,
)

ENGINE_VERSION = "phase4-v1.0.0"

_STANDARD_SAFETY_DISCLAIMERS: tuple[str, ...] = (
    "Aira provides environmental awareness and general exposure-reduction guidance, not medical diagnoses or clinical treatment advice.",
    "Measured CPCB ground observations, Open-Meteo forecasts/weather, and voluntary household inputs are kept strictly separate.",
    "Personal protective habits (such as masking or HEPA filtration) reduce personal exposure; emissions-reduction habits reduce pollution sources without claiming measurable citywide AQI reductions.",
)


def _pm25_severity_band(pm25: float | None, pm10: float | None) -> str:
    """Map indicative concentration values to severity bands (strictly for prioritization, not NAQI)."""
    bands = ("clean", "moderate", "poor", "very_poor", "severe")
    pm25_band = "clean"
    if pm25 is not None:
        if pm25 > 250:
            pm25_band = "severe"
        elif pm25 >= 121:
            pm25_band = "very_poor"
        elif pm25 >= 91:
            pm25_band = "poor"
        elif pm25 >= 61:
            pm25_band = "moderate"

    pm10_band = "clean"
    if pm10 is not None:
        if pm10 > 430:
            pm10_band = "severe"
        elif pm10 >= 351:
            pm10_band = "very_poor"
        elif pm10 >= 251:
            pm10_band = "poor"
        elif pm10 >= 101:
            pm10_band = "moderate"

    if pm25 is None and pm10 is None:
        return "unavailable"
    return max(pm25_band, pm10_band, key=bands.index)


def _fresh_measured_value(measurement: PollutantMeasurement | None) -> PollutantMeasurement | None:
    if (
        measurement is None
        or measurement.classification != "measured"
        or measurement.value is None
        or not math.isfinite(measurement.value)
        or measurement.value < 0
        or measurement.is_stale is not False
    ):
        return None
    return measurement


def _fresh_forecast_value(measurement: PollutantMeasurement | None) -> PollutantMeasurement | None:
    if (
        measurement is None
        or measurement.classification != "forecast"
        or measurement.value is None
        or not math.isfinite(measurement.value)
        or measurement.value < 0
        or measurement.is_stale is not False
    ):
        return None
    return measurement


def _assess_measured_freshness(snapshot: EnvironmentalSnapshot) -> str:
    obs = snapshot.ground_observation
    if obs.status in {"unavailable", "unconfigured"} or obs.classification != "measured":
        return "unavailable"
    flags = [
        m.is_stale
        for m in obs.pollutants.values()
        if m.value is not None and math.isfinite(m.value) and m.value >= 0
    ]
    if not flags:
        if obs.freshness.is_stale:
            return "stale"
        return "unverified"
    if all(f is False for f in flags):
        return "fresh"
    if all(f is True for f in flags):
        return "stale"
    if any(f is False for f in flags):
        return "mixed"
    return "unverified"


def _assess_forecast_bundle_freshness(snapshot: EnvironmentalSnapshot) -> str:
    fc = snapshot.forecast
    if fc.status in {"unavailable", "unconfigured"} or fc.classification != "forecast":
        return "unavailable"
    if fc.status == "stale" or fc.freshness.is_stale:
        return "stale"
    return "fresh"


def _assess_forecast_pollutant_freshness(snapshot: EnvironmentalSnapshot) -> str:
    """Assess current forecast pollutant usability with documented bundle-freshness precedence.

    Precedence rules:
    1. Unavailable / non-forecast containing bundle -> "unavailable".
    2. Stale containing bundle (`fc.status == "stale"` or `fc.freshness.is_stale=True`) ->
       "stale", overriding individual `PollutantMeasurement.is_stale=False` flags so a stale
       bundle never reports pollutants as "fresh".
    3. Otherwise aggregate `is_stale` across finite, non-negative forecast pollutant values;
       invalid/non-finite/negative values are ignored and cannot produce a "fresh" status.
    """
    fc = snapshot.forecast
    if fc.status in {"unavailable", "unconfigured"} or fc.classification != "forecast":
        return "unavailable"
    if fc.status == "stale" or fc.freshness.is_stale:
        return "stale"
    flags = [
        m.is_stale
        for m in fc.current_pollutants.values()
        if (
            m.value is not None
            and math.isfinite(m.value)
            and m.value >= 0
            and m.classification == "forecast"
        )
    ]
    if not flags:
        return "unverified"
    if all(f is False for f in flags):
        return "fresh"
    if all(f is True for f in flags):
        return "stale"
    if any(f is False for f in flags):
        return "mixed"
    return "unverified"


def _select_lowest_forecast_window(
    hourly: list[HourlyForecastPointNormalized],
) -> tuple[HourlyForecastPointNormalized | None, float | None]:
    best_point: HourlyForecastPointNormalized | None = None
    best_pm25: float | None = None
    for point in hourly[:24]:
        if point.timestamp.tzinfo is None or point.timestamp.utcoffset() is None:
            continue
        pm25 = _fresh_forecast_value(point.pollutants.get("pm2_5"))
        if pm25 is None or pm25.value is None:
            continue
        if best_pm25 is None or pm25.value < best_pm25:
            best_pm25 = pm25.value
            best_point = point
    return best_point, best_pm25


@dataclass(frozen=True)
class _EvaluatedIndoorObservation:
    item: IndoorObservationInput
    category: str  # "fresh_measured", "stale_measured", "estimated", "unavailable"
    rejection_reason: str | None = None


def _evaluate_indoor_observations(
    household: HouseholdContextInput,
    evaluated_at: datetime,
    stale_minutes: int,
    future_skew_minutes: int,
) -> tuple[list[_EvaluatedIndoorObservation], str]:
    eval_utc = evaluated_at.astimezone(timezone.utc)
    max_age = timedelta(minutes=stale_minutes)
    max_future = timedelta(minutes=future_skew_minutes)

    results: list[_EvaluatedIndoorObservation] = []
    for z in household.indoor_observations:
        if z.classification == "unavailable":
            results.append(_EvaluatedIndoorObservation(z, "unavailable", "unavailable classification"))
            continue
        if z.classification in {"estimate", "forecast"}:
            results.append(
                _EvaluatedIndoorObservation(
                    z, "estimated", f"non-measured classification '{z.classification}'"
                )
            )
            continue
        # Explicitly classified as measured: derive freshness from observed_at vs evaluated_at,
        # while honoring explicit is_stale=True as an additional exclusion signal.
        if z.is_stale is True:
            results.append(
                _EvaluatedIndoorObservation(z, "stale_measured", "explicitly marked stale (is_stale=True)")
            )
            continue
        if z.observed_at is None:
            results.append(
                _EvaluatedIndoorObservation(z, "unavailable", "missing observed_at timestamp")
            )
            continue
        obs_utc = z.observed_at.astimezone(timezone.utc)
        if obs_utc > eval_utc + max_future:
            results.append(
                _EvaluatedIndoorObservation(
                    z,
                    "unavailable",
                    f"future-dated beyond {future_skew_minutes}m clock-skew allowance",
                )
            )
            continue
        if (eval_utc - obs_utc) > max_age:
            results.append(
                _EvaluatedIndoorObservation(
                    z,
                    "stale_measured",
                    f"older than {stale_minutes}m maximum indoor observation age",
                )
            )
            continue
        if z.pm2_5 is None and z.pm10 is None:
            results.append(
                _EvaluatedIndoorObservation(z, "unavailable", "missing particulate concentrations")
            )
            continue
        results.append(_EvaluatedIndoorObservation(z, "fresh_measured", None))

    present_types = {r.category for r in results if r.category != "unavailable"}
    if not present_types:
        status = "unavailable"
    elif len(present_types) > 1:
        status = "mixed"
    else:
        status = next(iter(present_types))
    return results, status


def _assess_household_summary(
    household: HouseholdContextInput,
    evaluated_indoor: list[_EvaluatedIndoorObservation],
) -> HouseholdContextSummary:
    scalar_fields = (
        "occupants_count",
        "has_children",
        "has_older_adults",
        "respiratory_sensitivity",
        "home_type",
        "has_hepa_purifier",
        "has_kitchen_exhaust",
        "supports_cross_ventilation",
        "budget_tier",
        "commute_mode",
        "outdoor_exercise_planned",
        "outdoor_window_preference",
        "uses_solid_fuel_or_incense",
        "masks_available",
    )
    provided: list[str] = []
    explicit_false: list[str] = []
    unknown: list[str] = []
    for name in scalar_fields:
        val = getattr(household, name)
        if val is None:
            unknown.append(name)
        elif val is False:
            explicit_false.append(name)
            provided.append(name)
        else:
            provided.append(name)

    return HouseholdContextSummary(
        provided_fields=provided,
        explicit_false_fields=explicit_false,
        unknown_fields=unknown,
        indoor_zones_count=len(household.indoor_observations),
        fresh_measured_indoor_zones=sum(1 for r in evaluated_indoor if r.category == "fresh_measured"),
        stale_measured_indoor_zones=sum(1 for r in evaluated_indoor if r.category == "stale_measured"),
        estimated_indoor_zones=sum(1 for r in evaluated_indoor if r.category == "estimated"),
        unavailable_or_invalid_indoor_zones=sum(
            1 for r in evaluated_indoor if r.category == "unavailable"
        ),
    )


def _distill_environment(
    payload: DecisionEngineInput,
) -> tuple[EvaluatedEnvironmentalContext, EvidenceAssessment]:
    snapshot = payload.snapshot
    interp = payload.interpretation
    household = payload.household
    eval_at = (payload.evaluated_at or datetime.now(timezone.utc)).astimezone(timezone.utc)

    obs = snapshot.ground_observation
    naqi = interp.indian_naqi
    naqi_valid = naqi.status == "valid" and naqi.classification == "measured"

    pm25_m = _fresh_measured_value(obs.pollutants.get("pm2_5"))
    pm10_m = _fresh_measured_value(obs.pollutants.get("pm10"))
    fresh_measured_pm25 = pm25_m.value if pm25_m else None
    fresh_measured_pm10 = pm10_m.value if pm10_m else None
    fresh_measured_ts = (
        (pm25_m.observed_at if pm25_m else None)
        or (pm10_m.observed_at if pm10_m else None)
        or obs.freshness.observed_at
    )

    fc = snapshot.forecast
    forecast_available = fc.status == "available" and fc.classification == "forecast"
    forecast_fresh = forecast_available and not fc.freshness.is_stale
    forecast_bundle_freshness = _assess_forecast_bundle_freshness(snapshot)
    forecast_pollutant_freshness = _assess_forecast_pollutant_freshness(snapshot)
    fc_pm25_m = _fresh_forecast_value(fc.current_pollutants.get("pm2_5")) if forecast_fresh else None
    fc_pm10_m = _fresh_forecast_value(fc.current_pollutants.get("pm10")) if forecast_fresh else None
    forecast_pm25 = fc_pm25_m.value if fc_pm25_m else None
    forecast_pm10 = fc_pm10_m.value if fc_pm10_m else None
    forecast_pollutant_obs_at = (
        (fc_pm25_m.observed_at if fc_pm25_m else None)
        or (fc_pm10_m.observed_at if fc_pm10_m else None)
        or fc.freshness.observed_at
    )
    us_aqi = next((m.value for m in fc.current_model_indices if m.index_system == "us_aqi"), None) if forecast_fresh else None
    eaqi = next((m.value for m in fc.current_model_indices if m.index_system == "european_aqi"), None) if forecast_fresh else None

    evaluated_indoor, indoor_status = _evaluate_indoor_observations(
        household,
        evaluated_at=eval_at,
        stale_minutes=payload.indoor_stale_minutes,
        future_skew_minutes=payload.indoor_future_skew_minutes,
    )
    best_indoor_eval = max(
        (
            r
            for r in evaluated_indoor
            if r.category == "fresh_measured" and r.item.pm2_5 is not None
        ),
        key=lambda r: r.item.pm2_5 or 0.0,
        default=None,
    )
    best_indoor = best_indoor_eval.item if best_indoor_eval else None
    fresh_indoor_pm25 = best_indoor.pm2_5 if best_indoor else None

    # Determine evidence tier & severity band strictly without substituting forecast for measured NAQI
    if naqi_valid:
        tier = "measured_naqi"
        cat_map = {
            "Severe": "severe",
            "Very Poor": "very_poor",
            "Poor": "poor",
            "Moderate": "moderate",
            "Satisfactory": "clean",
            "Good": "clean",
        }
        severity_band = cat_map.get(naqi.category or "", "clean")
    elif fresh_measured_pm25 is not None or fresh_measured_pm10 is not None:
        tier = "measured_station_snapshot"
        severity_band = _pm25_severity_band(fresh_measured_pm25, fresh_measured_pm10)
    elif forecast_fresh and (forecast_pm25 is not None or forecast_pm10 is not None):
        tier = "forecast_only"
        severity_band = _pm25_severity_band(forecast_pm25, forecast_pm10)
    else:
        tier = "unavailable"
        severity_band = "unavailable"

    outdoor_ref_pm25 = fresh_measured_pm25 if fresh_measured_pm25 is not None else forecast_pm25
    indoor_higher = bool(
        fresh_indoor_pm25 is not None
        and outdoor_ref_pm25 is not None
        and fresh_indoor_pm25 > outdoor_ref_pm25 + 15.0
    )

    # Detect conflicts cleanly across streams
    conflicts: list[EvidenceConflict] = []
    if fresh_measured_pm25 is not None and forecast_pm25 is not None:
        measured_band = _pm25_severity_band(fresh_measured_pm25, None)
        fc_band = _pm25_severity_band(forecast_pm25, None)
        if abs(fresh_measured_pm25 - forecast_pm25) >= 60.0 and measured_band != fc_band:
            conflicts.append(
                EvidenceConflict(
                    topic="Measured ground station vs. Open-Meteo model forecast PM2.5",
                    measured_summary=f"Ground station PM2.5={fresh_measured_pm25:g} µg/m³ ({measured_band}).",
                    forecast_summary=f"Forecast model PM2.5={forecast_pm25:g} µg/m³ ({fc_band}).",
                    resolution="Measured ground observations govern current exposure priority; forecast divergence is flagged as an uncertainty.",
                )
            )
    if indoor_higher and outdoor_ref_pm25 is not None and fresh_indoor_pm25 is not None:
        conflicts.append(
            EvidenceConflict(
                topic="Indoor PM2.5 higher than outdoor reference",
                measured_summary=f"Indoor zone '{best_indoor.zone_name if best_indoor else 'home'}' PM2.5={fresh_indoor_pm25:g} µg/m³.",
                forecast_summary=f"Outdoor reference PM2.5={outdoor_ref_pm25:g} µg/m³.",
                resolution="Indoor particle source control and ventilation take priority over sealing the home.",
            )
        )

    limitations: list[str] = []
    if naqi.status != "valid" and naqi.reason:
        limitations.append(naqi.reason)
    measured_freshness = _assess_measured_freshness(snapshot)
    if measured_freshness in {"stale", "mixed", "unverified"}:
        limitations.append(f"Ground-station freshness status is '{measured_freshness}'; stale or unverified readings cannot escalate official exposure alerts.")
    if forecast_bundle_freshness == "stale":
        limitations.append(
            "Forecast bundle freshness is stale; all forecast pollutants and hourly windows are excluded regardless of individual entry flags."
        )
    elif forecast_pollutant_freshness in {"stale", "mixed", "unverified"}:
        limitations.append(
            f"Forecast pollutant freshness status is '{forecast_pollutant_freshness}'; stale or unverified forecast pollutants are excluded."
        )
    if any(
        m.value is not None and (not math.isfinite(m.value) or m.value < 0)
        for m in fc.current_pollutants.values()
    ):
        limitations.append(
            "Invalid or non-finite forecast pollutant values were detected and excluded."
        )
    if tier == "forecast_only":
        limitations.append("Fresh measured station PM2.5/PM10 is absent; recommendations below rely strictly on fresh forecast estimates.")
    excluded_indoor_reasons = [
        f"'{r.item.zone_name}' ({r.rejection_reason})"
        for r in evaluated_indoor
        if r.category != "fresh_measured" and r.rejection_reason
    ]
    if excluded_indoor_reasons:
        limitations.append(
            "Excluded non-eligible indoor observations from measured indoor triggers: "
            + "; ".join(excluded_indoor_reasons)
            + "."
        )
    for conflict in conflicts:
        limitations.append(conflict.resolution)

    naqi_obs_at = None
    if naqi_valid and naqi.dominant_pollutant and naqi.dominant_pollutant in naqi.pollutant_results:
        naqi_obs_at = naqi.pollutant_results[naqi.dominant_pollutant].observed_at

    lowest_window, lowest_pm25 = (
        _select_lowest_forecast_window(fc.hourly) if forecast_fresh else (None, None)
    )
    has_signal = tier != "unavailable" or fresh_indoor_pm25 is not None

    ctx = EvaluatedEnvironmentalContext(
        naqi_valid=naqi_valid,
        naqi_value=naqi.aqi,
        naqi_category=naqi.category,
        naqi_exceeds_severe=naqi.exceeds_severe_threshold,
        naqi_dominant_pollutant=naqi.dominant_pollutant,
        naqi_observed_at=naqi_obs_at or fresh_measured_ts,
        measured_source=obs.source if obs.status == "available" else None,
        measured_freshness_status=measured_freshness,
        fresh_measured_pm25=fresh_measured_pm25,
        fresh_measured_pm10=fresh_measured_pm10,
        fresh_measured_observed_at=fresh_measured_ts,
        forecast_available=forecast_available,
        forecast_fresh=forecast_fresh,
        forecast_pollutant_freshness_status=forecast_pollutant_freshness,
        forecast_source=fc.source if forecast_available else None,
        forecast_observed_at=forecast_pollutant_obs_at,
        forecast_pm25=forecast_pm25,
        forecast_pm10=forecast_pm10,
        forecast_us_aqi=us_aqi,
        forecast_european_aqi=eaqi,
        weather=fc.current_weather if forecast_fresh else None,
        lowest_forecast_window=lowest_window,
        lowest_forecast_pm25=lowest_pm25,
        fresh_indoor_pm25=fresh_indoor_pm25,
        fresh_indoor_zone=best_indoor.zone_name if best_indoor else None,
        fresh_indoor_observed_at=best_indoor.observed_at if best_indoor else None,
        indoor_higher_than_outdoor=indoor_higher,
        has_any_pollution_signal=has_signal,
        severity_band=severity_band,
        evidence_tier=tier,
    )

    assessment = EvidenceAssessment(
        naqi_status=naqi.status,
        naqi_value=naqi.aqi,
        naqi_category=naqi.category,
        measured_station_status=obs.status,
        measured_freshness_status=measured_freshness,  # type: ignore[arg-type]
        measured_source=obs.source if obs.status not in {"unavailable", "unconfigured"} else None,
        measured_observed_at=obs.freshness.observed_at,
        forecast_status=fc.status,
        forecast_bundle_freshness_status=forecast_bundle_freshness,  # type: ignore[arg-type]
        forecast_pollutant_freshness_status=forecast_pollutant_freshness,  # type: ignore[arg-type]
        forecast_source=fc.source if fc.status != "unavailable" else None,
        forecast_observed_at=fc.freshness.observed_at,
        indoor_status=indoor_status,  # type: ignore[arg-type]
        indoor_max_age_minutes=payload.indoor_stale_minutes,
        indoor_future_skew_minutes=payload.indoor_future_skew_minutes,
        household_context=_assess_household_summary(household, evaluated_indoor),
        conflicts=conflicts,
        limitations=limitations,
    )
    return ctx, assessment


def _sort_key(item: RecommendationItem) -> tuple[int, int, int, int, int, str]:
    p = item.prioritization
    return (
        -priority_weight(p.priority_level),
        -p.total_score,
        -p.severity_score,
        -p.relevance_score,
        -p.feasibility_score,
        item.id,
    )


def evaluate_recommendations(
    payload: DecisionEngineInput,
    rules: tuple[DecisionRuleSpec, ...] = DECISION_RULES,
) -> RecommendationResponse:
    """Evaluate all deterministic rules and return prioritized, explainable recommendations."""
    ctx, assessment = _distill_environment(payload)
    household = payload.household
    excluded = set(household.excluded_categories)

    candidates: list[tuple[DecisionRuleSpec, RecommendationItem]] = []
    suppressed: list[SuppressedRuleNote] = []
    seen_ids: set[str] = set()

    for spec in rules:
        if spec.rule_id in seen_ids:
            suppressed.append(
                SuppressedRuleNote(
                    rule_id=spec.rule_id,
                    suppression_type="duplicate_group",
                    reason="Duplicate rule ID skipped.",
                )
            )
            continue
        seen_ids.add(spec.rule_id)

        if spec.category in excluded:
            suppressed.append(
                SuppressedRuleNote(
                    rule_id=spec.rule_id,
                    suppression_type="excluded_by_preference",
                    reason=f"Category '{spec.category}' was excluded by household preferences.",
                )
            )
            continue

        match = spec.evaluator(ctx, household, payload.include_general_precaution_when_unavailable)
        if not match.matched:
            if match.suppression_type and match.suppression_reason:
                suppressed.append(
                    SuppressedRuleNote(
                        rule_id=spec.rule_id,
                        suppression_type=match.suppression_type,  # type: ignore[arg-type]
                        reason=match.suppression_reason,
                    )
                )
            continue

        total_score = match.severity_score + match.relevance_score + match.feasibility_score
        evidence_bases: list[EvidenceBasis] = []
        for cit in match.supporting_evidence:
            if cit.basis not in evidence_bases:
                evidence_bases.append(cit.basis)

        item = RecommendationItem(
            id=spec.rule_id,
            rule_version=spec.rule_version,
            goal_type=spec.goal_type,
            category=spec.category,
            title=match.title_override or spec.title,
            description=match.description_override or spec.description,
            reason=match.reason,
            supporting_evidence=list(match.supporting_evidence),
            applicable_conditions=list(match.applicable_conditions),
            required_household_context=list(match.required_context),
            priority=match.priority,
            priority_order=1,
            effort=spec.effort,
            cost_classification=spec.cost_classification,
            confidence=match.confidence,
            evidence_bases=evidence_bases,
            limitations=list(match.limitations),
            prerequisites=list(match.prerequisites),
            prioritization=PrioritizationScore(
                priority_level=match.priority,
                priority_rank=1,
                severity_score=match.severity_score,
                relevance_score=match.relevance_score,
                feasibility_score=match.feasibility_score,
                total_score=total_score,
                rule_id=spec.rule_id,
            ),
        )
        candidates.append((spec, item))

    # Deterministic sort before resolving mutually exclusive conflict groups
    candidates.sort(key=lambda pair: _sort_key(pair[1]))

    chosen: list[RecommendationItem] = []
    winning_groups: dict[str, str] = {}
    for spec, item in candidates:
        if spec.conflict_group and spec.conflict_group in winning_groups:
            suppressed.append(
                SuppressedRuleNote(
                    rule_id=item.id,
                    suppression_type="conflict_resolution",
                    reason=f"Mutually exclusive with higher-priority recommendation '{winning_groups[spec.conflict_group]}' in group '{spec.conflict_group}'.",
                )
            )
            continue
        if spec.conflict_group:
            winning_groups[spec.conflict_group] = item.id
        chosen.append(item)

    if len(chosen) > payload.max_recommendations:
        for dropped in chosen[payload.max_recommendations :]:
            suppressed.append(
                SuppressedRuleNote(
                    rule_id=dropped.id,
                    suppression_type="max_limit",
                    reason=f"Omitted because max_recommendations={payload.max_recommendations} was reached.",
                )
            )
        chosen = chosen[: payload.max_recommendations]

    # Assign 1-indexed priority_order and prioritization.priority_rank cleanly
    final_items: list[RecommendationItem] = []
    for idx, item in enumerate(chosen, start=1):
        updated_prio = item.prioritization.model_copy(update={"priority_rank": idx})
        final_items.append(
            item.model_copy(update={"priority_order": idx, "prioritization": updated_prio})
        )

    exposure_count = sum(1 for r in final_items if r.goal_type == "exposure_protection")
    emissions_count = sum(1 for r in final_items if r.goal_type == "emissions_reduction")

    empty_reason: str | None = None
    if not final_items:
        if payload.max_recommendations == 0:
            empty_reason = "No recommendations emitted because max_recommendations=0."
        elif ctx.severity_band == "unavailable":
            empty_reason = "No recommendations emitted because fresh measured and forecast air-quality evidence is unavailable and general precautions were disabled or excluded."
        else:
            empty_reason = "No applicable rules matched current environmental conditions, household feasibility constraints, and category preferences."

    evaluated_at = payload.evaluated_at or datetime.now(timezone.utc)
    return RecommendationResponse(
        engine_version=ENGINE_VERSION,
        rule_catalogue_version=RULE_CATALOGUE_VERSION,
        location=payload.snapshot.location,
        evidence=assessment,
        recommendations=final_items,
        exposure_protection_count=exposure_count,
        emissions_reduction_count=emissions_count,
        suppressed_rules=suppressed,
        empty_reason=empty_reason,
        safety_disclaimers=list(_STANDARD_SAFETY_DISCLAIMERS),
        evaluated_at=evaluated_at,
    )
