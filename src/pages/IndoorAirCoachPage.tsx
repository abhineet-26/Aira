import React, { useState } from 'react';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import { ASSETS, INDOOR_HABITS } from '../data/mockData';

export const IndoorAirCoachPage: React.FC = () => {
  const {
    dataMode,
    envStatus,
    liveEnv,
    liveRecommendations,
    householdSyncStatus,
    householdSyncError,
    addIndoorObservation,
    removeIndoorObservation,
    station,
    indoorZones,
    pairGuestRoomNode,
    indoorActions,
    toggleIndoorActionDone,
    snoozeIndoorAction,
  } = useAira();

  const [habitTier, setHabitTier] = useState<'free' | 'low-cost' | 'equipment'>('free');
  const [expandedHabitId, setExpandedHabitId] = useState<string | null>('hab-free-1');
  const [zoneNameInput, setZoneNameInput] = useState('');
  const [pm25Input, setPm25Input] = useState('');
  const [pm10Input, setPm10Input] = useState('');
  const [obsClassification, setObsClassification] = useState<'measured' | 'estimate'>('measured');
  const [submittingObs, setSubmittingObs] = useState(false);

  const isLive = dataMode === 'live';
  const naqiValid = isLive && liveEnv?.indianNaqi.status === 'valid' && liveEnv.indianNaqi.aqi !== null;
  const filteredHabits = INDOOR_HABITS.filter((h) => h.tier === habitTier);
  const indoorLiveRecommendations = isLive
    ? (liveRecommendations?.all ?? []).filter((rec) =>
        [
          'ventilation_indoor',
          'air_purifier',
          'cooking_cleaning',
          'source_reduction',
          'low_cost_protection',
        ].includes(rec.category)
      )
    : [];

  const handleLogObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    const zone = zoneNameInput.trim();
    if (!zone || submittingObs) return;
    const pm25Val = pm25Input.trim() === '' ? null : Number(pm25Input);
    const pm10Val = pm10Input.trim() === '' ? null : Number(pm10Input);
    if (pm25Val !== null && (!Number.isFinite(pm25Val) || pm25Val < 0)) return;
    if (pm10Val !== null && (!Number.isFinite(pm10Val) || pm10Val < 0)) return;

    setSubmittingObs(true);
    const ok = await addIndoorObservation({
      zone_name: zone,
      pm2_5: pm25Val,
      pm10: pm10Val,
      unit: 'µg/m³',
      classification: obsClassification,
      observed_at: new Date().toISOString(),
    });
    setSubmittingObs(false);
    if (ok) {
      setZoneNameInput('');
      setPm25Input('');
      setPm10Input('');
    }
  };

  return (
    <div className="flex flex-col w-full">
      {/* ==================== DESKTOP INDOOR AIR COACH (lg+) ==================== */}
      <div className="hidden lg:flex flex-col w-full gap-space-xl pb-space-xl max-w-7xl mx-auto pt-space-md">
        {/* Section 1: Ventilation Guidance & Botanical Science Note */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-stretch">
          <div className="lg:col-span-7 bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col justify-between gap-space-lg relative overflow-hidden">
            <div className="absolute -right-12 -top-12 w-48 h-48 rounded-full bg-secondary-container/30 blur-2xl pointer-events-none" />
            <div className="flex flex-col gap-space-sm relative">
              <div className="flex items-center justify-between gap-space-md flex-wrap">
                <div className="flex items-center gap-space-xs">
                  <span className="px-space-sm py-1 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm uppercase tracking-wider flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                    Ventilation Window
                  </span>
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    {isLive
                      ? naqiValid
                        ? `Outdoor: NAQI ${liveEnv?.indianNaqi.aqi} · ${liveEnv?.indianNaqi.category}`
                        : envStatus === 'error'
                        ? 'Outdoor: Backend Unavailable'
                        : `Indian NAQI: ${liveEnv?.indianNaqi.status ?? 'unavailable'}${
                            liveEnv?.forecastContext.pm25 != null
                              ? ` · Forecast PM2.5 ~${Math.round(liveEnv.forecastContext.pm25 * 10) / 10} µg/m³`
                              : ''
                          }`
                      : `Outdoor: ${station.aqi} AQI · ${station.aqiCategory} (Demo)`}
                  </span>
                </div>
                <span className="font-label-sm text-label-sm text-on-surface-variant">
                  {isLive ? 'Live API Mode' : 'Updated 2m ago (Demo)'}
                </span>
              </div>
              <h1 className="font-headline-lg text-headline-lg text-primary mt-space-xs">
                {isLive
                  ? indoorLiveRecommendations[0]?.title || 'Indoor Ventilation & Source Control'
                  : 'Keep windows closed until 14:00'}
              </h1>
              <p className="font-body-md text-body-md text-on-surface-variant max-w-2xl">
                {isLive
                  ? indoorLiveRecommendations[0]?.description ||
                    'Log a room-level PM2.5 reading below or review deterministic ventilation guidance grounded in outdoor measurements and forecasts.'
                  : `Outdoor PM2.5 in ${station.city} is currently elevated (${station.aqi} AQI). Hold natural cross-ventilation until afternoon thermal mixing drops outdoor levels. Use your kitchen exhaust hood during cooking.`}
              </p>
            </div>

            {/* 24h Outdoor vs Indoor Chart */}
            <div className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-sm">
              <div className="flex items-center justify-between">
                <span className="font-label-md text-label-md text-primary">
                  24h Outdoor vs. Indoor Forecast
                </span>
                <div className="flex items-center gap-space-md">
                  <span className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-surface-variant">
                    <span className="w-2.5 h-0.5 bg-primary inline-block rounded-full" /> Indoor
                  </span>
                  <span className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-surface-variant">
                    <span className="w-2.5 h-0.5 bg-tertiary-fixed-dim inline-block rounded-full" />{' '}
                    Outdoor
                  </span>
                </div>
              </div>
              <div className="w-full h-24">
                <svg className="w-full h-full overflow-visible" fill="none" viewBox="0 0 600 100">
                  <line
                    className="text-surface-variant"
                    stroke="currentColor"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                    x1="0"
                    x2="600"
                    y1="25"
                    y2="25"
                  />
                  <line
                    className="text-surface-variant"
                    stroke="currentColor"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                    x1="0"
                    x2="600"
                    y1="65"
                    y2="65"
                  />
                  <path
                    className="text-tertiary-fixed-dim"
                    d="M0 30 C 100 22, 180 28, 260 45 C 340 62, 420 75, 500 58 C 540 50, 575 42, 600 38"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="2.5"
                  />
                  <path
                    className="text-primary"
                    d="M0 78 C 90 76, 170 72, 260 74 C 340 76, 420 70, 500 72 C 540 73, 575 70, 600 68"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="2.5"
                  />
                  <rect
                    className="text-secondary-container/30"
                    fill="currentColor"
                    height="80"
                    rx="8"
                    width="140"
                    x="360"
                    y="10"
                  />
                  <text
                    className="text-on-secondary-fixed-variant font-label-sm text-label-sm"
                    fill="currentColor"
                    x="372"
                    y="24"
                  >
                    Open Window 14:00–17:00
                  </text>
                </svg>
              </div>
              <div className="flex justify-between font-label-sm text-label-sm text-on-surface-variant px-space-xs">
                <span>08:00</span>
                <span>11:00</span>
                <span className="text-secondary font-semibold">14:00</span>
                <span>17:00</span>
                <span>20:00</span>
              </div>
            </div>
          </div>

          {/* Right: Botanical Note */}
          <div className="lg:col-span-5 bg-surface-container rounded-xl overflow-hidden shadow-sm flex flex-col justify-between">
            <div className="relative h-52 w-full overflow-hidden">
              <BotanicalImage
                src={ASSETS.livingRoom}
                alt="Indoor Monstera and Fiddle Leaf Fig"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-primary/80 via-primary/20 to-transparent" />
              <div className="absolute bottom-space-md left-space-md right-space-md flex items-end justify-between">
                <div className="flex flex-col">
                  <span className="font-label-sm text-label-sm text-primary-fixed uppercase tracking-wider">
                    Botanical Note
                  </span>
                  <span className="font-headline-sm text-headline-sm text-on-primary">
                    Greenery &amp; Air Science
                  </span>
                </div>
                <MaterialIcon name="eco" className="text-primary-fixed text-2xl" />
              </div>
            </div>
            <div className="p-space-lg flex flex-col gap-space-sm">
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Indoor plants bring visual calm and gentle humidity, but{' '}
                <strong className="text-on-surface font-semibold">
                  houseplants do not meaningfully filter PM2.5 or urban pollution
                </strong>
                . Rely on source control, timed ventilation, and HEPA filtration for clean air.
              </p>
              <div className="flex items-center gap-space-sm pt-space-xs">
                <span className="px-space-sm py-1 rounded-full bg-surface-container-lowest text-on-surface-variant font-label-sm text-label-sm">
                  Evidence-Based Guidance
                </span>
                <span className="px-space-sm py-1 rounded-full bg-surface-container-lowest text-on-surface-variant font-label-sm text-label-sm">
                  ASHRAE Aligned
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Indoor Air Overview (Measured vs Estimated vs Unavailable) */}
        <section className="flex flex-col gap-space-md">
          <div className="flex items-center justify-between flex-wrap gap-space-sm">
            <div className="flex items-center gap-space-sm">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                {isLive ? '01 / Persisted Room Observations' : '01 / Room Telemetry (Sample Simulation)'}
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                Indoor Air Overview
              </h2>
            </div>
            <div className="flex items-center gap-space-md flex-wrap">
              <span className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-secondary-fixed-variant">
                <span className="w-2 h-2 rounded-full bg-secondary" /> Measured
              </span>
              <span className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-tertiary-fixed-variant">
                <span className="w-2 h-2 rounded-full bg-tertiary-fixed-dim" /> Estimated
              </span>
              <span className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-surface-variant">
                <span className="w-2 h-2 rounded-full bg-outline-variant" /> Unavailable
              </span>
            </div>
          </div>

          {isLive && (
            <div className="rounded-xl bg-surface-container-low p-space-md flex flex-col gap-space-sm">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="font-label-md text-label-md text-primary">
                  Record Manual Room Reading (Persisted to Household Backend)
                </span>
                {householdSyncStatus === 'disabled_in_production' && (
                  <span className="font-label-sm text-label-sm text-error">
                    Disabled in production mode ({householdSyncError})
                  </span>
                )}
              </div>
              <form
                onSubmit={(e) => void handleLogObservation(e)}
                className="grid grid-cols-1 sm:grid-cols-5 gap-space-sm"
              >
                <input
                  type="text"
                  value={zoneNameInput}
                  onChange={(e) => setZoneNameInput(e.target.value)}
                  placeholder="Room (e.g. Living Room)"
                  required
                  className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                />
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="5000"
                  value={pm25Input}
                  onChange={(e) => setPm25Input(e.target.value)}
                  placeholder="PM2.5 µg/m³"
                  className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                />
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="5000"
                  value={pm10Input}
                  onChange={(e) => setPm10Input(e.target.value)}
                  placeholder="PM10 µg/m³ (opt)"
                  className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                />
                <select
                  value={obsClassification}
                  onChange={(e) =>
                    setObsClassification(e.target.value === 'estimate' ? 'estimate' : 'measured')
                  }
                  className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                >
                  <option value="measured">Measured (sensor)</option>
                  <option value="estimate">Estimate</option>
                </select>
                <button
                  type="submit"
                  disabled={submittingObs || householdSyncStatus === 'disabled_in_production'}
                  className="rounded-lg bg-primary-container text-on-primary font-label-md text-label-md px-4 py-2 hover:bg-secondary disabled:opacity-50 transition-colors"
                >
                  {submittingObs ? 'Saving...' : 'Log Reading'}
                </button>
              </form>
            </div>
          )}

          {isLive && indoorZones.length === 0 ? (
            <div className="rounded-xl bg-surface-container-lowest p-space-lg shadow-sm font-body-sm text-body-sm text-on-surface-variant">
              No indoor room observations recorded yet. Live mode does not fabricate simulated room sensor readings.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-space-md">
              {indoorZones.map((zone) => {
                if (zone.classification === 'unavailable' && !zone.isPersistedBackend) {
                  return (
                    <div
                      key={zone.id}
                      className="bg-surface-container rounded-xl p-space-lg flex flex-col justify-between gap-space-md"
                    >
                      <div className="flex items-start justify-between gap-space-sm">
                        <div className="flex flex-col">
                          <span className="font-headline-sm text-headline-sm text-on-surface-variant">
                            {zone.name}
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant flex items-center gap-1 mt-0.5">
                            <MaterialIcon name="sensors_off" className="text-sm" />
                            {zone.freshnessLabel}
                          </span>
                        </div>
                        <span className="px-space-sm py-0.5 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm">
                          {zone.statusLabel}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-space-xs">
                        <span className="font-stat-display text-stat-display text-outline">--</span>
                        <span className="font-label-md text-label-md text-on-surface-variant">AQI</span>
                      </div>
                      <button
                        type="button"
                        onClick={pairGuestRoomNode}
                        className="w-full py-space-xs px-space-sm rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm hover:bg-surface-container-high transition-colors flex items-center justify-center gap-1"
                      >
                        <MaterialIcon name="add" className="text-sm" />
                        <span>Pair Room Node</span>
                      </button>
                    </div>
                  );
                }

                const isEstimate = zone.classification === 'estimate';
                return (
                  <div
                    key={zone.id}
                    className={`rounded-xl p-space-lg shadow-sm flex flex-col justify-between gap-space-md ${
                      isEstimate ? 'bg-surface-container-low' : 'bg-surface-container-lowest'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-space-sm">
                      <div className="flex flex-col">
                        <span className="font-headline-sm text-headline-sm text-primary">
                          {zone.name}
                        </span>
                        <span
                          className={`font-label-sm text-label-sm flex items-center gap-1 mt-0.5 ${
                            isEstimate ? 'text-on-tertiary-fixed-variant' : 'text-secondary'
                          }`}
                        >
                          <MaterialIcon
                            name={isEstimate ? 'model_training' : 'sensors'}
                            className="text-sm"
                          />
                          {zone.freshnessLabel}
                        </span>
                      </div>
                      <span
                        className={`px-space-sm py-0.5 rounded-full font-label-sm text-label-sm ${
                          isEstimate && zone.statusLabel === 'Moderate'
                            ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                            : 'bg-secondary-container text-on-secondary-fixed-variant'
                        }`}
                      >
                        {zone.statusLabel}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-space-xs">
                      <span
                        className={`font-stat-display text-stat-display tabular-nums ${
                          isEstimate && zone.statusLabel === 'Moderate'
                            ? 'text-on-tertiary-fixed-variant'
                            : 'text-primary'
                        }`}
                      >
                        {zone.isPersistedBackend
                          ? zone.pm25 !== null
                            ? zone.pm25
                            : '--'
                          : isEstimate
                          ? `~${zone.aqi}`
                          : zone.aqi}
                      </span>
                      <span className="font-label-md text-label-md text-on-surface-variant">
                        {zone.isPersistedBackend ? 'µg/m³ PM2.5' : 'AQI'}
                      </span>
                    </div>
                    <div
                      className={`flex items-center justify-between pt-space-xs rounded-lg px-space-sm py-space-xs ${
                        isEstimate ? 'bg-surface-container' : 'bg-surface-container-low'
                      }`}
                    >
                      {zone.isPersistedBackend ? (
                        <>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {zone.pm10 !== null && zone.pm10 !== undefined
                              ? `PM10: ${zone.pm10} µg/m³`
                              : zone.note || `Class: ${zone.classification}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => void removeIndoorObservation(zone.id)}
                            className="font-label-sm text-label-sm text-error hover:underline"
                          >
                            Remove
                          </button>
                        </>
                      ) : zone.note ? (
                        <>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {zone.note}
                          </span>
                          <MaterialIcon
                            name="info"
                            className="text-sm text-on-tertiary-fixed-variant"
                          />
                        </>
                      ) : (
                        <>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            PM2.5: {zone.pm25} µg/m³
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {zone.humidity}% RH
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 3: 3 Most Useful Actions Now + Everyday Air Habits */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-xl items-start">
          <div className="lg:col-span-5 flex flex-col gap-space-md">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                02 / Priority Queue
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                3 Most Useful Actions Now
              </h2>
            </div>
            <div className="flex flex-col gap-space-sm">
              {indoorActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => toggleIndoorActionDone(act.id)}
                  className={`text-left bg-surface-container-lowest rounded-xl p-space-md shadow-sm hover:bg-surface-container-low transition-all flex items-start gap-space-md ${
                    act.done ? 'opacity-65' : ''
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      act.done
                        ? 'bg-secondary-container text-on-secondary-fixed-variant'
                        : 'bg-primary text-on-primary'
                    }`}
                  >
                    {act.done ? (
                      <MaterialIcon name="check" className="text-sm" />
                    ) : (
                      <span className="font-label-sm text-label-sm">{act.order}</span>
                    )}
                  </span>
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="font-headline-sm text-headline-sm text-primary">
                      {act.title}
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      {act.description}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-lg">
            <div className="flex items-center justify-between flex-wrap gap-space-md">
              <div className="flex flex-col gap-space-xs">
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                  03 / Practical Playbook
                </span>
                <h2 className="font-headline-md text-headline-md text-primary">
                  Everyday Air Habits
                </h2>
              </div>
              <div className="flex items-center gap-space-xs bg-surface-container p-1 rounded-full" role="tablist">
                {[
                  { id: 'free' as const, label: 'Free' },
                  { id: 'low-cost' as const, label: 'Low-cost' },
                  { id: 'equipment' as const, label: 'Equipment-based' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={habitTier === t.id}
                    onClick={() => setHabitTier(t.id)}
                    className={`px-space-md py-space-xs rounded-full font-label-md text-label-md transition-all ${
                      habitTier === t.id
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
              {filteredHabits.map((hab) => (
                <div
                  key={hab.id}
                  className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-xs"
                >
                  <div className="flex items-center gap-space-xs text-primary">
                    <MaterialIcon name={hab.iconName} className="text-lg" />
                    <span className="font-headline-sm text-headline-sm">{hab.categoryTitle}</span>
                  </div>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    {hab.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* ==================== MOBILE INDOOR AIR COACH (< lg) ==================== */}
      <div className="lg:hidden flex flex-col w-full px-margin pb-space-lg gap-space-lg">
        {/* Ventilation Window Banner */}
        <section className="w-full rounded-xl bg-surface-container-low p-space-md shadow-sm relative overflow-hidden mt-2">
          <div className="flex items-start justify-between gap-space-sm mb-space-sm">
            <div className="flex items-center gap-space-xs">
              <div className="w-7 h-7 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container">
                <MaterialIcon name="curtains_closed" className="text-[18px]" />
              </div>
              <div>
                <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider block">
                  Ventilation Window
                </span>
                <h1 className="font-headline-sm text-headline-sm text-primary tracking-tight">
                  Keep windows closed until 14:00
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-highest text-on-surface-variant shrink-0">
              <span className="w-2 h-2 rounded-full bg-secondary" />
              <span className="font-label-sm text-label-sm font-semibold">
                City {station.aqi}
              </span>
            </div>
          </div>
          <p className="font-body-sm text-body-sm text-on-surface-variant mb-space-md">
            Outdoor particulate concentrations are elevated along the central corridor. Natural draft circulation resumes safely mid-afternoon.
          </p>

          <div className="rounded-lg bg-surface-container-lowest p-space-sm">
            <div className="flex items-center justify-between text-on-surface-variant mb-1">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1">
                  <span className="w-2.5 h-0.5 rounded-full bg-primary-container" />
                  <span className="font-label-sm text-label-sm text-on-surface font-medium">
                    Indoor (Avg 27)
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-2.5 h-0.5 rounded-full bg-outline" />
                  <span className="font-label-sm text-label-sm text-on-surface-variant font-medium">
                    Outdoor (Demo)
                  </span>
                </div>
              </div>
              <span className="font-label-sm text-label-sm text-secondary font-semibold">
                Next window: 14:15
              </span>
            </div>
            <div className="w-full h-14 relative flex items-end">
              <svg className="w-full h-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 320 50">
                <line
                  className="text-surface-container-high"
                  stroke="currentColor"
                  strokeDasharray="3,3"
                  strokeWidth="1"
                  x1="0"
                  x2="320"
                  y1="25"
                  y2="25"
                />
                <path
                  className="text-outline-variant"
                  d="M 0 32 Q 40 40, 80 34 T 160 22 T 240 10 T 320 28"
                  fill="none"
                  stroke="currentColor"
                  strokeDasharray="3,3"
                  strokeLinecap="round"
                  strokeWidth="2"
                />
                <path
                  className="text-primary-container"
                  d="M 0 42 Q 40 44, 80 40 T 160 38 T 240 37 T 320 41"
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeWidth="2.5"
                />
                <circle
                  className="fill-primary-container stroke-surface-container-lowest"
                  cx="210"
                  cy="37"
                  r="4"
                  strokeWidth="2"
                />
                <line
                  className="text-secondary"
                  opacity="0.4"
                  stroke="currentColor"
                  strokeWidth="1"
                  x1="210"
                  x2="210"
                  y1="5"
                  y2="45"
                />
              </svg>
            </div>
            <div className="flex justify-between items-center text-on-surface-variant pt-1">
              <span className="font-label-sm text-label-sm">06:00</span>
              <span className="font-label-sm text-label-sm">10:00 (Now)</span>
              <span className="font-label-sm text-label-sm">14:00 (Open)</span>
              <span className="font-label-sm text-label-sm">18:00</span>
            </div>
          </div>
        </section>

        {/* Room Overview Swipe Cards */}
        <div className="flex items-center justify-between">
          <div>
            <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider block">
              Real-time Zones (Sample)
            </span>
            <h2 className="font-headline-sm text-headline-sm text-primary tracking-tight">
              Indoor Air Overview
            </h2>
          </div>
          <div className="flex items-center gap-1 text-on-surface-variant font-label-sm text-label-sm">
            <MaterialIcon name="sync" className="text-[16px] text-secondary" />
            <span>Demo Sync</span>
          </div>
        </div>

        <div className="flex gap-space-sm overflow-x-auto pb-2 -mx-margin px-margin snap-x snap-mandatory no-scrollbar">
          {indoorZones.map((zone) => {
            if (zone.classification === 'unavailable') {
              return (
                <div
                  key={zone.id}
                  className="snap-start shrink-0 w-[240px] rounded-xl bg-surface-container-low p-space-md shadow-sm flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-label-md text-label-md text-primary font-semibold">
                        {zone.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-surface-container-highest text-on-surface-variant font-label-sm text-label-sm">
                        Offline
                      </span>
                    </div>
                    <div className="my-3 text-left">
                      <span className="font-headline-sm text-headline-sm text-on-surface-variant">
                        Node Missing
                      </span>
                      <p className="font-body-sm text-body-sm text-on-surface-variant mt-1">
                        {zone.note}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={pairGuestRoomNode}
                    className="w-full py-2 px-3 rounded-full bg-primary-container text-on-primary font-label-md text-label-md flex items-center justify-center gap-1 shadow-sm"
                  >
                    <MaterialIcon name="add_circle" className="text-[18px]" />
                    <span>Pair Room Node</span>
                  </button>
                </div>
              );
            }

            const isEstimate = zone.classification === 'estimate';
            return (
              <div
                key={zone.id}
                className="snap-start shrink-0 w-[240px] rounded-xl bg-surface-container-lowest p-space-md shadow-sm flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-label-md text-label-md text-primary font-semibold">
                      {zone.name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm ${
                        isEstimate && zone.statusLabel === 'Moderate'
                          ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant font-semibold'
                          : 'bg-secondary-container text-on-secondary-fixed-variant'
                      }`}
                    >
                      {zone.statusLabel}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1 my-1">
                    <span
                      className={`font-stat-display text-stat-display tracking-tight tabular-nums ${
                        isEstimate && zone.statusLabel === 'Moderate'
                          ? 'text-tertiary'
                          : 'text-primary'
                      }`}
                    >
                      {isEstimate ? `~${zone.aqi}` : zone.aqi}
                    </span>
                    <span className="font-label-sm text-label-sm text-on-surface-variant">AQI</span>
                  </div>
                  <div className="flex items-center gap-1 text-on-surface-variant font-label-sm text-label-sm mb-space-sm">
                    <span className="w-1.5 h-1.5 rounded-full bg-secondary" />
                    <span>{zone.freshnessLabel}</span>
                  </div>
                </div>
                <div
                  className={`rounded-lg p-2 flex items-center justify-between ${
                    isEstimate && zone.statusLabel === 'Moderate'
                      ? 'bg-tertiary-fixed/30'
                      : 'bg-surface-container-low'
                  }`}
                >
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    {isEstimate ? 'Estimated' : 'PM2.5'}
                  </span>
                  <span className="font-label-md text-label-md text-primary font-semibold">
                    {isEstimate ? zone.modeLabel || 'Active' : `${zone.pm25} µg/m³`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Mobile Priority Queue */}
        <section className="w-full flex flex-col gap-space-sm">
          <div className="flex items-center justify-between">
            <div>
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider block">
                Intelligent Guidance
              </span>
              <h3 className="font-headline-sm text-headline-sm text-primary tracking-tight">
                3 Most Useful Actions Now
              </h3>
            </div>
            <span className="w-6 h-6 rounded-full bg-primary-fixed text-on-primary-fixed font-label-sm text-label-sm font-bold flex items-center justify-center">
              {indoorActions.filter((a) => !a.done).length}
            </span>
          </div>

          {indoorActions.map((act, idx) => (
            <div
              key={act.id}
              className={`rounded-xl bg-surface-container-lowest p-space-md shadow-sm flex items-start gap-space-sm transition-opacity ${
                act.done ? 'opacity-65' : ''
              }`}
            >
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                  idx === 0
                    ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                    : idx === 1
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'bg-primary-fixed text-on-primary-fixed-variant'
                }`}
              >
                <MaterialIcon name={act.iconName} className="text-[20px]" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between mb-0.5 gap-2">
                  <h4 className="font-label-md text-label-md text-primary font-semibold truncate">
                    {act.title}
                  </h4>
                  <span className="font-label-sm text-label-sm text-secondary font-medium shrink-0">
                    {act.snoozed ? 'Snoozed 15m' : act.done ? 'Done' : act.timingLabel}
                  </span>
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  {act.mobileDescription}
                </p>
                {idx === 0 && (
                  <div className="mt-space-sm flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleIndoorActionDone(act.id)}
                      className={`px-3 py-1 rounded-full font-label-sm text-label-sm font-medium shadow-sm ${
                        act.done
                          ? 'bg-secondary-container text-on-secondary-fixed-variant'
                          : 'bg-primary text-on-primary'
                      }`}
                    >
                      {act.done ? 'Completed ✓' : 'Done'}
                    </button>
                    <button
                      type="button"
                      onClick={() => snoozeIndoorAction(act.id)}
                      className="px-3 py-1 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm"
                    >
                      Snooze 15m
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </section>

        {/* Everyday Air Habits Accordions */}
        <section className="w-full flex flex-col gap-space-sm">
          <div>
            <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider block">
              Lifestyle Practices
            </span>
            <h3 className="font-headline-sm text-headline-sm text-primary tracking-tight">
              Everyday Air Habits
            </h3>
          </div>

          <div className="flex rounded-full bg-surface-container-high p-1">
            {[
              { id: 'free' as const, label: 'Zero Cost' },
              { id: 'low-cost' as const, label: 'Low Cost' },
              { id: 'equipment' as const, label: 'Equipment' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setHabitTier(t.id);
                  const first = INDOOR_HABITS.find((h) => h.tier === t.id);
                  if (first) setExpandedHabitId(first.id);
                }}
                className={`flex-1 py-1.5 rounded-full font-label-md text-label-md text-center transition-all ${
                  habitTier === t.id
                    ? 'bg-surface-container-lowest text-primary shadow-sm font-semibold'
                    : 'text-on-surface-variant font-medium'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            {filteredHabits.slice(0, 3).map((hab) => {
              const isOpen = expandedHabitId === hab.id;
              return (
                <div
                  key={hab.id}
                  className="rounded-xl bg-surface-container-lowest overflow-hidden shadow-sm"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedHabitId(isOpen ? null : hab.id)}
                    className="w-full p-space-md flex items-center justify-between text-left"
                  >
                    <div className="flex items-center gap-space-sm">
                      <MaterialIcon name={hab.iconName} className="text-secondary text-[20px]" />
                      <span className="font-label-md text-label-md text-primary font-semibold">
                        {hab.mobileTitle}
                      </span>
                    </div>
                    <MaterialIcon
                      name="expand_more"
                      className={`text-on-surface-variant transition-transform text-[20px] ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-space-md pb-space-md pt-0 text-on-surface-variant font-body-sm text-body-sm">
                      {hab.mobileDetail}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Botanical Science Disclaimer Card */}
        <section className="w-full rounded-xl bg-surface-container-low p-space-md shadow-sm relative overflow-hidden">
          <div className="flex items-start gap-space-sm">
            <div className="w-10 h-10 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0 mt-0.5">
              <MaterialIcon name="potted_plant" className="text-[22px]" />
            </div>
            <div className="flex-1">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider font-semibold block mb-1">
                Science &amp; Botanical Realism
              </span>
              <h4 className="font-headline-sm text-headline-sm text-primary tracking-tight mb-space-xs">
                Greenery &amp; Air Science
              </h4>
              <p className="font-body-sm text-body-sm text-on-surface-variant leading-relaxed">
                While potted plants bring biophilic joy and promote calm, in real apartments{' '}
                <strong className="text-primary font-semibold">
                  houseplants do not meaningfully filter PM2.5 or hazardous gases
                </strong>
                . Pair flora with source control and HEPA filtration for respiratory protection.
              </p>
            </div>
          </div>
        </section>

        {/* Editorial Visual Inspiration Tile */}
        <div className="relative w-full h-44 rounded-xl overflow-hidden shadow-sm flex flex-col justify-end p-space-md">
          <BotanicalImage
            src={ASSETS.livingRoom}
            alt="Sunlit minimalist living room with indoor plants and air purifier"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-primary/80 via-primary/30 to-transparent" />
          <div className="relative z-10 text-on-primary">
            <span className="font-label-sm text-label-sm text-primary-fixed uppercase tracking-wider font-medium">
              Daily Breathing Space
            </span>
            <p className="font-label-md text-label-md font-medium text-white/90">
              Curate stillness, maintain clean airflow, and cultivate intentional domestic calm.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
