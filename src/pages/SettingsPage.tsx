import React, { useState } from 'react';
import { AuthAccountPanel } from '../components/auth/AuthAccountPanel';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import { ASSETS, POPULAR_LOCATIONS } from '../data/mockData';
import type { BudgetTier, TriStateHouseholdFields } from '../types/aira';

type ScheduleKey = 'wakeSleep' | 'commuteHours' | 'exerciseWindow';
type TriStateBoolField =
  | 'hasHepaPurifier'
  | 'hasKitchenExhaust'
  | 'supportsCrossVentilation'
  | 'usesSolidFuelOrIncense'
  | 'masksAvailable'
  | 'respiratorySensitivity'
  | 'hasChildren'
  | 'hasOlderAdults';

const TRI_STATE_FIELDS: Array<{ key: TriStateBoolField; label: string }> = [
  { key: 'hasHepaPurifier', label: 'HEPA Purifier' },
  { key: 'hasKitchenExhaust', label: 'Kitchen Exhaust' },
  { key: 'supportsCrossVentilation', label: 'Cross-Ventilation' },
  { key: 'usesSolidFuelOrIncense', label: 'Solid Fuel / Incense' },
  { key: 'masksAvailable', label: 'N95 Masks Available' },
  { key: 'respiratorySensitivity', label: 'Respiratory Sensitivity' },
  { key: 'hasChildren', label: 'Children in Home' },
  { key: 'hasOlderAdults', label: 'Older Adults in Home' },
];

const BUDGET_OPTIONS: Array<{ tier: BudgetTier; desktopLabel: string; mobileLabel: string }> = [
  { tier: 'Free', desktopLabel: 'Free Actions Only', mobileLabel: 'Free Only' },
  { tier: 'Low-cost', desktopLabel: 'Low-Cost & Natural', mobileLabel: 'Natural & Low-Cost' },
  { tier: 'Flexible', desktopLabel: 'Flexible / Smart Gear', mobileLabel: 'Smart Gear' },
];

export const SettingsPage: React.FC = () => {
  const {
    dataMode,
    setDataMode,
    apiBaseUrl,
    envStatus,
    liveEnv,
    refreshLiveEnvironmental,
    refreshRecommendations,
    household,
    backendHousehold,
    householdSyncStatus,
    householdSyncError,
    updateHousehold,
    saveHouseholdToBackend,
    refreshHousehold,
    addHouseholdMember,
    removeHouseholdMember,
    station,
    indoorZones,
    pairGuestRoomNode,
    purifierBoosted,
    navigate,
    showToast,
  } = useAira();

  const isLive = dataMode === 'live';

  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(household.householdName);

  const [addingMember, setAddingMember] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [memberRole, setMemberRole] = useState<'adult' | 'child' | 'older_adult'>('adult');
  const [memberSensitivity, setMemberSensitivity] = useState<'standard' | 'moderate' | 'high'>(
    'moderate'
  );
  const [memberCondition, setMemberCondition] = useState('Pollen Sensitive');

  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState(household.location);

  const [editingScheduleKey, setEditingScheduleKey] = useState<ScheduleKey | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState('');

  const [syncing, setSyncing] = useState(false);
  const [lastSyncedLabel, setLastSyncedLabel] = useState('Last synced 12 mins ago');

  const guestZone = indoorZones.find((z) => z.id === 'guest-bedroom');
  const connectedCount = isLive ? indoorZones.length : 2 + (guestZone?.isPaired ? 1 : 0);
  const livingRoomAqi = purifierBoosted ? 18 : 32;

  const handleSaveRename = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameDraft.trim();
    if (!cleaned) return;
    updateHousehold((prev) => ({ ...prev, householdName: cleaned }), { createIfMissing: true });
    setRenaming(false);
    showToast('Household name updated');
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = memberName.trim();
    if (!cleaned) return;
    const ok = await addHouseholdMember({
      display_name: cleaned,
      role_group: memberRole,
      sensitivity_level: memberSensitivity,
      sensitivity_tags: memberCondition.trim() ? [memberCondition.trim()] : [],
    });
    if (ok) {
      setMemberName('');
      setAddingMember(false);
      showToast(`${cleaned} added to household profile`);
    } else {
      showToast(householdSyncError || 'Unable to save member to backend');
    }
  };

  const handleApplyLocation = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = locationDraft.trim();
    if (!cleaned) return;
    const shortPart = cleaned.split(',')[1]?.trim() || cleaned.split(',')[0].trim();
    updateHousehold(
      (prev) => ({
        ...prev,
        location: cleaned,
        cityShort: shortPart,
      }),
      { createIfMissing: false }
    );
    setEditingLocation(false);
    showToast(`Location updated to ${cleaned}`);
  };

  const startEditingSchedule = (key: ScheduleKey) => {
    setEditingScheduleKey(key);
    setScheduleDraft(household.schedule[key]);
  };

  const saveScheduleField = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingScheduleKey || !scheduleDraft.trim()) return;
    const key = editingScheduleKey;
    const val = scheduleDraft.trim();
    updateHousehold((prev) => ({
      ...prev,
      schedule: {
        ...prev.schedule,
        [key]: val,
      },
    }));
    setEditingScheduleKey(null);
    showToast('Daily schedule preference saved');
  };

  const handleBudgetChange = (tier: BudgetTier) => {
    updateHousehold((prev) => ({ ...prev, budgetTier: tier }), { createIfMissing: true });
    showToast(`Recommendation tier set to ${tier}`);
  };

  const handleTriStateChange = (field: TriStateBoolField, value: boolean | null) => {
    updateHousehold(
      (prev) => {
        const nextTriState: TriStateHouseholdFields = {
          homeType: prev.triState?.homeType ?? null,
          occupantsCount: prev.triState?.occupantsCount ?? null,
          hasChildren: prev.triState?.hasChildren ?? null,
          hasOlderAdults: prev.triState?.hasOlderAdults ?? null,
          respiratorySensitivity: prev.triState?.respiratorySensitivity ?? null,
          hasHepaPurifier: prev.triState?.hasHepaPurifier ?? null,
          hasKitchenExhaust: prev.triState?.hasKitchenExhaust ?? null,
          supportsCrossVentilation: prev.triState?.supportsCrossVentilation ?? null,
          usesSolidFuelOrIncense: prev.triState?.usesSolidFuelOrIncense ?? null,
          masksAvailable: prev.triState?.masksAvailable ?? null,
          commuteMode: prev.triState?.commuteMode ?? null,
          outdoorExercisePlanned: prev.triState?.outdoorExercisePlanned ?? null,
          outdoorWindowPreference: prev.triState?.outdoorWindowPreference ?? null,
          excludedCategories: prev.triState?.excludedCategories ?? [],
          practicalConstraints: prev.triState?.practicalConstraints ?? [],
          [field]: value,
        };
        return {
          ...prev,
          triState: nextTriState,
        };
      },
      { createIfMissing: true }
    );
  };

  const handlePairDevice = () => {
    if (isLive) {
      navigate('indoor-air-coach');
      return;
    }
    if (guestZone?.isPaired) {
      showToast('All 3 sample household nodes are already paired');
      return;
    }
    pairGuestRoomNode();
  };

  const handleSyncSources = async () => {
    if (syncing) return;
    setSyncing(true);
    setLastSyncedLabel('Syncing...');
    if (isLive) {
      await Promise.all([
        refreshLiveEnvironmental(),
        refreshRecommendations(),
        refreshHousehold(),
      ]);
      setSyncing(false);
      setLastSyncedLabel('Synced just now');
      showToast('Live environmental & household state refreshed');
      return;
    }
    window.setTimeout(() => {
      setSyncing(false);
      setLastSyncedLabel('Last synced just now');
      showToast('Sources refreshed (Sample Feed)');
    }, 600);
  };

  const toggleNotification = (key: keyof typeof household.notifications) => {
    updateHousehold(
      (prev) => ({
        ...prev,
        notifications: {
          ...prev.notifications,
          [key]: !prev.notifications[key],
        },
      }),
      { createIfMissing: true }
    );
  };

  const handleSaveAll = async () => {
    const ok = await saveHouseholdToBackend();
    if (ok) {
      showToast(
        isLive ? 'Household profile saved to backend' : 'Preferences updated successfully'
      );
    } else {
      showToast(householdSyncError || 'Unable to save household profile to backend');
    }
  };

  return (
    <>
      {/* ==================== DESKTOP VIEW (md+) ==================== */}
      <div className="hidden md:flex flex-col w-full min-w-0 gap-space-xl pb-space-xl">
        {/* Editorial Top Strip */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-space-md pt-space-md">
          <div className="flex flex-col gap-space-xs">
            <div className="flex items-center gap-space-sm">
              <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                07 / Household &amp; Preferences
              </span>
              <span className="text-outline-variant">·</span>
              <span className="font-label-sm text-label-sm text-on-surface-variant">
                Last updated today
              </span>
            </div>
            <h1 className="font-headline-lg text-headline-lg text-primary">
              Sanctuary Profile &amp; Controls
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant max-w-2xl">
              Tailor how Aira interprets your home’s air quality, calibrates daily routines, and
              protects your household’s privacy.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveAll()}
            className="inline-flex items-center gap-space-sm px-space-lg py-space-sm rounded-full bg-primary-container text-on-primary font-label-md text-label-md shadow-sm hover:bg-secondary transition-colors self-start md:self-auto"
          >
            <MaterialIcon name="check_circle" className="text-lg" />
            <span>{isLive ? 'Save to Backend' : 'Save Changes'}</span>
          </button>
        </section>

        {isLive && (householdSyncStatus === 'disabled_in_production' || householdSyncStatus === 'error') && (
          <section className="rounded-xl bg-error-container/70 text-on-error-container p-space-md flex items-center justify-between gap-space-md">
            <div className="flex flex-col gap-0.5">
              <span className="font-label-md text-label-md font-bold">
                {householdSyncStatus === 'disabled_in_production'
                  ? 'Household Persistence Disabled in Production'
                  : 'Household Sync Error'}
              </span>
              <span className="font-body-sm text-body-sm">
                {householdSyncError ||
                  'Unauthenticated household persistence is disabled in production; changes remain in this browser session only.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void refreshHousehold()}
              className="px-space-md py-1.5 rounded-full bg-primary text-on-primary font-label-sm text-label-sm shrink-0"
            >
              Retry
            </button>
          </section>
        )}

        {/* Authenticated Account & Session Controls */}
        <section className="flex flex-col gap-space-sm">
          <AuthAccountPanel />
        </section>

        {/* Main Asymmetric Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          {/* Left Column (7 cols) */}
          <div className="lg:col-span-7 flex flex-col gap-space-lg min-w-0">
            {/* 1. Household Profile & Members */}
            <section className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-lg">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
                <div className="flex items-center gap-space-md min-w-0">
                  <BotanicalImage
                    src={ASSETS.livingRoom}
                    alt="Household sanctuary living room"
                    className="w-16 h-16 rounded-xl object-cover shadow-sm shrink-0"
                  />
                  <div className="flex flex-col gap-space-xs min-w-0">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                      Household Sanctuary
                    </span>
                    <h2 className="font-headline-md text-headline-md text-on-surface truncate">
                      {household.householdName}
                    </h2>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      {household.members.length} Members · {connectedCount} Active Nodes
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(household.householdName);
                    setRenaming((prev) => !prev);
                  }}
                  className="self-start sm:self-center inline-flex items-center gap-space-xs px-space-md py-space-sm rounded-full bg-surface-container text-on-surface font-label-md text-label-md hover:bg-surface-container-high transition-colors"
                >
                  <MaterialIcon name="edit" className="text-base" />
                  <span>Rename</span>
                </button>
              </div>

              {renaming && (
                <form
                  onSubmit={handleSaveRename}
                  className="flex items-center gap-space-sm bg-surface-container-low p-space-sm rounded-xl"
                >
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    placeholder="Enter household name"
                    className="flex-1 bg-surface-container-lowest rounded-lg px-space-md py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-space-md py-2 rounded-lg bg-primary-container text-on-primary font-label-md text-label-md"
                  >
                    Save
                  </button>
                </form>
              )}

              <div className="flex flex-col gap-space-sm">
                <div className="flex items-center justify-between">
                  <span className="font-label-md text-label-md text-on-surface">
                    Household Members &amp; Sensitivities
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddingMember((prev) => !prev)}
                    className="inline-flex items-center gap-1 font-label-md text-label-md text-secondary hover:text-primary transition-colors"
                  >
                    <MaterialIcon name="person_add" className="text-base" />
                    <span>{addingMember ? 'Cancel' : 'Add Member'}</span>
                  </button>
                </div>

                {addingMember && (
                  <form
                    onSubmit={(e) => void handleAddMember(e)}
                    className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-space-sm bg-surface-container-low p-space-md rounded-xl"
                  >
                    <input
                      type="text"
                      value={memberName}
                      onChange={(e) => setMemberName(e.target.value)}
                      placeholder="Name (e.g. Rohan)"
                      className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                    <select
                      value={memberRole}
                      onChange={(e) =>
                        setMemberRole(e.target.value as 'adult' | 'child' | 'older_adult')
                      }
                      className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="adult">Adult</option>
                      <option value="child">Child</option>
                      <option value="older_adult">Senior</option>
                    </select>
                    <select
                      value={memberSensitivity}
                      onChange={(e) =>
                        setMemberSensitivity(e.target.value as 'standard' | 'moderate' | 'high')
                      }
                      className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    >
                      <option value="standard">Standard</option>
                      <option value="moderate">Moderate</option>
                      <option value="high">High Sensitivity</option>
                    </select>
                    <input
                      type="text"
                      value={memberCondition}
                      onChange={(e) => setMemberCondition(e.target.value)}
                      placeholder="Sensitivity tag"
                      className="bg-surface-container-lowest rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-primary-container text-on-primary font-label-md text-label-md px-4 py-2 hover:bg-secondary transition-colors"
                    >
                      Add
                    </button>
                  </form>
                )}

                <div className="grid-auto-cards-sm gap-space-sm">
                  {household.members.map((member) => (
                    <div
                      key={member.id}
                      className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
                          {member.name.split(' (')[0]}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {member.roleLabel}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${member.name}`}
                            onClick={() => void removeHouseholdMember(member.id)}
                            className="text-outline hover:text-error"
                          >
                            <MaterialIcon name="close" className="text-sm" />
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {member.tags.map((tag) => (
                          <span
                            key={tag}
                            className={`px-space-sm py-0.5 rounded-full font-label-sm text-label-sm ${
                              tag.toLowerCase().includes('asthma')
                                ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                                : 'bg-secondary-container text-on-secondary-fixed-variant'
                            }`}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* 3. Daily Schedule Preferences */}
            <section className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
              <div className="flex items-center justify-between">
                <div className="flex flex-col gap-space-xs">
                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                    Routine Calibration
                  </span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">
                    Daily Schedule Preferences
                  </h2>
                </div>
                <MaterialIcon name="schedule" className="text-2xl text-secondary" />
              </div>

              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Aira uses these windows to pre-purify bedrooms before sleep and suggest the cleanest
                outdoor exercise slots.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-space-md">
                <div className="bg-surface-container-low rounded-xl p-space-md flex items-center justify-between gap-2">
                  <div className="flex items-center gap-space-sm min-w-0">
                    <MaterialIcon name="wb_twilight" className="text-xl text-primary shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        Wake &amp; Sleep
                      </span>
                      <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
                        {household.schedule.wakeSleep}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEditingSchedule('wakeSleep')}
                    className="text-secondary font-label-md text-label-md hover:underline shrink-0"
                  >
                    Edit
                  </button>
                </div>

                <div className="bg-surface-container-low rounded-xl p-space-md flex items-center justify-between gap-2">
                  <div className="flex items-center gap-space-sm min-w-0">
                    <MaterialIcon name="directions_car" className="text-xl text-primary shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        Commute Hours
                      </span>
                      <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
                        {household.schedule.commuteHours}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEditingSchedule('commuteHours')}
                    className="text-secondary font-label-md text-label-md hover:underline shrink-0"
                  >
                    Edit
                  </button>
                </div>

                <div className="sm:col-span-2 xl:col-span-1 bg-surface-container-low rounded-xl p-space-md flex items-center justify-between gap-2">
                  <div className="flex items-center gap-space-sm min-w-0">
                    <MaterialIcon
                      name="directions_run"
                      className="text-xl text-secondary shrink-0"
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        Preferred Exercise Window
                      </span>
                      <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
                        {household.schedule.exerciseWindow}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEditingSchedule('exerciseWindow')}
                    className="text-secondary font-label-md text-label-md hover:underline shrink-0"
                  >
                    Edit
                  </button>
                </div>
              </div>

              {editingScheduleKey && (
                <form
                  onSubmit={saveScheduleField}
                  className="flex items-center gap-space-sm bg-surface-container-low p-space-sm rounded-xl"
                >
                  <input
                    type="text"
                    value={scheduleDraft}
                    onChange={(e) => setScheduleDraft(e.target.value)}
                    className="flex-1 bg-surface-container-lowest rounded-lg px-space-md py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-space-md py-2 rounded-lg bg-primary-container text-on-primary font-label-md text-label-md"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingScheduleKey(null)}
                    className="px-space-sm py-2 text-on-surface-variant font-label-md text-label-md"
                  >
                    Cancel
                  </button>
                </form>
              )}
            </section>

            {/* 4. Budget & Equipment Preferences */}
            <section className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-lg">
              <div className="flex flex-col gap-space-xs">
                <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                  Actionability
                </span>
                <h2 className="font-headline-sm text-headline-sm text-on-surface">
                  Budget &amp; Equipment Preferences
                </h2>
              </div>

              <div className="flex flex-col gap-space-sm">
                <span className="font-label-md text-label-md text-on-surface-variant">
                  Recommendation Tier
                </span>
                <div className="inline-flex flex-wrap gap-space-sm">
                  {BUDGET_OPTIONS.map((opt) => {
                    const active = household.budgetTier === opt.tier;
                    return (
                      <button
                        key={opt.tier}
                        type="button"
                        onClick={() => handleBudgetChange(opt.tier)}
                        className={`px-space-md py-space-sm rounded-full font-label-md text-label-md transition-colors ${
                          active
                            ? 'bg-primary-container text-on-primary'
                            : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                        }`}
                      >
                        {opt.desktopLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {isLive && (
                <div className="flex flex-col gap-space-sm">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="font-label-md text-label-md text-on-surface-variant">
                      Tri-State Household &amp; Equipment Flags (Yes / No / Unknown)
                    </span>
                    <span className="font-label-sm text-label-sm text-outline">
                      Preserves explicit False vs Unknown
                    </span>
                  </div>
                  <div className="grid-auto-cards-sm gap-space-sm">
                    {TRI_STATE_FIELDS.map((item) => {
                      const val = household.triState?.[item.key] ?? null;
                      return (
                        <div
                          key={item.key}
                          className="bg-surface-container-low rounded-xl p-space-sm flex items-center justify-between gap-2"
                        >
                          <span className="font-body-sm text-body-sm font-medium text-on-surface">
                            {item.label}
                          </span>
                          <div className="inline-flex rounded-full bg-surface-container p-0.5">
                            {([
                              { label: 'Yes', target: true },
                              { label: 'No', target: false },
                              { label: '?', target: null },
                            ] as const).map((opt) => (
                              <button
                                key={opt.label}
                                type="button"
                                onClick={() => handleTriStateChange(item.key, opt.target)}
                                className={`px-2 py-0.5 rounded-full font-label-sm text-[11px] transition-colors ${
                                  val === opt.target
                                    ? 'bg-primary-container text-on-primary'
                                    : 'text-on-surface-variant hover:text-primary'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-space-sm">
                <div className="flex items-center justify-between">
                  <span className="font-label-md text-label-md text-on-surface-variant">
                    {isLive
                      ? 'Logged Indoor Observations'
                      : 'Connected Purifiers & Sensors (Sample)'}
                  </span>
                  <button
                    type="button"
                    onClick={handlePairDevice}
                    className="font-label-md text-label-md text-secondary hover:underline"
                  >
                    {isLive
                      ? 'Manage in Indoor Coach'
                      : guestZone?.isPaired
                      ? 'All Sample Nodes Paired'
                      : '+ Pair Device'}
                  </button>
                </div>

                <div className="grid-auto-cards-sm gap-space-sm">
                  <div className="bg-surface-container-low rounded-xl p-space-md flex items-center justify-between">
                    <div className="flex items-center gap-space-sm min-w-0">
                      <MaterialIcon name="mode_fan" className="text-xl text-primary" />
                      <div className="flex flex-col min-w-0">
                        <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
                          Living Room Purifier
                        </span>
                        <span className="font-label-sm text-label-sm text-secondary">
                          {purifierBoosted ? 'Boost Active' : 'Eco Active'} · {livingRoomAqi} AQI
                        </span>
                      </div>
                    </div>
                    <span className="w-2.5 h-2.5 rounded-full bg-secondary shrink-0" />
                  </div>

                  <div className="bg-surface-container-low rounded-xl p-space-md flex items-center justify-between">
                    <div className="flex items-center gap-space-sm min-w-0">
                      <MaterialIcon name="sensors" className="text-xl text-primary" />
                      <div className="flex flex-col min-w-0">
                        <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
                          Kabir’s Nursery Node
                        </span>
                        <span className="font-label-sm text-label-sm text-secondary">
                          Sample · 19 AQI
                        </span>
                      </div>
                    </div>
                    <span className="w-2.5 h-2.5 rounded-full bg-secondary shrink-0" />
                  </div>

                  {guestZone?.isPaired && (
                    <div className="bg-surface-container-low rounded-xl p-space-md flex items-center justify-between">
                      <div className="flex items-center gap-space-sm min-w-0">
                        <MaterialIcon name="sensors" className="text-xl text-primary" />
                        <div className="flex flex-col min-w-0">
                          <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
                            Guest Bedroom Node
                          </span>
                          <span className="font-label-sm text-label-sm text-secondary">
                            Estimated · {guestZone.aqi} AQI
                          </span>
                        </div>
                      </div>
                      <span className="w-2.5 h-2.5 rounded-full bg-secondary shrink-0" />
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Right Column (5 cols) */}
          <div className="lg:col-span-5 grid grid-cols-1 md:grid-cols-2 lg:flex lg:flex-col gap-space-lg min-w-0">
            {/* 2. Saved Location */}
            <section className="bg-surface-container-lowest rounded-xl overflow-hidden shadow-sm flex flex-col">
              <div className="w-full h-40 relative">
                <BotanicalImage
                  src={ASSETS.neighbourhoodMap}
                  alt={household.location}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-primary/70 via-transparent to-transparent" />
                <div className="absolute bottom-space-md left-space-md right-space-md flex items-end justify-between gap-2">
                  <div className="flex flex-col text-on-primary min-w-0">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider opacity-90">
                      Saved Location
                    </span>
                    <span className="font-headline-sm text-headline-sm truncate">
                      {household.location}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLocationDraft(household.location);
                      setEditingLocation((prev) => !prev);
                    }}
                    className="px-space-md py-space-xs rounded-full bg-surface/90 backdrop-blur-md text-primary font-label-md text-label-md hover:bg-surface transition-colors shrink-0"
                  >
                    {editingLocation ? 'Close' : 'Edit'}
                  </button>
                </div>
              </div>

              {editingLocation && (
                <form
                  onSubmit={handleApplyLocation}
                  className="p-space-md bg-surface-container-low flex flex-col gap-space-sm"
                >
                  <div className="flex items-center gap-space-sm">
                    <input
                      type="text"
                      value={locationDraft}
                      onChange={(e) => setLocationDraft(e.target.value)}
                      className="flex-1 bg-surface-container-lowest rounded-lg px-space-md py-space-sm font-body-sm text-body-sm text-on-surface focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="px-space-md py-space-sm rounded-lg bg-primary-container text-on-primary font-label-md text-label-md"
                    >
                      Apply
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {POPULAR_LOCATIONS.map((loc) => (
                      <button
                        key={loc}
                        type="button"
                        onClick={() => setLocationDraft(loc)}
                        className="px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm hover:bg-secondary-container hover:text-on-secondary-fixed-variant transition-colors"
                      >
                        {loc.split(',')[0]}
                      </button>
                    ))}
                  </div>
                </form>
              )}
            </section>

            {/* 5. Notification Settings */}
            <section className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
              <div className="flex items-center justify-between">
                <div className="flex flex-col gap-space-xs">
                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                    Alerts &amp; Digests
                  </span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">
                    Notification Settings
                  </h2>
                </div>
                <MaterialIcon name="notifications_active" className="text-2xl text-secondary" />
              </div>

              <div className="flex flex-col gap-space-sm">
                <label className="flex items-center justify-between p-space-md rounded-xl bg-surface-container-low cursor-pointer">
                  <div className="flex flex-col pr-2">
                    <span className="font-body-md text-body-md font-medium text-on-surface">
                      High-AQI Spike Alerts
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      Notify when outdoor PM2.5 exceeds 90
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={household.notifications.highAqiSpikeAlerts}
                    onChange={() => toggleNotification('highAqiSpikeAlerts')}
                    className="sr-only peer"
                  />
                  <div className="shrink-0 w-11 h-6 bg-surface-variant rounded-full peer peer-checked:bg-primary-container relative transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-surface-container-lowest after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                </label>

                <label className="flex items-center justify-between p-space-md rounded-xl bg-surface-container-low cursor-pointer">
                  <div className="flex flex-col pr-2">
                    <span className="font-body-md text-body-md font-medium text-on-surface">
                      Cleanest Window Reminders
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      Best 60-min slot for ventilation or walks
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={household.notifications.cleanestWindowReminders}
                    onChange={() => toggleNotification('cleanestWindowReminders')}
                    className="sr-only peer"
                  />
                  <div className="shrink-0 w-11 h-6 bg-surface-variant rounded-full peer peer-checked:bg-primary-container relative transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-surface-container-lowest after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                </label>

                <label className="flex items-center justify-between p-space-md rounded-xl bg-surface-container-low cursor-pointer">
                  <div className="flex flex-col pr-2">
                    <span className="font-body-md text-body-md font-medium text-on-surface">
                      Weekly Impact Summary
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      Sunday morning clean-air receipt
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={household.notifications.weeklyImpactSummary}
                    onChange={() => toggleNotification('weeklyImpactSummary')}
                    className="sr-only peer"
                  />
                  <div className="shrink-0 w-11 h-6 bg-surface-variant rounded-full peer peer-checked:bg-primary-container relative transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-surface-container-lowest after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                </label>
              </div>
            </section>

            {/* 6. Data Mode, Backend Connection & Information Freshness */}
            <section className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
              <div className="flex items-center justify-between">
                <div className="flex flex-col gap-space-xs">
                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                    Backend &amp; Telemetry
                  </span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">
                    Data Mode &amp; Sources
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSyncSources()}
                  className="inline-flex items-center gap-1 font-label-md text-label-md text-secondary hover:text-primary transition-colors"
                >
                  <MaterialIcon name="sync" className={`text-base ${syncing ? 'animate-spin' : ''}`} />
                  <span>Sync Now</span>
                </button>
              </div>

              <div className="flex items-center justify-between p-space-sm rounded-xl bg-surface-container-low gap-2">
                <div className="flex flex-col min-w-0">
                  <span className="font-label-md text-label-md text-on-surface">Data Source Mode</span>
                  <span className="font-label-sm text-label-sm text-on-surface-variant truncate">
                    {isLive ? apiBaseUrl : 'Built-in sample fixtures'}
                  </span>
                </div>
                <div className="inline-flex p-0.5 rounded-full bg-surface-container shrink-0">
                  <button
                    type="button"
                    onClick={() => setDataMode('live')}
                    className={`px-3 py-1 rounded-full font-label-sm text-label-sm ${
                      isLive ? 'bg-primary-container text-on-primary' : 'text-on-surface-variant'
                    }`}
                  >
                    Live API
                  </button>
                  <button
                    type="button"
                    onClick={() => setDataMode('demo')}
                    className={`px-3 py-1 rounded-full font-label-sm text-label-sm ${
                      !isLive
                        ? 'bg-secondary-container text-on-secondary-fixed-variant'
                        : 'text-on-surface-variant'
                    }`}
                  >
                    Demo
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-space-sm">
                <div className="flex items-center justify-between p-space-md rounded-xl bg-surface-container-low">
                  <div className="flex items-center gap-space-sm">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isLive && envStatus === 'error' ? 'bg-error' : 'bg-secondary'
                      }`}
                    />
                    <div className="flex flex-col">
                      <span className="font-body-md text-body-md font-medium text-on-surface">
                        {isLive
                          ? liveEnv?.groundStation.sourceAttribution || 'CPCB / OpenAQ Ground Feed'
                          : 'CPCB / OpenAQ (Sample)'}
                      </span>
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        {isLive
                          ? `Ground: ${liveEnv?.groundStation.status ?? envStatus} · Forecast: ${liveEnv?.forecastContext.status ?? envStatus}`
                          : lastSyncedLabel}
                      </span>
                    </div>
                  </div>
                  <span className="px-space-sm py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm">
                    {isLive
                      ? liveEnv?.indianNaqi.status === 'valid'
                        ? 'NAQI Valid'
                        : liveEnv?.indianNaqi.status ?? envStatus
                      : 'Demo Verified'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-space-md rounded-xl bg-surface-container-low">
                  <div className="flex items-center gap-space-sm">
                    <span className="w-2 h-2 rounded-full bg-secondary animate-pulse" />
                    <div className="flex flex-col">
                      <span className="font-body-md text-body-md font-medium text-on-surface">
                        {isLive ? 'Household Backend Sync' : 'Indoor Sensor Network'}
                      </span>
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        {isLive
                          ? `Status: ${householdSyncStatus} · ${indoorZones.length} logged room readings`
                          : `Sample · ${connectedCount} Nodes Active`}
                      </span>
                    </div>
                  </div>
                  <span className="px-space-sm py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm">
                    {isLive ? (backendHousehold ? 'Persisted' : 'Draft') : 'Simulated'}
                  </span>
                </div>
              </div>

              {isLive && backendHousehold && (
                <div className="p-space-sm rounded-xl bg-surface-container-low font-label-sm text-label-sm text-on-surface-variant flex flex-col gap-1">
                  <span>{backendHousehold.ownership_notice}</span>
                  <span>{backendHousehold.privacy_notice}</span>
                </div>
              )}
            </section>

            {/* 7. Privacy & Community-Sharing Controls */}
            <section className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
              <div className="flex items-center justify-between">
                <div className="flex flex-col gap-space-xs">
                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
                    Trust &amp; Governance
                  </span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">
                    Privacy &amp; Community
                  </h2>
                </div>
                <MaterialIcon name="verified_user" className="text-2xl text-secondary" />
              </div>

              <label className="flex items-center justify-between p-space-md rounded-xl bg-surface-container-low cursor-pointer">
                <div className="flex flex-col pr-space-sm">
                  <span className="font-body-md text-body-md font-medium text-on-surface">
                    Neighbourhood Circle Aggregate
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant">
                    Share anonymous outdoor-to-indoor air trends with {household.location.split(',')[0]}{' '}
                    households
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={household.shareAggregateCircle}
                  onChange={() =>
                    updateHousehold((prev) => ({
                      ...prev,
                      shareAggregateCircle: !prev.shareAggregateCircle,
                    }))
                  }
                  className="sr-only peer"
                />
                <div className="shrink-0 w-11 h-6 bg-surface-variant rounded-full peer peer-checked:bg-primary-container relative transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-surface-container-lowest after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
              </label>
            </section>

            {/* 8. Revisit Household Onboarding Card */}
            <section className="bg-primary-container text-on-primary rounded-xl p-space-lg shadow-md flex flex-col gap-space-md relative overflow-hidden">
              <div className="flex flex-col gap-space-xs relative z-10">
                <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary-fixed-dim">
                  Setup Wizard
                </span>
                <h2 className="font-headline-sm text-headline-sm text-on-primary">
                  Revisit Household Onboarding
                </h2>
                <p className="font-body-sm text-body-sm text-primary-fixed">
                  Moved to a new home, welcomed a new family member, or added purifiers? Re-run the
                  guided setup anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('onboarding')}
                className="relative z-10 inline-flex items-center justify-center gap-space-sm px-space-lg py-space-sm rounded-full bg-surface-container-lowest text-primary font-label-md text-label-md hover:bg-primary-fixed transition-colors"
              >
                <span>Edit Onboarding Preferences</span>
                <MaterialIcon name="arrow_forward" className="text-lg" />
              </button>
            </section>
          </div>
        </div>
      </div>

      {/* ==================== MOBILE VIEW (< md) ==================== */}
      <div className="md:hidden flex flex-col w-full pb-10">
        {/* Top Action & Title Bar */}
        <div className="px-margin pt-4 pb-2 flex items-center justify-between">
          <div className="flex flex-col min-w-0">
            <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider font-semibold">
              Settings &amp; Preferences
            </span>
            <h1 className="font-headline-lg-mobile text-headline-lg-mobile text-primary tracking-tight font-bold truncate">
              Sanctuary Profile
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void handleSaveAll()}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-primary-container text-on-primary shadow-sm active:scale-95 transition-all"
          >
            <MaterialIcon name="check" className="text-[16px]" />
            <span className="font-label-md text-label-md">Save</span>
          </button>
        </div>

        <div className="flex flex-col px-margin gap-space-lg mt-2">
          <AuthAccountPanel compact />

          {/* 1. Household Sanctuary Card */}
          <div className="relative overflow-hidden rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
            <div className="absolute -right-12 -top-12 w-36 h-36 rounded-full bg-secondary-fixed/40 blur-2xl pointer-events-none" />
            <div className="flex items-start justify-between gap-space-sm mb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-11 h-11 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shadow-inner shrink-0">
                  <MaterialIcon name="cottage" className="text-[24px]" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-headline-sm text-headline-sm text-primary leading-snug truncate">
                    {household.householdName}
                  </h2>
                  <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                    {household.location}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Edit household name"
                onClick={() => {
                  setNameDraft(household.householdName);
                  setRenaming((prev) => !prev);
                }}
                className="w-8 h-8 rounded-full bg-surface-container-low text-secondary flex items-center justify-center hover:bg-surface-container transition-colors shrink-0"
              >
                <MaterialIcon name="edit" className="text-[18px]" />
              </button>
            </div>

            {renaming && (
              <form onSubmit={handleSaveRename} className="flex items-center gap-2 mb-3">
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="flex-1 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-lg bg-primary-container text-on-primary font-label-sm text-label-sm"
                >
                  Save
                </button>
              </form>
            )}

            <div className="flex items-center gap-2 flex-wrap mb-3.5">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container-low text-on-surface font-label-sm text-label-sm">
                <MaterialIcon name="family_restroom" className="text-[15px] text-secondary" />
                {household.members.length} Members
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container-low text-on-surface font-label-sm text-label-sm">
                <MaterialIcon name="mode_fan" className="text-[15px] text-secondary" />
                {connectedCount} Active Nodes
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary-container/60 text-on-secondary-fixed-variant font-label-sm text-label-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                Sanctuary Guard: Active
              </span>
            </div>

            <div className="relative rounded-lg overflow-hidden h-28 w-full bg-surface-container">
              <BotanicalImage
                src={ASSETS.neighbourhoodMap}
                alt={household.location}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-primary/80 via-primary/30 to-transparent flex items-end p-2.5">
                <div className="flex items-center justify-between w-full text-on-primary gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setLocationDraft(household.location);
                      setEditingLocation((prev) => !prev);
                    }}
                    className="flex items-center gap-1.5 min-w-0 text-left"
                  >
                    <MaterialIcon
                      name="my_location"
                      className="text-[18px] text-secondary-fixed shrink-0"
                    />
                    <span className="font-label-md text-label-md font-medium text-white truncate">
                      {household.location}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-surface-container-lowest/90 backdrop-blur-sm text-on-surface shadow-sm shrink-0">
                    <span className="w-2 h-2 rounded-full bg-tertiary-fixed-dim" />
                    <span className="font-label-sm text-label-sm font-semibold">
                      Demo {station.aqi}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {editingLocation && (
              <form onSubmit={handleApplyLocation} className="mt-3 flex items-center gap-2">
                <input
                  type="text"
                  value={locationDraft}
                  onChange={(e) => setLocationDraft(e.target.value)}
                  className="flex-1 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-lg bg-primary-container text-on-primary font-label-sm text-label-sm"
                >
                  Apply
                </button>
              </form>
            )}
          </div>

          {/* 2. Member Sensitivities */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MaterialIcon name="ecg_heart" className="text-secondary text-[20px]" />
                <h2 className="font-headline-sm text-headline-sm text-primary">
                  Member Sensitivities
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAddingMember((prev) => !prev)}
                className="inline-flex items-center gap-1 font-label-md text-label-md text-secondary hover:text-primary transition-colors"
              >
                <MaterialIcon name="person_add" className="text-[16px]" />
                <span>{addingMember ? 'Cancel' : 'Add Member'}</span>
              </button>
            </div>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              Aira customizes ventilation windows and filtration cycles to household health
              profiles.
            </p>

            {addingMember && (
              <form
                onSubmit={(e) => void handleAddMember(e)}
                className="rounded-xl bg-surface-container-lowest p-3 shadow-sm flex flex-col gap-2"
              >
                <input
                  type="text"
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  placeholder="Member name"
                  className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                />
                <div className="flex gap-2">
                  <select
                    value={memberRole}
                    onChange={(e) =>
                      setMemberRole(e.target.value as 'adult' | 'child' | 'older_adult')
                    }
                    className="flex-1 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                  >
                    <option value="adult">Adult</option>
                    <option value="child">Child</option>
                    <option value="older_adult">Senior</option>
                  </select>
                  <input
                    type="text"
                    value={memberCondition}
                    onChange={(e) => setMemberCondition(e.target.value)}
                    placeholder="Sensitivity"
                    className="flex-1 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md"
                >
                  Save Member
                </button>
              </form>
            )}

            <div className="flex gap-3 overflow-x-auto pb-1 pt-1 -mx-margin px-margin scrollbar-none snap-x">
              {household.members.map((member) => (
                <div
                  key={member.id}
                  className="snap-start shrink-0 w-64 p-3.5 rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2.5 mb-2.5">
                      <div className="w-9 h-9 rounded-full bg-surface-container-high flex items-center justify-center text-primary font-bold">
                        <MaterialIcon name={member.iconName} className="text-[20px]" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-headline-sm text-headline-sm text-on-surface truncate">
                          {member.name.split(' (')[0]}
                        </h3>
                        <span className="font-label-sm text-label-sm text-on-surface-variant">
                          {member.roleLabel}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {member.tags.map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-md bg-surface-container-low text-secondary font-label-sm text-label-sm"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="pt-3 mt-3 flex items-center justify-between text-on-surface-variant">
                    <span className="font-label-sm text-label-sm text-secondary">
                      {member.sensitivityLevel}
                    </span>
                    <MaterialIcon name="tune" className="text-[16px]" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Daily Routine Windows */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MaterialIcon name="schedule" className="text-secondary text-[20px]" />
                <h2 className="font-headline-sm text-headline-sm text-primary">
                  Daily Routine Windows
                </h2>
              </div>
              <span className="font-label-sm text-label-sm text-secondary">Automated Sync</span>
            </div>

            <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between py-1.5 gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-secondary shrink-0">
                    <MaterialIcon name="bedtime" className="text-[20px]" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-label-md text-label-md text-on-surface">
                      Wake &amp; Sleep Hours
                    </p>
                    <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                      {household.schedule.wakeSleep}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => startEditingSchedule('wakeSleep')}
                  className="px-3 py-1 rounded-full bg-surface-container-low text-secondary font-label-md text-label-md shrink-0"
                >
                  Edit
                </button>
              </div>

              <div className="h-[1px] w-full bg-surface-container" />

              <div className="flex items-center justify-between py-1.5 gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-secondary shrink-0">
                    <MaterialIcon name="commute" className="text-[20px]" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-label-md text-label-md text-on-surface">
                      Daily Commute Transit
                    </p>
                    <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                      {household.schedule.commuteHours}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => startEditingSchedule('commuteHours')}
                  className="px-3 py-1 rounded-full bg-surface-container-low text-secondary font-label-md text-label-md shrink-0"
                >
                  Edit
                </button>
              </div>

              <div className="h-[1px] w-full bg-surface-container" />

              <div className="flex items-center justify-between py-1.5 gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-secondary shrink-0">
                    <MaterialIcon name="fitness_center" className="text-[20px]" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-label-md text-label-md text-on-surface">
                      Outdoor Exercise Window
                    </p>
                    <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                      {household.schedule.exerciseWindow}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => startEditingSchedule('exerciseWindow')}
                  className="px-3 py-1 rounded-full bg-surface-container-low text-secondary font-label-md text-label-md shrink-0"
                >
                  Edit
                </button>
              </div>

              {editingScheduleKey && (
                <form onSubmit={saveScheduleField} className="flex items-center gap-2 pt-2">
                  <input
                    type="text"
                    value={scheduleDraft}
                    onChange={(e) => setScheduleDraft(e.target.value)}
                    className="flex-1 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-primary-container text-on-primary font-label-sm text-label-sm"
                  >
                    Apply
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* 4. Budget & Equipment */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <MaterialIcon name="nest_multi_room" className="text-secondary text-[20px]" />
              <h2 className="font-headline-sm text-headline-sm text-primary">
                Budget &amp; Equipment
              </h2>
            </div>

            <div className="p-1 rounded-xl bg-surface-container-high flex items-center gap-1 text-center">
              {BUDGET_OPTIONS.map((opt) => {
                const active = household.budgetTier === opt.tier;
                return (
                  <button
                    key={opt.tier}
                    type="button"
                    onClick={() => handleBudgetChange(opt.tier)}
                    className={`flex-1 py-1.5 rounded-lg font-label-sm text-label-sm transition-all ${
                      active
                        ? 'bg-surface-container-lowest text-primary font-semibold shadow-sm'
                        : 'text-on-surface-variant'
                    }`}
                  >
                    {opt.mobileLabel}
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider font-semibold">
                  Active Sanctuary Hardware
                </span>
                <button
                  type="button"
                  onClick={handlePairDevice}
                  className="inline-flex items-center gap-1 font-label-sm text-label-sm text-secondary hover:underline"
                >
                  <MaterialIcon name="add_circle" className="text-[14px]" />
                  {guestZone?.isPaired ? '3 Nodes Paired' : 'Pair Device'}
                </button>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-container-low">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-secondary-fixed/50 flex items-center justify-center text-secondary">
                    <MaterialIcon name="mode_fan" className="text-[18px]" />
                  </div>
                  <div>
                    <p className="font-label-md text-label-md text-on-surface">
                      Living Room Purifier
                    </p>
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        {purifierBoosted ? 'Boost Mode' : 'Eco Mode'} · AQI {livingRoomAqi}
                      </span>
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-surface-container text-secondary font-label-sm text-label-sm font-medium">
                  Sample
                </span>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-lg bg-surface-container-low">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-secondary-fixed/50 flex items-center justify-center text-secondary">
                    <MaterialIcon name="sensors" className="text-[18px]" />
                  </div>
                  <div>
                    <p className="font-label-md text-label-md text-on-surface">
                      Kabir&apos;s Nursery Node
                    </p>
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                      <span className="font-label-sm text-label-sm text-on-surface-variant">
                        Sample node · AQI 19
                      </span>
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-surface-container text-secondary font-label-sm text-label-sm font-medium">
                  Optimal
                </span>
              </div>
            </div>
          </div>

          {/* 5. Alerts & Intelligence */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <MaterialIcon name="notifications_active" className="text-secondary text-[20px]" />
              <h2 className="font-headline-sm text-headline-sm text-primary">
                Alerts &amp; Intelligence
              </h2>
            </div>

            <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-label-md text-label-md text-on-surface">
                      High-AQI Spike Alerts
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-tertiary-fixed text-on-tertiary-fixed font-label-sm text-[10px] uppercase font-bold">
                      Health
                    </span>
                  </div>
                  <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                    Notify instantly when outdoor PM2.5 exceeds 90 µg/m³
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={household.notifications.highAqiSpikeAlerts}
                    onChange={() => toggleNotification('highAqiSpikeAlerts')}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-surface-container-highest rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary-container" />
                </label>
              </div>

              <div className="h-[1px] w-full bg-surface-container" />

              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <span className="font-label-md text-label-md text-on-surface">
                    Cleanest Window Reminders
                  </span>
                  <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                    Prompt 15m ahead of the day&apos;s optimal 60-min air window
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={household.notifications.cleanestWindowReminders}
                    onChange={() => toggleNotification('cleanestWindowReminders')}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-surface-container-highest rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary-container" />
                </label>
              </div>

              <div className="h-[1px] w-full bg-surface-container" />

              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <span className="font-label-md text-label-md text-on-surface">
                    Weekly Impact Summary
                  </span>
                  <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                    Sunday morning clean air receipt &amp; shifted hours
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={household.notifications.weeklyImpactSummary}
                    onChange={() => toggleNotification('weeklyImpactSummary')}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-surface-container-highest rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary-container" />
                </label>
              </div>
            </div>
          </div>

          {/* 6. Trust & Privacy Shield */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MaterialIcon name="verified_user" className="text-secondary text-[20px]" />
                <h2 className="font-headline-sm text-headline-sm text-primary">
                  Trust &amp; Privacy Shield
                </h2>
              </div>
              <button
                type="button"
                onClick={handleSyncSources}
                className="font-label-sm text-label-sm text-secondary flex items-center gap-1"
              >
                <MaterialIcon name="sync" className={`text-[15px] ${syncing ? 'animate-spin' : ''}`} />
                Sync
              </button>
            </div>

            <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm flex flex-col gap-3.5">
              <div className="flex items-center justify-between py-1">
                <div className="flex items-center gap-2">
                  <MaterialIcon name="cloud_sync" className="text-[18px] text-secondary" />
                  <div>
                    <p className="font-label-md text-label-md text-on-surface">
                      CPCB &amp; OpenAQ (Sample Feed)
                    </p>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">
                      {lastSyncedLabel} · {household.location.split(',')[0]}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 font-label-sm text-label-sm text-secondary bg-surface-container-low px-2 py-0.5 rounded-full">
                  <span className="w-1.5 h-1.5 rounded-full bg-secondary" /> Demo
                </span>
              </div>

              <div className="h-[1px] w-full bg-surface-container" />

              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-label-md text-label-md text-on-surface">
                      Neighbourhood Circle Aggregate
                    </span>
                    <MaterialIcon name="lock" className="text-[16px] text-secondary" />
                  </div>
                  <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                    Contribute anonymized outdoor-to-indoor trends to your neighbourhood circle.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={household.shareAggregateCircle}
                    onChange={() =>
                      updateHousehold((prev) => ({
                        ...prev,
                        shareAggregateCircle: !prev.shareAggregateCircle,
                      }))
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-surface-container-highest rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary-container" />
                </label>
              </div>
            </div>
          </div>

          {/* 7. Reconfigure Sanctuary / Onboarding */}
          <button
            type="button"
            onClick={() => navigate('onboarding')}
            className="w-full text-left block p-4 rounded-xl bg-primary text-on-primary shadow-sm hover:opacity-95 transition-opacity"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-secondary flex items-center justify-center shrink-0 text-on-secondary">
                <MaterialIcon name="home_health" className="text-[20px]" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-headline-sm text-headline-sm text-white mb-1">
                  Reconfigure Sanctuary
                </h3>
                <p className="font-body-sm text-body-sm text-on-primary-container leading-relaxed">
                  Moved to a new apartment or welcomed a new family member? Retake the guided
                  onboarding flow anytime.
                </p>
                <div className="mt-3 inline-flex items-center gap-1.5 text-secondary-fixed font-label-md text-label-md">
                  <span>Edit Onboarding Preferences</span>
                  <MaterialIcon name="arrow_forward" className="text-[16px]" />
                </div>
              </div>
            </div>
          </button>
        </div>
      </div>
    </>
  );
};
