export type AppRoute =
  | 'today'
  | 'routine-radar'
  | 'indoor-air-coach'
  | 'impact-receipts'
  | 'neighbourhood-circle'
  | 'ask-aira'
  | 'settings-profile'
  | 'onboarding';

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

export interface HourlyForecastPoint {
  time: string;
  aqi: number;
  pm25: number;
  label: string;
  isCurrent?: boolean;
  isOptimal?: boolean;
  isHighRisk?: boolean;
  classification: DataClassification;
}

export interface AqiTrendPoint {
  hourOffset: number;
  timeLabel: string;
  fullTimeLabel: string;
  aqi: number;
  pm25: number;
  category: 'Good' | 'Moderate' | 'Unhealthy' | 'Poor';
  classification: DataClassification;
}

export interface FamilyMemberProfile {
  id: string;
  name: string;
  initial: string;
  roleLabel: string;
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
  humidity: number | null;
  tempC?: number | null;
  statusLabel: string;
  freshnessLabel: string;
  classification: DataClassification;
  note?: string;
  isPaired: boolean;
  modeLabel?: string;
  filterEfficiency?: number;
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

export interface HouseholdProfile {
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
  budgetTier: BudgetTier;
  schedule: SchedulePreferences;
  notifications: NotificationPreferences;
  shareAggregateCircle: boolean;
  onboardingCompleted: boolean;
  members: FamilyMemberProfile[];
}

export interface AssistantRequest {
  query: string;
  location: string;
  outdoorAqi: number;
  indoorLivingAqi: number;
  householdSummary: string;
  history: Array<{ sender: 'user' | 'aira'; text: string }>;
}

export interface AssistantResponse {
  text: string;
  secondaryText?: string;
  sourceAttribution: string;
  cards?: ChatContextCard[];
}
