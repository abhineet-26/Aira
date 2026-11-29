import assert from 'node:assert/strict';
import test from 'node:test';

import {
  adaptAskAiraRequest,
  adaptAskAiraResponse,
  adaptEnvironmentalData,
  adaptHouseholdFromBackend,
  adaptIndoorObservationsToZones,
  adaptRecommendations,
  buildHouseholdContextInput,
  buildHouseholdPatchRequest,
} from '../adapters';
import {
  AiraApiError,
  createApiClient,
  resolveApiBaseUrl,
  resolveInitialDataMode,
} from '../apiClient';
import { readStorageSafe } from '../airaService';
import type {
  BackendAirQualityInterpretationResponse,
  BackendAskAiraResponse,
  BackendEnvironmentalSnapshot,
  BackendHouseholdProfileResponse,
  BackendRecommendationResponse,
} from '../../types/backend';

function makeJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function makeSampleSnapshot(overrides?: Partial<BackendEnvironmentalSnapshot>): BackendEnvironmentalSnapshot {
  return {
    location: {
      query: 'Indiranagar, Bengaluru',
      resolved_name: 'Bengaluru',
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      country_code: 'IN',
      timezone: 'Asia/Kolkata',
      coordinates: { latitude: 12.9716, longitude: 77.5946, elevation_m: 920 },
      source: 'open_meteo_geocoding',
    },
    ground_observation: {
      status: 'available',
      classification: 'measured',
      source: 'cpcb_data_gov_in',
      source_attribution: 'Central Pollution Control Board via data.gov.in',
      station_id: 'station-blr-04',
      station_name: 'BTM Layout, Bengaluru - CPCB',
      city: 'Bengaluru',
      state: 'Karnataka',
      coordinates: { latitude: 12.916, longitude: 77.61, elevation_m: null },
      distance_km: 6.4,
      pollutants: {
        pm2_5: {
          pollutant: 'pm2_5',
          raw_parameter: 'PM2.5',
          value: 44.2,
          unit: 'µg/m³',
          observed_at: '2026-11-28T10:00:00Z',
          age_minutes: 15,
          is_stale: false,
          classification: 'measured',
        },
        pm10: {
          pollutant: 'pm10',
          raw_parameter: 'PM10',
          value: 78.0,
          unit: 'µg/m³',
          observed_at: '2026-11-28T10:00:00Z',
          age_minutes: 15,
          is_stale: false,
          classification: 'measured',
        },
      },
      missing_pollutants: ['o3'],
      stale_pollutants: [],
      freshness: {
        observed_at: '2026-11-28T10:00:00Z',
        retrieved_at: '2026-11-28T10:15:00Z',
        age_minutes: 15,
        is_stale: false,
        stale_threshold_minutes: 120,
      },
      status_reason: null,
    },
    forecast: {
      status: 'available',
      classification: 'forecast',
      source: 'open_meteo',
      source_attribution: 'Open-Meteo Air Quality & Weather Forecast Models (CAMS/IFS)',
      coordinates: { latitude: 12.9716, longitude: 77.5946, elevation_m: 920 },
      timezone: 'Asia/Kolkata',
      current_pollutants: {
        pm2_5: {
          pollutant: 'pm2_5',
          raw_parameter: 'pm2_5',
          value: 38.4,
          unit: 'µg/m³',
          observed_at: '2026-11-28T10:00:00Z',
          age_minutes: 15,
          is_stale: false,
          classification: 'forecast',
        },
      },
      current_model_indices: [
        { index_system: 'us_aqi', value: 108, unit: 'index', is_indian_naqi: false },
        { index_system: 'european_aqi', value: 49, unit: 'index', is_indian_naqi: false },
      ],
      current_weather: {
        temperature_c: 26.4,
        temperature_unit: '°C',
        humidity_pct: 58,
        humidity_unit: '%',
        wind_speed_kmh: 11.2,
        wind_speed_unit: 'km/h',
        wind_direction_deg: 95,
        wind_direction_unit: '°',
        boundary_layer_height_m: 840,
        boundary_layer_height_unit: 'm',
      },
      hourly: Array.from({ length: 18 }, (_, i) => ({
        timestamp: new Date(Date.UTC(2026, 10, 28, 10 + i, 0, 0)).toISOString(),
        classification: 'forecast' as const,
        pollutants: {
          pm2_5: {
            pollutant: 'pm2_5',
            raw_parameter: 'pm2_5',
            value: i === 6 ? 21.5 : 35 + i,
            unit: 'µg/m³',
            observed_at: new Date(Date.UTC(2026, 10, 28, 10 + i, 0, 0)).toISOString(),
            age_minutes: 0,
            is_stale: false,
            classification: 'forecast' as const,
          },
        },
        model_indices: [
          {
            index_system: 'us_aqi' as const,
            value: i === 6 ? 71 : 95 + i,
            unit: 'index',
            is_indian_naqi: false as const,
          },
        ],
        weather: {
          temperature_c: 25,
          temperature_unit: '°C',
          humidity_pct: 55,
          humidity_unit: '%',
          wind_speed_kmh: 12,
          wind_speed_unit: 'km/h',
          wind_direction_deg: 90,
          wind_direction_unit: '°',
          boundary_layer_height_m: 900,
          boundary_layer_height_unit: 'm',
        },
      })),
      freshness: {
        observed_at: '2026-11-28T10:00:00Z',
        retrieved_at: '2026-11-28T10:15:00Z',
        age_minutes: 15,
        is_stale: false,
        stale_threshold_minutes: 180,
      },
      status_reason: null,
    },
    warnings: [],
    retrieved_at: '2026-11-28T10:15:00Z',
    ...overrides,
  };
}

function makeSampleInterpretation(
  status: 'valid' | 'insufficient_data' | 'unavailable'
): BackendAirQualityInterpretationResponse {
  const snapshot = makeSampleSnapshot();
  return {
    location: snapshot.location,
    indian_naqi:
      status === 'valid'
        ? {
            status: 'valid',
            classification: 'measured',
            aqi: 148,
            category: 'Moderate',
            exceeds_severe_threshold: false,
            dominant_pollutant: 'pm2_5',
            dominant_pollutants: ['pm2_5'],
            valid_pollutant_count: 2,
            has_required_particulate: true,
            pollutant_results: {},
            reason: null,
            methodology_notes: ['Computed from 16h+ verified CPCB averages.'],
          }
        : {
            status,
            classification: 'unavailable',
            aqi: null,
            category: null,
            exceeds_severe_threshold: false,
            dominant_pollutant: null,
            dominant_pollutants: [],
            valid_pollutant_count: 0,
            has_required_particulate: false,
            pollutant_results: {},
            reason:
              status === 'insufficient_data'
                ? "Source 'cpcb_data_gov_in' provides single-timestamp values without 16-hour data-capture verification."
                : 'Measured ground-station observations are unavailable.',
            methodology_notes: [],
          },
    ground_station_status: status === 'unavailable' ? 'unavailable' : 'available',
    ground_station_source: 'cpcb_data_gov_in',
    ground_station_name: status === 'unavailable' ? null : 'BTM Layout, Bengaluru - CPCB',
    ground_freshness: snapshot.ground_observation.freshness,
    forecast_context: {
      status: 'available',
      classification: 'forecast',
      source: 'open_meteo',
      source_attribution: 'Open-Meteo Air Quality & Weather Forecast Models (CAMS/IFS)',
      pm2_5_ugm3: 38.4,
      pm10_ugm3: 62.1,
      model_indices: snapshot.forecast.current_model_indices,
      weather: snapshot.forecast.current_weather,
      freshness: snapshot.forecast.freshness,
      note: 'Open-Meteo model forecasts (EAQI/US AQI) are atmospheric model estimates and are never used to compute Indian CPCB NAQI.',
    },
    warnings: [],
    evaluated_at: '2026-11-28T10:15:00Z',
  };
}

function makeSampleHousehold(): BackendHouseholdProfileResponse {
  return {
    schema_version: 'phase5-v1',
    id: 'hh-123',
    household_label: 'Green Canopy Flat',
    location_query: 'Indiranagar, Bengaluru',
    city_short: 'Bengaluru',
    home_type: 'apartment',
    occupants_count: 2,
    has_children: false, // Explicit false must NOT become null or true
    has_older_adults: null, // Unknown must remain null
    respiratory_sensitivity: true,
    has_hepa_purifier: false, // Explicit false
    has_kitchen_exhaust: null, // Unknown
    supports_cross_ventilation: true,
    uses_solid_fuel_or_incense: false,
    masks_available: true,
    budget_tier: 'low_cost',
    commute_mode: 'public_transit',
    outdoor_exercise_planned: false,
    outdoor_window_preference: 'midday',
    sensitivity_tags: ['Asthma'],
    routine_tags: ['metro-commute'],
    equipment_tags: ['Cross-Ventilation'],
    excluded_categories: [],
    practical_constraints: [],
    share_aggregate_circle: false,
    alerts_enabled: true,
    onboarding_completed: true,
    members: [
      {
        id: 'mem-1',
        household_id: 'hh-123',
        display_name: 'Riya',
        role_group: 'adult',
        sensitivity_level: 'high',
        sensitivity_tags: ['Asthma'],
        created_at: '2026-11-28T09:00:00Z',
        updated_at: '2026-11-28T09:00:00Z',
      },
    ],
    indoor_observations: [
      {
        id: 'obs-1',
        household_id: 'hh-123',
        zone_name: 'Bedroom',
        pm2_5: 14.5,
        pm10: 22.0,
        unit: 'µg/m³',
        classification: 'measured',
        observed_at: '2026-11-28T10:05:00Z',
        is_stale: false,
        created_at: '2026-11-28T10:06:00Z',
      },
    ],
    ownership_notice: 'Single-workspace unauthenticated access.',
    privacy_notice: 'Data minimization policy.',
    created_at: '2026-11-28T09:00:00Z',
    updated_at: '2026-11-28T10:06:00Z',
  };
}

test('resolveApiBaseUrl trims trailing slashes, defaults cleanly, and uses relative paths in production', async () => {
  assert.equal(resolveApiBaseUrl(), 'http://localhost:8000');
  assert.equal(resolveApiBaseUrl('https://api.aira.example///'), 'https://api.aira.example');
  assert.equal(resolveApiBaseUrl(''), '');
  assert.equal(resolveApiBaseUrl(undefined, { PROD: true }), '');
  assert.equal(
    resolveApiBaseUrl(undefined, { PROD: true, VITE_API_BASE_URL: '' }),
    ''
  );
  assert.equal(
    resolveApiBaseUrl(undefined, {
      PROD: true,
      VITE_API_BASE_URL: 'https://api.aira.example///',
    }),
    'https://api.aira.example'
  );
  assert.equal(resolveInitialDataMode(), 'live');

  const requestedUrls: string[] = [];
  const client = createApiClient({
    baseUrl: '',
    fetchImpl: (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return makeJsonResponse(makeSampleSnapshot());
    }) as typeof fetch,
  });
  await client.getEnvironmentalSnapshot({ location: 'Bengaluru' });
  assert.equal(requestedUrls.length, 1);
  assert.equal(requestedUrls[0].startsWith('/api/v1/environmental/snapshot?'), true);
});

test('apiClient calls live endpoints and surfaces honest errors without silent fallback', async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const client = createApiClient({
    baseUrl: 'http://localhost:8000/',
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (url.includes('/environmental/snapshot')) {
        return makeJsonResponse(makeSampleSnapshot());
      }
      if (url.includes('/air-quality/interpretation')) {
        return makeJsonResponse(makeSampleInterpretation('insufficient_data'));
      }
      if (url.includes('/assistant/ask')) {
        return makeJsonResponse(
          {
            code: 'assistant_disabled_in_production',
            message: 'Ask Aira disabled in production without gateway token.',
          },
          503
        );
      }
      if (url.includes('/household/profiles/missing')) {
        return makeJsonResponse({ code: 'not_found', message: 'Not found' }, 404);
      }
      return makeJsonResponse({}, 500);
    }) as typeof fetch,
  });

  const snap = await client.getEnvironmentalSnapshot({ location: 'Indiranagar, Bengaluru' });
  const interp = await client.getAirQualityInterpretation({ location: 'Indiranagar, Bengaluru' });
  assert.equal(snap.ground_observation.station_id, 'station-blr-04');
  assert.equal(interp.indian_naqi.status, 'insufficient_data');
  assert.match(calls[0].url, /^http:\/\/localhost:8000\/api\/v1\/environmental\/snapshot\?/);

  await assert.rejects(
    () =>
      client.askAssistant({
        query: 'Should I run?',
        location: 'Indiranagar, Bengaluru',
      }),
    (err: unknown) =>
      err instanceof AiraApiError &&
      err.status === 503 &&
      err.code === 'assistant_disabled_in_production' &&
      err.isAssistantDisabledOrProtected
  );

  await assert.rejects(
    () => client.getHouseholdProfile('missing'),
    (err: unknown) => err instanceof AiraApiError && err.status === 404 && err.isNotFound
  );
});

test('apiClient wraps network failures into AiraApiError without returning mock data', async () => {
  const client = createApiClient({
    baseUrl: 'http://127.0.0.1:9999',
    fetchImpl: (async () => {
      throw new TypeError('fetch failed: ECONNREFUSED');
    }) as unknown as typeof fetch,
  });

  await assert.rejects(
    () => client.getEnvironmentalSnapshot({ location: 'Bengaluru' }),
    (err: unknown) =>
      err instanceof AiraApiError &&
      err.isNetworkError &&
      err.code === 'network_error' &&
      err.message.includes('http://127.0.0.1:9999')
  );
});

test('adaptEnvironmentalData strictly separates Open-Meteo model forecasts from Indian CPCB NAQI', () => {
  const snapshot = makeSampleSnapshot();
  const insufficient = makeSampleInterpretation('insufficient_data');
  const mappedInsufficient = adaptEnvironmentalData(snapshot, insufficient);

  // Must NEVER substitute Open-Meteo us_aqi (108) or european_aqi (49) for Indian NAQI
  assert.equal(mappedInsufficient.view.indianNaqi.status, 'insufficient_data');
  assert.equal(mappedInsufficient.view.indianNaqi.aqi, null);
  assert.equal(mappedInsufficient.view.forecastContext.isIndianNaqi, false);
  assert.equal(mappedInsufficient.view.groundStation.pm25?.value, 44.2);
  assert.equal(mappedInsufficient.view.groundStation.pm25?.classification, 'measured');

  assert.equal(mappedInsufficient.hourlyForecast.length, 6);
  for (const pt of mappedInsufficient.hourlyForecast) {
    assert.equal(pt.classification, 'forecast');
    assert.equal(pt.isIndianNaqi, false);
  }
  assert.equal(mappedInsufficient.hourlyForecast[2].isOptimal, true);
  assert.equal(mappedInsufficient.hourlyForecast[2].pm25, 21.5);

  for (const pt of mappedInsufficient.trendSeries) {
    assert.equal(pt.classification, 'forecast');
    assert.equal(pt.isIndianNaqi, false);
  }

  // Valid NAQI path preserves numeric NAQI & category
  const validInterp = makeSampleInterpretation('valid');
  const mappedValid = adaptEnvironmentalData(snapshot, validInterp);
  assert.equal(mappedValid.view.indianNaqi.status, 'valid');
  assert.equal(mappedValid.view.indianNaqi.aqi, 148);
  assert.equal(mappedValid.view.indianNaqi.category, 'Moderate');
});

test('adaptEnvironmentalData preserves stale ground station status honestly', () => {
  const snapshot = makeSampleSnapshot();
  snapshot.ground_observation.status = 'stale';
  snapshot.ground_observation.freshness.is_stale = true;
  snapshot.ground_observation.freshness.age_minutes = 245;
  snapshot.ground_observation.pollutants.pm2_5.is_stale = true;

  const interp = makeSampleInterpretation('unavailable');
  interp.ground_station_status = 'stale';
  const mapped = adaptEnvironmentalData(snapshot, interp);
  assert.equal(mapped.view.groundStation.status, 'stale');
  assert.equal(mapped.view.groundStation.freshness.is_stale, true);
  assert.equal(mapped.view.groundStation.pm25?.is_stale, true);
});

test('adaptRecommendations separates exposure_protection and emissions_reduction goals', () => {
  const response: BackendRecommendationResponse = {
    engine_version: 'phase4-v1.0.0',
    rule_catalogue_version: '2026.04.1',
    location: null,
    evidence: {
      naqi_status: 'insufficient_data',
      naqi_value: null,
      naqi_category: null,
      measured_station_status: 'available',
      measured_freshness_status: 'fresh',
      measured_source: 'cpcb_data_gov_in',
      measured_observed_at: '2026-11-28T10:00:00Z',
      forecast_status: 'available',
      forecast_bundle_freshness_status: 'fresh',
      forecast_pollutant_freshness_status: 'fresh',
      forecast_source: 'open_meteo',
      forecast_observed_at: '2026-11-28T10:00:00Z',
      forecast_is_indian_naqi: false,
      indoor_status: 'fresh_measured',
      indoor_max_age_minutes: 60,
      indoor_future_skew_minutes: 5,
      household_context: {
        provided_fields: ['respiratory_sensitivity'],
        explicit_false_fields: ['has_children', 'has_hepa_purifier'],
        unknown_fields: ['has_older_adults'],
        indoor_zones_count: 1,
        fresh_measured_indoor_zones: 1,
        stale_measured_indoor_zones: 0,
        estimated_indoor_zones: 0,
        unavailable_or_invalid_indoor_zones: 0,
      },
      conflicts: [],
      limitations: ['Official Indian NAQI unavailable due to single-timestamp feed.'],
    },
    recommendations: [
      {
        id: 'shift_outdoor_exercise_window',
        rule_version: '1.0',
        goal_type: 'exposure_protection',
        category: 'outdoor_activity',
        title: 'Shift outdoor walk to lower-PM2.5 window',
        description: 'Move outdoor exertion to the lowest forecast PM2.5 hour.',
        reason: 'Station PM2.5 is elevated.',
        supporting_evidence: [],
        applicable_conditions: ['pm25_moderate'],
        required_household_context: [],
        priority: 'high',
        priority_order: 1,
        effort: 'low',
        cost_classification: 'free',
        confidence: 'medium',
        evidence_bases: ['measured_station_snapshot', 'forecast_model'],
        limitations: ['Forecast is model-derived, not official NAQI.'],
        prerequisites: [],
        prioritization: {
          priority_level: 'high',
          priority_rank: 1,
          severity_score: 20,
          relevance_score: 10,
          feasibility_score: 10,
          total_score: 40,
          rule_id: 'shift_outdoor_exercise_window',
        },
      },
      {
        id: 'prefer_transit_over_solo_car',
        rule_version: '1.0',
        goal_type: 'emissions_reduction',
        category: 'commuting_routines',
        title: 'Continue metro commute instead of solo car',
        description: 'Reduces tailpipe emissions without claiming citywide AQI drops.',
        reason: 'Commute mode is public_transit.',
        supporting_evidence: [],
        applicable_conditions: [],
        required_household_context: ['commute_mode'],
        priority: 'medium',
        priority_order: 2,
        effort: 'low',
        cost_classification: 'free',
        confidence: 'high',
        evidence_bases: ['household_context'],
        limitations: ['Individual trips do not measurably alter citywide AQI.'],
        prerequisites: [],
        prioritization: {
          priority_level: 'medium',
          priority_rank: 2,
          severity_score: 10,
          relevance_score: 15,
          feasibility_score: 10,
          total_score: 35,
          rule_id: 'prefer_transit_over_solo_car',
        },
      },
    ],
    exposure_protection_count: 1,
    emissions_reduction_count: 1,
    suppressed_rules: [],
    empty_reason: null,
    safety_disclaimers: ['Not medical advice.'],
    evaluated_at: '2026-11-28T10:15:00Z',
  };

  const adapted = adaptRecommendations(response);
  assert.equal(adapted.exposureProtection.length, 1);
  assert.equal(adapted.emissionsReduction.length, 1);
  assert.equal(adapted.exposureProtection[0].id, 'shift_outdoor_exercise_window');
  assert.equal(adapted.emissionsReduction[0].id, 'prefer_transit_over_solo_car');
  assert.deepEqual(adapted.safetyDisclaimers, ['Not medical advice.']);
});

test('household tri-state null vs false vs true is strictly preserved across read, patch, and context building', () => {
  const server = makeSampleHousehold();
  const adapted = adaptHouseholdFromBackend(server);

  // Verify false and null are preserved accurately on read
  assert.equal(adapted.triState?.hasChildren, false);
  assert.equal(adapted.triState?.hasOlderAdults, null);
  assert.equal(adapted.triState?.hasHepaPurifier, false);
  assert.equal(adapted.triState?.hasKitchenExhaust, null);
  assert.equal(adapted.triState?.supportsCrossVentilation, true);
  assert.equal(adapted.budgetTier, 'Low-cost');

  // Rename ONLY householdName -> patch must ONLY contain household_label, leaving false/null untouched!
  const renamedProfile = { ...adapted, householdName: 'Updated Flat Name' };
  const minimalPatch = buildHouseholdPatchRequest(server, renamedProfile);
  assert.deepEqual(minimalPatch, { household_label: 'Updated Flat Name' });

  // Explicitly change null -> false and false -> null
  const triStateChanged = {
    ...adapted,
    triState: {
      ...adapted.triState!,
      hasOlderAdults: false,
      hasHepaPurifier: null,
    },
  };
  const triPatch = buildHouseholdPatchRequest(server, triStateChanged);
  assert.deepEqual(triPatch, {
    has_older_adults: false,
    has_hepa_purifier: null,
  });

  // Build context input for /recommendations and /assistant/ask
  const ctxInput = buildHouseholdContextInput(server, triStateChanged, server.indoor_observations);
  assert.equal(ctxInput.has_children, false);
  assert.equal(ctxInput.has_older_adults, false);
  assert.equal(ctxInput.has_hepa_purifier, null);
  assert.equal(ctxInput.indoor_observations?.length, 1);
  assert.equal(ctxInput.indoor_observations?.[0].zone_name, 'Bedroom');

  // Indoor observation adapter marks persisted backend observations cleanly without fake AQI
  const zones = adaptIndoorObservationsToZones(server.indoor_observations);
  assert.equal(zones.length, 1);
  assert.equal(zones[0].isPersistedBackend, true);
  assert.equal(zones[0].aqi, null);
  assert.equal(zones[0].pm25, 14.5);
});

test('adaptAskAiraRequest omits mock AQI numbers and adaptAskAiraResponse preserves mode & disclaimers', () => {
  const req = adaptAskAiraRequest({
    query: '  Is it safe to open windows now?  ',
    location: 'Bengaluru',
    householdSummary: 'My Household',
    history: [
      { sender: 'user', text: 'First question' },
      { sender: 'aira', text: 'First reply' },
    ],
  });

  assert.equal(req.query, 'Is it safe to open windows now?');
  assert.equal(req.location, 'Bengaluru');
  assert.equal('outdoorAqi' in req, false);
  assert.equal('indoorLivingAqi' in req, false);

  const backendResp: BackendAskAiraResponse = {
    answer: 'Official Indian CPCB NAQI is currently unavailable due to missing 16h coverage.',
    secondary_note: 'Open-Meteo forecast indicates PM2.5 ~38.4 µg/m³.',
    source_attribution: 'Ground station (available) | Forecast (available, NOT Indian NAQI)',
    mode: 'deterministic_fallback',
    fallback_reason: 'Gemini assistant provider is not configured.',
    model_used: null,
    authoritative_naqi: makeSampleInterpretation('insufficient_data').indian_naqi,
    authoritative_recommendations: [],
    cards: [
      {
        id: 'card-shift_outdoor_exercise_window',
        eyebrow: 'Exposure Protection',
        badge: 'HIGH',
        title: 'Shift outdoor walk',
        description: 'Walk during lowest forecast PM2.5 hour.',
        footer_left: 'Free · Low effort',
        tone: 'tertiary',
        action_kind: 'park-alert',
        recommendation_id: 'shift_outdoor_exercise_window',
      },
    ],
    safety_disclaimers: ['Not medical advice.'],
    generated_at: '2026-11-28T10:15:00Z',
  };

  const mapped = adaptAskAiraResponse(backendResp);
  assert.equal(mapped.mode, 'deterministic_fallback');
  assert.equal(mapped.fallbackReason, 'Gemini assistant provider is not configured.');
  assert.deepEqual(mapped.safetyDisclaimers, ['Not medical advice.']);
  assert.equal(mapped.cards?.length, 1);
  assert.equal(mapped.cards?.[0].recommendationId, 'shift_outdoor_exercise_window');
  assert.equal(mapped.cards?.[0].actionKind, 'park-alert');
});


test('readStorageSafe safely falls back on malformed JSON and mismatched shapes', () => {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };

  try {
    store.set('bad_json', '{not-valid-json');
    assert.deepEqual(readStorageSafe('bad_json', ['ok']), ['ok']);

    store.set('null_json', 'null');
    assert.deepEqual(readStorageSafe('null_json', ['ok']), ['ok']);
    assert.deepEqual(readStorageSafe('null_json', { a: 1 }), { a: 1 });
    assert.equal(readStorageSafe('null_json', false), false);

    store.set('obj_for_arr', '{"not":"array"}');
    assert.deepEqual(readStorageSafe('obj_for_arr', ['fallback']), ['fallback']);

    store.set('arr_for_obj', '[1,2,3]');
    assert.deepEqual(readStorageSafe('arr_for_obj', { x: 1 }), { x: 1 });

    store.set('str_for_bool', '"true"');
    assert.equal(readStorageSafe('str_for_bool', true), true);

    store.set('valid_arr', '["a","b"]');
    assert.deepEqual(readStorageSafe('valid_arr', ['fallback']), ['a', 'b']);
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  }
});
