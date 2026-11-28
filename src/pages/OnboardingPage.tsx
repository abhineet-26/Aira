import React, { useState } from 'react';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import { ASSETS, LOCATION_STATION_MAP, POPULAR_LOCATIONS } from '../data/mockData';
import { BudgetTier, EquipmentOption, RoutineOptionId, SensitivityTag } from '../types/aira';

const SENSITIVITY_OPTIONS: Array<{ label: SensitivityTag; icon: string }> = [
  { label: 'Asthma', icon: 'pulmonology' },
  { label: 'Young Children', icon: 'child_friendly' },
  { label: 'Elderly', icon: 'elderly' },
  { label: 'Pollen / Dust Allergies', icon: 'spa' },
  { label: 'General Wellness', icon: 'favorite' },
];

const ROUTINE_OPTIONS: Array<{
  id: RoutineOptionId;
  title: string;
  subtitle: string;
  icon: string;
}> = [
  { id: 'morning-walk', title: 'Morning Walk', subtitle: '6:00 AM – 8:30 AM', icon: 'directions_walk' },
  { id: 'metro-commute', title: 'Metro Commute', subtitle: 'Station & last-mile', icon: 'subway' },
  { id: 'car-cab', title: 'Car / Cab', subtitle: 'Recirculation cues', icon: 'directions_car' },
  { id: 'outdoor-exercise', title: 'Outdoor Exercise', subtitle: 'High-respiration windows', icon: 'directions_run' },
  { id: 'wfh', title: 'Work From Home', subtitle: 'Indoor CO₂ & airflow', icon: 'laptop_mac' },
  { id: 'school-dropoff', title: 'School Drop-off', subtitle: 'Peak traffic corridors', icon: 'school' },
];

const EQUIPMENT_OPTIONS: Array<{ label: EquipmentOption; icon: string }> = [
  { label: 'HEPA Purifier', icon: 'mode_fan' },
  { label: 'Exhaust Fans', icon: 'air' },
  { label: 'Cross-Ventilation', icon: 'window' },
  { label: 'None / Natural Only', icon: 'block' },
];

const BUDGET_OPTIONS: Array<{ tier: BudgetTier; title: string; description: string }> = [
  {
    tier: 'Free',
    title: 'Free',
    description: 'Zero-cost window timing, cooking exhaust & habit shifts',
  },
  {
    tier: 'Low-cost',
    title: 'Low-cost',
    description: 'DIY box-fan filters, N95s, and targeted botanicals',
  },
  {
    tier: 'Flexible',
    title: 'Flexible',
    description: 'Smart HEPA purifiers, indoor sensors & automated routines',
  },
];

export const OnboardingPage: React.FC = () => {
  const {
    dataMode,
    liveEnv,
    household,
    householdSyncStatus,
    householdSyncError,
    saveHouseholdToBackend,
    navigate,
    showToast,
  } = useAira();

  const isLive = dataMode === 'live';

  const [step, setStep] = useState<number>(1);
  const [householdLabel, setHouseholdLabel] = useState<string>(household.householdName);
  const [location, setLocation] = useState<string>(household.location);
  const [adults, setAdults] = useState<number>(household.adultsCount);
  const [children, setChildren] = useState<number>(household.childrenCount);
  const [seniors, setSeniors] = useState<number>(household.seniorsCount);
  const [sensitivities, setSensitivities] = useState<SensitivityTag[]>(household.sensitivities);
  const [respiratorySensitivity, setRespiratorySensitivity] = useState<boolean | null>(
    household.triState?.respiratorySensitivity ?? null
  );
  const [routines, setRoutines] = useState<RoutineOptionId[]>(household.routines);
  const [equipment, setEquipment] = useState<EquipmentOption[]>(household.equipment);
  const [budgetTier, setBudgetTier] = useState<BudgetTier | null>(household.budgetTier);
  const [saving, setSaving] = useState<boolean>(false);
  const [completed, setCompleted] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const previewStation =
    LOCATION_STATION_MAP[location] ?? LOCATION_STATION_MAP['Indiranagar, Bengaluru'];

  const handleStepSelect = (target: number) => {
    setValidationError(null);
    setCompleted(false);
    setStep(target);
  };

  const toggleSensitivity = (tag: SensitivityTag) => {
    setSensitivities((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const toggleRoutine = (id: RoutineOptionId) => {
    setRoutines((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleEquipment = (item: EquipmentOption) => {
    setEquipment((prev) => {
      if (item === 'None / Natural Only') {
        return prev.includes(item) ? [] : ['None / Natural Only'];
      }
      const withoutNone = prev.filter((e) => e !== 'None / Natural Only');
      return withoutNone.includes(item)
        ? withoutNone.filter((e) => e !== item)
        : [...withoutNone, item];
    });
  };

  const handleNext = async () => {
    setValidationError(null);

    if (step === 1 && !location.trim()) {
      setValidationError('Please enter or select a neighbourhood location before continuing.');
      return;
    }

    if (step === 2 && adults + children + seniors === 0) {
      setValidationError('Include at least one household member so Aira can calibrate alerts.');
      return;
    }

    if (step < 4) {
      setStep((prev) => prev + 1);
      return;
    }

    // Complete setup and persist to household state (preserving tri-state false vs null)
    const cleanLoc = location.trim() || 'Indiranagar, Bengaluru';
    const cityShort = cleanLoc.split(',')[0].trim() || cleanLoc;
    const prevTs = household.triState;

    const hasNoneEquipment = equipment.includes('None / Natural Only');
    const nextHasHepa = equipment.includes('HEPA Purifier')
      ? true
      : hasNoneEquipment
      ? false
      : prevTs?.hasHepaPurifier ?? null;
    const nextHasExhaust = equipment.includes('Exhaust Fans')
      ? true
      : hasNoneEquipment
      ? false
      : prevTs?.hasKitchenExhaust ?? null;
    const nextCrossVent = equipment.includes('Cross-Ventilation')
      ? true
      : hasNoneEquipment
      ? false
      : prevTs?.supportsCrossVentilation ?? null;

    const nextHasChildren =
      children > 0
        ? true
        : sensitivities.includes('Young Children')
        ? true
        : prevTs?.hasChildren ?? null;
    const nextHasOlderAdults =
      seniors > 0
        ? true
        : sensitivities.includes('Elderly')
        ? true
        : prevTs?.hasOlderAdults ?? null;

    const nextProfile = {
      ...household,
      householdName: householdLabel.trim() || household.householdName,
      location: cleanLoc,
      cityShort,
      adultsCount: adults,
      childrenCount: children,
      seniorsCount: seniors,
      sensitivities,
      routines,
      equipment,
      budgetTier,
      onboardingCompleted: true,
      triState: {
        homeType: prevTs?.homeType ?? null,
        occupantsCount: adults + children + seniors,
        hasChildren: nextHasChildren,
        hasOlderAdults: nextHasOlderAdults,
        respiratorySensitivity,
        hasHepaPurifier: nextHasHepa,
        hasKitchenExhaust: nextHasExhaust,
        supportsCrossVentilation: nextCrossVent,
        usesSolidFuelOrIncense: prevTs?.usesSolidFuelOrIncense ?? null,
        masksAvailable: prevTs?.masksAvailable ?? null,
        commuteMode: routines.includes('metro-commute')
          ? ('public_transit' as const)
          : routines.includes('car-cab')
          ? ('car_or_cab' as const)
          : routines.includes('wfh')
          ? ('work_from_home' as const)
          : prevTs?.commuteMode ?? null,
        outdoorExercisePlanned:
          routines.includes('outdoor-exercise') || routines.includes('morning-walk')
            ? true
            : prevTs?.outdoorExercisePlanned ?? null,
        outdoorWindowPreference: prevTs?.outdoorWindowPreference ?? null,
        excludedCategories: prevTs?.excludedCategories ?? [],
        practicalConstraints: prevTs?.practicalConstraints ?? [],
      },
    };

    setSaving(true);
    const saved = await saveHouseholdToBackend(nextProfile);
    setSaving(false);
    setCompleted(true);
    if (saved) {
      showToast(
        isLive
          ? 'Household profile saved to backend'
          : 'Household profile calibrated & saved (Demo)'
      );
    } else {
      showToast('Saved locally; backend household persistence is unavailable');
    }
  };

  const stepTabs = [
    { num: 1, code: '01', label: 'Welcome & Location' },
    { num: 2, code: '02', label: 'Household & Sensitivities' },
    { num: 3, code: '03', label: 'Daily Routine & Commute' },
    { num: 4, code: '04', label: 'Equipment & Budget' },
  ];

  return (
    <div className="flex flex-col w-full gap-space-xl pb-space-xl max-w-7xl mx-auto px-4 lg:px-0 pt-space-md">
      {/* Hero Wizard Header */}
      <section className="relative overflow-hidden rounded-xl bg-surface-container-low p-space-lg md:p-space-xl shadow-sm">
        <BotanicalImage
          src={ASSETS.livingRoom}
          alt="Botanical leaves background"
          className="absolute inset-0 w-full h-full object-cover opacity-15 pointer-events-none select-none"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-surface/95 via-surface/85 to-surface/60 pointer-events-none" />
        <div className="absolute top-6 right-10 text-secondary/20 pointer-events-none animate-pulse">
          <svg fill="none" height="48" viewBox="0 0 48 48" width="48" aria-hidden="true">
            <path d="M38 10C24 10 12 20 10 36C26 34 38 24 38 10Z" fill="currentColor" />
            <path
              d="M10 36C16 28 24 20 38 10"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="2"
            />
          </svg>
        </div>

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-space-lg">
          <div className="max-w-2xl flex flex-col gap-space-sm">
            <div className="flex items-center gap-space-sm">
              <span className="px-space-sm py-1 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm uppercase tracking-wider">
                Household Onboarding
              </span>
              <span className="font-label-md text-label-md text-on-surface-variant">
                Step {step} of 4
              </span>
            </div>
            <h1 className="font-headline-lg text-headline-lg text-primary">
              A calm, science-grounded clean-air companion.
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant">
              Tell us a little about your home, daily rhythms, and sensitivities. Aira translates complex atmospheric data into quiet, actionable guidance tailored to your family.
            </p>
          </div>
          <div className="flex items-center gap-space-sm bg-surface-container-lowest/90 backdrop-blur-sm px-space-md py-space-sm rounded-full shadow-sm self-start lg:self-end">
            <MaterialIcon name="verified_user" filled className="text-secondary text-lg" />
            <span className="font-label-md text-label-md text-on-surface">
              Private &amp; Local-First
            </span>
          </div>
        </div>

        {/* Progress Bar & Step Tabs */}
        <div className="relative z-10 mt-space-lg pt-space-md">
          <div className="w-full h-1.5 bg-surface-container-high rounded-full overflow-hidden mb-space-md">
            <div
              className="h-full bg-primary-container rounded-full transition-all duration-300"
              style={{ width: `${(step / 4) * 100}%` }}
            />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-space-sm">
            {stepTabs.map((tab) => {
              const isActive = step === tab.num;
              return (
                <button
                  key={tab.num}
                  type="button"
                  onClick={() => handleStepSelect(tab.num)}
                  className={`flex items-center gap-space-sm p-space-sm rounded-xl text-left transition-all ${
                    isActive
                      ? 'bg-primary-container text-on-primary shadow-sm'
                      : 'bg-surface-container-lowest/80 text-on-surface-variant hover:bg-surface-container-lowest'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-full font-label-md text-label-md flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-surface-container-lowest text-primary'
                        : 'bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    {tab.code}
                  </span>
                  <div className="min-w-0">
                    <div className="font-label-md text-label-md truncate">{tab.label}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {validationError && (
        <div className="rounded-xl bg-error-container text-on-error-container px-space-md py-space-sm flex items-center gap-space-sm font-body-sm text-body-sm">
          <MaterialIcon name="error_outline" className="text-lg shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Step Panels */}
      {step === 1 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          <div className="lg:col-span-7 bg-surface-container-lowest rounded-xl p-space-lg md:p-space-xl shadow-sm flex flex-col gap-space-lg">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                01 / Neighbourhood Calibration
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                Where is your home located?
              </h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Aira pairs neighbourhood reference monitors with weather patterns to forecast clean-air windows.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-space-sm">
              <div className="relative flex-1">
                <MaterialIcon
                  name="search"
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-variant text-xl"
                />
                <input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="w-full pl-12 pr-4 py-3 rounded-xl bg-surface-container-low text-on-surface font-body-md text-body-md focus:outline-none focus:bg-surface-container transition-colors"
                  placeholder="Search neighbourhood or pin code..."
                  type="text"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setLocation('Indiranagar, Bengaluru');
                  showToast('Detected Indiranagar, Bengaluru (Sample Station)');
                }}
                className="flex items-center justify-center gap-space-xs px-space-lg py-3 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-md text-label-md hover:bg-secondary-fixed-dim transition-colors shrink-0"
              >
                <MaterialIcon name="my_location" className="text-lg" />
                <span>Detect</span>
              </button>
            </div>
            <div className="flex flex-col gap-space-sm">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                Popular Neighbourhoods
              </span>
              <div className="flex flex-wrap gap-space-sm">
                {POPULAR_LOCATIONS.map((loc) => {
                  const selected = location === loc;
                  return (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => setLocation(loc)}
                      className={`px-space-md py-2 rounded-full font-label-md text-label-md transition-all ${
                        selected
                          ? 'bg-primary-container text-on-primary'
                          : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
                      }`}
                    >
                      {loc}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-space-xs">
                <MaterialIcon name="location_on" className="text-secondary" />
                <span className="font-headline-sm text-headline-sm text-primary">
                  {location || 'Bengaluru'}
                </span>
              </div>
              <span className="px-space-sm py-1 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm">
                {isLive
                  ? liveEnv?.indianNaqi.status === 'valid' && liveEnv.indianNaqi.aqi !== null
                    ? `NAQI ${liveEnv.indianNaqi.aqi} · ${liveEnv.indianNaqi.category}`
                    : liveEnv?.forecastContext.pm25 != null
                    ? `Forecast ~${Math.round(liveEnv.forecastContext.pm25)} µg/m³ (Not NAQI)`
                    : 'Live API Mode'
                  : `Demo ${previewStation.aqi} · ${previewStation.aqiCategory}`}
              </span>
            </div>
            <div className="flex flex-col gap-space-xs">
              <label className="font-label-sm text-label-sm text-on-surface-variant">
                Household Name
              </label>
              <input
                type="text"
                value={householdLabel}
                onChange={(e) => setHouseholdLabel(e.target.value)}
                placeholder="e.g. My Household"
                className="w-full px-3 py-2 rounded-xl bg-surface-container-low text-on-surface font-body-sm text-body-sm focus:outline-none"
              />
            </div>
            <BotanicalImage
              src={ASSETS.neighbourhoodMap}
              alt={`${location} botanical neighbourhood preview`}
              className="w-full h-48 object-cover rounded-xl shadow-sm"
            />
            <div className="p-space-md rounded-xl bg-surface-container-low flex items-start gap-space-sm">
              <MaterialIcon name="eco" className="text-secondary text-xl shrink-0" />
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Tree-lined avenues here help buffer afternoon particulate spikes. Best cross-ventilation window today is{' '}
                <strong className="text-primary font-semibold">2:00 PM – 5:00 PM</strong>.
              </p>
            </div>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          <div className="lg:col-span-7 bg-surface-container-lowest rounded-xl p-space-lg md:p-space-xl shadow-sm flex flex-col gap-space-lg">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                02 / Household Composition
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                Who shares this home?
              </h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Different age groups have distinct lung-volume sensitivities. Aira calibrates alert thresholds accordingly.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-space-md">
              {[
                { label: 'Adults', icon: 'person', value: adults, setter: setAdults },
                { label: 'Children', icon: 'child_care', value: children, setter: setChildren },
                { label: 'Seniors', icon: 'elderly', value: seniors, setter: setSeniors },
              ].map((group) => (
                <div
                  key={group.label}
                  className="p-space-md rounded-xl bg-surface-container-low flex flex-col gap-space-md"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-label-md text-label-md text-primary">{group.label}</span>
                    <MaterialIcon name={group.icon} className="text-secondary" />
                  </div>
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      aria-label={`Decrease ${group.label}`}
                      onClick={() => group.setter((v) => Math.max(0, v - 1))}
                      className="w-9 h-9 rounded-full bg-surface-container-lowest text-primary shadow-sm flex items-center justify-center hover:bg-surface-container-high transition-colors"
                    >
                      <MaterialIcon name="remove" className="text-lg" />
                    </button>
                    <span className="font-headline-md text-headline-md text-primary tabular-nums">
                      {group.value}
                    </span>
                    <button
                      type="button"
                      aria-label={`Increase ${group.label}`}
                      onClick={() => group.setter((v) => v + 1)}
                      className="w-9 h-9 rounded-full bg-surface-container-lowest text-primary shadow-sm flex items-center justify-center hover:bg-surface-container-high transition-colors"
                    >
                      <MaterialIcon name="add" className="text-lg" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 bg-surface-container-lowest rounded-xl p-space-lg md:p-space-xl shadow-sm flex flex-col gap-space-md">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                Optional
              </span>
              <h3 className="font-headline-sm text-headline-sm text-primary">
                Sensitivity Considerations
              </h3>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Select any respiratory or environmental sensitivities in your household.
              </p>
              <div className="flex items-center gap-space-xs pt-1 flex-wrap">
                <span className="font-label-sm text-label-sm text-on-surface-variant">
                  Respiratory sensitivity:
                </span>
                {([
                  { label: 'Yes', val: true },
                  { label: 'No', val: false },
                  { label: 'Unknown', val: null },
                ] as const).map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setRespiratorySensitivity(opt.val)}
                    className={`px-3 py-1 rounded-full font-label-sm text-label-sm transition-colors ${
                      respiratorySensitivity === opt.val
                        ? 'bg-primary-container text-on-primary'
                        : 'bg-surface-container text-on-surface-variant'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-space-sm">
              {SENSITIVITY_OPTIONS.map((item) => {
                const selected = sensitivities.includes(item.label);
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => toggleSensitivity(item.label)}
                    className={`px-space-md py-2.5 rounded-full font-label-md text-label-md flex items-center gap-space-xs transition-all ${
                      selected
                        ? 'bg-primary-container text-on-primary'
                        : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
                    }`}
                  >
                    <MaterialIcon name={item.icon} className="text-base" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          <div className="lg:col-span-8 bg-surface-container-lowest rounded-xl p-space-lg md:p-space-xl shadow-sm flex flex-col gap-space-lg">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                03 / Daily Rhythms
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                How does your household move through the day?
              </h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Select all routines and commutes that apply. Aira will time exposure alerts around them.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-space-md">
              {ROUTINE_OPTIONS.map((opt) => {
                const selected = routines.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleRoutine(opt.id)}
                    className={`p-space-md rounded-xl text-left flex flex-col gap-space-sm transition-all ${
                      selected
                        ? 'bg-primary-container text-on-primary shadow-sm'
                        : 'bg-surface-container-low text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    <MaterialIcon
                      name={opt.icon}
                      className={`text-2xl ${selected ? '' : 'text-secondary'}`}
                    />
                    <span className="font-label-md text-label-md">{opt.title}</span>
                    <span
                      className={`font-body-sm text-body-sm ${
                        selected ? 'opacity-80' : 'text-on-surface-variant'
                      }`}
                    >
                      {opt.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-4 bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
            <BotanicalImage
              src={ASSETS.greenPathway}
              alt="Sunlit tree-lined residential pathway"
              className="w-full h-44 object-cover rounded-xl"
            />
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                Routine Intelligence
              </span>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                By knowing when you step outside, Aira can nudge you 20 minutes earlier or shift outdoor exercise to cleaner afternoon dispersion windows.
              </p>
            </div>
          </div>
        </section>
      )}

      {step === 4 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          <div className="lg:col-span-6 bg-surface-container-lowest rounded-xl p-space-lg md:p-space-xl shadow-sm flex flex-col gap-space-lg">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                04 / Home Hardware
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                Available Ventilation &amp; Filtration
              </h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Select what you already have at home. No hardware is required to use Aira.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-space-sm">
              {EQUIPMENT_OPTIONS.map((item) => {
                const selected = equipment.includes(item.label);
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => toggleEquipment(item.label)}
                    className={`p-space-md rounded-xl text-left flex items-center gap-space-sm transition-all ${
                      selected
                        ? 'bg-primary-container text-on-primary shadow-sm'
                        : 'bg-surface-container-low text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    <MaterialIcon
                      name={item.icon}
                      className={`text-xl ${selected ? '' : 'text-secondary'}`}
                    />
                    <span className="font-label-md text-label-md">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-6 bg-surface-container-lowest rounded-xl p-space-lg md:p-space-xl shadow-sm flex flex-col gap-space-lg">
            <div className="flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                Action Preferences
              </span>
              <h3 className="font-headline-md text-headline-md text-primary">
                Budget Preference
              </h3>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Choose how Aira should tailor its indoor air recommendations.
              </p>
            </div>
            <div className="flex flex-col gap-space-sm">
              {BUDGET_OPTIONS.map((opt) => {
                const selected = budgetTier === opt.tier;
                return (
                  <button
                    key={opt.tier}
                    type="button"
                    onClick={() => setBudgetTier(opt.tier)}
                    className={`p-space-md rounded-xl text-left flex items-center justify-between transition-all ${
                      selected
                        ? 'bg-primary-container text-on-primary shadow-sm'
                        : 'bg-surface-container-low text-on-surface hover:bg-surface-container'
                    }`}
                  >
                    <div className="flex flex-col">
                      <span className="font-label-md text-label-md">{opt.title}</span>
                      <span
                        className={`font-body-sm text-body-sm ${
                          selected ? 'opacity-85' : 'text-on-surface-variant'
                        }`}
                      >
                        {opt.description}
                      </span>
                    </div>
                    <MaterialIcon
                      name="check_circle"
                      filled={selected}
                      className={selected ? '' : 'text-secondary/50'}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Completion Banner */}
      {completed && (
        <div className="rounded-xl bg-primary-container text-on-primary p-space-xl shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-space-lg">
          <div className="flex items-start gap-space-md">
            <div className="w-12 h-12 rounded-full bg-secondary text-on-secondary flex items-center justify-center shrink-0">
              <MaterialIcon name="nest_eco_leaf" className="text-2xl" />
            </div>
            <div className="flex flex-col gap-space-xs">
              <h3 className="font-headline-md text-headline-md">
                Your Aira Household Profile is Ready
              </h3>
              <p className="font-body-md text-body-md opacity-90">
                Calibrated for <span className="font-semibold">{location}</span> ({adults + children + seniors}{' '}
                members) with <span className="font-semibold">{budgetTier ?? 'Flexible / Default'}</span> recommendations.
              </p>
              {isLive && (householdSyncStatus === 'disabled_in_production' || householdSyncStatus === 'error') && (
                <p className="font-body-sm text-body-sm bg-surface-container-lowest/15 rounded-lg px-3 py-1.5">
                  {householdSyncError ||
                    'Server household persistence is unavailable in this environment; active context is held in this browser session.'}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('today')}
            className="px-space-lg py-3 rounded-full bg-surface-container-lowest text-primary font-label-md text-label-md hover:bg-surface-container transition-colors shrink-0"
          >
            Go to Today Dashboard
          </button>
        </div>
      )}

      {/* Step Footer Controls */}
      <div className="flex items-center justify-between pt-space-sm">
        <button
          type="button"
          disabled={step === 1}
          onClick={() => {
            setValidationError(null);
            setCompleted(false);
            setStep((prev) => Math.max(1, prev - 1));
          }}
          className="px-space-lg py-3 rounded-full bg-surface-container text-on-surface-variant font-label-md text-label-md hover:bg-surface-container-high transition-colors disabled:opacity-40"
        >
          Back
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleNext()}
          className="px-space-lg py-3 rounded-full bg-primary-container text-on-primary font-label-md text-label-md hover:bg-secondary transition-colors flex items-center gap-space-xs shadow-sm disabled:opacity-60"
        >
          <span>
            {saving
              ? 'Saving...'
              : step === 4
              ? 'Complete Household Setup'
              : 'Continue'}
          </span>
          <MaterialIcon name="arrow_forward" className="text-lg" />
        </button>
      </div>
    </div>
  );
};
