# Aira Production Restrictions, Security Boundaries & Release Readiness

> **IMPORTANT — DEPLOYMENT STATUS**  
> **Aira is NOT ready for public multi-user production deployment yet.**  
> Until user authentication, session management, and per-household ownership ACLs are implemented—and Ask Aira is placed behind an authenticated, distributed rate-limited API gateway—unauthenticated household persistence, unauthenticated impact persistence, and unrestricted public Gemini access remain intentionally disabled or fail-closed in `AIRA_ENV="production"`.

---

## 1. Active Production Fail-Closed Guardrails

All production boundaries below are enforced in `backend/app/core/config.py`, `backend/app/main.py`, `backend/app/api/v1/household.py`, `backend/app/api/v1/impact.py`, and `backend/app/api/v1/assistant.py`:

| Surface | Behavior when `AIRA_ENV="production"` | Fail-Closed Mechanism |
|---|---|---|
| OpenAPI / Swagger / ReDoc | Disabled (`404`) | `docs_url=None`, `redoc_url=None`, `openapi_url=None` in `create_app()` |
| Household CRUD (`/api/v1/household/*`) | Omitted from routing (`404`) and blocked at router dependency (`503 household_disabled_in_production`) | `include_household=not is_prod` + `_require_non_production_household_access` |
| Unauthenticated Household Flag | Startup failure (`ValidationError`) if set `true` | `Settings.validate_production_safety()` rejects `AIRA_ENABLE_UNAUTHENTICATED_HOUSEHOLD_API=true` |
| Impact Tracking (`/api/v1/impact/*`) | Omitted from routing (`404`) and blocked at router dependency (`503 impact_disabled_in_production`) | `include_impact=not is_prod` + `_require_non_production_impact_access` |
| Unauthenticated Impact Flag | Startup failure (`ValidationError`) if set `true` | `Settings.validate_production_safety()` rejects `AIRA_ENABLE_UNAUTHENTICATED_IMPACT_API=true` |
| Ask Aira (`/api/v1/assistant/ask`) | Default `AIRA_GEMINI_PUBLIC_ACCESS_MODE="disabled"`, missing `app.state.settings`, or unconfigured non-dev/test `env` returns `503 assistant_disabled_in_production` with zero Gemini API spend | `_require_production_assistant_access()` + `allow_live_gemini` check in `create_app()` |
| Ask Aira Gateway Mode | If `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`, requires `AIRA_ASSISTANT_GATEWAY_TOKEN` (`>=16` chars) at startup and `X-Aira-Gateway-Token` match via `hmac.compare_digest` (`403 assistant_gateway_auth_required` on mismatch) | `Settings.validate_production_safety()` + `_require_production_assistant_access()` |
| CORS Wildcard (`*`) | Startup failure (`ValidationError`) | `Settings.validate_cors_origins()` disallows `"*"` |

---

## 2. Environment Variables & Secret Handling

### Backend `Settings` (`backend/app/core/config.py`)

`Settings` uses `env_prefix="AIRA_"`, reads `("../.env", ".env")`, ignores unknown extra keys, and is case-insensitive.

| Variable | Type / Bounds | Default | Notes |
|---|---|---|---|
| `AIRA_APP_NAME` | `str` | `"Aira Clean Air API"` | Service display name |
| `AIRA_APP_VERSION` | `str` | `"0.1.0"` | Reported by `/api/v1/health` |
| `AIRA_ENV` | `"development" \| "test" \| "production"` | `"development"` | Controls fail-closed production protections |
| `AIRA_LOG_LEVEL` | `"DEBUG" \| "INFO" \| "WARNING" \| "ERROR" \| "CRITICAL"` | `"INFO"` | Normalized uppercase |
| `AIRA_CORS_ORIGINS` | comma-separated or JSON list (`"*"` disallowed) | `["http://localhost:3000","http://127.0.0.1:3000","http://localhost:5173","http://127.0.0.1:5173"]` | Explicit frontend origins only |
| `AIRA_CORS_ALLOW_CREDENTIALS` | `bool` | `true` | CORS credentials flag |
| `AIRA_DATABASE_URL` | non-empty `str` | `"sqlite:///./data/aira.db"` | Relative to `backend/` working directory |
| `AIRA_PROVIDER_TIMEOUT_SECONDS` | `float` (`> 0.0`, `<= 60.0`) | `8.0` | Timeout for Open-Meteo, CPCB, OpenAQ |
| `AIRA_GEOCODE_CACHE_TTL_SECONDS` | `int` (`>= 0`) | `86400` | In-memory geocode cache TTL (`0` disables) |
| `AIRA_OBSERVATION_CACHE_TTL_SECONDS` | `int` (`>= 0`) | `300` | In-memory ground-station cache TTL |
| `AIRA_FORECAST_CACHE_TTL_SECONDS` | `int` (`>= 0`) | `900` | In-memory forecast cache TTL |
| `AIRA_OBSERVATION_STALE_MINUTES` | `int` (`>= 1`) | `120` | Ground-station staleness threshold |
| `AIRA_FORECAST_STALE_MINUTES` | `int` (`>= 1`) | `180` | Open-Meteo forecast staleness threshold |
| `AIRA_INDOOR_OBSERVATION_STALE_MINUTES` | `int` (`1..1440`) | `60` | Conservative Phase 4 indoor sensor window |
| `AIRA_INDOOR_FUTURE_CLOCK_SKEW_MINUTES` | `int` (`0..60`) | `5` | Future timestamp tolerance for indoor sensors |
| `AIRA_ENABLE_UNAUTHENTICATED_HOUSEHOLD_API` | `bool` | `false` | Rejected at startup if `true` in `production` |
| `AIRA_ENABLE_UNAUTHENTICATED_IMPACT_API` | `bool` | `false` | Rejected at startup if `true` in `production` |
| `DATA_GOV_IN_API_KEY` | `SecretStr \| null` (unprefixed alias) | `null` | `data.gov.in` CPCB real-time resource key |
| `OPENAQ_API_KEY` | `SecretStr \| null` (unprefixed alias) | `null` | OpenAQ v3 API key (`X-API-Key`) |
| `GEMINI_API_KEY` | `SecretStr \| null` (unprefixed alias) | `null` | Google Gemini Interactions API key (`x-goog-api-key`) |
| `AIRA_GEMINI_MODEL` | `str` (`1..80` chars) | `"gemini-4-hydrogen"` | Gemini Interactions model ID |
| `AIRA_GEMINI_TIMEOUT_SECONDS` | `float` (`> 0.0`, `<= 60.0`) | `12.0` | Upstream Gemini HTTP timeout |
| `AIRA_GEMINI_MAX_OUTPUT_TOKENS` | `int` (`64..4096`) | `512` | Max output tokens for structured JSON |
| `AIRA_GEMINI_PUBLIC_ACCESS_MODE` | `"disabled" \| "upstream_gateway_enforced"` | `"disabled"` | Production Ask Aira exposure mode |
| `AIRA_ASSISTANT_GATEWAY_TOKEN` | `SecretStr \| null` (`>=16` chars in gateway mode) | `null` | Shared secret verified against `X-Aira-Gateway-Token` |

### Frontend Environment Variables (`src/services/apiClient.ts`, `vite.config.ts`)

| Variable | Allowed Values / Default | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | URL string, default `http://localhost:8000` | FastAPI backend base URL (trailing slashes stripped) |
| `VITE_AIRA_DATA_MODE` | `"live" \| "demo"`, default `"live"` | Fallback initial mode when `?mode=` and `localStorage` are unset |
| `DISABLE_HMR` | `"true"` (Vite dev process env only) | Disables HMR / file watching in headless editor sessions |

### Strict Secret-Handling Rules

- **NEVER** place `GEMINI_API_KEY`, `DATA_GOV_IN_API_KEY`, `OPENAQ_API_KEY`, or `AIRA_ASSISTANT_GATEWAY_TOKEN` into `src/` or any `VITE_*` variable—Vite inlines `VITE_*` values into client browser bundles.
- `X-Aira-Gateway-Token` must be injected only by a trusted server-side reverse proxy / API gateway after authenticating the user and enforcing distributed rate limits & spend quotas—never sent from browser JavaScript.
- Backend logs redact `SecretStr` fields (`repr(settings)`) and suppress `httpx2` INFO logs so query-parameter keys (such as `data.gov.in` `api-key`) are not printed to `stdout`.

---

## 3. Prerequisites Before Removing Fail-Closed Restrictions

Do **not** deploy Aira as a public multi-user service or remove the `production` guards until all items below are completed and verified:

1. **User Authentication & Session Management:** Add verified user identity (OIDC/OAuth2 or signed session/JWT verification) on the backend.
2. **Per-Household Ownership ACLs:** Scope every `household` (`profiles`, `members`, `indoor-observations`) and `impact` (`events`, `receipts`, `rhythm`, `DELETE`) query and mutation by authenticated `owner_user_id` (replacing the current single-workspace shared store).
3. **Distributed Edge Rate Limiting & Gemini Spend Quotas:** Place `/api/v1/assistant/ask` behind an authenticated API gateway enforcing per-user/IP distributed rate limits and daily/monthly token spend caps, injecting `X-Aira-Gateway-Token` over private/mTLS transport alongside `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`.
4. **Production Database & Migrations:** Replace local single-file SQLite (`sqlite:///./data/aira.db`) with a managed relational database (e.g., PostgreSQL) and proper versioned migrations if multi-worker concurrency or horizontal scaling is required.
5. **TLS, Reverse Proxy & Monitoring:** Terminate TLS at the ingress/gateway, restrict `AIRA_CORS_ORIGINS` to exact production HTTPS origins, and wire structured JSON logs + `/api/v1/health` + `/api/v1/ready` probes to alerting.

---

## 4. Phase 9 Verification & Audit Summary (Commit `0a41390`)

- **Hardening fixes applied:**
  - `backend/app/api/v1/assistant.py`: `_require_production_assistant_access()` fails closed (`503 assistant_disabled_in_production`) whenever `app.state.settings` is absent (`settings is None`) or `env not in ("development", "test")` (matching `household.py` and `impact.py`).
  - `src/context/AiraContext.tsx`: Monotonic request sequence counters (`householdReqSeqRef`, `envReqSeqRef`, `recReqSeqRef`, `impactReqSeqRef`), invalidated on `dataMode` switches, prevent stale/out-of-order async responses from overwriting newer live state.
  - `src/services/airaService.ts`: `readStorageSafe()` validates JSON shapes (`Array.isArray`, non-null plain object, boolean) before hydrating `localStorage` keys.
  - `.env.example`: Removed unused `APP_URL`, set `GEMINI_API_KEY=""` (safe `deterministic_fallback` default), and added `VITE_API_BASE_URL="http://localhost:8000"` and `VITE_AIRA_DATA_MODE="live"`.
- **Verified test & build results:**
  - Backend (`cd backend && .venv/bin/pytest -v`): **179 passed** (0 failed, 0 skipped), including 6 Phase 9 regression tests (`test_assistant_missing_settings_fails_closed`, `test_indoor_exact_stale_boundary_60_minutes`, `test_indoor_exact_future_clock_skew_boundary_5_minutes`, `test_inf_and_very_negative_concentration_treated_as_invalid_value`, `test_distance_km_nan_and_inf_rejected_by_schema`, `test_period_all_pagination_limit_offset_and_total_matching_items`).
  - Frontend typecheck (`npm run lint` / `tsc --noEmit`): **0 errors**.
  - Frontend unit/integration tests (`./node_modules/.bin/tsx --test src/services/__tests__/*.test.ts`): **15 passed** (0 failed), including `readStorageSafe` corruption/shape-mismatch coverage.
  - Frontend production build (`npm run build`): **passed** (`dist/`), and secret scan of `dist/` found **0** leaked secrets/keys.
- **Dependency audit:**
  - `npm audit --omit=dev`: **0 vulnerabilities**.
  - Python dependency audit: `pip-audit` was **not installed** in `.venv` during Phase 9 (core `.venv` packages observed: `fastapi==0.165.0`, `pydantic==2.14.4`, `httpx2==2.16.2`, `uvicorn==0.54.0`). Run `pip-audit` in CI or a provisioned environment before any production deployment.

---

## 5. Release Verification Checklist

Run and verify all checks in a clean Linux/Ubuntu environment before tagging a release:

- [x] **Environment & Secrets Audit:** `.env` gitignored; `AIRA_ASSISTANT_GATEWAY_TOKEN` and provider keys absent from `src/` and `dist/` (0 leaked secrets in Phase 9 `dist/` scan); `.env.example` aligned (`GEMINI_API_KEY=""`, `VITE_*` present, unused `APP_URL` removed).
- [x] **Backend Test Suite:** `cd backend && .venv/bin/pytest -v` — **179 passed**, 0 failed, 0 skipped (Phase 9 commit `0a41390`).
- [x] **Frontend Typecheck / Lint:** `npm run lint` (`tsc --noEmit`) — **0 errors** (Phase 9 commit `0a41390`).
- [x] **Frontend Service & Contract Tests:** `./node_modules/.bin/tsx --test src/services/__tests__/*.test.ts` — **15 passed**, 0 failed (Phase 9 commit `0a41390`).
- [x] **Frontend Production Build:** `npm run build` (`vite build` + `copy-unbundled-src-assets` into `dist/`) — **passed** cleanly (Phase 9 commit `0a41390`).
- [x] **Frontend Dependency Audit:** `npm audit --omit=dev` — **0 vulnerabilities** (Phase 9 commit `0a41390`).
- [ ] **Python Dependency Audit (`pip-audit`):** Install and run `pip-audit` against `backend/requirements.txt` (`pip-audit` was not installed in `.venv` during Phase 9).
- [ ] **Production Fail-Closed Smoke Test & Auth Prerequisites:** Complete Section 3 prerequisites (auth, per-household ownership ACLs, distributed gateway rate limits/quotas, managed DB) before any public multi-user production deployment.
