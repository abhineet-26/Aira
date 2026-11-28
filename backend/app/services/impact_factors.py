from dataclasses import dataclass
from typing import Literal

from app.schemas.impact import (
    IMPACT_METHOD_VERSION,
    ActionDomain,
    CommuteReplacementMode,
    DisplacedVehicleMode,
    FactorProvenanceResponse,
    ImpactEventCreateRequest,
    QuantificationStatus,
)

# Explicitly tracked unverified mock values that MUST NEVER be used as emission factors.
REJECTED_UNVERIFIED_MOCK_FACTORS: tuple[float, ...] = (0.19, 0.04)
REJECTED_MOCK_FACTOR_EXPLANATION = (
    "Unverified mock constants (0.19 kg CO2e/km and 0.04 kg CO2e/km) are explicitly rejected "
    "because they lack verified Indian source attribution, vehicle-segment granularity, and "
    "gas-boundary provenance."
)


@dataclass(frozen=True)
class VerifiedEmissionFactor:
    """Authoritative India-specific emission factor with complete source provenance."""

    factor_id: str
    value: float
    unit: str
    source_title: str
    publisher: str
    version: str
    geography: str
    reference_year: str
    gas_boundary: str
    limitations: str

    def to_provenance(self, role: Literal["displaced_mode", "replacement_mode"]) -> FactorProvenanceResponse:
        return FactorProvenanceResponse(
            factor_id=self.factor_id,
            role=role,
            value=self.value,
            unit=self.unit,
            source_title=self.source_title,
            publisher=self.publisher,
            version=self.version,
            geography=self.geography,
            reference_year=self.reference_year,
            gas_boundary=self.gas_boundary,
            limitations=self.limitations,
        )


_ROAD_SOURCE_TITLE = "India Specific Road Transport Emission Factors"
_ROAD_PUBLISHER = "WRI India / CII / TERI — India GHG Program"
_ROAD_VERSION = "Version 1.0 (2015)"
_ROAD_GEOGRAPHY = "India"
_ROAD_YEAR = "2015"
_ROAD_GAS_BOUNDARY = (
    "Tailpipe CO2 only (kg CO2/km), excluding upstream well-to-tank emissions and non-CO2 GHGs "
    "(NOT full well-to-wheel CO2e)."
)


def _road_factor(
    mode: str,
    value: float,
    segment_note: str,
) -> VerifiedEmissionFactor:
    return VerifiedEmissionFactor(
        factor_id=f"in_ghg_road_2015_{mode}",
        value=value,
        unit="kg CO₂/km",
        source_title=_ROAD_SOURCE_TITLE,
        publisher=_ROAD_PUBLISHER,
        version=_ROAD_VERSION,
        geography=_ROAD_GEOGRAPHY,
        reference_year=_ROAD_YEAR,
        gas_boundary=_ROAD_GAS_BOUNDARY,
        limitations=(
            f"{segment_note}. Covers tailpipe CO2 only (2015 baseline); excludes vehicle "
            "manufacturing lifecycle, cold-start enrichment, and real-time congestion variance."
        ),
    )


DISPLACED_ROAD_FACTORS: dict[str, VerifiedEmissionFactor] = {
    "small_petrol_car": _road_factor(
        "small_petrol_car",
        0.111,
        "<800cc gasoline 4-wheeler including CRRI 8% real-world uplift",
    ),
    "petrol_hatchback": _road_factor(
        "petrol_hatchback",
        0.140,
        "<1400cc gasoline 4-wheeler including CRRI 8% real-world uplift",
    ),
    "diesel_hatchback": _road_factor(
        "diesel_hatchback",
        0.126,
        "<1400cc diesel 4-wheeler including CRRI 8% real-world uplift",
    ),
    "petrol_sedan": _road_factor(
        "petrol_sedan",
        0.153,
        "<1600cc gasoline 4-wheeler including CRRI 8% real-world uplift",
    ),
    "diesel_sedan": _road_factor(
        "diesel_sedan",
        0.141,
        "<1600cc diesel 4-wheeler including CRRI 8% real-world uplift",
    ),
    "petrol_suv": _road_factor(
        "petrol_suv",
        0.213,
        "<3000cc gasoline SUV/MUV including CRRI 8% real-world uplift",
    ),
    "diesel_suv": _road_factor(
        "diesel_suv",
        0.210,
        "<2500cc diesel SUV/MUV including CRRI 8% real-world uplift",
    ),
    "two_wheeler_scooter": _road_factor(
        "two_wheeler_scooter",
        0.0368,
        "<110cc 2-wheeler scooter including CRRI 10% real-world uplift",
    ),
    "two_wheeler_motorcycle": _road_factor(
        "two_wheeler_motorcycle",
        0.0319,
        "<125cc 2-wheeler motorcycle including CRRI 10% real-world uplift",
    ),
    "auto_rickshaw_petrol": _road_factor(
        "auto_rickshaw_petrol",
        0.1135,
        "3-wheeler petrol auto-rickshaw base tailpipe factor",
    ),
    "auto_rickshaw_cng": _road_factor(
        "auto_rickshaw_cng",
        0.10768,
        "3-wheeler CNG auto-rickshaw base tailpipe factor",
    ),
}

_ACTIVE_ZERO_FACTOR = VerifiedEmissionFactor(
    factor_id="active_non_motorized_zero_operational",
    value=0.0,
    unit="kg CO₂/km",
    source_title="Physical Zero Operational Tailpipe/Traction Basis (Non-Motorized Transport)",
    publisher="Aira Verified Methodology (WRI India GHG Program Boundary)",
    version="1.0",
    geography="India",
    reference_year="2015-present",
    gas_boundary="Operational tailpipe and traction CO2 only (kg CO2/km).",
    limitations=(
        "Physical zero operational fuel combustion or grid electricity draw; excludes lifecycle "
        "bicycle/footwear manufacturing and food calorie emissions."
    ),
)

_SUBURBAN_RAIL_FACTOR = VerifiedEmissionFactor(
    factor_id="in_ghg_rail_2015_suburban_rail",
    value=0.007976,
    unit="kg CO₂/passenger-km",
    source_title=(
        "India Specific Rail Transport Emission Factors for Passenger Travel and Material Transport"
    ),
    publisher="WRI India / CII / TERI — India GHG Program",
    version="Version 1.0",
    geography="India",
    reference_year="2014-15",
    gas_boundary="Operational rail traction CO2 only (kg CO2/passenger-km).",
    limitations=(
        "Indian Railways suburban rail blended traction factor (2014-15 data); explicitly NOT "
        "applicable to Urban Mass Rapid Transit Systems (MRTS / Metro)."
    ),
)

QUANTIFIED_REPLACEMENT_FACTORS: dict[str, VerifiedEmissionFactor] = {
    "walk": _ACTIVE_ZERO_FACTOR,
    "cycle": _ACTIVE_ZERO_FACTOR,
    "suburban_rail": _SUBURBAN_RAIL_FACTOR,
}


def reject_unverified_mock_factor(value: float) -> float:
    """Guard ensuring rejected mock constants (0.19, 0.04) can never be used as emission factors."""
    for rejected in REJECTED_UNVERIFIED_MOCK_FACTORS:
        if abs(value - rejected) < 1e-9:
            raise ValueError(
                f"Emission factor {value} kg CO2e/km is an unverified mock default and is "
                f"prohibited. {REJECTED_MOCK_FACTOR_EXPLANATION}"
            )
    return value


def _validate_factor_tables() -> None:
    for factor in (*DISPLACED_ROAD_FACTORS.values(), *QUANTIFIED_REPLACEMENT_FACTORS.values()):
        reject_unverified_mock_factor(factor.value)


_validate_factor_tables()


@dataclass(frozen=True)
class EvaluatedImpactOutcome:
    """Pure, deterministic evaluation output for a single user-confirmed action."""

    action_domain: ActionDomain
    quantification_status: QuantificationStatus
    avoided_emissions_kg_co2: float | None
    hours_shifted: float | None
    factor_id: str | None
    method_version: str
    formula: str
    unavailable_reason: str | None
    unavailable_fields: list[str]
    assumptions: list[str]
    scope_boundary_notice: str
    factor_provenance: list[FactorProvenanceResponse]


def _unquantified_commute_reason(
    replacement_mode: CommuteReplacementMode,
    displaced_mode: DisplacedVehicleMode,
    distance_km: float | None,
) -> tuple[str, list[FactorProvenanceResponse]]:
    reasons: list[str] = []
    provenance: list[FactorProvenanceResponse] = []

    if replacement_mode == "metro_mrts":
        reasons.append(
            "India GHG Program Rail v1.0 explicitly excludes Urban Mass Rapid Transit Systems "
            "(MRTS/Metro), and city metro grid mix plus load-factor telemetry are unverified."
        )
        provenance.append(
            FactorProvenanceResponse(
                factor_id="unverified_urban_mrts_metro",
                role="unavailable",
                value=None,
                unit=None,
                source_title=(
                    "India Specific Rail Transport Emission Factors for Passenger Travel and "
                    "Material Transport"
                ),
                publisher="WRI India / CII / TERI — India GHG Program",
                version="Version 1.0",
                geography="India",
                reference_year="2014-15",
                gas_boundary="Operational traction CO2 boundary unavailable for Urban MRTS/Metro.",
                limitations=(
                    "Source explicitly states suburban rail factors are NOT applicable to Urban "
                    "MRTS/Metro systems without operator-specific year/grid/ridership data. "
                    + REJECTED_MOCK_FACTOR_EXPLANATION
                ),
            )
        )
    elif replacement_mode == "bus_city":
        reasons.append(
            "City bus fleet fuel mix (diesel vs CNG vs electric), occupancy load factor, and "
            "operator emission factor are not verified for this trip."
        )
        provenance.append(
            FactorProvenanceResponse(
                factor_id="unverified_city_bus_occupancy",
                role="unavailable",
                value=None,
                unit=None,
                source_title="India Specific Road Transport Emission Factors",
                publisher="WRI India / CII / TERI — India GHG Program",
                version="Version 1.0 (2015)",
                geography="India",
                reference_year="2015",
                gas_boundary="Per-passenger-km CO2 unavailable without verified bus fuel & load.",
                limitations=(
                    "Vehicle-km bus factors cannot be converted to per-passenger avoided CO2 "
                    "without verified occupancy and fleet propulsion type. "
                    + REJECTED_MOCK_FACTOR_EXPLANATION
                ),
            )
        )
    elif replacement_mode == "carpool":
        reasons.append(
            "Carpool occupancy count, detour distance, and baseline counterfactual trip split "
            "are not verified."
        )
        provenance.append(
            FactorProvenanceResponse(
                factor_id="unverified_carpool_occupancy",
                role="unavailable",
                value=None,
                unit=None,
                source_title="India Specific Road Transport Emission Factors",
                publisher="WRI India / CII / TERI — India GHG Program",
                version="Version 1.0 (2015)",
                geography="India",
                reference_year="2015",
                gas_boundary="Shared-ride attribution unavailable without occupancy & detour facts.",
                limitations=(
                    "Requires verified passenger split and detour distance; unverified mock "
                    "averages are rejected. " + REJECTED_MOCK_FACTOR_EXPLANATION
                ),
            )
        )

    if displaced_mode == "unspecified":
        reasons.append(
            "Displaced baseline vehicle mode is 'unspecified', so no baseline tailpipe factor "
            "can be selected."
        )
    elif displaced_mode in DISPLACED_ROAD_FACTORS:
        provenance.append(DISPLACED_ROAD_FACTORS[displaced_mode].to_provenance("displaced_mode"))

    if distance_km is None:
        reasons.append("Trip distance_km was not provided.")

    if replacement_mode in QUANTIFIED_REPLACEMENT_FACTORS:
        provenance.append(
            QUANTIFIED_REPLACEMENT_FACTORS[replacement_mode].to_provenance("replacement_mode")
        )

    reasons.append(REJECTED_MOCK_FACTOR_EXPLANATION)
    return " ".join(reasons), provenance


def evaluate_impact_event(payload: ImpactEventCreateRequest) -> EvaluatedImpactOutcome:
    """Deterministically evaluate a user-confirmed action with strict factor provenance."""
    action_domain = payload.action_domain or "exposure_protection"

    if payload.event_type in ("indoor_source_control", "mask_or_route_protection"):
        return EvaluatedImpactOutcome(
            action_domain="exposure_protection",
            quantification_status="qualitative",
            avoided_emissions_kg_co2=None,
            hours_shifted=None,
            factor_id=None,
            method_version=IMPACT_METHOD_VERSION,
            formula="qualitative_user_confirmed_exposure_action (no CO2 or personal dose estimation)",
            unavailable_reason=(
                "Exposure-protection actions are recorded as qualitative behavioral receipts; "
                "CO2 emissions reduction and personal inhaled PM2.5 dose reduction are not estimated."
            ),
            unavailable_fields=["avoided_emissions_kg_co2", "hours_shifted"],
            assumptions=[
                "Action completion is self-reported and confirmed by the user.",
                "No personal PM2.5 dose reduction, health benefit, or neighborhood AQI change is claimed.",
            ],
            scope_boundary_notice=(
                "Exposure-protection receipt only; never converted to CO2 savings or clinical claims."
            ),
            factor_provenance=[],
        )

    if payload.event_type == "clean_window_shift":
        assert payload.shifted_minutes is not None
        hours_shifted = round(payload.shifted_minutes / 60.0, 2)
        return EvaluatedImpactOutcome(
            action_domain="exposure_protection",
            quantification_status="qualitative",
            avoided_emissions_kg_co2=None,
            hours_shifted=hours_shifted,
            factor_id=None,
            method_version=IMPACT_METHOD_VERSION,
            formula=(
                "hours_shifted = round(shifted_minutes / 60.0, 2); "
                "avoided_emissions_kg_co2 = None (exposure timing shift)"
            ),
            unavailable_reason=(
                "Clean-window timing shifts track user-reported shifted duration in hours only; "
                "CO2 emissions reduction and personal inhaled PM2.5 dose reduction are not estimated."
            ),
            unavailable_fields=["avoided_emissions_kg_co2"],
            assumptions=[
                f"User-reported outdoor timing shift of {payload.shifted_minutes} minutes.",
                "No personal PM2.5 dose reduction, health benefit, or neighborhood AQI change is claimed.",
            ],
            scope_boundary_notice=(
                "Exposure-timing receipt only; never converted to CO2 savings or clinical claims."
            ),
            factor_provenance=[],
        )

    if payload.event_type == "idling_avoidance":
        displaced_mode = payload.displaced_mode or "unspecified"
        provenance: list[FactorProvenanceResponse] = [
            FactorProvenanceResponse(
                factor_id="unverified_idle_fuel_burn",
                role="unavailable",
                value=None,
                unit=None,
                source_title="India Specific Road Transport Emission Factors",
                publisher="WRI India / CII / TERI — India GHG Program",
                version="Version 1.0 (2015)",
                geography="India",
                reference_year="2015",
                gas_boundary="Per-minute idling CO2 unavailable (distance-based factors only).",
                limitations=(
                    "Idling fuel burn depends on unobserved engine displacement, AC compressor "
                    "load, ambient temperature, and idle fuel-cut behavior. "
                    + REJECTED_MOCK_FACTOR_EXPLANATION
                ),
            )
        ]
        if displaced_mode in DISPLACED_ROAD_FACTORS:
            provenance.append(DISPLACED_ROAD_FACTORS[displaced_mode].to_provenance("displaced_mode"))
        return EvaluatedImpactOutcome(
            action_domain="emissions_reduction",
            quantification_status="unquantified",
            avoided_emissions_kg_co2=None,
            hours_shifted=None,
            factor_id=None,
            method_version=IMPACT_METHOD_VERSION,
            formula="unquantified_idling_avoidance (avoided_emissions_kg_co2 = None)",
            unavailable_reason=(
                "Idling avoidance is stored as an unquantified emissions-reduction receipt because "
                "idling fuel burn depends on unobserved engine displacement, AC compressor load, "
                "and idle temperature, and India GHG Program road factors are per-km rather than "
                "per-minute idling rates."
            ),
            unavailable_fields=["avoided_emissions_kg_co2", "hours_shifted"],
            assumptions=[
                "Action completion is self-reported and confirmed by the user.",
                "Distance-based tailpipe factors are not extrapolated to stationary idling minutes.",
            ],
            scope_boundary_notice=(
                "Unquantified emissions-reduction action; not assigned a synthetic CO2 estimate."
            ),
            factor_provenance=provenance,
        )

    # payload.event_type == "commute_mode_shift"
    assert payload.replacement_mode is not None
    displaced_mode = payload.displaced_mode or "unspecified"
    replacement_mode = payload.replacement_mode
    distance_km = payload.distance_km

    if (
        replacement_mode in QUANTIFIED_REPLACEMENT_FACTORS
        and displaced_mode in DISPLACED_ROAD_FACTORS
        and distance_km is not None
    ):
        displaced_factor = DISPLACED_ROAD_FACTORS[displaced_mode]
        replacement_factor = QUANTIFIED_REPLACEMENT_FACTORS[replacement_mode]
        reject_unverified_mock_factor(displaced_factor.value)
        reject_unverified_mock_factor(replacement_factor.value)

        avoided_kg = round(
            max(0.0, distance_km * (displaced_factor.value - replacement_factor.value)),
            4,
        )
        combined_factor_id = f"{displaced_factor.factor_id}_to_{replacement_factor.factor_id}"
        return EvaluatedImpactOutcome(
            action_domain=action_domain,
            quantification_status="quantified",
            avoided_emissions_kg_co2=avoided_kg,
            hours_shifted=None,
            factor_id=combined_factor_id,
            method_version=IMPACT_METHOD_VERSION,
            formula=(
                f"round(max(0.0, {distance_km} * ({displaced_factor.value} - "
                f"{replacement_factor.value})), 4)"
            ),
            unavailable_reason=None,
            unavailable_fields=["hours_shifted"],
            assumptions=[
                "Tailpipe/traction CO2 boundary only; excludes upstream fuel/electricity lifecycle.",
                "Assumes the confirmed trip directly replaced a single-occupancy trip in the selected displaced vehicle mode over the reported distance.",
                "Does not imply personal PM2.5 dose reduction or neighborhood/citywide AQI improvement.",
            ],
            scope_boundary_notice=(
                "Tailpipe/operational traction CO2 estimate only (kg CO2, not full WTW CO2e)."
            ),
            factor_provenance=[
                displaced_factor.to_provenance("displaced_mode"),
                replacement_factor.to_provenance("replacement_mode"),
            ],
        )

    reason, provenance = _unquantified_commute_reason(
        replacement_mode=replacement_mode,
        displaced_mode=displaced_mode,
        distance_km=distance_km,
    )
    return EvaluatedImpactOutcome(
        action_domain="emissions_reduction",
        quantification_status="unquantified",
        avoided_emissions_kg_co2=None,
        hours_shifted=None,
        factor_id=None,
        method_version=IMPACT_METHOD_VERSION,
        formula="unquantified_commute_mode_shift (avoided_emissions_kg_co2 = None)",
        unavailable_reason=reason,
        unavailable_fields=["avoided_emissions_kg_co2", "hours_shifted"],
        assumptions=[
            "Confirmed trip receipt persisted without inventing unverified emission factors.",
            "Does not claim personal health benefits or neighborhood/citywide AQI improvement.",
        ],
        scope_boundary_notice=(
            "Unquantified commute mode shift; unverified mock constants are never substituted."
        ),
        factor_provenance=provenance,
    )
