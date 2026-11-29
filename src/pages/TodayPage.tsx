import React, { useState } from 'react';
import { AqiTrendChart } from '../components/charts/AqiTrendChart';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { BreezeLines, LeafWatermark } from '../components/common/LeafAccent';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { PageContainer } from '../components/layout/PageContainer';
import { useAira } from '../context/AiraContext';
import { ASSETS, INITIAL_PRIORITIES, POPULAR_LOCATIONS } from '../data/mockData';
import type { HourlyForecastPoint } from '../types/aira';

const MOBILE_DEMO_ROOMS = [
  { name: 'Living Room', aqi: 24, pm25: 4.2, humidity: 52, tempC: 23.8, efficiency: 94, mode: 'Pure Haven Eco' },
  { name: 'Nursery', aqi: 19, pm25: 3.6, humidity: 51, tempC: 23.2, efficiency: 97, mode: 'Quiet Night' },
  { name: 'Master Bedroom', aqi: 22, pm25: 4.0, humidity: 50, tempC: 23.5, efficiency: 92, mode: 'Sleep Guard' },
  { name: 'Home Office', aqi: 28, pm25: 5.4, humidity: 49, tempC: 24.1, efficiency: 89, mode: 'Focus Flow' },
];

export const TodayPage: React.FC = () => {
  const {
    dataMode,
    setDataMode,
    apiBaseUrl,
    envStatus,
    envError,
    liveEnv,
    refreshLiveEnvironmental,
    recStatus,
    recError,
    liveRecommendations,
    refreshRecommendations,
    household,
    updateHousehold,
    station,
    hourlyForecast,
    aqiTrend24h,
    indoorZones,
    purifierBoosted,
    togglePurifierBoost,
    completedPriorityIds,
    togglePriorityAction,
    askAiraWithPrompt,
    navigate,
    showToast,
  } = useAira();

  const [locationMenuOpen, setLocationMenuOpen] = useState(false);
  const [customLocationInput, setCustomLocationInput] = useState('');
  const [forecastMetric, setForecastMetric] = useState<'aqi' | 'pm25'>('pm25');
  const [selectedForecast, setSelectedForecast] = useState<HourlyForecastPoint | null>(null);
  const [askInput, setAskInput] = useState('');
  const [voiceActive, setVoiceActive] = useState(false);
  const [routeModalOpen, setRouteModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [mobileRoomIdx, setMobileRoomIdx] = useState(0);
  const [expandedRecId, setExpandedRecId] = useState<string | null>(null);

  const currentMobileRoom = MOBILE_DEMO_ROOMS[mobileRoomIdx];
  const livingDisplayAqi = purifierBoosted ? 18 : 24;
  const latestIndoorObs = dataMode === 'live' ? indoorZones[0] ?? null : null;

  const handleSelectLocation = (loc: string) => {
    const clean = loc.trim();
    if (!clean) return;
    const cityShort = clean.split(',')[0].trim();
    updateHousehold((prev) => ({
      ...prev,
      location: clean,
      cityShort,
    }));
    setLocationMenuOpen(false);
    setCustomLocationInput('');
    showToast(
      dataMode === 'live'
        ? `Fetching live air context for ${clean}`
        : `Monitoring station switched to ${clean} (Sample Feed)`
    );
  };

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = askInput.trim();
    if (!trimmed) {
      askAiraWithPrompt("What's the best clean-air plan for our household today?");
      return;
    }
    setAskInput('');
    askAiraWithPrompt(trimmed);
  };

  const handleDownloadSummary = () => {
    const naqiLine =
      dataMode === 'demo'
        ? `Sample AQI: ${station.aqi} (${station.aqiCategory}) | PM2.5: ${station.pm25} µg/m³`
        : liveEnv?.indianNaqi.status === 'valid'
        ? `Indian CPCB NAQI: ${liveEnv.indianNaqi.aqi} (${liveEnv.indianNaqi.category})`
        : `Indian CPCB NAQI: ${liveEnv?.indianNaqi.status ?? 'unavailable'} (${liveEnv?.indianNaqi.reason ?? '16h coverage unavailable'})`;

    const summaryText = [
      `Aira Family Air Briefing — ${household.householdName}`,
      `Mode: ${dataMode === 'live' ? 'Live Backend API' : 'Sample / Demo Data'}`,
      `Location: ${dataMode === 'live' ? liveEnv?.locationLabel || household.location : station.neighbourhood}`,
      naqiLine,
      dataMode === 'live' && liveEnv?.forecastContext.pm25 != null
        ? `Open-Meteo Forecast PM2.5 (Not NAQI): ${liveEnv.forecastContext.pm25} µg/m³`
        : `Cleanest Window: 2:00 PM – 5:00 PM (Sample Forecast ~110 AQI)`,
    ].join('\n');

    try {
      const blob = new Blob([summaryText], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'aira-family-air-briefing.txt';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast('Family air report downloaded');
    } catch {
      showToast('Family air report ready in preview');
    }
  };

  const handleDemoPriorityClick = (priorityId: string) => {
    if (priorityId === 'p2') {
      togglePurifierBoost();
      return;
    }
    if (priorityId === 'p3') {
      setRouteModalOpen(true);
      togglePriorityAction('p3', 'Low-exposure school route opened');
      return;
    }
    togglePriorityAction('p1', '7:30 AM Indoor Gym reminder set');
  };

  // Optimal forecast window computed from real hourlyForecast in live mode
  const optimalPoint = hourlyForecast.find((pt) => pt.isOptimal) ?? null;

  const isLive = dataMode === 'live';
  const naqiValid = isLive && liveEnv?.indianNaqi.status === 'valid' && liveEnv.indianNaqi.aqi !== null;
  const groundAvailable =
    isLive &&
    liveEnv != null &&
    (liveEnv.groundStation.status === 'available' || liveEnv.groundStation.status === 'stale');

  const liveUsAqi =
    liveEnv?.forecastContext.modelIndices.find((m) => m.index_system === 'us_aqi')?.value ?? null;
  const liveEaqi =
    liveEnv?.forecastContext.modelIndices.find((m) => m.index_system === 'european_aqi')?.value ??
    null;

  const activeRecommendations = isLive ? liveRecommendations?.all ?? [] : [];

  return (
    <div className="flex flex-col w-full min-w-0">
      {/* ==================== DESKTOP TODAY DASHBOARD (md+) ==================== */}
      <div className="hidden md:flex flex-col w-full min-w-0 pb-margin-lg">
        <PageContainer className="relative gap-space-xl pt-space-md">
          {/* Top Editorial Header & Environmental Metadata Strip */}
          <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-space-md pt-space-md relative">
            <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden rounded-2xl">
              <BotanicalImage
                src={ASSETS.livingRoom}
                alt="Botanical accent background"
                className="absolute -right-10 -top-24 w-2/3 h-64 object-cover object-center opacity-20 [mask-image:radial-gradient(ellipse_at_top_right,black_20%,transparent_75%)]"
              />
              <div className="absolute top-3 right-64 animate-floating-leaf text-secondary/35">
                <LeafWatermark className="w-7 h-7" />
              </div>
            </div>

            <div className="flex flex-col gap-space-xs max-w-2xl relative z-10">
              <div className="flex items-center gap-space-xs flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-space-sm py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm font-semibold uppercase tracking-wider">
                  <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                  {isLive ? 'Live Backend API' : 'Sample Domestic Telemetry'}
                </span>
                <span className="font-label-sm text-label-sm text-on-surface-variant font-medium">
                  ·{' '}
                  {isLive
                    ? envStatus === 'loading'
                      ? 'Fetching environmental snapshot...'
                      : envStatus === 'error'
                      ? 'Backend unavailable'
                      : liveEnv
                      ? `Retrieved ${new Date(liveEnv.retrievedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : 'Ready'
                    : station.updatedLabel}
                </span>
              </div>
              <h1 className="font-headline-lg text-headline-lg text-primary tracking-tight">
                {isLive
                  ? `Clean-air briefing for ${liveEnv?.locationLabel || household.location}.`
                  : `Good morning, ${household.primaryUserName.split(' ')[0]}. Let's make today a little easier on your lungs.`}
              </h1>
              <p className="font-body-md text-body-md text-on-surface-variant">
                {isLive
                  ? 'Measured ground observations, Open-Meteo model forecasts, and deterministic household rules are kept strictly separated.'
                  : `Atmospheric inversion in ${station.city} is trapping vehicular particulates. Protect early routines before the 2 PM clearing window.`}
              </p>
            </div>

            {/* Header Secondary Micro-Controls */}
            <div className="flex flex-wrap items-center gap-space-sm relative z-20">
              {/* Location Picker Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setLocationMenuOpen((prev) => !prev)}
                  className="group flex items-center gap-space-xs px-space-md py-space-sm rounded-full bg-surface-container-lowest shadow-sm hover:bg-surface-container transition-colors"
                  title="Select Monitoring Location"
                >
                  <MaterialIcon name="location_on" className="text-secondary text-lg" />
                  <span className="font-label-md text-label-md text-on-surface font-medium">
                    {isLive ? liveEnv?.locationLabel || household.location : station.neighbourhood}
                  </span>
                  <MaterialIcon
                    name="arrow_drop_down"
                    className={`text-outline text-base transition-transform ${
                      locationMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {locationMenuOpen && (
                  <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-surface-container-lowest shadow-lg border border-surface-variant p-2 z-50 flex flex-col gap-1.5">
                    {isLive && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSelectLocation(customLocationInput);
                        }}
                        className="flex items-center gap-1.5 p-1"
                      >
                        <input
                          type="text"
                          value={customLocationInput}
                          onChange={(e) => setCustomLocationInput(e.target.value)}
                          placeholder="Search any city or locality..."
                          className="flex-1 px-3 py-1.5 rounded-xl bg-surface-container-low text-on-surface font-body-sm text-body-sm focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="px-3 py-1.5 rounded-xl bg-primary-container text-on-primary font-label-sm text-label-sm"
                        >
                          Go
                        </button>
                      </form>
                    )}
                    <span className="px-3 py-1 font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                      {isLive ? 'Quick Locations' : 'Sample Stations'}
                    </span>
                    {POPULAR_LOCATIONS.map((loc) => (
                      <button
                        key={loc}
                        type="button"
                        onClick={() => handleSelectLocation(loc)}
                        className={`px-3 py-2 rounded-xl text-left font-body-sm text-body-sm flex items-center justify-between transition-colors ${
                          household.location === loc
                            ? 'bg-secondary-container text-on-secondary-fixed-variant font-semibold'
                            : 'hover:bg-surface-container text-on-surface'
                        }`}
                      >
                        <span>{loc}</span>
                        {household.location === loc && (
                          <MaterialIcon name="check" className="text-sm text-secondary" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Station / Refresh Badge */}
              {isLive ? (
                <button
                  type="button"
                  onClick={() => {
                    void refreshLiveEnvironmental();
                    void refreshRecommendations();
                  }}
                  className="flex items-center gap-1.5 px-space-md py-space-sm rounded-full bg-surface-container text-on-surface-variant hover:bg-surface-container-high font-label-sm text-label-sm transition-colors"
                >
                  <MaterialIcon
                    name="sync"
                    className={`text-sm ${envStatus === 'loading' ? 'animate-spin' : ''}`}
                  />
                  <span>Refresh Live</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5 px-space-md py-space-sm rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                  <span className="w-2 h-2 rounded-full bg-secondary" />
                  <span>{station.stationId.toUpperCase()} · Demo Mode</span>
                </div>
              )}

              {/* Export Family Briefing CTA */}
              <button
                type="button"
                onClick={() => setReportModalOpen(true)}
                className="flex items-center gap-space-xs px-space-md py-space-sm rounded-full bg-primary-container text-on-primary font-label-md text-label-md shadow-sm hover:bg-primary transition-all"
              >
                <MaterialIcon name="ios_share" className="text-base text-secondary-fixed" />
                <span>Export Family Report</span>
              </button>
            </div>
          </header>

          {/* Honest Live Error Banner (Zero Silent Mock Fallback) */}
          {isLive && envStatus === 'error' && envError && (
            <section
              role="alert"
              className="rounded-2xl bg-error-container/70 text-on-error-container p-space-lg flex flex-col md:flex-row md:items-center justify-between gap-space-md shadow-sm"
            >
              <div className="flex items-start gap-space-md">
                <MaterialIcon name="cloud_off" className="text-2xl shrink-0 mt-0.5" />
                <div className="flex flex-col gap-1">
                  <span className="font-headline-sm text-headline-sm">
                    Live Environmental Feed Unavailable
                  </span>
                  <p className="font-body-sm text-body-sm">{envError.message}</p>
                  <span className="font-label-sm text-label-sm opacity-80">
                    Endpoint: {apiBaseUrl} · Live mode never substitutes sample numbers on failure.
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-space-sm shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void refreshLiveEnvironmental();
                    void refreshRecommendations();
                  }}
                  className="px-space-md py-space-sm rounded-full bg-primary text-on-primary font-label-md text-label-md"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setDataMode('demo')}
                  className="px-space-md py-space-sm rounded-full bg-surface-container-lowest text-primary font-label-md text-label-md"
                >
                  Switch to Demo Mode
                </button>
              </div>
            </section>
          )}

          {/* Main Asymmetric Dashboard Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-space-xl items-start">
            {/* Primary Core Flow (Left & Center: 8 columns on xl+, full width at md-lg) */}
            <div className="xl:col-span-8 flex flex-col gap-space-xl min-w-0">
              {/* Hero Air Quality Diagnostic Card */}
              <section className="relative overflow-hidden rounded-2xl bg-surface-container-lowest p-space-lg shadow-sm flex flex-col gap-space-lg">
                <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden">
                  <BotanicalImage
                    src={ASSETS.greenPathway}
                    alt="Atmospheric mist foliage background"
                    className="absolute right-0 top-0 w-3/5 h-full object-cover object-right opacity-[0.13] [mask-image:linear-gradient(to_left,black_20%,transparent_100%)]"
                  />
                  <BreezeLines className="absolute right-12 top-6 w-56 h-20 text-secondary/20" />
                </div>

                {/* Source / Provenance Strip */}
                <div className="relative z-10 flex items-center justify-between flex-wrap gap-space-xs px-space-sm py-1.5 rounded-md bg-surface-container font-label-sm text-label-sm text-on-surface-variant tracking-wider uppercase">
                  <span className="flex items-center gap-1.5">
                    <MaterialIcon
                      name={isLive && !groundAvailable ? 'sensors_off' : 'verified_user'}
                      className="text-sm text-tertiary-fixed-dim"
                    />
                    {isLive
                      ? liveEnv?.groundStation.stationName ||
                        (envStatus === 'loading'
                          ? 'Connecting to ground station...'
                          : liveEnv?.groundStation.sourceAttribution || 'Ground Station Unavailable')
                      : station.stationName}
                  </span>
                  <span className="font-semibold text-outline text-[10px]">
                    {isLive
                      ? liveEnv
                        ? `Ground: ${liveEnv.groundStation.status}${
                            liveEnv.groundStation.freshness.age_minutes != null
                              ? ` · ${Math.round(liveEnv.groundStation.freshness.age_minutes)}m old`
                              : ''
                          }`
                        : envStatus.toUpperCase()
                      : 'Demo Data · Illustrative Purpose Only'}
                  </span>
                </div>

                {/* Master AQI Split Display */}
                {isLive ? (
                  envStatus === 'loading' && !liveEnv ? (
                    <div className="relative z-10 py-space-lg flex items-center gap-space-sm text-on-surface-variant">
                      <MaterialIcon name="sync" className="text-xl animate-spin text-secondary" />
                      <span className="font-body-md text-body-md">
                        Loading CPCB/OpenAQ ground station &amp; Open-Meteo forecast...
                      </span>
                    </div>
                  ) : liveEnv ? (
                    <>
                      <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-space-lg">
                        <div className="flex items-baseline gap-space-md">
                          <div className="flex flex-col">
                            <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-semibold">
                              Indian National AQI (CPCB)
                            </span>
                            <span className="font-stat-display text-stat-display text-primary leading-none tracking-tighter tabular-nums">
                              {naqiValid ? liveEnv.indianNaqi.aqi : '--'}
                            </span>
                          </div>
                          <div className="flex flex-col gap-space-xs max-w-md">
                            <div
                              className={`inline-flex items-center gap-1.5 px-space-md py-1 rounded-full font-headline-sm text-headline-sm font-semibold self-start ${
                                naqiValid
                                  ? (liveEnv.indianNaqi.aqi ?? 0) >= 201
                                    ? 'bg-error-container text-on-error-container'
                                    : (liveEnv.indianNaqi.aqi ?? 0) >= 101
                                    ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                                    : 'bg-secondary-container text-on-secondary-fixed-variant'
                                  : 'bg-surface-container-high text-on-surface-variant'
                              }`}
                            >
                              {naqiValid
                                ? liveEnv.indianNaqi.category
                                : liveEnv.indianNaqi.status === 'insufficient_data'
                                ? 'Insufficient 16h Data'
                                : 'NAQI Unavailable'}
                            </div>
                            <span className="font-body-sm text-body-sm text-on-surface-variant">
                              {naqiValid
                                ? `Verified 16h+ measured CPCB NAQI · Dominant: ${liveEnv.indianNaqi.dominant_pollutant ?? 'PM2.5'}`
                                : liveEnv.indianNaqi.reason ||
                                  'Verified 16-hour CPCB averaging coverage is unavailable; model indices are shown separately below.'}
                            </span>
                          </div>
                        </div>

                        {/* Measured Ground Station Highlight Capsule */}
                        <div className="flex flex-col justify-center px-space-md py-space-sm rounded-xl bg-surface-container-low sm:min-w-[220px]">
                          <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-medium">
                            {liveEnv.groundStation.pm25?.value != null
                              ? 'Measured Station PM2.5'
                              : 'Forecast Reference (Not NAQI)'}
                          </span>
                          <span className="font-headline-sm text-headline-sm text-primary font-semibold tabular-nums">
                            {liveEnv.groundStation.pm25?.value != null
                              ? `${liveEnv.groundStation.pm25.value} ${liveEnv.groundStation.pm25.unit}`
                              : liveEnv.forecastContext.pm25 != null
                              ? `~${Math.round(liveEnv.forecastContext.pm25 * 10) / 10} µg/m³`
                              : 'Unavailable'}
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant mt-0.5">
                            {liveEnv.groundStation.pm25?.value != null
                              ? `Classification: ${liveEnv.groundStation.pm25.classification}${
                                  liveEnv.groundStation.pm25.is_stale ? ' (Stale)' : ''
                                }`
                              : liveEnv.forecastContext.pm25 != null
                              ? 'Open-Meteo model forecast'
                              : liveEnv.groundStation.statusReason || 'No station reading'}
                          </span>
                        </div>
                      </div>

                      {/* Secondary Ground + Weather Strip */}
                      <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-space-sm pt-space-xs">
                        <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            Station PM10
                          </span>
                          <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                            {liveEnv.groundStation.pm10?.value != null
                              ? liveEnv.groundStation.pm10.value
                              : '--'}{' '}
                            <span className="font-label-sm text-label-sm text-outline font-normal">
                              {liveEnv.groundStation.pm10?.unit ?? 'µg/m³'}
                            </span>
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant capitalize">
                            {liveEnv.groundStation.pm10?.classification ?? 'unavailable'}
                            {liveEnv.groundStation.pm10?.is_stale ? ' · stale' : ''}
                          </span>
                        </div>
                        <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            Station NO₂
                          </span>
                          <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                            {liveEnv.groundStation.no2?.value != null
                              ? liveEnv.groundStation.no2.value
                              : '--'}{' '}
                            <span className="font-label-sm text-label-sm text-outline font-normal">
                              {liveEnv.groundStation.no2?.unit ?? 'µg/m³'}
                            </span>
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant capitalize">
                            {liveEnv.groundStation.no2?.classification ?? 'unavailable'}
                            {liveEnv.groundStation.no2?.is_stale ? ' · stale' : ''}
                          </span>
                        </div>
                        <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            Humidity (Model)
                          </span>
                          <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                            {liveEnv.forecastContext.weather?.humidity_pct != null
                              ? `${Math.round(liveEnv.forecastContext.weather.humidity_pct)}%`
                              : '--'}
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {liveEnv.forecastContext.weather?.temperature_c != null
                              ? `${liveEnv.forecastContext.weather.temperature_c}°C`
                              : 'Open-Meteo'}
                          </span>
                        </div>
                        <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            Surface Wind (Model)
                          </span>
                          <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                            {liveEnv.forecastContext.weather?.wind_speed_kmh != null
                              ? Math.round(liveEnv.forecastContext.weather.wind_speed_kmh)
                              : '--'}{' '}
                            <span className="font-label-sm text-label-sm text-outline font-normal">
                              km/h
                            </span>
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {liveEnv.forecastContext.weather?.boundary_layer_height_m != null
                              ? `BLH ${Math.round(liveEnv.forecastContext.weather.boundary_layer_height_m)}m`
                              : 'Open-Meteo'}
                          </span>
                        </div>
                      </div>

                      {/* Separated Model Forecast Context Banner (Explicitly NOT Indian NAQI) */}
                      <div className="relative z-10 rounded-xl bg-surface-container-low border border-surface-variant p-space-md flex flex-col gap-space-xs">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary font-semibold">
                            Atmospheric Model Forecast · Not Indian CPCB NAQI
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {liveEnv.forecastContext.sourceAttribution}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-space-md font-body-sm text-body-sm text-on-surface">
                          <span>
                            Forecast PM2.5:{' '}
                            <strong>
                              {liveEnv.forecastContext.pm25 != null
                                ? `${Math.round(liveEnv.forecastContext.pm25 * 10) / 10} µg/m³`
                                : 'Unavailable'}
                            </strong>
                          </span>
                          <span>
                            Forecast PM10:{' '}
                            <strong>
                              {liveEnv.forecastContext.pm10 != null
                                ? `${Math.round(liveEnv.forecastContext.pm10 * 10) / 10} µg/m³`
                                : 'Unavailable'}
                            </strong>
                          </span>
                          {liveUsAqi !== null && (
                            <span>
                              US AQI (Model): <strong>{Math.round(liveUsAqi)}</strong>
                            </span>
                          )}
                          {liveEaqi !== null && (
                            <span>
                              European AQI (Model): <strong>{Math.round(liveEaqi)}</strong>
                            </span>
                          )}
                        </div>
                        <p className="font-label-sm text-label-sm text-on-surface-variant">
                          {liveEnv.forecastContext.note}
                        </p>
                      </div>
                    </>
                  ) : (
                    <div className="relative z-10 py-space-md font-body-sm text-body-sm text-on-surface-variant">
                      Environmental data is currently unavailable.
                    </div>
                  )
                ) : (
                  /* DEMO MODE HERO CARD */
                  <>
                    <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-space-lg">
                      <div className="flex items-baseline gap-space-md">
                        <div className="flex flex-col">
                          <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-semibold">
                            Indian National AQI (Sample)
                          </span>
                          <span className="font-stat-display text-stat-display text-primary leading-none tracking-tighter tabular-nums">
                            {station.aqi}
                          </span>
                        </div>
                        <div className="flex flex-col gap-space-xs">
                          <div
                            className={`inline-flex items-center gap-1.5 px-space-md py-1 rounded-full font-headline-sm text-headline-sm font-semibold ${
                              station.aqi >= 150
                                ? 'bg-error-container text-on-error-container'
                                : 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                            }`}
                          >
                            <span
                              className={`w-2.5 h-2.5 rounded-full animate-ping ${
                                station.aqi >= 150 ? 'bg-error' : 'bg-on-tertiary-container'
                              }`}
                            />
                            {station.aqiCategory}
                          </div>
                          <span className="font-body-sm text-body-sm text-on-surface-variant">
                            Sensitive groups may experience respiratory irritation
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col justify-center px-space-md py-space-sm rounded-xl bg-surface-container-low sm:min-w-[220px]">
                        <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-medium">
                          Dominant Vector
                        </span>
                        <span className="font-headline-sm text-headline-sm text-primary font-semibold tabular-nums">
                          PM2.5 · {station.pm25} µg/m³
                        </span>
                        <div className="flex items-center gap-1 font-label-sm text-label-sm text-error mt-0.5">
                          <MaterialIcon name="trending_up" className="text-sm" />
                          <span>{(station.pm25 / 25).toFixed(1)}× WHO 24h Reference</span>
                        </div>
                      </div>
                    </div>

                    <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-space-sm pt-space-xs">
                      <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Coarse PM10
                        </span>
                        <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                          {station.pm10}{' '}
                          <span className="font-label-sm text-label-sm text-outline font-normal">
                            µg/m³
                          </span>
                        </span>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Moderate
                        </span>
                      </div>
                      <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Nitrogen Dioxide (NO₂)
                        </span>
                        <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                          {station.no2}{' '}
                          <span className="font-label-sm text-label-sm text-outline font-normal">
                            ppb
                          </span>
                        </span>
                        <span className="font-label-sm text-label-sm text-secondary font-medium">
                          Standard
                        </span>
                      </div>
                      <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Relative Humidity
                        </span>
                        <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                          {station.humidity}%
                        </span>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Comfortable
                        </span>
                      </div>
                      <div className="p-space-sm rounded-xl bg-surface-container-low flex flex-col">
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          Surface Wind
                        </span>
                        <span className="font-headline-sm text-headline-sm text-on-surface font-semibold tabular-nums">
                          {station.windSpeedKmh}{' '}
                          <span className="font-label-sm text-label-sm text-outline font-normal">
                            km/h
                          </span>
                        </span>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          {station.windDirection}
                        </span>
                      </div>
                    </div>

                    <div className="relative z-10 flex items-center justify-between flex-wrap text-on-surface-variant font-label-sm text-label-sm pt-space-xs">
                      <span className="flex items-center gap-1">
                        <MaterialIcon name="tune" className="text-sm text-secondary" />
                        {station.calibrationNote}
                      </span>
                      <span className="text-outline">{station.sourceLabel}</span>
                    </div>
                  </>
                )}
              </section>

              {/* Compact Hourly Air Forecast Timeline */}
              <section className="flex flex-col gap-space-md p-space-lg rounded-2xl bg-surface-container-lowest shadow-sm">
                <div className="flex items-center justify-between flex-wrap gap-space-sm">
                  <div className="flex flex-col">
                    <h2 className="font-headline-md text-headline-md text-primary">
                      Today&apos;s Air Forecast
                    </h2>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      {isLive
                        ? 'Open-Meteo atmospheric dispersion forecast (not official Indian NAQI)'
                        : 'Plan outdoor movement around meteorological dispersion windows'}
                    </span>
                  </div>
                  {/* Metric Toggle Pill */}
                  <div className="inline-flex p-1 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                    <button
                      type="button"
                      onClick={() => setForecastMetric('aqi')}
                      className={`px-space-md py-1 rounded-full transition-all ${
                        forecastMetric === 'aqi'
                          ? 'bg-surface-container-lowest text-primary shadow-sm font-semibold'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {isLive ? 'Model US AQI' : 'AQI Index'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setForecastMetric('pm25')}
                      className={`px-space-md py-1 rounded-full transition-all ${
                        forecastMetric === 'pm25'
                          ? 'bg-surface-container-lowest text-primary shadow-sm font-semibold'
                          : 'text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      PM2.5 µg/m³
                    </button>
                  </div>
                </div>

                {hourlyForecast.length === 0 ? (
                  <div className="p-space-md rounded-xl bg-surface-container-low font-body-sm text-body-sm text-on-surface-variant">
                    {envStatus === 'loading'
                      ? 'Loading Open-Meteo hourly forecast...'
                      : 'Hourly forecast is currently unavailable.'}
                  </div>
                ) : (
                  <div className="flex flex-col gap-space-sm pt-space-xs">
                    {/* Highlight Banner */}
                    <div className="flex items-center justify-between px-space-md py-space-xs rounded-xl bg-gradient-to-r from-secondary-container via-secondary-fixed/40 to-secondary-container text-on-secondary-fixed-variant border border-secondary/20 relative overflow-hidden">
                      <div className="absolute -right-4 -top-6 w-20 h-20 text-secondary/15 pointer-events-none">
                        <LeafWatermark className="w-20 h-20" />
                      </div>
                      <div className="flex items-center gap-space-xs font-label-md text-label-md relative z-10">
                        <MaterialIcon name="potted_plant" className="text-base text-secondary" />
                        <span>
                          {isLive && optimalPoint
                            ? `Lowest Forecast PM2.5 Window: ${optimalPoint.time} (${optimalPoint.pm25} µg/m³ · Model US AQI ${optimalPoint.aqi})`
                            : 'Cleanest Atmospheric Window: 2:00 PM – 5:00 PM (Sample Forecast 110 AQI)'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 relative z-10">
                        <MaterialIcon name="eco" className="text-xs text-secondary" />
                        <span className="font-label-sm text-label-sm uppercase tracking-wide font-semibold text-secondary">
                          {isLive ? 'Forecast Window' : 'Optimal Window'}
                        </span>
                      </div>
                    </div>

                    {/* Stepped Timeline Horizon */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-space-xs pt-space-lg">
                      {hourlyForecast.map((point) => {
                        const val = forecastMetric === 'aqi' ? point.aqi : point.pm25;
                        const maxVal = forecastMetric === 'aqi' ? 200 : 110;
                        const heightPct = Math.max(
                          24,
                          Math.min(92, Math.round((val / maxVal) * 100))
                        );
                        const isSelected = selectedForecast?.time === point.time;

                        return (
                          <button
                            key={point.time}
                            type="button"
                            onClick={() => setSelectedForecast(point)}
                            className="flex flex-col items-center gap-space-xs text-center group cursor-pointer relative focus:outline-none"
                          >
                            {point.isCurrent && (
                              <div className="absolute -top-4 px-2 py-0.5 rounded-full bg-primary text-on-primary font-label-sm text-[10px] uppercase font-bold tracking-wider">
                                Now
                              </div>
                            )}
                            {point.isOptimal && (
                              <div className="absolute -top-2 flex items-center justify-center">
                                <MaterialIcon name="eco" className="text-[13px] text-secondary" />
                              </div>
                            )}
                            <span
                              className={`font-label-sm text-label-sm ${
                                point.isCurrent
                                  ? 'text-primary font-bold'
                                  : point.isOptimal
                                  ? 'text-secondary font-bold pt-1'
                                  : 'text-on-surface-variant'
                              }`}
                            >
                              {point.time}
                            </span>
                            <div
                              className={`w-full h-32 rounded-lg flex flex-col justify-end p-1.5 transition-all ${
                                point.isOptimal
                                  ? 'bg-secondary-fixed/40 border border-secondary/35 shadow-sm'
                                  : point.isCurrent
                                  ? 'bg-surface-container-high shadow-sm'
                                  : 'bg-surface-container group-hover:bg-surface-container-high'
                              } ${isSelected ? 'ring-2 ring-secondary' : ''}`}
                            >
                              <div
                                className={`w-full flex items-center justify-center font-label-sm text-label-sm font-semibold tabular-nums transition-all ${
                                  point.isOptimal
                                    ? 'bg-secondary-container rounded-tl-2xl rounded-tr-md rounded-b-md text-on-secondary-container font-bold shadow-inner'
                                    : point.classification === 'measured'
                                    ? 'bg-primary-container rounded-md text-on-primary'
                                    : point.label === 'Moderate'
                                    ? 'bg-secondary rounded-md text-on-primary opacity-90'
                                    : 'bg-primary-container/85 rounded-md text-on-primary'
                                }`}
                                style={{ height: `${heightPct}%` }}
                              >
                                {val}
                              </div>
                            </div>
                            <span
                              className={`font-label-sm text-label-sm ${
                                point.isHighRisk
                                  ? 'text-error font-medium'
                                  : point.isOptimal
                                  ? 'text-secondary font-semibold'
                                  : 'text-outline'
                              }`}
                            >
                              {point.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {selectedForecast && (
                      <div className="px-space-md py-2 rounded-xl bg-surface-container-low flex items-center justify-between font-body-sm text-body-sm text-on-surface-variant">
                        <span>
                          <strong className="text-primary">{selectedForecast.time}</strong> ·{' '}
                          {selectedForecast.pm25} µg/m³ PM2.5 ·{' '}
                          {selectedForecast.aqi}{' '}
                          {selectedForecast.indexSystem === 'european_aqi'
                            ? 'EAQI'
                            : selectedForecast.indexSystem === 'us_aqi'
                            ? 'US AQI (Model)'
                            : 'Sample AQI'}{' '}
                          ·{' '}
                          <span className="capitalize font-medium text-secondary">
                            {selectedForecast.classification}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate('routine-radar')}
                          className="font-label-sm text-label-sm text-secondary hover:underline"
                        >
                          Adjust Routine →
                        </button>
                      </div>
                    )}

                    {/* Legend & Model Tag */}
                    <div className="flex items-center justify-between flex-wrap gap-2 text-on-surface-variant font-label-sm text-label-sm pt-space-xs">
                      <div className="flex items-center gap-space-md">
                        {!isLive && (
                          <span className="flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-primary-container" />
                            Measured Readings (Sample)
                          </span>
                        )}
                        <span className="flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-secondary" />
                          {isLive
                            ? 'Open-Meteo Model Forecast (Not Indian NAQI)'
                            : 'Atmospheric Forecast Model'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Last 24 Hours Trend (D3) */}
              <section className="p-space-lg rounded-2xl bg-surface-container-lowest shadow-sm">
                <AqiTrendChart
                  data={aqiTrend24h}
                  stationName={
                    isLive
                      ? liveEnv?.locationLabel || household.location
                      : station.stationName
                  }
                  emptyMessage={
                    isLive && envStatus === 'error'
                      ? 'Backend unavailable — 24h forecast trajectory cannot be loaded.'
                      : undefined
                  }
                />
              </section>

              {/* Your Family's Priorities (Deterministic Recommendations) */}
              <section className="flex flex-col gap-space-md">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex flex-col">
                    <h2 className="font-headline-md text-headline-md text-primary">
                      {isLive ? 'Personalized Clean-Air Actions' : "Your Family's 3 Priorities"}
                    </h2>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      {isLive
                        ? `Deterministic rules (${liveRecommendations?.ruleCatalogueVersion ?? 'v1'}) grounded in verified outdoor, forecast & household inputs`
                        : 'Synthesized from home sensors, outdoor air telemetry & calendar (Sample)'}
                    </span>
                  </div>
                  <span className="px-space-sm py-1 rounded-full bg-surface-container font-label-sm text-label-sm text-on-surface-variant font-medium">
                    {isLive
                      ? `${activeRecommendations.length} rule${activeRecommendations.length === 1 ? '' : 's'}`
                      : 'Sample Priorities'}
                  </span>
                </div>

                {isLive ? (
                  recStatus === 'error' ? (
                    <div className="rounded-2xl bg-error-container/60 text-on-error-container p-space-md flex items-center justify-between gap-space-md">
                      <span className="font-body-sm text-body-sm">
                        {recError || 'Unable to compute deterministic recommendations.'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void refreshRecommendations()}
                        className="px-space-md py-1.5 rounded-full bg-primary text-on-primary font-label-sm text-label-sm shrink-0"
                      >
                        Retry
                      </button>
                    </div>
                  ) : recStatus === 'loading' && !liveRecommendations ? (
                    <div className="rounded-2xl bg-surface-container-lowest p-space-lg shadow-sm font-body-sm text-body-sm text-on-surface-variant">
                      Evaluating deterministic household rules...
                    </div>
                  ) : activeRecommendations.length === 0 ? (
                    <div className="rounded-2xl bg-surface-container-lowest p-space-lg shadow-sm font-body-sm text-body-sm text-on-surface-variant">
                      {liveRecommendations?.emptyReason ||
                        'No specific actions triggered for the current conditions and household profile.'}
                    </div>
                  ) : (
                    <div className="grid-auto-cards-lg gap-space-md">
                      {activeRecommendations.slice(0, 5).map((rec) => {
                        const isDone = completedPriorityIds.includes(rec.id);
                        const isExpanded = expandedRecId === rec.id;
                        const isExposure = rec.goal_type === 'exposure_protection';
                        return (
                          <article
                            key={rec.id}
                            className="relative overflow-hidden flex flex-col justify-between gap-space-sm p-space-md rounded-2xl bg-surface-container-lowest shadow-sm hover:shadow-md transition-shadow"
                          >
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-space-md">
                              <div className="flex items-start gap-space-md">
                                <div
                                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                                    isExposure
                                      ? 'bg-secondary-container text-on-secondary-fixed-variant'
                                      : 'bg-tertiary-fixed/40 text-on-tertiary-fixed-variant'
                                  }`}
                                >
                                  <MaterialIcon
                                    name={isExposure ? 'shield' : 'eco'}
                                    className="text-xl"
                                  />
                                </div>
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-space-xs flex-wrap">
                                    <span
                                      className={`px-2 py-0.5 rounded-full font-label-sm text-[10px] uppercase font-bold ${
                                        isExposure
                                          ? 'bg-secondary-container text-on-secondary-fixed-variant'
                                          : 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                                      }`}
                                    >
                                      {isExposure ? 'Exposure Protection' : 'Emissions Reduction'}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-[10px] uppercase">
                                      {rec.priority} · {rec.confidence} confidence
                                    </span>
                                    <span className="font-label-sm text-[11px] text-outline">
                                      #{rec.priority_order} · {rec.id}
                                    </span>
                                  </div>
                                  <h3 className="font-headline-sm text-headline-sm text-primary">
                                    {rec.title}
                                  </h3>
                                  <p className="font-body-sm text-body-sm text-on-surface-variant max-w-xl">
                                    {rec.description}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRecId((prev) => (prev === rec.id ? null : rec.id))
                                  }
                                  className="px-3 py-1.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm hover:text-primary"
                                >
                                  {isExpanded ? 'Hide Evidence' : 'Evidence'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    togglePriorityAction(rec.id, `${rec.title} marked done`)
                                  }
                                  className={`flex items-center gap-1.5 px-space-md py-1.5 rounded-full font-label-md text-label-md font-semibold transition-all ${
                                    isDone
                                      ? 'bg-secondary-container text-on-secondary-fixed-variant'
                                      : 'bg-primary-container text-on-primary hover:bg-primary'
                                  }`}
                                >
                                  <MaterialIcon
                                    name={isDone ? 'check_circle' : 'task_alt'}
                                    className="text-base"
                                  />
                                  <span>{isDone ? 'Done' : 'Mark Done'}</span>
                                </button>
                              </div>
                            </div>

                            {isExpanded && (
                              <div className="mt-1 p-space-sm rounded-xl bg-surface-container-low flex flex-col gap-1.5 text-on-surface-variant font-body-sm text-body-sm">
                                <div>
                                  <strong className="text-primary">Why:</strong> {rec.reason}
                                </div>
                                {rec.supporting_evidence.length > 0 && (
                                  <div>
                                    <strong className="text-primary">Evidence:</strong>{' '}
                                    {rec.supporting_evidence
                                      .map((ev) => `[${ev.classification}] ${ev.summary}`)
                                      .join(' · ')}
                                  </div>
                                )}
                                {rec.limitations.length > 0 && (
                                  <div>
                                    <strong className="text-primary">Limitations:</strong>{' '}
                                    {rec.limitations.join(' ')}
                                  </div>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                      {liveRecommendations && liveRecommendations.safetyDisclaimers.length > 0 && (
                        <p className="col-span-full font-label-sm text-label-sm text-on-surface-variant px-1">
                          {liveRecommendations.safetyDisclaimers[0]}
                        </p>
                      )}
                    </div>
                  )
                ) : (
                  <div className="grid-auto-cards-lg gap-space-md">
                    {INITIAL_PRIORITIES.map((item) => {
                      const isDone =
                        item.actionType === 'purifier-boost'
                          ? purifierBoosted
                          : completedPriorityIds.includes(item.id);
                      const iconBoxClasses =
                        item.tone === 'tertiary'
                          ? 'bg-tertiary-fixed/30 text-tertiary'
                          : item.tone === 'secondary'
                          ? 'bg-secondary-container text-on-secondary-fixed-variant'
                          : 'bg-surface-container text-on-surface-variant';
                      const categoryColor =
                        item.tone === 'tertiary'
                          ? 'text-tertiary-container'
                          : item.tone === 'secondary'
                          ? 'text-secondary'
                          : 'text-on-surface-variant';

                      return (
                        <article
                          key={item.id}
                          className="relative overflow-hidden flex flex-col justify-between gap-space-md p-space-md rounded-2xl bg-surface-container-lowest shadow-sm hover:shadow-md transition-shadow"
                        >
                          <div className="absolute right-0 top-0 w-32 h-full pointer-events-none z-0 opacity-10 flex items-center justify-end pr-2 text-secondary">
                            <LeafWatermark className="w-24 h-24" />
                          </div>
                          <div className="relative z-10 flex items-start gap-space-md">
                            <div
                              className={`relative w-12 h-12 rounded-xl flex items-center justify-center shrink-0 overflow-hidden ${iconBoxClasses}`}
                            >
                              <LeafWatermark className="absolute -bottom-1 -right-1 w-6 h-6 text-secondary/35" />
                              <MaterialIcon name={item.iconName} className="text-2xl relative z-10" />
                            </div>
                            <div className="flex flex-col gap-space-xs">
                              <div className="flex items-center gap-space-xs">
                                <span
                                  className={`font-label-sm text-label-sm uppercase tracking-wider font-bold ${categoryColor}`}
                                >
                                  {item.category}
                                </span>
                                <span className="text-outline font-label-sm text-label-sm">
                                  · {item.priorityNumber}
                                </span>
                              </div>
                              <h3 className="font-headline-sm text-headline-sm text-primary">
                                {item.title}
                              </h3>
                              <p className="font-body-sm text-body-sm text-on-surface-variant max-w-xl">
                                {item.description}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDemoPriorityClick(item.id)}
                            className={`relative z-10 flex items-center gap-space-xs px-space-md py-space-sm rounded-full font-label-md text-label-md font-semibold whitespace-nowrap self-stretch sm:self-auto justify-center transition-all ${
                              isDone
                                ? 'bg-secondary-container text-on-secondary-fixed-variant'
                                : item.actionType === 'purifier-boost'
                                ? 'bg-primary-container text-on-primary hover:bg-primary shadow-sm'
                                : 'bg-surface-container-high text-primary hover:bg-surface-container-highest'
                            }`}
                          >
                            <MaterialIcon
                              name={
                                isDone
                                  ? 'check_circle'
                                  : item.actionType === 'purifier-boost'
                                  ? 'mode_fan'
                                  : item.actionType === 'route-view'
                                  ? 'alt_route'
                                  : 'alarm'
                              }
                              className="text-base"
                            />
                            <span>{isDone ? item.completedLabel : item.actionLabel}</span>
                          </button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Ask Aira Conversational Assistant Card */}
              <section className="relative overflow-hidden rounded-2xl bg-primary-container text-on-primary p-space-lg shadow-md flex flex-col gap-space-md">
                <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-secondary-fixed opacity-10 blur-3xl pointer-events-none" />
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-space-sm">
                    <div className="w-9 h-9 rounded-full bg-secondary-fixed/20 flex items-center justify-center text-secondary-fixed">
                      <MaterialIcon name="auto_awesome" className="text-xl" />
                    </div>
                    <div>
                      <h3 className="font-headline-sm text-headline-sm text-on-primary">
                        Ask Aira anything about today&apos;s air
                      </h3>
                      <span className="font-body-sm text-body-sm text-on-primary-container">
                        Calm domestic synthesis tailored to your household profile
                      </span>
                    </div>
                  </div>
                  <span className="px-space-xs py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed-variant font-label-sm text-label-sm font-semibold">
                    {isLive ? 'Grounded AI' : 'Demo AI'}
                  </span>
                </div>

                {/* Suggested Prompt Chips */}
                <div className="flex flex-wrap gap-space-xs">
                  {[
                    'Is it safe to exercise outdoors this afternoon?',
                    'How should we ventilate our home today?',
                    'What should our household prioritize today?',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => askAiraWithPrompt(prompt)}
                      className="px-space-md py-space-xs rounded-full bg-white/10 hover:bg-white/15 text-on-primary font-body-sm text-body-sm transition-colors text-left"
                    >
                      &ldquo;{prompt}&rdquo;
                    </button>
                  ))}
                </div>

                {/* Conversational Input Bar */}
                <form onSubmit={handleAskSubmit} className="relative flex items-center mt-space-xs">
                  <input
                    value={askInput}
                    onChange={(e) => setAskInput(e.target.value)}
                    className="w-full pl-space-md pr-24 py-space-sm rounded-full bg-surface-container-lowest text-on-surface font-body-sm text-body-sm focus:outline-none placeholder:text-outline shadow-inner"
                    placeholder={
                      voiceActive
                        ? 'Listening... speak or type your question'
                        : 'Ask Aira about outdoor windows, indoor rooms, or routines...'
                    }
                    type="text"
                  />
                  <div className="absolute right-2 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setVoiceActive((prev) => !prev);
                        showToast(
                          !voiceActive
                            ? 'Voice input ready in Ask Aira'
                            : 'Voice input paused'
                        );
                      }}
                      className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                        voiceActive
                          ? 'bg-secondary-container text-secondary'
                          : 'text-outline hover:text-primary'
                      }`}
                      title="Voice Search"
                    >
                      <MaterialIcon name={voiceActive ? 'graphic_eq' : 'mic'} className="text-lg" />
                    </button>
                    <button
                      type="submit"
                      className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-on-primary hover:bg-secondary transition-colors"
                      title="Submit Question"
                    >
                      <MaterialIcon name="arrow_forward" className="text-lg" />
                    </button>
                  </div>
                </form>
              </section>
            </div>

            {/* Right Column: Family Air Briefing & Household Companion Panel (4 columns on xl+, 2-col grid on md-lg) */}
            <aside className="xl:col-span-4 grid grid-cols-1 md:grid-cols-2 xl:flex xl:flex-col gap-space-lg min-w-0">
              {/* Family Health Profiles Card */}
              <div className="p-space-lg rounded-2xl bg-surface-container-lowest shadow-sm flex flex-col gap-space-md">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-space-xs">
                    <MaterialIcon name="diversity_1" className="text-secondary text-xl" />
                    <h3 className="font-headline-sm text-headline-sm text-primary">
                      Family Air Briefing
                    </h3>
                  </div>
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    {household.members.length} profiles
                  </span>
                </div>

                {household.members.length === 0 ? (
                  <div className="p-space-md rounded-xl bg-surface-container-low flex flex-col gap-space-sm">
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      No household members added yet. Add member sensitivities in Settings or Onboarding to tailor alerts.
                    </p>
                    <button
                      type="button"
                      onClick={() => navigate('settings-profile')}
                      className="self-start px-space-md py-1.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm font-semibold"
                    >
                      Configure Household
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-space-sm">
                    {household.members.map((member) => {
                      const avatarClass =
                        member.accentTone === 'error'
                          ? 'bg-error-container text-on-error-container'
                          : member.accentTone === 'tertiary'
                          ? 'bg-tertiary-fixed text-tertiary'
                          : 'bg-secondary-container text-on-secondary-fixed-variant';
                      const conditionTextClass =
                        member.accentTone === 'error'
                          ? 'text-error'
                          : member.accentTone === 'secondary'
                          ? 'text-secondary'
                          : 'text-on-surface-variant';
                      const badgeClasses =
                        member.sensitivityLevel === 'High Sensitivity'
                          ? 'bg-error-container text-on-error-container'
                          : 'bg-surface-container-high text-on-surface-variant';

                      return (
                        <div
                          key={member.id}
                          className="relative overflow-hidden p-space-sm rounded-xl bg-surface-container-low flex flex-col gap-space-xs"
                        >
                          <div className="absolute right-0 top-0 w-24 h-full pointer-events-none z-0 opacity-10 flex items-center justify-end pr-2 text-secondary">
                            <LeafWatermark className="w-16 h-16" />
                          </div>
                          <div className="relative z-10 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-space-xs min-w-0">
                              <div
                                className={`relative w-7 h-7 rounded-full font-label-sm text-label-sm font-bold flex items-center justify-center shrink-0 ${avatarClass}`}
                              >
                                <LeafWatermark className="absolute -bottom-1 -right-1 w-3.5 h-3.5 text-secondary/35" />
                                <span className="relative z-10">{member.initial}</span>
                              </div>
                              <div className="flex flex-col min-w-0">
                                <span className="font-body-sm text-body-sm font-semibold text-on-surface truncate">
                                  {member.name}
                                </span>
                                <span
                                  className={`font-label-sm text-label-sm font-medium ${conditionTextClass}`}
                                >
                                  {member.conditionLabel}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <MaterialIcon name="eco" className="text-xs text-secondary/70" />
                              <span
                                className={`px-space-xs py-0.5 rounded-full font-label-sm text-[10px] font-semibold uppercase ${badgeClasses}`}
                              >
                                {member.sensitivityLevel}
                              </span>
                            </div>
                          </div>
                          <p className="relative z-10 font-body-sm text-body-sm text-on-surface-variant pl-9">
                            {member.dailyGuidance}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Impact Receipts Shortcut Card */}
              <div className="p-space-lg rounded-2xl bg-surface-container-low shadow-sm flex flex-col gap-space-md relative overflow-hidden">
                <div className="absolute right-0 top-0 w-32 h-full pointer-events-none z-0 opacity-10 flex items-center justify-end pr-2 text-secondary">
                  <LeafWatermark className="w-24 h-24" />
                </div>
                <div className="relative z-10 flex items-center justify-between">
                  <div className="flex items-center gap-space-xs">
                    <MaterialIcon name="shield_with_heart" className="text-secondary text-xl" />
                    <h3 className="font-headline-sm text-headline-sm text-primary">
                      {isLive ? 'Clean-Air Action Log' : 'Weekly Domestic Defense'}
                    </h3>
                  </div>
                  <span className="px-space-xs py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm font-semibold">
                    {isLive ? 'Receipts' : '7 Days · Sample'}
                  </span>
                </div>

                {isLive ? (
                  <p className="relative z-10 font-body-sm text-body-sm text-on-surface-variant">
                    Review your action completion log and transparent estimation assumptions in Impact Receipts.
                  </p>
                ) : (
                  <div className="relative z-10 flex flex-col gap-space-sm">
                    <div className="p-space-md rounded-xl bg-surface-container-lowest flex flex-col">
                      <div className="flex items-center justify-between">
                        <span className="font-stat-display text-stat-display text-secondary leading-tight font-bold tabular-nums">
                          42 hrs
                        </span>
                        <span className="px-space-xs py-0.5 rounded-full bg-secondary-fixed/40 text-on-secondary-fixed-variant font-label-sm text-[10px] font-semibold uppercase flex items-center gap-0.5">
                          <MaterialIcon name="nest_eco_leaf" className="text-xs" />
                          Sample
                        </span>
                      </div>
                      <span className="font-body-sm text-body-sm text-on-surface-variant">
                        HEPA-filtered air maintained inside living quarters (Sample Est.)
                      </span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => navigate('impact-receipts')}
                  className="w-full py-space-sm rounded-full bg-surface-container-lowest text-primary hover:bg-surface-container transition-colors font-label-md text-label-md font-semibold text-center shadow-sm relative z-10"
                >
                  View Complete Impact Receipt
                </button>
              </div>

              {/* Household Indoor Air Hub Quick Status */}
              <button
                type="button"
                onClick={() => navigate('indoor-air-coach')}
                className="w-full text-left p-space-md rounded-2xl bg-surface-container-lowest shadow-sm flex items-center justify-between relative overflow-hidden hover:bg-surface-container-low transition-colors"
              >
                <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden rounded-2xl">
                  <BotanicalImage
                    src={ASSETS.livingRoom}
                    alt="Sanctuary botanical detail"
                    className="absolute right-0 top-0 w-2/5 h-full object-cover object-right opacity-15 [mask-image:linear-gradient(to_left,black_10%,transparent_90%)]"
                  />
                  <div className="absolute -right-2 -bottom-3 text-secondary opacity-10 flex items-center justify-end pointer-events-none">
                    <LeafWatermark className="w-20 h-20" />
                  </div>
                </div>
                <div className="flex items-center gap-space-sm relative z-10">
                  <div className="relative w-10 h-10 rounded-xl bg-secondary-container flex items-center justify-center text-on-secondary-fixed-variant shadow-sm">
                    <LeafWatermark className="absolute -bottom-1 -right-1 w-5 h-5 text-secondary/35" />
                    <MaterialIcon name="air" className="text-xl relative z-10" />
                  </div>
                  <div className="flex flex-col">
                    <div className="flex items-center gap-1">
                      <span className="font-body-sm text-body-sm font-semibold text-on-surface">
                        {isLive
                          ? latestIndoorObs
                            ? latestIndoorObs.name
                            : 'Indoor Air Coach'
                          : 'Living Room Sanctuary'}
                      </span>
                      <MaterialIcon name="nest_eco_leaf" className="text-xs text-secondary" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                      <span className="font-label-sm text-label-sm text-secondary font-medium">
                        {isLive
                          ? latestIndoorObs
                            ? latestIndoorObs.pm25 !== null
                              ? `${latestIndoorObs.pm25} µg/m³ PM2.5 · ${latestIndoorObs.classification}`
                              : latestIndoorObs.statusLabel
                            : 'No indoor readings logged'
                          : `${livingDisplayAqi} AQI · ${purifierBoosted ? 'Boost Active' : 'Sample Eco Active'}`}
                      </span>
                    </div>
                  </div>
                </div>
                <MaterialIcon name="chevron_right" className="text-outline text-lg relative z-10" />
              </button>
            </aside>
          </div>
        </PageContainer>
      </div>

      {/* ==================== MOBILE TODAY SCREEN (< md) ==================== */}
      <div className="md:hidden flex flex-col w-full pb-8 px-4 gap-4">
        {isLive && envStatus === 'error' && envError && (
          <div className="rounded-xl bg-error-container/80 text-on-error-container p-4 flex flex-col gap-2">
            <div className="font-label-md text-label-md font-bold">
              Live Backend Unavailable
            </div>
            <p className="font-body-sm text-body-sm">{envError.message}</p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void refreshLiveEnvironmental()}
                className="px-3 py-1.5 rounded-full bg-primary text-on-primary font-label-sm text-label-sm"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setDataMode('demo')}
                className="px-3 py-1.5 rounded-full bg-surface-container-lowest text-primary font-label-sm text-label-sm"
              >
                Switch to Demo
              </button>
            </div>
          </div>
        )}

        {/* Atmospheric Health & City Pulse */}
        <section className="flex flex-col gap-2 pt-2">
          <div className="bg-surface-container-low rounded-xl p-4 shadow-sm relative overflow-hidden">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-secondary tracking-wider uppercase">
                  {isLive ? 'Live Atmospheric Context' : 'Atmospheric Context · Demo Feed'}
                </span>
                <h2 className="font-headline-sm text-headline-sm text-primary tracking-tight mt-0.5">
                  {isLive ? liveEnv?.locationLabel || household.location : station.city}
                </h2>
              </div>
              <div className="flex items-center gap-1.5 px-3 py-1 bg-surface-container-high rounded-full shrink-0">
                <span className="w-2 h-2 rounded-full bg-on-tertiary-container animate-pulse" />
                <span className="font-label-md text-label-md text-on-surface tabular-nums">
                  {isLive
                    ? naqiValid
                      ? `NAQI ${liveEnv?.indianNaqi.aqi} · ${liveEnv?.indianNaqi.category}`
                      : liveEnv?.indianNaqi.status === 'insufficient_data'
                      ? 'NAQI: Insufficient 16h Data'
                      : 'NAQI Unavailable'
                    : `AQI ${station.aqi} · ${station.aqiCategory}`}
                </span>
              </div>
            </div>
            {isLive && liveEnv && !naqiValid && (
              <p className="font-body-sm text-body-sm text-on-surface-variant mt-2">
                {liveEnv.forecastContext.pm25 != null
                  ? `Open-Meteo forecast PM2.5 (not Indian NAQI): ${Math.round(liveEnv.forecastContext.pm25 * 10) / 10} µg/m³`
                  : liveEnv.indianNaqi.reason}
              </p>
            )}
            <button
              type="button"
              onClick={() => navigate('routine-radar')}
              className="w-full mt-3 flex items-center gap-2 p-2.5 bg-surface-container-lowest/80 backdrop-blur rounded-lg text-left hover:bg-surface-container-lowest transition-colors"
            >
              <div className="w-8 h-8 rounded-full bg-secondary-container flex items-center justify-center shrink-0">
                <MaterialIcon name="wb_twilight" className="text-secondary text-[18px]" />
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label-md text-label-md text-primary font-semibold truncate">
                    {isLive ? 'Forecast Dispersion Window' : 'Cleanest Window Today'}
                  </span>
                  <span className="font-label-sm text-label-sm text-secondary font-bold shrink-0">
                    {isLive && optimalPoint ? optimalPoint.time : '14:00 – 16:00'}
                  </span>
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                  {isLive && optimalPoint
                    ? `Lowest forecast PM2.5 ~${optimalPoint.pm25} µg/m³ (Not Indian NAQI)`
                    : 'Thermal lift drops PM2.5 to ~44. Peak smog expected at 20:30.'}
                </p>
              </div>
            </button>
          </div>
        </section>

        {/* Last 24 Hours Trend (D3 Mobile) */}
        <section className="p-4 rounded-2xl bg-surface-container-lowest shadow-sm">
          <AqiTrendChart
            data={aqiTrend24h}
            stationName={
              isLive ? liveEnv?.locationLabel || household.location : station.neighbourhood
            }
            compact
          />
        </section>

        {/* Indoor Room Card (Live logged vs Demo simulation) */}
        {isLive ? (
          <section className="rounded-2xl bg-primary-container text-on-primary p-5 shadow-md flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary-fixed">
                Indoor Observations
              </span>
              <button
                type="button"
                onClick={() => navigate('indoor-air-coach')}
                className="font-label-sm text-label-sm underline text-primary-fixed"
              >
                Log Room Reading
              </button>
            </div>
            {latestIndoorObs ? (
              <div className="flex items-baseline justify-between">
                <div>
                  <div className="font-headline-sm text-headline-sm text-white">
                    {latestIndoorObs.name}
                  </div>
                  <div className="font-body-sm text-body-sm text-primary-fixed-dim">
                    {latestIndoorObs.freshnessLabel}
                  </div>
                </div>
                <div className="text-right">
                  <span className="font-display-lg-mobile text-display-lg-mobile font-bold text-white tabular-nums">
                    {latestIndoorObs.pm25 ?? '--'}
                  </span>
                  <span className="font-label-sm text-label-sm text-secondary-container ml-1">
                    µg/m³
                  </span>
                </div>
              </div>
            ) : (
              <p className="font-body-sm text-body-sm text-primary-fixed-dim">
                No room readings logged yet. Record measured or estimated indoor PM2.5 in Indoor Air Coach.
              </p>
            )}
          </section>
        ) : (
          <section className="relative bg-primary-container text-on-primary rounded-2xl p-5 shadow-md overflow-hidden">
            <div className="relative z-10 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setMobileRoomIdx((prev) => (prev + 1) % MOBILE_DEMO_ROOMS.length)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-primary/40 hover:bg-primary/60 transition-colors rounded-full text-primary-fixed"
                >
                  <MaterialIcon name="meeting_room" className="text-[16px]" />
                  <span className="font-label-md text-label-md font-medium">
                    {currentMobileRoom.name}
                  </span>
                  <MaterialIcon name="expand_more" className="text-[16px]" />
                </button>
                <button
                  type="button"
                  onClick={togglePurifierBoost}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary text-primary-fixed"
                >
                  <MaterialIcon name="eco" className="text-[14px]" />
                  <span className="font-label-sm text-label-sm font-medium">
                    {purifierBoosted && mobileRoomIdx === 0 ? 'Boost Active' : currentMobileRoom.mode}
                  </span>
                </button>
              </div>
              <div className="flex items-baseline justify-between mt-1">
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-display-lg-mobile text-display-lg-mobile font-bold tracking-tight text-white tabular-nums">
                      {mobileRoomIdx === 0 && purifierBoosted ? 18 : currentMobileRoom.aqi}
                    </span>
                    <span className="font-headline-sm text-headline-sm text-secondary-container">
                      AQI
                    </span>
                  </div>
                  <p className="font-label-md text-label-md text-primary-fixed-dim">
                    Clean air cocoon active · Sample telemetry
                  </p>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Conversational Ask Aira Inline Delight Chip */}
        <section className="flex flex-col">
          <button
            type="button"
            onClick={() => askAiraWithPrompt('What should we prioritize for our air today?')}
            className="flex items-center gap-2 p-3 bg-surface-container-low rounded-xl shadow-sm transition-all hover:bg-surface-container text-left w-full"
          >
            <div className="w-9 h-9 rounded-full bg-primary flex items-center justify-center shrink-0 text-white">
              <MaterialIcon name="auto_awesome" className="text-[18px]" />
            </div>
            <div className="flex-1 min-w-0">
              <span className="font-label-sm text-label-sm text-secondary font-semibold uppercase tracking-wider block">
                Ask Aira
              </span>
              <span className="font-body-md text-body-md text-on-surface truncate block font-medium">
                &ldquo;What should we prioritize for our air today?&rdquo;
              </span>
            </div>
            <div className="w-8 h-8 rounded-full bg-surface-container-highest flex items-center justify-center text-primary shrink-0">
              <MaterialIcon name="mic" className="text-[18px]" />
            </div>
          </button>
        </section>

        {/* Mobile Priorities */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <MaterialIcon name="task_alt" className="text-secondary text-[20px]" />
              <h3 className="font-headline-sm text-headline-sm text-primary">
                {isLive ? 'Recommended Actions' : 'Daily Strategic Windows'}
              </h3>
            </div>
            <span className="font-label-sm text-label-sm text-secondary font-semibold">
              {isLive
                ? `${activeRecommendations.length} rules`
                : '3 Recommended'}
            </span>
          </div>

          {isLive ? (
            activeRecommendations.slice(0, 4).map((rec) => {
              const isDone = completedPriorityIds.includes(rec.id);
              return (
                <div
                  key={rec.id}
                  className="bg-surface-container-low rounded-xl p-4 shadow-sm flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-[11px] uppercase font-semibold">
                      {rec.goal_type === 'exposure_protection' ? 'Exposure' : 'Emissions'}
                    </span>
                    <span className="font-label-sm text-label-sm text-on-surface-variant capitalize">
                      {rec.priority}
                    </span>
                  </div>
                  <h4 className="font-label-md text-label-md text-primary font-semibold">
                    {rec.title}
                  </h4>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    {rec.description}
                  </p>
                  <button
                    type="button"
                    onClick={() => togglePriorityAction(rec.id, `${rec.title} marked done`)}
                    className={`py-2 px-3 rounded-full font-label-md text-label-md font-semibold text-center ${
                      isDone
                        ? 'bg-secondary-container text-on-secondary-fixed-variant'
                        : 'bg-primary text-white'
                    }`}
                  >
                    {isDone ? 'Done ✓' : 'Mark Done'}
                  </button>
                </div>
              );
            })
          ) : (
            INITIAL_PRIORITIES.map((item) => {
              const isDone =
                item.actionType === 'purifier-boost'
                  ? purifierBoosted
                  : completedPriorityIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  className="bg-surface-container-low rounded-xl p-4 shadow-sm flex flex-col gap-3"
                >
                  <h4 className="font-label-md text-label-md text-primary font-semibold">
                    {item.mobileTitle}
                  </h4>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    {item.mobileDescription}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDemoPriorityClick(item.id)}
                    className={`py-2 px-3 rounded-full font-label-md text-label-md font-semibold text-center ${
                      isDone
                        ? 'bg-secondary-container text-on-secondary-fixed-variant'
                        : 'bg-primary text-white'
                    }`}
                  >
                    {isDone ? item.completedLabel : item.mobileActionLabel}
                  </button>
                </div>
              );
            })
          )}
        </section>
      </div>

      {/* Low-Exposure Route Modal */}
      {routeModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Low-Exposure School Route"
          className="fixed inset-0 z-50 bg-primary/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-surface-container-lowest p-6 shadow-xl flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                Transit Defense · Sample Route Brief
              </span>
              <button
                type="button"
                onClick={() => setRouteModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant"
              >
                <MaterialIcon name="close" className="text-base" />
              </button>
            </div>
            <h3 className="font-headline-sm text-headline-sm text-primary">
              12th Main Shaded Bypass → School Gate
            </h3>
            <BotanicalImage
              src={ASSETS.greenPathway}
              alt="Shaded green residential route"
              className="w-full h-36 rounded-xl object-cover"
            />
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              Avoids Outer Ring Road idling signals at 8:15 AM. Estimated ~32% lower roadside particulate exposure along tree-lined inner lanes.
            </p>
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={() => {
                  setRouteModalOpen(false);
                  navigate('routine-radar');
                }}
                className="px-4 py-2 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-md text-label-md"
              >
                Open Routine Radar
              </button>
              <button
                type="button"
                onClick={() => setRouteModalOpen(false)}
                className="px-4 py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Family Report Modal */}
      {reportModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Export Family Air Briefing"
          className="fixed inset-0 z-50 bg-primary/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-surface-container-lowest p-6 shadow-xl flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                Family Air Report
              </span>
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant"
              >
                <MaterialIcon name="close" className="text-base" />
              </button>
            </div>
            <h3 className="font-headline-sm text-headline-sm text-primary">
              {household.householdName} · Today&apos;s Summary
            </h3>
            <div className="rounded-xl bg-surface-container-low p-4 flex flex-col gap-2 font-body-sm text-body-sm text-on-surface-variant">
              <div className="flex justify-between gap-2">
                <span>{isLive ? 'Indian CPCB NAQI' : 'Station (Demo Feed)'}</span>
                <strong className="text-primary text-right">
                  {isLive
                    ? naqiValid
                      ? `${liveEnv?.indianNaqi.aqi} (${liveEnv?.indianNaqi.category})`
                      : liveEnv?.indianNaqi.status ?? 'Unavailable'
                    : `${station.aqi} AQI (${station.aqiCategory})`}
                </strong>
              </div>
              {isLive && liveEnv?.forecastContext.pm25 != null && (
                <div className="flex justify-between gap-2">
                  <span>Forecast PM2.5 (Not NAQI)</span>
                  <strong className="text-secondary">
                    {Math.round(liveEnv.forecastContext.pm25 * 10) / 10} µg/m³
                  </strong>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span>Protected Profiles</span>
                <strong className="text-primary">{household.members.length} members</strong>
              </div>
            </div>
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="px-4 py-2 rounded-full bg-surface-container text-on-surface-variant font-label-md text-label-md"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  handleDownloadSummary();
                  setReportModalOpen(false);
                }}
                className="px-4 py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md flex items-center gap-1.5"
              >
                <MaterialIcon name="download" className="text-base" />
                <span>Download Summary</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
