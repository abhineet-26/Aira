import assert from 'node:assert/strict';
import test from 'node:test';

import {
  adaptImpactReceipt,
  adaptImpactReceiptsResponse,
  adaptImpactRhythmResponse,
  buildImpactEventCreateRequest,
} from '../adapters';
import {
  assessCommuteQuantificationReadiness,
  buildImpactRequestFromFormState,
  createInitialImpactFormState,
  resetImpactFormForEventType,
} from '../impactForm';
import { AiraApiError, createApiClient } from '../apiClient';
import type {
  BackendImpactReceiptResponse,
  BackendImpactReceiptsListResponse,
  BackendImpactRhythmResponse,
} from '../../types/backend';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeQuantifiedCommuteReceipt(): BackendImpactReceiptResponse {
  return {
    schema_version: 'phase7-v1',
    id: 'evt-walk-1',
    household_id: 'hh-123',
    idempotency_key: 'aira-ui-key-001',
    idempotent_replay: false,
    event_type: 'commute_mode_shift',
    action_domain: 'emissions_reduction',
    confirmed_completed: true,
    occurred_at: '2026-11-28T09:15:00Z',
    recorded_at: '2026-11-28T09:15:05Z',
    event_timezone: 'Asia/Kolkata',
    local_date: '2026-11-28',
    quantification_status: 'quantified',
    avoided_emissions_kg_co2: 0.63,
    hours_shifted: null,
    factor_id: 'in_ghg_road_2015_petrol_hatchback_to_active_non_motorized_zero_operational',
    method_version: 'phase7-v1.0.0',
    user_facts: {
      input_provenance: 'user_reported',
      confirmed_completed: true,
      occurred_at: '2026-11-28T09:15:00Z',
      event_timezone: 'Asia/Kolkata',
      local_date: '2026-11-28',
      structured_inputs: {
        replacement_mode: 'walk',
        displaced_mode: 'petrol_hatchback',
        distance_km: 4.5,
      },
    },
    derived_estimates: {
      quantification_status: 'quantified',
      avoided_emissions_kg_co2: 0.63,
      avoided_emissions_unit: 'kg CO₂',
      hours_shifted: null,
      hours_shifted_unit: null,
      formula: 'round(max(0.0, 4.5 * (0.14 - 0.0)), 4)',
      method_version: 'phase7-v1.0.0',
      unavailable_reason: null,
      assumptions: ['Tailpipe CO2 boundary only; displaced solo petrol hatchback trip of 4.5 km.'],
      scope_boundary_notice: 'Tailpipe/operational traction CO2 estimate only (kg CO2, not full WTW CO2e).',
    },
    unavailable_fields: ['hours_shifted'],
    factor_provenance: [
      {
        factor_id: 'in_ghg_road_2015_petrol_hatchback',
        role: 'displaced_mode',
        value: 0.14,
        unit: 'kg CO₂/km',
        source_title: 'India Specific Road Transport Emission Factors',
        publisher: 'WRI India / CII / TERI — India GHG Program',
        version: 'Version 1.0 (2015)',
        geography: 'India',
        reference_year: '2015',
        gas_boundary: 'Tailpipe CO2 only (kg CO2/km)',
        limitations: '<1400cc gasoline 4-wheeler including CRRI 8% real-world uplift.',
      },
    ],
    claim_guardrails:
      'Confirmed action receipt only. Exposure-protection actions do not claim CO2 reductions, emissions-reduction actions do not claim personal inhaled PM2.5 dose reductions or clinical health outcomes, and no individual action claims neighborhood or citywide AQI improvement.',
  };
}

function makeUnquantifiedMetroReceipt(): BackendImpactReceiptResponse {
  return {
    schema_version: 'phase7-v1',
    id: 'evt-metro-2',
    household_id: 'hh-123',
    idempotency_key: 'aira-ui-key-002',
    idempotent_replay: false,
    event_type: 'commute_mode_shift',
    action_domain: 'emissions_reduction',
    confirmed_completed: true,
    occurred_at: '2026-11-28T11:00:00Z',
    recorded_at: '2026-11-28T11:00:02Z',
    event_timezone: 'Asia/Kolkata',
    local_date: '2026-11-28',
    quantification_status: 'unquantified',
    avoided_emissions_kg_co2: null,
    hours_shifted: null,
    factor_id: null,
    method_version: 'phase7-v1.0.0',
    user_facts: {
      input_provenance: 'user_reported',
      confirmed_completed: true,
      occurred_at: '2026-11-28T11:00:00Z',
      event_timezone: 'Asia/Kolkata',
      local_date: '2026-11-28',
      structured_inputs: {
        replacement_mode: 'metro_mrts',
        displaced_mode: 'petrol_hatchback',
        distance_km: 8.0,
      },
    },
    derived_estimates: {
      quantification_status: 'unquantified',
      avoided_emissions_kg_co2: null,
      avoided_emissions_unit: null,
      hours_shifted: null,
      hours_shifted_unit: null,
      formula: '',
      method_version: 'phase7-v1.0.0',
      unavailable_reason: 'India GHG Program Rail v1.0 explicitly excludes Urban MRTS / Metro.',
      assumptions: [],
      scope_boundary_notice: 'Logged honestly without fabricating a metro CO₂ factor.',
    },
    unavailable_fields: ['avoided_emissions_kg_co2', 'factor_id'],
    factor_provenance: [
      {
        factor_id: 'unverified_urban_mrts_metro',
        role: 'unavailable',
        value: null,
        unit: null,
        source_title: 'India Specific Rail Transport Emission Factors',
        publisher: 'WRI India / CII / TERI — India GHG Program',
        version: 'Version 1.0',
        geography: 'India',
        reference_year: '2014-15',
        gas_boundary: 'Operational traction CO2 boundary unavailable for Urban MRTS/Metro.',
        limitations: 'Mock 0.19 / 0.04 constants are explicitly rejected.',
      },
    ],
    claim_guardrails:
      'Confirmed action receipt only; unquantified actions are not assigned placeholder CO₂ savings.',
  };
}

test('buildImpactEventCreateRequest enforces confirmed_completed=true and extra=forbid field sets', () => {
  assert.throws(
    () =>
      buildImpactEventCreateRequest({
        confirmedCompleted: false,
        eventType: 'indoor_source_control',
        occurredAt: '2026-11-28T10:00:00Z',
        indoorActionKind: 'ran_hepa_purifier',
      }),
    /confirmed_completed=true/
  );

  const commutePayload = buildImpactEventCreateRequest({
    confirmedCompleted: true,
    eventType: 'commute_mode_shift',
    occurredAt: '2026-11-28T09:15:00Z',
    timezone: 'Asia/Kolkata',
    householdId: 'hh-123',
    idempotencyKey: 'aira-ui-12345678',
    clientContextTag: 'quick_log',
    replacementMode: 'walk',
    displacedMode: 'petrol_hatchback',
    distanceKm: 4.5,
    durationMinutes: 30, // must NOT leak onto commute_mode_shift!
    shiftedMinutes: 45, // must NOT leak onto commute_mode_shift!
  });

  assert.equal(commutePayload.confirmed_completed, true);
  assert.equal(commutePayload.event_type, 'commute_mode_shift');
  assert.equal('duration_minutes' in commutePayload, false);
  assert.equal('shifted_minutes' in commutePayload, false);
  assert.equal('indoor_action_kind' in commutePayload, false);

  const shiftPayload = buildImpactEventCreateRequest({
    confirmedCompleted: true,
    eventType: 'clean_window_shift',
    occurredAt: '2026-11-28T14:00:00Z',
    windowShiftKind: 'shifted_outdoor_exercise',
    shiftedMinutes: 60,
    distanceKm: 5, // must NOT leak onto clean_window_shift!
  });
  assert.equal(shiftPayload.event_type, 'clean_window_shift');
  assert.equal(shiftPayload.shifted_minutes, 60);
  assert.equal('distance_km' in shiftPayload, false);
});

test('apiClient handles Impact endpoints, idempotent replay, 409 conflict, and 503 production disabled', async () => {
  const client = createApiClient({
    baseUrl: 'http://localhost:8000',
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.endsWith('/api/v1/impact/events') && method === 'POST') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { idempotency_key?: string };
        if (parsed.idempotency_key === 'conflict-key-123') {
          return makeJsonResponse(
            {
              code: 'impact_idempotency_conflict',
              message: 'Idempotency key reused with a different payload.',
            },
            409
          );
        }
        if (parsed.idempotency_key === 'prod-disabled-key') {
          return makeJsonResponse(
            {
              code: 'impact_disabled_in_production',
              message: 'Unauthenticated impact endpoints are disabled in production.',
            },
            503
          );
        }
        return makeJsonResponse({ ...makeQuantifiedCommuteReceipt(), idempotent_replay: true }, 200);
      }

      if (url.includes('/api/v1/impact/events/missing-route') && method === 'DELETE') {
        return makeJsonResponse({ code: 'http_404', message: 'Not Found' }, 404);
      }

      if (url.includes('/api/v1/impact/receipts')) {
        const body: BackendImpactReceiptsListResponse = {
          schema_version: 'phase7-v1',
          period: 'week',
          timezone: 'Asia/Kolkata',
          as_of: '2026-11-28T12:00:00Z',
          window_start_local_date: '2026-11-22',
          window_end_local_date: '2026-11-28',
          total_matching_items: 2,
          items: [makeQuantifiedCommuteReceipt(), makeUnquantifiedMetroReceipt()],
          totals: {
            total_confirmed_actions: 2,
            exposure_protection_count: 0,
            emissions_reduction_count: 2,
            hours_shifted: 0,
            hours_shifted_unit: 'hours',
            quantified_emissions_events_count: 1,
            unquantified_events_count: 1,
            unquantified_emissions_events_count: 1,
            quantified_avoided_emissions_kg_co2: 0.63,
            avoided_emissions_unit: 'kg CO₂',
            method_version: 'phase7-v1.0.0',
          },
          claim_guardrails: 'Individual habits do not alter citywide AQI.',
          ownership_notice: 'Single-workspace unauthenticated access.',
          privacy_notice: 'Data minimization policy.',
        };
        return makeJsonResponse(body, 200);
      }

      if (url.includes('/api/v1/impact/events/evt-walk-1') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }

      return makeJsonResponse({ code: 'impact_event_not_found', message: 'Not found' }, 404);
    }) as typeof fetch,
  });

  const replayed = await client.createImpactEvent({
    confirmed_completed: true,
    event_type: 'commute_mode_shift',
    occurred_at: '2026-11-28T09:15:00Z',
    replacement_mode: 'walk',
    displaced_mode: 'petrol_hatchback',
    distance_km: 4.5,
    idempotency_key: 'aira-ui-key-001',
  });
  assert.equal(replayed.idempotent_replay, true);

  await assert.rejects(
    () =>
      client.createImpactEvent({
        confirmed_completed: true,
        event_type: 'commute_mode_shift',
        occurred_at: '2026-11-28T09:15:00Z',
        replacement_mode: 'cycle',
        idempotency_key: 'conflict-key-123',
      }),
    (err: unknown) => err instanceof AiraApiError && err.status === 409 && err.code === 'impact_idempotency_conflict'
  );

  await assert.rejects(
    () =>
      client.createImpactEvent({
        confirmed_completed: true,
        event_type: 'commute_mode_shift',
        occurred_at: '2026-11-28T09:15:00Z',
        replacement_mode: 'walk',
        idempotency_key: 'prod-disabled-key',
      }),
    (err: unknown) =>
      err instanceof AiraApiError && err.status === 503 && err.isImpactDisabledInProduction
  );

  const receipts = await client.getImpactReceipts({ period: 'week', tz: 'Asia/Kolkata' });
  assert.equal(receipts.items.length, 2);

  await client.deleteImpactEvent('evt-walk-1');

  await assert.rejects(
    () => client.deleteImpactEvent('missing-route'),
    (err: unknown) => err instanceof AiraApiError && err.status === 404 && err.isImpactDisabledInProduction
  );
});

test('adaptImpactReceiptsResponse & adaptImpactRhythmResponse preserve provenance, unquantified nulls, and domain separation', () => {
  const listResponse: BackendImpactReceiptsListResponse = {
    schema_version: 'phase7-v1',
    period: 'all',
    timezone: 'Asia/Kolkata',
    as_of: '2026-11-28T12:00:00Z',
    window_start_local_date: null,
    window_end_local_date: null,
    total_matching_items: 2,
    items: [makeQuantifiedCommuteReceipt(), makeUnquantifiedMetroReceipt()],
    totals: {
      total_confirmed_actions: 2,
      exposure_protection_count: 0,
      emissions_reduction_count: 2,
      hours_shifted: 0,
      hours_shifted_unit: 'hours',
      quantified_emissions_events_count: 1,
      unquantified_events_count: 1,
      unquantified_emissions_events_count: 1,
      quantified_avoided_emissions_kg_co2: 0.63,
      avoided_emissions_unit: 'kg CO₂',
      method_version: 'phase7-v1.0.0',
    },
    claim_guardrails: 'Individual habits do not alter citywide AQI.',
    ownership_notice: 'Single-workspace unauthenticated access.',
    privacy_notice: 'Data minimization policy.',
  };

  const adaptedList = adaptImpactReceiptsResponse(listResponse);
  assert.equal(adaptedList.windowStartLocalDate, null);
  assert.equal(adaptedList.items[0].badgeTone, 'quantified');
  assert.equal(adaptedList.items[0].factorProvenance[0].publisher, 'WRI India / CII / TERI — India GHG Program');
  assert.match(adaptedList.items[0].impactValueLabel, /0\.63 kg CO₂ avoided/);

  // Unquantified metro_mrts must NEVER receive fabricated CO2 savings
  assert.equal(adaptedList.items[1].quantificationStatus, 'unquantified');
  assert.equal(adaptedList.items[1].avoidedEmissionsKgCo2, null);
  assert.match(adaptedList.items[1].impactValueLabel, /CO₂ not quantified/);
  assert.ok(adaptedList.items[1].unavailableFields.includes('avoided_emissions_kg_co2'));

  // Null totals when 0 quantified events
  const exposureOnlyReceipt = adaptImpactReceipt({
    ...makeUnquantifiedMetroReceipt(),
    id: 'evt-exp-3',
    event_type: 'indoor_source_control',
    action_domain: 'exposure_protection',
    quantification_status: 'qualitative',
    user_facts: {
      ...makeUnquantifiedMetroReceipt().user_facts,
      structured_inputs: { indoor_action_kind: 'wet_mopped_dust', duration_minutes: 20 },
    },
  });
  assert.equal(exposureOnlyReceipt.actionDomain, 'exposure_protection');
  assert.match(exposureOnlyReceipt.impactValueLabel, /no CO₂ claim/);

  const rhythmResponse: BackendImpactRhythmResponse = {
    schema_version: 'phase7-v1',
    days: 7,
    timezone: 'Asia/Kolkata',
    as_of: '2026-11-28T12:00:00Z',
    window_start_local_date: '2026-11-22',
    window_end_local_date: '2026-11-28',
    buckets: [
      {
        date: '2026-11-22',
        total_confirmed_actions: 0,
        exposure_protection_count: 0,
        emissions_reduction_count: 0,
        hours_shifted: 0,
        quantified_emissions_events_count: 0,
        unquantified_events_count: 0,
        avoided_emissions_kg_co2: null,
      },
      {
        date: '2026-11-28',
        total_confirmed_actions: 2,
        exposure_protection_count: 1,
        emissions_reduction_count: 1,
        hours_shifted: 1.5,
        quantified_emissions_events_count: 0,
        unquantified_events_count: 2,
        avoided_emissions_kg_co2: null,
      },
    ],
    totals: {
      total_confirmed_actions: 2,
      exposure_protection_count: 1,
      emissions_reduction_count: 1,
      hours_shifted: 1.5,
      hours_shifted_unit: 'hours',
      quantified_emissions_events_count: 0,
      unquantified_events_count: 2,
      unquantified_emissions_events_count: 1,
      quantified_avoided_emissions_kg_co2: null,
      avoided_emissions_unit: 'kg CO₂',
      method_version: 'phase7-v1.0.0',
    },
    claim_guardrails: 'Individual habits do not alter citywide AQI.',
    ownership_notice: 'Single-workspace unauthenticated access.',
    privacy_notice: 'Data minimization policy.',
  };

  const adaptedRhythm = adaptImpactRhythmResponse(rhythmResponse);
  assert.equal(adaptedRhythm.bars.length, 2);
  assert.equal(adaptedRhythm.bars[0].actionsHeight, 0);
  assert.equal(adaptedRhythm.bars[1].day, 'Today');
  assert.equal(adaptedRhythm.bars[1].exposureProtectionCount, 1);
  assert.equal(adaptedRhythm.bars[1].emissionsReductionCount, 1);
  assert.equal(adaptedRhythm.bars[1].avoidedEmissionsKgCo2, null);
  assert.equal(adaptedRhythm.totals.quantified_avoided_emissions_kg_co2, null);
});

test('Impact logger initial form state contains zero fabricated defaults and requires explicit selections', () => {
  const initial = createInitialImpactFormState();

  assert.equal(initial.confirmedCompleted, false);
  assert.equal(initial.eventType, '');
  assert.equal(initial.indoorActionKind, '');
  assert.equal(initial.windowShiftKind, '');
  assert.equal(initial.shiftedMinutes, '');
  assert.equal(initial.protectionMeasure, '');
  assert.equal(initial.replacementMode, '');
  assert.equal(initial.displacedMode, 'unspecified');
  assert.equal(initial.distanceKm, '');
  assert.equal(initial.idlingContext, '');
  assert.equal(initial.durationMinutes, '');
  assert.equal(initial.clientContextTag, '');

  // Cannot submit without explicit category selection and unchecked confirmation
  assert.throws(
    () =>
      buildImpactRequestFromFormState(initial, {
        occurredAt: '2026-11-28T10:00:00Z',
        timezone: 'Asia/Kolkata',
      }),
    /confirm/i
  );

  assert.throws(
    () =>
      buildImpactRequestFromFormState(
        { ...initial, confirmedCompleted: true },
        { occurredAt: '2026-11-28T10:00:00Z', timezone: 'Asia/Kolkata' }
      ),
    /action category/i
  );

  // Required categorical subtypes must not inherit hidden defaults
  assert.throws(
    () =>
      buildImpactRequestFromFormState(
        {
          ...resetImpactFormForEventType('indoor_source_control'),
          confirmedCompleted: true,
        },
        { occurredAt: '2026-11-28T10:00:00Z', timezone: 'Asia/Kolkata' }
      ),
    /indoor source-control action/i
  );

  assert.throws(
    () =>
      buildImpactRequestFromFormState(
        {
          ...resetImpactFormForEventType('commute_mode_shift'),
          confirmedCompleted: true,
        },
        { occurredAt: '2026-11-28T10:00:00Z', timezone: 'Asia/Kolkata' }
      ),
    /replacement commute mode/i
  );
});

test('Clean-window shift cannot be submitted without explicitly entered duration', () => {
  const missingDuration = {
    ...resetImpactFormForEventType('clean_window_shift'),
    confirmedCompleted: true,
    windowShiftKind: 'shifted_outdoor_exercise' as const,
    shiftedMinutes: '',
  };

  assert.throws(
    () =>
      buildImpactRequestFromFormState(missingDuration, {
        occurredAt: '2026-11-28T10:00:00Z',
        timezone: 'Asia/Kolkata',
      }),
    /shifted duration/i
  );

  const validShift = buildImpactRequestFromFormState(
    { ...missingDuration, shiftedMinutes: '40' },
    {
      occurredAt: '2026-11-28T10:00:00Z',
      timezone: 'Asia/Kolkata',
      idempotencyKey: 'aira-ui-shift-001',
    }
  );
  assert.equal(validShift.event_type, 'clean_window_shift');
  assert.equal(validShift.shifted_minutes, 40);
  assert.equal(validShift.idempotency_key, 'aira-ui-shift-001');
});

test('Commute form requires baseline vehicle and distance to quantify and keeps missing baseline unquantified', async () => {
  // Missing displaced vehicle (remains unspecified) + empty distance -> not quantifiable, submits unquantified payload
  const missingBaselineState = {
    ...resetImpactFormForEventType('commute_mode_shift'),
    confirmedCompleted: true,
    replacementMode: 'walk' as const,
  };
  assert.equal(assessCommuteQuantificationReadiness(missingBaselineState).canQuantify, false);

  const unquantifiedPayload = buildImpactRequestFromFormState(missingBaselineState, {
    occurredAt: '2026-11-28T10:00:00Z',
    timezone: 'Asia/Kolkata',
    idempotencyKey: 'aira-ui-unquant-001',
  });
  assert.equal(unquantifiedPayload.event_type, 'commute_mode_shift');
  assert.equal(unquantifiedPayload.displaced_mode, 'unspecified');
  assert.equal('distance_km' in unquantifiedPayload, false);

  // Explicit replacement + specific displaced vehicle + distance -> ready to quantify and preserves idempotency
  const quantifiedState = {
    ...missingBaselineState,
    displacedMode: 'petrol_hatchback' as const,
    distanceKm: '4.5',
  };
  assert.equal(assessCommuteQuantificationReadiness(quantifiedState).canQuantify, true);

  const quantifiedPayload = buildImpactRequestFromFormState(quantifiedState, {
    occurredAt: '2026-11-28T09:15:00Z',
    timezone: 'Asia/Kolkata',
    idempotencyKey: 'aira-ui-quant-001',
  });
  assert.equal(quantifiedPayload.event_type, 'commute_mode_shift');
  assert.equal(quantifiedPayload.displaced_mode, 'petrol_hatchback');
  assert.equal(quantifiedPayload.distance_km, 4.5);
  assert.equal(quantifiedPayload.idempotency_key, 'aira-ui-quant-001');

  const unquantReceipt = adaptImpactReceipt({
    ...makeUnquantifiedMetroReceipt(),
    id: 'evt-walk-unquant',
    derived_estimates: {
      ...makeUnquantifiedMetroReceipt().derived_estimates,
      unavailable_reason: 'Displaced vehicle mode is unspecified and distance_km was not provided.',
    },
    user_facts: {
      ...makeUnquantifiedMetroReceipt().user_facts,
      structured_inputs: { replacement_mode: 'walk', displaced_mode: 'unspecified' },
    },
  });
  assert.equal(unquantReceipt.avoidedEmissionsKgCo2, null);
  assert.equal(unquantReceipt.quantificationStatus, 'unquantified');

  // Verify idempotent submission preserves key on createImpactEvent
  let seenKey: string | null | undefined;
  const client = createApiClient({
    baseUrl: 'http://localhost:8000',
    fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { idempotency_key?: string };
      seenKey = parsed.idempotency_key;
      return makeJsonResponse({ ...makeQuantifiedCommuteReceipt(), idempotent_replay: false }, 201);
    }) as typeof fetch,
  });
  const created = await client.createImpactEvent(quantifiedPayload);
  assert.equal(seenKey, 'aira-ui-quant-001');
  assert.equal(created.avoided_emissions_kg_co2, 0.63);
});
