# Aira — Clean Air Intelligence Companion

A calm, botanical-minimalist web companion that helps households interpret local air quality data and plan practical daily adjustments across home, commute, and outdoor activity windows.

> **Release Readiness Status:** Aira now includes **Stage 1A (PostgreSQL 16+ / Alembic / Redis distributed rate limiting / CI)** and **Stage 1B (multi-user email+password authentication, rotating refresh sessions, and per-user `owner_user_id` isolation)**. Authenticated routes fail closed (`404`/`503`) in `AIRA_ENV="production"` unless `AIRA_JWT_SECRET` (`>=32` chars) is configured, and Ask Aira also defaults to `AIRA_GEMINI_PUBLIC_ACCESS_MODE="disabled"` (`503`) in production. **Aira is still NOT ready for public commercial launch** until transactional email delivery SaaS, commercial external-data licensing (Open-Meteo/OpenAQ/`data.gov.in`), managed Postgres PITR backups, secret rotation, and privacy/legal readiness are completed. See [docs/release_readiness.md](docs/release_readiness.md).

## Documentation Map

- [docs/architecture.md](docs/architecture.md) — End-to-end frontend/backend architecture, Stage 1A/1B auth & ownership boundaries, caching, migrations, Phase 2–7 engines, and demo-only boundaries.
- [docs/database_migrations.md](docs/database_migrations.md) — Alembic migration workflow, safe startup migration serialization (`pg_advisory_xact_lock`), PostgreSQL 16+ vs. SQLite compatibility, and legacy unowned-row quarantine policy.
- [docs/api_reference.md](docs/api_reference.md) — Complete `/api/v1/*` endpoint reference (including `/api/v1/auth/*`), schemas, error envelopes, and production fail-closed behavior.
- [docs/release_readiness.md](docs/release_readiness.md) — Environment variables, secret-handling rules, Render Blueprint deployment guide ([render.yaml](render.yaml)), Stage 1B security test matrix, commercial safeguards, and < 10 MB repository budget policy.
- [backend/docs/phase7_impact_api_contract.md](backend/docs/phase7_impact_api_contract.md) — Frozen Phase 7 (`phase7-v1`) Impact Tracking API contract and emission-factor tables.

## Ubuntu / Linux Setup & Development Workflows

### Prerequisites

- **Python:** 3.12+ (`python3-venv`, `pip`)
- **Node.js & npm:** Node.js 20+ / 22+ and `npm`

### 1. Environment Configuration

Copy `.env.example` to `.env` when configuring local overrides:

```bash
cp .env.example .env
```

Key environment variables (full reference in [docs/release_readiness.md](docs/release_readiness.md)):

- **Backend (`backend/app/core/config.py`, prefix `AIRA_`):** `AIRA_ENV` (`development` | `test` | `production`), `AIRA_LOG_LEVEL`, `AIRA_CORS_ORIGINS` (never `*`), `AIRA_DATABASE_URL` (default `sqlite:///./data/aira.db`), `AIRA_REDIS_URL`, `AIRA_DISTRIBUTED_RATE_LIMIT_ENABLED`, `AIRA_RATE_LIMIT_BACKEND`, Stage 1B auth & quota settings (`AIRA_JWT_SECRET`, `AIRA_ACCESS_TOKEN_TTL_MINUTES`, `AIRA_REFRESH_TOKEN_TTL_DAYS`, `AIRA_AUTH_COOKIE_SECURE`, `AIRA_REQUIRE_VERIFIED_EMAIL_FOR_WRITES`, `AIRA_LOGIN_MAX_FAILED_ATTEMPTS`, `AIRA_LOGIN_LOCKOUT_MINUTES`, `AIRA_AUTH_RATE_LIMIT_PER_MINUTE`, `AIRA_ASSISTANT_USER_RATE_LIMIT_PER_MINUTE`, `AIRA_ASSISTANT_USER_DAILY_QUOTA`), `AIRA_PROVIDER_TIMEOUT_SECONDS`, `AIRA_GEOCODE_CACHE_TTL_SECONDS`, `AIRA_OBSERVATION_CACHE_TTL_SECONDS`, `AIRA_FORECAST_CACHE_TTL_SECONDS`, `AIRA_OBSERVATION_STALE_MINUTES`, `AIRA_FORECAST_STALE_MINUTES`, `AIRA_INDOOR_OBSERVATION_STALE_MINUTES`, `AIRA_INDOOR_FUTURE_CLOCK_SKEW_MINUTES`, `AIRA_ENABLE_UNAUTHENTICATED_HOUSEHOLD_API`, `AIRA_ENABLE_UNAUTHENTICATED_IMPACT_API`, `AIRA_GEMINI_MODEL`, `AIRA_GEMINI_TIMEOUT_SECONDS`, `AIRA_GEMINI_MAX_OUTPUT_TOKENS`, `AIRA_GEMINI_PUBLIC_ACCESS_MODE`, `AIRA_ASSISTANT_GATEWAY_TOKEN`.
- **Server-only provider keys (unprefixed aliases):** `DATA_GOV_IN_API_KEY`, `OPENAQ_API_KEY`, `GEMINI_API_KEY`.
- **Frontend (`src/services/apiClient.ts`):** `VITE_API_BASE_URL` (default `http://localhost:8000`), `VITE_AIRA_DATA_MODE` (`live` | `demo`, default `live`).
- **Secret handling:** Never put `AIRA_JWT_SECRET`, `GEMINI_API_KEY`, `DATA_GOV_IN_API_KEY`, `OPENAQ_API_KEY`, or `AIRA_ASSISTANT_GATEWAY_TOKEN` in `src/` or any `VITE_*` variable. `.env.example` defaults `GEMINI_API_KEY=""` so unconfigured local runs safely enter `deterministic_fallback` without rejected live Gemini API calls.

### 2. Backend (Python + FastAPI + Alembic)

In `development`/`test`, SQLite tables and migrations are initialized automatically during FastAPI lifespan startup (`init_db()`), or manually with Alembic (`cd backend && alembic upgrade head`). In `production`, `init_db()` is intentionally skipped and `alembic upgrade head` must run against PostgreSQL 16+ prior to starting workers (see [docs/database_migrations.md](docs/database_migrations.md)).

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Multi-service local container stack (`postgres:16-alpine`, `redis:7-alpine`, `alembic upgrade head` init, backend API):

```bash
docker compose up --build
```

Run backend tests:

```bash
cd backend
source .venv/bin/activate
pytest
```

### 3. Frontend (React 19 + Vite + Tailwind CSS + D3)

```bash
npm install
npm run dev
```

Frontend lint, tests, and production build:

```bash
npm run lint
./node_modules/.bin/tsx --test src/services/__tests__/*.test.ts
npm run build
```

## Architecture & Phase Summary

#### Phase 1 System Endpoints
- `GET /api/v1/health` — Process liveness check.
- `GET /api/v1/ready` — Readiness check verifying SQLite connectivity (`SELECT 1`).

#### Phase 2 Environmental Data Integration
- `GET /api/v1/environmental/snapshot?location=...` (or `latitude` & `longitude`) — Returns raw-normalized ground-station observations and model forecasts with explicit source attribution, original units, timestamps, freshness flags, and unavailability warnings.
- **Model Forecasts (`forecast`):** Open-Meteo Geocoding, Air Quality (CAMS: PM2.5, PM10, NO₂, O₃, SO₂, CO, EAQI, US AQI), and Weather (temperature, humidity, 10m wind, boundary-layer height). Keyless; explicitly marked `is_indian_naqi: false` and never labeled as CPCB observations.
- **Ground Observations (`measured`):** Official Indian CPCB real-time feed via `data.gov.in` resource `3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69` (requires `DATA_GOV_IN_API_KEY`), with OpenAQ v3 radius lookup fallback (requires `OPENAQ_API_KEY`, preserving provider & license attribution). Unknown units are preserved explicitly as `unknown`, individual pollutant staleness is tracked separately, and absent/failed feeds report `unconfigured` or `unavailable` without forecast substitution.

#### Phase 3 Indian AQI Interpretation Engine
- `GET /api/v1/air-quality/interpretation?location=...` — Evaluates measured station observations with the deterministic CPCB NAQI engine (`PM2.5`, `PM10`, `NO2`, `SO2`, `CO`, `O3`, `NH3`, `Pb`), failing closed unless `is_stale=false`, `coverage_verified=true`, exact units (`mg/m³` for CO, `µg/m³` otherwise), 24h vs. 8h (`CO`/`O3`) averaging periods, >=16h data coverage, and >=3 valid pollutants including `PM2.5` or `PM10` are established.
- **Citing inspected CPCB primary sources & engineering interpretations:**
  - *Primary CPCB sources inspected directly:* Original CPCB National Air Quality Index Final Report ([FINAL-REPORT_AQI_.pdf](https://www.cpcb.gov.in/displaypdf.php?id=bmF0aW9uYWwtYWlyLXF1YWxpdHktaW5kZXgvRklOQUwtUkVQT1JUX0FRSV8ucGRm): Section 3.3.4 pp. 30–32 & Table 3.11 p. 35 for breakpoints and the O₃ `*One hourly monitoring (for mathematical calculation only)` footnote; Section 3.5 p. 37 for `Ip = [{(I_HI - I_LO)/(B_HI - B_LO)} * (Cp - B_LO)] + I_LO` and `"subtract one from ILO, if ILO is greater than 50"`; Section 3.7 p. 44 for >=3 pollutants and minimum 16-hour sub-index data coverage) alongside CPCB's spreadsheet calculator (`https://app.cpcbccr.com/ccr_docs/AQI-Calculator.xlsx`).
  - *Sub-index formula reconciliation:* `AQI-Calculator.xlsx` (`ROUND(((I_Hi - I_Lo)/(BP_Hi - BP_Lo)) * (Cp - BP_Lo) + I_Lo, 0)` on discrete stepped bounds without subtracting 1) yields `PM2.5`: `31 -> 51`, `34 -> 56` (`56.07`), `45 -> 75` (`74.66`), `58 -> 97` (`96.62`), `60 -> 100`. In contrast, literal Section 3.5 `I_LO - 1` (`50..100` over `31..60`) yields `31 -> 50`, `34 -> 55`, `45 -> 74`; continuous prior-category anchors `(30, 50)` yield `34 -> 57`, `45 -> 75`, `60 -> 100` but `31 -> 52`; stepped bounds with `ceil` give `51, 57, 75, 100` but contradict `ROUND(..., 0)` in the workbook; and CPCB's September 2016 bulletin lists `31 -> 51`, `34 -> 57`, `45 -> 75`, `60 -> 100`. No single linear formula with `ROUND_HALF_UP` yields all four 2016 examples simultaneously. Aira retains the executable `AQI-Calculator.xlsx` formula and labels it explicitly as an **engineering interpretation** rather than claiming unambiguous equivalence across every CPCB publication.
  - *Concentration truncation ($C_p$):* Neither CPCB Final Report (Sections 2.2.1 / 3.5) nor `AQI-Calculator.xlsx` specifies `TRUNC`/`ROUNDDOWN`, which causes un-truncated values such as `PM2.5 = 30.999`, `CO = 1.099`, or `Pb = 0.599` to overshoot Band 1 (`0–50`) or fall into stepped table gaps under `MATCH`. Aira applies and documents breakpoint-precision truncation toward zero—integer (`0` decimals) for `PM2.5`, `PM10`, `NO2`, `SO2`, `O3`, `NH3`, and `0.1` (`1` decimal) for `CO` and `Pb`—as an explicit engineering assumption.
  - *Ozone 1-hour fallback, timezone validation, & conservative 16-hour safeguard:* All timestamps (`observed_at`, `window_start`, `window_end`) must be timezone-aware (naive datetimes fail closed with `invalid_timestamp`; explicit offsets such as `+05:30` are preserved). When truncated 8-hour `O3 > 208 µg/m³` (Table 3.11 footnote `*One hourly monitoring`), scoring switches to a paired same-station 1-hour `O3` reading with `is_stale=false`, `coverage_verified=true`, and window compatibility preferring explicit `[window_start, window_end]` metadata over the fallback `[T-8h, T+1h]` engineering pairing assumption. Because Final Report Sections 3.3.4, Table 3.11, and 3.7 (`"a minimum of 16 hours' data is considered necessary for calculating subindex"`) do not conclusively exempt the 1-hour O₃ fallback from day-level coverage requirements, Aira retains `16–24` valid hours on the 1-hour fallback as an explicitly documented **conservative engineering safeguard**.
- **Severe boundary convention & live-source limitations:**
  - *Severe (`>BP_400`, e.g. `PM2.5 > 250`):* Published CPCB summary tables end Very Poor at `BP_400` (`250`, `430`, `400`, `748`, `34.0`, `1600`, `1800`, `3.5`) and list Severe as open-ended (`250+`, etc.), whereas `AQI-Calculator.xlsx` starts Band 6 at `251`/`431` with workbook-specific upper bounds and no `>500` cap. Aira treats `Cp <= BP_400` as Very Poor (`<=400`) and `Cp > BP_400` as Severe, retaining measured concentration and `category: "Severe"` (`exceeds_severe_threshold: true`) while withholding an unverified numeric score (`aqi: null`).
  - *Live adapter limitation:* Single-timestamp `data.gov.in` (`pollutant_avg` + `last_update`) and OpenAQ `/latest` feeds do not expose hourly sample counts, averaging periods, or 1-hour O3 fallback series; accordingly, the live API reports `insufficient_data` rather than computing an unverified NAQI or substituting Open-Meteo forecasts.

#### Phase 4 Personalized Decision Engine
- `POST /api/v1/recommendations` — Accepts a target location (`location` or `latitude`+`longitude`) and optional `household` context (practical capabilities, non-diagnostic sensitivity preferences, commute mode, budget tier, room-level indoor observations, and category exclusions; sent via POST body rather than query parameters to keep household context out of URL logs).
- **Pure deterministic engine (`engine_version: phase4-v1.0.0`, `rule_catalogue_version: 2026.04.1`):** Evaluates verified Indian NAQI, fresh ground-station readings, Open-Meteo forecast/weather signals, and voluntary household inputs with no LLM calls or database persistence.
- **Safety & transparency:** Separates `exposure_protection` from `emissions_reduction`, preserves `unknown` (`None`) vs. explicitly `false` household fields, distinguishes `forecast_bundle_freshness_status` from `forecast_pollutant_freshness_status` with stale-bundle precedence (any stale bundle excludes all contained forecast pollutants even if individual flags are `false`), enforces finite non-negative values and `is_stale=false` on both current and hourly forecast pollutants, validates user-provided indoor observations by timestamp age (`60`-minute conservative max age and `5`-minute future clock-skew allowance relative to `evaluated_at`, treating `is_stale=true` as an extra exclusion signal rather than trusting `is_stale=false`), detects measured vs. forecast and indoor vs. outdoor conflicts, resolves mutually exclusive rules deterministically via priority tiers (`critical`/`high`/`medium`/`low`), qualitative confidence (`high`/`medium`/`low`), and lexicographic rule ID tie-breaking, and logs suppressed rules.

#### Phase 5 Household Data & Persistence
- `POST/GET /api/v1/household/profiles`, `GET/PATCH/DELETE /api/v1/household/profiles/{household_id}`, member sub-endpoints (`POST/DELETE .../members`), and indoor observation sub-endpoints (`POST/GET/DELETE .../indoor-observations`).
- **SQLite / SQLAlchemy persistence (`schema_migrations` version `2026.05.1`):** Stores minimized household profiles, non-clinical member sensitivity roles, and room-level indoor observations with foreign-key `ON DELETE CASCADE`, `UTCDateTime` normalization, tri-state `NULL`/`False`/`True` capability preservation, `extra="forbid"` rejection of medical diagnoses, and `to_decision_engine_household()` adapting persisted records cleanly into Phase 4 without adding DB coupling to the decision engine.
- **Privacy & access-control boundary (fail-closed in production):** Sensitive household fields, member names, and room observations are excluded from HTTP query strings and application logs. In `production` (`AIRA_ENV="production"`), unauthenticated household CRUD endpoints are **disabled and omitted from routing** (`404`/`503`), and setting `AIRA_ENABLE_UNAUTHENTICATED_HOUSEHOLD_API=true` fails startup validation—because public production deployment requires a full authenticated ownership layer before household profiles can be exposed.

#### Phase 6 Gemini AI Integration
- `POST /api/v1/assistant/ask` — Server-side conversational explanation endpoint backed by Google Gemini Interactions API v1 (`POST https://generativelanguage.googleapis.com/v1/interactions`, default `model: "gemini-4-hydrogen"`, `store: false`, `response_format: {"type": "text", "mime_type": "application/json", "schema": ...}`, `x-goog-api-key` header configured via `GEMINI_API_KEY`).
- **Strict safety & DB separation:** Accepts location + optional sanitized `household_summary`/`household_context` without querying Phase 5 DB tables directly. Phase 3 Indian NAQI and Phase 4 deterministic recommendations remain authoritative; Gemini only explains verified context and cannot invent readings, override safety/rankings, prescribe medical advice, or claim individual habits lower neighborhood ambient AQI.
- **Production cost-abuse protection & remaining deployment requirements:** In `production` (`AIRA_ENV="production"`), `AIRA_GEMINI_PUBLIC_ACCESS_MODE` defaults to `"disabled"` so anonymous `/api/v1/assistant/ask` requests fail closed (`503`) with zero live Gemini spend. Public production deployment still requires an authenticated user-session layer and distributed API gateway/edge rate limiting & spend quotas in front of the service (when `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`, `AIRA_ASSISTANT_GATEWAY_TOKEN` >=16 chars must be configured and verified via `X-Aira-Gateway-Token`). Aira intentionally does not substitute an in-memory single-process rate limiter as production protection.
- **Guardrails & deterministic fallback:** Delimits untrusted `query`/`history` against prompt injection, scrubs sensitive inputs and API keys from logs, validates structured JSON outputs with Pydantic + anti-hallucination checks, and automatically falls back (`mode: "deterministic_fallback"`) when `GEMINI_API_KEY` is missing or the provider times out, rate-limits, errors, or fails validation.

#### Phase 7 Impact Tracking
- `POST /api/v1/impact/events`, `GET /api/v1/impact/receipts?period=today|week|all&tz=...`, `GET /api/v1/impact/rhythm?days=7&tz=...`, and `DELETE /api/v1/impact/events/{event_id}` — Persists and aggregates explicitly confirmed household clean-air actions (`schema_migrations` version `2026.07.1`, additive alongside `2026.05.1`; full contract in [backend/docs/phase7_impact_api_contract.md](backend/docs/phase7_impact_api_contract.md)).
- **Methodological & evidence safeguards (`method_version: phase7-v1.0.0`):** Requires literal `confirmed_completed: true` with strict `extra="forbid"` allowlisted inputs, optional idempotency key deduplication (`409` on altered replay), valid IANA timezone day/week bucketing, and zero LLM involvement. Strictly separates `exposure_protection` actions (`indoor_source_control`, `clean_window_shift`, `mask_or_route_protection`) from `emissions_reduction` actions (`commute_mode_shift`, `idling_avoidance`) and never combines them into a single synthetic score or claims personal PM2.5 dose reductions or neighborhood AQI improvements.
- **Verified Indian GHG Program factors & unquantified honesty:** Quantifies replaced motor trips (`walk`, `cycle` at `0.0 kg CO₂/km`; `suburban_rail` at `0.007976 kg CO₂/pax-km` from WRI India / CII / TERI *India Specific Rail Transport Emission Factors v1.0*) against WRI India *India Specific Road Transport Emission Factors v1.0 (2015)* vehicle factors (`kg CO₂/km`, tailpipe CO₂ boundary only). Explicitly rejects unverified mock defaults (`0.19` and `0.04 kg CO₂e/km`) and records `metro_mrts`, `bus_city`, `carpool`, `idling_avoidance`, and missing-distance/vehicle shifts as confirmed **`unquantified`** receipts (`avoided_emissions_kg_co2: null`).
- **Production access boundary (fail-closed):** Follows Phase 5's unauthenticated ownership policy—omitted from production routing (`404`), blocked at router level (`503 impact_disabled_in_production`), and startup-rejected if `AIRA_ENABLE_UNAUTHENTICATED_IMPACT_API=true` in `production`.

#### Phase 8 Frontend / Backend Integration & Phase 9 Hardening
- **Typed API client & strict `live` vs `demo` separation:** Integrates React screens with `/api/v1/environmental/snapshot`, `/api/v1/air-quality/interpretation`, `/api/v1/recommendations`, `/api/v1/household/*`, `/api/v1/assistant/ask`, and the frozen `/api/v1/impact/*` contract via `VITE_API_BASE_URL` (default `http://localhost:8000`) and a clean `Live` / `Demo` switcher (`VITE_AIRA_DATA_MODE` / UI toggle).
- **Zero silent mock fallbacks & provenance fidelity:** In `live` mode, network errors, `insufficient_data` Indian CPCB NAQI states, `stale` feeds, and `production`-disabled (`404`/`503`) endpoints surface explicit UI states instead of silently falling back to sample figures. Open-Meteo forecasts (`is_indian_naqi: false`), raw ground pollutants, tri-state `true`/`false`/`null` household settings, `gemini_grounded` vs `deterministic_fallback` assistant responses, and simulated demo-only surfaces (routine comparison templates, simulated sensor nodes, and community circle stats) remain clearly distinguished, with zero secrets exposed in browser bundles.
- **Hardening & concurrency safety (Phase 9):** `assistant.py` fails closed (`503 assistant_disabled_in_production`) whenever `app.state.settings` is missing or `env` is outside `("development", "test")`; `AiraContext` guards live fetches with monotonic request sequence counters invalidated on `dataMode` switches and auth user changes; `readStorageSafe()` validates `localStorage` JSON shapes before hydration.

#### Production Foundation (Stage 1A + Stage 1B)
- **Stage 1A (Infrastructure Foundation):** PostgreSQL 16+ compatibility (`confirmed_completed IS TRUE`, connection pool tuning `pool_size=10`, `max_overflow=20`, `pool_recycle=1800`), Alembic revisions (`backend/alembic/versions/20260507_0001` baseline), `production` lifespan skipping `create_all()`, `RedisRateLimiter` (`AIRA_REDIS_URL`) with production rejection of memory rate limiting, `docker-compose.yml` + `backend/Dockerfile`, and 5-job GitHub Actions CI (`PostgreSQL 16 + Redis 7`, `SQLite`, `Frontend`, `Dependency & Secret Audits`, and `Mandatory Chrome Browser E2E`).
- **Stage 1B (Authentication & Per-User Ownership):** `/api/v1/auth/*` endpoints with Argon2id hashing (`pwdlib`), short-lived HS256 `Bearer` access tokens (`PyJWT`, held strictly in frontend memory) + rotating SHA-256 `HttpOnly` refresh cookies (`family_id` reuse revocation) + double-submit `X-CSRF-Token` / `Origin` checks, account lockout, brute-force rate limiting, Alembic revision `20261128_0002` (`users`, `auth_sessions`, `auth_verification_tokens`, `owner_user_id` scoping with non-disclosing `404` on cross-owner access and quarantined `owner_user_id=NULL` legacy rows), per-user Ask Aira minute/daily quotas (`429`), and frontend `AuthContext` + `AuthAccountPanel` integration.

## Implemented Screens

- **Today (`today`)** — Household air briefing, station switcher, AQI/PM2.5 forecast chart, priority recommendations, family member cards, Ask Aira quick entry, and printable/downloadable family report.
- **Onboarding (`onboarding`)** — 4-step household setup wizard (Location, Household & Sensitivities, Daily Routine, Equipment & Budget) persisted to local storage and synced to `/api/v1/household/profiles` in Live mode.
- **Routine Radar (`routine-radar`)** — 24-hour trajectory chart, Original vs. Suggested routine comparison, cleanest outdoor windows, practical swaps, and trade-offs explainer.
- **Indoor Air Coach (`indoor-air-coach`)** — Multi-room zone cards distinguishing `Measured`, `Estimated`, and `Unavailable` nodes, persisted room-reading logger, 24-hour indoor/outdoor chart, botanical realism card, priority actions, and Free / Low-cost / Equipment-based habits.
- **Impact Receipts (`impact-receipts`)** — Weekly rhythm visualization, confirmed-action logger (`impactForm.ts`), filterable action receipts with expandable calculation assumptions and WRI India factor provenance, and environmental transparency notes.
- **Neighbourhood Circle (`neighbourhood-circle`)** — Demo/simulation-only aggregate collective goals, community clean-air challenges, and micro-action pledges.
- **Ask Aira (`ask-aira`)** — Conversational guidance stream with embedded action cards, suggested prompts, live indoor/outdoor context, and error recovery.
- **Profile & Settings (`settings-profile`)** — Household member and schedule management, tri-state capability toggles, location preferences, notification controls, data source sync status, privacy toggles, and onboarding re-entry.

## Architecture & Service Layer

All data access and conversational AI calls go through typed service abstractions in `src/services/airaService.ts` (`airQualityService`, `routineService`, `indoorCoachService`, `impactService`, `communityService`, `householdService`, `assistantService`), backed in `live` mode by `src/services/apiClient.ts`, `src/services/adapters.ts`, `src/services/impactForm.ts`, and `src/context/AiraContext.tsx` against FastAPI `/api/v1/*` endpoints without storing secrets in frontend code.

## Demo Data & Transparency Notes

- Station readings, hourly forecasts, indoor telemetry, and community metrics in **Demo Mode** use demonstration sample data clearly labeled as `Sample` or `Demo`.
- Unsupported backend capabilities (preset `RoutineRadarPage` schedule comparison templates, simulated room hardware nodes / Pair / Boost in `IndoorAirCoachPage` & `TodayPage`, and `NeighbourhoodCirclePage` counts/pledges) remain explicitly marked as demonstration/simulation data even when **Live Mode** is active.
- Live Impact Receipts expose confirmed-action formulas, Indian GHG Program emission-factor provenance, and explicit `unquantified` states (rejecting illustrative mock defaults such as `0.19`/`0.04 kg CO₂e/km`).
- Individual habits protect indoor breathing zones and support sustainable routines; they do not directly lower neighborhood-wide AQI readings.
