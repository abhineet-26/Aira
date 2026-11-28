import assert from 'node:assert/strict';
import test from 'node:test';

import {
  adaptImpactReceipt,
  adaptImpactReceiptsResponse,
  adaptImpactRhythmResponse,
  buildImpactEventCreateRequest,
} from '../adapters';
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
    avoided_emissions_kg_co2: 0.72,
    hours_shifted: null,
    factor_id: 'in-petrol-hatchback-v1',
    method_version: 'phase7-v1.0.0',
    user_facts: {
      input_provenance: 'user_confirmed_structured_input',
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
      avoided_emissions_kg_co2: 0.72,
      avoided_emissions_unit: 'kg CO₂',
      hours_shifted: null,
      hours_shifted_unit: 'hours',
      formula: 'distance_km * (displaced_factor_kg_per_km - 0)',
      method_version: 'phase7-v1.0.0',
      unavailable_reason: null,
      assumptions: ['Assumes displaced solo petrol hatchback trip of 4.5 km.'],
      scope_boundary_notice: 'Tailpipe/WTW CO2 estimate only; does not claim citywide AQI drop.',
    },
    unavailable_fields: [],
    factor_provenance: [
      {
        factor_id: 'in-petrol-hatchback-v1',
        role: 'displaced_mode_factor',
        value: 0.16,
        unit: 'kg CO₂/km',
        source_title: 'India Transport Emission Factors',
        publisher: 'WRI India / ARAI',
        version: '2024.1',
        geography: 'India',
        reference_year: 2024,
        gas_boundary: 'CO2',
        limitations: ['Average fleet factor; real-world congestion varies.'],
      },
    ],
    claim_guardrails: [
      'Individual actions reduce personal exposure or source emissions without measurably altering citywide ambient AQI.',
    ],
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
      input_provenance: 'user_confirmed_structured_input',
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
      avoided_emissions_unit: 'kg CO₂',
      hours_shifted: null,
      hours_shifted_unit: 'hours',
      formula: null,
      method_version: 'phase7-v1.0.0',
      unavailable_reason: 'No verified city-specific metro_mrts grid-intensity factor is configured.',
      assumptions: [],
      scope_boundary_notice: 'Logged honestly without fabricating a metro CO₂ factor.',
    },
    unavailable_fields: ['avoided_emissions_kg_co2', 'factor_id'],
    factor_provenance: [],
    claim_guardrails: [
      'Unquantified actions are not assigned placeholder CO₂ savings.',
    ],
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
            quantified_avoided_emissions_kg_co2: 0.72,
            avoided_emissions_unit: 'kg CO₂',
            method_version: 'phase7-v1.0.0',
          },
          claim_guardrails: ['Individual habits do not alter citywide AQI.'],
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
});

test('adaptImpactReceiptsResponse & adaptImpactRhythmResponse preserve provenance, unquantified nulls, and domain separation', () => {
  const listResponse: BackendImpactReceiptsListResponse = {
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
      quantified_avoided_emissions_kg_co2: 0.72,
      avoided_emissions_unit: 'kg CO₂',
      method_version: 'phase7-v1.0.0',
    },
    claim_guardrails: ['Individual habits do not alter citywide AQI.'],
    ownership_notice: 'Single-workspace unauthenticated access.',
    privacy_notice: 'Data minimization policy.',
  };

  const adaptedList = adaptImpactReceiptsResponse(listResponse);
  assert.equal(adaptedList.items[0].badgeTone, 'quantified');
  assert.equal(adaptedList.items[0].factorProvenance[0].publisher, 'WRI India / ARAI');
  assert.match(adaptedList.items[0].impactValueLabel, /0\.72 kg CO₂ avoided/);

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
    claim_guardrails: ['Individual habits do not alter citywide AQI.'],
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
