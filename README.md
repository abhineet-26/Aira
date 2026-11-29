<div align="center">

# Aira — Clean Air Intelligence Companion

*Understand your air. Make better everyday decisions.*

A calm, botanical-minimalist web application that pairs verified ground-station air-quality observations, atmospheric model forecasts, and deterministic household rules to guide daily routines without fabricating health claims or AQI metrics.

[![Aira CI](https://github.com/abhineet-26/Aira/actions/workflows/ci.yml/badge.svg)](https://github.com/abhineet-26/Aira/actions/workflows/ci.yml)
![React 19](https://img.shields.io/badge/Frontend-React%2019%20%2B%20TypeScript-163d32?style=flat-square)
![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%2B%20Python%203.12-2f5e4d?style=flat-square)
![PostgreSQL 16 + Redis 7](https://img.shields.io/badge/Data-PostgreSQL%2016%20%2B%20Redis%207-3b6e5c?style=flat-square)

**[Live Application](https://aira-web-cf9b.onrender.com)** · **[Repository](https://github.com/abhineet-26/Aira)** · **[Architecture](docs/architecture.md)** · **[API Reference](docs/api_reference.md)** · **[Release Readiness](docs/release_readiness.md)**

<br />

<img src="docs/screenshots/today-dashboard.webp" alt="Aira Today Dashboard running live on Render showing CPCB Indian NAQI fail-closed provenance and Open-Meteo atmospheric forecasts" width="960" />

</div>

---

## Overview

Households rarely struggle with a lack of raw pollution numbers—they struggle to interpret what mixed air-quality indices mean for their actual day. Regional AQI feeds omit averaging-period context, forecast models look interchangeable with official monitoring stations, and generic advice blurs personal exposure reduction with emissions savings.

Aira separates **measured ground observations**, **atmospheric dispersion forecasts**, and **personal household routines** inside one calm, multi-user web workspace:

- Distinguishes official **CPCB Indian NAQI** eligibility from **Open-Meteo model forecasts** (`is_indian_naqi: false`) at the API, schema, and UI levels.
- Evaluates exposure protection and emissions reduction independently through **deterministic rules** rather than generative guessing.
- Tracks explicitly confirmed household actions with auditable **WRI India GHG Program** emission factors—recording `unquantified` honestly whenever inputs or factors do not justify a number.
- Persists household profiles, room readings, and action receipts behind multi-user **Argon2id authentication**, rotating `HttpOnly` sessions, CSRF protection, and strict per-user ownership isolation.

> **Project Status Notice:** Aira is deployed on Render (`https://aira-web-cf9b.onrender.com`) as a live portfolio/demo environment with Stage 1A (PostgreSQL 16 + Alembic + Redis rate limiting + 5-job CI) and Stage 1B (multi-user auth + `owner_user_id` isolation) complete and fail-closed. Transactional email delivery SaaS, commercial data licensing, and privacy/legal readiness remain incomplete; Aira is **not** ready for public commercial launch.

---

## Key Capabilities

All screenshots below were captured directly from [aira-web-cf9b.onrender.com](https://aira-web-cf9b.onrender.com) (`1440×900` desktop and `390×844` mobile) with no synthetic edits or private account data.

<table>
  <tr>
    <td width="55%" valign="top">
      <h3>Today Dashboard & Responsive Mobile View</h3>
      <p><strong>Status:</strong> Functional live backend integration (with optional sample mode in non-production builds).</p>
      <p>Displays verified station status or fail-closed <code>Insufficient 16h Data</code> notices alongside Open-Meteo model forecasts, interactive D3 trajectory charts, deterministic family priorities, and household air summaries. Adapts from multi-column wide desktops to single-column mobile screens.</p>
    </td>
    <td width="45%" valign="top">
      <img src="docs/screenshots/today-mobile.webp" alt="Aira responsive mobile view with D3 24-hour trajectory chart" width="240" />
    </td>
  </tr>
</table>

<details open>
<summary><strong>Explore All Application Screens</strong></summary>

| Screen | Role & Capabilities | Implementation Status | Preview |
|---|---|---|---|
| **Routine Radar** | Cross-references 3-hour Open-Meteo dispersion horizons and deterministic Phase 4 rules into `Exposure Protection` vs. `Emissions Reduction` actions. | Live ground/forecast + Phase 4 rule evaluation; side-by-side schedule comparison slots use fixed demonstration templates. | <img src="docs/screenshots/routine-radar.webp" alt="Routine Radar live forecast windows and Phase 4 rules" width="420" /> |
| **Indoor Air Coach** | Logs measured or estimated room-level PM2.5/PM10 readings to authenticated household profiles, surfaces ventilation guidance, and includes an evidence-based botanical realism note. | Persisted room observations and Phase 4 indoor actions are live; sample hardware node pairing cards (`Pair` / `Boost`) and habits catalog are demo/simulation surfaces. | <img src="docs/screenshots/indoor-air-coach.webp" alt="Indoor Air Coach persisted room logger and ventilation chart" width="420" /> |
| **Impact Receipts** | Records explicitly confirmed actions (`confirmed_completed: true`), separates exposure habits from emissions shifts, and renders 7-day rhythm buckets with WRI India emission-factor provenance. | Full authenticated backend ledger, idempotency deduplication, and timezone-aware aggregation (`/api/v1/impact/*`). Unauthenticated visitors see a fail-closed sign-in prompt. | <img src="docs/screenshots/impact-receipts.webp" alt="Impact Receipts ledger showing sign-in isolation prompt and methodology breakdown" width="420" /> |
| **Neighbourhood Circle** | Illustrates privacy-preserving collective goals, zero-idling school zones, and household participation totals. | **Demo / simulation only** (clearly badged in UI); reads the household's saved opt-in preference flag without claiming real neighborhood impact. | <img src="docs/screenshots/neighbourhood-circle.webp" alt="Neighbourhood Circle simulation view" width="420" /> |
| **Ask Aira** | Conversational guidance backed by live environmental telemetry, deterministic Phase 4 context, optional server-side Gemini explanations, and automatic `deterministic_fallback`. | Authenticated endpoint with per-user minute/daily quotas (`AIRA_GEMINI_PUBLIC_ACCESS_MODE="disabled"` by default in production unless gateway-enabled). | <img src="docs/screenshots/ask-aira.webp" alt="Ask Aira conversational workspace and live context sidebar" width="420" /> |
| **Profile & Settings + Onboarding** | 4-step household wizard, member sensitivity management, tri-state (`true` / `false` / `null`) capability controls, and inline authentication controls (`Sign In`, `Register`, email token verify, password reset). | Live PostgreSQL-backed auth, household CRUD, and member management (`/api/v1/auth/*`, `/api/v1/household/*`). | <img src="docs/screenshots/profile-settings.webp" alt="Sanctuary Profile and Account Access controls" width="420" /> |

</details>

---

## How Aira Works

```mermaid
flowchart LR
    Sources["Environmental Sources<br/>(data.gov.in CPCB · OpenAQ v3 · Open-Meteo)"] --> Validate["Validation & Provenance<br/>(Unit checks · Freshness · Coverage proof)"]
    Validate --> NAQI["Phase 3: CPCB NAQI Engine<br/>(Deterministic · Fails closed &lt; 16h)"]
    Validate --> Decision["Phase 4: Decision Engine<br/>(Exposure vs. Emissions rules)"]
    Household["Authenticated Household State<br/>(PostgreSQL 16 · owner_user_id)"] --> Decision
    NAQI --> Decision
    Decision --> Assistant["Phase 6: Ask Aira<br/>(Optional Gemini + Deterministic Fallback)"]
    Decision --> UI["React 19 + D3 Workspace"]
    Assistant --> UI
```

1. **Environmental data sources** — Fetches geocoding, air-quality, and boundary-layer weather forecasts from Open-Meteo alongside official Indian ground observations (`data.gov.in` CPCB feed, with OpenAQ v3 radius fallback) through a TTL-cached `httpx2` client.
2. **Validation & provenance** — Preserves original units (marking unrecognized units `unknown`), tracks per-pollutant staleness independently (`is_stale`), and enforces exact origin flags so forecasts never pose as ground measurements.
3. **Deterministic air-quality & recommendation engines** — Computes Indian NAQI strictly when 16h+ verified coverage and pollutant requirements are met (Phase 3), then evaluates prioritized `exposure_protection` and `emissions_reduction` rules in pure deterministic Python (Phase 4).
4. **Optional Gemini explanations** — In Phase 6, `POST /api/v1/assistant/ask` formats pre-verified telemetry and deterministic rules into grounded explanations via Gemini Interactions API v1 (with prompt-injection sanitization, schema guardrails, and automatic deterministic fallback).
5. **User-facing application** — Presents honest `live` vs. `demo` views via typed service adapters in [src/services/](src/services/), holding JWT access tokens strictly in browser memory.

---

## Data Integrity & Safety

Aira encodes strict truthfulness boundaries directly into backend validators, response models, and frontend adapters:

- **Measured observations vs. forecasts:** Open-Meteo CAMS air quality (`PM2.5`, `PM10`, `EAQI`, `US AQI`) and weather data always carry `is_indian_naqi: false` and are displayed separately from Indian ground-station telemetry.
- **Fail-closed CPCB NAQI scoring:** Phase 3 computes an official Indian NAQI only when `is_stale=false`, `coverage_verified=true`, exact units (`mg/m³` for `CO`, `µg/m³` otherwise), >=16-hour averaging coverage, and >=3 valid pollutants including `PM2.5` or `PM10` are established. Single-timestamp station snapshots (such as OpenAQ `/latest` or `data.gov.in` snapshots without coverage proof) fail closed as `insufficient_data`—which is visible live on the deployed dashboard above.
- **Deterministic core, constrained LLM:** AI explanations cannot invent AQI scores, override deterministic rule rankings, omit uncertainty disclaimers, or offer medical directives.
- **No fabricated emissions or health benefits:** Phase 7 (`/api/v1/impact/*`) requires `confirmed_completed: true` (`extra="forbid"`), quantifies only trips backed by published **WRI India / CII / TERI** tailpipe factors (`walk`, `cycle`, `suburban_rail`), explicitly sets `avoided_emissions_kg_co2: null` (`unquantified`) for missing inputs or `metro_mrts`/`bus_city`/`carpool`/`idling_avoidance`, and separates personal **exposure protection** from **emissions reduction**—never claiming individual household actions lower neighborhood-wide AQI.

> For detailed formula reconciliation, breakpoint truncation assumptions, and the frozen `phase7-v1` impact contract, see [docs/architecture.md](docs/architecture.md), [docs/api_reference.md](docs/api_reference.md), and [backend/docs/phase7_impact_api_contract.md](backend/docs/phase7_impact_api_contract.md).

---

## Technology Stack

| Layer | Technologies Used in This Repository |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), D3 v7 (`d3`), Lucide Icons (`lucide-react`), Motion |
| **Backend** | Python 3.12, FastAPI, Uvicorn, Pydantic v2 & `pydantic-settings`, SQLAlchemy 2.0, `httpx2`, `python-dotenv` |
| **Database & Infrastructure** | PostgreSQL 16+ (`psycopg[binary]` v3) in production, Alembic (`alembic`), SQLite (WAL + foreign-key pragmas) for local dev/test, Redis 7 (`redis-py`) rate limiting, Docker & Docker Compose (`backend/Dockerfile`, `docker-compose.yml`), Render Blueprint (`render.yaml`) |
| **AI Integration** | Server-side Google Gemini Interactions API v1 (`gemini-4-hydrogen` default via `backend/app/services/assistant.py`, deterministic fallback when unconfigured/unavailable) |
| **Testing & CI** | Pytest, Node `tsx --test` adapter/client suite, `tsc --noEmit`, `pip-audit`, `npm audit`, Gitleaks secret scan, and 5-job GitHub Actions workflow including mandatory headless Chrome E2E (`.github/workflows/ci.yml`) |

---

## Architecture & Security

- **API & Single-Origin Serving:** FastAPI exposes versioned `/api/v1/*` routes (`auth`, `environmental`, `air-quality`, `recommendations`, `household`, `impact`, `assistant`, `health`, `ready`) alongside static serving and SPA client-route fallback for the Vite `dist/` bundle (`backend/app/main.py`)—preserving JSON `404` responses on unknown `/api/*` paths and disabling Swagger/OpenAPI (`/docs`, `/redoc`, `/openapi.json`) when `AIRA_ENV="production"`.
- **Database & Safe Migrations:** Production enforces PostgreSQL 16+, skips `Base.metadata.create_all()`, and runs Alembic (`backend/alembic/versions/`) serialized via `pg_advisory_xact_lock`. Legacy pre-auth rows remain quarantined (`owner_user_id = NULL`, excluded from every authenticated query). See [docs/database_migrations.md](docs/database_migrations.md).
- **Distributed Rate Limiting & Proxy Boundary:** Production enforces Redis-backed rate limits and quotas (failing closed with `503 rate_limiter_unavailable` rather than falling back to per-process memory). Under Render's shared ingress proxy topology, `render.yaml` retains loopback-only `--forwarded-allow-ips="127.0.0.1"`, `--workers 1`, and `AIRA_TRUSTED_PROXY_CIDRS="[]"`, applying pseudonymous HMAC-SHA256 identity/token buckets plus independent route-global capacity limits.
- **Authentication & Ownership Isolation:**
  - **Password hashing:** Argon2id (`pwdlib` + `argon2-cffi`).
  - **Token & cookie design:** Short-lived HS256 `Bearer` access JWTs (`15 min`) kept **exclusively in client memory** (`localStorage` is never used for tokens), paired with rotating SHA-256 `HttpOnly; SameSite=Lax` refresh cookies (`family_id` reuse revocation) and double-submit `X-CSRF-Token` + strict `Origin`/`Referer` checks.
  - **IDOR prevention:** Every `/api/v1/household/*`, `/api/v1/impact/*`, and optional `household_id` lookup enforces `owner_user_id = current_user.id`, returning non-disclosing `404` on foreign or quarantined rows.
  - **Continuous Verification:** Automated CI enforces all backend SQLite + PostgreSQL 16 / Redis 7 tests, dependency & secret scans, frontend tests + `dist/` secret scan, and mandatory headless Chrome authentication tests (`AIRA_REQUIRE_BROWSER_E2E=1`) with third-party cookies blocked ([backend/tests/test_browser_auth_e2e.py](backend/tests/test_browser_auth_e2e.py)).

Full endpoint schemas and security matrices are documented in [docs/architecture.md](docs/architecture.md), [docs/api_reference.md](docs/api_reference.md), and [docs/release_readiness.md](docs/release_readiness.md).

---

## Run Locally

Verified setup workflow for **Ubuntu / Linux**:

### Prerequisites

- **Python 3.12+** (with `python3-venv` and `pip`)
- **Node.js 20+ / 22+** and **npm**
- *(Optional)* **Docker & Docker Compose** for the PostgreSQL 16 + Redis 7 container stack

### 1. Clone and Configure Environment

```bash
git clone https://github.com/abhineet-26/Aira.git
cd Aira
cp .env.example .env
```

`.env.example` configures safe local defaults (`AIRA_ENV="development"`, SQLite `sqlite:///./data/aira.db`, `GEMINI_API_KEY=""` for `deterministic_fallback`, `VITE_API_BASE_URL="http://localhost:8000"`).

### 2. Install Frontend Dependencies

```bash
npm ci
```

### 3. Set Up Python Virtual Environment & Backend Dependencies

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
```

### 4. Apply Database Migrations & Start Backend

```bash
# Inside backend/ with .venv active
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### 5. Start the Frontend Dev Server

From the repository root in a second terminal:

```bash
npm run dev
```

Open `http://localhost:3000` (or the Vite URL shown). *(Optional)* To run the multi-service PostgreSQL 16 + Redis 7 + FastAPI container stack:

```bash
docker compose up --build
```

### 6. Run Tests & Checks

```bash
# Backend tests (from backend/ with .venv active; add AIRA_REQUIRE_BROWSER_E2E=1 if Chrome is installed)
pytest -v --tb=short

# Frontend TypeScript check, unit/adapter tests, and production build (from repo root)
npm run lint
./node_modules/.bin/tsx --test src/services/__tests__/*.test.ts
npm run build
```

---

## Environment Variables

All `backend/app/core/config.py` settings use the `AIRA_` prefix unless noted as unprefixed server aliases.

| Category | Variable | Purpose / Constraints |
|---|---|---|
| **Required Production** | `AIRA_ENV` | `"production"` enables fail-closed routing, PostgreSQL enforcement, cookie security, and disabled `/docs`. |
| | `AIRA_DATABASE_URL` | PostgreSQL 16+ connection URI (Neon `?sslmode=require`; `postgresql://` normalized to `postgresql+psycopg://`). SQLite rejected in prod. |
| | `AIRA_REDIS_URL` | Redis URL for distributed rate limiting & Ask Aira daily quotas. Unreachable Redis fails closed (`503`). |
| | `AIRA_JWT_SECRET` | Random server secret (`>=32` chars). Unset/short omits `/auth`, `/household`, and `/impact` routes in production. |
| | `AIRA_DISTRIBUTED_RATE_LIMIT_ENABLED`, `AIRA_RATE_LIMIT_BACKEND` | Set `"true"` and `"redis"` in production (`"memory"` rejected in production). |
| | `AIRA_CORS_ORIGINS` | Explicit HTTPS origins (or leave unset on Render single-origin deployments to bind validated `RENDER_EXTERNAL_URL`). `*` rejected. |
| **Optional Provider Keys** | `DATA_GOV_IN_API_KEY` | Server-only API key for Indian CPCB feed via `data.gov.in` (unconfigured feed fails safely). |
| | `OPENAQ_API_KEY` | Server-only API key for OpenAQ v3 fallback stations. |
| **Optional Gemini AI** | `GEMINI_API_KEY` | Server-only Google Gemini API key (`x-goog-api-key`). Empty string triggers clean `deterministic_fallback`. |
| | `AIRA_GEMINI_MODEL` | Default `"gemini-4-hydrogen"`. |
| | `AIRA_GEMINI_PUBLIC_ACCESS_MODE` | `"disabled"` (default `503` in prod) or `"upstream_gateway_enforced"`. |
| | `AIRA_ASSISTANT_GATEWAY_TOKEN` | Required (`>=16` chars) only if `AIRA_GEMINI_PUBLIC_ACCESS_MODE="upstream_gateway_enforced"`. |
| **Local Development** | `VITE_API_BASE_URL` | Local backend URL (`http://localhost:8000`); leave unset in single-origin production builds for relative `/api/v1/*` requests. |
| | `VITE_AIRA_DATA_MODE` | `"live"` (default) or `"demo"` in non-production builds (`import.meta.env.PROD` enforces `"live"`). |

> **Secret-Handling Rule:** Never place `AIRA_JWT_SECRET`, `GEMINI_API_KEY`, `DATA_GOV_IN_API_KEY`, `OPENAQ_API_KEY`, `AIRA_DATABASE_URL`, `AIRA_REDIS_URL`, or `AIRA_ASSISTANT_GATEWAY_TOKEN` in `src/` or any `VITE_*` variable—Vite inlines all `VITE_*` values into client browser bundles.

Full variable reference: [docs/release_readiness.md](docs/release_readiness.md#2-environment-variables--secret-handling).

---

## Deployment

Aira uses a single-origin Blueprint in [render.yaml](render.yaml) designed to run on zero-cost tiers without a custom domain:

| Component | Configuration in `render.yaml` / External Setup |
|---|---|
| **Render Free Web Service (`aira-web`)** | Python `3.12.7` + Node `22` runtime. Runs `npm ci && npm run build && pip install -r backend/requirements.txt`, executes `cd backend && alembic upgrade head` before `uvicorn app.main:app --workers 1 --proxy-headers --forwarded-allow-ips="127.0.0.1"`, and serves both the built `dist/` React SPA and FastAPI `/api/v1/*` from one `*.onrender.com` origin. |
| **Render Free Key Value (`aira-redis`)** | Wired automatically via `AIRA_REDIS_URL` (`noeviction`, private access only) for distributed auth/API rate limiting and quotas. |
| **Neon Free PostgreSQL** | External TLS database configured manually via `AIRA_DATABASE_URL` (`?sslmode=require`), serialized at startup via `pg_advisory_xact_lock`. |

**Why single-origin?** `onrender.com` sits on the Public Suffix List, preventing cross-subdomain cookie sharing across separate Render services when third-party cookies are restricted. Serving `dist/` and `/api/v1/*` on the same hostname keeps both `aira_refresh_token` (`HttpOnly; Secure; SameSite=Lax`) and `aira_csrf_token` strictly host-only without requiring a custom domain.

**Free-tier limitations:** Render Free Web Services sleep after 15 minutes of inactivity (causing cold-start latency), Render Free Key Value is subject to provider availability and does not persist active windows across service restarts (failing closed if unreachable), and free-tier databases/caches do not provide managed production HA, multi-AZ failover, or guaranteed SLA/PITR SLAs. See [docs/release_readiness.md](docs/release_readiness.md#5-zero-cost-render--neon-deployment-architecture-renderyaml).

---

## Project Status & Limitations

- **Implemented & Verified:** Stage 1A infrastructure, Stage 1B Argon2id authentication + rotating refresh cookies + CSRF + per-user ownership isolation, Phase 2–7 core environmental/NAQI/decision/impact pipelines, single-origin Render Blueprint, and responsive layout across desktop, tablet, and mobile viewports.
- **Live Demo Context:** [aira-web-cf9b.onrender.com](https://aira-web-cf9b.onrender.com) is usable today as a working engineering project and portfolio demonstration.
- **Known Limitations:**
  - **No live transactional email delivery:** `MetadataOnlyEmailProvider` logs metadata only without sending real verification or password-reset emails (`AIRA_REQUIRE_VERIFIED_EMAIL_FOR_WRITES` remains `false`).
  - **Single-timestamp external feeds:** When configured live providers return single-timestamp snapshots without verified 16-hour capture history, Indian NAQI accurately reports `insufficient_data`.
  - **Simulation-only surfaces:** `Neighbourhood Circle`, preset comparison schedules in `Routine Radar`, and simulated room sensor nodes/actions remain demonstration UI features.
  - **Not commercial-launch ready:** Commercial data-provider licensing (Open-Meteo Commercial API, OpenAQ `commercialUseAllowed`, GODL-India attribution workflow), automated data-retention purging, formal privacy policy/legal review (DPDP/GDPR), secret rotation drills, and edge mTLS visitor-IP throttling remain prerequisite work.

---

## Documentation

| Document | Scope |
|---|---|
| [docs/architecture.md](docs/architecture.md) | End-to-end frontend/backend system design, service layers, CPCB vs. forecast separation, and Gemini guardrails |
| [docs/api_reference.md](docs/api_reference.md) | Complete `/api/v1/*` endpoint specifications, auth/CSRF headers, request/response schemas, and error codes |
| [docs/database_migrations.md](docs/database_migrations.md) | PostgreSQL 16+ vs. SQLite configuration, Alembic revision history, startup advisory locking, and legacy quarantine policy |
| [docs/release_readiness.md](docs/release_readiness.md) | Production fail-closed checklist, full environment variable table, Render Blueprint topology, and < 10 MB repo budget |
| [backend/docs/phase7_impact_api_contract.md](backend/docs/phase7_impact_api_contract.md) | Frozen Phase 7 (`phase7-v1`) Impact Tracking contract and WRI India emission-factor methodology |

---

## Roadmap

Outstanding workstreams required after Stage 1A/1B:

- **Transactional Email & Account Lifecycle:** Integrate a real email provider adapter (SES/Postmark/Resend/SMTP) with verified-email write enforcement (`AIRA_REQUIRE_VERIFIED_EMAIL_FOR_WRITES=true`) and scheduled cleanup of expired sessions/tokens.
- **Environmental Data Reliability (Workstream 2):** Implement multi-provider historical 16h/24h averaging pipelines to satisfy verified CPCB NAQI coverage cleanly alongside commercial provider licensing (`Open-Meteo`, `OpenAQ`).
- **Privacy-Preserving Community Features (Workstream 3):** Replace simulation data in `Neighbourhood Circle` with real anonymized neighborhood opt-in aggregates.
- **Hardware Sensor Integration (Workstream 4):** Connect authentic residential monitor telemetry for `Indoor Air Coach` room observations.
- **Commercial Production Operations (Workstream 5):** Add managed DB PITR backups, automated secret rotation, authenticated edge visitor-IP throttling, observability alerting, and formal legal/privacy compliance.

---

## Contributing, Security & License

- **Contributing:** Keep changes well-scoped, ensure `pytest`, `npm run lint`, `tsx --test src/services/__tests__/*.test.ts`, and `npm run build` pass cleanly, never commit `.env` files, local databases, build artifacts, or secrets, and preserve the repository's strict `< 10,000,000` byte tracked-file limit (`git ls-files`).
- **Security Reporting:** Do not open public GitHub issues for authentication, CSRF, IDOR, secret leakage, or injection vulnerabilities. Report security findings privately to the repository maintainer (`@abhineet-26`).
- **License:** No `LICENSE` file is currently present in this repository. All rights remain reserved by the repository owner unless an explicit license is added.
