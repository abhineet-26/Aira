import type {
  BackendAirQualityInterpretationResponse,
  BackendAskAiraRequest,
  BackendAskAiraResponse,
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
  BackendReceiptPeriod,
  BackendRecommendationRequest,
  BackendRecommendationResponse,
} from '../types/backend';
import type { DataMode } from '../types/aira';

const DEFAULT_API_BASE_URL = 'http://localhost:8000';
const DEFAULT_TIMEOUT_MS = 15000;
export const DATA_MODE_STORAGE_KEY = 'aira_data_mode_v1';
export const HOUSEHOLD_ID_STORAGE_KEY = 'aira_household_profile_id_v1';

function readViteEnv(): Record<string, string | undefined> {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return meta?.env ?? {};
  } catch {
    return {};
  }
}

export function resolveApiBaseUrl(override?: string): string {
  const env = readViteEnv();
  const raw = (override ?? env.VITE_API_BASE_URL ?? DEFAULT_API_BASE_URL).trim();
  const cleaned = raw.replace(/\/+$/, '');
  return cleaned || DEFAULT_API_BASE_URL;
}

export function resolveInitialDataMode(): DataMode {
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

  const env = readViteEnv();
  const envMode = env.VITE_AIRA_DATA_MODE?.trim().toLowerCase();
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
    return this.status === 0;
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

  async function requestJson<T>(
    path: string,
    init: RequestInit = {},
    expectNoContent = false
  ): Promise<T> {
    const url = `${baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers = new Headers(init.headers);
      if (init.body !== undefined && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json');
      }

      const response = await fetchFn(url, {
        ...init,
        headers,
        signal: init.signal ?? controller.signal,
      });

      const requestId = response.headers.get('X-Request-ID');

      if (!response.ok) {
        let errorPayload: Partial<BackendErrorResponse> & { detail?: string } = {};
        try {
          errorPayload = (await response.json()) as Partial<BackendErrorResponse> & {
            detail?: string;
          };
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
      if (error instanceof DOMException && error.name === 'AbortError') {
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
    }
  }

  return {
    baseUrl,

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
