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
- `GET /api/v1/air-quality/interpretation?location=...` — Evaluates measured station observations with the deterministic CPCB NAQI engine (`PM2.5`, `PM10`, `NO2`, `SO2`, `CO`, `O3`, `NH3`, `Pb`), failing closed unless `is_stale=false`, `coverage_verified=true`, exact units (`mg/m³` for CO, `µg/m³` otherwise), 24h vs. 8h (`CO`/`O3`) averaging periods, >=16h data coverage, and >=3 valid pollutants including `PM2.5` or `PM10` are established.
- **Citing conflicting CPCB sources & engineering assumptions:**
  - *Sub-index formula & genuine source reconciliation:* Aira uses CPCB stepped brackets (`0–400`, Good through Very Poor) and `ROUND_HALF_UP` integer rounding matching `ROUND(((I_Hi - I_Lo)/(BP_Hi - BP_Lo)) * (Cp - BP_Lo) + I_Lo, 0)` in the inspected workbook `https://app.cpcbccr.com/ccr_docs/AQI-Calculator.xlsx` (`PM2.5`: `31 -> 51`, `34 -> 56`, `45 -> 75`, `58 -> 97`, `60 -> 100`). Secondary CPCB publications conflict with the workbook: `CUPS/82/2014-15` instructs *"Subtract one from ILO, if ILO is greater than 50"* (text not directly verified because `FINAL-REPORT_AQI_.pdf` timed out / returned SPA HTML), and CPCB's September 2016 bulletin lists `PM2.5` worked examples `31 -> 51`, `34 -> 57`, `45 -> 75`, `60 -> 100`. Subtracting 1 from `I_Lo` alone (`50..100` over `31..60`) yields `31 -> 50`, `34 -> 55`, `45 -> 74`; shifting both anchors to continuous prior upper bounds `(30, 50)` yields `34 -> 57`, `45 -> 75`, `60 -> 100` but `31 -> 52`. No single linear formula with `ROUND_HALF_UP` satisfies all four 2016 examples simultaneously. Aira retains the directly verified workbook formula and classifies it explicitly as an **engineering interpretation** rather than an ambiguity-free official standard.
  - *Concentration truncation ($C_p$):* `AQI-Calculator.xlsx` passes raw input cells into `MATCH(..., 1)` without calling `TRUNC`, which causes un-truncated values like `PM2.5 = 30.999` or `CO = 1.099` to overshoot Band 1 (`0–50`). Because the CUPS/82/2014-15 PDF could not be retrieved directly here, Aira applies and documents breakpoint-precision truncation toward zero—integer (`0` decimals) for `PM2.5`, `PM10`, `NO2`, `SO2`, `O3`, `NH3`, and `0.1` (`1` decimal) for `CO` and `Pb`—as an explicit engineering assumption.
  - *Ozone 1-hour fallback & timezone validation:* All timestamps (`observed_at`, `window_start`, `window_end`) must be timezone-aware (naive datetimes are rejected rather than coerced to UTC, while explicit offsets such as `+05:30` are preserved). When truncated 8-hour `O3 > 208 µg/m³`, scoring switches to a paired 1-hour `O3` reading from the same `station_id` satisfying `is_stale=false`, `coverage_verified=true`, and `>=16h` coverage. Window compatibility prefers explicit `[window_start, window_end]` metadata over single-timestamp inference and falls back to `[T-8h, T+1h]` only as an explicit **engineering pairing assumption** when explicit window bounds are omitted.
- **Severe boundary convention & live-source limitations:**
  - *Severe (`>BP_400`, e.g. `PM2.5 > 250`):* Published CPCB summary tables end Very Poor at `BP_400` (`250`, `430`, `400`, `748`, `34.0`, `1600`, `1800`, `3.5`) and list Severe as open-ended (`250+`, etc.), whereas `AQI-Calculator.xlsx` starts Band 6 at `251`/`431` with workbook-specific upper bounds and no `>500` cap. Aira treats `Cp <= BP_400` as Very Poor (`<=400`) and `Cp > BP_400` as Severe, retaining measured concentration and `category: "Severe"` (`exceeds_severe_threshold: true`) while withholding an unverified numeric score (`aqi: null`).
  - *Live adapter limitation:* Single-timestamp `data.gov.in` (`pollutant_avg` + `last_update`) and OpenAQ `/latest` feeds do not expose hourly sample counts, averaging periods, or 1-hour O3 fallback series; accordingly, the live API reports `insufficient_data` rather than computing an unverified NAQI or substituting Open-Meteo forecasts.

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
