# Aira Production Restrictions, Security Boundaries, Commercial Safeguards & Release Readiness

> **IMPORTANT — DEPLOYMENT STATUS (COMMERCIAL MODEL)**  
> **Stage 1A (Infrastructure Foundation) and Stage 1B (Multi-User Authentication & Per-User Ownership Isolation) are complete, verified, and fail-closed.**  
> **Aira is STILL NOT ready for public multi-user commercial launch** until the remaining operational, legal/privacy, external-data commercial licensing, and real-time delivery prerequisites in Section 4 are completed and verified.

---

## 1. Active Production Fail-Closed Guardrails

All production boundaries below are enforced in `backend/app/core/config.py`, `backend/app/core/rate_limit.py`, `backend/app/api/deps.py`, `backend/app/main.py`, and `backend/app/api/v1/{auth,household,impact,assistant}.py`:

| Surface | Behavior when `AIRA_ENV="production"` | Fail-Closed Mechanism |
|---|---|---|
| OpenAPI / Swagger / ReDoc | Disabled (`404`) | `docs_url=None`, `redoc_url=None`, `openapi_url=None` in `create_app()` |
| Runtime DDL (`create_all()`) | Skipped during lifespan startup | Requires explicit `alembic upgrade head` against PostgreSQL 16+ |
| Auth & JWT Secret (`AIRA_JWT_SECRET`) | Auth, Household, and Impact routes are **omitted from routing (`404`)** if `AIRA_JWT_SECRET` is unset or `< 32` chars; `require_auth_configured` returns `503 auth_disabled_in_production` | `Settings.is_auth_configured` + `validate_production_safety()` |
| Refresh & CSRF Cookie Security | Setting `AIRA_AUTH_COOKIE_SECURE=false` fails startup validation (`ValidationError`) | `Settings.validate_production_safety()` + `effective_auth_cookie_secure` |
| Distributed Rate Limiting | `AIRA_RATE_LIMIT_BACKEND="memory"` or `AIRA_DISTRIBUTED_RATE_LIMIT_ENABLED=true` without `AIRA_REDIS_URL` fails startup validation; unconfigured Redis in `production` uses `FailClosedRateLimiter` (`503 rate_limiter_unavailable`) on auth & Ask Aira quota checks | `Settings.validate_production_safety()` + `build_rate_limiter()` |
| Household & Impact APIs | Require `Bearer` JWT (`401 authentication_required`) and enforce `owner_user_id = current_user.id` (`404` on foreign or legacy quarantined `owner_user_id=NULL` rows) | `Depends(get_current_user)` + repository owner filters |
| Unauthenticated Compatibility Flags | Startup failure (`ValidationError`) if `AIRA_ENABLE_UNAUTHENTICATED_HOUSEHOLD_API=true` or `AIRA_ENABLE_UNAUTHENTICATED_IMPACT_API=true` | `Settings.validate_production_safety()` |
| Ask Aira (`/api/v1/assistant/ask`) | Requires `Bearer` JWT (`401`), enforces per-user minute (`429 assistant_rate_limited`) & daily quota (`429 assistant_quota_exceeded`), checks optional `household_id` ownership (`404`), and defaults `AIRA_GEMINI_PUBLIC_ACCESS_MODE="disabled"` (`503 assistant_disabled_in_production`) with zero Gemini API spend | `Depends(get_current_user)` + `enforce_assistant_user_quota` + `_require_production_assistant_access()` |
| Ask Aira Gateway Mode | When `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`, requires `AIRA_ASSISTANT_GATEWAY_TOKEN` (`>=16` chars) at startup and `hmac.compare_digest` match on `X-Aira-Gateway-Token` (`403 assistant_gateway_auth_required`) | `Settings.validate_production_safety()` + `_require_production_assistant_access()` |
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
| `AIRA_CORS_ALLOW_CREDENTIALS` | `bool` | `true` | Required for `HttpOnly` refresh cookies |
| `AIRA_DATABASE_URL` | non-empty `str` | `"sqlite:///./data/aira.db"` | Use `postgresql+psycopg://...` in production |
| `AIRA_REDIS_URL` | `str \| null` | `null` | Redis connection URL for distributed rate limiting & quotas |
| `AIRA_DISTRIBUTED_RATE_LIMIT_ENABLED` | `bool` | `false` | Requires `AIRA_REDIS_URL` when `true` in production |
| `AIRA_RATE_LIMIT_BACKEND` | `"auto" \| "memory" \| "redis"` | `"auto"` | `"memory"` rejected in production; `"auto"` selects Redis or fail-closed |
| `AIRA_JWT_SECRET` | `SecretStr \| null` (`>=32` chars in prod) | `null` | HS256 signing key (prod fails closed if unset/short) |
| `AIRA_JWT_ALGORITHM` | `"HS256"` | `"HS256"` | Access JWT signing algorithm |
| `AIRA_ACCESS_TOKEN_TTL_MINUTES` | `int` (`1..60`) | `15` | Short-lived in-memory access token lifetime |
| `AIRA_REFRESH_TOKEN_TTL_DAYS` | `int` (`1..90`) | `14` | Rotating refresh cookie session lifetime |
| `AIRA_AUTH_COOKIE_NAME` | `str` | `"aira_refresh_token"` | `HttpOnly` refresh cookie (`Path=/api/v1/auth`) |
| `AIRA_AUTH_CSRF_COOKIE_NAME` | `str` | `"aira_csrf_token"` | Readable double-submit CSRF cookie (`X-CSRF-Token`) |
| `AIRA_AUTH_COOKIE_SECURE` | `bool \| null` | `null` (`true` in prod) | Cannot be `false` in production |
| `AIRA_AUTH_COOKIE_SAMESITE` | `"lax" \| "strict" \| "none"` | `"lax"` | Refresh/CSRF cookie `SameSite` policy |
| `AIRA_AUTH_COOKIE_DOMAIN` | `str \| null` | `null` | Refresh cookie domain override (leave unset to stay host-only) |
| `AIRA_AUTH_CSRF_COOKIE_DOMAIN` | `str \| null` | `null` | Separate apex domain for CSRF cookie under custom subdomains (PSL suffixes rejected) |
| `AIRA_TRUSTED_PROXY_CIDRS` | comma-separated or JSON CIDRs | `[]` | Narrow proxy CIDRs allowed to supply `X-Forwarded-For` (`*` & `0.0.0.0/0` disallowed) |
| `AIRA_REQUIRE_VERIFIED_EMAIL_FOR_WRITES` | `bool` | `false` | Set `true` (`403 email_verification_required`) once real email SaaS is wired |
| `AIRA_EMAIL_VERIFICATION_TTL_HOURS` | `int` (`1..168`) | `24` | Email verification token expiry |
| `AIRA_PASSWORD_RESET_TTL_MINUTES` | `int` (`5..120`) | `30` | Password reset token expiry |
| `AIRA_LOGIN_MAX_FAILED_ATTEMPTS` | `int` (`3..20`) | `5` | Consecutive failed logins before lockout (`423`) |
| `AIRA_LOGIN_LOCKOUT_MINUTES` | `int` (`1..120`) | `15` | Account lockout duration |
| `AIRA_AUTH_RATE_LIMIT_PER_MINUTE` | `int` (`1..200`) | `20` | Per-IP+path limit on `/api/v1/auth/*` endpoints |
| `AIRA_ASSISTANT_USER_RATE_LIMIT_PER_MINUTE` | `int` (`1..120`) | `10` | Per-user Ask Aira minute limit |
| `AIRA_ASSISTANT_USER_DAILY_QUOTA` | `int` (`1..5000`) | `40` | Per-user daily Ask Aira quota (`UTC` day key) |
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

- **NEVER** place `AIRA_JWT_SECRET`, `GEMINI_API_KEY`, `DATA_GOV_IN_API_KEY`, `OPENAQ_API_KEY`, or `AIRA_ASSISTANT_GATEWAY_TOKEN` into `src/` or any `VITE_*` variable—Vite inlines `VITE_*` values into client browser bundles.
- Frontend access JWTs live **only in client memory** (`apiClient.ts`)—never stored in `localStorage` or `sessionStorage`.
- `X-Aira-Gateway-Token` must be injected only by a trusted server-side reverse proxy / API gateway after enforcing upstream network controls alongside per-user Stage 1B quotas—never sent from browser JavaScript.
- Backend logs redact `SecretStr` fields (`repr(settings)`) and suppress `httpx2` INFO logs so query-parameter keys (such as `data.gov.in` `api-key`) and auth/verification/reset tokens are never printed to `stdout`.

---

## 3. Stage 1B Authorization & Security Test Matrix

Verified automatically in `backend/tests/test_auth_and_ownership.py` (SQLite + PostgreSQL 16 CI) and `src/services/__tests__/auth.test.ts`:

- **Unauthenticated Rejection (`401`):** Every `/api/v1/household/*`, `/api/v1/impact/*`, `/api/v1/assistant/ask`, `/api/v1/auth/me`, and `/api/v1/auth/logout-all` route rejects requests without a valid `Bearer` access JWT.
- **Cross-User IDOR Isolation (`404` non-disclosing):** User B receives `404` (`household_not_found`, `member_not_found`, `observation_not_found`, `impact_event_not_found`) when reading, patching, deleting, or passing User A's `household_id` to `/api/v1/impact/events` or `/api/v1/assistant/ask`.
- **Cross-User Idempotency Key Isolation:** User A and User B can both record `/api/v1/impact/events` with the identical `idempotency_key` independently (`uq_impact_events_owner_idempotency` scoped by `owner_user_id`), verified on both SQLite and live PostgreSQL 16.
- **Legacy Unowned Data Quarantine:** Rows with `owner_user_id = NULL` (simulated pre-Stage-1B records) are excluded from every authenticated user's profile list, lookup, and impact receipts/rhythm responses.
- **Refresh Rotation, Reuse Detection & Global Revocation:** `/auth/refresh` rotates tokens cleanly; replaying an already-rotated token triggers `401 refresh_token_reused` and revokes the entire `family_id`. `/auth/logout-all` and `/auth/password-reset/confirm` increment `users.token_version`, immediately invalidating active access JWTs as well as refresh sessions.
- **CSRF & Origin Validation:** Cookie-based `/auth/refresh` and `/auth/logout` reject mismatched/missing `X-CSRF-Token` (`403 csrf_validation_failed`) or untrusted `Origin`/`Referer` (`403 csrf_origin_mismatch`).
- **Brute-Force & Quota Protection:** Consecutive invalid logins trigger `423 account_locked`; exceeding `/auth/*` rate limits returns `429 rate_limit_exceeded`; Ask Aira enforces per-user minute (`429 assistant_rate_limited`) and daily (`429 assistant_quota_exceeded`) limits; verified-email-for-writes blocks unverified writes (`403 email_verification_required`) when `AIRA_REQUIRE_VERIFIED_EMAIL_FOR_WRITES=true`.
- **Production Fail-Closed Matrix:** `AIRA_ENV="production"` without `AIRA_JWT_SECRET` omits `/auth`, `/household`, `/impact` (`404`); with `AIRA_JWT_SECRET` (>=32 chars) mounts them cleanly while `FailClosedRateLimiter` rejects quota/rate-limited routes (`503 rate_limiter_unavailable`) until Redis (`AIRA_REDIS_URL`) is provisioned, and Ask Aira still requires `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"` + `X-Aira-Gateway-Token` to enable Gemini calls.
- **Frontend Auth & Session Clearing:** `src/services/__tests__/auth.test.ts` verifies `401` single-flight refresh retry, no refresh loops on `/auth/login`, auth clearing on refresh failure, CSRF header injection on `auth/logout`, and fail-closed `403`/`503`/`429` error helpers. `AiraContext.tsx` clears all cached household/impact/assistant data on logout or user switch.

---

## 4. Commercial Readiness & Remaining Prerequisites Before Public Launch

Even after Stage 1A + Stage 1B, **do NOT open Aira to commercial multi-user public traffic** until all operational, legal, licensing, and engineering prerequisites below are implemented and verified:

1. **Transactional Email Delivery Provider:** `MetadataOnlyEmailProvider` (`backend/app/services/email.py`) intentionally logs delivery metadata only and does **not** send real verification or password-reset emails. Implement and test a real transactional adapter (e.g., Postmark, AWS SES, Resend, or TLS-authenticated SMTP) and enable `AIRA_REQUIRE_VERIFIED_EMAIL_FOR_WRITES=true` in production.
2. **External Data Commercial Licensing & Attribution Verification (Workstream 2):**
   - **Open-Meteo:** Free Open-Meteo endpoints forbid commercial SaaS use without a paid Open-Meteo Commercial API license or self-hosted open-data infrastructure (and Open-Meteo code is AGPLv3—verify licensing/SLA compliance before charging users or monetizing traffic).
   - **OpenAQ v3:** Filter/enforce `commercialUseAllowed` license checks per source or obtain commercial permission before displaying restricted station feeds in a commercial product.
   - **data.gov.in CPCB Feed:** Retain required Government Open Data License (`GODL-India`) attribution, monitor API stability, and complete Workstream 2 multi-provider reliability/historical-hourly ingestion so Indian NAQI `coverage_verified` gaps are solved responsibly.
3. **Secret Management & JWT Rotation Runbook:**
   - Provision `AIRA_JWT_SECRET`, `AIRA_ASSISTANT_GATEWAY_TOKEN`, `GEMINI_API_KEY`, `DATA_GOV_IN_API_KEY`, and `OPENAQ_API_KEY` from a secrets manager (AWS Secrets Manager / GCP Secret Manager / Vault) — never `.env` files baked into Docker images.
   - Document and drill emergency key rotation (rotating `AIRA_JWT_SECRET` + forcing session invalidation, revoking leaked upstream API keys, and setting billing caps on Gemini API).
4. **Database Backups, PITR & Multi-AZ Persistence:**
   - Provision managed PostgreSQL 16+ with TLS (`sslmode=verify-full`), automated encrypted daily snapshots + Point-in-Time Recovery (PITR), and a tested restore drill.
   - Provision Redis 7+ with ACL password, TLS (`rediss://`), and high-availability failover for rate limits/quotas.
5. **Data Retention, Deletion & Privacy Compliance (DPDP Act 2023 / GDPR):**
   - Add automated retention purging for expired `auth_sessions` / `auth_verification_tokens`, full account deletion (`DELETE /api/v1/auth/me` or equivalent self-service deletion cascade verification covering `household_profiles` + `impact_events`), an operator audit script for legacy quarantined `owner_user_id=NULL` rows (`LEGACY_UNOWNED_DATA_POLICY`), and formal legal review of the Privacy Policy, Terms of Service, and non-medical liability disclaimers.
6. **Product Completion (Workstreams 2–5):**
   - Replace demo-only `NeighbourhoodCirclePage` metrics and `IndoorAirCoachPage` simulated room nodes (Workstreams 3–4) before commercial launch or keep them behind explicit non-production/demo flags, and add observability (structured log shipping, latency/error alerting, synthetic probes).

---

## 5. Render Deployment Architecture & Blueprint (`render.yaml`)

The root [render.yaml](../render.yaml) Blueprint defines Aira's commercial Render topology in the `singapore` region (static frontend runs on Render's global CDN):

| Resource | Render Type / Plan | Root / Publish | Build / Migration / Start | Health / Routing |
|---|---|---|---|---|
| `aira-postgres` | PostgreSQL `16` / `basic-256mb` (`ipAllowList: []`) | Managed DB `aira` | Provisioned first; `AIRA_DATABASE_URL` wired via `fromDatabase` (`postgres://` normalized to `postgresql+psycopg://`) | Private network only |
| `aira-redis` | Key Value / `starter` (`noeviction`, `ipAllowList: []`) | Managed Redis-compatible | `AIRA_REDIS_URL` wired via `fromService` | Private network only |
| `aira-api` | Web Service (`runtime: python`, `PYTHON_VERSION: 3.12.7`, `plan: starter`) | `rootDir: backend` | Build: `pip install -r requirements.txt` • Pre-deploy: `alembic upgrade head` • Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 2 --proxy-headers --forwarded-allow-ips="127.0.0.1"` | `healthCheckPath: /api/v1/ready` |
| `aira-web` | Static Site (`runtime: static`, `NODE_VERSION: 22`) | `staticPublishPath: dist` | `SKIP_INSTALL_DEPS=true`, Build: `npm ci && npm run build` | Rewrite `/* -> /index.html` |

### Blueprint Deployment & Manual Dashboard Variables

1. **Choose Domain Topology (`.onrender.com` Public Suffix Constraint & External Rewrite Evaluation):**
   - Because `*.onrender.com` sits on the browser Public Suffix List, browsers forbid `Domain=onrender.com`, frontend JS on `aira-web.onrender.com` cannot read a host-only `aira_csrf_token` cookie set by `aira-api.onrender.com`, and third-party cookie restrictions block cross-site cookies between separate `.onrender.com` hosts.
   - **Static Site `/api/*` External Rewrite Evaluation (Not Recommended / Unverified Live):** Adding a Render Static Site rule (`source: /api/* -> destination: https://<api>.onrender.com/api/*`, `action: rewrite`) before `/* -> /index.html` cannot configure custom header preservation (`Host`, `Origin`, `X-Forwarded-*`), `Set-Cookie` handling, or `POST` body proxying in `render.yaml`, and Render documents Static Site routes as CDN path rewrites rather than a configurable reverse proxy. Because no live Render deployment has been executed, authentication behavior under an external static-site rewrite (`POST` bodies, `Authorization`, `Cookie`, `Set-Cookie`, reload/rotation/logout, and `Host`/`Origin`/IP propagation) is **unverified**; therefore `render.yaml` retains **only** `/* -> /index.html`.
   - **Supported Render Production Topology (Custom Apex Subdomains — Verified in Local Chrome E2E):** Bind custom domains under a single domain you control, such as `https://app.<your-domain>` (`aira-web`) and `https://api.<your-domain>` (`aira-api`). Keep `AIRA_AUTH_COOKIE_DOMAIN` unset (so `HttpOnly` `aira_refresh_token` stays strictly host-only on `api.<your-domain>`) and set `AIRA_AUTH_CSRF_COOKIE_DOMAIN="<your-domain>"` so `document.cookie` on `app.<your-domain>` reads `aira_csrf_token` while requests stay first-party same-site (`SameSite=Lax; Secure`), working cleanly even when third-party cookies are disabled.
   - **Alternative Same-Origin Proxy Topology:** Deploy a dedicated reverse-proxy Web Service (such as Nginx or Caddy) or edge worker routing `https://app.<your-domain>/api/*` -> `aira-api` and leave both `AIRA_AUTH_COOKIE_DOMAIN` and `AIRA_AUTH_CSRF_COOKIE_DOMAIN` unset.
2. **Sync Blueprint:** Create the Blueprint in Render from `main` ([render.yaml](../render.yaml)).
3. **Enter Manual (`sync: false`) Environment Variables in Render Dashboard:**
   - **On `aira-api`:**
     - `AIRA_CORS_ORIGINS`: **Mandatory** exact HTTPS origin(s) of the deployed frontend (e.g., `https://app.aira.example.com`, comma-separated; localhost/HTTP defaults are rejected at startup in production).
     - `AIRA_AUTH_CSRF_COOKIE_DOMAIN`: Apex domain (e.g., `aira.example.com`) for separated custom subdomains, or empty when terminating behind a same-origin proxy (`onrender.com` / public suffixes and mismatched domains against `AIRA_CORS_ORIGINS` fail validation).
     - `DATA_GOV_IN_API_KEY`: Optional server-only CPCB API key (leave empty to keep station feed `unconfigured`).
     - `OPENAQ_API_KEY`: Optional server-only OpenAQ v3 key.
     - `GEMINI_API_KEY`: Leave empty until gateway controls, budget alerts, and legal review are ready.
     - `AIRA_ASSISTANT_GATEWAY_TOKEN`: Required (`>=16` chars) only when enabling `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`.
   - **On `aira-web`:**
     - `VITE_API_BASE_URL`: Exact HTTPS base URL of `aira-api` (e.g., `https://api.aira.example.com` or same-origin URL), then trigger a Static Site rebuild (`npm ci && npm run build`) so Vite embeds the target URL cleanly.
4. **Production Security, Proxy Trust Boundary & Database Enforcement:**
   - **Render Proxy Trust Limitation & Visitor IP Unavailability:** Render documents that public web traffic traverses Cloudflare and Render load balancers (passing `X-Forwarded-For` while applications observe proxy peers) and that services in the same workspace and region share a private network without a documented, isolated Render-ingress-only CIDR or cryptographic proxy authentication. `CF-Connecting-IP`, `True-Client-IP`, and `X-Forwarded-For` are unsigned caller-transmitted headers from FastAPI's viewpoint, and `CF-Ray` is purely a tracing identifier. Trusting broad RFC1918/CGNAT ranges (`10.0.0.0/8`, `100.64.0.0/10`, `172.16.0.0/12`, `192.168.0.0/16`) would let any sibling private-network service spoof `X-Forwarded-For` before Uvicorn processes it. Consequently, `render.yaml` retains loopback-only `--forwarded-allow-ips="127.0.0.1"` and `AIRA_TRUSTED_PROXY_CIDRS="[]"`, and **no trustworthy individual visitor IP is available in the current Render deployment** (`resolve_trusted_visitor_ip()` models visitor IP as unavailable / shared ingress and skips per-IP buckets so legitimate users behind Render's shared proxy never throttle each other).
   - **Layered Identity & Route-Global Rate Limiting:**
     - **Account / token / user buckets (`429 rate_limit_exceeded`, `60s` window):** Every authentication endpoint applies keyed HMAC-SHA256 pseudonymous counters (keyed from `AIRA_JWT_SECRET`; plaintext emails, passwords, tokens, and secrets never appear in Redis keys or logs): trimmed/lowercased email on `/register`, `/login`, `/resend-verification`, and `/password-reset/request`; SHA-256 token-digest HMAC on `/verify-email`, `/password-reset/confirm`, `/refresh`, and `/logout`; authenticated user-ID HMAC on `/logout-all` and `/me` (plus persistent `429 account_locked` lockouts on repeated failed logins).
     - **Distinct route-global protection (`429 service_rate_limit_exceeded`):** Each route maintains an independent capacity budget (`60s` for `/login`, `/refresh`, `/logout`, `/logout-all`, `/me`; `3600s` for `/register`, `/verify-email`, `/resend-verification`, `/password-reset/request`, `/password-reset/confirm`) protecting backend DB/Argon2 capacity against rotating-account or bogus-token floods.
     - **Redis TTLs & Fail-Closed Production Behavior:** Redis keys live `60s` (per-account/per-route minute windows), `3600s` (hourly route-global auth windows), or `86400s` (daily Ask Aira user quotas). Production requires reachable Redis and fails closed with `503 rate_limiter_unavailable`—never falling back to in-process memory.
     - **Prerequisite for Per-Visitor IP Throttling:** Genuine per-visitor IP rate limiting behind Render requires provisioning either an authenticated edge layer (e.g., Cloudflare Authenticated Origin Pulls mTLS sidecar on `127.0.0.1`, or cryptographically signed visitor-identity headers with short timestamp windows plus blocked direct origin access) before setting narrow trusted-proxy rules, or configuring Cloudflare/WAF edge rate-limiting rules directly.
   - `AIRA_AUTH_COOKIE_SAMESITE="lax"` + `AIRA_AUTH_COOKIE_SECURE="true"` operates in first-party same-site mode; public suffix cookie domains (`.onrender.com`, `vercel.app`, etc.) fail `Settings` validation.
   - `AIRA_GEMINI_PUBLIC_ACCESS_MODE` stays `"disabled"` (`503`) and `AIRA_REQUIRE_VERIFIED_EMAIL_FOR_WRITES` remains `"false"` until gateway quotas and a real transactional `EmailProvider` are configured.
   - Production `aira-web` builds (`import.meta.env.PROD`) enforce `"live"` mode via `isProductionDemoDisabled()` and never silently fall back to sample fixtures.
   - **Strict PostgreSQL & Origin Requirements:** `Settings(env="production")` and `create_app()` unconditionally enforce `settings.is_postgresql` (rejecting all SQLite URLs, unsupported schemes, and malformed URIs), and require explicit HTTPS non-localhost `AIRA_CORS_ORIGINS` (plus CSRF domain alignment when set).

### Deployment Verification & Safe Recovery

- **Verify after deploy:** Confirm `GET https://<api>/api/v1/health` and `GET https://<api>/api/v1/ready` return `200 OK`, `/docs` returns `404`, unauthenticated `/api/v1/household/profiles` returns `401`, and `POST /api/v1/auth/register` -> `GET /api/v1/auth/me` works with `Access-Control-Allow-Origin` matching `AIRA_CORS_ORIGINS`.
- **Failed migrations & recovery:** `preDeployCommand: alembic upgrade head` aborts deploy cutover on failure so incompatible workers never start. For recovery after destructive schema changes, do **not** execute blind `alembic downgrade` against production data—restore `aira-postgres` from a managed Render snapshot / PITR restore point and roll back `aira-api` to the matching commit.

---

## 6. Repository Size Budget (< 10 MB Gate)

- **Hard limit:** Git-tracked working-tree size (`git ls-files -z | xargs -0 -r du -b | awk '{s += $1} END {print s}'`) must stay strictly below **10 MB** across Stage 1A/1B and future stages without rewriting Git history.
- **Protected assets retained intentionally:** Approved photography (`src/assets/images/*`), prototype design specs (`design/*`), lockfiles (`package-lock.json`, `bun.lock`), CPCB provenance documentation, test fixtures, and security docs.
- **Excluded by `.gitignore`:** `node_modules/`, `dist/`, `build/`, `backend/.venv/`, `.venv/`, `__pycache__/`, `.pytest_cache/`, `.coverage`, `htmlcov/`, `coverage.xml`, `*.db`, `*.sqlite*`, `backend/data/`, `*.log`, `*.tmp`, `tmp/`, and `.env*` (except `.env.example`).

---

## 7. Release Verification Status

CI runs automatically across **5 mandatory jobs** in [.github/workflows/ci.yml](../.github/workflows/ci.yml): `backend-postgres` (`postgres:16-alpine` + `redis:7-alpine`), `backend-sqlite`, `frontend`, `security-audits`, and `browser-e2e` (mandatory headless Chrome authentication E2E).

### Latest verified source commit

| Field | Value |
|---|---|
| **Source Commit SHA** | `b2b3b06933d21e7ffb1031685b027d8e1a834339` |
| **CI Run ID** | `46234413056` |
| **Branch** | `main` |
| **Commit message** | Implement layered identity rate limiting and mandatory Chrome browser E2E CI job |
| **Tracked working tree size** | `6,074,674` bytes (`6.074674 MB` / `5.793261 MiB` — `3,925,326` bytes under 10 MB cap) |
| **`.git` object storage** | `3.48 MiB` loose (`658` objects) + `3.56 MiB` pack (`70` objects) via `git count-objects -vH` |

### 5-job CI results (Run `46234413056`)

| Job | Result | Job ID | Verified Scope & Outcome |
|---|---|---|---|
| Backend Tests & Migrations (PostgreSQL 16 + Redis 7) | ✅ `success` | `141257160303` | Empty Postgres 16 Alembic lifecycle (`upgrade head` -> `upgrade head` -> `downgrade base` -> `upgrade head`), **`202 passed, 1 skipped`** (`test_browser_auth_e2e` runs in its own dedicated job) |
| Backend Tests & Migrations (SQLite) | ✅ `success` | `141257160244` | Empty SQLite Alembic lifecycle (`upgrade head` -> `upgrade head` -> `downgrade base` -> `upgrade head`), **`199 passed, 4 skipped`** (Postgres/Redis/Browser CI-specific tests) |
| Frontend Typecheck, Tests & Production Build | ✅ `success` | `141257160080` | `tsc --noEmit`, **`20 passed, 0 failed, 0 skipped`**, production Vite build & `dist/` secret scan clean |
| Dependency Audits & Secret Scan | ✅ `success` | `141257160347` | `pip-audit` (prod + dev), `npm audit` (prod + full: 0 vulns), Gitleaks secret scan (`No leaks detected`) |
| Mandatory Chrome Browser Authentication E2E | ✅ `success` | `141257160262` | `browser-actions/setup-chrome` (`v2.2.0` SHA-pinned, `Google Chrome for Testing 158.0.8127.88`), `AIRA_REQUIRE_BROWSER_E2E=1`, **`1 passed in 6.60s`** (not skipped) |

### Test execution matrix (CI vs. local)

| Suite / Check | Local Execution (`200 passed, 3 skipped`) | CI Execution (5-Job Pipeline) |
|---|---|---|
| Core backend + layered rate-limiting + Render Blueprint tests | ✅ Executed locally (SQLite) | ✅ Executed in both `backend-sqlite` and `backend-postgres` |
| Live PostgreSQL 16 migrations, `ck_impact_events_confirmed_only`, & `test_multi_worker_shared_rate_limiting_and_redis_ci` (Redis 7 part) | ⏭️ Skipped locally when local Postgres/Redis env vars are unset | ✅ Executed & enforced (`AIRA_REQUIRE_POSTGRES_TESTS=1`, `AIRA_REQUIRE_REDIS_TESTS=1`) in `backend-postgres` |
| Mandatory Chrome browser auth E2E (`test_browser_auth_e2e.py`, `AIRA_REQUIRE_BROWSER_E2E=1`) | ✅ Passed locally (`Chrome 158.0.8127.88`) | ✅ Enforced & passed in `browser-e2e` job (missing prerequisites fail CI, never skip) |
| Frontend TypeScript checks, 20 `tsx` adapter tests, `VITE_API_BASE_URL` build inlining, & secret scan | ✅ Passed locally | ✅ Enforced in `frontend` job (plus explicit non-localhost inlining inside `browser-e2e` and local verification) |
| `pip-audit` & `npm audit` | ✅ Passed locally (0 vulnerabilities) | ✅ Enforced in `security-audits` job |
| Gitleaks full-history secret scan | ⏭️ Not installed locally | ✅ Enforced in `security-audits` job |

### Mandatory Chrome E2E (`browser-e2e`) verification scope

`test_real_browser_custom_subdomain_auth_with_third_party_cookies_blocked` executes end-to-end in headless Chrome with `--test-third-party-cookie-phaseout` and `block_third_party_cookies: true` across HTTPS custom subdomains (`https://app.aira.test` <-> `https://api.aira.test`) and an untrusted third-party origin (`https://evil.attacker.invalid`):
1. Registration creates user account and starts authenticated session without logging credentials/tokens.
2. `aira_csrf_token` cookie (`Domain=.aira.test`, `HttpOnly=false`) is readable by frontend JS; `aira_refresh_token` (`Domain=api.aira.test`, `Path=/api/v1/auth`, `HttpOnly=true`, `Secure=true`, `SameSite=Lax`) is invisible to `document.cookie`.
3. Zero JWT / `access_token` / `refresh_token` values persist in `localStorage` or `sessionStorage`.
4. Full browser reload silently restores the session via `/api/v1/auth/refresh` and rotates both refresh and CSRF cookies.
5. Navigating to `https://evil.attacker.invalid` sees zero auth cookies, credentialed cross-origin refresh fails, and the legitimate session cookie remains unrotated.
6. Sign-out revokes the session, clears both cookies in Chrome's jar and `document.cookie`, and reload stays signed out.

### Live Render deployment status

An actual Render cloud deploy has **not** yet been executed. Run the manual post-Blueprint verification steps in Section 5 once services are provisioned in the Render dashboard.

