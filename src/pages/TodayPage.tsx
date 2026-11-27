import React, { useState } from 'react';
import { AqiTrendChart } from '../components/charts/AqiTrendChart';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { BreezeLines, LeafWatermark } from '../components/common/LeafAccent';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import { ASSETS, INITIAL_PRIORITIES, POPULAR_LOCATIONS } from '../data/mockData';
import { HourlyForecastPoint } from '../types/aira';

const MOBILE_ROOMS = [
  { name: 'Living Room', aqi: 24, pm25: 4.2, humidity: 52, tempC: 23.8, efficiency: 94, mode: 'Pure Haven Eco' },
  { name: 'Nursery', aqi: 19, pm25: 3.6, humidity: 51, tempC: 23.2, efficiency: 97, mode: 'Quiet Night' },
  { name: 'Master Bedroom', aqi: 22, pm25: 4.0, humidity: 50, tempC: 23.5, efficiency: 92, mode: 'Sleep Guard' },
  { name: 'Home Office', aqi: 28, pm25: 5.4, humidity: 49, tempC: 24.1, efficiency: 89, mode: 'Focus Flow' },
];

export const TodayPage: React.FC = () => {
  const {
    household,
    updateHousehold,
    station,
    hourlyForecast,
    aqiTrend24h,
    purifierBoosted,
    togglePurifierBoost,
    completedPriorityIds,
    togglePriorityAction,
    askAiraWithPrompt,
    navigate,
    showToast,
  } = useAira();

  const [locationMenuOpen, setLocationMenuOpen] = useState(false);
  const [forecastMetric, setForecastMetric] = useState<'aqi' | 'pm25'>('aqi');
  const [selectedForecast, setSelectedForecast] = useState<HourlyForecastPoint | null>(null);
  const [askInput, setAskInput] = useState('');
  const [voiceActive, setVoiceActive] = useState(false);
  const [routeModalOpen, setRouteModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [mobileRoomIdx, setMobileRoomIdx] = useState(0);

  const currentMobileRoom = MOBILE_ROOMS[mobileRoomIdx];
  const livingDisplayAqi = purifierBoosted ? 18 : 24;

  const handleSelectLocation = (loc: string) => {
    const cityShort = loc.split(',')[0].trim();
    updateHousehold((prev) => ({
      ...prev,
      location: loc,
      cityShort: `${cityShort}, Bengaluru`,
    }));
    setLocationMenuOpen(false);
    showToast(`Monitoring station switched to ${loc} (Sample Feed)`);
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
    const summaryText = [
      `Aira Family Air Briefing — ${household.householdName}`,
      `Location: ${station.neighbourhood} (${station.stationName})`,
      `Notice: Demonstration / Sample Environmental Feed`,
      `Current AQI: ${station.aqi} (${station.aqiCategory}) | PM2.5: ${station.pm25} µg/m³`,
      `Cleanest Window: 2:00 PM – 5:00 PM (Predicted ~110 AQI)`,
      `Living Room Sanctuary: ${livingDisplayAqi} AQI (${purifierBoosted ? 'Boost Active' : 'Eco Active'})`,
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

  const handlePriorityClick = (priorityId: string) => {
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

  return (
    <div className="flex flex-col w-full">
      {/* ==================== DESKTOP TODAY DASHBOARD (lg+) ==================== */}
      <div className="hidden lg:flex flex-col w-full pb-margin-lg">
        <div className="relative w-full max-w-7xl mx-auto flex flex-col gap-space-xl">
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
                  Sample Domestic Telemetry
                </span>
                <span className="font-label-sm text-label-sm text-on-surface-variant font-medium">
                  · {station.updatedLabel}
                </span>
              </div>
              <h1 className="font-headline-lg text-headline-lg text-primary tracking-tight">
                Good morning, {household.primaryUserName.split(' ')[0]}. Let&apos;s make today a little easier on your lungs.
              </h1>
              <p className="font-body-md text-body-md text-on-surface-variant">
                Atmospheric inversion in {station.city} is trapping vehicular particulates. Protect early routines before the 2 PM clearing window.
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
                  title="Select Monitoring Station"
                >
                  <MaterialIcon name="location_on" className="text-secondary text-lg" />
                  <span className="font-label-md text-label-md text-on-surface font-medium">
                    {station.neighbourhood}
                  </span>
                  <MaterialIcon
                    name="arrow_drop_down"
                    className={`text-outline text-base transition-transform ${
                      locationMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {locationMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-surface-container-lowest shadow-lg border border-surface-variant p-2 z-50 flex flex-col gap-1">
                    <span className="px-3 py-1 font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                      Sample Stations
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

              {/* Station Badge */}
              <div className="flex items-center gap-1.5 px-space-md py-space-sm rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm">
                <span className="w-2 h-2 rounded-full bg-secondary" />
                <span>{station.stationId.toUpperCase()} · Demo Mode</span>
              </div>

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

          {/* Main Asymmetric Dashboard Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-xl items-start">
            {/* Primary Core Flow (Left & Center: 8 columns) */}
            <div className="lg:col-span-8 flex flex-col gap-space-xl">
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

                {/* Watermark Notice / Transparency Guardrail */}
                <div className="relative z-10 flex items-center justify-between flex-wrap gap-space-xs px-space-sm py-1.5 rounded-md bg-surface-container font-label-sm text-label-sm text-on-surface-variant tracking-wider uppercase">
                  <span className="flex items-center gap-1.5">
                    <MaterialIcon name="verified_user" className="text-sm text-tertiary-fixed-dim" />
                    {station.stationName}
                  </span>
                  <span className="font-semibold text-outline text-[10px]">
                    Demo Data · Illustrative Purpose Only
                  </span>
                </div>

                {/* Master AQI Split Display */}
                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-space-lg">
                  <div className="flex items-baseline gap-space-md">
                    <div className="flex flex-col">
                      <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-semibold">
                        Indian National AQI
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

                  {/* Primary Pollutant Capsule */}
                  <div className="flex flex-col justify-center px-space-md py-space-sm rounded-xl bg-surface-container-low max-w-xs">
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

                {/* Secondary Environmental Strip */}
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

                {/* Editorial Source Stamp Footer */}
                <div className="relative z-10 flex items-center justify-between flex-wrap text-on-surface-variant font-label-sm text-label-sm pt-space-xs">
                  <span className="flex items-center gap-1">
                    <MaterialIcon name="tune" className="text-sm text-secondary" />
                    {station.calibrationNote}
                  </span>
                  <span className="text-outline">{station.sourceLabel}</span>
                </div>
              </section>

              {/* Compact Hourly Air Forecast Timeline */}
              <section className="flex flex-col gap-space-md p-space-lg rounded-2xl bg-surface-container-lowest shadow-sm">
                <div className="flex items-center justify-between flex-wrap gap-space-sm">
                  <div className="flex flex-col">
                    <h2 className="font-headline-md text-headline-md text-primary">
                      Today&apos;s Air Forecast
                    </h2>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      Plan outdoor movement around meteorological dispersion windows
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
                      AQI Index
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

                <div className="flex flex-col gap-space-sm pt-space-xs">
                  {/* Highlight Banner */}
                  <div className="flex items-center justify-between px-space-md py-space-xs rounded-xl bg-gradient-to-r from-secondary-container via-secondary-fixed/40 to-secondary-container text-on-secondary-fixed-variant border border-secondary/20 relative overflow-hidden">
                    <div className="absolute -right-4 -top-6 w-20 h-20 text-secondary/15 pointer-events-none">
                      <LeafWatermark className="w-20 h-20" />
                    </div>
                    <div className="flex items-center gap-space-xs font-label-md text-label-md relative z-10">
                      <MaterialIcon name="potted_plant" className="text-base text-secondary" />
                      <span>
                        Cleanest Atmospheric Window: 2:00 PM – 5:00 PM (Forecast 110 AQI)
                      </span>
                    </div>
                    <div className="flex items-center gap-1 relative z-10">
                      <MaterialIcon name="eco" className="text-xs text-secondary" />
                      <span className="font-label-sm text-label-sm uppercase tracking-wide font-semibold text-secondary">
                        Optimal Window
                      </span>
                    </div>
                  </div>

                  {/* Stepped Timeline Horizon */}
                  <div className="grid grid-cols-6 gap-space-xs pt-space-md">
                    {hourlyForecast.map((point) => {
                      const val = forecastMetric === 'aqi' ? point.aqi : point.pm25;
                      const maxVal = forecastMetric === 'aqi' ? 200 : 110;
                      const heightPct = Math.max(24, Math.min(92, Math.round((val / maxVal) * 100)));
                      const isSelected = selectedForecast?.time === point.time;

                      return (
                        <button
                          key={point.time}
                          type="button"
                          onClick={() => setSelectedForecast(point)}
                          className="flex flex-col items-center gap-space-xs text-center group cursor-pointer relative focus:outline-none"
                        >
                          {point.isCurrent && (
                            <div className="absolute -top-3 px-2 py-0.5 rounded-full bg-primary text-on-primary font-label-sm text-[10px] uppercase font-bold tracking-wider">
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
                        {selectedForecast.aqi} AQI ({selectedForecast.pm25} µg/m³ PM2.5) ·{' '}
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
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-primary-container" />
                        Measured Readings (Sample)
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-secondary" />
                        Atmospheric Forecast Model
                      </span>
                    </div>
                    <span className="italic text-outline flex items-center gap-1">
                      <MaterialIcon name="nest_eco_leaf" className="text-xs text-secondary/70" />
                      Thermal inversion lifts between 1:30 PM &amp; 5:00 PM
                    </span>
                  </div>
                </div>
              </section>

              {/* Last 24 Hours AQI Trend (D3) */}
              <section className="p-space-lg rounded-2xl bg-surface-container-lowest shadow-sm">
                <AqiTrendChart data={aqiTrend24h} stationName={station.stationName} />
              </section>

              {/* Your Family's 3 Priorities */}
              <section className="flex flex-col gap-space-md">
                <div className="flex items-center justify-between">
                  <div className="flex flex-col">
                    <h2 className="font-headline-md text-headline-md text-primary">
                      Your Family&apos;s 3 Priorities
                    </h2>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      Synthesized from home sensors, outdoor air telemetry &amp; calendar
                    </span>
                  </div>
                  <span className="px-space-sm py-1 rounded-full bg-surface-container font-label-sm text-label-sm text-on-surface-variant font-medium">
                    Auto-tuned at 8:00 AM
                  </span>
                </div>

                <div className="flex flex-col gap-space-sm">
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
                        className="relative overflow-hidden flex flex-col sm:flex-row items-start sm:items-center justify-between gap-space-md p-space-md rounded-2xl bg-surface-container-lowest shadow-sm hover:shadow-md transition-shadow"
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
                          onClick={() => handlePriorityClick(item.id)}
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
                    Active AI
                  </span>
                </div>

                {/* Suggested Prompt Chips */}
                <div className="flex flex-wrap gap-space-xs">
                  {[
                    'Is it safe for Kabir to play soccer at 4 PM?',
                    "Why is PM2.5 elevated when it's sunny outside?",
                    'How long should our bedroom HEPA filter run today?',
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
                        : 'Ask Aira about recipes, travel routes, mask recommendations...'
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
                            ? 'Voice input ready (type or tap a prompt)'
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

            {/* Right Column: Family Air Briefing & Household Companion Panel (4 columns) */}
            <aside className="lg:col-span-4 flex flex-col gap-space-xl">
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
              </div>

              {/* Next Scheduled Activity Exposure Preview */}
              <div className="p-space-lg rounded-2xl bg-surface-container-lowest shadow-sm flex flex-col gap-space-md">
                <div className="flex items-center justify-between">
                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-semibold">
                    Calendar Sync
                  </span>
                  <span className="inline-flex items-center gap-1 font-label-sm text-label-sm text-secondary font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-secondary" />
                    Routine Watch
                  </span>
                </div>
                <div className="flex flex-col gap-space-xs">
                  <div className="flex items-center gap-space-xs text-primary">
                    <MaterialIcon name="directions_bus" className="text-lg" />
                    <h4 className="font-headline-sm text-headline-sm">
                      10:30 AM · Kabir&apos;s School Bus Arrival
                    </h4>
                  </div>
                  <div className="flex items-center gap-space-sm pt-space-xs flex-wrap">
                    <div className="px-space-sm py-0.5 rounded-full bg-error-container text-on-error-container font-label-sm text-label-sm font-semibold">
                      152 AQI · Forecast
                    </div>
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Outdoor Bus Stop Stand
                    </span>
                  </div>
                  <p className="font-body-sm text-body-sm text-on-surface-variant pt-1">
                    Ensure Kabir has his junior N95 mask equipped for the 15-minute wait along the main arterial corridor.
                  </p>
                </div>
              </div>

              {/* Weekly Clean Air Impact Receipt Card */}
              <div className="p-space-lg rounded-2xl bg-surface-container-low shadow-sm flex flex-col gap-space-md relative overflow-hidden">
                <div className="absolute right-0 top-0 w-32 h-full pointer-events-none z-0 opacity-10 flex items-center justify-end pr-2 text-secondary">
                  <LeafWatermark className="w-24 h-24" />
                </div>
                <div className="relative z-10 flex items-center justify-between">
                  <div className="flex items-center gap-space-xs">
                    <MaterialIcon name="shield_with_heart" className="text-secondary text-xl" />
                    <h3 className="font-headline-sm text-headline-sm text-primary">
                      Weekly Domestic Defense
                    </h3>
                  </div>
                  <div className="flex items-center gap-1">
                    <MaterialIcon name="eco" className="text-xs text-secondary/70" />
                    <span className="px-space-xs py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm font-semibold">
                      7 Days
                    </span>
                  </div>
                </div>

                <div className="relative z-10 flex flex-col gap-space-sm">
                  <div className="p-space-md rounded-xl bg-surface-container-lowest flex flex-col">
                    <div className="flex items-center justify-between">
                      <span className="font-stat-display text-stat-display text-secondary leading-tight font-bold tabular-nums">
                        42 hrs
                      </span>
                      <span className="px-space-xs py-0.5 rounded-full bg-secondary-fixed/40 text-on-secondary-fixed-variant font-label-sm text-[10px] font-semibold uppercase flex items-center gap-0.5">
                        <MaterialIcon name="nest_eco_leaf" className="text-xs" />
                        Pure
                      </span>
                    </div>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      HEPA-filtered air maintained inside living quarters (Est.)
                    </span>
                  </div>
                  <div className="p-space-md rounded-xl bg-surface-container-lowest flex flex-col">
                    <div className="flex items-center justify-between">
                      <span className="font-headline-lg text-headline-lg text-primary font-bold tabular-nums">
                        18.4 mg
                      </span>
                      <span className="px-space-xs py-0.5 rounded-full bg-secondary-fixed/40 text-on-secondary-fixed-variant font-label-sm text-[10px] font-semibold uppercase flex items-center gap-0.5">
                        <MaterialIcon name="air" className="text-xs" />
                        Filtered
                      </span>
                    </div>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      Estimated PM2.5 lung intake avoided across {household.members.length} members
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-space-xs pt-space-xs relative z-10">
                  <div className="flex items-center justify-between font-label-sm text-label-sm">
                    <span className="text-on-surface-variant">Clean Air Goal (50 hrs)</span>
                    <span className="font-semibold text-secondary">84% Achieved</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-container-highest overflow-hidden">
                    <div className="h-full bg-secondary rounded-full" style={{ width: '84%' }} />
                  </div>
                </div>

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
                        Living Room Sanctuary
                      </span>
                      <MaterialIcon name="nest_eco_leaf" className="text-xs text-secondary" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                      <span className="font-label-sm text-label-sm text-secondary font-medium">
                        {livingDisplayAqi} AQI · {purifierBoosted ? 'Boost Active' : 'Clean Haven Active'}
                      </span>
                    </div>
                  </div>
                </div>
                <MaterialIcon name="chevron_right" className="text-outline text-lg relative z-10" />
              </button>
            </aside>
          </div>
        </div>
      </div>

      {/* ==================== MOBILE TODAY SCREEN (< lg) ==================== */}
      <div className="lg:hidden flex flex-col w-full pb-8 px-4 gap-4 max-w-md mx-auto">
        {/* Atmospheric Health & City Pulse */}
        <section className="flex flex-col gap-2 pt-2">
          <div className="bg-surface-container-low rounded-xl p-4 shadow-sm relative overflow-hidden">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-secondary tracking-wider uppercase">
                  Atmospheric Context · Demo Feed
                </span>
                <h2 className="font-headline-sm text-headline-sm text-primary tracking-tight mt-0.5">
                  {station.city}
                </h2>
              </div>
              <div className="flex items-center gap-1.5 px-3 py-1 bg-surface-container-high rounded-full shrink-0">
                <span className="w-2 h-2 rounded-full bg-on-tertiary-container animate-pulse" />
                <span className="font-label-md text-label-md text-on-surface tabular-nums">
                  AQI {station.aqi} · {station.aqiCategory}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('routine-radar')}
              className="w-full mt-3 flex items-center gap-2 p-2.5 bg-surface-container-lowest/80 backdrop-blur rounded-lg text-left hover:bg-surface-container-lowest transition-colors"
            >
              <div className="w-8 h-8 rounded-full bg-secondary-container flex items-center justify-center shrink-0">
                <MaterialIcon name="wb_twilight" className="text-secondary text-[18px]" />
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <span className="font-label-md text-label-md text-primary font-semibold">
                    Cleanest Window Today
                  </span>
                  <span className="font-label-sm text-label-sm text-secondary font-bold">
                    14:00 – 16:00
                  </span>
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                  Thermal lift drops PM2.5 to ~44. Peak smog expected at 20:30.
                </p>
              </div>
            </button>
          </div>
        </section>

        {/* Last 24 Hours AQI Trend (D3 Mobile) */}
        <section className="p-4 rounded-2xl bg-surface-container-lowest shadow-sm">
          <AqiTrendChart data={aqiTrend24h} stationName={station.neighbourhood} compact />
        </section>

        {/* Living Room Sanctuary Hero Card */}
        <section className="relative bg-primary-container text-on-primary rounded-2xl p-5 shadow-md overflow-hidden">
          <svg
            className="absolute -right-6 -bottom-8 w-44 h-44 text-on-primary-container/10 pointer-events-none"
            fill="currentColor"
            viewBox="0 0 120 120"
            aria-hidden="true"
          >
            <path d="M60 10C40 30 20 60 20 85C20 105 35 115 60 115C85 115 100 105 100 85C100 60 80 30 60 10ZM60 105C45 105 32 95 32 82C32 65 48 40 60 25C72 40 88 65 88 82C88 95 75 105 60 105Z" />
            <path d="M57 35C57 35 48 55 48 70C48 78 52 85 57 88V35Z" opacity="0.3" />
          </svg>
          <div className="relative z-10 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setMobileRoomIdx((prev) => (prev + 1) % MOBILE_ROOMS.length)}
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
              <div className="flex flex-col items-end gap-1">
                <span className="flex items-center gap-1 font-label-sm text-label-sm text-secondary-container">
                  <span className="w-2 h-2 rounded-full bg-secondary-fixed animate-ping" />
                  Filtering at {currentMobileRoom.efficiency}%
                </span>
                <span className="font-label-sm text-label-sm text-on-primary-container">
                  Next boost: 18:30
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-on-primary-container/15">
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-on-primary-container">PM2.5</span>
                <span className="font-headline-sm text-headline-sm text-white tabular-nums">
                  {currentMobileRoom.pm25}{' '}
                  <span className="font-label-sm text-label-sm font-normal text-primary-fixed-dim">
                    µg/m³
                  </span>
                </span>
              </div>
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-on-primary-container">
                  Humidity
                </span>
                <span className="font-headline-sm text-headline-sm text-white tabular-nums">
                  {currentMobileRoom.humidity}
                  <span className="font-label-sm text-label-sm font-normal text-primary-fixed-dim">
                    %
                  </span>
                </span>
              </div>
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-on-primary-container">Temp</span>
                <span className="font-headline-sm text-headline-sm text-white tabular-nums">
                  {currentMobileRoom.tempC}
                  <span className="font-label-sm text-label-sm font-normal text-primary-fixed-dim">
                    °C
                  </span>
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Conversational Ask Aira Inline Delight Chip */}
        <section className="flex flex-col">
          <button
            type="button"
            onClick={() => askAiraWithPrompt('What should we do before dinner?')}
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
                &ldquo;What should we do before dinner?&rdquo;
              </span>
            </div>
            <div className="w-8 h-8 rounded-full bg-surface-container-highest flex items-center justify-center text-primary shrink-0">
              <MaterialIcon name="mic" className="text-[18px]" />
            </div>
          </button>
        </section>

        {/* Family Air Briefing */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <MaterialIcon name="supervised_user_circle" className="text-secondary text-[20px]" />
              <h3 className="font-headline-sm text-headline-sm text-primary">
                Family Air Briefing
              </h3>
            </div>
            <span className="font-label-sm text-label-sm text-on-surface-variant">
              Household Guide
            </span>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-1 -mx-4 px-4 no-scrollbar">
            {household.members.map((member) => (
              <div
                key={member.id}
                className="shrink-0 w-64 bg-surface-container-low rounded-xl p-3.5 shadow-sm flex flex-col justify-between"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-bold font-headline-sm ${
                        member.accentTone === 'tertiary'
                          ? 'bg-tertiary-fixed text-on-tertiary-fixed'
                          : 'bg-secondary-container text-primary'
                      }`}
                    >
                      {member.initial}
                    </div>
                    <div>
                      <h4 className="font-label-md text-label-md text-primary font-semibold">
                        {member.name}
                      </h4>
                      <span
                        className={`font-label-sm text-label-sm px-2 py-0.5 rounded-full inline-block mt-0.5 ${
                          member.accentTone === 'error'
                            ? 'text-error bg-error-container'
                            : member.accentTone === 'tertiary'
                            ? 'text-secondary bg-secondary-container'
                            : 'text-on-tertiary-container bg-surface-container-high'
                        }`}
                      >
                        {member.conditionLabel}
                      </span>
                    </div>
                  </div>
                  <MaterialIcon name={member.iconName} className="text-secondary text-[18px]" />
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant mt-3">
                  {member.mobileGuidance}
                </p>
                <div className="mt-2.5 pt-2 flex items-center justify-between text-secondary">
                  <span className="font-label-sm text-label-sm font-semibold">
                    {member.roomMetricLabel}
                  </span>
                  <MaterialIcon name="verified" className="text-[16px]" />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Daily Strategic Windows */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <MaterialIcon name="task_alt" className="text-secondary text-[20px]" />
              <h3 className="font-headline-sm text-headline-sm text-primary">
                Daily Strategic Windows
              </h3>
            </div>
            <span className="font-label-sm text-label-sm text-secondary font-semibold">
              3 Recommended
            </span>
          </div>

          {INITIAL_PRIORITIES.map((item) => {
            const isDone =
              item.actionType === 'purifier-boost'
                ? purifierBoosted
                : completedPriorityIds.includes(item.id);
            const barClass =
              item.tone === 'secondary' ? 'bg-on-tertiary-container' : 'bg-secondary';

            return (
              <div
                key={item.id}
                className="bg-surface-container-low rounded-xl p-4 shadow-sm flex flex-col gap-3 relative overflow-hidden"
              >
                <div className={`absolute left-0 top-0 bottom-0 w-1.5 ${barClass}`} />
                <div className="flex items-start justify-between pl-1 gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center ${
                        item.tone === 'secondary'
                          ? 'bg-surface-container-high text-on-tertiary-container'
                          : 'bg-secondary-container text-secondary'
                      }`}
                    >
                      <MaterialIcon name={item.iconName} className="text-[20px]" />
                    </div>
                    <div>
                      <h4 className="font-label-md text-label-md text-primary font-semibold">
                        {item.mobileTitle}
                      </h4>
                      <span
                        className={`font-label-sm text-label-sm font-medium ${
                          item.tone === 'secondary'
                            ? 'text-on-tertiary-fixed-variant'
                            : 'text-secondary'
                        }`}
                      >
                        {item.mobileTimeWindow}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm shrink-0 ${
                      item.tone === 'secondary'
                        ? 'bg-surface-container-high text-on-surface'
                        : 'bg-secondary-container text-secondary'
                    }`}
                  >
                    {item.mobileBadge}
                  </span>
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant pl-1">
                  {item.mobileDescription}
                </p>
                <div className="flex items-center gap-2 pl-1 pt-1">
                  <button
                    type="button"
                    onClick={() => handlePriorityClick(item.id)}
                    className={`flex-1 py-2 px-3 rounded-full font-label-md text-label-md font-semibold text-center transition-colors ${
                      isDone
                        ? 'bg-secondary-container text-on-secondary-fixed-variant'
                        : item.tone === 'tertiary'
                        ? 'bg-primary text-white hover:bg-secondary'
                        : item.tone === 'secondary'
                        ? 'bg-secondary-container text-primary hover:bg-secondary hover:text-white'
                        : 'bg-surface-container-highest text-primary hover:bg-surface-container-high'
                    }`}
                  >
                    {isDone ? item.completedLabel : item.mobileActionLabel}
                  </button>
                </div>
              </div>
            );
          })}
        </section>

        {/* House Sanctuary Score Banner */}
        <button
          type="button"
          onClick={() => navigate('indoor-air-coach')}
          className="mt-2 p-4 bg-secondary-container rounded-2xl flex items-center justify-between text-left"
        >
          <div className="flex items-center gap-3">
            <MaterialIcon name="spa" className="text-primary text-[28px]" />
            <div>
              <p className="font-label-md text-label-md text-primary font-bold">
                House Sanctuary Score: {purifierBoosted ? '99%' : '98%'}
              </p>
              <p className="font-body-sm text-body-sm text-secondary">
                All HEPA filters running efficiently · Tap for Indoor Coach
              </p>
            </div>
          </div>
          <MaterialIcon name="chevron_right" className="text-primary text-[20px]" />
        </button>

        {/* Quick Mobile Link to Neighbourhood Circle & Onboarding */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => navigate('neighbourhood-circle')}
            className="p-3 rounded-xl bg-surface-container-lowest shadow-sm flex items-center justify-between text-left"
          >
            <div className="flex items-center gap-2">
              <MaterialIcon name="nature_people" className="text-secondary text-lg" />
              <span className="font-label-sm text-label-sm text-primary">Circle</span>
            </div>
            <MaterialIcon name="chevron_right" className="text-outline text-sm" />
          </button>
          <button
            type="button"
            onClick={() => navigate('onboarding')}
            className="p-3 rounded-xl bg-surface-container-lowest shadow-sm flex items-center justify-between text-left"
          >
            <div className="flex items-center gap-2">
              <MaterialIcon name="tune" className="text-secondary text-lg" />
              <span className="font-label-sm text-label-sm text-primary">Setup Wizard</span>
            </div>
            <MaterialIcon name="chevron_right" className="text-outline text-sm" />
          </button>
        </div>
      </div>

      {/* Low-Exposure Route Modal */}
      {routeModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Low-Exposure School Route"
          className="fixed inset-0 z-50 bg-primary/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-surface-container-lowest p-6 shadow-xl flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                Transit Defense · Route Brief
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
          <div className="w-full max-w-md rounded-2xl bg-surface-container-lowest p-6 shadow-xl flex flex-col gap-4">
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
              <div className="flex justify-between">
                <span>Station (Demo Feed)</span>
                <strong className="text-primary">{station.aqi} AQI ({station.aqiCategory})</strong>
              </div>
              <div className="flex justify-between">
                <span>Cleanest Window</span>
                <strong className="text-secondary">14:00 – 17:00</strong>
              </div>
              <div className="flex justify-between">
                <span>Living Room Sanctuary</span>
                <strong className="text-primary">{livingDisplayAqi} AQI</strong>
              </div>
              <div className="flex justify-between">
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
