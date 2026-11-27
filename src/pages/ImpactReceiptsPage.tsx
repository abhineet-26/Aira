import React, { useMemo, useState } from 'react';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import {
  ASSETS,
  INITIAL_IMPACT_RECEIPTS,
  INITIAL_WEEKLY_RHYTHM,
} from '../data/mockData';
import { ImpactReceiptItem, WeeklyRhythmBar } from '../types/aira';

type ReceiptFilter = 'all' | 'today' | 'week';

export const ImpactReceiptsPage: React.FC = () => {
  const { completedPriorityIds, indoorActions, household } = useAira();

  const [filter, setFilter] = useState<ReceiptFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [selectedDay, setSelectedDay] = useState<WeeklyRhythmBar>(
    INITIAL_WEEKLY_RHYTHM[INITIAL_WEEKLY_RHYTHM.length - 1]
  );

  const extraCompleted =
    completedPriorityIds.length + indoorActions.filter((action) => action.done).length;
  const totalCompletedActions = 6 + extraCompleted;
  const todayCompletedCount = 2 + extraCompleted;

  const filteredReceipts = useMemo(() => {
    if (filter === 'all') return INITIAL_IMPACT_RECEIPTS;
    return INITIAL_IMPACT_RECEIPTS.filter((item) => item.period === filter);
  }, [filter]);

  const todayCount = INITIAL_IMPACT_RECEIPTS.filter((r) => r.period === 'today').length;
  const weekCount = INITIAL_IMPACT_RECEIPTS.filter((r) => r.period === 'week').length;

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const badgeStyle = (tone: ImpactReceiptItem['badgeTone']) => {
    if (tone === 'estimate') {
      return 'bg-secondary-fixed text-on-secondary-fixed-variant';
    }
    return 'bg-surface-container text-on-surface-variant';
  };

  return (
    <div className="flex flex-col w-full gap-space-lg lg:gap-space-xl px-margin lg:px-0 pt-space-sm lg:pt-space-md pb-space-xl">
      {/* Top Editorial Summary & Botanical Visual */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between bg-surface-container-lowest rounded-xl p-space-md lg:p-space-lg shadow-sm relative overflow-hidden">
          <div className="absolute -right-12 -top-12 w-48 h-48 rounded-full bg-secondary-container/30 blur-2xl pointer-events-none" />
          <div className="flex flex-col gap-space-sm relative z-10">
            <div className="flex flex-wrap items-center gap-space-sm">
              <span className="px-space-sm py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm uppercase tracking-wider">
                Impact Receipts
              </span>
              <span className="font-label-sm text-label-sm text-on-surface-variant">
                Oct 14 – Oct 20 · {household.cityShort}
              </span>
            </div>
            <h1 className="font-headline-lg-mobile lg:font-headline-lg lg:text-headline-lg text-headline-lg-mobile text-primary mt-space-xs">
              Your Clean-Air Ledger
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant max-w-xl">
              A transparent record of the mindful adjustments your household made this week. Every
              receipt documents what you shifted and how estimates are calculated.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-space-md mt-space-lg pt-space-md relative z-10">
            <div className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase">
                Completed Actions
              </span>
              <div className="flex items-baseline gap-space-xs">
                <span className="font-stat-display text-stat-display text-primary">
                  {totalCompletedActions}
                </span>
                <span className="font-body-sm text-body-sm text-secondary font-medium">
                  {todayCompletedCount} today
                </span>
              </div>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                Across home &amp; commute
              </span>
            </div>

            <div className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase">
                  Avoided Emissions
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed-variant font-label-sm text-label-sm">
                  Estimate
                </span>
              </div>
              <div className="flex items-baseline gap-space-xs">
                <span className="font-stat-display text-stat-display text-primary">~2.4</span>
                <span className="font-body-sm text-body-sm text-on-surface-variant font-medium">
                  kg CO₂e
                </span>
              </div>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                From 2 metro commutes
              </span>
            </div>

            <div className="bg-surface-container-low rounded-xl p-space-md flex flex-col gap-space-xs">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase">
                Time Shifted
              </span>
              <div className="flex items-baseline gap-space-xs">
                <span className="font-stat-display text-stat-display text-primary">4.5</span>
                <span className="font-body-sm text-body-sm text-secondary font-medium">hrs</span>
              </div>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                To cleaner afternoon windows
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
                Routine Consistency
              </span>
            </div>
            <p className="font-headline-sm text-headline-sm text-on-primary">
              “Small, steady shifts in when you ventilate and how you travel add up to calmer days.”
            </p>
            <span className="font-body-sm text-body-sm text-primary-fixed-dim">
              4 sustainable alternatives adopted this week
            </span>
          </div>
        </div>
      </section>

      {/* Weekly Progress Visualization & Sustainable Alternatives */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
        <div className="lg:col-span-8 bg-surface-container-lowest rounded-xl p-space-md lg:p-space-lg shadow-sm flex flex-col gap-space-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm">
            <div>
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                Weekly Rhythm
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

              <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="34">
                2h
              </text>
              <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="84">
                1h
              </text>
              <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="134">
                0.5h
              </text>
              <text className="fill-on-surface-variant text-[11px] font-label-sm" x="10" y="178">
                0
              </text>

              {INITIAL_WEEKLY_RHYTHM.map((bar, index) => {
                const baseX = 68 + index * 87;
                const isSelected = selectedDay.day === bar.day;
                const actionY = 175 - bar.actionsHeight;
                const hoursY = 175 - bar.hoursHeight;
                return (
                  <g
                    key={bar.day}
                    className="group cursor-pointer"
                    onClick={() => setSelectedDay(bar)}
                    role="button"
                    tabIndex={0}
                    aria-label={`${bar.day}: ${bar.actionsCount} actions, ${bar.hoursShifted} hours shifted`}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedDay(bar);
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

          <div className="flex flex-wrap items-center justify-between gap-space-sm rounded-xl bg-surface-container-low px-space-md py-space-sm">
            <div className="flex items-center gap-space-sm">
              <MaterialIcon name="insights" className="text-lg text-secondary" />
              <span className="font-body-sm text-body-sm font-medium text-primary">
                {selectedDay.day} Summary
              </span>
            </div>
            <span className="font-label-sm text-label-sm text-on-surface-variant">
              {selectedDay.actionsCount} completed{' '}
              {selectedDay.actionsCount === 1 ? 'action' : 'actions'} · {selectedDay.hoursShifted}{' '}
              hrs shifted to cleaner windows
            </span>
          </div>
        </div>

        {/* Sustainable Alternatives Adopted */}
        <div className="lg:col-span-4 bg-surface-container-low rounded-xl p-space-md lg:p-space-lg shadow-sm flex flex-col gap-space-md">
          <div>
            <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
              Habits Adopted
            </span>
            <h2 className="font-headline-sm text-headline-sm text-primary">
              Sustainable Alternatives
            </h2>
          </div>

          <div className="flex flex-col gap-space-sm">
            <div className="bg-surface-container-lowest rounded-xl p-space-md flex items-center gap-space-md">
              <div className="w-10 h-10 rounded-full bg-secondary-container text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
                <MaterialIcon name="mop" className="text-xl" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-body-md text-body-md font-medium text-on-surface truncate">
                  Wet Mopping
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
                  Metro Commute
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
                  Afternoon Ventilation
                </p>
                <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                  Shifted from 8 AM peak · 4x
                </p>
              </div>
            </div>
          </div>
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
              aria-selected={filter === 'all'}
              onClick={() => setFilter('all')}
              className={`px-space-md py-1.5 rounded-full font-label-md text-label-md transition-all ${
                filter === 'all'
                  ? 'bg-primary-container text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              All ({INITIAL_IMPACT_RECEIPTS.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'today'}
              onClick={() => setFilter('today')}
              className={`px-space-md py-1.5 rounded-full font-label-md text-label-md transition-all ${
                filter === 'today'
                  ? 'bg-primary-container text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Today ({todayCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'week'}
              onClick={() => setFilter('week')}
              className={`px-space-md py-1.5 rounded-full font-label-md text-label-md transition-all ${
                filter === 'week'
                  ? 'bg-primary-container text-on-primary'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Earlier This Week ({weekCount})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
          {filteredReceipts.map((receipt) => {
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
                        {receipt.timestampLabel}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`px-space-sm py-0.5 rounded-full font-label-sm text-label-sm shrink-0 ${badgeStyle(
                      receipt.badgeTone
                    )}`}
                  >
                    {receipt.badgeLabel}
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
                  <span>View calculation &amp; assumptions</span>
                  <MaterialIcon
                    name="expand_more"
                    className={`text-lg transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isOpen && (
                  <div className="bg-surface-container rounded-lg p-space-md text-on-surface-variant font-body-sm text-body-sm">
                    <p className="font-medium text-on-surface mb-1">{receipt.basisTitle}</p>
                    <p>{receipt.basisDetail}</p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* Calm Transparency Footer Note */}
      <section className="bg-surface-container-low rounded-xl p-space-md flex items-start sm:items-center gap-space-md">
        <MaterialIcon name="info" className="text-secondary text-xl shrink-0 mt-0.5 sm:mt-0" />
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          Impact Receipts track your household’s completed routines and estimated emissions avoided.
          Individual actions support personal comfort and sustainable habits, though they do not
          directly alter neighborhood-wide AQI readings.
        </p>
      </section>
    </div>
  );
};
