# Aira Backend API Reference (`/api/v1`)

**Service:** `Aira Clean Air API` (`version: 0.1.0`)  
**Base URL (local dev):** `http://localhost:8000`  
**Interactive OpenAPI Docs:** `/docs`, `/redoc`, `/openapi.json` (enabled in `development` and `test`; **disabled (`404`) when `AIRA_ENV="production"`**).

---

## Common Headers & Error Envelope

### Request & Response Headers

- `X-Request-ID`: Optional client correlation ID matching `^[A-Za-z0-9_-]{1,64}$`. If omitted or invalid, the backend generates a 32-character hex UUID and echoes it in `X-Request-ID` on all responses and errors.
- Security headers applied to every HTTP response:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
- `X-Aira-Gateway-Token`: Required on `POST /api/v1/assistant/ask` in `production` when `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`.

### Standard Error Envelope (`ErrorResponse`)

All errors (`AppError`, HTTP exceptions, `422` validation errors, and unhandled `500` errors) return:

```json
{
  "code": "validation_error",
  "message": "Request validation failed.",
  "details": [
    {
      "loc": ["body", "confirmed_completed"],
      "msg": "Input should be True",
      "type": "literal_error"
    }
  ],
  "request_id": "a1b2c3d4..."
}
```

| HTTP Status | Typical `code` | Meaning |
|---|---|---|
| `400` | `invalid_location`, `http_400` | Missing/invalid location parameters or malformed request |
| `403` | `assistant_gateway_auth_required` | Missing/invalid `X-Aira-Gateway-Token` in production gateway mode |
| `404` | `location_not_found`, `household_not_found`, `member_not_found`, `observation_not_found`, `impact_event_not_found`, `http_404` | Resource missing or route omitted in `production` |
| `409` | `impact_idempotency_conflict` | `idempotency_key` reused with different canonical event parameters |
| `422` | `validation_error` | Pydantic schema, query range, naive datetime, or IANA timezone error |
| `503` | `geocoding_unavailable`, `service_unavailable`, `household_disabled_in_production`, `impact_disabled_in_production`, `assistant_disabled_in_production` | Upstream dependency error or production fail-closed protection |

---

## 1. System Endpoints

### `GET /api/v1/health`

Process liveness check without database or external network I/O.

- **Response (`200 OK`, `HealthResponse`):**
  ```json
  {
    "status": "ok",
    "service": "Aira Clean Air API",
    "version": "0.1.0",
    "environment": "development",
    "timestamp": "2026-11-28T12:00:00Z"
  }
  ```

### `GET /api/v1/ready`

Readiness probe running `SELECT 1` against the configured SQLite/SQLAlchemy database.

- **Responses:**
  - `200 OK`: `{"status": "ready", "checks": {"database": "ok"}, "timestamp": "..."}`
  - `503 Service Unavailable`: `{"status": "degraded", "checks": {"database": "unavailable"}, "timestamp": "..."}`

---

## 2. Environmental Data Endpoints

### `GET /api/v1/environmental/snapshot`

Returns raw-normalized ground-station observations and atmospheric model forecasts with explicit source attribution, units, timestamps, freshness flags, and warnings.

- **Query Parameters:**
  - `location` (`string | null`, `1..120` chars): Locality or city name (e.g., `"Indiranagar, Bengaluru"`).
  - `latitude` (`float | null`, `-90..90`) & `longitude` (`float | null`, `-180..180`): Direct WGS-84 coordinates (skips geocoding).
  - Either `location` or both `latitude` and `longitude` must resolve cleanly (`400 invalid_location` if blank/omitted; `404 location_not_found` if geocoding finds no match; `503 geocoding_unavailable` on upstream geocoding failure).
- **Response (`200 OK`, `EnvironmentalSnapshot`):**
  - `location`: `GeoLocation | null` (`query`, `resolved_name`, `city`, `state`, `country`, `country_code`, `timezone`, `coordinates`, `source`)
  - `ground_observation`: `StationObservationBundle` (`status`: `"available" | "stale" | "unavailable" | "unconfigured"`, `classification`: `"measured" | "unavailable"`, `source`, `source_attribution`, `license_note`, `station_id`, `station_name`, `city`, `state`, `coordinates`, `distance_km`, `pollutants`, `missing_pollutants`, `stale_pollutants`, `freshness`, `status_reason`)
  - `forecast`: `ForecastBundle` (`status`, `classification`: `"forecast" | "unavailable"`, `source`, `source_attribution`, `coordinates`, `timezone`, `current_pollutants`, `current_model_indices` where each entry has `is_indian_naqi: false`, `current_weather`, `hourly` up to 48 points, `freshness`, `status_reason`)
  - `warnings`: `string[]`
  - `retrieved_at`: UTC ISO-8601 timestamp

---

## 3. Indian AQI Interpretation Endpoints

### `GET /api/v1/air-quality/interpretation`

Evaluates measured ground-station observations with the deterministic Phase 3 Indian CPCB NAQI engine while keeping Open-Meteo model forecasts strictly separated.

- **Query Parameters:** Same as `GET /api/v1/environmental/snapshot` (`location` or `latitude` + `longitude`).
- **Response (`200 OK`, `AirQualityInterpretationResponse`):**
  - `location`: `GeoLocation | null`
  - `indian_naqi`: `IndianNaqiResult`
    - `status`: `"valid" | "insufficient_data" | "unavailable"`
    - `classification`: `"measured" | "unavailable"`
    - `aqi`: `integer | null` (`null` when `status != "valid"` or `exceeds_severe_threshold == true`)
    - `category`: `"Good" | "Satisfactory" | "Moderate" | "Poor" | "Very Poor" | "Severe" | null`
    - `exceeds_severe_threshold`: `boolean`
    - `dominant_pollutant`: `string | null`
    - `dominant_pollutants`: `string[]`
    - `valid_pollutant_count`: `integer`
    - `has_required_particulate`: `boolean`
    - `pollutant_results`: map of canonical pollutant key -> `PollutantSubIndexResult`
    - `reason`: `string | null`
    - `methodology_notes`: `string[]`
  - `ground_station_status`, `ground_station_source`, `ground_station_name`, `ground_freshness`
  - `forecast_context`: `ForecastContextSummary` (`pm2_5_ugm3`, `pm10_ugm3`, `model_indices` with `is_indian_naqi: false`, `weather`, `freshness`, `note`)
  - `warnings`: `string[]`
  - `evaluated_at`: UTC ISO-8601 timestamp

---

## 4. Personalized Recommendations Endpoint

### `POST /api/v1/recommendations`

Fetches separated measured/forecast context for the target location and evaluates the deterministic Phase 4 decision engine (`engine_version: "phase4-v1.0.0"`, `rule_catalogue_version: "2026.04.1"`). Uses `POST` so household sensitivity and indoor observation payloads stay out of URL query logs.

- **Request Body (`RecommendationRequest`):**
  - `location` (`string | null`, `1..120` chars) and/or `latitude` (`-90..90`) + `longitude` (`-180..180`) (both coordinates required together if either is supplied; at least one target required).
  - `household` (`HouseholdContextInput`, optional):
    - `occupants_count`: `integer | null` (`1..30`)
    - Tri-state booleans (`true | false | null`): `has_children`, `has_older_adults`, `respiratory_sensitivity`, `has_hepa_purifier`, `has_kitchen_exhaust`, `supports_cross_ventilation`, `outdoor_exercise_planned`, `uses_solid_fuel_or_incense`, `masks_available`
    - `home_type`: `"apartment" | "independent_house" | "shared_housing" | "other" | null`
    - `budget_tier`: `"free" | "low_cost" | "flexible" | null`
    - `commute_mode`: `"car_or_cab" | "two_wheeler" | "public_transit" | "walk_or_cycle" | "work_from_home" | "mixed" | null`
    - `outdoor_window_preference`: `"morning" | "midday" | "evening" | "flexible" | null`
    - `indoor_observations`: list of up to `10` `IndoorObservationInput` objects (`zone_name`, `pm2_5`, `pm10`, `unit`, `classification`, timezone-aware `observed_at`, `is_stale`)
    - `excluded_categories`: list of up to `8` `RecommendationCategory` literals (`"outdoor_activity" | "ventilation_indoor" | "air_purifier" | "source_reduction" | "cooking_cleaning" | "commuting_routines" | "low_cost_protection" | "sustainable_emissions"`)
    - `practical_constraints`: list of up to `10` strings
  - `max_recommendations`: `integer` (`0..20`, default `10`)
  - `include_general_precaution_when_unavailable`: `boolean` (default `true`)
- **Response (`200 OK`, `RecommendationResponse`):**
  - `engine_version`, `rule_catalogue_version`, `location`, `evaluated_at`
  - `evidence`: `EvidenceAssessment` (NAQI status, measured & forecast freshness, `forecast_bundle_freshness_status`, `forecast_pollutant_freshness_status`, `forecast_is_indian_naqi: false`, `indoor_status`, `household_context` tri-state summary, `conflicts`, `limitations`)
  - `recommendations`: ordered `RecommendationItem[]` with `goal_type` (`"exposure_protection" | "emissions_reduction"`), `priority`, `priority_order`, `cost_classification`, `confidence`, `supporting_evidence`, `prioritization` score breakdown, `limitations`, `prerequisites`
  - `exposure_protection_count`, `emissions_reduction_count`
  - `suppressed_rules`: `SuppressedRuleNote[]`
  - `empty_reason`: `string | null`
  - `safety_disclaimers`: `string[]`

---

## 5. Household Persistence Endpoints (Phase 5)

> **Production Restriction (Fail-Closed):** All `/api/v1/household/*` routes are **omitted from routing (`404`)** when `AIRA_ENV="production"` (`include_household=False` in `create_app()`), and `_require_non_production_household_access` returns `503` (`household_disabled_in_production`) unless `AIRA_ENV` is `"development"` or `"test"`. Setting `AIRA_ENABLE_UNAUTHENTICATED_HOUSEHOLD_API=true` in `production` fails startup validation.

All create/patch schemas use `ConfigDict(extra="forbid")`.

| Method & Path | Query / Body | Response | Notes |
|---|---|---|---|
| `POST /api/v1/household/profiles` | Body: `HouseholdCreateRequest` | `201 Created` (`HouseholdProfileResponse`) | Stores tri-state booleans, tags, preferences |
| `GET /api/v1/household/profiles` | `limit` (`1..100`, default `50`), `offset` (`>=0`, default `0`) | `200 OK` (`HouseholdProfileResponse[]`) | Ordered `created_at` DESC, `id` ASC |
| `GET /api/v1/household/profiles/{household_id}` | Path: `household_id` | `200 OK` (`HouseholdProfileResponse`) / `404 household_not_found` | Eager-loads `members` and `indoor_observations` |
| `PATCH /api/v1/household/profiles/{household_id}` | Body: `HouseholdPatchRequest` | `200 OK` (`HouseholdProfileResponse`) / `404` / `422` | Updates only `model_fields_set`; rejects `null` on non-nullable lists/booleans |
| `DELETE /api/v1/household/profiles/{household_id}` | Path: `household_id` | `204 No Content` / `404` | Cascades delete to `members` & `indoor_observations` |
| `POST /api/v1/household/profiles/{household_id}/members` | Body: `HouseholdMemberCreateRequest` (`display_name`, `role_group`: `"adult" \| "child" \| "older_adult"`, `sensitivity_level`: `"standard" \| "moderate" \| "high"`, `sensitivity_tags`) | `201 Created` (`HouseholdMemberResponse`) / `404` | Non-clinical sensitivity summary only |
| `DELETE /api/v1/household/profiles/{household_id}/members/{member_id}` | Path IDs | `204 No Content` / `404` (`household_not_found` or `member_not_found`) | Removes member from household |
| `POST /api/v1/household/profiles/{household_id}/indoor-observations` | Body: `IndoorObservationCreateRequest` (`zone_name`, `pm2_5` `0..5000`, `pm10` `0..5000`, `unit`, `classification`, tz-aware `observed_at`, `is_stale`) | `201 Created` (`IndoorObservationResponse`) / `404` | Stores room-level reading with provenance |
| `GET /api/v1/household/profiles/{household_id}/indoor-observations` | `limit` (`1..100`, default `50`), `offset` (`>=0`, default `0`) | `200 OK` (`IndoorObservationResponse[]`) / `404` | Ordered `observed_at` DESC (nulls last), `created_at` DESC |
| `DELETE /api/v1/household/profiles/{household_id}/indoor-observations/{observation_id}` | Path IDs | `204 No Content` / `404` (`household_not_found` or `observation_not_found`) | Removes room observation |

Every `HouseholdProfileResponse` carries `schema_version: "phase5-v1"`, `ownership_notice`, and `privacy_notice`.

---

## 6. Ask Aira Assistant Endpoint (Phase 6)

### `POST /api/v1/assistant/ask`

Computes Phase 3 NAQI and Phase 4 recommendations on the backend and returns a grounded explanation via Google Gemini Interactions API v1 or automatic deterministic fallback.

> **Production & Unconfigured Runtime Restriction (Fail-Closed):**
> - `_require_production_assistant_access()` fails closed with `503` (`assistant_disabled_in_production`) whenever `app.state.settings` is absent (`settings is None`) or `AIRA_ENV` is not in `("development", "test")` (matching `household.py` and `impact.py`), except when `AIRA_ENV="production"` explicitly configures `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`.
> - When `AIRA_ENV="production"` and `AIRA_GEMINI_PUBLIC_ACCESS_MODE="disabled"` (the default), requests fail closed with `503` (`assistant_disabled_in_production`) and zero Gemini calls.
> - When `AIRA_ENV="production"` and `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`, requests must include `X-Aira-Gateway-Token` matching `AIRA_ASSISTANT_GATEWAY_TOKEN` (>=16 chars, constant-time `hmac.compare_digest`); invalid/missing tokens return `403` (`assistant_gateway_auth_required`).

- **Request Body (`AskAiraRequest`):**
  - `query` (`string`, `1..500` chars, stripped)
  - `location` (`string | null`, `1..120` chars) and/or `latitude` (`-90..90`) + `longitude` (`-180..180`)
  - `household_summary` (`string | null`, max `200` chars)
  - `household_context` (`HouseholdContextInput | null`, optional)
  - `history` (`ConversationTurn[]`, max `6` turns; each turn has `sender: "user" | "aira"` and `text: 1..400` chars)
- **Response (`200 OK`, `AskAiraResponse`):**
  - `answer`: `string`
  - `secondary_note`: `string | null`
  - `source_attribution`: `string`
  - `mode`: `"gemini_grounded" | "deterministic_fallback"`
  - `fallback_reason`: `string | null`
  - `model_used`: `string | null`
  - `authoritative_naqi`: `IndianNaqiResult`
  - `authoritative_recommendations`: `RecommendationItem[]`
  - `cards`: up to 3 `AssistantActionCard` items (`id`, `eyebrow`, `badge`, `title`, `description`, `footer_left`, `tone`: `"secondary" | "tertiary"`, `action_kind`: `"park-alert" | "purifier-boost" | "info"`, `recommendation_id`)
  - `safety_disclaimers`: `string[]`
  - `generated_at`: UTC ISO-8601 timestamp

---

## 7. Impact Tracking Endpoints (Phase 7 — Frozen Contract `phase7-v1`)

> **Production Restriction (Fail-Closed):** All `/api/v1/impact/*` routes are **omitted from routing (`404`)** when `AIRA_ENV="production"` (`include_impact=False` in `create_app()`), and `_require_non_production_impact_access` returns `503` (`impact_disabled_in_production`) unless `AIRA_ENV` is `"development"` or `"test"`. Setting `AIRA_ENABLE_UNAUTHENTICATED_IMPACT_API=true` in `production` fails startup validation.

The authoritative frozen Phase 7 contract is also documented in [backend/docs/phase7_impact_api_contract.md](../backend/docs/phase7_impact_api_contract.md).

### `POST /api/v1/impact/events`

Records a user-confirmed completed clean-air or commute action receipt (`ConfigDict(extra="forbid")`).

- **Key Request Rules (`ImpactEventCreateRequest`):**
  - `confirmed_completed`: literal `true` (anything else fails with `422`).
  - `event_type`: `"indoor_source_control" | "clean_window_shift" | "mask_or_route_protection" | "commute_mode_shift" | "idling_avoidance"`.
  - `action_domain`: optional `"exposure_protection" | "emissions_reduction"` (derived from `event_type` if omitted; mismatch returns `422`).
  - `occurred_at`: timezone-aware ISO-8601 timestamp (`422` if naive).
  - `timezone`: valid IANA timezone (`1..64` chars, default `"Asia/Kolkata"`).
  - `household_id`: optional 36-char UUID (`404 household_not_found` if nonexistent).
  - `idempotency_key`: optional `8..128` chars matching `^[A-Za-z0-9._:-]{8,128}$`.
  - `client_context_tag`: optional `"recommendation_card" | "quick_log" | "commute_check" | "morning_routine" | "evening_routine" | "high_aqi_alert"`.
  - Event-specific required/forbidden fields:
    - `indoor_source_control`: requires `indoor_action_kind`; optional `duration_minutes` (`1..1440`); forbids all other event fields.
    - `clean_window_shift`: requires `window_shift_kind` and `shifted_minutes` (`5..720`); forbids all other event fields (including `duration_minutes`).
    - `mask_or_route_protection`: requires `protection_measure`; optional `duration_minutes` (`1..1440`); forbids all other event fields.
    - `commute_mode_shift`: requires `replacement_mode`; optional `displaced_mode` (default `"unspecified"`) and `distance_km` (`> 0` and `<= 500`, finite); forbids all other event fields.
    - `idling_avoidance`: requires `idling_context`; optional `displaced_mode` (default `"unspecified"`) and `duration_minutes` (`1..1440`); forbids all other event fields.
- **Status Codes:**
  - `201 Created`: New receipt (`idempotent_replay: false`).
  - `200 OK`: Idempotent replay matching existing `idempotency_key` + SHA-256 fingerprint (`idempotent_replay: true`).
  - `404 Not Found` (`household_not_found`), `409 Conflict` (`impact_idempotency_conflict`), `422 Unprocessable Content` (`validation_error`), `503 Service Unavailable` (`impact_disabled_in_production`).

### `GET /api/v1/impact/receipts`

Returns confirmed action receipts filtered by a timezone-aligned period and separated domain totals (`ImpactReceiptsListResponse`).

- **Query Parameters:**
  - `period`: `"today" | "week" | "all"` (default `"week"`).
  - `tz`: valid IANA timezone (default `"Asia/Kolkata"`).
  - `as_of`: optional timezone-aware ISO-8601 timestamp (default current UTC; naive returns `422`).
  - `household_id`: optional UUID filter.
  - `limit`: `1..200` (default `50`); `offset`: `>= 0` (default `0`).
- **Response (`200 OK`):** Includes `schema_version: "phase7-v1"`, `window_start_local_date`, `window_end_local_date`, `total_matching_items`, `items`, separated `totals` (`exposure_protection_count`, `emissions_reduction_count`, `hours_shifted`, `quantified_emissions_events_count`, `unquantified_events_count`, `unquantified_emissions_events_count`, `quantified_avoided_emissions_kg_co2` which is `null` when `quantified_emissions_events_count == 0`), `claim_guardrails`, `ownership_notice`, and `privacy_notice`.

### `GET /api/v1/impact/rhythm`

Returns consecutive timezone-aligned local calendar day buckets ending on `as_of` local date (oldest to newest, zero-filled for empty days) plus period totals (`ImpactRhythmResponse`).

- **Query Parameters:**
  - `days`: `1..30` (default `7`).
  - `tz`: valid IANA timezone (default `"Asia/Kolkata"`).
  - `as_of`: optional timezone-aware ISO-8601 timestamp.
  - `household_id`: optional UUID filter.

### `DELETE /api/v1/impact/events/{event_id}`

Deletes a confirmed action receipt by UUID.

- **Status Codes:** `204 No Content`, `404 Not Found` (`impact_event_not_found`), `503 Service Unavailable` (`impact_disabled_in_production`).
