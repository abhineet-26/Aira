"""Versioned deterministic rule catalogue and evidence helpers for Phase 4.

Separates two distinct outcome goals strictly:
- `exposure_protection`: reduces household members' inhaled pollutant exposure.
- `emissions_reduction`: reduces pollution-generating activities without claiming
  that individual habits directly lower neighborhood ambient AQI measurements.
"""

from collections.abc import Callable
from dataclasses import dataclass

from app.schemas.decision import (
    ConfidenceLevel,
    CostTier,
    EffortLevel,
    EvidenceBasis,
    EvidenceCitation,
    HouseholdContextInput,
    PriorityLevel,
    RecommendationCategory,
    RecommendationGoal,
)
from app.schemas.environmental import HourlyForecastPointNormalized, WeatherSnapshot

RULE_CATALOGUE_VERSION = "2026.04.1"

_PRIORITY_RANK_WEIGHT: dict[PriorityLevel, int] = {
    "critical": 4,
    "high": 3,
    "medium": 2,
    "low": 1,
}

_NAQI_SEVERITY_POINTS: dict[str, int] = {
    "Severe": 40,
    "Very Poor": 35,
    "Poor": 28,
    "Moderate": 18,
    "Satisfactory": 8,
    "Good": 4,
}


@dataclass(frozen=True)
class EvaluatedEnvironmentalContext:
    """Distilled, deterministic environmental signals preserving source boundaries."""

    naqi_valid: bool
    naqi_value: int | None
    naqi_category: str | None
    naqi_exceeds_severe: bool
    naqi_dominant_pollutant: str | None
    naqi_observed_at: object
    measured_source: str | None
    measured_freshness_status: str
    fresh_measured_pm25: float | None
    fresh_measured_pm10: float | None
    fresh_measured_observed_at: object
    forecast_available: bool
    forecast_fresh: bool
    forecast_pollutant_freshness_status: str
    forecast_source: str | None
    forecast_observed_at: object
    forecast_pm25: float | None
    forecast_pm10: float | None
    forecast_us_aqi: float | None
    forecast_european_aqi: float | None
    weather: WeatherSnapshot | None
    lowest_forecast_window: HourlyForecastPointNormalized | None
    lowest_forecast_pm25: float | None
    fresh_indoor_pm25: float | None
    fresh_indoor_zone: str | None
    fresh_indoor_observed_at: object
    indoor_higher_than_outdoor: bool
    has_any_pollution_signal: bool
    severity_band: str  # "severe", "very_poor", "poor", "moderate", "clean", "unavailable"
    evidence_tier: str  # "measured_naqi", "measured_station_snapshot", "forecast_only", "unavailable"


@dataclass(frozen=True)
class RuleMatchResult:
    """Outcome produced when evaluating one rule against evidence and household context."""

    matched: bool = False
    priority: PriorityLevel = "medium"
    severity_score: int = 0
    relevance_score: int = 0
    feasibility_score: int = 0
    confidence: ConfidenceLevel = "medium"
    reason: str = ""
    supporting_evidence: tuple[EvidenceCitation, ...] = ()
    applicable_conditions: tuple[str, ...] = ()
    required_context: tuple[str, ...] = ()
    limitations: tuple[str, ...] = ()
    prerequisites: tuple[str, ...] = ()
    suppression_type: str | None = None
    suppression_reason: str | None = None
    title_override: str | None = None
    description_override: str | None = None


@dataclass(frozen=True)
class DecisionRuleSpec:
    """Declarative specification of a single deterministic decision rule."""

    rule_id: str
    rule_version: str
    goal_type: RecommendationGoal
    category: RecommendationCategory
    conflict_group: str | None
    effort: EffortLevel
    cost_classification: CostTier
    title: str
    description: str
    evaluator: Callable[[EvaluatedEnvironmentalContext, HouseholdContextInput, bool], RuleMatchResult]


def priority_weight(level: PriorityLevel) -> int:
    return _PRIORITY_RANK_WEIGHT[level]


def _sensitive_member_present(household: HouseholdContextInput) -> bool:
    return bool(
        household.has_children is True
        or household.has_older_adults is True
        or household.respiratory_sensitivity is True
    )


def _sensitivity_labels(household: HouseholdContextInput) -> list[str]:
    labels: list[str] = []
    if household.has_children is True:
        labels.append("children in household")
    if household.has_older_adults is True:
        labels.append("older adults in household")
    if household.respiratory_sensitivity is True:
        labels.append("respiratory sensitivity preference noted")
    return labels


def _has_budget_for(household: HouseholdContextInput, cost: CostTier) -> bool:
    if household.budget_tier is None:
        return cost in {"free", "low_cost"}
    if household.budget_tier == "free":
        return cost == "free"
    if household.budget_tier == "low_cost":
        return cost in {"free", "low_cost"}
    return True


def _outdoor_evidence_citation(ctx: EvaluatedEnvironmentalContext) -> EvidenceCitation | None:
    if ctx.naqi_valid:
        label = (
            f"Verified measured Indian NAQI is Severe (score withheld >BP_400)"
            if ctx.naqi_exceeds_severe
            else f"Verified measured Indian NAQI is {ctx.naqi_value} ({ctx.naqi_category})"
        )
        return EvidenceCitation(
            basis="measured_naqi",
            classification="measured",
            source=ctx.measured_source,
            summary=f"{label}; dominant pollutant: {ctx.naqi_dominant_pollutant or 'verified station reading'}.",
            observed_at=ctx.naqi_observed_at,
            is_stale=False,
        )
    if ctx.fresh_measured_pm25 is not None or ctx.fresh_measured_pm10 is not None:
        parts = []
        if ctx.fresh_measured_pm25 is not None:
            parts.append(f"PM2.5={ctx.fresh_measured_pm25:g} µg/m³")
        if ctx.fresh_measured_pm10 is not None:
            parts.append(f"PM10={ctx.fresh_measured_pm10:g} µg/m³")
        return EvidenceCitation(
            basis="measured_station_snapshot",
            classification="measured",
            source=ctx.measured_source,
            summary=(
                "Fresh single-timestamp ground-station reading ("
                + ", ".join(parts)
                + "); does not establish 24h official CPCB NAQI."
            ),
            observed_at=ctx.fresh_measured_observed_at,
            is_stale=False,
        )
    if ctx.forecast_available and ctx.forecast_fresh and (ctx.forecast_pm25 is not None or ctx.forecast_pm10 is not None):
        parts = []
        if ctx.forecast_pm25 is not None:
            parts.append(f"PM2.5={ctx.forecast_pm25:g} µg/m³")
        if ctx.forecast_pm10 is not None:
            parts.append(f"PM10={ctx.forecast_pm10:g} µg/m³")
        return EvidenceCitation(
            basis="forecast_model",
            classification="forecast",
            source=ctx.forecast_source,
            summary="Model forecast estimates (" + ", ".join(parts) + "; not a CPCB station measurement).",
            observed_at=ctx.forecast_observed_at,
            is_stale=False,
        )
    return None


def _base_severity_points(ctx: EvaluatedEnvironmentalContext) -> int:
    if ctx.naqi_valid and ctx.naqi_category in _NAQI_SEVERITY_POINTS:
        return _NAQI_SEVERITY_POINTS[ctx.naqi_category]
    if ctx.evidence_tier == "measured_station_snapshot":
        return {"severe": 28, "very_poor": 26, "poor": 22, "moderate": 14, "clean": 4}.get(
            ctx.severity_band, 4
        )
    if ctx.evidence_tier == "forecast_only":
        return {"severe": 20, "very_poor": 18, "poor": 16, "moderate": 12, "clean": 4}.get(
            ctx.severity_band, 4
        )
    return 2


def _confidence_from_tier(ctx: EvaluatedEnvironmentalContext) -> ConfidenceLevel:
    if ctx.evidence_tier == "measured_naqi":
        return "high"
    if ctx.evidence_tier == "measured_station_snapshot":
        return "medium"
    return "low"


def _tier_limitation_note(ctx: EvaluatedEnvironmentalContext) -> list[str]:
    if ctx.evidence_tier == "measured_station_snapshot":
        return [
            "Derived from fresh single-timestamp station readings rather than a 16-hour verified CPCB 24h NAQI."
        ]
    if ctx.evidence_tier == "forecast_only":
        return [
            "Based solely on model forecasts because fresh verified ground-station measurements are unavailable; actual local concentrations may differ."
        ]
    return []


def _eval_outdoor_curtail_high(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if ctx.severity_band not in {"severe", "very_poor", "poor"}:
        return RuleMatchResult(matched=False)

    citation = _outdoor_evidence_citation(ctx)
    if citation is None:
        return RuleMatchResult(matched=False, suppression_type="missing_evidence", suppression_reason="No supporting air quality evidence.")

    sensitive = _sensitive_member_present(household)
    sens_labels = _sensitivity_labels(household)
    if ctx.evidence_tier == "measured_naqi":
        prio: PriorityLevel = "critical" if (ctx.severity_band in {"severe", "very_poor"} or sensitive) else "high"
    elif ctx.evidence_tier == "measured_station_snapshot":
        prio = "high"
    else:
        prio = "medium"

    rel = 16 + (12 if sensitive else 0) + (4 if household.outdoor_exercise_planned is True else 0)
    ev = [citation]
    if sensitive:
        ev.append(
            EvidenceCitation(
                basis="household_context",
                classification="measured",
                source="household_input",
                summary="Household flagged priority sensitivity: " + ", ".join(sens_labels) + ".",
            )
        )

    return RuleMatchResult(
        matched=True,
        priority=prio,
        severity_score=_base_severity_points(ctx),
        relevance_score=min(rel, 30),
        feasibility_score=28,
        confidence=_confidence_from_tier(ctx),
        reason=(
            f"High outdoor pollution ({ctx.severity_band.replace('_', ' ')}) increases inhaled dose during prolonged outdoor exertion"
            + (f", particularly given {', '.join(sens_labels)}." if sensitive else ".")
        ),
        supporting_evidence=tuple(ev),
        applicable_conditions=(f"severity_band={ctx.severity_band}", f"evidence_tier={ctx.evidence_tier}"),
        required_context=tuple(sens_labels) if sens_labels else ("optional_household_sensitivities",),
        limitations=tuple(
            _tier_limitation_note(ctx)
            + ["General precautionary exposure guidance; not clinical or medical advice."]
        ),
        prerequisites=("Safe indoor space available to pause non-essential outdoor exertion.",),
    )


def _eval_outdoor_retime_moderate(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if ctx.severity_band != "moderate" and not (
        ctx.severity_band in {"poor", "very_poor"} and ctx.lowest_forecast_window is not None
    ):
        return RuleMatchResult(matched=False)
    if household.outdoor_exercise_planned is False and household.outdoor_window_preference is None:
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household",
            suppression_reason="Household explicitly indicated outdoor exercise is not planned.",
        )

    ev: list[EvidenceCitation] = []
    outdoor_cit = _outdoor_evidence_citation(ctx)
    if outdoor_cit:
        ev.append(outdoor_cit)
    window_note = "midday/early afternoon when inversion typically lifts"
    if ctx.lowest_forecast_window is not None and ctx.lowest_forecast_pm25 is not None:
        ts_str = ctx.lowest_forecast_window.timestamp.isoformat()
        val_note = f" (forecast PM2.5={ctx.lowest_forecast_pm25:g} µg/m³)"
        window_note = f"around {ts_str}{val_note}"
        ev.append(
            EvidenceCitation(
                basis="forecast_model",
                classification="forecast",
                source=ctx.forecast_source,
                summary=f"Lowest fresh forecast concentration window identified around {ts_str}{val_note}.",
                observed_at=ctx.lowest_forecast_window.timestamp,
                is_stale=False,
            )
        )

    sensitive = _sensitive_member_present(household)
    rel = 14 + (10 if household.outdoor_exercise_planned is True else 0) + (6 if sensitive else 0)
    prio: PriorityLevel = "medium" if (ctx.severity_band == "moderate" or sensitive) else "low"
    return RuleMatchResult(
        matched=True,
        priority=prio,
        severity_score=_base_severity_points(ctx),
        relevance_score=min(rel, 30),
        feasibility_score=24,
        confidence="medium" if ctx.naqi_valid else "low",
        reason="Shifting essential errands or light outdoor walks toward lower-pollution hours helps lower cumulative exposure.",
        supporting_evidence=tuple(ev),
        applicable_conditions=(f"severity_band={ctx.severity_band}", "forecast_timing_window"),
        required_context=("outdoor_exercise_planned or flexible daily schedule",),
        limitations=(
            *_tier_limitation_note(ctx),
            "Timing window relies on hourly model forecasts, which are estimates rather than measured station guarantees.",
        ),
        prerequisites=("Schedule flexibility to adjust outdoor timing.",),
        description_override=(
            f"Keep outdoor errands or light activity brief and aim for {window_note}; monitor local conditions before stepping out."
        ),
    )


def _eval_outdoor_mask_transit(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if ctx.severity_band not in {"severe", "very_poor", "poor"}:
        return RuleMatchResult(matched=False)
    if household.masks_available is False:
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household",
            suppression_reason="Household indicated masks are unavailable.",
        )
    if household.masks_available is None and not _has_budget_for(household, "low_cost"):
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household",
            suppression_reason="Free-only budget constraint without confirmed masks on hand.",
        )

    citation = _outdoor_evidence_citation(ctx)
    if citation is None:
        return RuleMatchResult(matched=False)

    commute_exposed = household.commute_mode in {"two_wheeler", "walk_or_cycle", "public_transit", "mixed"}
    rel = 16 + (10 if commute_exposed else 0) + (4 if household.masks_available is True else 0)
    prio: PriorityLevel = "high" if (ctx.evidence_tier == "measured_naqi" and ctx.severity_band in {"severe", "very_poor", "poor"}) else "medium"
    return RuleMatchResult(
        matched=True,
        priority=prio,
        severity_score=_base_severity_points(ctx),
        relevance_score=min(rel, 30),
        feasibility_score=26 if household.masks_available is True else 18,
        confidence=_confidence_from_tier(ctx),
        reason="Unavoidable commutes during high particulate episodes increase exposure; well-fitted particulate respirators reduce inhaled particulates when seal is maintained.",
        supporting_evidence=(citation,),
        applicable_conditions=(f"severity_band={ctx.severity_band}", "outdoor_commute_exposure"),
        required_context=("masks_available or low_cost/flexible budget",),
        limitations=(
            *_tier_limitation_note(ctx),
            "Surgical or loose cloth masks do not block fine PM2.5 particles effectively; respirator fit determines actual filtration.",
        ),
        prerequisites=("Clean N95/FFP2 respirator with snug facial seal.",),
    )


def _eval_vent_seal_outdoor_high(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if ctx.severity_band not in {"severe", "very_poor", "poor"}:
        return RuleMatchResult(matched=False)
    if ctx.indoor_higher_than_outdoor and household.has_hepa_purifier is not True:
        return RuleMatchResult(
            matched=False,
            suppression_type="conflict_resolution",
            suppression_reason="Measured indoor PM2.5 exceeds outdoor level without HEPA filtration; sealing windows would trap higher indoor pollution.",
        )

    citation = _outdoor_evidence_citation(ctx)
    if citation is None:
        return RuleMatchResult(matched=False)
    prio: PriorityLevel = "high" if ctx.evidence_tier in {"measured_naqi", "measured_station_snapshot"} else "medium"
    return RuleMatchResult(
        matched=True,
        priority=prio,
        severity_score=_base_severity_points(ctx),
        relevance_score=22 + (6 if household.has_hepa_purifier is True else 0),
        feasibility_score=28,
        confidence=_confidence_from_tier(ctx),
        reason="Keeping windows and doors closed during high outdoor pollution slows polluted air infiltration indoors.",
        supporting_evidence=(citation,),
        applicable_conditions=(f"severity_band={ctx.severity_band}", "outdoor_worse_than_indoor"),
        required_context=("closeable windows/doors",),
        limitations=(
            *_tier_limitation_note(ctx),
            "Ensure unvented indoor combustion (gas cooking without exhaust, incense) does not build up while windows stay closed.",
        ),
        prerequisites=("Ability to close exterior openings without unsafe indoor heat buildup.",),
    )


def _eval_vent_cross_cleaner_window(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if household.supports_cross_ventilation is False:
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household",
            suppression_reason="Household indicated cross-ventilation is not supported.",
        )

    triggered = ctx.severity_band == "clean" or (
        ctx.indoor_higher_than_outdoor and household.has_hepa_purifier is not True
    )
    if not triggered:
        return RuleMatchResult(matched=False)

    ev: list[EvidenceCitation] = []
    outdoor_cit = _outdoor_evidence_citation(ctx)
    if outdoor_cit:
        ev.append(outdoor_cit)
    if ctx.indoor_higher_than_outdoor and ctx.fresh_indoor_pm25 is not None:
        ev.append(
            EvidenceCitation(
                basis="measured_indoor",
                classification="measured",
                source=f"indoor_zone:{ctx.fresh_indoor_zone}",
                summary=f"Fresh measured indoor PM2.5 ({ctx.fresh_indoor_pm25:g} µg/m³) exceeds outdoor PM2.5.",
                observed_at=ctx.fresh_indoor_observed_at,
                is_stale=False,
            )
        )

    prio: PriorityLevel = "high" if ctx.indoor_higher_than_outdoor else "low"
    rel = 24 if ctx.indoor_higher_than_outdoor else 14
    return RuleMatchResult(
        matched=True,
        priority=prio,
        severity_score=24 if ctx.indoor_higher_than_outdoor else _base_severity_points(ctx),
        relevance_score=min(rel + (6 if household.supports_cross_ventilation is True else 0), 30),
        feasibility_score=28,
        confidence=_confidence_from_tier(ctx),
        reason=(
            "Outdoor air is cleaner than measured indoor air; brief cross-ventilation helps flush accumulated indoor particles and CO2."
            if ctx.indoor_higher_than_outdoor
            else "Current outdoor conditions permit brief natural ventilation to refresh indoor air."
        ),
        supporting_evidence=tuple(ev),
        applicable_conditions=("outdoor_clean_or_cleaner_than_indoor",),
        required_context=("supports_cross_ventilation not False",),
        limitations=tuple(_tier_limitation_note(ctx) + ["Check local roadside smoke/dust odors before opening street-facing windows."]),
        prerequisites=("Windows or opposite vents able to open safely.",),
    )


def _eval_vent_low_blh_evening(
    ctx: EvaluatedEnvironmentalContext, _household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if not (ctx.forecast_available and ctx.forecast_fresh and ctx.weather is not None):
        return RuleMatchResult(matched=False)
    blh = ctx.weather.boundary_layer_height_m
    wind = ctx.weather.wind_speed_kmh
    stagnant = (blh is not None and blh <= 300.0) or (wind is not None and wind <= 6.0)
    if not (stagnant and ctx.severity_band in {"moderate", "poor", "very_poor", "severe"}):
        return RuleMatchResult(matched=False)

    details: list[str] = []
    if blh is not None:
        details.append(f"boundary-layer height={blh:g} m")
    if wind is not None:
        details.append(f"wind={wind:g} km/h")
    cit = EvidenceCitation(
        basis="weather_context",
        classification="forecast",
        source=ctx.forecast_source,
        summary="Model weather indicates low atmospheric dispersion (" + ", ".join(details) + ").",
        observed_at=ctx.forecast_observed_at,
        is_stale=False,
    )
    return RuleMatchResult(
        matched=True,
        priority="medium",
        severity_score=_base_severity_points(ctx),
        relevance_score=18,
        feasibility_score=26,
        confidence="low" if ctx.evidence_tier == "forecast_only" else "medium",
        reason="Low wind speed and shallow mixing heights trap surface emissions near ground level during cooler evening/early-morning hours.",
        supporting_evidence=(cit,),
        applicable_conditions=("low_dispersion_weather_forecast", f"severity_band={ctx.severity_band}"),
        required_context=("None required",),
        limitations=("Weather dispersion signals come from Open-Meteo atmospheric forecasts rather than local anemometers.",),
        prerequisites=("None.",),
    )


def _eval_purifier_run_high(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if household.has_hepa_purifier is not True:
        reason = (
            "Household explicitly indicated no HEPA air purifier is available."
            if household.has_hepa_purifier is False
            else "HEPA purifier availability was not supplied; cannot assume equipment ownership."
        )
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household",
            suppression_reason=reason,
        )

    indoor_elevated = ctx.fresh_indoor_pm25 is not None and ctx.fresh_indoor_pm25 >= 35.0
    if ctx.severity_band not in {"moderate", "poor", "very_poor", "severe"} and not indoor_elevated:
        return RuleMatchResult(matched=False)

    ev: list[EvidenceCitation] = []
    outdoor_cit = _outdoor_evidence_citation(ctx)
    if outdoor_cit:
        ev.append(outdoor_cit)
    if ctx.fresh_indoor_pm25 is not None:
        ev.append(
            EvidenceCitation(
                basis="measured_indoor",
                classification="measured",
                source=f"indoor_zone:{ctx.fresh_indoor_zone}",
                summary=f"Fresh measured indoor PM2.5 is {ctx.fresh_indoor_pm25:g} µg/m³.",
                observed_at=ctx.fresh_indoor_observed_at,
                is_stale=False,
            )
        )

    sensitive = _sensitive_member_present(household)
    prio: PriorityLevel = "critical" if (ctx.severity_band == "severe" or indoor_elevated and (ctx.fresh_indoor_pm25 or 0) >= 90 or (sensitive and ctx.severity_band in {"very_poor", "poor"})) else "high"
    sev = max(_base_severity_points(ctx), 30 if (ctx.fresh_indoor_pm25 or 0) >= 90 else 18)
    return RuleMatchResult(
        matched=True,
        priority=prio,
        severity_score=sev,
        relevance_score=30 if sensitive else 26,
        feasibility_score=30,
        confidence="high" if (ctx.naqi_valid or ctx.fresh_indoor_pm25 is not None) else _confidence_from_tier(ctx),
        reason="Operating an existing HEPA purifier in a closed room filters fine particles without introducing outdoor pollution.",
        supporting_evidence=tuple(ev),
        applicable_conditions=("has_hepa_purifier=True", "elevated_outdoor_or_indoor_pm"),
        required_context=("has_hepa_purifier=True",),
        limitations=("Purifier effectiveness depends on room size matching CADR rating, closed doors/windows, and clean filters.",),
        prerequisites=("Working HEPA purifier with usable filter and electricity.",),
    )


def _eval_lowcost_gap_seal(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if household.has_hepa_purifier is True:
        return RuleMatchResult(
            matched=False,
            suppression_type="duplicate_group",
            suppression_reason="Superseded by active HEPA purifier operation.",
        )
    if ctx.severity_band not in {"poor", "very_poor", "severe"}:
        return RuleMatchResult(matched=False)

    citation = _outdoor_evidence_citation(ctx)
    if citation is None:
        return RuleMatchResult(matched=False)
    return RuleMatchResult(
        matched=True,
        priority="high" if ctx.evidence_tier in {"measured_naqi", "measured_station_snapshot"} else "medium",
        severity_score=_base_severity_points(ctx),
        relevance_score=22 if household.has_hepa_purifier is False else 16,
        feasibility_score=28,
        confidence=_confidence_from_tier(ctx),
        reason="When no mechanical HEPA filtration is confirmed, simple physical draught-sealing in sleeping rooms offers zero-cost particle reduction.",
        supporting_evidence=(citation,),
        applicable_conditions=(f"severity_band={ctx.severity_band}", "no_confirmed_hepa_purifier"),
        required_context=("has_hepa_purifier is False or unknown",),
        limitations=(*_tier_limitation_note(ctx), "Does not remove existing indoor-generated particles; avoid indoor smoke while sealed."),
        prerequisites=("Damp cloth or simple door/window draught stopper.",),
    )


def _eval_cooking_exhaust(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if household.has_kitchen_exhaust is False:
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household",
            suppression_reason="Household indicated no kitchen exhaust fan is available.",
        )
    if household.has_kitchen_exhaust is None and ctx.fresh_indoor_pm25 is None and ctx.severity_band == "clean":
        return RuleMatchResult(matched=False)
    if ctx.severity_band not in {"moderate", "poor", "very_poor", "severe"} and not (
        ctx.fresh_indoor_pm25 is not None and ctx.fresh_indoor_pm25 >= 35.0
    ):
        return RuleMatchResult(matched=False)

    ev: list[EvidenceCitation] = []
    cit = _outdoor_evidence_citation(ctx)
    if cit:
        ev.append(cit)
    if ctx.fresh_indoor_pm25 is not None:
        ev.append(
            EvidenceCitation(
                basis="measured_indoor",
                classification="measured",
                source=f"indoor_zone:{ctx.fresh_indoor_zone}",
                summary=f"Fresh indoor PM2.5 reading is {ctx.fresh_indoor_pm25:g} µg/m³.",
                observed_at=ctx.fresh_indoor_observed_at,
                is_stale=False,
            )
        )

    has_exhaust = household.has_kitchen_exhaust is True
    return RuleMatchResult(
        matched=True,
        priority="high" if (has_exhaust and (ctx.fresh_indoor_pm25 or 0) >= 60) else "medium",
        severity_score=max(_base_severity_points(ctx) - 4, 12),
        relevance_score=24 if has_exhaust else 14,
        feasibility_score=28 if has_exhaust else 20,
        confidence=_confidence_from_tier(ctx),
        reason="High-heat cooking generates acute indoor PM2.5 spikes that linger when outdoor smog keeps windows shut.",
        supporting_evidence=tuple(ev),
        applicable_conditions=("windows_often_closed_during_smog_or_elevated_indoor_pm",),
        required_context=("has_kitchen_exhaust=True (or covered-pan low-smoke cooking)",),
        limitations=("Only addresses cooking-related indoor spikes during meal preparation.",),
        prerequisites=("Working kitchen exhaust vent or tightly fitting pot lids.",),
        title_override=(
            "Run kitchen exhaust fan and cover pans while cooking"
            if has_exhaust
            else "Use lids and lower-smoke cooking methods to limit indoor PM spikes"
        ),
    )


def _eval_clean_wet_mop(
    ctx: EvaluatedEnvironmentalContext, _household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    pm10_high = (ctx.fresh_measured_pm10 is not None and ctx.fresh_measured_pm10 > 100.0) or (
        ctx.forecast_pm10 is not None and ctx.forecast_pm10 > 100.0
    ) or ctx.naqi_dominant_pollutant == "pm10"
    if not (pm10_high or ctx.severity_band in {"moderate", "poor", "very_poor", "severe"}):
        return RuleMatchResult(matched=False)

    cit = _outdoor_evidence_citation(ctx)
    if cit is None:
        return RuleMatchResult(matched=False)
    return RuleMatchResult(
        matched=True,
        priority="medium" if pm10_high else "low",
        severity_score=max(_base_severity_points(ctx) - 6, 10),
        relevance_score=22 if pm10_high else 14,
        feasibility_score=30,
        confidence=_confidence_from_tier(ctx),
        reason="Wet mopping removes settled coarse PM10 and fine dust without resuspending particles into breathing height.",
        supporting_evidence=(cit,),
        applicable_conditions=("elevated_pm10_or_particulate_episode",),
        required_context=("None required (zero-cost household habit)",),
        limitations=(*_tier_limitation_note(ctx),),
        prerequisites=("Damp cloth or mop.",),
    )


def _eval_emissions_avoid_indoor_combustion(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if household.uses_solid_fuel_or_incense is False:
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household",
            suppression_reason="Household explicitly confirmed no solid fuel, incense, or indoor smoke sources are used.",
        )
    if household.uses_solid_fuel_or_incense is None and ctx.severity_band not in {
        "moderate",
        "poor",
        "very_poor",
        "severe",
    }:
        return RuleMatchResult(matched=False)

    ev: list[EvidenceCitation] = []
    cit = _outdoor_evidence_citation(ctx)
    if cit:
        ev.append(cit)
    if household.uses_solid_fuel_or_incense is True:
        ev.append(
            EvidenceCitation(
                basis="household_context",
                classification="measured",
                source="household_input",
                summary="Household indicated solid fuel, incense, candles, or smoke-producing coils may be present.",
            )
        )

    explicit_use = household.uses_solid_fuel_or_incense is True
    return RuleMatchResult(
        matched=True,
        priority="high" if explicit_use else "medium",
        severity_score=max(_base_severity_points(ctx) - 2, 14),
        relevance_score=28 if explicit_use else 14,
        feasibility_score=28,
        confidence="high" if explicit_use else _confidence_from_tier(ctx),
        reason="Eliminating indoor combustion removes an avoidable local source of fine particulates and CO at its origin.",
        supporting_evidence=tuple(ev),
        applicable_conditions=("indoor_combustion_reported_or_unconfirmed_during_episode",),
        required_context=("uses_solid_fuel_or_incense=True or None",),
        limitations=(
            "Avoids indoor smoke emissions; does not on its own alter neighborhood-wide ambient AQI.",
        ),
        prerequisites=("Substitute electric or smoke-free lighting/repellent options.",),
    )


def _eval_emissions_commute_shift(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if household.commute_mode not in {"car_or_cab", "two_wheeler", "mixed"}:
        reason = (
            f"Commute mode '{household.commute_mode}' already avoids private motorized tailpipe trips."
            if household.commute_mode is not None
            else "Commute mode not provided; skipping vehicle-trip shift recommendation."
        )
        return RuleMatchResult(
            matched=False,
            suppression_type="infeasible_for_household" if household.commute_mode is not None else "missing_evidence",
            suppression_reason=reason,
        )

    ev: list[EvidenceCitation] = [
        EvidenceCitation(
            basis="household_context",
            classification="measured",
            source="household_input",
            summary=f"Household commute mode reported as '{household.commute_mode}'.",
        )
    ]
    cit = _outdoor_evidence_citation(ctx)
    if cit:
        ev.append(cit)

    return RuleMatchResult(
        matched=True,
        priority="medium" if ctx.severity_band in {"moderate", "poor", "very_poor", "severe"} else "low",
        severity_score=max(_base_severity_points(ctx) - 10, 8),
        relevance_score=24,
        feasibility_score=20,
        confidence="medium",
        reason="Shifting private motorized trips to metro/rail, buses, or combined errands lowers per-trip tailpipe emissions.",
        supporting_evidence=tuple(ev),
        applicable_conditions=(f"commute_mode={household.commute_mode}",),
        required_context=("commute_mode in {car_or_cab, two_wheeler, mixed}",),
        limitations=(
            "Reduces household transport emissions; Aira does not claim an individual commute change measurably lowers city AQI.",
        ),
        prerequisites=("Accessible public transit, carpool, or errand batching option.",),
    )


def _eval_emissions_no_open_burning(
    ctx: EvaluatedEnvironmentalContext, household: HouseholdContextInput, _allow_general: bool
) -> RuleMatchResult:
    if household.home_type not in {"independent_house", "shared_housing", "other", None}:
        return RuleMatchResult(matched=False)
    if ctx.severity_band == "unavailable":
        return RuleMatchResult(matched=False)
    stagnant = ctx.weather is not None and (
        (ctx.weather.wind_speed_kmh is not None and ctx.weather.wind_speed_kmh <= 8.0)
        or (ctx.weather.boundary_layer_height_m is not None and ctx.weather.boundary_layer_height_m <= 350.0)
    )
    if not (stagnant or ctx.severity_band in {"poor", "very_poor", "severe"}):
        return RuleMatchResult(matched=False)

    ev: list[EvidenceCitation] = []
    cit = _outdoor_evidence_citation(ctx)
    if cit:
        ev.append(cit)
    return RuleMatchResult(
        matched=True,
        priority="medium",
        severity_score=max(_base_severity_points(ctx) - 12, 8),
        relevance_score=14 if household.home_type == "independent_house" else 10,
        feasibility_score=28,
        confidence=_confidence_from_tier(ctx),
        reason="Composting or municipal collection of garden waste prevents localized smoke plumes during low-dispersion weather.",
        supporting_evidence=tuple(ev),
        applicable_conditions=("stagnant_weather_or_high_smog",),
        required_context=("Optional home_type context",),
        limitations=("Prevents local open-burning emissions; neighborhood ambient AQI remains driven by regional sources.",),
        prerequisites=("Municipal green-waste collection or composting spot.",),
    )


def _eval_lowcost_unavailable_precaution(
    ctx: EvaluatedEnvironmentalContext, _household: HouseholdContextInput, allow_general: bool
) -> RuleMatchResult:
    if ctx.has_any_pollution_signal or not allow_general:
        return RuleMatchResult(matched=False)

    return RuleMatchResult(
        matched=True,
        priority="low",
        severity_score=4,
        relevance_score=12,
        feasibility_score=30,
        confidence="low",
        reason="Verified ground-station observations and usable forecasts are currently unavailable or stale; check official updates before sustained outdoor exertion.",
        supporting_evidence=(
            EvidenceCitation(
                basis="general_precaution",
                classification="unavailable",
                source="decision_engine",
                summary="Both measured station air quality and usable model forecasts are unavailable or unverified/stale.",
            ),
        ),
        applicable_conditions=("no_fresh_measured_or_forecast_evidence",),
        required_context=("None",),
        limitations=(
            "General precautionary note issued only because environmental feeds are unavailable or stale; no pollution severity is assumed or fabricated.",
        ),
        prerequisites=("None.",),
    )


DECISION_RULES: tuple[DecisionRuleSpec, ...] = (
    DecisionRuleSpec(
        rule_id="EXP-OUTDOOR-CURTAIL-HIGH",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="outdoor_activity",
        conflict_group=None,
        effort="minimal",
        cost_classification="free",
        title="Limit prolonged or strenuous outdoor activity",
        description="Move vigorous exercise indoors, reduce continuous outdoor play for children and older adults, and keep outdoor trips short while pollution remains elevated.",
        evaluator=_eval_outdoor_curtail_high,
    ),
    DecisionRuleSpec(
        rule_id="EXP-OUTDOOR-RETIME-MODERATE",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="outdoor_activity",
        conflict_group=None,
        effort="low",
        cost_classification="free",
        title="Shift outdoor activity toward lower-concentration hours",
        description="Aim for brief outdoor errands during the lowest forecast-concentration window and pause if visibility or haze worsens.",
        evaluator=_eval_outdoor_retime_moderate,
    ),
    DecisionRuleSpec(
        rule_id="EXP-OUTDOOR-MASK-TRANSIT",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="low_cost_protection",
        conflict_group=None,
        effort="minimal",
        cost_classification="low_cost",
        title="Wear a well-fitted N95/FFP2 respirator during outdoor travel",
        description="For unavoidable commutes or roadside errands, use a snugly fitting N95/FFP2 mask checked for leaks around the nose bridge.",
        evaluator=_eval_outdoor_mask_transit,
    ),
    DecisionRuleSpec(
        rule_id="EXP-VENT-SEAL-OUTDOOR-HIGH",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="ventilation_indoor",
        conflict_group="ventilation_mode",
        effort="minimal",
        cost_classification="free",
        title="Keep exterior windows and doors closed during peak outdoor smog",
        description="Close street-facing windows and exterior doors during elevated outdoor pollution to reduce particle infiltration indoors.",
        evaluator=_eval_vent_seal_outdoor_high,
    ),
    DecisionRuleSpec(
        rule_id="EXP-VENT-CROSS-CLEANER-WINDOW",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="ventilation_indoor",
        conflict_group="ventilation_mode",
        effort="minimal",
        cost_classification="free",
        title="Open windows briefly for cross-ventilation while outdoor air is cleaner",
        description="Open opposite windows for 15–20 minutes to flush indoor buildup while outdoor air quality is clean or cleaner than indoors.",
        evaluator=_eval_vent_cross_cleaner_window,
    ),
    DecisionRuleSpec(
        rule_id="EXP-VENT-LOW-BLH-EVENING",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="ventilation_indoor",
        conflict_group=None,
        effort="minimal",
        cost_classification="free",
        title="Avoid passive airing during stagnant, low-dispersion hours",
        description="Forecasted light wind and shallow mixing height limit pollutant dispersion; keep exterior airing brief outside calm evening/morning traps.",
        evaluator=_eval_vent_low_blh_evening,
    ),
    DecisionRuleSpec(
        rule_id="EXP-PURIFIER-RUN-HIGH",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="air_purifier",
        conflict_group="purifier_mode",
        effort="minimal",
        cost_classification="equipment_required",
        title="Run your HEPA purifier continuously in occupied rooms",
        description="Operate your HEPA air purifier on steady medium/auto fan speed with bedroom or living-room doors closed to create a cleaner indoor zone.",
        evaluator=_eval_purifier_run_high,
    ),
    DecisionRuleSpec(
        rule_id="EXP-PURIFIER-LOWCOST-GAP-SEAL",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="low_cost_protection",
        conflict_group="purifier_mode",
        effort="low",
        cost_classification="free",
        title="Seal visible door and window draught gaps in sleeping rooms",
        description="Use rolled damp towels or simple fabric draught stoppers along bottom door gaps in main sleeping rooms to curb smoky infiltration.",
        evaluator=_eval_lowcost_gap_seal,
    ),
    DecisionRuleSpec(
        rule_id="EXP-COOK-EXHAUST-USE",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="cooking_cleaning",
        conflict_group=None,
        effort="minimal",
        cost_classification="free",
        title="Ventilate cooking fumes and cover pans",
        description="Turn on your kitchen exhaust fan throughout cooking and use pot lids during frying or tempering so indoor particulates do not build up.",
        evaluator=_eval_cooking_exhaust,
    ),
    DecisionRuleSpec(
        rule_id="EXP-CLEAN-WET-MOP",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="cooking_cleaning",
        conflict_group=None,
        effort="low",
        cost_classification="free",
        title="Wet-mop floors and wipe surfaces instead of dry sweeping",
        description="Damp-wipe shelves and wet-mop high-traffic floors so settled coarse dust and PM10 are captured rather than kicked back into indoor air.",
        evaluator=_eval_clean_wet_mop,
    ),
    DecisionRuleSpec(
        rule_id="EMI-SOURCE-AVOID-INDOOR-COMBUSTION",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="emissions_reduction",
        category="source_reduction",
        conflict_group=None,
        effort="low",
        cost_classification="free",
        title="Avoid indoor smoke sources such as incense, candles, or solid fuels",
        description="Pause burning incense, agarbatti, scented candles, mosquito coils, or biomass indoors, substituting electric or smoke-free alternatives.",
        evaluator=_eval_emissions_avoid_indoor_combustion,
    ),
    DecisionRuleSpec(
        rule_id="EMI-COMMUTE-PUBLIC-TRANSIT-SHIFT",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="emissions_reduction",
        category="commuting_routines",
        conflict_group=None,
        effort="moderate",
        cost_classification="low_cost",
        title="Batch vehicle errands or shift motorized commutes to public transit",
        description="Where transit routes fit your schedule, substitute metro, bus, or pooled rides for solo car/two-wheeler trips and combine multi-stop errands.",
        evaluator=_eval_emissions_commute_shift,
    ),
    DecisionRuleSpec(
        rule_id="EMI-WASTE-NO-BURNING",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="emissions_reduction",
        category="sustainable_emissions",
        conflict_group=None,
        effort="low",
        cost_classification="free",
        title="Compost or bag dry leaves instead of open burning",
        description="Route garden trimmings and dry refuse to composting or municipal collection rather than burning, preventing localized smoke plumes.",
        evaluator=_eval_emissions_no_open_burning,
    ),
    DecisionRuleSpec(
        rule_id="EXP-LOWCOST-UNVERIFIED-GENERAL",
        rule_version=RULE_CATALOGUE_VERSION,
        goal_type="exposure_protection",
        category="low_cost_protection",
        conflict_group=None,
        effort="minimal",
        cost_classification="free",
        title="Verify local air conditions before prolonged outdoor exertion",
        description="Because fresh air-quality telemetry is currently unavailable or stale, inspect visible haze, avoid smoky corridors, and check updated official readings before sustained outdoor workouts.",
        evaluator=_eval_lowcost_unavailable_precaution,
    ),
)
