# Phase 7: Impact Tracking API Contract (Frozen)

**Schema Version:** `phase7-v1`  
**Method Version:** `phase7-v1.0.0`  
**Schema Migration Version:** `2026.07.1` (additive alongside Phase 5 `2026.05.1`)  
**Base Prefix:** `/api/v1/impact`

---

## 1. Scientific, Methodological & Privacy Guardrails

1. **Confirmed Actions Only:** Every `POST /api/v1/impact/events` request MUST explicitly set `"confirmed_completed": true`. Unconfirmed toggles, viewed suggestions, or `false` are rejected with HTTP `422` (`validation_error`).
2. **Strict Domain Separation:**
   - `exposure_protection` (`indoor_source_control`, `clean_window_shift`, `mask_or_route_protection`): NEVER claims CO₂ reduction (`avoided_emissions_kg_co2` is always `null`).
   - `emissions_reduction` (`commute_mode_shift`, `idling_avoidance`): NEVER claims personal inhaled PM2.5 dose reduction or health outcomes.
   - Exposure-protection counts, `hours_shifted`, and `avoided_emissions_kg_co2` are NEVER combined into a single synthetic score.
   - No individual action claims neighborhood or citywide AQI improvement.
3. **Authoritative Emission Factors & Rejected Mock Defaults:**
   - Road transport baseline factors come from **WRI India / CII / TERI — India GHG Program**, *"India Specific Road Transport Emission Factors" (Version 1.0, 2015)*, tailpipe CO₂ only (`kg CO₂/km`, NOT full well-to-wheel CO₂e), including CRRI 8% real-world uplift on 4-wheelers and 10% uplift on 2-wheelers:
     - `small_petrol_car` (<800cc gasoline, +8%): `0.111` `kg CO₂/km`
     - `petrol_hatchback` (<1400cc gasoline, +8%): `0.140` `kg CO₂/km`
     - `diesel_hatchback` (<1400cc diesel, +8%): `0.126` `kg CO₂/km`
     - `petrol_sedan` (<1600cc gasoline, +8%): `0.153` `kg CO₂/km`
     - `diesel_sedan` (<1600cc diesel, +8%): `0.141` `kg CO₂/km`
     - `petrol_suv` (<3000cc gasoline, +8%): `0.213` `kg CO₂/km`
     - `diesel_suv` (<2500cc diesel, +8%): `0.210` `kg CO₂/km`
     - `two_wheeler_scooter` (<110cc scooter, +10%): `0.0368` `kg CO₂/km`
     - `two_wheeler_motorcycle` (<125cc motorcycle, +10%): `0.0319` `kg CO₂/km`
     - `auto_rickshaw_petrol` (3-wheeler petrol, base): `0.1135` `kg CO₂/km`
     - `auto_rickshaw_cng` (3-wheeler CNG, base): `0.10768` `kg CO₂/km`
   - Quantified replacement modes:
     - `walk`, `cycle`: `0.0` `kg CO₂/km` operational tailpipe/traction emissions (excludes manufacturing/food calories).
     - `suburban_rail`: `0.007976` `kg CO₂/passenger-km` from **India GHG Program** *"India Specific Rail Transport Emission Factors for Passenger Travel and Material Transport" (Version 1.0, 2014–15 data)* — explicitly NOT applicable to Urban MRTS / Metro.
   - **Explicitly Unquantified (`quantification_status = "unquantified"`, `avoided_emissions_kg_co2 = null`):**
     - `commute_mode_shift` using `metro_mrts`, `bus_city`, `carpool`, OR where `displaced_mode == "unspecified"`, OR where `distance_km == null`.
     - `idling_avoidance` (always unquantified).
     - Unverified mock constants `0.19 kg CO₂e/km` and `0.04 kg CO₂e/km` are explicitly rejected and never substituted.
4. **Strict Allowlist & No Free Text:** All request models use `ConfigDict(extra="forbid")`. Free-text notes, addresses, and medical fields are forbidden.
5. **No Global / Community Aggregation:** Receipts and rhythm totals reflect only the local single-workspace store (or filtered `household_id`). Every aggregate response includes `ownership_notice` and `privacy_notice`.

---

## 2. Enum Literals

- `ActionDomain`: `"exposure_protection" | "emissions_reduction"`
- `ImpactEventType`:
  - Exposure protection: `"indoor_source_control" | "clean_window_shift" | "mask_or_route_protection"`
  - Emissions reduction: `"commute_mode_shift" | "idling_avoidance"`
- `QuantificationStatus`: `"quantified" | "qualitative" | "unquantified"`
- `IndoorActionKind`: `"ran_hepa_purifier" | "used_kitchen_exhaust" | "closed_windows_high_aqi" | "avoided_incense_or_solid_fuel" | "wet_mopped_dust"`
- `WindowShiftKind`: `"shifted_outdoor_exercise" | "shifted_errands_or_commute" | "opened_windows_clean_hour" | "rescheduled_outdoor_play"`
- `ProtectionMeasureKind`: `"wore_n95_or_kn95_mask" | "chose_lower_traffic_route" | "combined_mask_and_route"`
- `CommuteReplacementMode`: `"walk" | "cycle" | "suburban_rail" | "metro_mrts" | "bus_city" | "carpool"`
- `DisplacedVehicleMode`: `"small_petrol_car" | "petrol_hatchback" | "diesel_hatchback" | "petrol_sedan" | "diesel_sedan" | "petrol_suv" | "diesel_suv" | "two_wheeler_scooter" | "two_wheeler_motorcycle" | "auto_rickshaw_petrol" | "auto_rickshaw_cng" | "unspecified"`
- `IdlingContextKind`: `"traffic_signal_engine_off" | "pickup_wait_engine_off" | "parking_ac_idle_avoided"`
- `ClientContextTag`: `"recommendation_card" | "quick_log" | "commute_check" | "morning_routine" | "evening_routine" | "high_aqi_alert"`
- `ReceiptPeriod`: `"today" | "week" | "all"`

---

## 3. Endpoints

### 3.1 `POST /api/v1/impact/events`

Records a user-confirmed completed action receipt.

- **Status Codes:**
  - `201 Created`: Newly persisted receipt (`idempotent_replay: false`).
  - `200 OK`: Idempotent replay matching an existing `idempotency_key` and canonical payload (`idempotent_replay: true`).
  - `404 Not Found` (`household_not_found`): Supplied `household_id` does not exist.
  - `409 Conflict` (`impact_idempotency_conflict`): `idempotency_key` was already used with different event parameters.
  - `422 Unprocessable Content` (`validation_error`): Unconfirmed action (`confirmed_completed != true`), naive `occurred_at`, invalid IANA `timezone`, unknown extra fields, cross-event field mismatch, or out-of-range numeric values.
  - `503 Service Unavailable` (`impact_disabled_in_production`): If router is manually mounted in `production`.

#### Request Body JSON Schema

```json
{
  "confirmed_completed": true,
  "event_type": "commute_mode_shift",
  "action_domain": "emissions_reduction",
  "occurred_at": "2026-11-28T08:30:00+05:30",
  "timezone": "Asia/Kolkata",
  "household_id": null,
  "idempotency_key": "trip-20261128-001",
  "client_context_tag": "commute_check",
  "replacement_mode": "cycle",
  "displaced_mode": "petrol_hatchback",
  "distance_km": 6.5
}
```

| Field | Type | Required | Constraints / Rules |
|---|---|---|---|
| `confirmed_completed` | `true` (literal) | Yes | Must be `true`; `false` is rejected (`422`). |
| `event_type` | `ImpactEventType` | Yes | One of the 5 allowed literals. |
| `action_domain` | `ActionDomain \| null` | No | Optional; derived from `event_type` if omitted, validated to match if provided. |
| `occurred_at` | `string` (ISO-8601) | Yes | Must include explicit timezone offset or `Z`. |
| `timezone` | `string` | No | Valid IANA timezone (`1..64` chars). Default: `"Asia/Kolkata"`. |
| `household_id` | `string \| null` | No | Optional UUID (`36` chars). Standalone events omit or pass `null`. |
| `idempotency_key` | `string \| null` | No | Optional `8..128` chars matching `^[A-Za-z0-9._:-]{8,128}$`. |
| `client_context_tag` | `ClientContextTag \| null` | No | Optional UI context enum. |
| `indoor_action_kind` | `IndoorActionKind \| null` | Conditional | Required for `indoor_source_control`; forbidden on other types. |
| `window_shift_kind` | `WindowShiftKind \| null` | Conditional | Required for `clean_window_shift`; forbidden on other types. |
| `shifted_minutes` | `integer \| null` | Conditional | Required for `clean_window_shift` (`5..720` min); forbidden on other types. |
| `protection_measure` | `ProtectionMeasureKind \| null` | Conditional | Required for `mask_or_route_protection`; forbidden on other types. |
| `replacement_mode` | `CommuteReplacementMode \| null` | Conditional | Required for `commute_mode_shift`; forbidden on other types. |
| `displaced_mode` | `DisplacedVehicleMode \| null` | Conditional | Optional for `commute_mode_shift` and `idling_avoidance` (defaults `"unspecified"`); forbidden on exposure events. |
| `distance_km` | `number \| null` | Conditional | Optional for `commute_mode_shift` (`> 0` and `<= 500`, finite); forbidden on other types. |
| `idling_context` | `IdlingContextKind \| null` | Conditional | Required for `idling_avoidance`; forbidden on other types. |
| `duration_minutes` | `integer \| null` | Conditional | Optional for `indoor_source_control`, `mask_or_route_protection`, `idling_avoidance` (`1..1440` min); forbidden on `clean_window_shift` and `commute_mode_shift`. |

#### Response Body (`ImpactReceiptResponse`)

```json
{
  "schema_version": "phase7-v1",
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "household_id": null,
  "idempotency_key": "trip-20261128-001",
  "idempotent_replay": false,
  "event_type": "commute_mode_shift",
  "action_domain": "emissions_reduction",
  "confirmed_completed": true,
  "occurred_at": "2026-11-28T03:00:00Z",
  "recorded_at": "2026-11-28T03:05:12.123456Z",
  "event_timezone": "Asia/Kolkata",
  "local_date": "2026-11-28",
  "quantification_status": "quantified",
  "avoided_emissions_kg_co2": 0.91,
  "hours_shifted": null,
  "factor_id": "in_ghg_road_2015_petrol_hatchback_to_active_non_motorized_zero_operational",
  "method_version": "phase7-v1.0.0",
  "user_facts": {
    "input_provenance": "user_reported",
    "confirmed_completed": true,
    "occurred_at": "2026-11-28T03:00:00Z",
    "event_timezone": "Asia/Kolkata",
    "local_date": "2026-11-28",
    "structured_inputs": {
      "client_context_tag": "commute_check",
      "replacement_mode": "cycle",
      "displaced_mode": "petrol_hatchback",
      "distance_km": 6.5
    }
  },
  "derived_estimates": {
    "quantification_status": "quantified",
    "avoided_emissions_kg_co2": 0.91,
    "avoided_emissions_unit": "kg CO₂",
    "hours_shifted": null,
    "hours_shifted_unit": null,
    "formula": "round(max(0.0, 6.5 * (0.14 - 0.0)), 4)",
    "method_version": "phase7-v1.0.0",
    "unavailable_reason": null,
    "assumptions": [
      "Tailpipe/traction CO2 boundary only; excludes upstream fuel/electricity lifecycle.",
      "Assumes the confirmed trip directly replaced a single-occupancy trip in the selected displaced vehicle mode over the reported distance.",
      "Does not imply personal PM2.5 dose reduction or neighborhood/citywide AQI improvement."
    ],
    "scope_boundary_notice": "Tailpipe/operational traction CO2 estimate only (kg CO2, not full WTW CO2e)."
  },
  "unavailable_fields": [
    "hours_shifted"
  ],
  "factor_provenance": [
    {
      "factor_id": "in_ghg_road_2015_petrol_hatchback",
      "role": "displaced_mode",
      "value": 0.14,
      "unit": "kg CO₂/km",
      "source_title": "India Specific Road Transport Emission Factors",
      "publisher": "WRI India / CII / TERI — India GHG Program",
      "version": "Version 1.0 (2015)",
      "geography": "India",
      "reference_year": "2015",
      "gas_boundary": "Tailpipe CO2 only (kg CO2/km), excluding upstream well-to-tank emissions and non-CO2 GHGs (NOT full well-to-wheel CO2e).",
      "limitations": "<1400cc gasoline 4-wheeler including CRRI 8% real-world uplift. Covers tailpipe CO2 only (2015 baseline); excludes vehicle manufacturing lifecycle, cold-start enrichment, and real-time congestion variance."
    },
    {
      "factor_id": "active_non_motorized_zero_operational",
      "role": "replacement_mode",
      "value": 0.0,
      "unit": "kg CO₂/km",
      "source_title": "Physical Zero Operational Tailpipe/Traction Basis (Non-Motorized Transport)",
      "publisher": "Aira Verified Methodology (WRI India GHG Program Boundary)",
      "version": "1.0",
      "geography": "India",
      "reference_year": "2015-present",
      "gas_boundary": "Operational tailpipe and traction CO2 only (kg CO2/km).",
      "limitations": "Physical zero operational fuel combustion or grid electricity draw; excludes lifecycle bicycle/footwear manufacturing and food calorie emissions."
    }
  ],
  "claim_guardrails": "Confirmed action receipt only. Exposure-protection actions do not claim CO2 reductions, emissions-reduction actions do not claim personal inhaled PM2.5 dose reductions or clinical health outcomes, and no individual action claims neighborhood or citywide AQI improvement."
}
```

---

### 3.2 `GET /api/v1/impact/receipts`

Returns confirmed action receipts filtered by a timezone-aligned period, plus separated period totals.

- **Query Parameters:**
  - `period`: `"today" | "week" | "all"` (default `"week"`).
    - `today`: `[local_midnight(as_of_local_date), local_midnight(as_of_local_date + 1d))`.
    - `week`: rolling 7 local calendar days `[local_midnight(as_of_local_date - 6d), local_midnight(as_of_local_date + 1d))`.
    - `all`: all recorded workspace receipts (`window_start_local_date = null`, `window_end_local_date = null`).
  - `tz`: valid IANA timezone (default `"Asia/Kolkata"`).
  - `as_of`: optional ISO-8601 timezone-aware timestamp (default current UTC time). Naive timestamps return `422`.
  - `household_id`: optional UUID filter.
  - `limit`: integer `1..200` (default `50`).
  - `offset`: integer `>= 0` (default `0`).
- **Response (`ImpactReceiptsListResponse`):**
  - `schema_version`: `"phase7-v1"`
  - `period`: `"today" | "week" | "all"`
  - `timezone`: `string`
  - `as_of`: `string` (UTC ISO-8601)
  - `window_start_local_date`: `string | null` (`YYYY-MM-DD`)
  - `window_end_local_date`: `string | null` (`YYYY-MM-DD`)
  - `total_matching_items`: `integer` (total matching events in period before `limit`/`offset`)
  - `items`: `ImpactReceiptResponse[]` (ordered `occurred_at` DESC, `recorded_at` DESC, `id` ASC)
  - `totals`: `ImpactPeriodTotalsResponse`:
    - `total_confirmed_actions`: `integer`
    - `exposure_protection_count`: `integer`
    - `emissions_reduction_count`: `integer`
    - `hours_shifted`: `number` (sum of `clean_window_shift` hours, unit `"hours"`)
    - `hours_shifted_unit`: `"hours"`
    - `quantified_emissions_events_count`: `integer`
    - `unquantified_events_count`: `integer`
    - `unquantified_emissions_events_count`: `integer`
    - `quantified_avoided_emissions_kg_co2`: `number | null` (`null` when `quantified_emissions_events_count === 0` so unquantified or empty windows are never misrepresented as `0 kg CO₂`)
    - `avoided_emissions_unit`: `"kg CO₂"`
    - `method_version`: `"phase7-v1.0.0"`
  - `claim_guardrails`: `string`
  - `ownership_notice`: `string`
  - `privacy_notice`: `string`

---

### 3.3 `GET /api/v1/impact/rhythm`

Returns `days` consecutive timezone-aligned local calendar day buckets ending on `as_of` local date (oldest to newest, zero-filled for empty days) plus period totals.

- **Query Parameters:**
  - `days`: integer `1..30` (default `7`).
  - `tz`: valid IANA timezone (default `"Asia/Kolkata"`).
  - `as_of`: optional ISO-8601 timezone-aware timestamp (default current UTC time).
  - `household_id`: optional UUID filter.
- **Response (`ImpactRhythmResponse`):**
  - `schema_version`: `"phase7-v1"`
  - `days`: `integer`
  - `timezone`: `string`
  - `as_of`: `string` (UTC ISO-8601)
  - `window_start_local_date`: `string` (`YYYY-MM-DD`)
  - `window_end_local_date`: `string` (`YYYY-MM-DD`)
  - `buckets`: `ImpactRhythmDayBucketResponse[]`, each with:
    - `date`: `string` (`YYYY-MM-DD` in `timezone`)
    - `total_confirmed_actions`: `integer`
    - `exposure_protection_count`: `integer`
    - `emissions_reduction_count`: `integer`
    - `hours_shifted`: `number` (`hours`)
    - `quantified_emissions_events_count`: `integer`
    - `unquantified_events_count`: `integer`
    - `avoided_emissions_kg_co2`: `number | null` (`null` when `quantified_emissions_events_count === 0`)
  - `totals`: `ImpactPeriodTotalsResponse`
  - `claim_guardrails`: `string`
  - `ownership_notice`: `string`
  - `privacy_notice`: `string`

---

### 3.4 `DELETE /api/v1/impact/events/{event_id}`

Deletes a confirmed action receipt by opaque UUID.

- **Status Codes:**
  - `204 No Content`: Receipt deleted (empty response body).
  - `404 Not Found` (`impact_event_not_found`): No receipt exists for `event_id`.
  - `503 Service Unavailable` (`impact_disabled_in_production`): If router is manually mounted in `production`.

---

## 4. Error Envelopes & Production Behavior

All error responses use the standard `ErrorResponse` JSON envelope:

```json
{
  "code": "impact_idempotency_conflict",
  "message": "Idempotency key was already used with different event parameters.",
  "details": null,
  "request_id": "..."
}
```

| HTTP Status | Error `code` | Trigger |
|---|---|---|
| `400` | `http_400` / domain code | Malformed request |
| `404` | `household_not_found` / `impact_event_not_found` | Missing household or event ID (or route omitted in `production`) |
| `409` | `impact_idempotency_conflict` | Reused `idempotency_key` with altered canonical payload |
| `422` | `validation_error` | Pydantic/schema/query validation failure (`confirmed_completed=false`, naive datetime, invalid `tz`, invalid enum, out-of-range numbers) |
| `503` | `impact_disabled_in_production` | Manually mounted `impact.router` invoked when `env == "production"` |

### Production Fail-Closed Behavior

- `Settings.enable_unauthenticated_impact_api` defaults to `False`. Setting it to `True` when `env == "production"` fails startup validation with `ValueError` (`ValidationError`).
- When `env == "production"`, `create_app()` passes `include_impact=False` to `build_api_v1_router()`, so all `/api/v1/impact/*` routes are omitted (`404`).
- Even if `app.api.v1.impact.router` is mounted manually in a `production` app, `_require_non_production_impact_access` fails closed with `503` (`impact_disabled_in_production`).
