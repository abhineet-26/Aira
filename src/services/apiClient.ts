import type {
  BackendAirQualityInterpretationResponse,
  BackendAskAiraRequest,
  BackendAskAiraResponse,
  BackendAuthMessageResponse,
  BackendAuthSessionResponse,
  BackendEmailAddressRequest,
  BackendEnvironmentalSnapshot,
  BackendErrorResponse,
  BackendHouseholdCreateRequest,
  BackendHouseholdMemberCreateRequest,
  BackendHouseholdMemberResponse,
  BackendHouseholdPatchRequest,
  BackendHouseholdProfileResponse,
  BackendImpactEventCreateRequest,
  BackendImpactReceiptResponse,
  BackendImpactReceiptsListResponse,
  BackendImpactRhythmResponse,
  BackendIndoorObservationCreateRequest,
  BackendIndoorObservationResponse,
  BackendLoginRequest,
  BackendPasswordResetConfirmRequest,
  BackendReceiptPeriod,
  BackendRecommendationRequest,
  BackendRecommendationResponse,
  BackendRegisterRequest,
  BackendUserResponse,
  BackendVerifyEmailRequest,
} from '../types/backend';
import type { DataMode } from '../types/aira';

const DEFAULT_API_BASE_URL = 'http://localhost:8000';
const DEFAULT_TIMEOUT_MS = 15000;
export const DATA_MODE_STORAGE_KEY = 'aira_data_mode_v1';
export const HOUSEHOLD_ID_STORAGE_KEY = 'aira_household_profile_id_v1';
export const LIVE_CHAT_HISTORY_STORAGE_KEY = 'aira_chat_history_live_v1';
export const CSRF_COOKIE_NAME = 'aira_csrf_token';

export function readCsrfCookie(cookieName = CSRF_COOKIE_NAME): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const pairs = document.cookie.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    if (name === cookieName) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

export function clearUserScopedBrowserCaches(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(HOUSEHOLD_ID_STORAGE_KEY);
    window.localStorage.removeItem(LIVE_CHAT_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function readViteEnv(): {
  PROD?: boolean;
  VITE_API_BASE_URL?: string;
  VITE_AIRA_DATA_MODE?: string;
  VITE_AIRA_ALLOW_DEMO_MODE?: string;
} {
  try {
    // Direct static property accesses are required for Vite production env inlining.
    return {
      PROD: import.meta.env?.PROD,
      VITE_API_BASE_URL: import.meta.env?.VITE_API_BASE_URL,
      VITE_AIRA_DATA_MODE: import.meta.env?.VITE_AIRA_DATA_MODE,
      VITE_AIRA_ALLOW_DEMO_MODE: import.meta.env?.VITE_AIRA_ALLOW_DEMO_MODE,
    };
  } catch {
    return {};
  }
}

export function isProductionDemoDisabled(
  envOverride?: Record<string, string | boolean | undefined>
): boolean {
  const env =
    envOverride ?? (readViteEnv() as Record<string, string | boolean | undefined>);
  const isProd = env.PROD === true || String(env.PROD ?? '').toLowerCase() === 'true';
  const allowDemo =
    String(env.VITE_AIRA_ALLOW_DEMO_MODE ?? '')
      .trim()
      .toLowerCase() === 'true';
  return isProd && !allowDemo;
}

export function resolveApiBaseUrl(
  override?: string,
  envOverride?: Record<string, string | boolean | undefined>
): string {
  const env = envOverride ?? readViteEnv();
  if (override !== undefined) {
    return override.trim().replace(/\/+$/, '');
  }
  const configured = env.VITE_API_BASE_URL;
  if (configured !== undefined) {
    return String(configured).trim().replace(/\/+$/, '');
  }
  const isProd =
    env.PROD === true || String(env.PROD ?? '').toLowerCase() === 'true';
  return isProd ? '' : DEFAULT_API_BASE_URL;
}

export function resolveInitialDataMode(
  envOverride?: Record<string, string | boolean | undefined>
): DataMode {
  if (isProductionDemoDisabled(envOverride)) {
    return 'live';
  }

  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const queryMode = params.get('mode')?.trim().toLowerCase();
      if (queryMode === 'live' || queryMode === 'demo') {
        return queryMode;
      }
      const stored = window.localStorage.getItem(DATA_MODE_STORAGE_KEY)?.trim().toLowerCase();
      if (stored === 'live' || stored === 'demo') {
        return stored;
      }
    } catch {
      // Ignore storage/URL access errors
    }
  }

  const env = envOverride ?? readViteEnv();
  const envMode = String(env.VITE_AIRA_DATA_MODE ?? '').trim().toLowerCase();
  if (envMode === 'demo' || envMode === 'live') {
    return envMode;
  }
  return 'live';
}

export function persistDataMode(mode: DataMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DATA_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function readStoredHouseholdId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(HOUSEHOLD_ID_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function writeStoredHouseholdId(id: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (id && id.trim()) {
      window.localStorage.setItem(HOUSEHOLD_ID_STORAGE_KEY, id.trim());
    } else {
      window.localStorage.removeItem(HOUSEHOLD_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export class AiraApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string | null;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    requestId?: string | null;
  }) {
    super(params.message);
    this.name = 'AiraApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId ?? null;
  }

  get isNetworkError(): boolean {
    return this.status === 0 && !this.isAborted;
  }

  get isAborted(): boolean {
    return this.code === 'aborted';
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isAuthDisabledInProduction(): boolean {
    return (
      this.code === 'auth_disabled_in_production' ||
      this.code === 'auth_not_configured'
    );
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isHouseholdDisabledInProduction(): boolean {
    return (
      this.code === 'household_disabled_in_production' ||
      (this.status === 503 && this.code === 'household_disabled_in_production') ||
      (this.status === 404 && (this.code === 'http_404' || this.code === 'not_found'))
    );
  }

  get isAssistantDisabledOrProtected(): boolean {
    return (
      this.code === 'assistant_disabled_in_production' ||
      this.code === 'assistant_gateway_auth_required' ||
      this.status === 403 ||
      this.status === 503
    );
  }

  get isImpactDisabledInProduction(): boolean {
    return (
      this.code === 'impact_disabled_in_production' ||
      (this.status === 503 && this.code === 'impact_disabled_in_production') ||
      (this.status === 404 && (this.code === 'http_404' || this.code === 'not_found'))
    );
  }
}

export interface LocationTargetQuery {
  location?: string;
  latitude?: number;
  longitude?: number;
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  initialAccessToken?: string | null;
  onSessionChange?: (session: BackendAuthSessionResponse | null) => void;
}

function buildLocationSearchParams(target: LocationTargetQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (target.location && target.location.trim()) {
    params.set('location', target.location.trim());
  }
  if (typeof target.latitude === 'number' && typeof target.longitude === 'number') {
    params.set('latitude', String(target.latitude));
    params.set('longitude', String(target.longitude));
  }
  return params;
}

export function createApiClient(options: ApiClientOptions = {}) {
  const baseUrl = resolveApiBaseUrl(options.baseUrl);
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Access tokens remain strictly in-memory (never persisted to localStorage).
  let accessToken: string | null = options.initialAccessToken ?? null;
  let refreshInFlight: Promise<BackendAuthSessionResponse> | null = null;
  const sessionListeners = new Set<(session: BackendAuthSessionResponse | null) => void>();

  function setInMemoryAccessToken(token: string | null): void {
    accessToken = token && token.trim() ? token.trim() : null;
  }

  function notifySessionChange(session: BackendAuthSessionResponse | null): void {
    options.onSessionChange?.(session);
    for (const listener of sessionListeners) {
      listener(session);
    }
  }

  function buildCsrfHeaders(extra?: HeadersInit): Record<string, string> {
    const out: Record<string, string> = {};
    if (extra) {
      new Headers(extra).forEach((value, key) => {
        out[key] = value;
      });
    }
    const csrf = readCsrfCookie();
    if (csrf) {
      out['X-CSRF-Token'] = csrf;
    }
    return out;
  }

  async function executeFetch<T>(
    path: string,
    init: RequestInit = {},
    expectNoContent = false,
    allowRefreshRetry = true
  ): Promise<T> {
    const url = `${baseUrl}${path}`;
    const callerSignal = init.signal;
    if (callerSignal?.aborted) {
      throw new AiraApiError({
        status: 0,
        code: 'aborted',
        message: 'Request was cancelled.',
      });
    }

    const controller = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => controller.abort();
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const headers = new Headers(init.headers);
      if (init.body !== undefined && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json');
      }
      if (accessToken && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${accessToken}`);
      }

      const response = await fetchFn(url, {
        ...init,
        credentials: init.credentials ?? 'include',
        headers,
        signal: controller.signal,
      });

      const requestId = response.headers.get('X-Request-ID');

      if (
        response.status === 401 &&
        allowRefreshRetry &&
        !path.startsWith('/api/v1/auth/')
      ) {
        const refreshed = await refreshSessionInternal();
        if (refreshed?.access_token) {
          return executeFetch<T>(path, init, expectNoContent, false);
        }
      }

      if (!response.ok) {
        let errorPayload: Partial<BackendErrorResponse> & { detail?: string } = {};
        try {
          const parsed: unknown = await response.json();
          if (typeof parsed === 'object' && parsed !== null) {
            errorPayload = parsed as Partial<BackendErrorResponse> & { detail?: string };
          }
        } catch {
          // Non-JSON error response
        }
        const code =
          errorPayload.code ??
          (response.status === 404 ? 'not_found' : `http_${response.status}`);
        const message =
          errorPayload.message ??
          (typeof errorPayload.detail === 'string' ? errorPayload.detail : undefined) ??
          `Request failed with HTTP ${response.status}`;

        throw new AiraApiError({
          status: response.status,
          code,
          message,
          details: errorPayload.details,
          requestId: errorPayload.request_id ?? requestId,
        });
      }

      if (expectNoContent || response.status === 204) {
        return undefined as T;
      }

      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof AiraApiError) {
        throw error;
      }
      const isAbort =
        (typeof DOMException !== 'undefined' &&
          error instanceof DOMException &&
          error.name === 'AbortError') ||
        (error instanceof Error && error.name === 'AbortError');
      if (isAbort) {
        if (callerSignal?.aborted && !timedOut) {
          throw new AiraApiError({
            status: 0,
            code: 'aborted',
            message: 'Request was cancelled.',
          });
        }
        throw new AiraApiError({
          status: 0,
          code: 'timeout',
          message: `Backend request timed out after ${Math.round(timeoutMs / 1000)}s (${baseUrl}).`,
        });
      }
      const message =
        error instanceof Error && error.message
          ? `Unable to reach Aira backend at ${baseUrl}: ${error.message}`
          : `Unable to reach Aira backend at ${baseUrl}.`;
      throw new AiraApiError({
        status: 0,
        code: 'network_error',
        message,
      });
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  }

  function requestJson<T>(
    path: string,
    init: RequestInit = {},
    expectNoContent = false
  ): Promise<T> {
    return executeFetch<T>(path, init, expectNoContent, true);
  }

  function performSingleFlightRefresh(): Promise<BackendAuthSessionResponse> {
    if (refreshInFlight) {
      return refreshInFlight;
    }
    let promise: Promise<BackendAuthSessionResponse> | null = null;
    promise = (async (): Promise<BackendAuthSessionResponse> => {
      try {
        const session = await executeFetch<BackendAuthSessionResponse>(
          '/api/v1/auth/refresh',
          { method: 'POST', headers: buildCsrfHeaders() },
          false,
          false
        );
        setInMemoryAccessToken(session.access_token);
        notifySessionChange(session);
        return session;
      } catch (err) {
        setInMemoryAccessToken(null);
        notifySessionChange(null);
        throw err;
      } finally {
        if (refreshInFlight === promise) {
          refreshInFlight = null;
        }
      }
    })();
    refreshInFlight = promise;
    return promise;
  }

  async function refreshSessionInternal(): Promise<BackendAuthSessionResponse | null> {
    try {
      return await performSingleFlightRefresh();
    } catch {
      return null;
    }
  }

  return {
    baseUrl,
    getAccessToken: () => accessToken,
    setAccessToken: setInMemoryAccessToken,

    onSessionChange(
      listener: (session: BackendAuthSessionResponse | null) => void
    ): () => void {
      sessionListeners.add(listener);
      return () => {
        sessionListeners.delete(listener);
      };
    },

    async register(payload: BackendRegisterRequest): Promise<BackendAuthSessionResponse> {
      const session = await requestJson<BackendAuthSessionResponse>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setInMemoryAccessToken(session.access_token);
      notifySessionChange(session);
      return session;
    },

    async login(payload: BackendLoginRequest): Promise<BackendAuthSessionResponse> {
      const session = await requestJson<BackendAuthSessionResponse>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setInMemoryAccessToken(session.access_token);
      notifySessionChange(session);
      return session;
    },

    async refreshSession(): Promise<BackendAuthSessionResponse> {
      return performSingleFlightRefresh();
    },

    async logout(): Promise<void> {
      try {
        await executeFetch<void>(
          '/api/v1/auth/logout',
          { method: 'POST', headers: buildCsrfHeaders() },
          true,
          false
        );
      } finally {
        setInMemoryAccessToken(null);
        notifySessionChange(null);
      }
    },

    async logoutAll(): Promise<void> {
      try {
        await executeFetch<void>(
          '/api/v1/auth/logout-all',
          { method: 'POST', headers: buildCsrfHeaders() },
          true,
          false
        );
      } finally {
        setInMemoryAccessToken(null);
        notifySessionChange(null);
      }
    },

    getMe(options?: { signal?: AbortSignal }): Promise<BackendUserResponse> {
      return requestJson<BackendUserResponse>('/api/v1/auth/me', {
        signal: options?.signal,
      });
    },

    verifyEmail(payload: BackendVerifyEmailRequest): Promise<BackendUserResponse> {
      return requestJson<BackendUserResponse>('/api/v1/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    resendVerification(payload: BackendEmailAddressRequest): Promise<BackendAuthMessageResponse> {
      return requestJson<BackendAuthMessageResponse>('/api/v1/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    requestPasswordReset(
      payload: BackendEmailAddressRequest
    ): Promise<BackendAuthMessageResponse> {
      return requestJson<BackendAuthMessageResponse>('/api/v1/auth/password-reset/request', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    confirmPasswordReset(
      payload: BackendPasswordResetConfirmRequest
    ): Promise<BackendAuthMessageResponse> {
      return requestJson<BackendAuthMessageResponse>('/api/v1/auth/password-reset/confirm', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    getEnvironmentalSnapshot(target: LocationTargetQuery): Promise<BackendEnvironmentalSnapshot> {
      const params = buildLocationSearchParams(target);
      return requestJson<BackendEnvironmentalSnapshot>(
        `/api/v1/environmental/snapshot?${params.toString()}`
      );
    },

    getAirQualityInterpretation(
      target: LocationTargetQuery
    ): Promise<BackendAirQualityInterpretationResponse> {
      const params = buildLocationSearchParams(target);
      return requestJson<BackendAirQualityInterpretationResponse>(
        `/api/v1/air-quality/interpretation?${params.toString()}`
      );
    },

    postRecommendations(
      payload: BackendRecommendationRequest
    ): Promise<BackendRecommendationResponse> {
      return requestJson<BackendRecommendationResponse>('/api/v1/recommendations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    listHouseholdProfiles(limit = 50, offset = 0): Promise<BackendHouseholdProfileResponse[]> {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      return requestJson<BackendHouseholdProfileResponse[]>(
        `/api/v1/household/profiles?${params.toString()}`
      );
    },

    createHouseholdProfile(
      payload: BackendHouseholdCreateRequest
    ): Promise<BackendHouseholdProfileResponse> {
      return requestJson<BackendHouseholdProfileResponse>('/api/v1/household/profiles', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    getHouseholdProfile(householdId: string): Promise<BackendHouseholdProfileResponse> {
      return requestJson<BackendHouseholdProfileResponse>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}`
      );
    },

    patchHouseholdProfile(
      householdId: string,
      payload: BackendHouseholdPatchRequest
    ): Promise<BackendHouseholdProfileResponse> {
      return requestJson<BackendHouseholdProfileResponse>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
    },

    deleteHouseholdProfile(householdId: string): Promise<void> {
      return requestJson<void>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}`,
        { method: 'DELETE' },
        true
      );
    },

    addHouseholdMember(
      householdId: string,
      payload: BackendHouseholdMemberCreateRequest
    ): Promise<BackendHouseholdMemberResponse> {
      return requestJson<BackendHouseholdMemberResponse>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}/members`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
    },

    deleteHouseholdMember(householdId: string, memberId: string): Promise<void> {
      return requestJson<void>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}/members/${encodeURIComponent(memberId)}`,
        { method: 'DELETE' },
        true
      );
    },

    addIndoorObservation(
      householdId: string,
      payload: BackendIndoorObservationCreateRequest
    ): Promise<BackendIndoorObservationResponse> {
      return requestJson<BackendIndoorObservationResponse>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}/indoor-observations`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
    },

    listIndoorObservations(
      householdId: string,
      limit = 50,
      offset = 0
    ): Promise<BackendIndoorObservationResponse[]> {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      return requestJson<BackendIndoorObservationResponse[]>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}/indoor-observations?${params.toString()}`
      );
    },

    deleteIndoorObservation(householdId: string, observationId: string): Promise<void> {
      return requestJson<void>(
        `/api/v1/household/profiles/${encodeURIComponent(householdId)}/indoor-observations/${encodeURIComponent(observationId)}`,
        { method: 'DELETE' },
        true
      );
    },

    askAssistant(payload: BackendAskAiraRequest): Promise<BackendAskAiraResponse> {
      return requestJson<BackendAskAiraResponse>('/api/v1/assistant/ask', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    createImpactEvent(
      payload: BackendImpactEventCreateRequest
    ): Promise<BackendImpactReceiptResponse> {
      return requestJson<BackendImpactReceiptResponse>('/api/v1/impact/events', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    getImpactReceipts(params: {
      period?: BackendReceiptPeriod;
      tz?: string;
      as_of?: string;
      household_id?: string | null;
      limit?: number;
      offset?: number;
    } = {}): Promise<BackendImpactReceiptsListResponse> {
      const search = new URLSearchParams();
      if (params.period) search.set('period', params.period);
      if (params.tz) search.set('tz', params.tz);
      if (params.as_of) search.set('as_of', params.as_of);
      if (params.household_id) search.set('household_id', params.household_id);
      if (typeof params.limit === 'number') search.set('limit', String(params.limit));
      if (typeof params.offset === 'number') search.set('offset', String(params.offset));
      const qs = search.toString();
      return requestJson<BackendImpactReceiptsListResponse>(
        `/api/v1/impact/receipts${qs ? `?${qs}` : ''}`
      );
    },

    getImpactRhythm(params: {
      days?: number;
      tz?: string;
      as_of?: string;
      household_id?: string | null;
    } = {}): Promise<BackendImpactRhythmResponse> {
      const search = new URLSearchParams();
      if (typeof params.days === 'number') search.set('days', String(params.days));
      if (params.tz) search.set('tz', params.tz);
      if (params.as_of) search.set('as_of', params.as_of);
      if (params.household_id) search.set('household_id', params.household_id);
      const qs = search.toString();
      return requestJson<BackendImpactRhythmResponse>(
        `/api/v1/impact/rhythm${qs ? `?${qs}` : ''}`
      );
    },

    deleteImpactEvent(eventId: string): Promise<void> {
      return requestJson<void>(
        `/api/v1/impact/events/${encodeURIComponent(eventId)}`,
        { method: 'DELETE' },
        true
      );
    },
  };
}

export const defaultApiClient = createApiClient();
