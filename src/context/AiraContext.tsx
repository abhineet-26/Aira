import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_HOURLY_FORECAST,
  INITIAL_HOUSEHOLD_PROFILE,
  LOCATION_STATION_MAP,
  build24HourAqiTrend,
} from '../data/mockData';
import {
  adaptHouseholdFromBackend,
  adaptIndoorObservationsToZones,
  buildHouseholdContextInput,
  buildHouseholdCreateRequest,
  buildHouseholdPatchRequest,
  createEmptyLiveHouseholdDraft,
  ImpactEventFormDraft,
  LiveRecommendationsView,
} from '../services/adapters';
import { useAuth } from './AuthContext';
import {
  AiraApiError,
  clearUserScopedBrowserCaches,
  defaultApiClient,
  isProductionDemoDisabled,
  persistDataMode,
  readStoredHouseholdId,
  resolveInitialDataMode,
  writeStoredHouseholdId,
} from '../services/apiClient';
import {
  airQualityService,
  communityService,
  householdService,
  impactService,
  indoorCoachService,
  routineService,
} from '../services/airaService';
import type {
  AirQualityStationReading,
  AppRoute,
  AqiTrendPoint,
  CommunityChallenge,
  DataMode,
  HouseholdProfile,
  HourlyForecastPoint,
  IndoorPriorityAction,
  IndoorZoneTelemetry,
  LiveEnvironmentalView,
  LiveImpactReceiptsView,
  LiveImpactRhythmView,
  NeighbourhoodActivity,
} from '../types/aira';
import type {
  BackendHouseholdContextInput,
  BackendHouseholdMemberCreateRequest,
  BackendHouseholdProfileResponse,
  BackendIndoorObservationCreateRequest,
  BackendReceiptPeriod,
} from '../types/backend';

export type AsyncLoadStatus = 'idle' | 'loading' | 'ready' | 'error';
export type HouseholdSyncStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'local_draft'
  | 'disabled_in_production'
  | 'error';

export interface LiveErrorInfo {
  message: string;
  code?: string;
  status?: number;
}

interface UpdateHouseholdOptions {
  syncToBackend?: boolean;
  createIfMissing?: boolean;
}

interface AiraContextValue {
  activeRoute: AppRoute;
  navigate: (route: AppRoute) => void;
  pendingPrompt: string | null;
  askAiraWithPrompt: (prompt: string) => void;
  clearPendingPrompt: () => void;

  dataMode: DataMode;
  setDataMode: (mode: DataMode) => void;
  apiBaseUrl: string;

  envStatus: AsyncLoadStatus;
  envError: LiveErrorInfo | null;
  liveEnv: LiveEnvironmentalView | null;
  refreshLiveEnvironmental: (locationOverride?: string) => Promise<void>;

  recStatus: AsyncLoadStatus;
  recError: string | null;
  liveRecommendations: LiveRecommendationsView | null;
  refreshRecommendations: () => Promise<void>;

  impactStatus: AsyncLoadStatus;
  impactError: LiveErrorInfo | null;
  impactDisabledInProduction: boolean;
  impactPeriod: BackendReceiptPeriod;
  setImpactPeriod: (period: BackendReceiptPeriod) => void;
  liveImpactReceipts: LiveImpactReceiptsView | null;
  liveImpactRhythm: LiveImpactRhythmView | null;
  refreshImpact: (periodOverride?: BackendReceiptPeriod) => Promise<void>;
  logConfirmedImpactEvent: (draft: ImpactEventFormDraft) => Promise<boolean>;
  deleteImpactEvent: (eventId: string) => Promise<boolean>;

  household: HouseholdProfile;
  backendHousehold: BackendHouseholdProfileResponse | null;
  householdSyncStatus: HouseholdSyncStatus;
  householdSyncError: string | null;
  householdContextInput: BackendHouseholdContextInput;
  updateHousehold: (
    updater: (prev: HouseholdProfile) => HouseholdProfile,
    options?: UpdateHouseholdOptions
  ) => void;
  saveHouseholdToBackend: (overrideProfile?: HouseholdProfile) => Promise<boolean>;
  refreshHousehold: () => Promise<void>;
  addHouseholdMember: (payload: BackendHouseholdMemberCreateRequest) => Promise<boolean>;
  removeHouseholdMember: (memberId: string) => Promise<boolean>;
  addIndoorObservation: (payload: BackendIndoorObservationCreateRequest) => Promise<boolean>;
  removeIndoorObservation: (observationId: string) => Promise<boolean>;

  station: AirQualityStationReading;
  hourlyForecast: HourlyForecastPoint[];
  aqiTrend24h: AqiTrendPoint[];
  purifierBoosted: boolean;
  togglePurifierBoost: () => void;
  routineApplied: boolean;
  toggleRoutineApplied: () => void;
  completedPriorityIds: string[];
  togglePriorityAction: (id: string, doneMessage: string) => void;
  indoorZones: IndoorZoneTelemetry[];
  pairGuestRoomNode: () => void;
  indoorActions: IndoorPriorityAction[];
  toggleIndoorActionDone: (id: string) => void;
  snoozeIndoorAction: (id: string) => void;
  challenges: CommunityChallenge[];
  toggleChallengeJoin: (id: string) => void;
  activities: NeighbourhoodActivity[];
  toggleActivityPledge: (id: string) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  dismissToast: () => void;
}

const AiraContext = createContext<AiraContextValue | null>(null);

export const AiraProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user: authUser, authStatus } = useAuth();
  const authUserId = authUser?.id ?? null;

  const [activeRoute, setActiveRoute] = useState<AppRoute>('today');
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [dataMode, setDataModeState] = useState<DataMode>(() => resolveInitialDataMode());

  // Demo household state (explicitly separated from live backend household state)
  const [demoHousehold, setDemoHousehold] = useState<HouseholdProfile>(() =>
    householdService.getProfile()
  );

  // Live household state
  const [liveHousehold, setLiveHousehold] = useState<HouseholdProfile>(() =>
    createEmptyLiveHouseholdDraft()
  );
  const [backendHousehold, setBackendHousehold] = useState<BackendHouseholdProfileResponse | null>(
    null
  );
  const [householdSyncStatus, setHouseholdSyncStatus] = useState<HouseholdSyncStatus>('idle');
  const [householdSyncError, setHouseholdSyncError] = useState<string | null>(null);

  // Demo environmental state
  const [demoStation, setDemoStation] = useState<AirQualityStationReading>(
    LOCATION_STATION_MAP[INITIAL_HOUSEHOLD_PROFILE.location]
  );
  const [demoHourlyForecast, setDemoHourlyForecast] = useState<HourlyForecastPoint[]>(
    INITIAL_HOURLY_FORECAST
  );
  const [demoTrend24h, setDemoTrend24h] = useState<AqiTrendPoint[]>(() =>
    build24HourAqiTrend(LOCATION_STATION_MAP[INITIAL_HOUSEHOLD_PROFILE.location])
  );

  // Live environmental state
  const [envStatus, setEnvStatus] = useState<AsyncLoadStatus>('idle');
  const [envError, setEnvError] = useState<LiveErrorInfo | null>(null);
  const [liveEnv, setLiveEnv] = useState<LiveEnvironmentalView | null>(null);
  const [liveHourlyForecast, setLiveHourlyForecast] = useState<HourlyForecastPoint[]>([]);
  const [liveTrend24h, setLiveTrend24h] = useState<AqiTrendPoint[]>([]);

  // Live recommendations state
  const [recStatus, setRecStatus] = useState<AsyncLoadStatus>('idle');
  const [recError, setRecError] = useState<string | null>(null);
  const [liveRecommendations, setLiveRecommendations] =
    useState<LiveRecommendationsView | null>(null);

  // Live Phase 7 Impact Receipts & Rhythm state
  const [impactStatus, setImpactStatus] = useState<AsyncLoadStatus>('idle');
  const [impactError, setImpactError] = useState<LiveErrorInfo | null>(null);
  const [impactDisabledInProduction, setImpactDisabledInProduction] = useState<boolean>(false);
  const [impactPeriod, setImpactPeriod] = useState<BackendReceiptPeriod>('week');
  const [liveImpactReceipts, setLiveImpactReceipts] = useState<LiveImpactReceiptsView | null>(null);
  const [liveImpactRhythm, setLiveImpactRhythm] = useState<LiveImpactRhythmView | null>(null);

  // Local UI interactive states (used in demo mode + local action completion checkboxes)
  const [purifierBoosted, setPurifierBoosted] = useState<boolean>(() =>
    indoorCoachService.getPurifierBoosted()
  );
  const [routineApplied, setRoutineApplied] = useState<boolean>(() =>
    routineService.getRoutineApplied()
  );
  const [completedPriorityIds, setCompletedPriorityIds] = useState<string[]>(() =>
    routineService.getCompletedPriorities()
  );
  const [demoIndoorZones, setDemoIndoorZones] = useState<IndoorZoneTelemetry[]>(() =>
    indoorCoachService.getZones()
  );
  const [indoorActions, setIndoorActions] = useState<IndoorPriorityAction[]>(() =>
    indoorCoachService.getIndoorActions()
  );
  const [challenges, setChallenges] = useState<CommunityChallenge[]>(() =>
    communityService.getChallenges()
  );
  const [activities, setActivities] = useState<NeighbourhoodActivity[]>(() =>
    communityService.getActivities()
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const backendHouseholdRef = useRef<BackendHouseholdProfileResponse | null>(null);
  backendHouseholdRef.current = backendHousehold;
  const liveHouseholdRef = useRef<HouseholdProfile>(liveHousehold);
  liveHouseholdRef.current = liveHousehold;
  const dataModeRef = useRef<DataMode>(dataMode);
  dataModeRef.current = dataMode;
  const authUserIdRef = useRef<string | null>(authUserId);
  const prevAuthUserIdRef = useRef<string | null>(authUserId);
  const authStatusRef = useRef(authStatus);
  authUserIdRef.current = authUserId;
  authStatusRef.current = authStatus;

  // Monotonic request sequence counters prevent out-of-order async responses from overwriting newer state.
  const householdReqSeqRef = useRef<number>(0);
  const envReqSeqRef = useRef<number>(0);
  const recReqSeqRef = useRef<number>(0);
  const impactReqSeqRef = useRef<number>(0);

  // Immediately clear user-scoped state & invalidate in-flight requests whenever authenticated account changes.
  useEffect(() => {
    if (prevAuthUserIdRef.current === authUserId) {
      return;
    }
    prevAuthUserIdRef.current = authUserId;
    householdReqSeqRef.current += 1;
    envReqSeqRef.current += 1;
    recReqSeqRef.current += 1;
    impactReqSeqRef.current += 1;
    clearUserScopedBrowserCaches();
    setBackendHousehold(null);
    setLiveHousehold(createEmptyLiveHouseholdDraft());
    setHouseholdSyncStatus('idle');
    setHouseholdSyncError(null);
    setLiveImpactReceipts(null);
    setLiveImpactRhythm(null);
    setImpactError(null);
    setImpactStatus('idle');
    setImpactDisabledInProduction(false);
    setLiveRecommendations(null);
    setRecStatus('idle');
  }, [authUserId]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => {
      setToastMessage(null);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const setDataMode = useCallback(
    (nextMode: DataMode) => {
      if (nextMode === 'demo' && isProductionDemoDisabled()) {
        showToast('Demo mode is disabled in production builds.');
        return;
      }
      // Invalidate any in-flight live requests when switching mode.
      householdReqSeqRef.current += 1;
      envReqSeqRef.current += 1;
      recReqSeqRef.current += 1;
      impactReqSeqRef.current += 1;
      persistDataMode(nextMode);
      setDataModeState(nextMode);
      showToast(
        nextMode === 'live'
          ? 'Switched to Live Backend API mode'
          : 'Switched to Sample / Demo mode'
      );
    },
    [showToast]
  );

  const household = dataMode === 'live' ? liveHousehold : demoHousehold;

  const householdContextInput = useMemo(
    () =>
      buildHouseholdContextInput(
        backendHousehold,
        liveHousehold,
        backendHousehold?.indoor_observations ?? liveHousehold.indoorObservations ?? []
      ),
    [backendHousehold, liveHousehold]
  );

  // Load demo environmental feeds when in demo mode
  useEffect(() => {
    if (dataMode !== 'demo') return;
    let active = true;
    airQualityService.getStationReading(demoHousehold.location).then((reading) => {
      if (active) setDemoStation(reading);
    });
    airQualityService.getHourlyForecast().then((forecast) => {
      if (active) setDemoHourlyForecast(forecast);
    });
    airQualityService.getLast24HoursTrend(demoHousehold.location).then((trend) => {
      if (active) setDemoTrend24h(trend);
    });
    return () => {
      active = false;
    };
  }, [dataMode, demoHousehold.location]);

  // Hydrate persisted backend household profile in live mode when authenticated
  const refreshHousehold = useCallback(async () => {
    if (dataMode !== 'live') return;
    if (authStatus !== 'authenticated' || !authUserId) {
      setBackendHousehold(null);
      setHouseholdSyncStatus(authStatus === 'unavailable' ? 'disabled_in_production' : 'idle');
      setHouseholdSyncError(null);
      return;
    }
    const reqId = ++householdReqSeqRef.current;
    const expectedUserId = authUserId;
    const isStale = () =>
      reqId !== householdReqSeqRef.current ||
      dataModeRef.current !== 'live' ||
      authUserIdRef.current !== expectedUserId;

    setHouseholdSyncStatus('loading');
    setHouseholdSyncError(null);

    const storedId = readStoredHouseholdId();
    try {
      let profile: BackendHouseholdProfileResponse | null = null;
      if (storedId) {
        try {
          profile = await defaultApiClient.getHouseholdProfile(storedId);
        } catch (err) {
          if (isStale()) return;
          if (err instanceof AiraApiError && err.isHouseholdDisabledInProduction) {
            setBackendHousehold(null);
            setHouseholdSyncStatus('disabled_in_production');
            setHouseholdSyncError(err.message);
            return;
          }
          if (err instanceof AiraApiError && (err.isNotFound || err.isUnauthorized)) {
            // Stored profile was deleted or belongs to a different account — clear stale ID
            writeStoredHouseholdId(null);
          } else {
            throw err;
          }
        }
      }

      if (isStale()) return;
      if (!profile) {
        const list = await defaultApiClient.listHouseholdProfiles(10, 0);
        if (isStale()) return;
        if (list.length > 0) {
          profile = list[0];
        }
      }

      if (isStale()) return;
      if (profile) {
        writeStoredHouseholdId(profile.id);
        setBackendHousehold(profile);
        setLiveHousehold(adaptHouseholdFromBackend(profile));
        setHouseholdSyncStatus('ready');
      } else {
        setBackendHousehold(null);
        setHouseholdSyncStatus('local_draft');
      }
    } catch (err) {
      if (isStale()) return;
      if (err instanceof AiraApiError && err.isHouseholdDisabledInProduction) {
        setBackendHousehold(null);
        setHouseholdSyncStatus('disabled_in_production');
        setHouseholdSyncError(err.message);
      } else {
        setHouseholdSyncStatus('error');
        setHouseholdSyncError(
          err instanceof Error
            ? err.message
            : 'Unable to load household profile from backend.'
        );
      }
    }
  }, [dataMode, authStatus, authUserId]);

  useEffect(() => {
    if (dataMode === 'live') {
      void refreshHousehold();
    }
  }, [dataMode, authStatus, authUserId, refreshHousehold]);

  // Fetch live environmental snapshot + interpretation whenever location changes in live mode
  const refreshLiveEnvironmental = useCallback(
    async (locationOverride?: string) => {
      if (dataMode !== 'live') return;
      const targetLoc = (locationOverride ?? liveHouseholdRef.current.location).trim();
      if (!targetLoc) return;

      const reqId = ++envReqSeqRef.current;
      const expectedUserId = authUserIdRef.current;
      const isStale = () =>
        reqId !== envReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      setEnvStatus('loading');
      setEnvError(null);
      try {
        const mapped = await airQualityService.getLiveEnvironmental({ location: targetLoc });
        if (isStale()) return;
        setLiveEnv(mapped.view);
        setLiveHourlyForecast(mapped.hourlyForecast);
        setLiveTrend24h(mapped.trendSeries);
        setEnvStatus('ready');
      } catch (err) {
        if (isStale()) return;
        setLiveEnv(null);
        setLiveHourlyForecast([]);
        setLiveTrend24h([]);
        setEnvStatus('error');
        if (err instanceof AiraApiError) {
          setEnvError({ message: err.message, code: err.code, status: err.status });
        } else {
          setEnvError({
            message:
              err instanceof Error
                ? err.message
                : 'Unable to reach environmental service.',
          });
        }
      }
    },
    [dataMode]
  );

  // Fetch live Phase 4 recommendations whenever location or household context changes in live mode
  const refreshRecommendations = useCallback(async () => {
    if (dataMode !== 'live') return;
    const targetLoc = liveHouseholdRef.current.location.trim();
    if (!targetLoc) return;

    const reqId = ++recReqSeqRef.current;
    const expectedUserId = authUserIdRef.current;
    const isStale = () =>
      reqId !== recReqSeqRef.current ||
      dataModeRef.current !== 'live' ||
      authUserIdRef.current !== expectedUserId;

    setRecStatus('loading');
    setRecError(null);
    try {
      const result = await routineService.getLiveRecommendations({
        location: targetLoc,
        household: buildHouseholdContextInput(
          backendHouseholdRef.current,
          liveHouseholdRef.current,
          backendHouseholdRef.current?.indoor_observations ??
            liveHouseholdRef.current.indoorObservations ??
            []
        ),
        max_recommendations: 10,
        include_general_precaution_when_unavailable: true,
      });
      if (isStale()) return;
      setLiveRecommendations(result);
      setRecStatus('ready');
    } catch (err) {
      if (isStale()) return;
      setLiveRecommendations(null);
      setRecStatus('error');
      setRecError(
        err instanceof Error
          ? err.message
          : 'Unable to compute recommendations from backend.'
      );
    }
  }, [dataMode]);

  useEffect(() => {
    if (dataMode !== 'live') return;
    void refreshLiveEnvironmental(liveHousehold.location);
  }, [dataMode, liveHousehold.location, refreshLiveEnvironmental]);

  useEffect(() => {
    if (dataMode !== 'live') return;
    void refreshRecommendations();
  }, [dataMode, liveHousehold.location, householdContextInput, refreshRecommendations]);

  const navigate = useCallback((route: AppRoute) => {
    setActiveRoute(route);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const askAiraWithPrompt = useCallback((prompt: string) => {
    setPendingPrompt(prompt);
    setActiveRoute('ask-aira');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const clearPendingPrompt = useCallback(() => {
    setPendingPrompt(null);
  }, []);

  const persistProfileToServer = useCallback(
    async (
      candidate: HouseholdProfile,
      { createIfMissing }: { createIfMissing: boolean }
    ): Promise<boolean> => {
      const expectedUserId = authUserIdRef.current;
      if (authStatusRef.current !== 'authenticated' || !expectedUserId) {
        setHouseholdSyncError('Sign in to persist your household profile.');
        return false;
      }
      const reqId = ++householdReqSeqRef.current;
      const isStale = () =>
        reqId !== householdReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      const currentServer = backendHouseholdRef.current;

      if (currentServer) {
        const patch = buildHouseholdPatchRequest(currentServer, candidate);
        if (Object.keys(patch).length === 0) {
          return true;
        }
        try {
          setHouseholdSyncError(null);
          const updated = await defaultApiClient.patchHouseholdProfile(currentServer.id, patch);
          if (isStale()) return false;
          setBackendHousehold(updated);
          setLiveHousehold(adaptHouseholdFromBackend(updated));
          setHouseholdSyncStatus('ready');
          return true;
        } catch (err) {
          if (isStale()) return false;
          if (err instanceof AiraApiError && err.isHouseholdDisabledInProduction) {
            setHouseholdSyncStatus('disabled_in_production');
            setHouseholdSyncError(err.message);
          } else if (err instanceof AiraApiError && err.isNotFound) {
            writeStoredHouseholdId(null);
            setBackendHousehold(null);
            setHouseholdSyncStatus('local_draft');
            setHouseholdSyncError(
              'Saved household profile was not found on the server. Save again to recreate it.'
            );
          } else {
            setHouseholdSyncStatus('error');
            setHouseholdSyncError(
              err instanceof Error ? err.message : 'Failed to update household profile.'
            );
          }
          return false;
        }
      }

      if (!createIfMissing) {
        return true;
      }

      try {
        setHouseholdSyncError(null);
        const created = await defaultApiClient.createHouseholdProfile(
          buildHouseholdCreateRequest(candidate)
        );
        if (isStale()) return false;
        writeStoredHouseholdId(created.id);
        setBackendHousehold(created);
        setLiveHousehold(adaptHouseholdFromBackend(created));
        setHouseholdSyncStatus('ready');
        return true;
      } catch (err) {
        if (isStale()) return false;
        if (err instanceof AiraApiError && err.isHouseholdDisabledInProduction) {
          setHouseholdSyncStatus('disabled_in_production');
          setHouseholdSyncError(err.message);
        } else {
          setHouseholdSyncStatus('error');
          setHouseholdSyncError(
            err instanceof Error ? err.message : 'Failed to create household profile.'
          );
        }
        return false;
      }
    },
    []
  );

  const updateHousehold = useCallback(
    (
      updater: (prev: HouseholdProfile) => HouseholdProfile,
      options: UpdateHouseholdOptions = {}
    ) => {
      if (dataMode === 'demo') {
        setDemoHousehold((prev) => {
          const next = updater(prev);
          householdService.saveProfile(next);
          return next;
        });
        return;
      }

      const next = updater(liveHouseholdRef.current);
      setLiveHousehold(next);
      if (options.syncToBackend !== false) {
        void persistProfileToServer(next, {
          createIfMissing: options.createIfMissing ?? false,
        });
      }
    },
    [dataMode, persistProfileToServer]
  );

  const saveHouseholdToBackend = useCallback(
    async (overrideProfile?: HouseholdProfile): Promise<boolean> => {
      if (dataMode !== 'live') {
        if (overrideProfile) {
          setDemoHousehold(overrideProfile);
          householdService.saveProfile(overrideProfile);
        }
        return true;
      }
      const target = overrideProfile ?? liveHouseholdRef.current;
      if (overrideProfile) {
        setLiveHousehold(overrideProfile);
      }
      return persistProfileToServer(target, { createIfMissing: true });
    },
    [dataMode, persistProfileToServer]
  );

  const addHouseholdMember = useCallback(
    async (payload: BackendHouseholdMemberCreateRequest): Promise<boolean> => {
      if (dataMode !== 'live') {
        const displayName = payload.display_name.trim();
        const roleLabel =
          payload.role_group === 'child'
            ? 'Child'
            : payload.role_group === 'older_adult'
            ? 'Senior'
            : 'Adult';
        const sensLevel =
          payload.sensitivity_level === 'high'
            ? 'High Sensitivity'
            : payload.sensitivity_level === 'moderate'
            ? 'Moderate Sensitivity'
            : 'Standard';
        setDemoHousehold((prev) => {
          const next: HouseholdProfile = {
            ...prev,
            members: [
              ...prev.members,
              {
                id: `member-${Date.now()}`,
                name: displayName,
                initial: displayName.charAt(0).toUpperCase() || 'M',
                roleLabel,
                roleGroup: payload.role_group,
                conditionLabel: payload.sensitivity_tags?.[0] || sensLevel,
                sensitivityLevel: sensLevel,
                tags: payload.sensitivity_tags ?? [],
                dailyGuidance: 'Personalized ventilation and routine buffers enabled.',
                mobileGuidance: 'Routine buffers active based on local sample feed.',
                roomMetricLabel: 'Bedroom AQI: 24',
                iconName: payload.role_group === 'child' ? 'child_care' : 'person',
                accentTone: 'secondary',
              },
            ],
          };
          householdService.saveProfile(next);
          return next;
        });
        return true;
      }

      const expectedUserId = authUserIdRef.current;
      if (authStatusRef.current !== 'authenticated' || !expectedUserId) {
        setHouseholdSyncError('Sign in to persist your household profile.');
        return false;
      }

      let server = backendHouseholdRef.current;
      if (!server) {
        const createdOk = await persistProfileToServer(liveHouseholdRef.current, {
          createIfMissing: true,
        });
        if (!createdOk || dataModeRef.current !== 'live' || authUserIdRef.current !== expectedUserId) {
          return false;
        }
        server = backendHouseholdRef.current;
      }
      if (!server) return false;

      const reqId = ++householdReqSeqRef.current;
      const isStale = () =>
        reqId !== householdReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      try {
        await defaultApiClient.addHouseholdMember(server.id, payload);
        if (isStale()) return false;
        const refreshed = await defaultApiClient.getHouseholdProfile(server.id);
        if (isStale()) return false;
        setBackendHousehold(refreshed);
        setLiveHousehold(adaptHouseholdFromBackend(refreshed));
        setHouseholdSyncStatus('ready');
        return true;
      } catch (err) {
        if (isStale()) return false;
        setHouseholdSyncError(
          err instanceof Error ? err.message : 'Failed to add household member.'
        );
        return false;
      }
    },
    [dataMode, persistProfileToServer]
  );

  const removeHouseholdMember = useCallback(
    async (memberId: string): Promise<boolean> => {
      if (dataMode !== 'live') {
        setDemoHousehold((prev) => {
          const next = {
            ...prev,
            members: prev.members.filter((m) => m.id !== memberId),
          };
          householdService.saveProfile(next);
          return next;
        });
        return true;
      }
      const expectedUserId = authUserIdRef.current;
      const server = backendHouseholdRef.current;
      if (!server || authStatusRef.current !== 'authenticated' || !expectedUserId) return false;

      const reqId = ++householdReqSeqRef.current;
      const isStale = () =>
        reqId !== householdReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      try {
        await defaultApiClient.deleteHouseholdMember(server.id, memberId);
        if (isStale()) return false;
        const refreshed = await defaultApiClient.getHouseholdProfile(server.id);
        if (isStale()) return false;
        setBackendHousehold(refreshed);
        setLiveHousehold(adaptHouseholdFromBackend(refreshed));
        return true;
      } catch (err) {
        if (isStale()) return false;
        setHouseholdSyncError(
          err instanceof Error ? err.message : 'Failed to delete household member.'
        );
        return false;
      }
    },
    [dataMode]
  );

  const addIndoorObservation = useCallback(
    async (payload: BackendIndoorObservationCreateRequest): Promise<boolean> => {
      if (dataMode !== 'live') {
        showToast('Switch to Live mode to persist indoor observations to backend.');
        return false;
      }
      const expectedUserId = authUserIdRef.current;
      if (authStatusRef.current !== 'authenticated' || !expectedUserId) {
        const msg = 'Sign in to log indoor room observations.';
        setHouseholdSyncError(msg);
        showToast(msg);
        return false;
      }

      let server = backendHouseholdRef.current;
      if (!server) {
        const createdOk = await persistProfileToServer(liveHouseholdRef.current, {
          createIfMissing: true,
        });
        if (!createdOk || dataModeRef.current !== 'live' || authUserIdRef.current !== expectedUserId) {
          return false;
        }
        server = backendHouseholdRef.current;
      }
      if (!server) return false;

      const reqId = ++householdReqSeqRef.current;
      const isStale = () =>
        reqId !== householdReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      try {
        await defaultApiClient.addIndoorObservation(server.id, payload);
        if (isStale()) return false;
        const refreshed = await defaultApiClient.getHouseholdProfile(server.id);
        if (isStale()) return false;
        setBackendHousehold(refreshed);
        setLiveHousehold(adaptHouseholdFromBackend(refreshed));
        setHouseholdSyncStatus('ready');
        showToast(`Logged room reading for ${payload.zone_name}`);
        return true;
      } catch (err) {
        if (isStale()) return false;
        const msg =
          err instanceof Error ? err.message : 'Failed to save indoor room observation.';
        setHouseholdSyncError(msg);
        showToast(msg);
        return false;
      }
    },
    [dataMode, persistProfileToServer, showToast]
  );

  const removeIndoorObservation = useCallback(
    async (observationId: string): Promise<boolean> => {
      if (dataMode !== 'live') return false;
      const expectedUserId = authUserIdRef.current;
      const server = backendHouseholdRef.current;
      if (!server || authStatusRef.current !== 'authenticated' || !expectedUserId) return false;

      const reqId = ++householdReqSeqRef.current;
      const isStale = () =>
        reqId !== householdReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      try {
        await defaultApiClient.deleteIndoorObservation(server.id, observationId);
        if (isStale()) return false;
        const refreshed = await defaultApiClient.getHouseholdProfile(server.id);
        if (isStale()) return false;
        setBackendHousehold(refreshed);
        setLiveHousehold(adaptHouseholdFromBackend(refreshed));
        showToast('Removed indoor observation');
        return true;
      } catch (err) {
        if (isStale()) return false;
        const msg =
          err instanceof Error ? err.message : 'Failed to remove indoor observation.';
        setHouseholdSyncError(msg);
        showToast(msg);
        return false;
      }
    },
    [dataMode, showToast]
  );

  const refreshImpact = useCallback(
    async (periodOverride?: BackendReceiptPeriod) => {
      if (dataMode !== 'live') return;
      if (authStatus !== 'authenticated' || !authUserId) {
        setLiveImpactReceipts(null);
        setLiveImpactRhythm(null);
        setImpactStatus('idle');
        setImpactError(null);
        return;
      }
      const reqId = ++impactReqSeqRef.current;
      const expectedUserId = authUserId;
      const isStale = () =>
        reqId !== impactReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      const targetPeriod = periodOverride ?? impactPeriod;
      const tz =
        liveEnv?.resolvedLocation?.timezone ||
        (typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : undefined) ||
        'Asia/Kolkata';
      const householdId = backendHouseholdRef.current?.id ?? null;

      setImpactStatus('loading');
      setImpactError(null);
      setImpactDisabledInProduction(false);
      try {
        const [receiptsView, rhythmView] = await Promise.all([
          impactService.getLiveReceipts({
            period: targetPeriod,
            tz,
            householdId,
          }),
          impactService.getLiveRhythm({
            days: 7,
            tz,
            householdId,
          }),
        ]);
        if (isStale()) return;
        setLiveImpactReceipts(receiptsView);
        setLiveImpactRhythm(rhythmView);
        setImpactStatus('ready');
      } catch (err) {
        if (isStale()) return;
        setLiveImpactReceipts(null);
        setLiveImpactRhythm(null);
        setImpactStatus('error');
        if (err instanceof AiraApiError) {
          setImpactDisabledInProduction(err.isImpactDisabledInProduction);
          setImpactError({ message: err.message, code: err.code, status: err.status });
        } else {
          setImpactError({
            message:
              err instanceof Error
                ? err.message
                : 'Unable to load impact receipts from backend.',
          });
        }
      }
    },
    [dataMode, authStatus, authUserId, impactPeriod, liveEnv?.resolvedLocation?.timezone]
  );

  useEffect(() => {
    if (dataMode === 'live') {
      void refreshImpact();
    }
  }, [dataMode, authStatus, authUserId, impactPeriod, backendHousehold?.id, refreshImpact]);

  const logConfirmedImpactEvent = useCallback(
    async (draft: ImpactEventFormDraft): Promise<boolean> => {
      if (dataMode !== 'live') {
        showToast('Switch to Live API mode to record confirmed impact events.');
        return false;
      }
      const expectedUserId = authUserIdRef.current;
      if (authStatusRef.current !== 'authenticated' || !expectedUserId) {
        showToast('Sign in under Profile & Settings to record confirmed impact events.');
        return false;
      }
      const reqId = ++impactReqSeqRef.current;
      const isStale = () =>
        reqId !== impactReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      try {
        await impactService.createLiveImpactEvent({
          ...draft,
          householdId: draft.householdId ?? backendHouseholdRef.current?.id ?? null,
        });
        if (isStale()) return false;
        await refreshImpact();
        if (dataModeRef.current !== 'live' || authUserIdRef.current !== expectedUserId) {
          return false;
        }
        showToast('Confirmed action recorded to Impact Ledger');
        return true;
      } catch (err) {
        if (isStale()) return false;
        const msg =
          err instanceof Error ? err.message : 'Unable to record confirmed action.';
        if (err instanceof AiraApiError) {
          if (err.isImpactDisabledInProduction) {
            setImpactDisabledInProduction(true);
          }
          setImpactError({ message: msg, code: err.code, status: err.status });
        }
        showToast(msg);
        return false;
      }
    },
    [dataMode, refreshImpact, showToast]
  );

  const deleteImpactEvent = useCallback(
    async (eventId: string): Promise<boolean> => {
      if (dataMode !== 'live') return false;
      const expectedUserId = authUserIdRef.current;
      if (authStatusRef.current !== 'authenticated' || !expectedUserId) return false;
      const reqId = ++impactReqSeqRef.current;
      const isStale = () =>
        reqId !== impactReqSeqRef.current ||
        dataModeRef.current !== 'live' ||
        authUserIdRef.current !== expectedUserId;

      try {
        await impactService.deleteLiveImpactEvent(eventId);
        if (isStale()) return false;
        await refreshImpact();
        if (dataModeRef.current !== 'live' || authUserIdRef.current !== expectedUserId) {
          return false;
        }
        showToast('Impact receipt deleted');
        return true;
      } catch (err) {
        if (isStale()) return false;
        const msg = err instanceof Error ? err.message : 'Unable to delete impact receipt.';
        showToast(msg);
        return false;
      }
    },
    [dataMode, refreshImpact, showToast]
  );

  const togglePurifierBoost = useCallback(() => {
    setPurifierBoosted((prev) => {
      const next = !prev;
      indoorCoachService.setPurifierBoosted(next);
      setDemoIndoorZones(indoorCoachService.getZones());
      showToast(
        next
          ? 'Living Room Purifier boosted to Medium-High (Simulation)'
          : 'Living Room Purifier returned to Eco Active (Simulation)'
      );
      return next;
    });
  }, [showToast]);

  const toggleRoutineApplied = useCallback(() => {
    setRoutineApplied((prev) => {
      const next = !prev;
      routineService.setRoutineApplied(next);
      showToast(
        next
          ? 'Suggested routine applied for today'
          : 'Reverted to original routine baseline'
      );
      return next;
    });
  }, [showToast]);

  const togglePriorityAction = useCallback(
    (id: string, doneMessage: string) => {
      setCompletedPriorityIds((prev) => {
        const exists = prev.includes(id);
        const next = exists ? prev.filter((item) => item !== id) : [...prev, id];
        routineService.setCompletedPriorities(next);
        if (!exists) {
          showToast(doneMessage);
        }
        return next;
      });
    },
    [showToast]
  );

  const pairGuestRoomNode = useCallback(() => {
    indoorCoachService.pairGuestRoom();
    setDemoIndoorZones(indoorCoachService.getZones());
    showToast('Guest Bedroom node paired (demonstration telemetry)');
  }, [showToast]);

  const toggleIndoorActionDone = useCallback((id: string) => {
    setIndoorActions((prev) => {
      const next = prev.map((act) =>
        act.id === id ? { ...act, done: !act.done, snoozed: false } : act
      );
      indoorCoachService.saveIndoorActions(next);
      return next;
    });
  }, []);

  const snoozeIndoorAction = useCallback(
    (id: string) => {
      setIndoorActions((prev) => {
        const next = prev.map((act) => (act.id === id ? { ...act, snoozed: true } : act));
        indoorCoachService.saveIndoorActions(next);
        return next;
      });
      showToast('Reminder snoozed for 15 minutes');
    },
    [showToast]
  );

  const toggleChallengeJoin = useCallback(
    (id: string) => {
      setChallenges((prev) => {
        const next = prev.map((ch) => {
          if (ch.id !== id) return ch;
          const joined = !ch.joined;
          showToast(
            joined ? 'Challenge added to your weekly routine' : 'Left challenge for now'
          );
          return {
            ...ch,
            joined,
            householdsCount: joined
              ? ch.householdsCount + 1
              : Math.max(0, ch.householdsCount - 1),
          };
        });
        communityService.saveChallenges(next);
        return next;
      });
    },
    [showToast]
  );

  const toggleActivityPledge = useCallback(
    (id: string) => {
      setActivities((prev) => {
        const next = prev.map((act) => {
          if (act.id !== id) return act;
          const pledged = !act.pledged;
          if (pledged) showToast(act.toastText);
          return { ...act, pledged };
        });
        communityService.saveActivities(next);
        return next;
      });
    },
    [showToast]
  );

  const liveIndoorZones = useMemo(
    () =>
      adaptIndoorObservationsToZones(
        backendHousehold?.indoor_observations ?? liveHousehold.indoorObservations ?? []
      ),
    [backendHousehold, liveHousehold.indoorObservations]
  );

  const indoorZones = dataMode === 'live' ? liveIndoorZones : demoIndoorZones;
  const hourlyForecast = dataMode === 'live' ? liveHourlyForecast : demoHourlyForecast;
  const aqiTrend24h = dataMode === 'live' ? liveTrend24h : demoTrend24h;

  // In live mode, `station` only holds location/metadata for legacy callers; numeric AQI is NEVER substituted.
  const station: AirQualityStationReading =
    dataMode === 'demo'
      ? demoStation
      : {
          stationId: liveEnv?.groundStation.stationId ?? 'live-unavailable',
          stationName:
            liveEnv?.groundStation.stationName ??
            (envStatus === 'loading' ? 'Loading station...' : 'No ground station linked'),
          city: liveEnv?.locationLabel || liveHousehold.cityShort || liveHousehold.location,
          neighbourhood: liveEnv?.locationLabel || liveHousehold.location,
          aqi: liveEnv?.indianNaqi.status === 'valid' ? (liveEnv.indianNaqi.aqi ?? 0) : 0,
          aqiCategory:
            liveEnv?.indianNaqi.category === 'Good'
              ? 'Good'
              : liveEnv?.indianNaqi.category === 'Satisfactory' ||
                liveEnv?.indianNaqi.category === 'Moderate'
              ? 'Moderate'
              : liveEnv?.indianNaqi.category === 'Poor'
              ? 'Poor'
              : 'Unhealthy',
          pm25: liveEnv?.groundStation.pm25?.value ?? 0,
          pm10: liveEnv?.groundStation.pm10?.value ?? 0,
          no2: liveEnv?.groundStation.no2?.value ?? 0,
          humidity: liveEnv?.forecastContext.weather?.humidity_pct ?? 0,
          windSpeedKmh: liveEnv?.forecastContext.weather?.wind_speed_kmh ?? 0,
          windDirection:
            liveEnv?.forecastContext.weather?.wind_direction_deg != null
              ? `${Math.round(liveEnv.forecastContext.weather.wind_direction_deg)}°`
              : 'Unavailable',
          updatedLabel:
            envStatus === 'loading'
              ? 'Fetching live environmental snapshot...'
              : envStatus === 'error'
              ? 'Backend unavailable'
              : liveEnv?.indianNaqi.status === 'valid'
              ? 'Verified CPCB NAQI'
              : `Indian NAQI: ${liveEnv?.indianNaqi.status ?? 'unavailable'}`,
          calibrationNote: liveEnv?.forecastContext.note ?? '',
          sourceLabel:
            liveEnv?.groundStation.sourceAttribution ??
            liveEnv?.forecastContext.sourceAttribution ??
            'Backend API',
          isDemoData: false,
          classification:
            liveEnv?.groundStation.classification === 'measured' ? 'measured' : 'unavailable',
        };

  return (
    <AiraContext.Provider
      value={{
        activeRoute,
        navigate,
        pendingPrompt,
        askAiraWithPrompt,
        clearPendingPrompt,
        dataMode,
        setDataMode,
        apiBaseUrl: defaultApiClient.baseUrl,
        envStatus,
        envError,
        liveEnv,
        refreshLiveEnvironmental,
        recStatus,
        recError,
        liveRecommendations,
        refreshRecommendations,
        impactStatus,
        impactError,
        impactDisabledInProduction,
        impactPeriod,
        setImpactPeriod,
        liveImpactReceipts,
        liveImpactRhythm,
        refreshImpact,
        logConfirmedImpactEvent,
        deleteImpactEvent,
        household,
        backendHousehold,
        householdSyncStatus,
        householdSyncError,
        householdContextInput,
        updateHousehold,
        saveHouseholdToBackend,
        refreshHousehold,
        addHouseholdMember,
        removeHouseholdMember,
        addIndoorObservation,
        removeIndoorObservation,
        station,
        hourlyForecast,
        aqiTrend24h,
        purifierBoosted,
        togglePurifierBoost,
        routineApplied,
        toggleRoutineApplied,
        completedPriorityIds,
        togglePriorityAction,
        indoorZones,
        pairGuestRoomNode,
        indoorActions,
        toggleIndoorActionDone,
        snoozeIndoorAction,
        challenges,
        toggleChallengeJoin,
        activities,
        toggleActivityPledge,
        toastMessage,
        showToast,
        dismissToast,
      }}
    >
      {children}
    </AiraContext.Provider>
  );
};

export function useAira(): AiraContextValue {
  const ctx = useContext(AiraContext);
  if (!ctx) throw new Error('useAira must be used within AiraProvider');
  return ctx;
}
