import React from 'react';
import { BotanicalImage } from '../components/common/BotanicalImage';
import { MaterialIcon } from '../components/common/MaterialIcon';
import { useAira } from '../context/AiraContext';
import { ASSETS } from '../data/mockData';
import { CommunityChallenge } from '../types/aira';

export const NeighbourhoodCirclePage: React.FC = () => {
  const {
    dataMode,
    household,
    challenges,
    toggleChallengeJoin,
    activities,
    toggleActivityPledge,
  } = useAira();

  const joinedCount = challenges.filter((c) => c.joined).length;
  const activeHomes = 141 + joinedCount;

  const challengeIconStyle = (tone: CommunityChallenge['tone']) => {
    if (tone === 'tertiary') return 'bg-tertiary-fixed text-on-tertiary-fixed-variant';
    if (tone === 'primary') return 'bg-primary-fixed text-on-primary-fixed-variant';
    return 'bg-secondary-container text-on-secondary-fixed-variant';
  };

  const challengeBadgeStyle = (tone: CommunityChallenge['tone']) => {
    if (tone === 'tertiary') return 'bg-tertiary-fixed/70 text-on-tertiary-fixed-variant';
    if (tone === 'primary') return 'bg-primary-fixed/70 text-on-primary-fixed-variant';
    return 'bg-secondary-container/70 text-on-secondary-fixed-variant';
  };

  return (
    <>
      {/* ==================== DESKTOP VIEW (md+) ==================== */}
      <div className="hidden md:flex flex-col w-full min-w-0 pt-space-md pb-space-xl">
        <section className="relative w-full rounded-xl overflow-hidden shadow-md bg-primary-container">
          <BotanicalImage
            src={ASSETS.neighbourhoodMap}
            alt="Lush green neighbourhood canopy in Indiranagar"
            className="absolute inset-0 w-full h-full object-cover opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-primary-container via-primary-container/85 to-primary-container/40" />
          <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-space-lg p-space-lg lg:p-space-xl">
            <div className="flex flex-col gap-space-md max-w-2xl">
              <div className="inline-flex items-center gap-space-xs self-start px-space-md py-1.5 rounded-full bg-surface-container-lowest/15 backdrop-blur-md text-primary-fixed font-label-sm text-label-sm">
                <MaterialIcon name="verified_user" className="text-base" filled />
                <span>
                  Sample / Demo Simulation ·{' '}
                  {dataMode === 'live'
                    ? household.shareAggregateCircle
                      ? 'Aggregate Opt-In Saved on Profile'
                      : 'Aggregate Sharing Opted Out'
                    : 'Aggregate data only'}
                </span>
              </div>
              <div className="flex flex-col gap-space-xs">
                <span className="font-label-md text-label-md text-secondary-fixed uppercase tracking-wider">
                  Indiranagar Collective · Week 42
                </span>
                <h1 className="font-headline-lg text-headline-lg text-on-primary">
                  Breathe together, without sharing your routine.
                </h1>
                <p className="font-body-md text-body-md text-primary-fixed/90">
                  Every clean commute, idle-free school drop-off, and ventilated kitchen adds up to
                  measurable neighbourhood air relief—tracked strictly in anonymous community
                  totals.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-space-md shrink-0 bg-surface-container-lowest/10 backdrop-blur-md rounded-xl p-space-md text-on-primary">
              <div className="w-12 h-12 rounded-full bg-secondary-container text-on-secondary-fixed flex items-center justify-center shrink-0">
                <MaterialIcon name="eco" className="text-2xl" filled />
              </div>
              <div className="flex flex-col">
                <span className="font-label-sm text-label-sm text-primary-fixed">
                  Neighbourhood Status
                </span>
                <span className="font-headline-sm text-headline-sm text-on-primary">
                  {activeHomes} Households Active
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Overlapping 3 KPI Cards */}
        <section className="grid-auto-cards-sm gap-gutter-md -mt-6 px-space-md lg:px-space-lg relative z-20">
          <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex items-center justify-between gap-space-md">
            <div className="flex flex-col gap-space-xs min-w-0">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                Participating Homes
              </span>
              <span className="font-stat-display text-stat-display text-primary">{activeHomes}</span>
              <span className="font-body-sm text-body-sm text-secondary font-medium">
                +18 homes joined this week
              </span>
            </div>
            <div className="w-12 h-12 rounded-xl bg-secondary-container/60 text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
              <MaterialIcon name="cottage" className="text-2xl" />
            </div>
          </div>

          <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex items-center justify-between gap-space-md">
            <div className="flex flex-col gap-space-xs min-w-0">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                Clean Commute Logged
              </span>
              <span className="font-stat-display text-stat-display text-primary">
                3,420{' '}
                <span className="font-headline-sm text-headline-sm text-on-surface-variant">
                  km
                </span>
              </span>
              <span className="font-body-sm text-body-sm text-secondary font-medium">
                78% of weekly 4,400 km goal
              </span>
            </div>
            <div className="w-12 h-12 rounded-xl bg-secondary-container/60 text-on-secondary-fixed-variant flex items-center justify-center shrink-0">
              <MaterialIcon name="directions_bike" className="text-2xl" />
            </div>
          </div>

          <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex items-center justify-between gap-space-md">
            <div className="flex flex-col gap-space-xs min-w-0">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                Est. PM2.5 Avoided
              </span>
              <span className="font-stat-display text-stat-display text-primary">
                18.4{' '}
                <span className="font-headline-sm text-headline-sm text-on-surface-variant">
                  kg
                </span>
              </span>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                Collective estimate (sample)
              </span>
            </div>
            <div className="w-12 h-12 rounded-xl bg-tertiary-fixed/60 text-on-tertiary-fixed-variant flex items-center justify-center shrink-0">
              <MaterialIcon name="air" className="text-2xl" />
            </div>
          </div>
        </section>

        {/* Challenges & Weekly Goal */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md mt-space-xl">
          <div className="lg:col-span-7 flex flex-col gap-space-md min-w-0">
            <div className="flex items-center justify-between">
              <div className="flex flex-col gap-space-xs">
                <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                  01 / Collective Action
                </span>
                <h2 className="font-headline-md text-headline-md text-on-surface">
                  Community Clean-Air Challenges
                </h2>
              </div>
              <span className="font-label-md text-label-md text-on-surface-variant bg-surface-container px-space-md py-1.5 rounded-full">
                {challenges.length} Active
              </span>
            </div>

            <div className="grid-auto-cards-lg gap-space-md">
              {challenges.map((ch) => (
                <article
                  key={ch.id}
                  className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md transition-all hover:shadow-md"
                >
                  <div className="flex flex-wrap items-start justify-between gap-space-md">
                    <div className="flex items-center gap-space-md">
                      <div
                        className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${challengeIconStyle(
                          ch.tone
                        )}`}
                      >
                        <MaterialIcon name={ch.iconName} className="text-2xl" />
                      </div>
                      <div className="flex flex-col gap-space-xs">
                        <div className="flex items-center gap-space-sm">
                          <span
                            className={`px-space-sm py-0.5 rounded-full font-label-sm text-label-sm ${challengeBadgeStyle(
                              ch.tone
                            )}`}
                          >
                            {ch.category}
                          </span>
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            {ch.timeframe}
                          </span>
                        </div>
                        <h3 className="font-headline-sm text-headline-sm text-on-surface">
                          {ch.title}
                        </h3>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleChallengeJoin(ch.id)}
                      className={`inline-flex items-center gap-space-xs px-space-lg py-space-sm rounded-full font-label-md text-label-md transition-colors shrink-0 ${
                        ch.joined
                          ? 'bg-surface-container text-on-surface hover:bg-error-container hover:text-on-error-container'
                          : 'bg-primary-container text-on-primary hover:bg-secondary'
                      }`}
                    >
                      <MaterialIcon
                        name={ch.joined ? 'check_circle' : 'add_circle'}
                        className="text-lg"
                      />
                      <span>{ch.joined ? 'Leave Challenge' : 'Join Challenge'}</span>
                    </button>
                  </div>

                  <p className="font-body-md text-body-md text-on-surface-variant">
                    {ch.description}
                  </p>

                  <div className="flex items-center justify-between pt-space-xs">
                    <div className="flex items-center gap-space-xs text-on-surface-variant font-body-sm text-body-sm">
                      <MaterialIcon name="groups" className="text-base text-secondary" />
                      <span>
                        <strong className="text-on-surface">{ch.householdsCount}</strong> households
                        participating
                      </span>
                    </div>
                    <span className="font-label-sm text-label-sm text-secondary">
                      {ch.progressText}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-space-lg min-w-0">
            {/* Weekly Goal Card */}
            <div className="bg-surface-container-low rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
              <div className="flex items-center justify-between">
                <div className="flex flex-col gap-space-xs">
                  <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                    02 / Weekly Goal
                  </span>
                  <h2 className="font-headline-sm text-headline-sm text-on-surface">
                    4,400 Clean Commute km
                  </h2>
                </div>
                <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
                  <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                    <circle
                      className="text-surface-container-highest"
                      cx="32"
                      cy="32"
                      fill="none"
                      r="26"
                      stroke="currentColor"
                      strokeWidth="6"
                    />
                    <circle
                      className="text-secondary transition-all duration-700"
                      cx="32"
                      cy="32"
                      fill="none"
                      r="26"
                      stroke="currentColor"
                      strokeDasharray="163.36"
                      strokeDashoffset="35.9"
                      strokeLinecap="round"
                      strokeWidth="6"
                    />
                  </svg>
                  <span className="absolute font-label-md text-label-md text-primary">78%</span>
                </div>
              </div>

              <div className="w-full h-3 rounded-full bg-surface-container-highest overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary-container to-secondary transition-all duration-700"
                  style={{ width: '78%' }}
                />
              </div>

              <div className="flex flex-col gap-space-sm pt-space-xs">
                <div className="flex items-center justify-between p-space-sm rounded-lg bg-surface-container-lowest">
                  <div className="flex items-center gap-space-sm">
                    <MaterialIcon name="check_circle" className="text-lg text-secondary" filled />
                    <span className="font-body-sm text-body-sm text-on-surface font-medium">
                      2,000 km · Neighbourhood Warm-Up
                    </span>
                  </div>
                  <span className="font-label-sm text-label-sm text-secondary">Reached</span>
                </div>

                <div className="flex items-center justify-between p-space-sm rounded-lg bg-surface-container-lowest">
                  <div className="flex items-center gap-space-sm">
                    <MaterialIcon name="check_circle" className="text-lg text-secondary" filled />
                    <span className="font-body-sm text-body-sm text-on-surface font-medium">
                      3,420 km · Current Community Pace
                    </span>
                  </div>
                  <span className="font-label-sm text-label-sm text-secondary">Active</span>
                </div>

                <div className="flex items-center justify-between p-space-sm rounded-lg bg-surface-container">
                  <div className="flex items-center gap-space-sm">
                    <MaterialIcon name="flag" className="text-lg text-on-surface-variant" />
                    <span className="font-body-sm text-body-sm text-on-surface-variant">
                      4,400 km · Tree-Planting Unlock
                    </span>
                  </div>
                  <span className="font-label-sm text-label-sm text-on-surface-variant">
                    980 km left
                  </span>
                </div>
              </div>
            </div>

            {/* Sustainable Neighbourhood Activities */}
            <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm flex flex-col gap-space-md">
              <div className="flex flex-col gap-space-xs">
                <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider">
                  03 / Local Ideas
                </span>
                <h2 className="font-headline-sm text-headline-sm text-on-surface">
                  Sustainable Neighbourhood Activities
                </h2>
              </div>

              <div className="grid-auto-cards-sm gap-space-sm">
                {activities.map((act) => (
                  <div
                    key={act.id}
                    className="flex items-center justify-between gap-space-md p-space-md rounded-xl bg-surface-container-low"
                  >
                    <div className="flex items-center gap-space-md min-w-0">
                      <MaterialIcon
                        name={act.iconName}
                        className="text-2xl text-secondary shrink-0"
                      />
                      <div className="flex flex-col min-w-0">
                        <span className="font-body-md text-body-md text-on-surface font-medium truncate">
                          {act.title}
                        </span>
                        <span className="font-body-sm text-body-sm text-on-surface-variant">
                          {act.subtitle}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleActivityPledge(act.id)}
                      className={`px-space-md py-1.5 rounded-full font-label-sm text-label-sm transition-colors shrink-0 ${
                        act.pledged
                          ? 'bg-primary-container text-on-primary'
                          : 'bg-secondary-container/70 text-on-secondary-fixed-variant hover:bg-secondary-container'
                      }`}
                    >
                      {act.pledged ? 'Pledged ✓' : 'Try This'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* ==================== MOBILE VIEW (< md) ==================== */}
      <div className="md:hidden flex flex-col w-full pb-8">
        {/* Privacy & Context Bar */}
        <section className="px-margin pt-3 pb-2 flex flex-col gap-2">
          <div className="flex items-center justify-between text-secondary">
            <div className="flex items-center gap-1.5 min-w-0">
              <MaterialIcon name="location_on" className="text-[18px]" />
              <span className="font-label-md text-label-md text-primary truncate">
                Indiranagar Collective
              </span>
              <span className="text-outline text-xs">·</span>
              <span className="font-label-sm text-label-sm text-on-surface-variant">Week 42</span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-secondary-container/40 text-on-secondary-fixed-variant font-label-sm text-label-sm font-semibold tracking-wide">
              Active
            </span>
          </div>

          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface-container-low text-on-surface-variant shadow-sm">
            <MaterialIcon
              name="verified_user"
              className="text-[16px] text-secondary shrink-0"
              filled
            />
            <p className="font-body-sm text-body-sm text-on-surface-variant leading-tight">
              <span className="font-semibold text-primary">Aggregate data only.</span> Household
              details &amp; exact trips stay encrypted and private.
            </p>
          </div>
        </section>

        {/* Hero Collective Banner */}
        <section className="px-margin mt-2">
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-primary-container via-primary-container to-secondary p-space-md text-on-primary shadow-md">
            <div className="absolute -right-12 -top-12 w-48 h-48 rounded-full bg-secondary-container/15 blur-2xl pointer-events-none" />
            <div className="absolute -left-10 -bottom-10 w-36 h-36 rounded-full bg-surface-tint/20 blur-xl pointer-events-none" />
            <div className="relative z-10 flex flex-col gap-3">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-lowest/15 backdrop-blur-md self-start text-secondary-fixed">
                <span className="w-1.5 h-1.5 rounded-full bg-secondary-fixed animate-ping" />
                <span className="font-label-sm text-label-sm">{activeHomes} Households Active</span>
              </div>
              <div>
                <h1 className="font-headline-lg-mobile text-headline-lg-mobile font-bold tracking-tight text-on-primary">
                  Breathe together, without sharing your routine.
                </h1>
                <p className="font-body-sm text-body-sm text-primary-fixed-dim/90 mt-1.5 leading-snug">
                  Every clean commute, idle-free school drop-off, and ventilated kitchen adds up to
                  collective air relief.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2 mt-2 pt-2 border-t border-primary-fixed-dim/15">
                <div className="flex flex-col bg-surface-container-lowest/10 backdrop-blur-sm rounded-lg p-2">
                  <span className="font-label-sm text-label-sm text-primary-fixed-dim">Homes</span>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span className="font-headline-sm text-headline-sm font-bold text-on-primary">
                      {activeHomes}
                    </span>
                    <span className="font-label-sm text-[10px] text-secondary-fixed font-medium">
                      +18
                    </span>
                  </div>
                  <span className="font-body-sm text-[11px] text-primary-fixed-dim/75 mt-0.5 truncate">
                    this week
                  </span>
                </div>
                <div className="flex flex-col bg-surface-container-lowest/10 backdrop-blur-sm rounded-lg p-2">
                  <span className="font-label-sm text-label-sm text-primary-fixed-dim">
                    Clean Trips
                  </span>
                  <div className="flex items-baseline gap-0.5 mt-0.5">
                    <span className="font-headline-sm text-headline-sm font-bold text-on-primary">
                      3,420
                    </span>
                    <span className="font-label-sm text-[10px] text-primary-fixed-dim">km</span>
                  </div>
                  <span className="font-body-sm text-[11px] text-secondary-fixed mt-0.5 font-medium">
                    78% of goal
                  </span>
                </div>
                <div className="flex flex-col bg-surface-container-lowest/10 backdrop-blur-sm rounded-lg p-2">
                  <span className="font-label-sm text-label-sm text-primary-fixed-dim">
                    Est. PM2.5
                  </span>
                  <div className="flex items-baseline gap-0.5 mt-0.5">
                    <span className="font-headline-sm text-headline-sm font-bold text-secondary-fixed">
                      18.4
                    </span>
                    <span className="font-label-sm text-[10px] text-primary-fixed-dim">kg</span>
                  </div>
                  <span className="font-body-sm text-[11px] text-primary-fixed-dim/75 mt-0.5 truncate">
                    clean canopy
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Community Goal Widget */}
        <section className="px-margin mt-4">
          <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <MaterialIcon name="flag_circle" className="text-secondary text-[20px]" />
                  <h2 className="font-headline-sm text-headline-sm text-primary">
                    Weekly Community Goal
                  </h2>
                </div>
                <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                  4,400 Clean Commute Kilometres across 12th Main &amp; Defence Colony
                </p>
              </div>
              <div className="flex flex-col items-end shrink-0">
                <span className="font-stat-display text-headline-sm text-secondary font-bold">
                  78%
                </span>
                <span className="font-label-sm text-label-sm text-on-surface-variant">
                  Achieved
                </span>
              </div>
            </div>

            <div className="relative w-full h-3 rounded-full bg-surface-container-highest overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-secondary to-primary-container transition-all duration-700 ease-out"
                style={{ width: '78%' }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 mt-3 pt-2 text-center">
              <div className="flex flex-col items-center">
                <div className="w-5 h-5 rounded-full bg-secondary-container flex items-center justify-center text-on-secondary-container mb-1">
                  <MaterialIcon name="check" className="text-[13px] font-bold" />
                </div>
                <span className="font-label-sm text-label-sm font-semibold text-primary">
                  2,000 km
                </span>
                <span className="font-body-sm text-[11px] text-secondary">Reached Tue</span>
              </div>
              <div className="flex flex-col items-center">
                <div className="w-5 h-5 rounded-full bg-primary flex items-center justify-center text-on-primary mb-1 shadow-sm">
                  <MaterialIcon name="directions_bike" className="text-[12px]" />
                </div>
                <span className="font-label-sm text-label-sm font-bold text-primary">3,420 km</span>
                <span className="font-body-sm text-[11px] text-on-surface-variant font-medium">
                  Active Pace
                </span>
              </div>
              <div className="flex flex-col items-center">
                <div className="w-5 h-5 rounded-full bg-surface-container-highest flex items-center justify-center text-on-surface-variant mb-1">
                  <MaterialIcon name="park" className="text-[13px]" />
                </div>
                <span className="font-label-sm text-label-sm font-semibold text-primary">
                  4,400 km
                </span>
                <span className="font-body-sm text-[11px] text-on-secondary-container font-semibold">
                  Tree Unlock
                </span>
              </div>
            </div>

            <div className="mt-3 p-2.5 rounded-lg bg-surface-container-low flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-full bg-tertiary-fixed flex items-center justify-center text-on-tertiary-fixed shrink-0">
                  <MaterialIcon name="nature" className="text-[16px]" />
                </div>
                <p className="font-body-sm text-body-sm text-on-surface truncate">
                  Unlocks <span className="font-semibold text-primary">25 native saplings</span>{' '}
                  with BBMP Ward 112
                </p>
              </div>
              <span className="font-label-sm text-label-sm text-secondary font-semibold pl-2 shrink-0">
                Fri reward
              </span>
            </div>
          </div>
        </section>

        {/* Neighbourhood Challenges */}
        <section className="px-margin mt-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="font-headline-sm text-headline-sm text-primary">
                Neighbourhood Challenges
              </h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Opt-in micro commitments for fresher air
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-surface-container font-label-sm text-label-sm text-secondary font-semibold">
              {challenges.length} Active
            </span>
          </div>

          <div className="flex flex-col gap-3">
            {challenges.map((ch) => (
              <div key={ch.id} className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${challengeIconStyle(
                        ch.tone
                      )}`}
                    >
                      <MaterialIcon name={ch.iconName} className="text-[22px]" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-label-sm text-[11px] px-2 py-0.5 rounded-md bg-secondary-container/50 text-on-secondary-fixed-variant font-medium">
                          {ch.category}
                        </span>
                        <span className="font-label-sm text-[11px] text-on-surface-variant">
                          {ch.timeframe}
                        </span>
                      </div>
                      <h3 className="font-headline-sm text-[17px] font-semibold text-primary mt-0.5 leading-tight">
                        {ch.mobileTitle}
                      </h3>
                    </div>
                  </div>
                </div>

                <p className="font-body-sm text-body-sm text-on-surface-variant mt-2.5 leading-snug">
                  {ch.mobileDescription}
                </p>

                <div className="flex items-center justify-between py-2 px-3 mt-3 rounded-lg bg-surface-container-low">
                  <div className="flex items-center gap-1.5">
                    <MaterialIcon name="groups" className="text-secondary text-[16px]" />
                    <span className="font-label-sm text-label-sm text-on-surface">
                      <span className="font-semibold text-primary">{ch.householdsCount}</span>{' '}
                      homes in
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <MaterialIcon name="trending_up" className="text-secondary text-[16px]" />
                    <span className="font-label-sm text-label-sm text-secondary font-semibold">
                      {ch.mobileHighlight}
                    </span>
                  </div>
                </div>

                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => toggleChallengeJoin(ch.id)}
                    className={`w-full h-11 px-4 rounded-full font-label-md text-label-md font-semibold flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99] ${
                      ch.joined
                        ? 'bg-surface-container-high text-on-surface hover:bg-surface-container-highest'
                        : 'bg-primary-container text-on-primary hover:bg-secondary shadow-sm'
                    }`}
                  >
                    <MaterialIcon
                      name={ch.joined ? 'check_circle' : 'add_circle'}
                      className={`text-[18px] ${ch.joined ? 'text-secondary' : ''}`}
                    />
                    <span>{ch.joined ? 'Joined · Leave Challenge' : 'Join Challenge'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Micro-Actions This Week */}
        <section className="px-margin mt-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="font-headline-sm text-headline-sm text-primary">
                Micro-Actions This Week
              </h2>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                Low-friction communal impact routines
              </p>
            </div>
            <MaterialIcon name="energy_savings_leaf" className="text-secondary text-[22px]" />
          </div>

          <div className="flex flex-col gap-2.5">
            {activities.map((act) => (
              <div
                key={act.id}
                className="flex items-center justify-between p-3 rounded-xl bg-surface-container-lowest shadow-sm gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-lg bg-surface-container-low flex items-center justify-center text-primary shrink-0">
                    <MaterialIcon name={act.iconName} className="text-[22px] text-secondary" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-headline-sm text-[15px] font-semibold text-primary truncate">
                      {act.mobileTitle}
                    </h3>
                    <p className="font-body-sm text-[12px] text-on-surface-variant truncate">
                      {act.mobileSubtitle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleActivityPledge(act.id)}
                  className={`h-9 px-3.5 rounded-full font-label-sm text-label-sm font-semibold transition-colors active:scale-95 shrink-0 ${
                    act.pledged
                      ? 'bg-primary-container text-on-primary'
                      : 'bg-surface-container-high text-primary hover:bg-surface-container-highest'
                  }`}
                >
                  {act.pledged ? 'Pledged ✓' : 'Try This'}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
};
