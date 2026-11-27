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
  AirQualityStationReading,
  AqiTrendPoint,
  AssistantRequest,
  AssistantResponse,
  ChatMessage,
  CommunityChallenge,
  DataSourceStatus,
  HouseholdProfile,
  HourlyForecastPoint,
  ImpactReceiptItem,
  IndoorPriorityAction,
  IndoorZoneTelemetry,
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
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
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
 * Ready for FastAPI backend replacement: GET /api/v1/air-quality?location=...
 */
export const airQualityService = {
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
 * Ready for FastAPI backend replacement: GET /api/v1/routines/today
 */
export const routineService = {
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
 * Ready for FastAPI backend replacement: GET /api/v1/impact/receipts
 */
export const impactService = {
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
 * Clean abstraction ready to call FastAPI backend (/api/v1/assistant/ask -> Gemini).
 * Contains zero API keys or privileged credentials in frontend code.
 */
export const assistantService = {
  getInitialMessages(): ChatMessage[] {
    return readStorage<ChatMessage[]>(STORAGE_KEYS.chatHistory, INITIAL_CHAT_HISTORY);
  },

  saveMessages(messages: ChatMessage[]): void {
    writeStorage(STORAGE_KEYS.chatHistory, messages);
  },

  async askAira(request: AssistantRequest): Promise<AssistantResponse> {
    // Simulate realistic network latency for loading state fidelity
    await new Promise((resolve) => setTimeout(resolve, 650));

    const normalized = request.query.trim().toLowerCase();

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
        sourceAttribution: `Based on ${request.location} sample station (${request.outdoorAqi} AQI) · Updated just now`,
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
        text: `Your living room is currently reading ${request.indoorLivingAqi} AQI. During cooking or high-heat frying, run your kitchen exhaust fan 5 minutes early and boost the Living Room Purifier to Medium-High for 20–30 minutes.`,
        secondaryText:
          'Avoid dry sweeping or aerosol sprays indoors, and use damp microfiber cloths so settled dust does not resuspend.',
        sourceAttribution: `Based on Indoor Sensor Sample (${request.indoorLivingAqi} AQI) · Updated just now`,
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
        sourceAttribution: `Based on ${request.location} corridor estimates · Updated just now`,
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
        sourceAttribution: `Based on Household Profile & Sample Telemetry · Updated just now`,
      };
    }

    return {
      text: `I checked your Living Room baseline (${request.indoorLivingAqi} AQI) alongside ${request.location} sample outdoor readings (${request.outdoorAqi} AQI). Your indoor air is well buffered right now—keep windows closed during morning and evening peaks, and use the 2:00 PM – 5:00 PM window for fresh cross-ventilation.`,
      sourceAttribution: `Based on ${request.location} Sample Station · Updated just now`,
    };
  },
};
