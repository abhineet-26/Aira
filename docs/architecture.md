# Aira Architecture & Data Flow

This document describes the end-to-end architecture, data provenance boundaries, deterministic engines, persistence model, and AI guardrails implemented in the Aira Clean Air Intelligence Companion repository.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
    User["Browser UI (React 19 + Vite)"] -->|Live Mode HTTP/JSON| API["FastAPI Backend (/api/v1)"]
    User -->|Demo Mode| Mock["Local Sample Fixtures (src/data/mockData.ts)"]

    API --> EnvSvc["EnvironmentalDataService + TTLCache"]
    EnvSvc --> OMGeo["Open-Meteo Geocoding"]
    EnvSvc --> OMFc["Open-Meteo CAMS Air Quality & Weather"]
    EnvSvc --> CPCB["data.gov.in CPCB Feed"]
    EnvSvc --> OAQ["OpenAQ v3 Fallback"]

    API --> Auth["Stage 1B Auth & Ownership Service"]
    API --> Rate["Stage 1A Redis / FailClosed Rate Limiter"]
    API --> NAQI["Phase 3 Indian NAQI Engine"]
    API --> Dec["Phase 4 Deterministic Decision Engine"]
    API --> HH["Phase 5 Household Service (owner_user_id)"]
    API --> Imp["Phase 7 Impact Service (owner_user_id)"]
    API --> Asst["Phase 6 Assistant Service (per-user quotas)"]

    Asst -->|Optional Server-Side Call| Gemini["Gemini Interactions API v1"]
    Auth --> DB[("PostgreSQL 16+ / Dev SQLite")]
    HH --> DB
    Imp --> DB
    Rate --> Redis[("Redis 7")]
```

### Core Architectural Invariants

1. **Strict `measured` vs. `forecast` vs. `estimate` vs. `unavailable` separation:** Model forecasts (Open-Meteo CAMS / European AQI / US AQI) carry `is_indian_naqi: false` and never enter Indian CPCB NAQI calculations or masquerade as CPCB ground observations.
2. **Strict `live` vs. `demo` separation:** In `live` mode, frontend services query FastAPI endpoints with zero silent fallback to sample fixtures. Demo-only surfaces remain explicitly labeled as demonstration/simulation data even when `live` mode is active.
3. **Deterministic core:** Official Indian NAQI scoring (Phase 3), household action ranking (Phase 4), and confirmed-action impact calculations (Phase 7) are pure, deterministic Python modules with zero LLM involvement.
4. **Server-only credentials:** Provider keys (`DATA_GOV_IN_API_KEY`, `OPENAQ_API_KEY`, `GEMINI_API_KEY`) and gateway verification secrets (`AIRA_ASSISTANT_GATEWAY_TOKEN`) live strictly on the backend and are never bundled into `src/` or `VITE_*`.

---

## 2. Frontend Architecture (`src/`)

The frontend is a React 19 + TypeScript single-page application built with Vite 8 and Tailwind CSS v4 (`package.json`, `vite.config.ts`).

### Key Layers

- **Authentication & State Orchestration (`src/context/AuthContext.tsx`, `src/context/AiraContext.tsx`):**
  - `AuthContext.tsx` manages silent session hydration on boot via `POST /api/v1/auth/refresh` (with `credentials: "include"` + CSRF double-submit header), stores the short-lived `accessToken` in React/client memory (`tokenStore` in `apiClient.ts`, **never** in `localStorage`), handles `login`, `register`, `logout`, `logoutAll`, `verifyEmail`, `resendVerification`, `requestPasswordReset`, and `confirmPasswordReset`, and wires `AuthAccountPanel.tsx` into `SettingsPage.tsx`, `AskAiraPage.tsx`, `ImpactReceiptsPage.tsx`, and the top navigation shell (`AppShell.tsx`).
  - `AiraContext.tsx` resolves initial `dataMode` (`"live"` or `"demo"`) via `resolveInitialDataMode()` in `src/services/apiClient.ts`:
    1. When `import.meta.env.PROD` is `true` and `VITE_AIRA_ALLOW_DEMO_MODE !== "true"`, `isProductionDemoDisabled()` forces `"live"` mode and ignores `?mode=demo`, `localStorage`, and `VITE_AIRA_DATA_MODE="demo"` so production builds cannot silently fall back to demo data.
    2. Otherwise: URL query `?mode=live|demo` -> `localStorage` (`aira_data_mode_v1`) -> `VITE_AIRA_DATA_MODE` -> `"live"`.
  - Isolates `demoHousehold`, `demoStation`, `demoHourlyForecast`, and `demoTrend24h` from `liveHousehold`, `backendHousehold`, `liveEnv`, `liveRecommendations`, `liveImpactReceipts`, and `liveImpactRhythm`.
  - Clears all user-owned state (`backendHousehold`, `liveImpactReceipts`, `liveImpactRhythm`, active `aira_household_profile_id_v1` key, and `aira_chat_history_live_v1`) whenever the authenticated `user.id` changes or signs out, and bumps monotonic request sequence counters (`householdReqSeqRef`, `envReqSeqRef`, `recReqSeqRef`, `impactReqSeqRef`) on both `dataMode` switches and auth user changes so stale responses never bleed across accounts.
  - Tracks fail-closed and unauthenticated UI states cleanly (`householdSyncStatus` including `"unauthenticated"` and `"disabled_in_production"`, `impactAuthRequired`, `impactDisabledInProduction`).

- **Typed HTTP Client (`src/services/apiClient.ts`):**
  - Resolves `VITE_API_BASE_URL`: uses relative same-origin paths (`""` -> `/api/v1/...`) automatically in production builds (`import.meta.env.PROD === true`) unless overridden, and defaults to `http://localhost:8000` in local dev/test. Uses a 15-second `AbortController` timeout (`DEFAULT_TIMEOUT_MS = 15000`), sets `credentials: "include"`, attaches `Authorization: Bearer <token>` from memory, reads cookie `aira_csrf_token` for `X-CSRF-Token`, deduplicates concurrent `401` refresh attempts (`single-flight` refresh promise), and does **not** treat `401` on `auth/login` or `auth/register` as an expired-session retry.
  - Maps FastAPI `ErrorResponse` payloads into `AiraApiError` with helper predicates (`isNetworkError`, `isUnauthorized`, `isNotFound`, `isHouseholdDisabledInProduction`, `isAssistantDisabledOrProtected`, `isImpactDisabledInProduction`, `isRateLimited`).

- **Adapters & Form Builders (`src/services/adapters.ts`, `src/services/impactForm.ts`):**
  - `adaptEnvironmentalData()`: Separates `indianNaqi`, `groundStation`, and `forecastContext` (`isIndianNaqi: false`), sampling 6 forecast steps (3h cadence) and 24 hourly Open-Meteo points for `AqiTrendChart`.
  - `buildHouseholdPatchRequest()`: Diffs the prior `BackendHouseholdProfileResponse` against UI edits so untouched `false` or `null` tri-state fields on the server are never overwritten by implicit defaults.
  - `buildHouseholdContextInput()`: Preserves tri-state `true` / `false` / `null` values and passes only persisted/real `indoor_observations` (up to 10) to Phase 4 and Phase 6—never simulated demo zones.
  - `impactForm.ts`: Enforces blank initial state (`createInitialImpactFormState()`), resets event fields on category switch (`resetImpactFormForEventType()`), previews WRI India quantification eligibility (`assessCommuteQuantificationReadiness()`), and validates strict `extra="forbid"` payloads with `confirmedCompleted: true`.

- **Service Facade (`src/services/airaService.ts`):**
  - Exposes `airQualityService`, `routineService`, `indoorCoachService`, `impactService`, `communityService`, `householdService`, and `assistantService`.
  - Reads browser persistence through `readStorageSafe()` with runtime JSON shape validation (`Array.isArray`, non-null plain object, boolean) so corrupted or malformed `localStorage` entries safely fall back to defaults (`aira_household_profile_v1`, `aira_purifier_boosted_v1`, `aira_routine_applied_v1`, `aira_completed_priorities_v1`, `aira_indoor_actions_v1`, `aira_paired_guest_room_v1`, `aira_challenges_v1`, `aira_activities_v1`, `aira_chat_history_v1`, `aira_chat_history_live_v1`).

- **Data Visualization (`src/components/charts/AqiTrendChart.tsx`):**
  - Responsive D3 v7 (`d3.scaleLinear`, `d3.curveMonotoneX`, `ResizeObserver`) SVG trend chart displaying hourly forecast points (or 24h demo series in demo mode) with interactive point selection.

### Implemented Screens (`src/App.tsx`, `src/pages/`)

| Route | Component | Live Backend Integration | Demo-Only / Simulated Elements |
|---|---|---|---|
| `today` | `TodayPage.tsx` | Live environmental snapshot, Indian NAQI, forecast chart, Phase 4 recommendations, persisted indoor summary | Mobile room carousel (`MOBILE_DEMO_ROOMS`) & purifier boost toggle |
| `onboarding` | `OnboardingPage.tsx` | Creates/patches `POST`/`PATCH /api/v1/household/profiles` | Preset schedule labels in local UI draft |
| `routine-radar` | `RoutineRadarPage.tsx` | Live environmental feed & Phase 4 recommendations | Preset comparison templates (`ROUTINE_ORIGINAL_SLOTS`, `ROUTINE_SUGGESTED_SLOTS`, `TRAJECTORY_POINTS`) |
| `indoor-air-coach` | `IndoorAirCoachPage.tsx` | Persisted room observations (`POST`/`DELETE .../indoor-observations`), Phase 4 indoor recommendations | Simulated hardware zones (`INITIAL_INDOOR_ZONES`), Pair Guest Room node, Purifier Boost toggle, `INDOOR_HABITS` checklist |
| `impact-receipts` | `ImpactReceiptsPage.tsx` | `POST /api/v1/impact/events`, `GET /api/v1/impact/receipts`, `GET /api/v1/impact/rhythm`, `DELETE /api/v1/impact/events/{event_id}` | `INITIAL_IMPACT_RECEIPTS`, `INITIAL_WEEKLY_RHYTHM` in Demo mode |
| `neighbourhood-circle` | `NeighbourhoodCirclePage.tsx` | Reads `household.shareAggregateCircle` opt-in flag only | Entire page (`INITIAL_CHALLENGES`, `INITIAL_NEIGHBOURHOOD_ACTIVITIES`, `141` active homes KPI) is simulation-only |
| `ask-aira` | `AskAiraPage.tsx` | `POST /api/v1/assistant/ask` (`gemini_grounded` or `deterministic_fallback`) | Keyword-matched simulated replies in Demo mode |
| `settings-profile` | `SettingsPage.tsx` | Household CRUD, member add/delete, tri-state flags, backend sync status | Simulated device pairing counters & schedule text labels |

---

## 3. Backend Architecture (`backend/app/`)

### Application Lifecycle & Middleware (`backend/app/main.py`)

`create_app(settings)` constructs the FastAPI instance:

- **OpenAPI exposure:** `docs_url`, `redoc_url`, and `openapi_url` are enabled (`/docs`, `/redoc`, `/openapi.json`) in `development`/`test` and set to `None` when `AIRA_ENV="production"`.
- **Lifespan startup (`backend/app/main.py`):**
  1. Rejects missing `AIRA_DATABASE_URL` or default local SQLite (`sqlite:///./data/aira.db`) immediately whenever `AIRA_ENV="production"` so production can never fall back to ephemeral SQLite.
  2. Creates the SQLAlchemy engine via `create_db_engine(settings.database_url)` (normalizing `postgres://`/`postgresql://` -> `postgresql+psycopg://`, with PostgreSQL pooling vs. SQLite WAL/FK hooks).
  3. Runs idempotent startup table initialization (`init_db(engine)`) **only when `env != "production"`**; `production` relies on `alembic upgrade head` (run via `render.yaml` `preDeployCommand`; see [database_migrations.md](./database_migrations.md)).
  3. Initializes a shared `httpx2.AsyncClient(headers={"User-Agent": "AiraCleanAirCompanion/0.1"}, follow_redirects=False)`.
  4. Wires `EnvironmentalDataService`, `AssistantService`, distributed/fail-closed `rate_limiter` (`build_rate_limiter`), and `email_provider` (`InMemoryEmailProvider` in `test`, `MetadataOnlyEmailProvider` by default elsewhere).
  5. Mounts authenticated routers (`auth`, `household`, `impact`) in `production` **only** when `settings.is_auth_configured` (`AIRA_JWT_SECRET` >= 32 chars).
- **Lifespan shutdown:** Closes `http_client` and disposes the SQLAlchemy engine.
- **Middleware:**
  - `CORSMiddleware` using explicit `AIRA_CORS_ORIGINS`—or, in single-origin Render deployments when `AIRA_CORS_ORIGINS` is unset, the strictly HTTPS-validated runtime `RENDER_EXTERNAL_URL` (wildcard `"*"`, `http://`, and `localhost` rejected by `Settings`)—methods `GET, POST, PUT, PATCH, DELETE, OPTIONS`, headers `Authorization, Content-Type, X-Request-ID, X-CSRF-Token`, exposed header `X-Request-ID`.
  - **Unified Single-Origin Frontend Serving (`main.py`):** When built `dist/index.html` is present (or configured via `AIRA_FRONTEND_DIST_DIR`), FastAPI serves static assets under `dist/` (`Cache-Control: public, max-age=31536000, immutable` on `/assets/*`) and falls back client-side routes to `index.html` (`Cache-Control: no-cache`) while blocking path traversal, preserving `404` JSON responses for unknown `/api/*` routes, missing static chunks, and disabled production `/docs`, `/redoc`, `/openapi.json`.
  - HTTP request context middleware: validates/generates `X-Request-ID` (`^[A-Za-z0-9_-]{1,64}$`), sets `request_id_ctx`, adds `X-Request-ID`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: DENY`, and logs elapsed request duration.
- **Error Handling & Logging (`core/errors.py`, `core/logging.py`):**
  - `register_exception_handlers()` maps `AppError`, `StarletteHTTPException`, `RequestValidationError`, and unhandled `Exception` to the uniform `ErrorResponse` JSON envelope (`code`, `message`, `details`, `request_id`).
  - `JsonLogFormatter` emits structured JSON logs to `stdout` with `timestamp`, `level`, `logger`, `message`, and `request_id`.
  - `logging.getLogger("httpx2").setLevel(logging.WARNING)` prevents HTTP client logs from leaking URL query-parameter API keys (such as `data.gov.in`'s `api-key` query param).

### Database & Migrations (`backend/app/db/`, `backend/alembic/`)

- **Engine Tuning (`db/session.py`):**
  - **PostgreSQL 16+:** Uses `pool_pre_ping=True`, `pool_recycle=1800`, `pool_size=10`, and `max_overflow=20`.
  - **SQLite (dev/test):** Automatically creates parent directories for file-backed URLs, sets `check_same_thread=False` (or `StaticPool` for `:memory:`), and executes `PRAGMA foreign_keys=ON`, `PRAGMA journal_mode=WAL`, and `PRAGMA busy_timeout=5000` on connect.
- **UTC Normalization (`UTCDateTime` in `db/models.py`):**
  - Normalizes bound datetimes to UTC and re-attaches `timezone.utc` on reads across dialects.
- **Alembic Migrations (`backend/alembic/versions/`, `db/migrations_policy.py`):**
  - `20260507_0001`: Baseline Phase 5 (`household_profiles`, `household_members`, `indoor_observations`) and Phase 7 (`impact_events`, with PostgreSQL-compatible `confirmed_completed IS TRUE`).
  - `20261128_0002`: Stage 1B `users`, `auth_sessions`, `auth_verification_tokens`, `owner_user_id` ownership columns/indexes (`ON DELETE CASCADE`), and per-owner partial unique index `uq_impact_events_owner_idempotency` (`WHERE owner_user_id IS NOT NULL AND idempotency_key IS NOT NULL`). Legacy unowned rows stay quarantined (`owner_user_id IS NULL`) per `LEGACY_UNOWNED_DATA_POLICY`.

### Stage 1B Authentication, Rate Limiting & Ownership Isolation (`core/security.py`, `core/rate_limit.py`, `services/auth.py`, `api/deps.py`)

- **Password Hashing:** Argon2id via `pwdlib` (`Argon2Hasher`), with constant-time dummy verification on unknown-email logins and automatic temporary lockouts (`429 account_locked`) after consecutive failed attempts across email casing/whitespace variants.
- **Token Architecture:** Short-lived HS256 `Bearer` access JWTs (`sub`, `tv` `token_version`, `typ="access"`, `exp`, `iat`) held only in client memory, paired with 256-bit opaque rotating refresh tokens stored SHA-256-hashed in `auth_sessions` and delivered via `HttpOnly` `aira_refresh_token` cookies (`Path=/api/v1/auth`). Reusing an already-rotated refresh token revokes the entire `family_id` (`401 session_revoked`).
- **CSRF, Origin & Trusted Proxy Protection:** Cookie-authenticated `/api/v1/auth/refresh` and `/api/v1/auth/logout` validate `Origin`/`Referer` against explicit `AIRA_CORS_ORIGINS` (HTTPS non-localhost required in `production`) and require matching `aira_csrf_token` cookie + `X-CSRF-Token` header via `hmac.compare_digest` (`AIRA_AUTH_CSRF_COOKIE_DOMAIN` optionally scopes only the CSRF cookie to a shared custom apex domain while keeping `HttpOnly` refresh cookies host-only; public suffixes like `.onrender.com` are rejected). `resolve_trusted_visitor_ip()` (wrapped by `extract_client_key()`) treats the visitor IP as **unavailable (`None`)** whenever `AIRA_TRUSTED_PROXY_CIDRS=[]` (Render's loopback-only setup), because Render traffic traverses Cloudflare and shared Render load balancers and sibling same-region workspace services share the private network without a cryptographically authenticated ingress signal.
- **Layered Rate Limiting (`core/rate_limit.py`, `api/deps.py`, `api/v1/auth.py`):**
  1. **Per-account / per-token / per-user buckets (`429 rate_limit_exceeded`, `60s` window):** All sensitive auth operations enforce keyed HMAC-SHA256 pseudonymous limits derived from `AIRA_JWT_SECRET` so plaintext emails, passwords, tokens, and secrets never appear in Redis keys or logs: normalized email on `/register`, `/login`, `/resend-verification`, and `/password-reset/request`; SHA-256 token-digest HMAC on `/verify-email`, `/password-reset/confirm`, `/refresh`, and `/logout`; authenticated user-ID HMAC on `/logout-all` and `/me`.
  2. **Distinct route-level global budgets (`429 service_rate_limit_exceeded`):** Every auth endpoint maintains an independent configurable Redis fixed-window capacity counter (`60s` for `/login`, `/refresh`, `/logout`, `/logout-all`, `/me`; `3600s` for `/register`, `/verify-email`, `/resend-verification`, `/password-reset/request`, `/password-reset/confirm`) protecting backend resources against rotating-account floods without starving unrelated routes or sharing a misleading proxy-IP quota across distinct users.
  3. **Trusted-proxy IP limiting (`auth:ip:{action}:{ip}`, `60s` window):** Enforced **only** when `AIRA_TRUSTED_PROXY_CIDRS` explicitly configures trusted ingress CIDRs (e.g., dev/test or verified edge sidecars), walking `X-Forwarded-For` right-to-left and ignoring spoofable `CF-Connecting-IP` / `True-Client-IP` / `CF-Ray` headers.
  4. **Redis Fail-Closed Enforcement:** Uses atomic Redis Lua counters (`EXPIRE` set on first increment and healed if TTL `-1`, living `60s`, `3600s`, or `86400s` for Ask Aira daily quotas), permits `InMemoryRateLimiter` strictly in `development`/`test`, and fails closed (`503 rate_limiter_unavailable`) if `production` encounters missing or unreachable Redis—never falling back to process-local memory.
- **Email Provider Abstraction (`services/email.py`):** `EmailProvider` protocol decouples verification and password-reset delivery; `InMemoryEmailProvider` supports deterministic tests while `MetadataOnlyEmailProvider` logs non-secret delivery metadata by default without vendor SDK lock-in.

### TTL Caching (`backend/app/services/cache.py`, `services/environmental.py`)

`EnvironmentalDataService` maintains three thread-safe, bounded `OrderedDict`-backed `TTLCache` instances (`max_entries=256`):

| Cache | Default TTL | Key Pattern | Cached Conditions |
|---|---|---|---|
| Geocoding (`_geo_cache`) | `86400`s (24h) | `location_query.strip().lower()` | Non-null `GeoLocation` |
| Ground observations (`_obs_cache`) | `300`s (5m) | `obs:{city_key}:{lat:.2f}:{lon:.2f}` | Only `status in ("available", "stale")` |
| Model forecasts (`_forecast_cache`) | `900`s (15m) | `fc:{lat:.3f}:{lon:.3f}` | Only `status in ("available", "stale")` |

Setting any TTL env var to `0` disables caching for that layer.

---

## 4. Phase-by-Phase Engine & Data Flow

### Phase 2: Environmental Data Integration (`providers/`)

1. **Location Resolution:** Direct `(latitude, longitude)` coordinates bypass geocoding (`source: "direct_coordinates"`). Otherwise `OpenMeteoGeocodingProvider` queries `https://geocoding-api.open-meteo.com/v1/search` with comma-split fallback candidates and scores secondary region tokens.
2. **Parallel Acquisition:** `asyncio.gather` runs ground-station acquisition and forecast acquisition concurrently.
3. **Model Forecasts (`OpenMeteoForecastProvider`):**
   - Queries Open-Meteo Air Quality (`pm2_5`, `pm10`, `nitrogen_dioxide`, `ozone`, `sulphur_dioxide`, `carbon_monoxide`, `european_aqi`, `us_aqi`) and Weather (`temperature_2m`, `relative_humidity_2m`, `wind_speed_10m`, `wind_direction_10m`, `boundary_layer_height`) in `GMT` for `forecast_days=2` (up to 48 hourly points).
   - Marks all pollutant values `classification: "forecast"` and all indices `is_indian_naqi: false`.
4. **Ground Observations (`CpcbDataGovProvider` -> `OpenAqV3Provider`):**
   - **CPCB (`cpcb_data_gov_in`):** Skipped when geocoded `country_code` is explicitly non-`IN`. Queries `data.gov.in` resource `3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69` filtered by city, selects the best station by locality hint, Haversine distance, and valid pollutant count, parses IST timestamps (`DD-MM-YYYY HH:MM:SS`), and preserves `GODL-India` attribution.
   - **OpenAQ v3 (`openaq_v3`):** Fallback when CPCB is unconfigured, unavailable, or outside India. Queries `/v3/locations` within 25 km (`limit=10`), checks `/v3/locations/{id}/latest` for up to 5 ranked candidates, and picks the station maximizing fresh core pollutant coverage and particulate availability while preserving provider name and license notes.
   - **Per-pollutant staleness (`evaluate_station_freshness`):** Evaluates each pollutant individually against `AIRA_OBSERVATION_STALE_MINUTES` (default `120`) and sets bundle `observed_at` to the oldest valid reading so fresh pollutants never mask stale ones. Unknown units are preserved as `"unknown"`.

### Phase 3: Indian NAQI Engine (`services/naqi.py`, `services/aqi_interpreter.py`)

Evaluates measured ground-station observations against CPCB's 8-pollutant specification (`pm2_5`, `pm10`, `no2`, `o3`, `co`, `so2`, `nh3`, `pb`) and fails closed whenever any prerequisite is unmet:

- **Eligibility gates:** `classification == "measured"`, finite non-negative concentration, explicit `is_stale == False` (neither `True` nor `None`), exact unit (`mg/m³` for CO, `µg/m³` for others), `coverage_verified == True`, exact averaging period (`8h` for `CO` and primary `O3`, `24h` for `PM2.5`, `PM10`, `NO2`, `SO2`, `NH3`, `Pb`), timezone-aware timestamps, and `16..24` valid hours of station coverage.
- **Overall NAQI gates:** At least `3` valid pollutants including at least one particulate (`pm2_5` or `pm10`). Overall NAQI is `max(sub_index)` across valid pollutants (or withheld `aqi: null` with `exceeds_severe_threshold: true` if any valid pollutant exceeds `BP_400`).
- **Live Adapter Limitation:** Neither `data.gov.in` (`pollutant_avg` + `last_update`) nor OpenAQ `/v3/locations/{id}/latest` provides hourly sample counts, averaging period metadata, or paired 1-hour `O3` series. `interpret_station_naqi()` therefore sets `coverage_verified=False`, and the live API returns `indian_naqi.status = "insufficient_data"` rather than fabricating an unverified Indian NAQI or substituting Open-Meteo forecasts.

### Phase 4: Deterministic Decision Engine (`services/decision_engine.py`, `services/decision_rules.py`)

- **Versioning:** `engine_version: "phase4-v1.0.0"`, `rule_catalogue_version: "2026.04.1"`, 14 rules across `exposure_protection` (`EXP-*`) and `emissions_reduction` (`EMI-*`).
- **Evidence tiers (strict priority):** `measured_naqi` > `measured_station_snapshot` > `forecast_only` > `unavailable`.
- **Freshness & bundle precedence:**
  - Separates `forecast_bundle_freshness_status` from `forecast_pollutant_freshness_status`. If the forecast bundle is `stale`, all forecast pollutants and hourly windows are excluded regardless of per-entry `is_stale` flags.
  - Enforces finite non-negative values and `is_stale=False` on current and hourly forecast pollutants.
  - Validates indoor observations against `evaluated_at`: rejects `classification != "measured"`, `is_stale=True`, missing `observed_at`, future timestamps beyond `AIRA_INDOOR_FUTURE_CLOCK_SKEW_MINUTES` (default `5`), and readings older than `AIRA_INDOOR_OBSERVATION_STALE_MINUTES` (default `60`). `is_stale=False` is never trusted without checking `observed_at`.
- **Tri-state & conflict handling:** Separates `provided_fields`, `explicit_false_fields`, and `unknown_fields` (`None`). Detects conflicts between measured vs. forecast PM2.5 (`>= 60 µg/m³` divergence across severity bands) and indoor vs. outdoor PM2.5 (`indoor > outdoor + 15 µg/m³`).
- **Deterministic resolution:** Sorts candidates by priority tier (`critical` > `high` > `medium` > `low`), `total_score`, `severity_score`, `relevance_score`, `feasibility_score`, and lexicographic `rule_id`; enforces mutually exclusive `conflict_group` winners and `max_recommendations`, logging all excluded/overridden candidates in `suppressed_rules`.

### Phase 5 & Phase 7 Ownership Scoping (`services/household.py`, `services/impact.py`, `repositories/`)

- All household (`profiles`, `members`, `indoor_observations`) and impact (`events`, `receipts`, `rhythm`, `DELETE`) queries filter strictly by `owner_user_id = current_user.id`. Foreign or legacy quarantined UUIDs return non-disclosing `404` (`household_not_found` / `impact_event_not_found`) so attackers cannot enumerate resource existence across tenants.
- `to_decision_engine_household()` converts an owned persisted ORM profile (up to 10 most recent indoor observations) into a pure `HouseholdContextInput` for Phase 4 without coupling `decision_engine.py` to SQLAlchemy.

### Phase 6: Gemini AI Integration (`providers/gemini.py`, `services/assistant.py`)

- `POST /api/v1/assistant/ask` requires `Depends(get_current_user)`, enforces per-user minute + daily Ask Aira quotas (`enforce_assistant_user_quota`), validates optional `household_id` ownership (`owner_user_id == current_user.id`), and checks `_require_production_assistant_access()` (failing closed with `503 assistant_disabled_in_production` whenever `AIRA_ENV="production"` and `AIRA_GEMINI_PUBLIC_ACCESS_MODE="disabled"`, or requiring `X-Aira-Gateway-Token` in `upstream_gateway_enforced` mode). After running authoritative Phase 3 NAQI + Phase 4 rules, it optionally calls Google Gemini Interactions API v1 (`POST https://generativelanguage.googleapis.com/v1/interactions`, default `model="gemini-4-hydrogen"`, `store=False`, JSON schema `response_format`, `x-goog-api-key` header).
- **Prompt boundaries:** Untrusted `query`, `history`, and `household_summary` have control newlines and `<`/`>` stripped and are enclosed in `<conversation_history>` and `<untrusted_user_query>` tags separate from `<verified_context>`. Sensitive free-text (`practical_constraints`) and indoor zone names are excluded from the prompt.
- **Post-generation validation (`_validate_explanation`):** Rejects empty answers, ungrounded or mismatched official NAQI numbers (`_OFFICIAL_NAQI_NUMBER_RE`), non-negated medical diagnoses (`_MEDICAL_DIAGNOSIS_RE`), and citywide AQI reduction claims (`_CITYWIDE_AQI_CLAIM_RE`), filtering `highlighted_recommendation_ids` to verified Phase 4 IDs only.
- **Deterministic fallback:** Any missing key, disabled mode, provider timeout/rate-limit/auth/HTTP error, malformed JSON, or guardrail rejection triggers `_build_deterministic_fallback()` (`mode: "deterministic_fallback"`), preserving authoritative NAQI, recommendations, and up to 3 deterministic action cards.

### Phase 7: Impact Tracking (`services/impact_factors.py`, `services/impact.py`)

- Implements the frozen `phase7-v1` contract (`method_version: "phase7-v1.0.0"`; see [backend/docs/phase7_impact_api_contract.md](../backend/docs/phase7_impact_api_contract.md)).
- Requires `confirmed_completed: true`, valid IANA timezone, timezone-aware `occurred_at`, and optional SHA-256-fingerprinted `idempotency_key` deduplication.
- **Verified Indian GHG Program factors (`kg CO₂/km`, tailpipe/traction CO₂ only, NOT WTW CO₂e):**
  - Road baselines: WRI India *India Specific Road Transport Emission Factors v1.0 (2015)* with CRRI real-world uplifts (+8% 4W, +10% 2W).
  - Quantified replacements: `walk` (`0.0`), `cycle` (`0.0`), `suburban_rail` (`0.007976 kg CO₂/pax-km` from WRI India Rail v1.0, 2014–15).
  - Unverified mock constants `0.19` and `0.04 kg CO₂e/km` are programmatically rejected at module load and calculation time (`reject_unverified_mock_factor()`).
  - `metro_mrts`, `bus_city`, `carpool`, `idling_avoidance`, `displaced_mode="unspecified"`, and missing `distance_km` are persisted honestly as `quantification_status: "unquantified"` (`avoided_emissions_kg_co2: null`).
- Period totals (`today`, rolling 7-day `week`, `all`) and `days` rhythm buckets keep `exposure_protection_count`, `hours_shifted`, and `quantified_avoided_emissions_kg_co2` strictly separate, returning `null` for `quantified_avoided_emissions_kg_co2` when zero quantified emissions events exist.
