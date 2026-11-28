# Aira — Clean Air Intelligence Companion

A calm, botanical-minimalist web companion that helps households interpret local air quality data and plan practical daily adjustments across home, commute, and outdoor activity windows.

## Setup

### Frontend (React + Vite)

```bash
npm install
npm run dev
```

For production builds:

```bash
npm run build
```

### Backend (Python + FastAPI)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Run backend tests:

```bash
cd backend
source .venv/bin/activate
pytest
```

Copy `.env.example` to `.env` when configuring local environment overrides (`AIRA_ENV`, `AIRA_LOG_LEVEL`, `AIRA_CORS_ORIGINS`, `AIRA_DATABASE_URL`, `GEMINI_API_KEY`).

#### Phase 1 System Endpoints
- `GET /api/v1/health` — Process liveness check.
- `GET /api/v1/ready` — Readiness check verifying SQLite connectivity.

#### Phase 2 Environmental Data Integration
- `GET /api/v1/environmental/snapshot?location=...` (or `latitude` & `longitude`) — Returns raw-normalized ground-station observations and model forecasts with explicit source attribution, original units, timestamps, freshness flags, and unavailability warnings.
- **Model Forecasts (`forecast`):** Open-Meteo Geocoding, Air Quality (CAMS: PM2.5, PM10, NO₂, O₃, SO₂, CO, EAQI, US AQI), and Weather (temperature, humidity, 10m wind, boundary-layer height). Keyless; explicitly marked `is_indian_naqi: false` and never labeled as CPCB observations.
- **Ground Observations (`measured`):** Official Indian CPCB real-time feed via `data.gov.in` resource `3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69` (requires `DATA_GOV_IN_API_KEY`), with OpenAQ v3 radius lookup fallback (requires `OPENAQ_API_KEY`, preserving provider & CC BY attribution). Unknown units are preserved explicitly as `unknown`, individual pollutant staleness is tracked separately, and absent/failed feeds report `unconfigured` or `unavailable` without forecast substitution.

#### Phase 3 Indian AQI Interpretation Engine
- `GET /api/v1/air-quality/interpretation?location=...` — Evaluates measured station observations with the deterministic CPCB NAQI engine (`PM2.5`, `PM10`, `NO2`, `SO2`, `CO`, `O3`, `NH3`, `Pb`), failing closed unless `coverage_verified=true` is explicitly confirmed alongside exact units (`mg/m³` for CO, `µg/m³` otherwise), 24h vs. 8h (`CO`/`O3`) averaging periods, >=16h data coverage, and >=3 valid pollutants including `PM2.5` or `PM10`.
- **Official CPCB methodology (verified against `AQI-Calculator.xlsx` & CPCB CUPS/82/2014-15):**
  - *Concentration truncation ($C_p$):* Concentrations are truncated toward zero before breakpoint lookup—integer (`0` decimals) for `PM2.5`, `PM10`, `NO2`, `SO2`, `O3`, `NH3`, and `0.1` (`1` decimal) for `CO` and `Pb`—so all inputs map cleanly into published stepped brackets (`0–400`, Good through Very Poor) with zero inter-bracket gaps.
  - *Sub-index rounding:* Interpolated sub-indices use `ROUND_HALF_UP` integer rounding (matching Excel `ROUND(..., 0)` in `AQI-Calculator.xlsx`).
  - *Ozone 1-hour fallback:* When truncated 8-hour `O3 > 208 µg/m³`, scoring switches to a verified 1-hour `O3` reading (still subject to `>=16h` station coverage); if the 1-hour reading is absent, `O3` returns `insufficient_data` rather than scoring from the 8-hour average.
- **Engineering conservatism & source-validation limits:**
  - *Open-ended Severe intervals (`>BP_400`, e.g. `PM2.5 > 250`):* Although `AQI-Calculator.xlsx` includes workbook-specific Band 6 bounds (`251–380` PM2.5, `749–1000` O3), CPCB's published CUPS/82/2014-15 report defines Severe as open-ended (`250+`, etc.). Aira retains the measured concentration and `category: "Severe"` (`exceeds_severe_threshold: true`) while withholding an unverified numeric score (`aqi: null`).
  - *Unverified live feeds:* Single-timestamp `data.gov.in` (`pollutant_avg` + `last_update`) and OpenAQ `/latest` feeds do not establish 16-hour coverage or averaging periods, so the interpreter reports `insufficient_data` rather than computing unverified NAQI or substituting Open-Meteo forecasts.

## Implemented Screens

- **Today (`today`)** — Household air briefing, station switcher, AQI/PM2.5 forecast chart, priority recommendations, family member cards, Ask Aira quick entry, and printable/downloadable family report.
- **Onboarding (`onboarding`)** — 4-step household setup wizard (Location, Household & Sensitivities, Daily Routine, Equipment & Budget) persisted to local storage.
- **Routine Radar (`routine-radar`)** — 24-hour trajectory chart, Original vs. Suggested routine comparison, cleanest outdoor windows, practical swaps, and trade-offs explainer.
- **Indoor Air Coach (`indoor-air-coach`)** — Multi-room zone cards distinguishing `Measured`, `Estimated`, and `Unavailable` nodes, 24-hour indoor/outdoor chart, botanical realism card, priority actions, and Free / Low-cost / Equipment-based habits.
- **Impact Receipts (`impact-receipts`)** — Weekly rhythm visualization, sustainable alternatives adopted, filterable action receipts with expandable calculation assumptions, and environmental transparency notes.
- **Neighbourhood Circle (`neighbourhood-circle`)** — Aggregate-only collective goals, community clean-air challenges, and micro-action pledges.
- **Ask Aira (`ask-aira`)** — Conversational guidance stream with embedded action cards, suggested prompts, live indoor/outdoor context, and error recovery.
- **Profile & Settings (`settings-profile`)** — Household member and schedule management, location preferences, notification controls, data source sync status, privacy toggles, and onboarding re-entry.

## Architecture & Service Layer

All data access and conversational AI calls go through typed service abstractions in `src/services/airaService.ts` (`airQualityService`, `routineService`, `indoorCoachService`, `impactService`, `communityService`, `householdService`, `assistantService`), structured for seamless replacement with a FastAPI backend and server-side Gemini integration without storing secrets in frontend code.

## Demo Data & Transparency Notes

- Station readings, hourly forecasts, indoor telemetry, and community metrics in this frontend build use demonstration sample data clearly labeled as `Sample` or `Demo`.
- Estimates (such as avoided CO₂e from metro commutes) display their underlying assumptions in expandable drawers.
- Individual habits protect indoor breathing zones and support sustainable routines; they do not directly lower neighborhood-wide AQI readings.
