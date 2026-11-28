import React, { useEffect, useMemo, useState } from 'react';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import { useAuth } from '../context/AuthContext';
import {
  ASSETS,
  INITIAL_IMPACT_RECEIPTS,
  INITIAL_WEEKLY_RHYTHM,
} from '../data/mockData';
import type { ImpactReceiptItem, WeeklyRhythmBar } from '../types/aira';
import {
  assessCommuteQuantificationReadiness,
  buildImpactRequestFromFormState,
  createInitialImpactFormState,
  ImpactLoggerFormState,
  resetImpactFormForEventType,
} from '../services/impactForm';
import type {
  BackendClientContextTag,
  BackendCommuteReplacementMode,
  BackendDisplacedVehicleMode,
  BackendIdlingContextKind,
  BackendImpactEventType,
  BackendIndoorActionKind,
  BackendProtectionMeasureKind,
  BackendReceiptPeriod,
  BackendWindowShiftKind,
} from '../types/backend';

function generateIdempotencyKey(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `aira-ui-${rand}`.slice(0, 120);
}

export const ImpactReceiptsPage: React.FC = () => {
  const {
    dataMode,
    setDataMode,
    apiBaseUrl,
    liveEnv,
    household,
    impactStatus,
    impactError,
    impactDisabledInProduction,
    impactPeriod,
    setImpactPeriod,
    liveImpactReceipts,
    liveImpactRhythm,
    refreshImpact,
    logConfirmedImpactEvent,
    deleteImpactEvent,
    completedPriorityIds,
    indoorActions,
    navigate,
  } = useAira();
  const { authStatus } = useAuth();

  const isLive = dataMode === 'live';

  // Demo state (strictly isolated to demo mode)
  const [demoFilter, setDemoFilter] = useState<BackendReceiptPeriod>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [selectedDemoDay, setSelectedDemoDay] = useState<WeeklyRhythmBar>(
    INITIAL_WEEKLY_RHYTHM[INITIAL_WEEKLY_RHYTHM.length - 1]
  );
  const [selectedLiveDate, setSelectedLiveDate] = useState<string | null>(null);

  // Confirmed-Action Logger state (Live mode only; zero fabricated defaults)
  const [logOpen, setLogOpen] = useState(false);
  const [formState, setFormState] = useState<ImpactLoggerFormState>(() =>
    createInitialImpactFormState()
  );
  const [submittingLog, setSubmittingLog] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Rotate idempotency key when inputs change so new submissions do not collide with prior events
  const rotateKey = () => setIdempotencyKey(generateIdempotencyKey());

  const commutePreview = useMemo(
    () =>
      assessCommuteQuantificationReadiness({
        replacementMode: formState.replacementMode,
        displacedMode: formState.displacedMode,
        distanceKm: formState.distanceKm,
      }),
    [formState.replacementMode, formState.displacedMode, formState.distanceKm]
  );

  const activeBars = isLive ? liveImpactRhythm?.bars ?? [] : INITIAL_WEEKLY_RHYTHM;

  useEffect(() => {
    if (isLive && activeBars.length > 0) {
      setSelectedLiveDate((prev) =>
        prev && activeBars.some((b) => b.date === prev)
          ? prev
          : activeBars[activeBars.length - 1].date ?? null
      );
    }
  }, [isLive, activeBars]);

  const selectedDay: WeeklyRhythmBar | null = isLive
    ? activeBars.find((b) => b.date === selectedLiveDate) ??
      activeBars[activeBars.length - 1] ??
      null
    : selectedDemoDay;

  const extraDemoCompleted =
    completedPriorityIds.length + indoorActions.filter((action) => action.done).length;
  const demoTotalActions = 6 + extraDemoCompleted;
  const demoTodayActions = 2 + extraDemoCompleted;

  const filteredDemoReceipts = useMemo(() => {
    if (demoFilter === 'all') return INITIAL_IMPACT_RECEIPTS;
    return INITIAL_IMPACT_RECEIPTS.filter((item) => item.period === demoFilter);
  }, [demoFilter]);

  const demoTodayCount = INITIAL_IMPACT_RECEIPTS.filter((r) => r.period === 'today').length;
  const demoWeekCount = INITIAL_IMPACT_RECEIPTS.filter((r) => r.period === 'week').length;

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const demoBadgeStyle = (tone: ImpactReceiptItem['badgeTone']) => {
    if (tone === 'estimate') {
      return 'bg-secondary-fixed text-on-secondary-fixed-variant';
    }
    return 'bg-surface-container text-on-surface-variant';
  };

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const tz =
      liveEnv?.resolvedLocation?.timezone ||
      (typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : undefined) ||
      'Asia/Kolkata';

    let payload;
    try {
      payload = buildImpactRequestFromFormState(formState, {
        occurredAt: new Date().toISOString(),
        timezone: tz,
        idempotencyKey,
        householdId: household.backendId ?? null,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Invalid impact input.');
      return;
    }

    setSubmittingLog(true);
    try {
      const ok = await logConfirmedImpactEvent({
        confirmedCompleted: true,
        eventType: payload.event_type,
        occurredAt: payload.occurred_at,
        timezone: payload.timezone ?? tz,
        householdId: payload.household_id ?? null,
        idempotencyKey: payload.idempotency_key ?? idempotencyKey,
        clientContextTag: payload.client_context_tag ?? null,
        indoorActionKind:
          payload.event_type === 'indoor_source_control' ? payload.indoor_action_kind : undefined,
        windowShiftKind:
          payload.event_type === 'clean_window_shift' ? payload.window_shift_kind : undefined,
        shiftedMinutes:
          payload.event_type === 'clean_window_shift' ? payload.shifted_minutes : null,
        protectionMeasure:
          payload.event_type === 'mask_or_route_protection'
            ? payload.protection_measure
            : undefined,
        replacementMode:
          payload.event_type === 'commute_mode_shift' ? payload.replacement_mode : undefined,
        displacedMode:
          payload.event_type === 'commute_mode_shift' || payload.event_type === 'idling_avoidance'
            ? payload.displaced_mode
            : undefined,
        distanceKm:
          payload.event_type === 'commute_mode_shift' ? payload.distance_km ?? null : null,
        idlingContext:
          payload.event_type === 'idling_avoidance' ? payload.idling_context : undefined,
        durationMinutes:
          payload.event_type === 'indoor_source_control' ||
          payload.event_type === 'mask_or_route_protection' ||
          payload.event_type === 'idling_avoidance'
            ? payload.duration_minutes ?? null
            : null,
      });
      if (ok) {
        setFormState(createInitialImpactFormState());
        setLogOpen(false);
        rotateKey();
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Invalid impact input.');
    } finally {
      setSubmittingLog(false);
    }
  };

  const handleDeleteLiveEvent = async (id: string) => {
    setDeletingId(id);
    await deleteImpactEvent(id);
    setDeletingId(null);
  };

  const liveTotals = liveImpactReceipts?.totals ?? liveImpactRhythm?.totals ?? null;
  const activeFilter = isLive ? impactPeriod : demoFilter;

  const handleSelectPeriod = (next: BackendReceiptPeriod) => {
    if (isLive) {
      setImpactPeriod(next);
    } else {
      setDemoFilter(next);
    }
  };

  return (
    <div className="flex flex-col w-full gap-space-lg lg:gap-space-xl px-margin lg:px-0 pt-space-sm lg:pt-space-md pb-space-xl">
      {isLive && authStatus === 'unauthenticated' && (
        <section className="rounded-xl bg-surface-container-lowest p-space-md lg:p-space-lg flex flex-col sm:flex-row sm:items-center justify-between gap-space-md shadow-sm border border-surface-variant">
          <div className="flex items-start gap-space-sm">
            <MaterialIcon name="lock_person" className="text-xl text-primary mt-0.5 shrink-0" />
            <div className="flex flex-col gap-0.5">
              <span className="font-label-md text-label-md font-semibold text-on-surface">
                Sign in to view or record personal Impact Receipts
              </span>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                Impact tracking is strictly isolated per authenticated account.
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('settings-profile')}
            className="px-space-md py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md shrink-0"
          >
            Sign In / Register
          </button>
        </section>
      )}
      {/* Live Error / Production-Disabled Banner (Zero Silent Fallback) */}
      {isLive && impactStatus === 'error' && impactError && (
        <section
          role="alert"
          className="rounded-xl bg-error-container/70 text-on-error-container p-space-md lg:p-space-lg flex flex-col md:flex-row md:items-center justify-between gap-space-md shadow-sm"
        >
          <div className="flex items-start gap-space-md">
            <MaterialIcon name="cloud_off" className="text-2xl shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <span className="font-headline-sm text-headline-sm">
                {impactDisabledInProduction
                  ? 'Impact Receipts Persistence Disabled in Production'
                  : 'Impact Ledger Unavailable'}
              </span>
              <p className="font-body-sm text-body-sm">{impactError.message}</p>
              <span className="font-label-sm text-label-sm opacity-80">
                Endpoint: {apiBaseUrl}/api/v1/impact · Live mode never substitutes sample receipts or mock emission factors.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-space-sm shrink-0">
            <button
              type="button"
              onClick={() => void refreshImpact()}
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

      {/* Top Editorial Summary & Botanical Visual */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between bg-surface-container-lowest rounded-xl p-space-md lg:p-space-lg shadow-sm relative overflow-hidden">
          <div className="absolute -right-12 -top-12 w-48 h-48 rounded-full bg-secondary-container/30 blur-2xl pointer-events-none" />
          <div className="flex flex-col gap-space-sm relative z-10">
            <div className="flex flex-wrap items-center justify-between gap-space-sm">
              <div className="flex flex-wrap items-center gap-space-sm">
                <span className="px-space-sm py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm uppercase tracking-wider">
                  {isLive ? 'Impact Receipts · Live Ledger' : 'Impact Receipts · Sample / Demo Data'}
                </span>
                <span className="font-label-sm text-label-sm text-on-surface-variant">
                  {isLive
                    ? liveImpactReceipts
                      ? liveImpactReceipts.windowStartLocalDate && liveImpactReceipts.windowEndLocalDate
                        ? `${liveImpactReceipts.windowStartLocalDate} – ${liveImpactReceipts.windowEndLocalDate} (${liveImpactReceipts.timezone})`
                        : `All recorded dates (${liveImpactReceipts.timezone})`
                      : `${household.cityShort}`
                    : `Sample Week (Oct 14 – Oct 20) · ${household.cityShort}`}
                </span>
              </div>

              {isLive && (
                <button
                  type="button"
                  disabled={impactDisabledInProduction}
                  onClick={() => {
                    setFormError(null);
                    setLogOpen((prev) => {
                      if (!prev) {
                        setFormState(createInitialImpactFormState());
                        rotateKey();
                      }
                      return !prev;
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-space-md py-1.5 rounded-full bg-primary-container text-on-primary font-label-sm text-label-sm hover:bg-secondary transition-colors disabled:opacity-50"
                >
                  <MaterialIcon name={logOpen ? 'close' : 'add_task'} className="text-base" />
                  <span>{logOpen ? 'Close Logger' : 'Log Confirmed Action'}</span>
                </button>
              )}
            </div>

            <h1 className="font-headline-lg-mobile lg:font-headline-lg lg:text-headline-lg text-headline-lg-mobile text-primary mt-space-xs">
              Your Clean-Air Ledger
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant max-w-xl">
              {isLive
                ? 'Confirmed household actions only. Exposure protection habits and quantified emissions reductions are reported strictly separately with full emission-factor provenance.'
                : 'Illustrative sample ledger showing how confirmed actions, shifted hours, and transparent calculation assumptions are presented. Switch to Live API to track real events.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-space-md mt-space-lg pt-space-md relative z-10">
            <div className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase">
                Confirmed Actions
              </span>
              <div className="flex items-baseline gap-space-xs">
                <span className="font-stat-display text-stat-display text-primary tabular-nums">
                  {isLive ? (liveTotals?.total_confirmed_actions ?? '--') : demoTotalActions}
                </span>
                {!isLive && (
                  <span className="font-body-sm text-body-sm text-secondary font-medium">
                    {demoTodayActions} today (sample)
                  </span>
                )}
              </div>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                {isLive && liveTotals
                  ? `${liveTotals.exposure_protection_count} exposure · ${liveTotals.emissions_reduction_count} emissions`
                  : 'Sample home & commute log'}
              </span>
            </div>

            <div className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase">
                  Avoided CO₂
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed-variant font-label-sm text-label-sm">
                  {isLive
                    ? liveTotals &&
                      liveTotals.quantified_emissions_events_count > 0 &&
                      liveTotals.quantified_avoided_emissions_kg_co2 !== null
                      ? 'Quantified'
                      : 'Unquantified'
                    : 'Sample Estimate'}
                </span>
              </div>
              <div className="flex items-baseline gap-space-xs">
                {isLive ? (
                  liveTotals &&
                  liveTotals.quantified_emissions_events_count > 0 &&
                  liveTotals.quantified_avoided_emissions_kg_co2 !== null ? (
                    <>
                      <span className="font-stat-display text-stat-display text-primary tabular-nums">
                        ~{liveTotals.quantified_avoided_emissions_kg_co2.toFixed(2)}
                      </span>
                      <span className="font-body-sm text-body-sm text-on-surface-variant font-medium">
                        {liveTotals.avoided_emissions_unit}
                      </span>
                    </>
                  ) : (
                    <span className="font-headline-md text-headline-md text-on-surface-variant py-1">
                      Unquantified
                    </span>
                  )
                ) : (
                  <>
                    <span className="font-stat-display text-stat-display text-primary">~2.4</span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant font-medium">
                      kg CO₂e
                    </span>
                  </>
                )}
              </div>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                {isLive && liveTotals
                  ? `${liveTotals.quantified_emissions_events_count} quantified · ${liveTotals.unquantified_events_count} unquantified`
                  : 'Sample illustrative trips only'}
              </span>
            </div>

            <div className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase">
                Time Shifted
              </span>
              <div className="flex items-baseline gap-space-xs">
                <span className="font-stat-display text-stat-display text-primary tabular-nums">
                  {isLive ? (liveTotals?.hours_shifted ?? '--') : '4.5'}
                </span>
                <span className="font-body-sm text-body-sm text-secondary font-medium">
                  {isLive ? (liveTotals?.hours_shifted_unit ?? 'hours') : 'hrs'}
                </span>
              </div>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                {isLive ? 'Confirmed window shifts' : 'Sample window shifts'}
              </span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 relative rounded-xl overflow-hidden shadow-sm min-h-64 flex flex-col justify-end p-space-lg bg-primary-container text-on-primary">
          <BotanicalImage
            src={ASSETS.livingRoom}
            alt="Sunlit minimalist living room with indoor botanical plants"
            className="absolute inset-0 w-full h-full object-cover opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-primary-container via-primary-container/55 to-transparent" />
          <div className="relative z-10 flex flex-col gap-space-xs">
            <div className="flex items-center gap-space-xs text-primary-fixed">
              <MaterialIcon name="eco" className="text-lg" filled />
              <span className="font-label-sm text-label-sm uppercase tracking-wider">
                Domain Separation
              </span>
            </div>
            <p className="font-headline-sm text-headline-sm text-on-primary">
              “Exposure protection lowers what your family breathes; emissions reduction lowers pollution sources.”
            </p>
            <span className="font-body-sm text-body-sm text-primary-fixed-dim">
              {isLive
                ? `${liveTotals?.exposure_protection_count ?? 0} exposure protection · ${liveTotals?.emissions_reduction_count ?? 0} emissions reduction`
                : 'Sample / Demo illustration'}
            </span>
          </div>
        </div>
      </section>

      {/* Confirmed-Action Logger Form (Live Mode Only) */}
      {isLive && logOpen && (
        <section className="bg-surface-container-lowest rounded-xl p-space-md lg:p-space-lg shadow-sm border border-secondary/20 flex flex-col gap-space-md">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                Confirmed Action Only · Explicit User Attestation
              </span>
              <h2 className="font-headline-sm text-headline-sm text-primary">
                Record a Completed Clean-Air Action
              </h2>
            </div>
            <span className="font-label-sm text-label-sm text-on-surface-variant">
              Idempotency key: {idempotencyKey.slice(0, 18)}…
            </span>
          </div>

          {formError && (
            <div className="rounded-lg bg-error-container/70 text-on-error-container px-space-md py-space-sm font-body-sm text-body-sm">
              {formError}
            </div>
          )}

          <form onSubmit={(e) => void handleConfirmSubmit(e)} className="flex flex-col gap-space-md">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-space-md">
              <label className="flex flex-col gap-1">
                <span className="font-label-sm text-label-sm text-on-surface-variant">
                  Action Category <span className="text-error">*</span>
                </span>
                <select
                  value={formState.eventType}
                  onChange={(e) => {
                    const nextType = e.target.value as BackendImpactEventType | '';
                    setFormError(null);
                    setFormState(resetImpactFormForEventType(nextType));
                    rotateKey();
                  }}
                  className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                >
                  <option value="">Select completed action category…</option>
                  <option value="commute_mode_shift">Commute Mode Shift (Emissions)</option>
                  <option value="idling_avoidance">Idling Avoidance (Emissions · Unquantified)</option>
                  <option value="clean_window_shift">Clean Window Shift (Exposure)</option>
                  <option value="indoor_source_control">Indoor Source Control (Exposure)</option>
                  <option value="mask_or_route_protection">Mask or Route Protection (Exposure)</option>
                </select>
              </label>

              {formState.eventType === 'indoor_source_control' && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Indoor Action <span className="text-error">*</span>
                    </span>
                    <select
                      value={formState.indoorActionKind}
                      onChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          indoorActionKind: e.target.value as BackendIndoorActionKind | '',
                        }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="">Select indoor action completed…</option>
                      <option value="ran_hepa_purifier">Ran HEPA Purifier</option>
                      <option value="used_kitchen_exhaust">Used Kitchen Exhaust</option>
                      <option value="closed_windows_high_aqi">Closed Windows (High AQI)</option>
                      <option value="avoided_incense_or_solid_fuel">Avoided Incense / Solid Fuel</option>
                      <option value="wet_mopped_dust">Wet-Mopped Dust</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Duration (minutes · optional metadata, no CO₂ claimed)
                    </span>
                    <input
                      type="number"
                      min="1"
                      max="1440"
                      placeholder="Optional (1–1440)"
                      value={formState.durationMinutes}
                      onChange={(e) => {
                        setFormState((prev) => ({ ...prev, durationMinutes: e.target.value }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                  </label>
                </>
              )}

              {formState.eventType === 'clean_window_shift' && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Window Shift Type <span className="text-error">*</span>
                    </span>
                    <select
                      value={formState.windowShiftKind}
                      onChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          windowShiftKind: e.target.value as BackendWindowShiftKind | '',
                        }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="">Select window shift action…</option>
                      <option value="shifted_outdoor_exercise">Shifted Outdoor Exercise</option>
                      <option value="shifted_errands_or_commute">Shifted Errands or Commute</option>
                      <option value="opened_windows_clean_hour">Opened Windows (Clean Hour)</option>
                      <option value="rescheduled_outdoor_play">Rescheduled Outdoor Play</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Shifted Duration (5–720 mins) <span className="text-error">*</span> · updates hours shifted
                    </span>
                    <input
                      type="number"
                      min="5"
                      max="720"
                      required
                      placeholder="Enter shifted minutes (5–720)"
                      value={formState.shiftedMinutes}
                      onChange={(e) => {
                        setFormState((prev) => ({ ...prev, shiftedMinutes: e.target.value }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                  </label>
                </>
              )}

              {formState.eventType === 'mask_or_route_protection' && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Protection Measure <span className="text-error">*</span>
                    </span>
                    <select
                      value={formState.protectionMeasure}
                      onChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          protectionMeasure: e.target.value as BackendProtectionMeasureKind | '',
                        }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="">Select protection measure used…</option>
                      <option value="wore_n95_or_kn95_mask">Wore N95 / KN95 Mask</option>
                      <option value="chose_lower_traffic_route">Chose Lower-Traffic Route</option>
                      <option value="combined_mask_and_route">Combined Mask + Route</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Duration (minutes · optional metadata, no CO₂ claimed)
                    </span>
                    <input
                      type="number"
                      min="1"
                      max="1440"
                      placeholder="Optional (1–1440)"
                      value={formState.durationMinutes}
                      onChange={(e) => {
                        setFormState((prev) => ({ ...prev, durationMinutes: e.target.value }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                  </label>
                </>
              )}

              {formState.eventType === 'commute_mode_shift' && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Replacement Mode <span className="text-error">*</span> (affects CO₂)
                    </span>
                    <select
                      value={formState.replacementMode}
                      onChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          replacementMode: e.target.value as BackendCommuteReplacementMode | '',
                        }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="">Select replacement mode…</option>
                      <option value="walk">Walk (quantified if vehicle + km given)</option>
                      <option value="cycle">Cycle (quantified if vehicle + km given)</option>
                      <option value="suburban_rail">Suburban Rail (quantified if vehicle + km given)</option>
                      <option value="metro_mrts">Metro / MRTS (unquantified — no city factor)</option>
                      <option value="bus_city">City Bus (unquantified — no city factor)</option>
                      <option value="carpool">Carpool (unquantified — occupancy unknown)</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Displaced Vehicle (required to quantify CO₂)
                    </span>
                    <select
                      value={formState.displacedMode}
                      onChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          displacedMode: e.target.value as BackendDisplacedVehicleMode,
                        }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="unspecified">Unspecified (logs honest Unquantified receipt)</option>
                      <option value="small_petrol_car">Small Petrol Car</option>
                      <option value="petrol_hatchback">Petrol Hatchback</option>
                      <option value="diesel_hatchback">Diesel Hatchback</option>
                      <option value="petrol_sedan">Petrol Sedan</option>
                      <option value="diesel_sedan">Diesel Sedan</option>
                      <option value="petrol_suv">Petrol SUV</option>
                      <option value="diesel_suv">Diesel SUV</option>
                      <option value="two_wheeler_scooter">Two-Wheeler Scooter</option>
                      <option value="two_wheeler_motorcycle">Two-Wheeler Motorcycle</option>
                      <option value="auto_rickshaw_petrol">Auto Rickshaw (Petrol)</option>
                      <option value="auto_rickshaw_cng">Auto Rickshaw (CNG)</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Distance km (required to quantify CO₂; leave blank for Unquantified)
                    </span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="500"
                      placeholder="Optional (0.1–500 km)"
                      value={formState.distanceKm}
                      onChange={(e) => {
                        setFormState((prev) => ({ ...prev, distanceKm: e.target.value }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                  </label>
                </>
              )}

              {formState.eventType === 'idling_avoidance' && (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Idling Context <span className="text-error">*</span>
                    </span>
                    <select
                      value={formState.idlingContext}
                      onChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          idlingContext: e.target.value as BackendIdlingContextKind | '',
                        }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="">Select idling context…</option>
                      <option value="traffic_signal_engine_off">Engine Off at Traffic Signal</option>
                      <option value="pickup_wait_engine_off">Engine Off During Pickup Wait</option>
                      <option value="parking_ac_idle_avoided">Avoided Parked AC Idling</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Vehicle (optional metadata — idling always logs Unquantified)
                    </span>
                    <select
                      value={formState.displacedMode}
                      onChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          displacedMode: e.target.value as BackendDisplacedVehicleMode,
                        }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="unspecified">Unspecified (Default)</option>
                      <option value="small_petrol_car">Small Petrol Car</option>
                      <option value="petrol_hatchback">Petrol Hatchback</option>
                      <option value="diesel_hatchback">Diesel Hatchback</option>
                      <option value="petrol_sedan">Petrol Sedan</option>
                      <option value="diesel_sedan">Diesel Sedan</option>
                      <option value="petrol_suv">Petrol SUV</option>
                      <option value="diesel_suv">Diesel SUV</option>
                      <option value="two_wheeler_scooter">Two-Wheeler Scooter</option>
                      <option value="two_wheeler_motorcycle">Two-Wheeler Motorcycle</option>
                      <option value="auto_rickshaw_petrol">Auto Rickshaw (Petrol)</option>
                      <option value="auto_rickshaw_cng">Auto Rickshaw (CNG)</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-label-sm text-on-surface-variant">
                      Duration (minutes · optional metadata, CO₂ = null)
                    </span>
                    <input
                      type="number"
                      min="1"
                      max="1440"
                      placeholder="Optional (1–1440)"
                      value={formState.durationMinutes}
                      onChange={(e) => {
                        setFormState((prev) => ({ ...prev, durationMinutes: e.target.value }));
                        rotateKey();
                      }}
                      className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                  </label>
                </>
              )}

              {formState.eventType && (
                <label className="flex flex-col gap-1">
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    Context Tag (optional metadata, does not affect CO₂)
                  </span>
                  <select
                    value={formState.clientContextTag}
                    onChange={(e) => {
                      setFormState((prev) => ({
                        ...prev,
                        clientContextTag: e.target.value as BackendClientContextTag | '',
                      }));
                      rotateKey();
                    }}
                    className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                  >
                    <option value="">None / Not specified (optional)</option>
                    <option value="quick_log">Quick Log</option>
                    <option value="recommendation_card">From Recommendation</option>
                    <option value="commute_check">Commute Check</option>
                    <option value="morning_routine">Morning Routine</option>
                    <option value="evening_routine">Evening Routine</option>
                    <option value="high_aqi_alert">High AQI Alert</option>
                  </select>
                </label>
              )}
            </div>

            {formState.eventType === 'commute_mode_shift' && (
              <div className="rounded-lg bg-surface-container-low px-space-md py-space-sm font-body-sm text-body-sm text-on-surface-variant">
                <span className="font-medium text-primary">
                  {commutePreview.canQuantify ? 'Quantification inputs complete: ' : 'Quantification status: '}
                </span>
                {commutePreview.summary}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-md pt-space-xs">
              <label className="flex items-center gap-space-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={formState.confirmedCompleted}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, confirmedCompleted: e.target.checked }))
                  }
                  className="w-4 h-4 accent-primary-container"
                />
                <span className="font-body-sm text-body-sm text-on-surface font-medium">
                  I confirm I actually completed this action (required before creating a receipt).
                </span>
              </label>

              <button
                type="submit"
                disabled={!formState.confirmedCompleted || !formState.eventType || submittingLog}
                className="px-space-lg py-2.5 rounded-full bg-primary-container text-on-primary font-label-md text-label-md hover:bg-secondary disabled:opacity-50 transition-colors shrink-0"
              >
                {submittingLog ? 'Recording…' : 'Confirm & Record Action'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Weekly Progress Visualization & Methodology Summary */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
        <div className="lg:col-span-8 bg-surface-container-lowest rounded-xl p-space-md lg:p-space-lg shadow-sm flex flex-col gap-space-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm">
            <div>
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                {isLive ? 'Weekly Rhythm · Backend 7-Day Buckets' : 'Weekly Rhythm · Sample Data'}
              </span>
              <h2 className="font-headline-md text-headline-md text-primary">
                Actions &amp; Shifted Hours
              </h2>
            </div>
            <div className="flex items-center gap-space-md font-label-sm text-label-sm text-on-surface-variant">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-primary-container" />
                Completed Actions
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-secondary-fixed-dim" />
                Hours Shifted
              </span>
            </div>
          </div>

          {isLive && activeBars.length === 0 ? (
            <div className="p-space-md rounded-xl bg-surface-container-low font-body-sm text-body-sm text-on-surface-variant">
              {impactStatus === 'loading'
                ? 'Loading 7-day impact rhythm…'
                : '7-day rhythm buckets are unavailable.'}
            </div>
          ) : (
            <>
              <div className="w-full pt-space-sm">
                <svg
                  aria-label="Weekly clean-air actions and hours shifted chart"
                  className="w-full h-52 overflow-visible"
                  role="img"
                  viewBox="0 0 680 210"
                >
                  <line
                    className="text-surface-variant"
                    stroke="currentColor"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                    x1="36"
                    x2="660"
                    y1="30"
                    y2="30"
                  />
                  <line
                    className="text-surface-variant"
                    stroke="currentColor"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                    x1="36"
                    x2="660"
                    y1="80"
                    y2="80"
                  />
                  <line
                    className="text-surface-variant"
                    stroke="currentColor"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                    x1="36"
                    x2="660"
                    y1="130"
                    y2="130"
                  />
                  <line
                    className="text-outline-variant"
                    stroke="currentColor"
                    strokeWidth="1"
                    x1="36"
                    x2="660"
                    y1="175"
                    y2="175"
                  />

                  {!isLive && (
                    <>
                      <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="34">
                        2h
                      </text>
                      <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="84">
                        1h
                      </text>
                      <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="134">
                        0.5h
                      </text>
                    </>
                  )}
                  <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="178">
                    0
                  </text>

                  {activeBars.map((bar, index) => {
                    const baseX = 68 + index * 87;
                    const isSelected = isLive
                      ? selectedDay?.date === bar.date
                      : selectedDay?.day === bar.day;
                    const actionY = 175 - bar.actionsHeight;
                    const hoursY = 175 - bar.hoursHeight;
                    const handleSelectBar = () => {
                      if (isLive) {
                        setSelectedLiveDate(bar.date ?? null);
                      } else {
                        setSelectedDemoDay(bar);
                      }
                    };
                    return (
                      <g
                        key={bar.date || bar.day}
                        className="group cursor-pointer"
                        onClick={handleSelectBar}
                        role="button"
                        tabIndex={0}
                        aria-label={`${bar.day}: ${bar.actionsCount} actions, ${bar.hoursShifted} hours shifted`}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectBar();
                          }
                        }}
                      >
                        <rect
                          x={baseX - 8}
                          y={24}
                          width={58}
                          height={180}
                          rx={10}
                          className={isSelected ? 'fill-surface-container-low' : 'fill-transparent'}
                        />
                        <rect
                          className={`${
                            bar.isToday || isSelected
                              ? 'fill-secondary'
                              : 'fill-primary-container group-hover:opacity-85'
                          } transition-all`}
                          height={bar.actionsHeight}
                          rx="6"
                          width="22"
                          x={baseX}
                          y={actionY}
                        />
                        <rect
                          className="fill-secondary-fixed-dim transition-opacity group-hover:opacity-85"
                          height={bar.hoursHeight}
                          rx="5"
                          width="16"
                          x={baseX + 26}
                          y={hoursY}
                        />
                        <text
                          className={`text-[12px] font-label-md ${
                            bar.isToday || isSelected
                              ? 'fill-primary font-semibold'
                              : 'fill-on-surface-variant'
                          }`}
                          textAnchor="middle"
                          x={baseX + 20}
                          y="196"
                        >
                          {bar.day}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              {selectedDay && (
                <div className="flex flex-wrap items-center justify-between gap-space-sm rounded-xl bg-surface-container-low px-space-md py-space-sm">
                  <div className="flex items-center gap-space-sm">
                    <MaterialIcon name="insights" className="text-lg text-secondary" />
                    <span className="font-body-sm text-body-sm font-medium text-primary">
                      {selectedDay.date ? `${selectedDay.day} (${selectedDay.date})` : selectedDay.day} Summary
                    </span>
                  </div>
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    {isLive
                      ? `${selectedDay.exposureProtectionCount ?? 0} exposure · ${
                          selectedDay.emissionsReductionCount ?? 0
                        } emissions · ${selectedDay.hoursShifted} hrs shifted · ${
                          selectedDay.avoidedEmissionsKgCo2 !== null &&
                          selectedDay.avoidedEmissionsKgCo2 !== undefined
                            ? `~${selectedDay.avoidedEmissionsKgCo2.toFixed(2)} kg CO₂`
                            : 'CO₂ unquantified'
                        }`
                      : `${selectedDay.actionsCount} completed ${
                          selectedDay.actionsCount === 1 ? 'action' : 'actions'
                        } · ${selectedDay.hoursShifted} hrs shifted (sample)`}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Side Panel: Domain & Quantification Summary */}
        <div className="lg:col-span-4 bg-surface-container-low rounded-xl p-space-md lg:p-space-lg shadow-sm flex flex-col gap-space-md">
          <div>
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
              {isLive ? 'Methodology & Separation' : 'Habits Adopted (Sample)'}
            </span>
            <h2 className="font-headline-sm text-headline-sm text-primary">
              {isLive ? 'Impact Ledger Breakdown' : 'Sustainable Alternatives'}
            </h2>
          </div>

          {isLive ? (
            <div className="flex flex-col gap-space-sm">
              <div className="bg-surface-container-lowest rounded-xl p-space-md flex items-center justify-between gap-2">
                <div className="flex items-center gap-space-sm">
                  <div className="w-9 h-9 rounded-full bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
                    <MaterialIcon name="shield" className="text-lg" />
                  </div>
                  <div>
                    <p className="font-body-md text-body-md font-medium text-on-surface">
                      Exposure Protection
                    </p>
                    <p className="font-label-sm text-label-sm text-on-surface-variant">
                      No CO₂ reduction claimed
                    </p>
                  </div>
                </div>
                <span className="font-headline-sm text-headline-sm text-primary tabular-nums">
                  {liveTotals?.exposure_protection_count ?? 0}
                </span>
              </div>

              <div className="bg-surface-container-lowest rounded-xl p-space-md flex items-center justify-between gap-2">
                <div className="flex items-center gap-space-sm">
                  <div className="w-9 h-9 rounded-full bg-tertiary-fixed text-on-tertiary-fixed-variant flex items-center justify-center shrink-0">
                    <MaterialIcon name="eco" className="text-lg" />
                  </div>
                  <div>
                    <p className="font-body-md text-body-md font-medium text-on-surface">
                      Emissions Reduction
                    </p>
                    <p className="font-label-sm text-label-sm text-on-surface-variant">
                      {liveTotals?.quantified_emissions_events_count ?? 0} quantified ·{' '}
                      {liveTotals?.unquantified_emissions_events_count ?? 0} unquantified
                    </p>
                  </div>
                </div>
                <span className="font-headline-sm text-headline-sm text-primary tabular-nums">
                  {liveTotals?.emissions_reduction_count ?? 0}
                </span>
              </div>

              {liveTotals?.method_version && (
                <div className="px-space-sm py-1 font-label-sm text-label-sm text-on-surface-variant">
                  Method version: {liveTotals.method_version}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-space-sm">
              <div className="bg-surface-container-lowest rounded-xl p-space-md flex items-center gap-space-md">
                <div className="w-10 h-10 rounded-full bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
                  <MaterialIcon name="mop" className="text-xl" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-body-md text-body-md font-medium text-on-surface truncate">
                    Wet Mopping (Sample)
                  </p>
                  <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                    Replaced dry sweeping · 3x
                  </p>
                </div>
              </div>

              <div className="bg-surface-container-lowest rounded-xl p-space-md flex items-center gap-space-md">
                <div className="w-10 h-10 rounded-full bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
                  <MaterialIcon name="directions_subway" className="text-xl" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-body-md text-body-md font-medium text-on-surface truncate">
                    Metro Commute (Sample)
                  </p>
                  <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                    Replaced solo car · 2 trips
                  </p>
                </div>
              </div>

              <div className="bg-surface-container-lowest rounded-xl p-space-md flex items-center gap-space-md">
                <div className="w-10 h-10 rounded-full bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
                  <MaterialIcon name="window" className="text-xl" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-body-md text-body-md font-medium text-on-surface truncate">
                    Afternoon Ventilation (Sample)
                  </p>
                  <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                    Shifted from 8 AM peak · 4x
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Individual Action Receipts Ledger */}
      <section className="flex flex-col gap-space-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
          <div>
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
              Transparent Breakdown
            </span>
            <h2 className="font-headline-md text-headline-md text-primary">Action Receipts</h2>
          </div>

          <div
            className="flex flex-wrap items-center gap-space-xs bg-surface-container p-1 rounded-full self-start sm:self-auto"
            role="tablist"
            aria-label="Filter action receipts"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === 'all'}
              onClick={() => handleSelectPeriod('all')}
              className={`px-space-md py-1.5 rounded-full font-label-md text-label-md transition-all ${
                activeFilter === 'all'
                  ? 'bg-primary-container text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {isLive
                ? `All${activeFilter === 'all' && liveImpactReceipts ? ` (${liveImpactReceipts.totalMatchingItems})` : ''}`
                : `All (${INITIAL_IMPACT_RECEIPTS.length})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === 'today'}
              onClick={() => handleSelectPeriod('today')}
              className={`px-space-md py-1.5 rounded-full font-label-md text-label-md transition-all ${
                activeFilter === 'today'
                  ? 'bg-primary-container text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {isLive
                ? `Today${activeFilter === 'today' && liveImpactReceipts ? ` (${liveImpactReceipts.totalMatchingItems})` : ''}`
                : `Today (${demoTodayCount})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === 'week'}
              onClick={() => handleSelectPeriod('week')}
              className={`px-space-md py-1.5 rounded-full font-label-md text-label-md transition-all ${
                activeFilter === 'week'
                  ? 'bg-primary-container text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {isLive
                ? `This Week${activeFilter === 'week' && liveImpactReceipts ? ` (${liveImpactReceipts.totalMatchingItems})` : ''}`
                : `Earlier This Week (${demoWeekCount})`}
            </button>
          </div>
        </div>

        {isLive ? (
          impactStatus === 'loading' && !liveImpactReceipts ? (
            <div className="rounded-xl bg-surface-container-lowest p-space-lg shadow-sm font-body-sm text-body-sm text-on-surface-variant">
              Loading confirmed impact receipts from backend…
            </div>
          ) : !liveImpactReceipts || liveImpactReceipts.items.length === 0 ? (
            <div className="rounded-xl bg-surface-container-lowest p-space-lg shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
              <div className="flex flex-col gap-1">
                <span className="font-headline-sm text-headline-sm text-primary">
                  No confirmed actions recorded for this period
                </span>
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  Only explicitly confirmed actions appear here. Use “Log Confirmed Action” when you complete a clean-air habit or commute shift.
                </p>
              </div>
              {!impactDisabledInProduction && (
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setFormState(createInitialImpactFormState());
                    rotateKey();
                    setLogOpen(true);
                  }}
                  className="px-space-md py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md shrink-0"
                >
                  Log Confirmed Action
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
              {liveImpactReceipts.items.map((receipt) => {
                const isOpen = !!expandedIds[receipt.id];
                const isExposure = receipt.actionDomain === 'exposure_protection';
                return (
                  <article
                    key={receipt.id}
                    className="bg-surface-container-lowest rounded-xl p-space-md lg:p-space-lg shadow-sm flex flex-col gap-space-md"
                  >
                    <div className="flex items-start justify-between gap-space-sm">
                      <div className="flex items-center gap-space-sm min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
                          <MaterialIcon name={receipt.iconName} className="text-xl" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-headline-sm text-headline-sm text-primary truncate">
                            {receipt.title}
                          </h3>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {receipt.timestampLabel}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-space-sm py-0.5 rounded-full font-label-sm text-label-sm ${
                            receipt.badgeTone === 'quantified'
                              ? 'bg-secondary-fixed text-on-secondary-fixed-variant'
                              : receipt.badgeTone === 'qualitative'
                              ? 'bg-secondary-container/60 text-on-secondary-fixed-variant'
                              : 'bg-surface-container text-on-surface-variant'
                          }`}
                        >
                          {receipt.badgeLabel}
                        </span>
                        <span className="font-label-sm text-[10px] uppercase text-outline">
                          {isExposure ? 'Exposure Protection' : 'Emissions Reduction'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-2 bg-surface-container-low rounded-lg px-space-md py-space-sm">
                      <span className="font-body-md text-body-md font-medium text-primary">
                        {receipt.impactValueLabel}
                      </span>
                      <span className="font-body-sm text-body-sm text-on-surface-variant shrink-0">
                        {receipt.contextLabel}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(receipt.id)}
                        aria-expanded={isOpen}
                        className="flex items-center gap-1 text-left font-label-md text-label-md text-secondary hover:text-primary transition-colors"
                      >
                        <span>View calculation, provenance &amp; guardrails</span>
                        <MaterialIcon
                          name="expand_more"
                          className={`text-lg transition-transform duration-200 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === receipt.id}
                        onClick={() => void handleDeleteLiveEvent(receipt.id)}
                        aria-label={`Delete receipt ${receipt.title}`}
                        className="font-label-sm text-label-sm text-error hover:underline disabled:opacity-50"
                      >
                        {deletingId === receipt.id ? 'Deleting…' : 'Delete'}
                      </button>
                    </div>

                    {isOpen && (
                      <div className="bg-surface-container rounded-lg p-space-md text-on-surface-variant font-body-sm text-body-sm flex flex-col gap-space-sm">
                        <div>
                          <p className="font-semibold text-on-surface">
                            User Facts ({receipt.userFacts.input_provenance})
                          </p>
                          <p>
                            Occurred: {receipt.userFacts.occurred_at} ({receipt.userFacts.event_timezone}) ·
                            Inputs: {JSON.stringify(receipt.userFacts.structured_inputs)}
                          </p>
                        </div>

                        <div>
                          <p className="font-semibold text-on-surface">
                            Derived Estimates ({receipt.derivedEstimates.method_version})
                          </p>
                          {receipt.derivedEstimates.formula && (
                            <p>Formula: {receipt.derivedEstimates.formula}</p>
                          )}
                          {receipt.derivedEstimates.unavailable_reason && (
                            <p>Unquantified reason: {receipt.derivedEstimates.unavailable_reason}</p>
                          )}
                          {receipt.derivedEstimates.assumptions.length > 0 && (
                            <p>Assumptions: {receipt.derivedEstimates.assumptions.join(' ')}</p>
                          )}
                          <p className="text-xs opacity-90 mt-0.5">
                            {receipt.derivedEstimates.scope_boundary_notice}
                          </p>
                        </div>

                        {receipt.unavailableFields.length > 0 && (
                          <div>
                            <p className="font-semibold text-on-surface">Unavailable Fields</p>
                            <p>{receipt.unavailableFields.join(', ')}</p>
                          </div>
                        )}

                        {receipt.factorProvenance.length > 0 && (
                          <div className="flex flex-col gap-1">
                            <p className="font-semibold text-on-surface">Factor Provenance</p>
                            {receipt.factorProvenance.map((fp) => (
                              <div
                                key={`${fp.factor_id}-${fp.role}`}
                                className="rounded bg-surface-container-low p-2 text-xs"
                              >
                                <div className="font-medium text-on-surface">
                                  {fp.source_title} ({fp.publisher}, {fp.reference_year}, {fp.version})
                                </div>
                                <div>
                                  {fp.role}:{' '}
                                  {fp.value !== null
                                    ? `${fp.value} ${fp.unit ?? ''}`
                                    : fp.unit ?? 'Unavailable boundary'}{' '}
                                  · {fp.geography} · {fp.gas_boundary}
                                </div>
                                {fp.limitations && (
                                  <div className="opacity-85">
                                    Limitations: {fp.limitations}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {receipt.claimGuardrails && (
                          <div>
                            <p className="font-semibold text-on-surface">Claim Guardrails</p>
                            <p>{receipt.claimGuardrails}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
            {filteredDemoReceipts.map((receipt) => {
              const isOpen = !!expandedIds[receipt.id];
              return (
                <article
                  key={receipt.id}
                  className="bg-surface-container-lowest rounded-xl p-space-md lg:p-space-lg shadow-sm flex flex-col gap-space-md"
                >
                  <div className="flex items-start justify-between gap-space-sm">
                    <div className="flex items-center gap-space-sm min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
                        <MaterialIcon name={receipt.iconName} className="text-xl" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-headline-sm text-headline-sm text-primary truncate">
                          {receipt.title}
                        </h3>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          {receipt.timestampLabel} · Sample
                        </span>
                      </div>
                    </div>
                    <span
                      className={`px-space-sm py-0.5 rounded-full font-label-sm text-label-sm shrink-0 ${demoBadgeStyle(
                        receipt.badgeTone
                      )}`}
                    >
                      {receipt.badgeLabel} (Demo)
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-2 bg-surface-container-low rounded-lg px-space-md py-space-sm">
                    <span className="font-body-md text-body-md font-medium text-primary">
                      {receipt.impactValueLabel}
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant shrink-0">
                      {receipt.contextLabel}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleExpanded(receipt.id)}
                    aria-expanded={isOpen}
                    className="flex items-center justify-between w-full text-left font-label-md text-label-md text-secondary hover:text-primary transition-colors"
                  >
                    <span>View sample calculation &amp; assumptions</span>
                    <MaterialIcon
                      name="expand_more"
                      className={`text-lg transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {isOpen && (
                    <div className="bg-surface-container rounded-lg p-space-md text-on-surface-variant font-body-sm text-body-sm">
                      <p className="font-medium text-on-surface mb-1">
                        {receipt.basisTitle} (Illustrative Sample Data)
                      </p>
                      <p>{receipt.basisDetail}</p>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Calm Transparency & Governance Footer Note */}
      <section className="bg-surface-container-low rounded-xl p-space-md flex items-start gap-space-md">
        <MaterialIcon name="info" className="text-secondary text-xl shrink-0 mt-0.5" />
        <div className="font-body-sm text-body-sm text-on-surface-variant flex flex-col gap-1">
          {isLive && liveImpactReceipts ? (
            <>
              <p>{liveImpactReceipts.claimGuardrails}</p>
              <p className="text-xs opacity-90">
                {liveImpactReceipts.ownershipNotice} {liveImpactReceipts.privacyNotice}
              </p>
            </>
          ) : (
            <p>
              Sample Impact Receipts illustrate how Aira documents completed routines and estimated
              avoided emissions. Individual actions support personal comfort and sustainable habits,
              though they do not directly alter neighborhood-wide AQI readings.
            </p>
          )}
        </div>
      </section>
    </div>
  );
};
