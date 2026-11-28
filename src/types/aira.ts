import type {
  BackendAvailabilityStatus,
  BackendCommuteMode,
  BackendForecastModelIndex,
  BackendFreshnessMetadata,
  BackendGeoLocation,
  BackendHomeType,
  BackendImpactDerivedEstimates,
  BackendImpactFactorProvenance,
  BackendImpactPeriodTotalsResponse,
  BackendImpactUserFacts,
  BackendActionDomain,
  BackendImpactEventType,
  BackendQuantificationStatus,
  BackendIndianNaqiResult,
  BackendIndoorObservationResponse,
  BackendOutdoorWindowPreference,
  BackendPollutantMeasurement,
  BackendRecommendationCategory,
  BackendWeatherSnapshot,
} from './backend';

export type AppRoute =
  | 'today'
  | 'routine-radar'
  | 'indoor-air-coach'
  | 'impact-receipts'
  | 'neighbourhood-circle'
  | 'ask-aira'
  | 'settings-profile'
  | 'onboarding';

export type DataMode = 'live' | 'demo';

export type DataClassification = 'measured' | 'forecast' | 'estimate' | 'unavailable';

export type BudgetTier = 'Free' | 'Low-cost' | 'Flexible';

export type SensitivityTag =
  | 'Asthma'
  | 'Young Children'
  | 'Elderly'
  | 'Pollen / Dust Allergies'
  | 'General Wellness';

export type EquipmentOption =
  | 'HEPA Purifier'
  | 'Exhaust Fans'
  | 'Cross-Ventilation'
  | 'None / Natural Only';

export type RoutineOptionId =
  | 'morning-walk'
  | 'metro-commute'
  | 'car-cab'
  | 'outdoor-exercise'
  | 'wfh'
  | 'school-dropoff';

export interface AirQualityStationReading {
  stationId: string;
  stationName: string;
  city: string;
  neighbourhood: string;
  aqi: number;
  aqiCategory: 'Good' | 'Moderate' | 'Unhealthy' | 'Poor';
  pm25: number;
  pm10: number;
  no2: number;
  humidity: number;
  windSpeedKmh: number;
  windDirection: string;
  updatedLabel: string;
  calibrationNote: string;
  sourceLabel: string;
  isDemoData: boolean;
  classification: DataClassification;
}

export interface LiveEnvironmentalView {
  locationLabel: string;
  cityShort: string;
  resolvedLocation: BackendGeoLocation | null;
  indianNaqi: BackendIndianNaqiResult;
  groundStation: {
    status: BackendAvailabilityStatus;
    classification: 'measured' | 'unavailable';
    source: string;
    sourceAttribution: string;
    stationId: string | null;
    stationName: string | null;
    distanceKm: number | null;
    freshness: BackendFreshnessMetadata;
    statusReason: string | null;
    pm25: BackendPollutantMeasurement | null;
    pm10: BackendPollutantMeasurement | null;
    no2: BackendPollutantMeasurement | null;
    o3: BackendPollutantMeasurement | null;
    so2: BackendPollutantMeasurement | null;
    co: BackendPollutantMeasurement | null;
    missingPollutants: string[];
    stalePollutants: string[];
  };
  forecastContext: {
    status: BackendAvailabilityStatus;
    classification: 'forecast' | 'unavailable';
    source: string;
    sourceAttribution: string;
    pm25: number | null;
    pm10: number | null;
    modelIndices: BackendForecastModelIndex[];
    weather: BackendWeatherSnapshot | null;
    freshness: BackendFreshnessMetadata;
    statusReason: string | null;
    note: string;
    isIndianNaqi: false;
  };
  warnings: string[];
  retrievedAt: string;
  evaluatedAt: string;
}

export interface HourlyForecastPoint {
  time: string;
  aqi: number;
  pm25: number;
  label: string;
  isCurrent?: boolean;
  isOptimal?: boolean;
  isHighRisk?: boolean;
  classification: DataClassification;
  indexSystem?: 'us_aqi' | 'european_aqi' | 'sample_aqi';
  isIndianNaqi?: boolean;
}

export interface AqiTrendPoint {
  hourOffset: number;
  timeLabel: string;
  fullTimeLabel: string;
  aqi: number;
  pm25: number;
  category: 'Good' | 'Moderate' | 'Unhealthy' | 'Poor';
  classification: DataClassification;
  indexSystem?: 'us_aqi' | 'european_aqi' | 'sample_aqi';
  isIndianNaqi?: boolean;
}

export interface FamilyMemberProfile {
  id: string;
  name: string;
  initial: string;
  roleLabel: string;
  roleGroup?: 'adult' | 'child' | 'older_adult';
  ageLabel?: string;
  conditionLabel: string;
  sensitivityLevel: 'High Sensitivity' | 'Moderate Sensitivity' | 'Standard';
  tags: string[];
  dailyGuidance: string;
  mobileGuidance: string;
  roomMetricLabel: string;
  iconName: string;
  accentTone: 'error' | 'tertiary' | 'secondary';
}

export interface PriorityRecommendation {
  id: string;
  priorityNumber: string;
  category: string;
  title: string;
  description: string;
  actionLabel: string;
  completedLabel: string;
  iconName: string;
  tone: 'tertiary' | 'secondary' | 'neutral';
  mobileTitle: string;
  mobileTimeWindow: string;
  mobileBadge: string;
  mobileDescription: string;
  mobileActionLabel: string;
  actionType: 'reminder' | 'purifier-boost' | 'route-view';
}

export interface RoutineSlot {
  id: string;
  time: string;
  title: string;
  subtitle: string;
  metricBadge: string;
  modeTag: string;
  iconName: string;
  mobileTitle: string;
  mobileBadge: string;
  mobileLocation: string;
  mobileDesc: string;
  mobileMetric: string;
  mobileDuration?: string;
  hasPhoto?: boolean;
}

export interface ActivityWindowCard {
  id: string;
  activity: string;
  timeWindow: string;
  description: string;
  iconName: string;
  tone: 'secondary' | 'primary' | 'tertiary' | 'neutral';
}

export interface IndoorZoneTelemetry {
  id: string;
  name: string;
  aqi: number | null;
  pm25: number | null;
  pm10?: number | null;
  humidity: number | null;
  tempC?: number | null;
  statusLabel: string;
  freshnessLabel: string;
  classification: DataClassification;
  note?: string;
  isPaired: boolean;
  modeLabel?: string;
  filterEfficiency?: number;
  observedAt?: string | null;
  isStale?: boolean | null;
  isPersistedBackend?: boolean;
}

export interface IndoorPriorityAction {
  id: string;
  order: number;
  title: string;
  description: string;
  mobileDescription: string;
  timingLabel: string;
  iconName: string;
  done: boolean;
  snoozed: boolean;
}

export interface IndoorHabitItem {
  id: string;
  tier: 'free' | 'low-cost' | 'equipment';
  categoryTitle: string;
  mobileTitle: string;
  description: string;
  mobileDetail: string;
  iconName: string;
}

export interface ImpactReceiptItem {
  id: string;
  title: string;
  timestampLabel: string;
  period: 'today' | 'week';
  badgeLabel: string;
  badgeTone: 'estimate' | 'habit' | 'time-shift';
  impactValueLabel: string;
  contextLabel: string;
  basisTitle: string;
  basisDetail: string;
  iconName: string;
}

export interface WeeklyRhythmBar {
  day: string;
  actionsHeight: number;
  hoursHeight: number;
  actionsCount: number;
  hoursShifted: number;
  isToday?: boolean;
  date?: string;
  exposureProtectionCount?: number;
  emissionsReductionCount?: number;
  quantifiedEmissionsEventsCount?: number;
  unquantifiedEventsCount?: number;
  avoidedEmissionsKgCo2?: number | null;
}

export interface LiveImpactReceiptCard {
  id: string;
  eventType: BackendImpactEventType;
  actionDomain: BackendActionDomain;
  quantificationStatus: BackendQuantificationStatus;
  title: string;
  timestampLabel: string;
  localDate: string;
  badgeLabel: string;
  badgeTone: 'quantified' | 'qualitative' | 'unquantified';
  impactValueLabel: string;
  contextLabel: string;
  iconName: string;
  avoidedEmissionsKgCo2: number | null;
  hoursShifted: number | null;
  factorId: string | null;
  methodVersion: string;
  userFacts: BackendImpactUserFacts;
  derivedEstimates: BackendImpactDerivedEstimates;
  unavailableFields: string[];
  factorProvenance: BackendImpactFactorProvenance[];
  claimGuardrails: string;
}

export interface LiveImpactReceiptsView {
  schemaVersion: string;
  period: 'today' | 'week' | 'all';
  timezone: string;
  windowStartLocalDate: string | null;
  windowEndLocalDate: string | null;
  totalMatchingItems: number;
  items: LiveImpactReceiptCard[];
  totals: BackendImpactPeriodTotalsResponse;
  claimGuardrails: string;
  ownershipNotice: string;
  privacyNotice: string;
}

export interface LiveImpactRhythmView {
  schemaVersion: string;
  days: number;
  timezone: string;
  windowStartLocalDate: string;
  windowEndLocalDate: string;
  bars: WeeklyRhythmBar[];
  totals: BackendImpactPeriodTotalsResponse;
  claimGuardrails: string;
  ownershipNotice: string;
  privacyNotice: string;
}

export interface CommunityChallenge {
  id: string;
  category: string;
  timeframe: string;
  title: string;
  mobileTitle: string;
  description: string;
  mobileDescription: string;
  householdsCount: number;
  progressText: string;
  mobileHighlight: string;
  joined: boolean;
  iconName: string;
  tone: 'secondary' | 'tertiary' | 'primary';
}

export interface NeighbourhoodActivity {
  id: string;
  title: string;
  mobileTitle: string;
  subtitle: string;
  mobileSubtitle: string;
  iconName: string;
  pledged: boolean;
  toastText: string;
}

export interface ChatContextCard {
  id: string;
  eyebrow: string;
  badge: string;
  title: string;
  description: string;
  footerLeft: string;
  actionLabel: string;
  completedLabel: string;
  iconName: string;
  tone: 'secondary' | 'tertiary';
  actionKind: 'park-alert' | 'purifier-boost' | 'info';
  recommendationId?: string | null;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'aira';
  text: string;
  secondaryText?: string;
  timestamp: string;
  sourceAttribution?: string;
  cards?: ChatContextCard[];
  helpfulVoted?: boolean;
  mode?: 'gemini_grounded' | 'deterministic_fallback' | 'demo';
  fallbackReason?: string | null;
  modelUsed?: string | null;
  safetyDisclaimers?: string[];
  authoritativeNaqi?: BackendIndianNaqiResult | null;
}

export interface SchedulePreferences {
  wakeSleep: string;
  commuteHours: string;
  exerciseWindow: string;
}

export interface NotificationPreferences {
  highAqiSpikeAlerts: boolean;
  cleanestWindowReminders: boolean;
  weeklyImpactSummary: boolean;
}

export interface DataSourceStatus {
  id: string;
  name: string;
  subtitle: string;
  statusLabel: string;
  isLive: boolean;
}

/**
 * Tri-state backend household fields preserving `true` vs `false` vs `null` (unknown).
 */
export interface TriStateHouseholdFields {
  homeType: BackendHomeType | null;
  occupantsCount: number | null;
  hasChildren: boolean | null;
  hasOlderAdults: boolean | null;
  respiratorySensitivity: boolean | null;
  hasHepaPurifier: boolean | null;
  hasKitchenExhaust: boolean | null;
  supportsCrossVentilation: boolean | null;
  usesSolidFuelOrIncense: boolean | null;
  masksAvailable: boolean | null;
  commuteMode: BackendCommuteMode | null;
  outdoorExercisePlanned: boolean | null;
  outdoorWindowPreference: BackendOutdoorWindowPreference | null;
  excludedCategories: BackendRecommendationCategory[];
  practicalConstraints: string[];
}

export interface HouseholdProfile {
  backendId?: string | null;
  householdName: string;
  primaryUserName: string;
  location: string;
  cityShort: string;
  adultsCount: number;
  childrenCount: number;
  seniorsCount: number;
  sensitivities: SensitivityTag[];
  routines: RoutineOptionId[];
  equipment: EquipmentOption[];
  budgetTier: BudgetTier | null;
  schedule: SchedulePreferences;
  notifications: NotificationPreferences;
  shareAggregateCircle: boolean;
  onboardingCompleted: boolean;
  members: FamilyMemberProfile[];
  triState?: TriStateHouseholdFields;
  indoorObservations?: BackendIndoorObservationResponse[];
}

export interface AssistantRequest {
  query: string;
  location: string;
  outdoorAqi?: number;
  indoorLivingAqi?: number;
  householdSummary: string;
  householdContext?: import('./backend').BackendHouseholdContextInput | null;
  history: Array<{ sender: 'user' | 'aira'; text: string }>;
}

export interface AssistantResponse {
  text: string;
  secondaryText?: string;
  sourceAttribution: string;
  cards?: ChatContextCard[];
  mode?: 'gemini_grounded' | 'deterministic_fallback' | 'demo';
  fallbackReason?: string | null;
  modelUsed?: string | null;
  safetyDisclaimers?: string[];
  authoritativeNaqi?: BackendIndianNaqiResult | null;
}
