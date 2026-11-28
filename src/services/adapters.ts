import type {
  AqiTrendPoint,
  AssistantResponse,
  BudgetTier,
  ChatContextCard,
  EquipmentOption,
  FamilyMemberProfile,
  HouseholdProfile,
  HourlyForecastPoint,
  IndoorZoneTelemetry,
  LiveEnvironmentalView,
  LiveImpactReceiptCard,
  LiveImpactReceiptsView,
  LiveImpactRhythmView,
  RoutineOptionId,
  SensitivityTag,
  TriStateHouseholdFields,
  WeeklyRhythmBar,
} from '../types/aira';
import type {
  BackendAirQualityInterpretationResponse,
  BackendAskAiraRequest,
  BackendAskAiraResponse,
  BackendClientContextTag,
  BackendCommuteReplacementMode,
  BackendDisplacedVehicleMode,
  BackendEnvironmentalSnapshot,
  BackendForecastModelIndex,
  BackendHourlyForecastPointNormalized,
  BackendHouseholdBudgetTier,
  BackendHouseholdContextInput,
  BackendHouseholdCreateRequest,
  BackendHouseholdMemberResponse,
  BackendHouseholdPatchRequest,
  BackendHouseholdProfileResponse,
  BackendIdlingContextKind,
  BackendImpactEventCreateRequest,
  BackendImpactEventType,
  BackendImpactReceiptResponse,
  BackendImpactReceiptsListResponse,
  BackendImpactRhythmResponse,
  BackendIndoorActionKind,
  BackendIndoorObservationInput,
  BackendIndoorObservationResponse,
  BackendProtectionMeasureKind,
  BackendRecommendationItem,
  BackendRecommendationResponse,
  BackendWindowShiftKind,
} from '../types/backend';

const BUDGET_TO_BACKEND: Record<BudgetTier, BackendHouseholdBudgetTier> = {
  Free: 'free',
  'Low-cost': 'low_cost',
  Flexible: 'flexible',
};

const BUDGET_FROM_BACKEND: Record<BackendHouseholdBudgetTier, BudgetTier> = {
  free: 'Free',
  low_cost: 'Low-cost',
  flexible: 'Flexible',
};

const KNOWN_SENSITIVITIES = new Set<SensitivityTag>([
  'Asthma',
  'Young Children',
  'Elderly',
  'Pollen / Dust Allergies',
  'General Wellness',
]);

const KNOWN_ROUTINES = new Set<RoutineOptionId>([
  'morning-walk',
  'metro-commute',
  'car-cab',
  'outdoor-exercise',
  'wfh',
  'school-dropoff',
]);

const KNOWN_EQUIPMENT = new Set<EquipmentOption>([
  'HEPA Purifier',
  'Exhaust Fans',
  'Cross-Ventilation',
  'None / Natural Only',
]);

function formatLocalHour(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }
}

function formatLocalDayHour(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: timeZone || undefined,
    }).format(date);
  } catch {
    return formatLocalHour(iso);
  }
}

function pickForecastIndex(
  indices: BackendForecastModelIndex[],
  preferred: 'us_aqi' | 'european_aqi' = 'us_aqi'
): BackendForecastModelIndex | null {
  const primary = indices.find((item) => item.index_system === preferred && item.value !== null);
  if (primary) return primary;
  return indices.find((item) => item.value !== null) ?? null;
}

function classifyTrendBand(aqi: number): AqiTrendPoint['category'] {
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 200) return 'Unhealthy';
  return 'Poor';
}

export function adaptEnvironmentalData(
  snapshot: BackendEnvironmentalSnapshot,
  interpretation: BackendAirQualityInterpretationResponse
): {
  view: LiveEnvironmentalView;
  hourlyForecast: HourlyForecastPoint[];
  trendSeries: AqiTrendPoint[];
} {
  const loc = interpretation.location ?? snapshot.location;
  const locationLabel = loc?.resolved_name || loc?.query || 'Selected Location';
  const cityShort = loc?.state ? `${loc.resolved_name}, ${loc.state}` : locationLabel;

  const ground = snapshot.ground_observation;
  const fc = snapshot.forecast;
  const fcCtx = interpretation.forecast_context;

  const mergedWarnings: string[] = [];
  for (const w of [...snapshot.warnings, ...interpretation.warnings]) {
    if (w && !mergedWarnings.includes(w)) {
      mergedWarnings.push(w);
    }
  }

  const view: LiveEnvironmentalView = {
    locationLabel,
    cityShort,
    resolvedLocation: loc,
    indianNaqi: interpretation.indian_naqi,
    groundStation: {
      status: ground.status,
      classification: ground.classification,
      source: ground.source,
      sourceAttribution: ground.source_attribution,
      stationId: ground.station_id ?? null,
      stationName: ground.station_name ?? null,
      distanceKm: ground.distance_km ?? null,
      freshness: ground.freshness,
      statusReason: ground.status_reason ?? null,
      pm25: ground.pollutants['pm2_5'] ?? null,
      pm10: ground.pollutants['pm10'] ?? null,
      no2: ground.pollutants['no2'] ?? null,
      o3: ground.pollutants['o3'] ?? null,
      so2: ground.pollutants['so2'] ?? null,
      co: ground.pollutants['co'] ?? null,
      missingPollutants: ground.missing_pollutants ?? [],
      stalePollutants: ground.stale_pollutants ?? [],
    },
    forecastContext: {
      status: fcCtx.status,
      classification: fcCtx.classification,
      source: fcCtx.source,
      sourceAttribution: fcCtx.source_attribution,
      pm25: fcCtx.pm2_5_ugm3,
      pm10: fcCtx.pm10_ugm3,
      modelIndices: fcCtx.model_indices ?? [],
      weather: fcCtx.weather ?? null,
      freshness: fcCtx.freshness,
      statusReason: fc.status_reason ?? null,
      note: fcCtx.note,
      isIndianNaqi: false,
    },
    warnings: mergedWarnings,
    retrievedAt: snapshot.retrieved_at,
    evaluatedAt: interpretation.evaluated_at,
  };

  const tz = loc?.timezone || fc.timezone || 'UTC';
  const nowMs = Date.parse(snapshot.retrieved_at) || Date.now();
  const hourly = fc.hourly ?? [];

  // Select upcoming points from closest hour onward for the 6-step forecast horizon (3h cadence)
  let startIdx = hourly.findIndex((pt) => Date.parse(pt.timestamp) >= nowMs - 30 * 60 * 1000);
  if (startIdx < 0) startIdx = 0;

  const sampled6: BackendHourlyForecastPointNormalized[] = [];
  for (let i = startIdx; i < hourly.length && sampled6.length < 6; i += 3) {
    sampled6.push(hourly[i]);
  }

  let lowestPm25 = Number.POSITIVE_INFINITY;
  let optimalIdx = -1;
  sampled6.forEach((pt, idx) => {
    const val = pt.pollutants['pm2_5']?.value;
    if (typeof val === 'number' && Number.isFinite(val) && val < lowestPm25) {
      lowestPm25 = val;
      optimalIdx = idx;
    }
  });

  const hourlyForecast: HourlyForecastPoint[] = sampled6.map((pt, idx) => {
    const modelIdx = pickForecastIndex(pt.model_indices ?? [], 'us_aqi');
    const pm25Val = pt.pollutants['pm2_5']?.value ?? 0;
    const modelAqiVal = modelIdx?.value ?? 0;
    const roundedAqi = Math.round(modelAqiVal);
    const roundedPm25 = Math.round(pm25Val * 10) / 10;

    return {
      time: formatLocalHour(pt.timestamp, tz),
      aqi: roundedAqi,
      pm25: roundedPm25,
      label:
        idx === optimalIdx
          ? 'Best Forecast'
          : roundedPm25 >= 60
          ? 'Elevated'
          : roundedPm25 >= 35
          ? 'Moderate'
          : 'Lower',
      isCurrent: idx === 0,
      isOptimal: idx === optimalIdx,
      isHighRisk: roundedPm25 >= 60 || roundedAqi >= 150,
      classification: 'forecast',
      indexSystem: modelIdx?.index_system ?? 'us_aqi',
      isIndianNaqi: false,
    };
  });

  // Map up to 24 hourly Open-Meteo forecast points for the D3 chart (strictly labeled forecast)
  const trendSlice = hourly.slice(startIdx, startIdx + 24);
  const trendSeries: AqiTrendPoint[] = trendSlice.map((pt, idx) => {
    const modelIdx = pickForecastIndex(pt.model_indices ?? [], 'us_aqi');
    const pm25Val = Math.round((pt.pollutants['pm2_5']?.value ?? 0) * 10) / 10;
    const aqiVal = Math.round(modelIdx?.value ?? 0);
    return {
      hourOffset: idx,
      timeLabel: idx === 0 ? 'Now' : formatLocalHour(pt.timestamp, tz),
      fullTimeLabel: `${formatLocalDayHour(pt.timestamp, tz)} (Open-Meteo Forecast)`,
      aqi: aqiVal,
      pm25: pm25Val,
      category: classifyTrendBand(aqiVal),
      classification: 'forecast',
      indexSystem: modelIdx?.index_system ?? 'us_aqi',
      isIndianNaqi: false,
    };
  });

  return { view, hourlyForecast, trendSeries };
}

export interface LiveRecommendationsView {
  engineVersion: string;
  ruleCatalogueVersion: string;
  evidence: BackendRecommendationResponse['evidence'];
  all: BackendRecommendationItem[];
  exposureProtection: BackendRecommendationItem[];
  emissionsReduction: BackendRecommendationItem[];
  suppressedRules: BackendRecommendationResponse['suppressed_rules'];
  emptyReason: string | null;
  safetyDisclaimers: string[];
  evaluatedAt: string;
}

export function adaptRecommendations(
  response: BackendRecommendationResponse
): LiveRecommendationsView {
  const all = response.recommendations ?? [];
  return {
    engineVersion: response.engine_version,
    ruleCatalogueVersion: response.rule_catalogue_version,
    evidence: response.evidence,
    all,
    exposureProtection: all.filter((r) => r.goal_type === 'exposure_protection'),
    emissionsReduction: all.filter((r) => r.goal_type === 'emissions_reduction'),
    suppressedRules: response.suppressed_rules ?? [],
    emptyReason: response.empty_reason ?? null,
    safetyDisclaimers: response.safety_disclaimers ?? [],
    evaluatedAt: response.evaluated_at,
  };
}

export function createEmptyLiveHouseholdDraft(
  defaultLocation = 'Indiranagar, Bengaluru'
): HouseholdProfile {
  return {
    backendId: null,
    householdName: 'My Household',
    primaryUserName: 'Household',
    location: defaultLocation,
    cityShort: defaultLocation.split(',')[0]?.trim() || defaultLocation,
    adultsCount: 1,
    childrenCount: 0,
    seniorsCount: 0,
    sensitivities: [],
    routines: [],
    equipment: [],
    budgetTier: null,
    schedule: {
      wakeSleep: 'Not set',
      commuteHours: 'Not set',
      exerciseWindow: 'Not set',
    },
    notifications: {
      highAqiSpikeAlerts: true,
      cleanestWindowReminders: true,
      weeklyImpactSummary: false,
    },
    shareAggregateCircle: false,
    onboardingCompleted: false,
    members: [],
    triState: {
      homeType: null,
      occupantsCount: null,
      hasChildren: null,
      hasOlderAdults: null,
      respiratorySensitivity: null,
      hasHepaPurifier: null,
      hasKitchenExhaust: null,
      supportsCrossVentilation: null,
      usesSolidFuelOrIncense: null,
      masksAvailable: null,
      commuteMode: null,
      outdoorExercisePlanned: null,
      outdoorWindowPreference: null,
      excludedCategories: [],
      practicalConstraints: [],
    },
    indoorObservations: [],
  };
}

function adaptMemberFromBackend(member: BackendHouseholdMemberResponse): FamilyMemberProfile {
  const roleLabel =
    member.role_group === 'child'
      ? 'Child'
      : member.role_group === 'older_adult'
      ? 'Senior'
      : 'Adult';
  const sensitivityLevel =
    member.sensitivity_level === 'high'
      ? 'High Sensitivity'
      : member.sensitivity_level === 'moderate'
      ? 'Moderate Sensitivity'
      : 'Standard';
  const accentTone =
    member.sensitivity_level === 'high'
      ? 'error'
      : member.sensitivity_level === 'moderate'
      ? 'tertiary'
      : 'secondary';
  const iconName =
    member.role_group === 'child'
      ? 'child_care'
      : member.role_group === 'older_adult'
      ? 'elderly'
      : 'person';

  return {
    id: member.id,
    name: member.display_name,
    initial: member.display_name.charAt(0).toUpperCase() || 'M',
    roleLabel,
    roleGroup: member.role_group,
    conditionLabel: member.sensitivity_tags[0] || sensitivityLevel,
    sensitivityLevel,
    tags: member.sensitivity_tags,
    dailyGuidance: 'Guided by backend household sensitivity profile.',
    mobileGuidance: 'Guided by backend household sensitivity profile.',
    roomMetricLabel: 'Linked to household',
    iconName,
    accentTone,
  };
}

export function adaptHouseholdFromBackend(
  server: BackendHouseholdProfileResponse
): HouseholdProfile {
  const members = (server.members ?? []).map(adaptMemberFromBackend);
  const childrenFromMembers = members.filter((m) => m.roleGroup === 'child').length;
  const seniorsFromMembers = members.filter((m) => m.roleGroup === 'older_adult').length;
  const adultsFromMembers = members.filter((m) => m.roleGroup === 'adult').length;

  const equipment: EquipmentOption[] = (server.equipment_tags ?? []).filter(
    (tag): tag is EquipmentOption => KNOWN_EQUIPMENT.has(tag as EquipmentOption)
  );
  // Also reflect explicit boolean true if equipment_tags omitted them
  if (server.has_hepa_purifier === true && !equipment.includes('HEPA Purifier')) {
    equipment.push('HEPA Purifier');
  }
  if (server.has_kitchen_exhaust === true && !equipment.includes('Exhaust Fans')) {
    equipment.push('Exhaust Fans');
  }
  if (server.supports_cross_ventilation === true && !equipment.includes('Cross-Ventilation')) {
    equipment.push('Cross-Ventilation');
  }

  const sensitivities = (server.sensitivity_tags ?? []).filter(
    (tag): tag is SensitivityTag => KNOWN_SENSITIVITIES.has(tag as SensitivityTag)
  );
  const routines = (server.routine_tags ?? []).filter((tag): tag is RoutineOptionId =>
    KNOWN_ROUTINES.has(tag as RoutineOptionId)
  );

  const location = server.location_query ?? 'Indiranagar, Bengaluru';
  const cityShort = server.city_short ?? (location.split(',')[0]?.trim() || location);

  const triState: TriStateHouseholdFields = {
    homeType: server.home_type,
    occupantsCount: server.occupants_count,
    hasChildren: server.has_children,
    hasOlderAdults: server.has_older_adults,
    respiratorySensitivity: server.respiratory_sensitivity,
    hasHepaPurifier: server.has_hepa_purifier,
    hasKitchenExhaust: server.has_kitchen_exhaust,
    supportsCrossVentilation: server.supports_cross_ventilation,
    usesSolidFuelOrIncense: server.uses_solid_fuel_or_incense,
    masksAvailable: server.masks_available,
    commuteMode: server.commute_mode,
    outdoorExercisePlanned: server.outdoor_exercise_planned,
    outdoorWindowPreference: server.outdoor_window_preference,
    excludedCategories: server.excluded_categories ?? [],
    practicalConstraints: server.practical_constraints ?? [],
  };

  return {
    backendId: server.id,
    householdName: server.household_label || 'My Household',
    primaryUserName: members[0]?.name || server.household_label || 'Household',
    location,
    cityShort,
    adultsCount: adultsFromMembers || Math.max(0, (server.occupants_count ?? 1) - childrenFromMembers - seniorsFromMembers),
    childrenCount: childrenFromMembers || (server.has_children === true ? 1 : 0),
    seniorsCount: seniorsFromMembers || (server.has_older_adults === true ? 1 : 0),
    sensitivities,
    routines,
    equipment,
    budgetTier: server.budget_tier ? BUDGET_FROM_BACKEND[server.budget_tier] : null,
    schedule: {
      wakeSleep: 'Configured via routine preferences',
      commuteHours: server.commute_mode
        ? server.commute_mode.replace(/_/g, ' ')
        : 'Not specified',
      exerciseWindow:
        server.outdoor_window_preference ??
        (server.outdoor_exercise_planned === false
          ? 'Indoor preferred'
          : 'Not specified'),
    },
    notifications: {
      highAqiSpikeAlerts: server.alerts_enabled,
      cleanestWindowReminders: server.alerts_enabled,
      weeklyImpactSummary: false,
    },
    shareAggregateCircle: server.share_aggregate_circle,
    onboardingCompleted: server.onboarding_completed,
    members,
    triState,
    indoorObservations: server.indoor_observations ?? [],
  };
}

export function buildHouseholdCreateRequest(
  profile: HouseholdProfile
): BackendHouseholdCreateRequest {
  const ts = profile.triState;
  const totalOccupants =
    ts?.occupantsCount ??
    (profile.adultsCount + profile.childrenCount + profile.seniorsCount > 0
      ? profile.adultsCount + profile.childrenCount + profile.seniorsCount
      : null);

  return {
    household_label: profile.householdName.trim() || null,
    location_query: profile.location.trim() || null,
    city_short: profile.cityShort.trim() || null,
    home_type: ts?.homeType ?? null,
    occupants_count: totalOccupants,
    has_children: ts?.hasChildren ?? null,
    has_older_adults: ts?.hasOlderAdults ?? null,
    respiratory_sensitivity: ts?.respiratorySensitivity ?? null,
    has_hepa_purifier: ts?.hasHepaPurifier ?? null,
    has_kitchen_exhaust: ts?.hasKitchenExhaust ?? null,
    supports_cross_ventilation: ts?.supportsCrossVentilation ?? null,
    uses_solid_fuel_or_incense: ts?.usesSolidFuelOrIncense ?? null,
    masks_available: ts?.masksAvailable ?? null,
    budget_tier: profile.budgetTier ? BUDGET_TO_BACKEND[profile.budgetTier] : null,
    commute_mode: ts?.commuteMode ?? null,
    outdoor_exercise_planned: ts?.outdoorExercisePlanned ?? null,
    outdoor_window_preference: ts?.outdoorWindowPreference ?? null,
    sensitivity_tags: profile.sensitivities,
    routine_tags: profile.routines,
    equipment_tags: profile.equipment,
    excluded_categories: ts?.excludedCategories ?? [],
    practical_constraints: ts?.practicalConstraints ?? [],
    share_aggregate_circle: profile.shareAggregateCircle,
    alerts_enabled: profile.notifications.highAqiSpikeAlerts,
    onboarding_completed: profile.onboardingCompleted,
  };
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, idx) => item === b[idx]);
}

/**
 * Compute a strict minimal PATCH payload comparing the previous server state
 * against the updated UI profile so untouched `false` or `null` values on the
 * server are NEVER overwritten by implicit defaults.
 */
export function buildHouseholdPatchRequest(
  server: BackendHouseholdProfileResponse,
  next: HouseholdProfile
): BackendHouseholdPatchRequest {
  const patch: BackendHouseholdPatchRequest = {};
  const ts = next.triState;

  const nextLabel = next.householdName.trim() || null;
  if (nextLabel !== server.household_label) {
    patch.household_label = nextLabel;
  }

  const nextLocation = next.location.trim() || null;
  if (nextLocation !== server.location_query) {
    patch.location_query = nextLocation;
  }

  const nextCityShort = next.cityShort.trim() || null;
  if (nextCityShort !== server.city_short) {
    patch.city_short = nextCityShort;
  }

  const nextBudget = next.budgetTier ? BUDGET_TO_BACKEND[next.budgetTier] : null;
  if (nextBudget !== server.budget_tier) {
    patch.budget_tier = nextBudget;
  }

  if (next.shareAggregateCircle !== server.share_aggregate_circle) {
    patch.share_aggregate_circle = next.shareAggregateCircle;
  }

  if (next.notifications.highAqiSpikeAlerts !== server.alerts_enabled) {
    patch.alerts_enabled = next.notifications.highAqiSpikeAlerts;
  }

  if (next.onboardingCompleted !== server.onboarding_completed) {
    patch.onboarding_completed = next.onboardingCompleted;
  }

  if (!arraysEqual(next.sensitivities, server.sensitivity_tags ?? [])) {
    patch.sensitivity_tags = next.sensitivities;
  }

  if (!arraysEqual(next.routines, server.routine_tags ?? [])) {
    patch.routine_tags = next.routines;
  }

  if (!arraysEqual(next.equipment, server.equipment_tags ?? [])) {
    patch.equipment_tags = next.equipment;
  }

  if (ts) {
    if (ts.homeType !== server.home_type) patch.home_type = ts.homeType;
    if (ts.occupantsCount !== server.occupants_count) patch.occupants_count = ts.occupantsCount;
    if (ts.hasChildren !== server.has_children) patch.has_children = ts.hasChildren;
    if (ts.hasOlderAdults !== server.has_older_adults) patch.has_older_adults = ts.hasOlderAdults;
    if (ts.respiratorySensitivity !== server.respiratory_sensitivity) {
      patch.respiratory_sensitivity = ts.respiratorySensitivity;
    }
    if (ts.hasHepaPurifier !== server.has_hepa_purifier) {
      patch.has_hepa_purifier = ts.hasHepaPurifier;
    }
    if (ts.hasKitchenExhaust !== server.has_kitchen_exhaust) {
      patch.has_kitchen_exhaust = ts.hasKitchenExhaust;
    }
    if (ts.supportsCrossVentilation !== server.supports_cross_ventilation) {
      patch.supports_cross_ventilation = ts.supportsCrossVentilation;
    }
    if (ts.usesSolidFuelOrIncense !== server.uses_solid_fuel_or_incense) {
      patch.uses_solid_fuel_or_incense = ts.usesSolidFuelOrIncense;
    }
    if (ts.masksAvailable !== server.masks_available) patch.masks_available = ts.masksAvailable;
    if (ts.commuteMode !== server.commute_mode) patch.commute_mode = ts.commuteMode;
    if (ts.outdoorExercisePlanned !== server.outdoor_exercise_planned) {
      patch.outdoor_exercise_planned = ts.outdoorExercisePlanned;
    }
    if (ts.outdoorWindowPreference !== server.outdoor_window_preference) {
      patch.outdoor_window_preference = ts.outdoorWindowPreference;
    }
    if (!arraysEqual(ts.excludedCategories, server.excluded_categories ?? [])) {
      patch.excluded_categories = ts.excludedCategories;
    }
    if (!arraysEqual(ts.practicalConstraints, server.practical_constraints ?? [])) {
      patch.practical_constraints = ts.practicalConstraints;
    }
  }

  return patch;
}

/**
 * Build Phase 4 / Phase 6 `HouseholdContextInput` while strictly preserving
 * tri-state `true` vs `false` vs `null` and including ONLY persisted/real
 * indoor observations (never simulated demo zones).
 */
export function buildHouseholdContextInput(
  server: BackendHouseholdProfileResponse | null,
  local: HouseholdProfile,
  indoorObservations: BackendIndoorObservationResponse[] = []
): BackendHouseholdContextInput {
  const ts = local.triState;

  const obsInputs: BackendIndoorObservationInput[] = indoorObservations
    .slice(0, 10)
    .map((obs) => ({
      zone_name: obs.zone_name,
      pm2_5: obs.pm2_5,
      pm10: obs.pm10,
      unit: obs.unit,
      classification: obs.classification,
      observed_at: obs.observed_at,
      is_stale: obs.is_stale,
    }));

  if (server) {
    return {
      occupants_count: ts ? ts.occupantsCount : server.occupants_count,
      has_children: ts ? ts.hasChildren : server.has_children,
      has_older_adults: ts ? ts.hasOlderAdults : server.has_older_adults,
      respiratory_sensitivity: ts
        ? ts.respiratorySensitivity
        : server.respiratory_sensitivity,
      home_type: ts ? ts.homeType : server.home_type,
      has_hepa_purifier: ts ? ts.hasHepaPurifier : server.has_hepa_purifier,
      has_kitchen_exhaust: ts ? ts.hasKitchenExhaust : server.has_kitchen_exhaust,
      supports_cross_ventilation: ts
        ? ts.supportsCrossVentilation
        : server.supports_cross_ventilation,
      budget_tier: local.budgetTier ? BUDGET_TO_BACKEND[local.budgetTier] : server.budget_tier,
      commute_mode: ts ? ts.commuteMode : server.commute_mode,
      outdoor_exercise_planned: ts
        ? ts.outdoorExercisePlanned
        : server.outdoor_exercise_planned,
      outdoor_window_preference: ts
        ? ts.outdoorWindowPreference
        : server.outdoor_window_preference,
      uses_solid_fuel_or_incense: ts
        ? ts.usesSolidFuelOrIncense
        : server.uses_solid_fuel_or_incense,
      masks_available: ts ? ts.masksAvailable : server.masks_available,
      indoor_observations: obsInputs,
      excluded_categories: ts ? ts.excludedCategories : server.excluded_categories,
      practical_constraints: ts ? ts.practicalConstraints : server.practical_constraints,
    };
  }

  return {
    occupants_count: ts?.occupantsCount ?? null,
    has_children: ts?.hasChildren ?? null,
    has_older_adults: ts?.hasOlderAdults ?? null,
    respiratory_sensitivity: ts?.respiratorySensitivity ?? null,
    home_type: ts?.homeType ?? null,
    has_hepa_purifier: ts?.hasHepaPurifier ?? null,
    has_kitchen_exhaust: ts?.hasKitchenExhaust ?? null,
    supports_cross_ventilation: ts?.supportsCrossVentilation ?? null,
    budget_tier: local.budgetTier ? BUDGET_TO_BACKEND[local.budgetTier] : null,
    commute_mode: ts?.commuteMode ?? null,
    outdoor_exercise_planned: ts?.outdoorExercisePlanned ?? null,
    outdoor_window_preference: ts?.outdoorWindowPreference ?? null,
    uses_solid_fuel_or_incense: ts?.usesSolidFuelOrIncense ?? null,
    masks_available: ts?.masksAvailable ?? null,
    indoor_observations: obsInputs,
    excluded_categories: ts?.excludedCategories ?? [],
    practical_constraints: ts?.practicalConstraints ?? [],
  };
}

export function adaptIndoorObservationsToZones(
  observations: BackendIndoorObservationResponse[]
): IndoorZoneTelemetry[] {
  return observations.map((obs) => {
    const pm25 = obs.pm2_5;
    const statusLabel =
      obs.classification === 'unavailable'
        ? 'Unavailable'
        : pm25 === null
        ? obs.classification === 'estimate'
          ? 'Estimated'
          : 'Logged'
        : pm25 <= 15
        ? 'Pure'
        : pm25 <= 30
        ? 'Moderate'
        : 'Elevated';

    const freshnessLabel = obs.observed_at
      ? `${obs.classification === 'measured' ? 'Measured' : obs.classification === 'estimate' ? 'Estimated' : 'Logged'} · ${formatLocalHour(obs.observed_at)}`
      : `${obs.classification} · timestamp omitted`;

    return {
      id: obs.id,
      name: obs.zone_name,
      aqi: null, // Backend indoor observations record µg/m³ particulates, never fake AQI
      pm25: obs.pm2_5,
      pm10: obs.pm10,
      humidity: null,
      tempC: null,
      statusLabel,
      freshnessLabel,
      classification: obs.classification,
      note: obs.is_stale ? 'Marked stale — excluded from active rules' : undefined,
      isPaired: true,
      observedAt: obs.observed_at,
      isStale: obs.is_stale,
      isPersistedBackend: true,
    };
  });
}

export function adaptAskAiraRequest(params: {
  query: string;
  location: string;
  householdSummary?: string | null;
  householdContext?: BackendHouseholdContextInput | null;
  history?: Array<{ sender: 'user' | 'aira'; text: string }>;
}): BackendAskAiraRequest {
  const cleanQuery = params.query.trim().slice(0, 500);
  const cleanLocation = params.location.trim().slice(0, 120) || 'Indiranagar, Bengaluru';
  const cleanSummary = params.householdSummary?.trim().slice(0, 200) || null;
  const trimmedHistory = (params.history ?? [])
    .filter((turn) => turn.text.trim().length > 0)
    .slice(-6)
    .map((turn) => ({
      sender: turn.sender,
      text: turn.text.trim().slice(0, 400),
    }));

  return {
    query: cleanQuery,
    location: cleanLocation,
    household_summary: cleanSummary,
    household_context: params.householdContext ?? null,
    history: trimmedHistory,
  };
}

export function adaptAskAiraResponse(response: BackendAskAiraResponse): AssistantResponse {
  const cards: ChatContextCard[] = (response.cards ?? []).map((card) => {
    const isPurifier = card.action_kind === 'purifier-boost';
    const isPark = card.action_kind === 'park-alert';
    return {
      id: card.id,
      eyebrow: card.eyebrow,
      badge: card.badge,
      title: card.title,
      description: card.description,
      footerLeft: card.footer_left,
      actionLabel: isPurifier
        ? 'Boost Purifier'
        : isPark
        ? 'Set Window Alert'
        : 'Save Action',
      completedLabel: isPurifier
        ? 'Purifier Boosted'
        : isPark
        ? 'Window Alert Set'
        : 'Action Saved',
      iconName: isPurifier ? 'mode_fan' : isPark ? 'schedule' : 'verified_user',
      tone: card.tone,
      actionKind: card.action_kind,
      recommendationId: card.recommendation_id ?? null,
    };
  });

  return {
    text: response.answer,
    secondaryText: response.secondary_note ?? undefined,
    sourceAttribution: response.source_attribution,
    cards,
    mode: response.mode,
    fallbackReason: response.fallback_reason ?? null,
    modelUsed: response.model_used ?? null,
    safetyDisclaimers: response.safety_disclaimers ?? [],
    authoritativeNaqi: response.authoritative_naqi,
  };
}

// ==================== Phase 7: Impact Tracking Adapters ====================

export interface ImpactEventFormDraft {
  confirmedCompleted: boolean;
  eventType: BackendImpactEventType;
  occurredAt: string;
  timezone?: string;
  householdId?: string | null;
  idempotencyKey?: string | null;
  clientContextTag?: BackendClientContextTag | null;
  indoorActionKind?: BackendIndoorActionKind;
  windowShiftKind?: BackendWindowShiftKind;
  shiftedMinutes?: number | null;
  protectionMeasure?: BackendProtectionMeasureKind;
  replacementMode?: BackendCommuteReplacementMode;
  displacedMode?: BackendDisplacedVehicleMode;
  distanceKm?: number | null;
  idlingContext?: BackendIdlingContextKind;
  durationMinutes?: number | null;
}

/**
 * Build a strict `POST /api/v1/impact/events` payload (`extra="forbid"`).
 * Only fields valid for the selected `event_type` are emitted, and
 * `confirmedCompleted` must be explicitly `true`.
 */
export function buildImpactEventCreateRequest(
  draft: ImpactEventFormDraft
): BackendImpactEventCreateRequest {
  if (draft.confirmedCompleted !== true) {
    throw new Error('Impact receipts require explicit user confirmation (confirmed_completed=true).');
  }

  const base = {
    confirmed_completed: true as const,
    occurred_at: draft.occurredAt,
    timezone: draft.timezone?.trim() || 'Asia/Kolkata',
    ...(draft.householdId ? { household_id: draft.householdId } : {}),
    ...(draft.idempotencyKey ? { idempotency_key: draft.idempotencyKey } : {}),
    ...(draft.clientContextTag ? { client_context_tag: draft.clientContextTag } : {}),
  };

  switch (draft.eventType) {
    case 'indoor_source_control': {
      if (!draft.indoorActionKind) {
        throw new Error('Select an indoor source-control action.');
      }
      return {
        ...base,
        event_type: 'indoor_source_control',
        indoor_action_kind: draft.indoorActionKind,
        ...(typeof draft.durationMinutes === 'number' && Number.isFinite(draft.durationMinutes)
          ? { duration_minutes: Math.round(draft.durationMinutes) }
          : {}),
      };
    }
    case 'clean_window_shift': {
      if (!draft.windowShiftKind) {
        throw new Error('Select a clean-window shift action.');
      }
      if (
        typeof draft.shiftedMinutes !== 'number' ||
        !Number.isFinite(draft.shiftedMinutes) ||
        draft.shiftedMinutes < 5 ||
        draft.shiftedMinutes > 720
      ) {
        throw new Error('Shifted duration must be between 5 and 720 minutes.');
      }
      return {
        ...base,
        event_type: 'clean_window_shift',
        window_shift_kind: draft.windowShiftKind,
        shifted_minutes: Math.round(draft.shiftedMinutes),
      };
    }
    case 'mask_or_route_protection': {
      if (!draft.protectionMeasure) {
        throw new Error('Select a mask or lower-traffic route protection measure.');
      }
      return {
        ...base,
        event_type: 'mask_or_route_protection',
        protection_measure: draft.protectionMeasure,
        ...(typeof draft.durationMinutes === 'number' && Number.isFinite(draft.durationMinutes)
          ? { duration_minutes: Math.round(draft.durationMinutes) }
          : {}),
      };
    }
    case 'commute_mode_shift': {
      if (!draft.replacementMode) {
        throw new Error('Select a replacement commute mode.');
      }
      return {
        ...base,
        event_type: 'commute_mode_shift',
        replacement_mode: draft.replacementMode,
        displaced_mode: draft.displacedMode ?? 'unspecified',
        ...(typeof draft.distanceKm === 'number' &&
        Number.isFinite(draft.distanceKm) &&
        draft.distanceKm > 0
          ? { distance_km: Number(draft.distanceKm) }
          : {}),
      };
    }
    case 'idling_avoidance': {
      if (!draft.idlingContext) {
        throw new Error('Select an idling-avoidance context.');
      }
      return {
        ...base,
        event_type: 'idling_avoidance',
        idling_context: draft.idlingContext,
        ...(draft.displacedMode ? { displaced_mode: draft.displacedMode } : {}),
        ...(typeof draft.durationMinutes === 'number' && Number.isFinite(draft.durationMinutes)
          ? { duration_minutes: Math.round(draft.durationMinutes) }
          : {}),
      };
    }
  }
}

const INDOOR_ACTION_LABELS: Record<string, string> = {
  ran_hepa_purifier: 'Ran HEPA Air Purifier',
  used_kitchen_exhaust: 'Ran Kitchen Exhaust Hood',
  closed_windows_high_aqi: 'Closed Windows During High Pollution',
  avoided_incense_or_solid_fuel: 'Avoided Indoor Incense or Solid Fuel',
  wet_mopped_dust: 'Wet-Mopped Settled Dust',
};

const WINDOW_SHIFT_LABELS: Record<string, string> = {
  shifted_outdoor_exercise: 'Shifted Outdoor Exercise to Cleaner Window',
  shifted_errands_or_commute: 'Shifted Errands or Commute Window',
  opened_windows_clean_hour: 'Cross-Ventilated During Cleaner Hour',
  rescheduled_outdoor_play: 'Rescheduled Outdoor Play to Cleaner Hour',
};

const PROTECTION_LABELS: Record<string, string> = {
  wore_n95_or_kn95_mask: 'Wore N95 / KN95 Respirator Mask',
  chose_lower_traffic_route: 'Chose Lower-Traffic Shaded Route',
  combined_mask_and_route: 'Used N95 Mask + Lower-Traffic Route',
};

const COMMUTE_MODE_LABELS: Record<string, string> = {
  walk: 'Walked Instead of Motor Vehicle',
  cycle: 'Cycled Instead of Motor Vehicle',
  suburban_rail: 'Suburban Rail Commute',
  metro_mrts: 'Metro / MRTS Commute',
  bus_city: 'City Bus Commute',
  carpool: 'Carpool Commute',
};

const IDLING_LABELS: Record<string, string> = {
  traffic_signal_engine_off: 'Switched Engine Off at Traffic Signal',
  pickup_wait_engine_off: 'Avoided Idling During Pickup Wait',
  parking_ac_idle_avoided: 'Avoided Parked AC Idling',
};

function resolveReceiptTitleAndIcon(receipt: BackendImpactReceiptResponse): {
  title: string;
  iconName: string;
  contextLabel: string;
} {
  const inputs = receipt.user_facts?.structured_inputs ?? {};

  switch (receipt.event_type) {
    case 'indoor_source_control': {
      const kind = String(inputs.indoor_action_kind ?? '');
      const duration = typeof inputs.duration_minutes === 'number' ? `${inputs.duration_minutes} mins` : 'Confirmed habit';
      const iconName =
        kind === 'ran_hepa_purifier'
          ? 'mode_fan'
          : kind === 'used_kitchen_exhaust'
          ? 'skillet'
          : kind === 'wet_mopped_dust'
          ? 'mop'
          : 'curtains_closed';
      return {
        title: INDOOR_ACTION_LABELS[kind] ?? 'Indoor Source Control',
        iconName,
        contextLabel: duration,
      };
    }
    case 'clean_window_shift': {
      const kind = String(inputs.window_shift_kind ?? '');
      const shiftedMins =
        typeof inputs.shifted_minutes === 'number' ? `${inputs.shifted_minutes} mins shifted` : 'Window shift';
      return {
        title: WINDOW_SHIFT_LABELS[kind] ?? 'Shifted to Cleaner Window',
        iconName: 'window',
        contextLabel: shiftedMins,
      };
    }
    case 'mask_or_route_protection': {
      const measure = String(inputs.protection_measure ?? '');
      const duration = typeof inputs.duration_minutes === 'number' ? `${inputs.duration_minutes} mins` : 'Outdoor trip';
      return {
        title: PROTECTION_LABELS[measure] ?? 'Personal Exposure Protection',
        iconName: measure === 'chose_lower_traffic_route' ? 'alt_route' : 'masks',
        contextLabel: duration,
      };
    }
    case 'commute_mode_shift': {
      const mode = String(inputs.replacement_mode ?? '');
      const dist =
        typeof inputs.distance_km === 'number' ? `${inputs.distance_km} km trip` : 'Distance omitted';
      const iconName =
        mode === 'walk'
          ? 'directions_walk'
          : mode === 'cycle'
          ? 'pedal_bike'
          : mode === 'bus_city'
          ? 'directions_bus'
          : mode === 'carpool'
          ? 'directions_car'
          : 'directions_subway';
      return {
        title: COMMUTE_MODE_LABELS[mode] ?? 'Commute Mode Shift',
        iconName,
        contextLabel: dist,
      };
    }
    case 'idling_avoidance': {
      const ctx = String(inputs.idling_context ?? '');
      const duration = typeof inputs.duration_minutes === 'number' ? `${inputs.duration_minutes} mins` : 'Engine off';
      return {
        title: IDLING_LABELS[ctx] ?? 'Avoided Vehicle Idling',
        iconName: 'no_crash',
        contextLabel: duration,
      };
    }
  }
}

export function adaptImpactReceipt(receipt: BackendImpactReceiptResponse): LiveImpactReceiptCard {
  const { title, iconName, contextLabel } = resolveReceiptTitleAndIcon(receipt);
  const timeStr = formatLocalHour(receipt.occurred_at, receipt.event_timezone);

  let badgeLabel: string;
  if (receipt.quantification_status === 'quantified') {
    badgeLabel = 'Quantified Estimate';
  } else if (receipt.quantification_status === 'qualitative') {
    badgeLabel =
      receipt.action_domain === 'exposure_protection' ? 'Exposure Habit' : 'Qualitative Action';
  } else {
    badgeLabel = 'Unquantified';
  }

  let impactValueLabel: string;
  if (
    receipt.quantification_status === 'quantified' &&
    receipt.avoided_emissions_kg_co2 !== null
  ) {
    impactValueLabel = `~${receipt.avoided_emissions_kg_co2.toFixed(2)} ${
      receipt.derived_estimates.avoided_emissions_unit ?? 'kg CO₂'
    } avoided`;
  } else if (receipt.hours_shifted !== null && receipt.hours_shifted > 0) {
    impactValueLabel = `${receipt.hours_shifted} hrs shifted to cleaner window`;
  } else if (receipt.action_domain === 'exposure_protection') {
    impactValueLabel = 'Personal exposure safeguard (no CO₂ claim)';
  } else {
    impactValueLabel = 'Confirmed emissions habit (CO₂ not quantified)';
  }

  return {
    id: receipt.id,
    eventType: receipt.event_type,
    actionDomain: receipt.action_domain,
    quantificationStatus: receipt.quantification_status,
    title,
    timestampLabel: `${receipt.local_date} · ${timeStr}`,
    localDate: receipt.local_date,
    badgeLabel,
    badgeTone: receipt.quantification_status,
    impactValueLabel,
    contextLabel,
    iconName,
    avoidedEmissionsKgCo2: receipt.avoided_emissions_kg_co2,
    hoursShifted: receipt.hours_shifted,
    factorId: receipt.factor_id,
    methodVersion: receipt.method_version,
    userFacts: receipt.user_facts,
    derivedEstimates: receipt.derived_estimates,
    unavailableFields: receipt.unavailable_fields ?? [],
    factorProvenance: receipt.factor_provenance ?? [],
    claimGuardrails: receipt.claim_guardrails ?? '',
  };
}

export function adaptImpactReceiptsResponse(
  response: BackendImpactReceiptsListResponse
): LiveImpactReceiptsView {
  return {
    schemaVersion: response.schema_version,
    period: response.period,
    timezone: response.timezone,
    windowStartLocalDate: response.window_start_local_date,
    windowEndLocalDate: response.window_end_local_date,
    totalMatchingItems: response.total_matching_items,
    items: (response.items ?? []).map(adaptImpactReceipt),
    totals: response.totals,
    claimGuardrails: response.claim_guardrails ?? '',
    ownershipNotice: response.ownership_notice,
    privacyNotice: response.privacy_notice,
  };
}

function formatShortDateLabel(isoDate: string, isToday: boolean): string {
  if (isToday) return 'Today';
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(parsed);
}

export function adaptImpactRhythmResponse(
  response: BackendImpactRhythmResponse
): LiveImpactRhythmView {
  const buckets = response.buckets ?? [];
  const maxActions = Math.max(1, ...buckets.map((b) => b.total_confirmed_actions));
  const maxHours = Math.max(1, ...buckets.map((b) => b.hours_shifted));

  const bars: WeeklyRhythmBar[] = buckets.map((bucket, idx) => {
    const isToday =
      bucket.date === response.window_end_local_date || idx === buckets.length - 1;
    const actionsHeight =
      bucket.total_confirmed_actions > 0
        ? Math.max(18, Math.round((bucket.total_confirmed_actions / maxActions) * 130))
        : 0;
    const hoursHeight =
      bucket.hours_shifted > 0
        ? Math.max(14, Math.round((bucket.hours_shifted / maxHours) * 110))
        : 0;

    return {
      day: formatShortDateLabel(bucket.date, isToday),
      date: bucket.date,
      actionsHeight,
      hoursHeight,
      actionsCount: bucket.total_confirmed_actions,
      hoursShifted: bucket.hours_shifted,
      isToday,
      exposureProtectionCount: bucket.exposure_protection_count,
      emissionsReductionCount: bucket.emissions_reduction_count,
      quantifiedEmissionsEventsCount: bucket.quantified_emissions_events_count,
      unquantifiedEventsCount: bucket.unquantified_events_count,
      avoidedEmissionsKgCo2: bucket.avoided_emissions_kg_co2,
    };
  });

  return {
    schemaVersion: response.schema_version,
    days: response.days,
    timezone: response.timezone,
    windowStartLocalDate: response.window_start_local_date,
    windowEndLocalDate: response.window_end_local_date,
    bars,
    totals: response.totals,
    claimGuardrails: response.claim_guardrails ?? '',
    ownershipNotice: response.ownership_notice,
    privacyNotice: response.privacy_notice,
  };
}
