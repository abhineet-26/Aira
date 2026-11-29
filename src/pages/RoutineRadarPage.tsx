import React, { useState } from 'react';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import {
  ACTIVITY_WINDOWS,
  ASSETS,
  ROUTINE_ORIGINAL_SLOTS,
  ROUTINE_SUGGESTED_SLOTS,
} from '../data/mockData';

const TRAJECTORY_POINTS = [
  { label: '06:00', aqi: 178, x: 40, y: 24, status: 'Sunrise Peak (Sample)' },
  { label: '08:00', aqi: 168, x: 110, y: 22, status: 'Morning Peak (Sample)' },
  { label: '12:00', aqi: 142, x: 220, y: 54, status: 'Easing Dispersion (Forecast)' },
  { label: '15:00', aqi: 110, x: 328, y: 82, status: 'Cleanest Window (Forecast)' },
  { label: '18:00', aqi: 155, x: 460, y: 46, status: 'Evening Rush (Forecast)' },
  { label: '22:00', aqi: 182, x: 560, y: 34, status: 'Night Inversion (Forecast)' },
];

export const RoutineRadarPage: React.FC = () => {
  const {
    dataMode,
    setDataMode,
    envStatus,
    envError,
    liveEnv,
    refreshLiveEnvironmental,
    recStatus,
    recError,
    liveRecommendations,
    refreshRecommendations,
    household,
    station,
    hourlyForecast,
    routineApplied,
    toggleRoutineApplied,
    askAiraWithPrompt,
  } = useAira();

  const [compareHighlight, setCompareHighlight] = useState(false);
  const [selectedPointIdx, setSelectedPointIdx] = useState<number>(3);
  const [mobileTab, setMobileTab] = useState<'suggested' | 'original'>('suggested');
  const [mobileExplainerOpen, setMobileExplainerOpen] = useState(false);

  const isLive = dataMode === 'live';
  const naqiValid = isLive && liveEnv?.indianNaqi.status === 'valid' && liveEnv.indianNaqi.aqi !== null;
  const optimalPoint = hourlyForecast.find((pt) => pt.isOptimal) ?? null;
  const selectedPoint = TRAJECTORY_POINTS[selectedPointIdx];
  const mobileSlots =
    mobileTab === 'suggested' ? ROUTINE_SUGGESTED_SLOTS : ROUTINE_ORIGINAL_SLOTS;

  return (
    <div className="flex flex-col w-full">
      {/* ==================== DESKTOP ROUTINE RADAR (md+) ==================== */}
      <div className="hidden md:flex flex-col w-full min-w-0 pb-margin-lg">
        {/* Top Hero Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-stretch pt-space-md pb-space-xl">
          <div className="lg:col-span-5 flex flex-col justify-between gap-space-lg min-w-0">
            <div className="flex flex-col gap-space-sm">
              <div className="flex items-center gap-space-sm">
                <span className="font-label-sm text-label-sm text-secondary uppercase tracking-widest">
                  02 / Routine Radar
                </span>
                <span className="w-1 h-1 rounded-full bg-outline-variant" />
                <span className="font-label-sm text-label-sm text-on-surface-variant">
                  {station.city}
                </span>
              </div>
              <h1 className="font-headline-lg text-headline-lg text-primary">
                Time your movement. Lower your footprint.
              </h1>
              <p className="font-body-md text-body-md text-on-surface-variant">
                Aira cross-references local PM2.5 dispersion with your daily schedule to separate what lowers your personal inhalation from what lowers emissions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-space-sm">
              <button
                type="button"
                onClick={toggleRoutineApplied}
                className={`inline-flex items-center gap-space-sm px-space-lg py-space-sm rounded-full font-label-md text-label-md shadow-sm transition-colors ${
                  routineApplied
                    ? 'bg-secondary text-on-secondary'
                    : 'bg-primary-container text-on-primary hover:bg-secondary'
                }`}
              >
                <MaterialIcon name="check_circle" className="text-lg" />
                <span>
                  {routineApplied ? 'Routine Applied for Today' : 'Apply Suggested Routine'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setCompareHighlight((prev) => !prev)}
                className={`inline-flex items-center gap-space-sm px-space-lg py-space-sm rounded-full font-label-md text-label-md transition-colors ${
                  compareHighlight
                    ? 'bg-secondary-container text-on-secondary-fixed-variant'
                    : 'bg-surface-container-high text-on-surface hover:bg-surface-variant'
                }`}
              >
                <MaterialIcon name="swap_horiz" className="text-lg text-secondary" />
                <span>{compareHighlight ? 'Side-by-Side Focused' : 'Compare Mode'}</span>
              </button>
            </div>
          </div>

          {/* Trajectory Card */}
          <div className="lg:col-span-7 min-w-0 bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col justify-between gap-space-md relative overflow-hidden">
            {isLive && envStatus === 'error' && envError ? (
              <div className="flex flex-col gap-space-sm p-space-md rounded-xl bg-error-container/70 text-on-error-container">
                <span className="font-headline-sm text-headline-sm">
                  Live Environmental Feed Unavailable
                </span>
                <p className="font-body-sm text-body-sm">{envError.message}</p>
                <div className="flex items-center gap-space-sm pt-1">
                  <button
                    type="button"
                    onClick={() => void refreshLiveEnvironmental()}
                    className="px-space-md py-1.5 rounded-full bg-primary text-on-primary font-label-sm text-label-sm"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => setDataMode('demo')}
                    className="px-space-md py-1.5 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm"
                  >
                    Switch to Demo Mode
                  </button>
                </div>
              </div>
            ) : isLive ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-space-md">
                  <div className="flex flex-col gap-space-xs">
                    <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                      Outdoor Air Quality · Live Ground &amp; Forecast
                    </span>
                    <div className="flex items-baseline gap-space-md flex-wrap">
                      <span className="font-stat-display text-stat-display text-primary tabular-nums">
                        {naqiValid ? liveEnv?.indianNaqi.aqi : '--'}
                      </span>
                      <span className="font-label-md text-label-md text-on-surface-variant">
                        Indian NAQI
                      </span>
                      <span className="inline-flex items-center gap-1.5 px-space-sm py-1 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm">
                        {naqiValid
                          ? liveEnv?.indianNaqi.category
                          : liveEnv?.indianNaqi.status === 'insufficient_data'
                          ? 'Insufficient 16h Data'
                          : 'Unavailable'}
                      </span>
                    </div>
                    {!naqiValid && liveEnv?.indianNaqi.reason && (
                      <p className="font-body-sm text-body-sm text-on-surface-variant max-w-md">
                        {liveEnv.indianNaqi.reason}
                      </p>
                    )}
                  </div>
                  <div className="bg-tertiary-fixed rounded-xl px-space-md py-space-sm flex flex-col gap-0.5">
                    <span className="font-label-sm text-label-sm text-on-tertiary-fixed-variant uppercase tracking-wider">
                      Forecast Window (Not NAQI)
                    </span>
                    <div className="flex items-baseline gap-space-xs">
                      <span className="font-headline-sm text-headline-sm text-on-tertiary-fixed">
                        {optimalPoint ? optimalPoint.time : 'Unavailable'}
                      </span>
                      {optimalPoint && (
                        <span className="font-label-md text-label-md text-on-tertiary-fixed-variant">
                          · {optimalPoint.pm25} µg/m³ PM2.5
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {hourlyForecast.length > 0 ? (
                  <div className="flex flex-col gap-space-xs pt-space-sm">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Open-Meteo Forecast Horizon (PM2.5 µg/m³ · Not Indian CPCB NAQI)
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-space-xs">
                      {hourlyForecast.map((pt) => (
                        <div
                          key={pt.time}
                          className={`p-space-sm rounded-xl flex flex-col items-center gap-1 ${
                            pt.isOptimal
                              ? 'bg-secondary-container text-on-secondary-fixed-variant'
                              : 'bg-surface-container-low text-on-surface'
                          }`}
                        >
                          <span className="font-label-sm text-label-sm">{pt.time}</span>
                          <span className="font-headline-sm text-headline-sm tabular-nums">
                            {pt.pm25}
                          </span>
                          <span className="font-label-sm text-[10px] opacity-80">µg/m³</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-space-sm rounded-xl bg-surface-container-low font-body-sm text-body-sm text-on-surface-variant">
                    {envStatus === 'loading'
                      ? 'Loading Open-Meteo hourly trajectory...'
                      : 'Hourly forecast trajectory unavailable.'}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-space-md">
                  <div className="flex flex-col gap-space-xs">
                    <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                      Outdoor Air Quality · Sample &amp; Forecast
                    </span>
                    <div className="flex items-baseline gap-space-md">
                      <span className="font-stat-display text-stat-display text-primary tabular-nums">
                        {station.aqi}
                      </span>
                      <span className="font-label-md text-label-md text-on-surface-variant">AQI</span>
                      <span className="inline-flex items-center gap-1.5 px-space-sm py-1 rounded-full bg-error-container text-on-error-container font-label-sm text-label-sm">
                        <span className="w-1.5 h-1.5 rounded-full bg-error animate-pulse" />
                        {station.aqiCategory} · Morning Peak
                      </span>
                    </div>
                  </div>
                  <div className="bg-tertiary-fixed rounded-xl px-space-md py-space-sm flex flex-col gap-0.5">
                    <span className="font-label-sm text-label-sm text-on-tertiary-fixed-variant uppercase tracking-wider">
                      Cleanest Window
                    </span>
                    <div className="flex items-baseline gap-space-xs">
                      <span className="font-headline-sm text-headline-sm text-on-tertiary-fixed">
                        14:00–16:00
                      </span>
                      <span className="font-label-md text-label-md text-on-tertiary-fixed-variant">
                        · 110 AQI
                      </span>
                    </div>
                  </div>
                </div>

                <div className="w-full pt-space-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-space-xs">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Hourly AQI Trajectory (06:00 – 22:00) · Click points to inspect
                    </span>
                    <span className="font-label-sm text-label-sm text-secondary font-medium">
                      {selectedPoint.label} · {selectedPoint.aqi} AQI ({selectedPoint.status})
                    </span>
                  </div>
                  <div className="w-full h-32 relative overflow-hidden">
                    <svg
                      className="w-full h-full"
                      preserveAspectRatio="none"
                      viewBox="0 0 600 120"
                    >
                      <defs>
                        <linearGradient id="aqiFillDesktop" x1="0" x2="0" y1="0" y2="1">
                          <stop offset="0%" stopColor="#163d32" stopOpacity="0.16" />
                          <stop offset="100%" stopColor="#163d32" stopOpacity="0.0" />
                        </linearGradient>
                      </defs>
                      <rect fill="#b7efd4" fillOpacity="0.45" height="92" rx="8" width="95" x="280" y="8" />
                      <line
                        stroke="#dcdad1"
                        strokeDasharray="4 4"
                        strokeWidth="1"
                        x1="0"
                        x2="600"
                        y1="35"
                        y2="35"
                      />
                      <line
                        stroke="#dcdad1"
                        strokeDasharray="4 4"
                        strokeWidth="1"
                        x1="0"
                        x2="600"
                        y1="70"
                        y2="70"
                      />
                      <path
                        d="M 0 38 C 45 22, 75 18, 120 26 C 165 34, 210 62, 260 74 C 300 82, 340 84, 375 76 C 420 66, 470 42, 520 34 C 555 28, 580 32, 600 40 L 600 100 L 0 100 Z"
                        fill="url(#aqiFillDesktop)"
                      />
                      <path
                        d="M 0 38 C 45 22, 75 18, 120 26 C 165 34, 210 62, 260 74 C 300 82, 340 84, 375 76 C 420 66, 470 42, 520 34 C 555 28, 580 32, 600 40"
                        fill="none"
                        stroke="#163d32"
                        strokeLinecap="round"
                        strokeWidth="2.5"
                      />
                      {TRAJECTORY_POINTS.map((pt, idx) => (
                        <g
                          key={pt.label}
                          className="cursor-pointer"
                          onClick={() => setSelectedPointIdx(idx)}
                        >
                          {idx === selectedPointIdx && (
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r="10"
                              fill={idx === 3 ? '#346853' : '#ba1a1a'}
                              fillOpacity="0.2"
                            />
                          )}
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={idx === selectedPointIdx ? '5.5' : '4'}
                            fill={idx === 3 ? '#346853' : idx <= 1 ? '#ba1a1a' : '#163d32'}
                          />
                        </g>
                      ))}
                    </svg>
                  </div>
                  <div className="flex items-center justify-between font-label-sm text-label-sm text-on-surface-variant pt-space-xs">
                    <span>06:00</span>
                    <span className="text-error font-semibold">08:00 (168)</span>
                    <span>12:00</span>
                    <span className="text-secondary font-semibold">15:00 (110)</span>
                    <span>18:00</span>
                    <span>22:00</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>

        {/* Live Goal-Separated Deterministic Recommendations */}
        {isLive && (
          <section className="flex flex-col gap-space-md pb-space-xl">
            <div className="flex items-center justify-between flex-wrap gap-space-sm">
              <div className="flex flex-col gap-space-xs">
                <span className="font-label-sm text-label-sm text-secondary uppercase tracking-widest">
                  Live Decision Engine ({liveRecommendations?.ruleCatalogueVersion ?? 'Phase 4'})
                </span>
                <h2 className="font-headline-md text-headline-md text-primary">
                  Exposure Protection vs. Emissions Reduction
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void refreshRecommendations()}
                className="px-space-md py-1.5 rounded-full bg-surface-container text-on-surface-variant hover:bg-surface-container-high font-label-sm text-label-sm"
              >
                Re-evaluate for {household.location}
              </button>
            </div>

            {recStatus === 'error' ? (
              <div className="rounded-xl bg-error-container/70 text-on-error-container p-space-md flex items-center justify-between">
                <span className="font-body-sm text-body-sm">
                  {recError || 'Unable to fetch recommendations.'}
                </span>
                <button
                  type="button"
                  onClick={() => void refreshRecommendations()}
                  className="px-space-md py-1.5 rounded-full bg-primary text-on-primary font-label-sm text-label-sm"
                >
                  Retry
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-space-lg">
                {/* Exposure Protection Column */}
                <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="font-headline-sm text-headline-sm text-primary">
                      Exposure Protection
                    </span>
                    <span className="px-space-sm py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm">
                      {liveRecommendations?.exposureProtection.length ?? 0} rules
                    </span>
                  </div>
                  {(liveRecommendations?.exposureProtection ?? []).length === 0 ? (
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      {liveRecommendations?.emptyReason || 'No exposure-protection rules active.'}
                    </p>
                  ) : (
                    <div className="grid-auto-cards-sm gap-space-sm">
                      {liveRecommendations?.exposureProtection.map((rec) => (
                        <div
                          key={rec.id}
                          className="p-space-md rounded-xl bg-surface-container-low flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-label-sm text-label-sm uppercase text-secondary font-bold">
                              {rec.priority} · {rec.confidence} confidence
                            </span>
                            <span className="font-label-sm text-[11px] text-outline">{rec.id}</span>
                          </div>
                          <h3 className="font-headline-sm text-headline-sm text-primary">
                            {rec.title}
                          </h3>
                          <p className="font-body-sm text-body-sm text-on-surface-variant">
                            {rec.description}
                          </p>
                          {rec.limitations[0] && (
                            <span className="font-label-sm text-label-sm text-outline">
                              Note: {rec.limitations[0]}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Emissions Reduction Column */}
                <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
                  <div className="flex items-center justify-between">
                    <span className="font-headline-sm text-headline-sm text-primary">
                      Emissions Reduction
                    </span>
                    <span className="px-space-sm py-0.5 rounded-full bg-tertiary-fixed text-on-tertiary-fixed-variant font-label-sm text-label-sm">
                      {liveRecommendations?.emissionsReduction.length ?? 0} rules
                    </span>
                  </div>
                  {(liveRecommendations?.emissionsReduction ?? []).length === 0 ? (
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      No emissions-reduction rules active for current household commute/fuel inputs.
                    </p>
                  ) : (
                    <div className="grid-auto-cards-sm gap-space-sm">
                      {liveRecommendations?.emissionsReduction.map((rec) => (
                        <div
                          key={rec.id}
                          className="p-space-md rounded-xl bg-surface-container-low flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-label-sm text-label-sm uppercase text-on-tertiary-fixed-variant font-bold">
                              {rec.priority} · {rec.confidence} confidence
                            </span>
                            <span className="font-label-sm text-[11px] text-outline">{rec.id}</span>
                          </div>
                          <h3 className="font-headline-sm text-headline-sm text-primary">
                            {rec.title}
                          </h3>
                          <p className="font-body-sm text-body-sm text-on-surface-variant">
                            {rec.description}
                          </p>
                          {rec.limitations[0] && (
                            <span className="font-label-sm text-label-sm text-outline">
                              Note: {rec.limitations[0]}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Side-by-Side Comparison */}
        <section className="flex flex-col gap-space-md pb-space-xl">
          <div className="flex flex-wrap items-end justify-between gap-space-md">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-widest">
                {isLive
                  ? 'Sample / Demo Simulation · Fixed Time-Slot Walkthrough'
                  : 'Side-by-Side Comparison'}
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                Original Routine vs. Suggested Routine
              </h2>
            </div>
            <div className="flex items-center gap-space-md">
              <div className="px-space-md py-space-xs rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-md text-label-md">
                −38% Est. Personal Exposure
              </div>
              <div className="px-space-md py-space-xs rounded-full bg-primary-fixed text-on-primary-fixed-variant font-label-md text-label-md">
                −64% Est. Emissions
              </div>
            </div>
          </div>

          <div className="grid-auto-cards-lg gap-space-lg">
            {/* Original Routine */}
            <div
              className={`min-w-0 bg-surface-container rounded-xl p-space-lg flex flex-col gap-space-md transition-all ${
                compareHighlight ? 'ring-2 ring-error/40' : ''
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-space-sm">
                  <MaterialIcon name="schedule" className="text-on-surface-variant" />
                  <span className="font-headline-sm text-headline-sm text-on-surface">
                    Original Routine
                  </span>
                </div>
                <span className="font-label-sm text-label-sm text-error bg-error-container px-space-sm py-1 rounded-full">
                  High Exposure · ~2.4 kg CO₂e
                </span>
              </div>
              <div className="flex flex-col gap-space-sm">
                {ROUTINE_ORIGINAL_SLOTS.map((slot) => (
                  <div
                    key={slot.id}
                    className="bg-surface-container-lowest rounded-lg p-space-md flex items-center justify-between gap-space-md"
                  >
                    <div className="flex items-center gap-space-md min-w-0">
                      <span className="font-label-md text-label-md text-on-surface-variant w-12 shrink-0 tabular-nums">
                        {slot.time}
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="font-body-md text-body-md text-on-surface font-medium truncate">
                          {slot.title}
                        </span>
                        <span className="font-body-sm text-body-sm text-on-surface-variant truncate">
                          {slot.subtitle}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`font-label-sm text-label-sm shrink-0 ${
                        slot.metricBadge.includes('AQI') ? 'text-error' : 'text-on-surface-variant'
                      }`}
                    >
                      {slot.metricBadge}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Suggested Routine */}
            <div
              className={`min-w-0 bg-primary-container text-on-primary rounded-xl p-space-lg flex flex-col gap-space-md transition-all ${
                routineApplied || compareHighlight ? 'shadow-xl ring-2 ring-secondary-fixed' : 'shadow-md'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-space-sm">
                  <MaterialIcon name="eco" className="text-primary-fixed" />
                  <span className="font-headline-sm text-headline-sm text-on-primary">
                    Suggested Routine
                  </span>
                </div>
                <span className="font-label-sm text-label-sm text-on-secondary-fixed bg-secondary-fixed px-space-sm py-1 rounded-full">
                  Low Exposure · ~0.85 kg CO₂e
                </span>
              </div>
              <div className="flex flex-col gap-space-sm">
                {ROUTINE_SUGGESTED_SLOTS.map((slot) => (
                  <div
                    key={slot.id}
                    className="bg-primary text-on-primary rounded-lg p-space-md flex items-center justify-between gap-space-md"
                  >
                    <div className="flex items-center gap-space-md min-w-0">
                      <span className="font-label-md text-label-md text-primary-fixed w-12 shrink-0 tabular-nums">
                        {slot.time}
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="font-body-md text-body-md text-on-primary font-medium truncate">
                          {slot.title}
                        </span>
                        <span className="font-body-sm text-body-sm text-on-primary-container truncate">
                          {slot.subtitle}
                        </span>
                      </div>
                    </div>
                    <span className="font-label-sm text-label-sm text-secondary-fixed shrink-0">
                      {slot.metricBadge}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Suggested Windows by Activity */}
        <section className="flex flex-col gap-space-md pb-space-xl">
          <div className="flex flex-col gap-space-xs">
            <span className="font-label-sm text-label-sm text-secondary uppercase tracking-widest">
              Daily Activity Timeline
            </span>
            <h2 className="font-headline-md text-headline-md text-primary">
              Suggested Windows by Activity
            </h2>
          </div>
          <div className="grid-auto-cards-sm gap-space-md">
            {ACTIVITY_WINDOWS.map((win) => {
              const iconClasses =
                win.tone === 'secondary'
                  ? 'bg-secondary-container text-on-secondary-fixed-variant'
                  : win.tone === 'primary'
                  ? 'bg-primary-fixed text-on-primary-fixed-variant'
                  : win.tone === 'tertiary'
                  ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                  : 'bg-surface-container-high text-on-surface';
              const badgeClasses =
                win.tone === 'secondary'
                  ? 'text-secondary bg-secondary-fixed'
                  : win.tone === 'primary'
                  ? 'text-primary bg-primary-fixed'
                  : win.tone === 'tertiary'
                  ? 'text-on-tertiary-fixed-variant bg-tertiary-fixed'
                  : 'text-on-surface-variant bg-surface-container';

              return (
                <div
                  key={win.id}
                  className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col justify-between gap-space-md"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center ${iconClasses}`}
                    >
                      <MaterialIcon name={win.iconName} />
                    </div>
                    <span
                      className={`font-label-sm text-label-sm px-space-sm py-1 rounded-full ${badgeClasses}`}
                    >
                      {win.timeWindow}
                    </span>
                  </div>
                  <div className="flex flex-col gap-space-xs">
                    <span className="font-headline-sm text-headline-sm text-primary">
                      {win.activity}
                    </span>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      {win.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Practical Swaps + Honest Trade-Offs */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg pb-space-xl">
          <div className="lg:col-span-7 flex flex-col gap-space-md min-w-0">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-widest">
                Low-Emission Alternatives
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                Practical Swaps for Today
              </h2>
            </div>
            <div className="grid-auto-cards-sm gap-space-md">
              <div className="bg-surface-container-lowest rounded-xl overflow-hidden shadow-sm flex flex-col">
                <BotanicalImage
                  src={ASSETS.greenPathway}
                  alt="Shaded urban footpath leading toward transit station"
                  className="w-full h-40 object-cover"
                />
                <div className="p-space-md flex flex-col gap-space-xs">
                  <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                    Commute Swap
                  </span>
                  <h3 className="font-headline-sm text-headline-sm text-primary">
                    Metro + 6-min Shaded Walk
                  </h3>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    Replaces solo car or auto in peak traffic. Saves ~1.5 kg CO₂e and avoids idling exhaust.
                  </p>
                </div>
              </div>
              <div className="bg-surface-container-lowest rounded-xl overflow-hidden shadow-sm flex flex-col">
                <BotanicalImage
                  src={ASSETS.livingRoom}
                  alt="Bright minimalist living room with indoor plants and purifier"
                  className="w-full h-40 object-cover"
                />
                <div className="p-space-md flex flex-col gap-space-xs">
                  <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                    Movement Swap
                  </span>
                  <h3 className="font-headline-sm text-headline-sm text-primary">
                    Indoor Mobility &amp; Yoga
                  </h3>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    Protects airways during the 07:30 smog peak while keeping your morning energy ritual intact.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Honest Trade-offs Panel */}
          <div className="lg:col-span-5 min-w-0 bg-surface-container rounded-xl p-space-lg flex flex-col justify-between gap-space-md relative overflow-hidden">
            <div className="absolute left-0 top-0 bottom-0 w-1 bg-secondary" />
            <div className="flex flex-col gap-space-md pl-space-sm">
              <div className="flex items-center gap-space-sm">
                <MaterialIcon name="balance" className="text-secondary" />
                <span className="font-label-sm text-label-sm text-secondary uppercase tracking-widest">
                  Honest Trade-Offs
                </span>
              </div>
              <h2 className="font-headline-md text-headline-md text-primary">
                Emissions vs. Personal Exposure
              </h2>
              <div className="bg-surface-container-lowest rounded-lg p-space-md flex flex-col gap-space-xs">
                <div className="flex items-center gap-space-xs">
                  <span className="w-2 h-2 rounded-full bg-primary" />
                  <span className="font-label-md text-label-md text-primary">
                    Reducing Emissions
                  </span>
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Choosing the Metro or cycling cuts your estimated tailpipe CO₂e by ~64% today, even if ambient AQI during your 6-minute walk remains moderate.
                </p>
              </div>
              <div className="bg-surface-container-lowest rounded-lg p-space-md flex flex-col gap-space-xs">
                <div className="flex items-center gap-space-xs">
                  <span className="w-2 h-2 rounded-full bg-secondary" />
                  <span className="font-label-md text-label-md text-secondary">
                    Reducing Personal Exposure
                  </span>
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Shifting your run from 07:30 (168 AQI) to 15:00 (110 AQI) lowers your inhaled PM2.5 by ~35% without changing your transport mode.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* ==================== MOBILE ROUTINE RADAR (< md) ==================== */}
      <div className="md:hidden flex flex-col w-full pb-20">
        <section className="px-margin pt-4 pb-2">
          <div className="flex items-center gap-2 mb-1.5">
            <div className="w-6 h-6 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container">
              <MaterialIcon name="radar" filled className="text-[15px]" />
            </div>
            <span className="font-label-md text-label-md text-secondary tracking-wide uppercase">
              Routine Radar · Today
            </span>
          </div>
          <h1 className="font-headline-lg-mobile text-headline-lg-mobile text-primary tracking-tight font-bold">
            Time your movement.
            <br />
            Lower your footprint.
          </h1>
          <p className="font-body-sm text-body-sm text-on-surface-variant mt-1">
            {station.city} atmospheric inversion active until 11:30. Aira resequenced your schedule to reduce peak particulate intake.
          </p>
        </section>

        {/* Trajectory Card */}
        <section className="px-margin mt-3">
          <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                    PM2.5 Trajectory
                  </span>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm">
                    Demo
                  </span>
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="font-stat-display text-stat-display text-primary tracking-tight tabular-nums">
                    {isLive
                      ? naqiValid
                        ? liveEnv?.indianNaqi.aqi
                        : '--'
                      : station.aqi}
                  </span>
                  <span className="font-label-md text-label-md text-error flex items-center gap-0.5 font-semibold">
                    {isLive
                      ? naqiValid
                        ? `${liveEnv?.indianNaqi.category}`
                        : `NAQI ${liveEnv?.indianNaqi.status ?? 'unavailable'}`
                      : 'Peak at 08:00'}
                  </span>
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-ping" />
                  Window 14:00–16:00
                </span>
                <p className="font-body-sm text-body-sm text-secondary font-semibold mt-1">
                  Optimal 110 AQI
                </p>
              </div>
            </div>

            <div className="relative w-full mt-4">
              <svg
                className="w-full h-32 overflow-visible"
                preserveAspectRatio="none"
                viewBox="0 0 340 120"
              >
                <defs>
                  <linearGradient id="cleanWindowGradMob" x1="0%" x2="0%" y1="0%" y2="100%">
                    <stop offset="0%" stopColor="#346853" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#346853" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id="curveGradientMob" x1="0%" x2="0%" y1="0%" y2="100%">
                    <stop offset="0%" stopColor="#ba1a1a" stopOpacity="0.25" />
                    <stop offset="50%" stopColor="#346853" stopOpacity="0.15" />
                    <stop offset="100%" stopColor="#346853" stopOpacity="0.0" />
                  </linearGradient>
                </defs>
                <rect fill="#ffdad6" fillOpacity="0.3" height="95" rx="6" width="70" x="25" y="10" />
                <rect
                  fill="url(#cleanWindowGradMob)"
                  height="95"
                  rx="6"
                  width="60"
                  x="180"
                  y="10"
                />
                <line
                  stroke="#eae8df"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                  x1="0"
                  x2="340"
                  y1="20"
                  y2="20"
                />
                <line
                  stroke="#eae8df"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                  x1="0"
                  x2="340"
                  y1="55"
                  y2="55"
                />
                <line stroke="#eae8df" strokeWidth="1" x1="0" x2="340" y1="90" y2="90" />
                <path
                  d="M 0,55 C 30,20 50,15 70,18 C 95,22 120,70 150,78 C 180,85 200,82 220,78 C 250,70 280,30 310,25 C 325,22 340,35 340,40 L 340,105 L 0,105 Z"
                  fill="url(#curveGradientMob)"
                />
                <path
                  d="M 0,55 C 30,20 50,15 70,18 C 95,22 120,70 150,78 C 180,85 200,82 220,78 C 250,70 280,30 310,25 C 325,22 340,35 340,40"
                  fill="none"
                  stroke="#163d32"
                  strokeLinecap="round"
                  strokeWidth="2.5"
                />
                <circle cx="68" cy="18" fill="#ba1a1a" r="4.5" />
                <circle cx="68" cy="18" fill="#ba1a1a" fillOpacity="0.25" r="8" />
                <circle cx="205" cy="80" fill="#346853" r="4.5" />
                <circle cx="205" cy="80" fill="#346853" fillOpacity="0.2" r="9" />
                <circle cx="310" cy="25" fill="#4a3200" r="4" />
              </svg>
              <div className="flex justify-between items-center px-1 pt-1 text-on-surface-variant font-label-sm text-label-sm">
                <span>06:00</span>
                <span className="text-error font-semibold">08:00 (Peak)</span>
                <span>11:00</span>
                <span className="text-secondary font-semibold">14:30 (Pure)</span>
                <span>18:00</span>
                <span>21:00</span>
              </div>
            </div>

            <div className="mt-3 pt-2.5 bg-surface-container-low rounded-lg px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-error shrink-0" />
                <span className="font-body-sm text-body-sm text-on-surface-variant">
                  Morning Inversion
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-secondary shrink-0" />
                <span className="font-body-sm text-body-sm text-secondary font-semibold">
                  Wind Dispersal Active
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Impact Benefit Summary Banner */}
        <section className="px-margin mt-3">
          <div className="rounded-xl bg-primary-container p-space-md text-on-primary relative overflow-hidden shadow-sm">
            <div className="absolute -right-4 -bottom-4 w-28 h-28 rounded-full bg-secondary-container/10 pointer-events-none" />
            <div className="flex items-center justify-between">
              <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary-container">
                Aira Resequencing Delta
              </span>
              <span className="flex items-center gap-1 font-label-sm text-label-sm bg-surface-container-lowest/15 px-2 py-0.5 rounded-full text-primary-fixed">
                <MaterialIcon name="bolt" className="text-[13px]" /> Adaptive Plan
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-2.5">
              <div className="rounded-lg bg-surface-container-lowest/10 p-2.5">
                <div className="font-stat-display text-headline-lg-mobile text-secondary-container font-bold tracking-tight">
                  -38%
                </div>
                <div className="font-label-sm text-label-sm text-on-primary-container mt-0.5">
                  Est. PM2.5 Intake
                </div>
              </div>
              <div className="rounded-lg bg-surface-container-lowest/10 p-2.5">
                <div className="font-stat-display text-headline-lg-mobile text-primary-fixed font-bold tracking-tight">
                  -64%
                </div>
                <div className="font-label-sm text-label-sm text-on-primary-container mt-0.5">
                  Est. Tailpipe CO₂e
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Routine Mode Switcher Tabs */}
        <section className="px-margin mt-4">
          <div className="p-1 rounded-full bg-surface-container-high flex items-center shadow-inner" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'suggested'}
              onClick={() => setMobileTab('suggested')}
              className={`flex-1 py-2 px-3 rounded-full font-label-md text-label-md transition-all flex items-center justify-center gap-1.5 ${
                mobileTab === 'suggested'
                  ? 'bg-primary text-on-primary shadow-sm'
                  : 'text-on-surface-variant hover:text-primary'
              }`}
            >
              <MaterialIcon name="auto_awesome" className="text-[16px]" />
              <span>Suggested Routine</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'original'}
              onClick={() => setMobileTab('original')}
              className={`flex-1 py-2 px-3 rounded-full font-label-md text-label-md transition-all flex items-center justify-center gap-1.5 ${
                mobileTab === 'original'
                  ? 'bg-primary text-on-primary shadow-sm'
                  : 'text-on-surface-variant hover:text-primary'
              }`}
            >
              <MaterialIcon name="history" className="text-[16px]" />
              <span>Original Routine</span>
            </button>
          </div>
        </section>

        {/* Timeline Cards */}
        <section className="px-margin mt-3.5 flex flex-col gap-3">
          {mobileSlots.map((slot) => {
            const isWarning = mobileTab === 'original' && slot.mobileBadge.includes('High');
            return (
              <div
                key={slot.id}
                className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm transition-all"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-headline-sm text-headline-sm text-primary font-bold tabular-nums">
                      {slot.time}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm ${
                        mobileTab === 'original'
                          ? isWarning || slot.mobileBadge === 'Smog Trap'
                            ? 'bg-error-container text-on-error-container'
                            : 'bg-surface-container-high text-on-surface-variant'
                          : slot.modeTag === 'Gold Window'
                          ? 'bg-primary-fixed text-on-primary-fixed-variant'
                          : slot.modeTag === 'Twilight Haven'
                          ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                          : 'bg-secondary-container text-on-secondary-fixed-variant'
                      }`}
                    >
                      {slot.mobileBadge}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-container-low text-secondary font-label-sm text-label-sm font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-secondary" />
                    <span>{slot.mobileLocation}</span>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-secondary-container/40 flex items-center justify-center text-primary shrink-0">
                    <MaterialIcon name={slot.iconName} className="text-[20px]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-headline-sm text-headline-sm text-primary truncate leading-snug">
                      {slot.mobileTitle}
                    </h2>
                    <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                      {slot.mobileDesc}
                    </p>
                  </div>
                </div>

                {slot.hasPhoto && mobileTab === 'suggested' ? (
                  <div className="mt-3 rounded-lg overflow-hidden bg-surface-container relative">
                    <div className="h-24 w-full relative flex items-end p-2">
                      <BotanicalImage
                        src={ASSETS.greenPathway}
                        alt="Cubbon Park Green Link"
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      <span className="relative z-10 px-2 py-0.5 rounded-md bg-surface/90 backdrop-blur-sm text-primary font-label-sm text-label-sm">
                        {slot.mobileMetric}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 pt-2 bg-surface-container-low rounded-lg px-3 py-2 flex items-center justify-between text-on-surface-variant">
                    <span className="font-label-sm text-label-sm flex items-center gap-1 text-secondary">
                      <MaterialIcon name="verified_user" className="text-[15px]" />
                      {slot.mobileMetric}
                    </span>
                    {slot.mobileDuration && (
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        {slot.mobileDuration}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>

        {/* Collapsible Honest Trade-Off Explainer */}
        <section className="px-margin mt-4">
          <div className="rounded-xl bg-surface-container-low p-space-md transition-all">
            <button
              type="button"
              onClick={() => setMobileExplainerOpen((prev) => !prev)}
              className="w-full flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-surface-container-highest flex items-center justify-center text-primary">
                  <MaterialIcon name="balance" className="text-[17px]" />
                </div>
                <div>
                  <h3 className="font-headline-sm text-headline-sm text-primary">
                    Emissions vs. Exposure
                  </h3>
                  <p className="font-label-sm text-label-sm text-on-surface-variant">
                    The atmospheric paradox explained
                  </p>
                </div>
              </div>
              <MaterialIcon
                name="expand_more"
                className={`text-primary transition-transform duration-300 ${
                  mobileExplainerOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {mobileExplainerOpen && (
              <div className="mt-3 pt-3 space-y-2.5">
                <p className="font-body-sm text-body-sm text-on-surface-variant leading-relaxed">
                  In urban basins like Bengaluru,{' '}
                  <strong className="text-primary font-semibold">
                    ambient outdoor AQI does not directly equal your personal exposure.
                  </strong>
                </p>
                <div className="p-2.5 rounded-lg bg-surface-container-lowest text-on-surface space-y-2">
                  <div className="flex items-start gap-2">
                    <MaterialIcon name="check_circle" className="text-secondary text-[18px] shrink-0 mt-0.5" />
                    <p className="font-body-sm text-body-sm">
                      <strong className="text-primary font-semibold">Temporal Shifting:</strong>{' '}
                      Running at 15:00 encounters an AQI of 110 rather than 168 at dawn.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <MaterialIcon name="check_circle" className="text-secondary text-[18px] shrink-0 mt-0.5" />
                    <p className="font-body-sm text-body-sm">
                      <strong className="text-primary font-semibold">Commute Modality:</strong>{' '}
                      Opting for Metro eliminates ~1.5 kg tailpipe CO₂e per trip.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Domestic Purifier Sync Status Callout */}
        <section className="px-margin mt-3">
          <div className="rounded-xl bg-surface-container p-space-md flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container">
                <MaterialIcon name="hvac" className="text-[20px]" />
              </div>
              <div>
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                  Home Automation
                </span>
                <h4 className="font-headline-sm text-headline-sm text-primary">
                  Aira Sanctuary Sync
                </h4>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  2 Purifiers pre-conditioning home for return
                </p>
              </div>
            </div>
            <div className="w-3 h-3 rounded-full bg-secondary animate-pulse" />
          </div>
        </section>

        {/* Sticky Bottom Action Footer above Mobile Tab Bar */}
        <div className="fixed bottom-16 left-0 w-full px-margin py-3 z-40 bg-surface/90 backdrop-blur-md flex items-center gap-3 shadow-[0_-4px_16px_rgba(22,61,50,0.06)]">
          <button
            type="button"
            onClick={toggleRoutineApplied}
            className={`flex-1 min-w-0 py-2.5 px-space-md rounded-full font-label-md text-label-md sm:font-headline-sm sm:text-headline-sm flex items-center justify-center gap-2 shadow-md transition-colors ${
              routineApplied
                ? 'bg-secondary text-on-secondary'
                : 'bg-primary-container text-on-primary'
            }`}
          >
            <MaterialIcon name="check_circle" filled className="text-[20px]" />
            <span>
              {routineApplied ? 'Routine Synced for Today' : 'Apply Suggested Routine'}
            </span>
          </button>
          <button
            type="button"
            aria-label="Fine tune plan with Aira"
            onClick={() =>
              askAiraWithPrompt(
                'Can we adjust my suggested routine for an earlier metro commute today?'
              )
            }
            className="w-12 h-12 rounded-full bg-surface-container-high text-primary flex items-center justify-center active:scale-95 transition-transform"
          >
            <MaterialIcon name="tune" className="text-[22px]" />
          </button>
        </div>
      </div>
    </div>
  );
};
