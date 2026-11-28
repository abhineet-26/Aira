import {
  INITIAL_CHALLENGES,
  INITIAL_CHAT_HISTORY,
  INITIAL_DATA_SOURCES,
  INITIAL_HOURLY_FORECAST,
  INITIAL_HOUSEHOLD_PROFILE,
  INITIAL_IMPACT_RECEIPTS,
  INITIAL_INDOOR_ACTIONS,
  INITIAL_INDOOR_ZONES,
  INITIAL_NEIGHBOURHOOD_ACTIVITIES,
  INITIAL_PRIORITIES,
  INITIAL_WEEKLY_RHYTHM,
  LOCATION_STATION_MAP,
  ROUTINE_ORIGINAL_SLOTS,
  ROUTINE_SUGGESTED_SLOTS,
  build24HourAqiTrend,
} from '../data/mockData';
import {
  adaptAskAiraRequest,
  adaptAskAiraResponse,
  adaptEnvironmentalData,
  adaptImpactReceipt,
  adaptImpactReceiptsResponse,
  adaptImpactRhythmResponse,
  adaptRecommendations,
  buildImpactEventCreateRequest,
  ImpactEventFormDraft,
  LiveRecommendationsView,
} from './adapters';
import { defaultApiClient, LocationTargetQuery } from './apiClient';
import type { BackendReceiptPeriod, BackendRecommendationRequest } from '../types/backend';
import {
  AirQualityStationReading,
  AqiTrendPoint,
  AssistantRequest,
  AssistantResponse,
  ChatMessage,
  CommunityChallenge,
  DataMode,
  DataSourceStatus,
  HouseholdProfile,
  HourlyForecastPoint,
  ImpactReceiptItem,
  IndoorPriorityAction,
  IndoorZoneTelemetry,
  LiveEnvironmentalView,
  LiveImpactReceiptCard,
  LiveImpactReceiptsView,
  LiveImpactRhythmView,
  NeighbourhoodActivity,
  PriorityRecommendation,
  RoutineSlot,
  WeeklyRhythmBar,
} from '../types/aira';

const STORAGE_KEYS = {
  household: 'aira_household_profile_v1',
  purifierBoosted: 'aira_purifier_boosted_v1',
  routineApplied: 'aira_routine_applied_v1',
  completedPriorities: 'aira_completed_priorities_v1',
  indoorActions: 'aira_indoor_actions_v1',
  pairedGuestRoom: 'aira_paired_guest_room_v1',
  challenges: 'aira_challenges_v1',
  activities: 'aira_activities_v1',
  chatHistory: 'aira_chat_history_v1',
  liveChatHistory: 'aira_chat_history_live_v1',
};

export function readStorageSafe<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(fallback)) {
      return Array.isArray(parsed) ? (parsed as T) : fallback;
    }
    if (typeof fallback === 'boolean') {
      return typeof parsed === 'boolean' ? (parsed as T) : fallback;
    }
    if (fallback !== null && typeof fallback === 'object') {
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as T)
        : fallback;
    }
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

function readStorage<T>(key: string, fallback: T): T {
  return readStorageSafe(key, fallback);
}

function writeStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / privacy mode failures gracefully
  }
}

/**
 * Air Quality & Weather Forecast Service
 * Live mode calls GET /api/v1/environmental/snapshot + GET /api/v1/air-quality/interpretation
 * with zero silent fallback to mock values.
 */
export const airQualityService = {
  async getLiveEnvironmental(target: LocationTargetQuery): Promise<{
    view: LiveEnvironmentalView;
    hourlyForecast: HourlyForecastPoint[];
    trendSeries: AqiTrendPoint[];
  }> {
    const [snapshot, interpretation] = await Promise.all([
      defaultApiClient.getEnvironmentalSnapshot(target),
      defaultApiClient.getAirQualityInterpretation(target),
    ]);
    return adaptEnvironmentalData(snapshot, interpretation);
  },

  async getStationReading(location: string): Promise<AirQualityStationReading> {
    const exact = LOCATION_STATION_MAP[location];
    if (exact) return exact;
    return {
      ...LOCATION_STATION_MAP['Indiranagar, Bengaluru'],
      neighbourhood: location || 'Indiranagar, Bengaluru, IN',
    };
  },

  async getHourlyForecast(): Promise<HourlyForecastPoint[]> {
    return INITIAL_HOURLY_FORECAST;
  },

  async getLast24HoursTrend(location: string): Promise<AqiTrendPoint[]> {
    const station = await this.getStationReading(location);
    return build24HourAqiTrend(station);
  },

  async getDataSources(): Promise<DataSourceStatus[]> {
    return INITIAL_DATA_SOURCES;
  },
};

/**
 * Routine & Daily Recommendations Service
 * Live mode calls POST /api/v1/recommendations with zero silent fallback.
 */
export const routineService = {
  async getLiveRecommendations(
    payload: BackendRecommendationRequest
  ): Promise<LiveRecommendationsView> {
    const response = await defaultApiClient.postRecommendations(payload);
    return adaptRecommendations(response);
  },

  async getPriorities(): Promise<PriorityRecommendation[]> {
    return INITIAL_PRIORITIES;
  },

  async getRoutineComparison(): Promise<{
    original: RoutineSlot[];
    suggested: RoutineSlot[];
  }> {
    return {
      original: ROUTINE_ORIGINAL_SLOTS,
      suggested: ROUTINE_SUGGESTED_SLOTS,
    };
  },

  getRoutineApplied(): boolean {
    return readStorage<boolean>(STORAGE_KEYS.routineApplied, false);
  },

  setRoutineApplied(applied: boolean): void {
    writeStorage(STORAGE_KEYS.routineApplied, applied);
  },

  getCompletedPriorities(): string[] {
    return readStorage<string[]>(STORAGE_KEYS.completedPriorities, []);
  },

  setCompletedPriorities(ids: string[]): void {
    writeStorage(STORAGE_KEYS.completedPriorities, ids);
  },
};

/**
 * Indoor Air Coach Service
 * Ready for FastAPI backend replacement: GET /api/v1/indoor/zones
 */
export const indoorCoachService = {
  getZones(): IndoorZoneTelemetry[] {
    const guestPaired = readStorage<boolean>(STORAGE_KEYS.pairedGuestRoom, false);
    const boosted = readStorage<boolean>(STORAGE_KEYS.purifierBoosted, false);

    return INITIAL_INDOOR_ZONES.map((zone) => {
      if (zone.id === 'living-room' && boosted) {
        return {
          ...zone,
          aqi: 18,
          pm25: 4,
          modeLabel: 'Boost Active',
          filterEfficiency: 99,
        };
      }
      if (zone.id === 'guest-bedroom' && guestPaired) {
        return {
          ...zone,
          aqi: 29,
          pm25: 7,
          humidity: 50,
          tempC: 23.5,
          statusLabel: 'Pure',
          freshnessLabel: 'Estimated · Paired Node',
          classification: 'estimate',
          note: 'Paired room telemetry active',
          isPaired: true,
        };
      }
      return zone;
    });
  },

  pairGuestRoom(): void {
    writeStorage(STORAGE_KEYS.pairedGuestRoom, true);
  },

  getPurifierBoosted(): boolean {
    return readStorage<boolean>(STORAGE_KEYS.purifierBoosted, false);
  },

  setPurifierBoosted(boosted: boolean): void {
    writeStorage(STORAGE_KEYS.purifierBoosted, boosted);
  },

  getIndoorActions(): IndoorPriorityAction[] {
    return readStorage<IndoorPriorityAction[]>(STORAGE_KEYS.indoorActions, INITIAL_INDOOR_ACTIONS);
  },

  saveIndoorActions(actions: IndoorPriorityAction[]): void {
    writeStorage(STORAGE_KEYS.indoorActions, actions);
  },
};

/**
 * Impact Calculations Service
 * Live mode calls /api/v1/impact/{events,receipts,rhythm} with zero silent fallback.
 * Demo mode returns explicit illustrative sample fixtures.
 */
export const impactService = {
  async getLiveReceipts(params: {
    period: BackendReceiptPeriod;
    tz: string;
    householdId?: string | null;
    limit?: number;
    offset?: number;
  }): Promise<LiveImpactReceiptsView> {
    const response = await defaultApiClient.getImpactReceipts({
      period: params.period,
      tz: params.tz,
      household_id: params.householdId ?? undefined,
      limit: params.limit ?? 50,
      offset: params.offset ?? 0,
    });
    return adaptImpactReceiptsResponse(response);
  },

  async getLiveRhythm(params: {
    days?: number;
    tz: string;
    householdId?: string | null;
  }): Promise<LiveImpactRhythmView> {
    const response = await defaultApiClient.getImpactRhythm({
      days: params.days ?? 7,
      tz: params.tz,
      household_id: params.householdId ?? undefined,
    });
    return adaptImpactRhythmResponse(response);
  },

  async createLiveImpactEvent(draft: ImpactEventFormDraft): Promise<LiveImpactReceiptCard> {
    const payload = buildImpactEventCreateRequest(draft);
    const created = await defaultApiClient.createImpactEvent(payload);
    return adaptImpactReceipt(created);
  },

  async deleteLiveImpactEvent(eventId: string): Promise<void> {
    await defaultApiClient.deleteImpactEvent(eventId);
  },

  async getReceipts(): Promise<ImpactReceiptItem[]> {
    return INITIAL_IMPACT_RECEIPTS;
  },

  async getWeeklyRhythm(): Promise<WeeklyRhythmBar[]> {
    return INITIAL_WEEKLY_RHYTHM;
  },
};

/**
 * Neighbourhood Circle Service
 * Ready for FastAPI backend replacement: GET /api/v1/community/circle
 */
export const communityService = {
  getChallenges(): CommunityChallenge[] {
    return readStorage<CommunityChallenge[]>(STORAGE_KEYS.challenges, INITIAL_CHALLENGES);
  },

  saveChallenges(challenges: CommunityChallenge[]): void {
    writeStorage(STORAGE_KEYS.challenges, challenges);
  },

  getActivities(): NeighbourhoodActivity[] {
    return readStorage<NeighbourhoodActivity[]>(
      STORAGE_KEYS.activities,
      INITIAL_NEIGHBOURHOOD_ACTIVITIES
    );
  },

  saveActivities(activities: NeighbourhoodActivity[]): void {
    writeStorage(STORAGE_KEYS.activities, activities);
  },
};

/**
 * Household Profile & Preferences Service
 * Ready for FastAPI backend replacement: GET/PUT /api/v1/household/profile
 */
export const householdService = {
  getProfile(): HouseholdProfile {
    return readStorage<HouseholdProfile>(STORAGE_KEYS.household, INITIAL_HOUSEHOLD_PROFILE);
  },

  saveProfile(profile: HouseholdProfile): void {
    writeStorage(STORAGE_KEYS.household, profile);
  },
};

/**
 * AI Assistant Conversation Service
 * Live mode calls FastAPI POST /api/v1/assistant/ask with zero silent fallback.
 * Contains zero API keys or privileged credentials in frontend code.
 */
export const assistantService = {
  getInitialMessages(mode: DataMode = 'demo'): ChatMessage[] {
    if (mode === 'live') {
      return readStorage<ChatMessage[]>(STORAGE_KEYS.liveChatHistory, []);
    }
    return readStorage<ChatMessage[]>(STORAGE_KEYS.chatHistory, INITIAL_CHAT_HISTORY);
  },

  saveMessages(messages: ChatMessage[], mode: DataMode = 'demo'): void {
    const key = mode === 'live' ? STORAGE_KEYS.liveChatHistory : STORAGE_KEYS.chatHistory;
    writeStorage(key, messages);
  },

  async askAira(
    request: AssistantRequest,
    mode: DataMode = 'demo'
  ): Promise<AssistantResponse> {
    if (mode === 'live') {
      const payload = adaptAskAiraRequest({
        query: request.query,
        location: request.location,
        householdSummary: request.householdSummary,
        householdContext: request.householdContext ?? null,
        history: request.history,
      });
      const response = await defaultApiClient.askAssistant(payload);
      return adaptAskAiraResponse(response);
    }

    // Demo mode simulation
    await new Promise((resolve) => setTimeout(resolve, 650));

    const normalized = request.query.trim().toLowerCase();
    const demoOutdoorAqi = request.outdoorAqi ?? 168;
    const demoIndoorAqi = request.indoorLivingAqi ?? 32;

    if (normalized.includes('error') && normalized.includes('test')) {
      throw new Error('Unable to reach environmental guidance service. Please try again.');
    }

    if (
      normalized.includes('outside') ||
      normalized.includes('park') ||
      normalized.includes('window')
    ) {
      return {
        text: `Right now until 5:45 PM is your clearest window in ${request.location}. Afternoon solar dispersion reduces near-surface particulate build-up compared to the morning peak.`,
        secondaryText:
          'Keep windows closed again after 6:00 PM as evening traffic and cooling air trap emissions closer to street level.',
        sourceAttribution: `Based on ${request.location} sample station (${demoOutdoorAqi} AQI) · Demo Mode`,
        mode: 'demo',
        cards: [
          {
            id: `card-${Date.now()}`,
            eyebrow: 'Outdoor Window',
            badge: 'Optimal Window',
            title: '2:00 PM – 5:45 PM',
            description:
              'Good window for a shaded park walk or cross-ventilation flush before sunset.',
            footerLeft: '14 km/h East Breeze',
            actionLabel: 'Set 5:30 PM Alert',
            completedLabel: 'Alert Set for 5:30 PM',
            iconName: 'wb_sunny',
            tone: 'secondary',
            actionKind: 'park-alert',
          },
        ],
      };
    }

    if (
      normalized.includes('indoor') ||
      normalized.includes('purifier') ||
      normalized.includes('hepa') ||
      normalized.includes('cook')
    ) {
      return {
        text: `Your living room is currently reading ${demoIndoorAqi} AQI (sample telemetry). During cooking or high-heat frying, run your kitchen exhaust fan 5 minutes early and boost the Living Room Purifier to Medium-High for 20–30 minutes.`,
        secondaryText:
          'Avoid dry sweeping or aerosol sprays indoors, and use damp microfiber cloths so settled dust does not resuspend.',
        sourceAttribution: `Based on Indoor Sensor Sample (${demoIndoorAqi} AQI) · Demo Mode`,
        mode: 'demo',
        cards: [
          {
            id: `card-${Date.now()}`,
            eyebrow: 'Indoor Action',
            badge: 'Pre-Cook Prep',
            title: 'Living Room Purifier',
            description:
              'Boost airflow for 30 mins while cooking to capture drifting oil aerosols.',
            footerLeft: 'Est. Energy: 18W',
            actionLabel: 'Boost Purifier',
            completedLabel: 'Purifier Boosted',
            iconName: 'mode_fan',
            tone: 'tertiary',
            actionKind: 'purifier-boost',
          },
        ],
      };
    }

    if (normalized.includes('commute') || normalized.includes('metro') || normalized.includes('route')) {
      return {
        text: 'Taking Namma Metro with a short shaded walk avoids heavy arterial traffic idling and lowers estimated trip emissions compared to a solo car ride.',
        secondaryText:
          'If travelling by car during peak traffic, switch cabin ventilation to Recirculate and depart 20 minutes earlier where possible.',
        sourceAttribution: `Based on ${request.location} corridor estimates · Demo Mode`,
        mode: 'demo',
        cards: [
          {
            id: `card-${Date.now()}`,
            eyebrow: 'Cleaner Commute',
            badge: 'Estimate',
            title: 'Namma Metro Purple Line',
            description:
              'Replaces solo car idling on arterial corridors (~1.2 kg CO₂e avoided per 8 km trip).',
            footerLeft: 'Filtered Cabin Air',
            actionLabel: 'Save Route Tip',
            completedLabel: 'Route Tip Saved',
            iconName: 'directions_subway',
            tone: 'secondary',
            actionKind: 'info',
          },
        ],
      };
    }

    if (
      normalized.includes('family') ||
      normalized.includes('prioritize') ||
      normalized.includes('kabir') ||
      normalized.includes('soccer')
    ) {
      return {
        text: `For ${request.householdSummary}: 1) Shift outdoor play or errands to the 2:00 PM – 5:45 PM dispersion window. 2) Seal balcony doors by 6:00 PM and keep bedroom purifiers on Quiet Night mode. 3) Use damp mopping instead of dry sweeping.`,
        secondaryText:
          'Individual habits protect your indoor breathing zone, though they do not directly alter outdoor neighbourhood AQI.',
        sourceAttribution: `Based on Sample Household Profile & Telemetry · Demo Mode`,
        mode: 'demo',
      };
    }

    return {
      text: `I checked your Living Room baseline (${demoIndoorAqi} AQI sample) alongside ${request.location} sample outdoor readings (${demoOutdoorAqi} AQI). Your indoor air is well buffered right now—keep windows closed during morning and evening peaks, and use the 2:00 PM – 5:00 PM window for fresh cross-ventilation.`,
      sourceAttribution: `Based on ${request.location} Sample Station · Demo Mode`,
      mode: 'demo',
    };
  },
};
