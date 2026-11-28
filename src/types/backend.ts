/**
 * Exact TypeScript mirrors of FastAPI backend schemas under `backend/app/schemas/`.
 * Keep strictly aligned with backend contracts; do not invent fields.
 */

export type BackendDataClassification = 'measured' | 'forecast' | 'estimate' | 'unavailable';
export type BackendAvailabilityStatus = 'available' | 'stale' | 'unavailable' | 'unconfigured';

export interface BackendErrorResponse {
  code: string;
  message: string;
  details?: Record<string, unknown> | unknown[] | null;
  request_id?: string | null;
}

export interface BackendCoordinates {
  latitude: number;
  longitude: number;
  elevation_m?: number | null;
}

export interface BackendGeoLocation {
  query: string;
  resolved_name: string;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  country_code?: string | null;
  timezone: string;
  coordinates: BackendCoordinates;
  source: string;
}

export interface BackendPollutantMeasurement {
  pollutant: string;
  raw_parameter: string;
  value: number | null;
  unit: string;
  min_value?: number | null;
  max_value?: number | null;
  observed_at: string | null;
  age_minutes: number | null;
  is_stale: boolean | null;
  classification: BackendDataClassification;
}

export interface BackendFreshnessMetadata {
  observed_at: string | null;
  retrieved_at: string;
  age_minutes: number | null;
  is_stale: boolean;
  stale_threshold_minutes: number;
}

export interface BackendStationObservationBundle {
  status: BackendAvailabilityStatus;
  classification: 'measured' | 'unavailable';
  source: string;
  source_attribution: string;
  license_note?: string | null;
  station_id?: string | null;
  station_name?: string | null;
  city?: string | null;
  state?: string | null;
  coordinates?: BackendCoordinates | null;
  distance_km?: number | null;
  pollutants: Record<string, BackendPollutantMeasurement>;
  missing_pollutants: string[];
  stale_pollutants: string[];
  freshness: BackendFreshnessMetadata;
  status_reason?: string | null;
}

export interface BackendForecastModelIndex {
  index_system: 'european_aqi' | 'us_aqi';
  value: number | null;
  unit: string;
  is_indian_naqi: false;
}

export interface BackendWeatherSnapshot {
  temperature_c: number | null;
  temperature_unit: string;
  humidity_pct: number | null;
  humidity_unit: string;
  wind_speed_kmh: number | null;
  wind_speed_unit: string;
  wind_direction_deg: number | null;
  wind_direction_unit: string;
  boundary_layer_height_m: number | null;
  boundary_layer_height_unit: string;
}

export interface BackendHourlyForecastPointNormalized {
  timestamp: string;
  classification: 'forecast';
  pollutants: Record<string, BackendPollutantMeasurement>;
  model_indices: BackendForecastModelIndex[];
  weather: BackendWeatherSnapshot;
}

export interface BackendForecastBundle {
  status: BackendAvailabilityStatus;
  classification: 'forecast' | 'unavailable';
  source: string;
  source_attribution: string;
  coordinates?: BackendCoordinates | null;
  timezone: string;
  current_pollutants: Record<string, BackendPollutantMeasurement>;
  current_model_indices: BackendForecastModelIndex[];
  current_weather: BackendWeatherSnapshot | null;
  hourly: BackendHourlyForecastPointNormalized[];
  freshness: BackendFreshnessMetadata;
  status_reason?: string | null;
}

export interface BackendEnvironmentalSnapshot {
  location: BackendGeoLocation | null;
  ground_observation: BackendStationObservationBundle;
  forecast: BackendForecastBundle;
  warnings: string[];
  retrieved_at: string;
}

export type BackendNaqiCategory =
  | 'Good'
  | 'Satisfactory'
  | 'Moderate'
  | 'Poor'
  | 'Very Poor'
  | 'Severe';

export type BackendOverallNaqiStatus = 'valid' | 'insufficient_data' | 'unavailable';

export interface BackendPollutantObservationMetadata {
  source?: string | null;
  station_id?: string | null;
  classification: BackendDataClassification;
  raw_value?: number | null;
  truncated_value?: number | null;
  unit: string;
  averaging_period_hours?: number | null;
  valid_hours_count?: number | null;
  observed_at?: string | null;
  window_start?: string | null;
  window_end?: string | null;
  is_stale?: boolean | null;
  coverage_verified: boolean;
}

export interface BackendPollutantSubIndexResult {
  pollutant: string;
  status: string;
  classification: BackendDataClassification;
  raw_concentration?: number | null;
  concentration?: number | null;
  truncation_precision?: string | null;
  unit: string;
  required_unit?: string | null;
  averaging_period_hours?: number | null;
  required_averaging_hours?: number | null;
  valid_hours_count?: number | null;
  observed_at?: string | null;
  source?: string | null;
  station_id?: string | null;
  sub_index?: number | null;
  raw_sub_index?: number | null;
  category?: BackendNaqiCategory | null;
  exceeds_severe_threshold: boolean;
  fallback_used: boolean;
  fallback_reason?: string | null;
  primary_metadata?: BackendPollutantObservationMetadata | null;
  fallback_metadata?: BackendPollutantObservationMetadata | null;
  reason?: string | null;
}

export interface BackendIndianNaqiResult {
  status: BackendOverallNaqiStatus;
  classification: 'measured' | 'unavailable';
  aqi: number | null;
  category: BackendNaqiCategory | null;
  exceeds_severe_threshold: boolean;
  dominant_pollutant: string | null;
  dominant_pollutants: string[];
  valid_pollutant_count: number;
  has_required_particulate: boolean;
  pollutant_results: Record<string, BackendPollutantSubIndexResult>;
  reason: string | null;
  methodology_notes: string[];
}

export interface BackendForecastContextSummary {
  status: BackendAvailabilityStatus;
  classification: 'forecast' | 'unavailable';
  source: string;
  source_attribution: string;
  pm2_5_ugm3: number | null;
  pm10_ugm3: number | null;
  model_indices: BackendForecastModelIndex[];
  weather: BackendWeatherSnapshot | null;
  freshness: BackendFreshnessMetadata;
  note: string;
}

export interface BackendAirQualityInterpretationResponse {
  location: BackendGeoLocation | null;
  indian_naqi: BackendIndianNaqiResult;
  ground_station_status: BackendAvailabilityStatus;
  ground_station_source: string;
  ground_station_name: string | null;
  ground_freshness: BackendFreshnessMetadata;
  forecast_context: BackendForecastContextSummary;
  warnings: string[];
  evaluated_at: string;
}

export type BackendRecommendationGoal = 'exposure_protection' | 'emissions_reduction';
export type BackendRecommendationCategory =
  | 'outdoor_activity'
  | 'ventilation_indoor'
  | 'air_purifier'
  | 'source_reduction'
  | 'cooking_cleaning'
  | 'commuting_routines'
  | 'low_cost_protection'
  | 'sustainable_emissions';
export type BackendPriorityLevel = 'critical' | 'high' | 'medium' | 'low';
export type BackendEffortLevel = 'minimal' | 'low' | 'moderate' | 'high';
export type BackendCostTier = 'free' | 'low_cost' | 'moderate' | 'equipment_required';
export type BackendConfidenceLevel = 'high' | 'medium' | 'low';
export type BackendEvidenceBasis =
  | 'measured_naqi'
  | 'measured_station_snapshot'
  | 'measured_indoor'
  | 'forecast_model'
  | 'weather_context'
  | 'household_context'
  | 'general_precaution';

export type BackendHouseholdBudgetTier = 'free' | 'low_cost' | 'flexible';
export type BackendHomeType = 'apartment' | 'independent_house' | 'shared_housing' | 'other';
export type BackendCommuteMode =
  | 'car_or_cab'
  | 'two_wheeler'
  | 'public_transit'
  | 'walk_or_cycle'
  | 'work_from_home'
  | 'mixed';
export type BackendOutdoorWindowPreference = 'morning' | 'midday' | 'evening' | 'flexible';

export interface BackendIndoorObservationInput {
  zone_name: string;
  pm2_5?: number | null;
  pm10?: number | null;
  unit?: string;
  classification: BackendDataClassification;
  observed_at?: string | null;
  is_stale?: boolean | null;
}

export interface BackendHouseholdContextInput {
  occupants_count?: number | null;
  has_children?: boolean | null;
  has_older_adults?: boolean | null;
  respiratory_sensitivity?: boolean | null;
  home_type?: BackendHomeType | null;
  has_hepa_purifier?: boolean | null;
  has_kitchen_exhaust?: boolean | null;
  supports_cross_ventilation?: boolean | null;
  budget_tier?: BackendHouseholdBudgetTier | null;
  commute_mode?: BackendCommuteMode | null;
  outdoor_exercise_planned?: boolean | null;
  outdoor_window_preference?: BackendOutdoorWindowPreference | null;
  uses_solid_fuel_or_incense?: boolean | null;
  masks_available?: boolean | null;
  indoor_observations?: BackendIndoorObservationInput[];
  excluded_categories?: BackendRecommendationCategory[];
  practical_constraints?: string[];
}

export interface BackendRecommendationRequest {
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  household?: BackendHouseholdContextInput;
  max_recommendations?: number;
  include_general_precaution_when_unavailable?: boolean;
}

export interface BackendEvidenceCitation {
  basis: BackendEvidenceBasis;
  classification: BackendDataClassification;
  source?: string | null;
  summary: string;
  observed_at?: string | null;
  is_stale?: boolean | null;
}

export interface BackendPrioritizationScore {
  priority_level: BackendPriorityLevel;
  priority_rank: number;
  severity_score: number;
  relevance_score: number;
  feasibility_score: number;
  total_score: number;
  rule_id: string;
}

export interface BackendRecommendationItem {
  id: string;
  rule_version: string;
  goal_type: BackendRecommendationGoal;
  category: BackendRecommendationCategory;
  title: string;
  description: string;
  reason: string;
  supporting_evidence: BackendEvidenceCitation[];
  applicable_conditions: string[];
  required_household_context: string[];
  priority: BackendPriorityLevel;
  priority_order: number;
  effort: BackendEffortLevel;
  cost_classification: BackendCostTier;
  confidence: BackendConfidenceLevel;
  evidence_bases: BackendEvidenceBasis[];
  limitations: string[];
  prerequisites: string[];
  prioritization: BackendPrioritizationScore;
}

export interface BackendSuppressedRuleNote {
  rule_id: string;
  suppression_type: string;
  reason: string;
}

export interface BackendEvidenceConflict {
  topic: string;
  measured_summary: string;
  forecast_summary: string;
  resolution: string;
}

export interface BackendHouseholdContextSummary {
  provided_fields: string[];
  explicit_false_fields: string[];
  unknown_fields: string[];
  indoor_zones_count: number;
  fresh_measured_indoor_zones: number;
  stale_measured_indoor_zones: number;
  estimated_indoor_zones: number;
  unavailable_or_invalid_indoor_zones: number;
}

export interface BackendEvidenceAssessment {
  naqi_status: BackendOverallNaqiStatus;
  naqi_value: number | null;
  naqi_category: BackendNaqiCategory | null;
  measured_station_status: BackendAvailabilityStatus;
  measured_freshness_status: 'fresh' | 'stale' | 'mixed' | 'unverified' | 'unavailable';
  measured_source: string | null;
  measured_observed_at: string | null;
  forecast_status: BackendAvailabilityStatus;
  forecast_bundle_freshness_status: 'fresh' | 'stale' | 'unavailable';
  forecast_pollutant_freshness_status: 'fresh' | 'stale' | 'mixed' | 'unverified' | 'unavailable';
  forecast_source: string | null;
  forecast_observed_at: string | null;
  forecast_is_indian_naqi: false;
  indoor_status: 'fresh_measured' | 'stale_measured' | 'estimated' | 'mixed' | 'unavailable';
  indoor_max_age_minutes: number;
  indoor_future_skew_minutes: number;
  household_context: BackendHouseholdContextSummary;
  conflicts: BackendEvidenceConflict[];
  limitations: string[];
}

export interface BackendRecommendationResponse {
  engine_version: string;
  rule_catalogue_version: string;
  location: BackendGeoLocation | null;
  evidence: BackendEvidenceAssessment;
  recommendations: BackendRecommendationItem[];
  exposure_protection_count: number;
  emissions_reduction_count: number;
  suppressed_rules: BackendSuppressedRuleNote[];
  empty_reason: string | null;
  safety_disclaimers: string[];
  evaluated_at: string;
}

export type BackendMemberRoleGroup = 'adult' | 'child' | 'older_adult';
export type BackendMemberSensitivityLevel = 'standard' | 'moderate' | 'high';

export interface BackendHouseholdCreateRequest {
  household_label?: string | null;
  location_query?: string | null;
  city_short?: string | null;
  home_type?: BackendHomeType | null;
  occupants_count?: number | null;
  has_children?: boolean | null;
  has_older_adults?: boolean | null;
  respiratory_sensitivity?: boolean | null;
  has_hepa_purifier?: boolean | null;
  has_kitchen_exhaust?: boolean | null;
  supports_cross_ventilation?: boolean | null;
  uses_solid_fuel_or_incense?: boolean | null;
  masks_available?: boolean | null;
  budget_tier?: BackendHouseholdBudgetTier | null;
  commute_mode?: BackendCommuteMode | null;
  outdoor_exercise_planned?: boolean | null;
  outdoor_window_preference?: BackendOutdoorWindowPreference | null;
  sensitivity_tags?: string[];
  routine_tags?: string[];
  equipment_tags?: string[];
  excluded_categories?: BackendRecommendationCategory[];
  practical_constraints?: string[];
  share_aggregate_circle?: boolean;
  alerts_enabled?: boolean;
  onboarding_completed?: boolean;
}

export type BackendHouseholdPatchRequest = Partial<BackendHouseholdCreateRequest>;

export interface BackendHouseholdMemberCreateRequest {
  display_name: string;
  role_group: BackendMemberRoleGroup;
  sensitivity_level?: BackendMemberSensitivityLevel;
  sensitivity_tags?: string[];
}

export interface BackendHouseholdMemberResponse {
  id: string;
  household_id: string;
  display_name: string;
  role_group: BackendMemberRoleGroup;
  sensitivity_level: BackendMemberSensitivityLevel;
  sensitivity_tags: string[];
  created_at: string;
  updated_at: string;
}

export interface BackendIndoorObservationCreateRequest {
  zone_name: string;
  pm2_5?: number | null;
  pm10?: number | null;
  unit?: string;
  classification?: BackendDataClassification;
  observed_at?: string | null;
  is_stale?: boolean | null;
}

export interface BackendIndoorObservationResponse {
  id: string;
  household_id: string;
  zone_name: string;
  pm2_5: number | null;
  pm10: number | null;
  unit: string;
  classification: BackendDataClassification;
  observed_at: string | null;
  is_stale: boolean | null;
  created_at: string;
}

export interface BackendHouseholdProfileResponse {
  schema_version: string;
  id: string;
  household_label: string | null;
  location_query: string | null;
  city_short: string | null;
  home_type: BackendHomeType | null;
  occupants_count: number | null;
  has_children: boolean | null;
  has_older_adults: boolean | null;
  respiratory_sensitivity: boolean | null;
  has_hepa_purifier: boolean | null;
  has_kitchen_exhaust: boolean | null;
  supports_cross_ventilation: boolean | null;
  uses_solid_fuel_or_incense: boolean | null;
  masks_available: boolean | null;
  budget_tier: BackendHouseholdBudgetTier | null;
  commute_mode: BackendCommuteMode | null;
  outdoor_exercise_planned: boolean | null;
  outdoor_window_preference: BackendOutdoorWindowPreference | null;
  sensitivity_tags: string[];
  routine_tags: string[];
  equipment_tags: string[];
  excluded_categories: BackendRecommendationCategory[];
  practical_constraints: string[];
  share_aggregate_circle: boolean;
  alerts_enabled: boolean;
  onboarding_completed: boolean;
  members: BackendHouseholdMemberResponse[];
  indoor_observations: BackendIndoorObservationResponse[];
  ownership_notice: string;
  privacy_notice: string;
  created_at: string;
  updated_at: string;
}

export interface BackendConversationTurn {
  sender: 'user' | 'aira';
  text: string;
}

export interface BackendAskAiraRequest {
  query: string;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  household_id?: string | null;
  household_summary?: string | null;
  household_context?: BackendHouseholdContextInput | null;
  history?: BackendConversationTurn[];
}

export interface BackendAssistantActionCard {
  id: string;
  eyebrow: string;
  badge: string;
  title: string;
  description: string;
  footer_left: string;
  tone: 'secondary' | 'tertiary';
  action_kind: 'park-alert' | 'purifier-boost' | 'info';
  recommendation_id?: string | null;
}

export interface BackendAskAiraResponse {
  answer: string;
  secondary_note?: string | null;
  source_attribution: string;
  mode: 'gemini_grounded' | 'deterministic_fallback';
  fallback_reason?: string | null;
  model_used?: string | null;
  authoritative_naqi: BackendIndianNaqiResult;
  authoritative_recommendations: BackendRecommendationItem[];
  cards: BackendAssistantActionCard[];
  safety_disclaimers: string[];
  generated_at: string;
}

// ==================== Phase 7: Impact Tracking Contracts (phase7-v1) ====================

export type BackendActionDomain = 'exposure_protection' | 'emissions_reduction';

export type BackendImpactEventType =
  | 'indoor_source_control'
  | 'clean_window_shift'
  | 'mask_or_route_protection'
  | 'commute_mode_shift'
  | 'idling_avoidance';

export type BackendQuantificationStatus = 'quantified' | 'qualitative' | 'unquantified';

export type BackendIndoorActionKind =
  | 'ran_hepa_purifier'
  | 'used_kitchen_exhaust'
  | 'closed_windows_high_aqi'
  | 'avoided_incense_or_solid_fuel'
  | 'wet_mopped_dust';

export type BackendWindowShiftKind =
  | 'shifted_outdoor_exercise'
  | 'shifted_errands_or_commute'
  | 'opened_windows_clean_hour'
  | 'rescheduled_outdoor_play';

export type BackendProtectionMeasureKind =
  | 'wore_n95_or_kn95_mask'
  | 'chose_lower_traffic_route'
  | 'combined_mask_and_route';

export type BackendCommuteReplacementMode =
  | 'walk'
  | 'cycle'
  | 'suburban_rail'
  | 'metro_mrts'
  | 'bus_city'
  | 'carpool';

export type BackendDisplacedVehicleMode =
  | 'small_petrol_car'
  | 'petrol_hatchback'
  | 'diesel_hatchback'
  | 'petrol_sedan'
  | 'diesel_sedan'
  | 'petrol_suv'
  | 'diesel_suv'
  | 'two_wheeler_scooter'
  | 'two_wheeler_motorcycle'
  | 'auto_rickshaw_petrol'
  | 'auto_rickshaw_cng'
  | 'unspecified';

export type BackendIdlingContextKind =
  | 'traffic_signal_engine_off'
  | 'pickup_wait_engine_off'
  | 'parking_ac_idle_avoided';

export type BackendClientContextTag =
  | 'recommendation_card'
  | 'quick_log'
  | 'commute_check'
  | 'morning_routine'
  | 'evening_routine'
  | 'high_aqi_alert';

export type BackendReceiptPeriod = 'today' | 'week' | 'all';

interface BackendImpactEventBaseRequest {
  confirmed_completed: true;
  action_domain?: BackendActionDomain | null;
  occurred_at: string;
  timezone?: string;
  household_id?: string | null;
  idempotency_key?: string | null;
  client_context_tag?: BackendClientContextTag | null;
}

export type BackendImpactEventCreateRequest =
  | (BackendImpactEventBaseRequest & {
      event_type: 'indoor_source_control';
      indoor_action_kind: BackendIndoorActionKind;
      duration_minutes?: number;
    })
  | (BackendImpactEventBaseRequest & {
      event_type: 'clean_window_shift';
      window_shift_kind: BackendWindowShiftKind;
      shifted_minutes: number;
    })
  | (BackendImpactEventBaseRequest & {
      event_type: 'mask_or_route_protection';
      protection_measure: BackendProtectionMeasureKind;
      duration_minutes?: number;
    })
  | (BackendImpactEventBaseRequest & {
      event_type: 'commute_mode_shift';
      replacement_mode: BackendCommuteReplacementMode;
      displaced_mode?: BackendDisplacedVehicleMode;
      distance_km?: number;
    })
  | (BackendImpactEventBaseRequest & {
      event_type: 'idling_avoidance';
      idling_context: BackendIdlingContextKind;
      displaced_mode?: BackendDisplacedVehicleMode;
      duration_minutes?: number;
    });

export interface BackendImpactUserFacts {
  input_provenance: string;
  confirmed_completed: boolean;
  occurred_at: string;
  event_timezone: string;
  local_date: string;
  structured_inputs: Record<string, unknown>;
}

export interface BackendImpactDerivedEstimates {
  quantification_status: BackendQuantificationStatus;
  avoided_emissions_kg_co2: number | null;
  avoided_emissions_unit: string | null;
  hours_shifted: number | null;
  hours_shifted_unit: string | null;
  formula: string;
  method_version: string;
  unavailable_reason: string | null;
  assumptions: string[];
  scope_boundary_notice: string;
}

export interface BackendImpactFactorProvenance {
  factor_id: string;
  role: 'displaced_mode' | 'replacement_mode' | 'unavailable';
  value: number | null;
  unit: string | null;
  source_title: string;
  publisher: string;
  version: string;
  geography: string;
  reference_year: string;
  gas_boundary: string;
  limitations: string;
}

export interface BackendImpactReceiptResponse {
  schema_version: string;
  id: string;
  household_id: string | null;
  idempotency_key: string | null;
  idempotent_replay: boolean;
  event_type: BackendImpactEventType;
  action_domain: BackendActionDomain;
  confirmed_completed: boolean;
  occurred_at: string;
  recorded_at: string;
  event_timezone: string;
  local_date: string;
  quantification_status: BackendQuantificationStatus;
  avoided_emissions_kg_co2: number | null;
  hours_shifted: number | null;
  factor_id: string | null;
  method_version: string;
  user_facts: BackendImpactUserFacts;
  derived_estimates: BackendImpactDerivedEstimates;
  unavailable_fields: string[];
  factor_provenance: BackendImpactFactorProvenance[];
  claim_guardrails: string;
}

export interface BackendImpactPeriodTotalsResponse {
  total_confirmed_actions: number;
  exposure_protection_count: number;
  emissions_reduction_count: number;
  hours_shifted: number;
  hours_shifted_unit: string;
  quantified_emissions_events_count: number;
  unquantified_events_count: number;
  unquantified_emissions_events_count: number;
  quantified_avoided_emissions_kg_co2: number | null;
  avoided_emissions_unit: string;
  method_version: string;
}

export interface BackendImpactReceiptsListResponse {
  schema_version: string;
  period: BackendReceiptPeriod;
  timezone: string;
  as_of: string;
  window_start_local_date: string | null;
  window_end_local_date: string | null;
  total_matching_items: number;
  items: BackendImpactReceiptResponse[];
  totals: BackendImpactPeriodTotalsResponse;
  claim_guardrails: string;
  ownership_notice: string;
  privacy_notice: string;
}

export interface BackendImpactRhythmBucket {
  date: string;
  total_confirmed_actions: number;
  exposure_protection_count: number;
  emissions_reduction_count: number;
  hours_shifted: number;
  quantified_emissions_events_count: number;
  unquantified_events_count: number;
  avoided_emissions_kg_co2: number | null;
}

export interface BackendImpactRhythmResponse {
  schema_version: string;
  days: number;
  timezone: string;
  as_of: string;
  window_start_local_date: string;
  window_end_local_date: string;
  buckets: BackendImpactRhythmBucket[];
  totals: BackendImpactPeriodTotalsResponse;
  claim_guardrails: string;
  ownership_notice: string;
  privacy_notice: string;
}


// ---------------------------------------------------------------------------
// Stage 1B Authentication & Session Contracts
// ---------------------------------------------------------------------------

export interface BackendUserResponse {
  id: string;
  email: string;
  display_name: string;
  is_verified: boolean;
  created_at: string;
}

export interface BackendAuthSessionResponse {
  access_token: string;
  token_type: string;
  expires_in_seconds: number;
  user: BackendUserResponse;
}

export interface BackendRegisterRequest {
  email: string;
  password: string;
  display_name: string;
}

export interface BackendLoginRequest {
  email: string;
  password: string;
}

export interface BackendVerifyEmailRequest {
  token: string;
}

export interface BackendEmailAddressRequest {
  email: string;
}

export interface BackendPasswordResetConfirmRequest {
  token: string;
  new_password: string;
}

export interface BackendAuthMessageResponse {
  message: string;
}
