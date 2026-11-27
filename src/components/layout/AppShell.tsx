import React, { useState } from 'react';
import { ASSETS } from '../../data/mockData';
import { useAira } from '../../context/AiraContext';
import { AppRoute } from '../../types/aira';
import { AiraLogo } from '../common/AiraLogo';
import { BotanicalImage } from '../common/BotanicalImage';
import { MaterialIcon } from '../common/MaterialIcon';
import { ToastBanner } from '../common/ToastBanner';

interface NavItem {
  id: AppRoute;
  label: string;
  mobileLabel?: string;
  icon: string;
  badge?: string;
  showDot?: boolean;
}

const DESKTOP_NAV_ITEMS: NavItem[] = [
  { id: 'today', label: 'Today', icon: 'nest_eco_leaf', showDot: true },
  { id: 'routine-radar', label: 'Routine Radar', icon: 'radar' },
  { id: 'indoor-air-coach', label: 'Indoor Air Coach', icon: 'air' },
  { id: 'impact-receipts', label: 'Impact Receipts', icon: 'receipt_long' },
  { id: 'neighbourhood-circle', label: 'Neighbourhood Circle', icon: 'nature_people' },
  { id: 'ask-aira', label: 'Ask Aira', icon: 'auto_awesome', badge: 'GenAI' },
];

const MOBILE_TAB_ITEMS: NavItem[] = [
  { id: 'today', label: 'Today', icon: 'nest_eco_leaf' },
  { id: 'routine-radar', label: 'Routine', icon: 'radar' },
  { id: 'indoor-air-coach', label: 'Air Coach', icon: 'air' },
  { id: 'impact-receipts', label: 'Impact', icon: 'shield_with_heart' },
  { id: 'ask-aira', label: 'Ask Aira', icon: 'auto_awesome' },
];

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeRoute,
    navigate,
    household,
    station,
    purifierBoosted,
    toastMessage,
    dismissToast,
  } = useAira();

  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const livingRoomDisplayAqi = purifierBoosted ? 18 : 32;
  const livingRoomModeLabel = purifierBoosted ? 'Boost Active' : 'Eco Active';

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col">
      {/* Desktop Left Sidebar (lg+) */}
      <aside className="hidden lg:flex fixed left-0 top-0 h-full w-72 bg-surface-container-low z-50 flex-col justify-between p-space-md shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
        <div className="flex flex-col gap-space-lg">
          {/* Brand Lockup */}
          <button
            type="button"
            onClick={() => navigate('today')}
            className="flex items-center gap-space-sm px-space-sm pt-space-xs text-left focus-visible:outline-2 focus-visible:outline-secondary rounded-xl"
          >
            <AiraLogo className="h-9 w-9" />
            <div className="flex flex-col">
              <div className="flex items-center gap-space-xs">
                <span className="font-headline-sm text-headline-sm text-primary">Aira</span>
                <span className="px-space-xs py-0.5 rounded-full bg-secondary-container text-on-secondary-fixed-variant font-label-sm text-label-sm uppercase tracking-wide">
                  Companion
                </span>
              </div>
              <span className="font-label-sm text-label-sm text-on-surface-variant">
                Clean Air Intelligence
              </span>
            </div>
          </button>

          {/* Primary Navigation */}
          <nav className="flex flex-col gap-space-xs px-space-xs" aria-label="Main navigation">
            {DESKTOP_NAV_ITEMS.map((item) => {
              const isActive = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => navigate(item.id)}
                  className={`w-full flex items-center justify-between px-space-md py-space-sm rounded-xl transition-all text-left whitespace-nowrap ${
                    isActive
                      ? 'bg-primary-container text-on-primary-container font-headline-sm shadow-xs'
                      : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                  }`}
                >
                  <div className="flex items-center gap-space-sm min-w-0">
                    <MaterialIcon
                      name={item.icon}
                      className={`text-xl ${
                        item.id === 'ask-aira' && !isActive ? 'text-secondary' : ''
                      }`}
                    />
                    <span
                      className={`font-body-md text-body-md font-medium truncate ${
                        isActive ? 'text-on-primary' : ''
                      }`}
                    >
                      {item.label}
                    </span>
                  </div>
                  {item.showDot && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isActive ? 'bg-secondary-fixed' : 'bg-secondary'
                      }`}
                    />
                  )}
                  {item.badge && (
                    <span className="px-space-xs py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed-variant font-label-sm text-label-sm font-semibold shrink-0">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Sidebar: Active Node + Profile + Onboarding */}
        <div className="flex flex-col gap-space-sm pt-space-md">
          <button
            type="button"
            onClick={() => navigate('indoor-air-coach')}
            className="p-space-sm rounded-xl bg-surface-container border border-surface-variant flex flex-col gap-space-xs text-left hover:bg-surface-container-high transition-colors"
          >
            <div className="flex items-center justify-between w-full">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                Active Node
              </span>
              <span className="flex items-center gap-1 font-label-sm text-label-sm text-secondary font-medium">
                <span className="w-2 h-2 rounded-full bg-secondary animate-pulse" />
                Sample
              </span>
            </div>
            <div className="flex items-center gap-space-xs">
              <MaterialIcon name="mode_fan" className="text-lg text-primary" />
              <span className="font-body-sm text-body-sm text-on-surface font-medium truncate">
                Living Room Purifier
              </span>
            </div>
            <span className="font-label-sm text-label-sm text-on-surface-variant pl-6">
              {livingRoomModeLabel} · {livingRoomDisplayAqi} AQI
            </span>
          </button>

          <div className="flex flex-col gap-space-xs">
            <button
              type="button"
              onClick={() => navigate('settings-profile')}
              aria-current={activeRoute === 'settings-profile' ? 'page' : undefined}
              className={`flex items-center justify-between p-space-xs rounded-xl transition-all w-full text-left ${
                activeRoute === 'settings-profile'
                  ? 'bg-primary-container text-on-primary'
                  : 'hover:bg-surface-container-high hover:text-on-surface'
              }`}
            >
              <div className="flex items-center gap-space-sm min-w-0">
                <BotanicalImage
                  src={ASSETS.avatarAnanya}
                  alt={household.primaryUserName}
                  className="w-8 h-8 rounded-full object-cover shrink-0"
                />
                <div className="flex flex-col text-left min-w-0">
                  <span
                    className={`font-body-sm text-body-sm font-semibold truncate ${
                      activeRoute === 'settings-profile' ? 'text-on-primary' : 'text-on-surface'
                    }`}
                  >
                    {household.primaryUserName}
                  </span>
                  <span
                    className={`font-label-sm text-label-sm truncate ${
                      activeRoute === 'settings-profile'
                        ? 'text-primary-fixed'
                        : 'text-on-surface-variant'
                    }`}
                  >
                    Profile &amp; Settings
                  </span>
                </div>
              </div>
              <MaterialIcon
                name="tune"
                className={`text-lg shrink-0 ${
                  activeRoute === 'settings-profile'
                    ? 'text-primary-fixed'
                    : 'text-on-surface-variant'
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => navigate('onboarding')}
              aria-current={activeRoute === 'onboarding' ? 'page' : undefined}
              className={`flex items-center justify-between px-space-sm py-space-xs rounded-lg transition-all w-full text-left ${
                activeRoute === 'onboarding'
                  ? 'bg-secondary-container text-on-secondary-fixed-variant font-semibold'
                  : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
              }`}
            >
              <span className="font-label-sm text-label-sm truncate">
                Onboarding / Household Setup
              </span>
              <MaterialIcon name="arrow_forward" className="text-sm shrink-0" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="lg:pl-72 flex-1 flex flex-col">
        {/* Desktop Top Workspace Bar */}
        <header className="hidden lg:flex fixed top-0 left-72 right-0 h-16 bg-surface/80 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.04)] z-40 items-center justify-between px-space-xl">
          <div className="flex items-center gap-space-md">
            <AiraLogo className="h-8 w-8" />
            <span className="font-headline-sm text-headline-sm text-primary whitespace-nowrap">
              Aira Workspace
            </span>
          </div>

          <div className="flex items-center gap-space-md relative">
            <button
              type="button"
              onClick={() => navigate('routine-radar')}
              className="flex items-center gap-space-xs px-space-sm py-1.5 rounded-full bg-surface-container text-on-surface-variant font-label-md text-label-md hover:bg-surface-container-high transition-colors whitespace-nowrap"
            >
              <MaterialIcon name="cloud" className="text-sm text-secondary" />
              <span>
                {station.city} · Demo AQI {station.aqi}
              </span>
            </button>

            <button
              type="button"
              aria-label="Notifications"
              onClick={() => setNotificationsOpen((prev) => !prev)}
              className="relative flex items-center justify-center w-9 h-9 rounded-full bg-surface-container-high text-on-surface-variant hover:text-on-surface hover:bg-surface-variant transition-colors"
            >
              <MaterialIcon name="notifications" className="text-lg" />
              <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-secondary" />
            </button>

            <button
              type="button"
              aria-label="Open Profile and Settings"
              onClick={() => navigate('settings-profile')}
              className="rounded-full focus-visible:outline-2 focus-visible:outline-secondary"
            >
              <BotanicalImage
                src={ASSETS.avatarAnanya}
                alt={household.primaryUserName}
                className="w-8 h-8 rounded-full object-cover"
              />
            </button>

            {/* Notifications Popover */}
            {notificationsOpen && (
              <div className="absolute right-0 top-12 w-80 rounded-2xl bg-surface-container-lowest shadow-lg border border-surface-variant p-space-md z-50 flex flex-col gap-space-sm">
                <div className="flex items-center justify-between">
                  <span className="font-label-md text-label-md text-primary">
                    Air &amp; Routine Alerts
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotificationsOpen(false)}
                    className="text-on-surface-variant hover:text-primary"
                  >
                    <MaterialIcon name="close" className="text-base" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNotificationsOpen(false);
                    navigate('routine-radar');
                  }}
                  className="p-space-sm rounded-xl bg-surface-container-low hover:bg-surface-container text-left flex flex-col gap-0.5 transition-colors"
                >
                  <span className="font-label-sm text-label-sm text-secondary">
                    Optimal Window · 14:00–16:00
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface">
                    Afternoon dispersion lifts particulates to ~110 AQI.
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNotificationsOpen(false);
                    navigate('indoor-air-coach');
                  }}
                  className="p-space-sm rounded-xl bg-surface-container-low hover:bg-surface-container text-left flex flex-col gap-0.5 transition-colors"
                >
                  <span className="font-label-sm text-label-sm text-on-tertiary-fixed-variant">
                    Indoor Safeguard · Kitchen
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface">
                    Run kitchen exhaust 5 mins prior to evening cooking.
                  </span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Mobile Top Header (< lg) */}
        <header className="lg:hidden fixed top-0 left-0 right-0 z-50 bg-surface/85 backdrop-blur-xl shadow-[0_1px_8px_rgba(22,61,50,0.04)] pt-safe">
          <div className="h-16 px-gutter flex items-center justify-between gap-space-sm relative">
            <div className="flex items-center gap-space-sm min-w-0">
              <button
                type="button"
                onClick={() => navigate('today')}
                className="font-headline-sm text-headline-sm text-primary tracking-tight font-bold select-none"
              >
                aira
              </button>
              <button
                type="button"
                onClick={() => navigate('neighbourhood-circle')}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container-low text-secondary"
                title="Open Neighbourhood Circle"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                <span className="font-label-sm text-label-sm truncate max-w-[155px]">
                  {station.city} · Demo {station.aqi}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Neighbourhood Circle"
                onClick={() => navigate('neighbourhood-circle')}
                className={`w-10 h-10 flex items-center justify-center rounded-full transition-colors ${
                  activeRoute === 'neighbourhood-circle'
                    ? 'bg-secondary-container text-on-secondary-fixed-variant'
                    : 'text-on-surface-variant hover:text-primary'
                }`}
              >
                <MaterialIcon name="nature_people" className="text-[20px]" />
              </button>
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => setNotificationsOpen((prev) => !prev)}
                className="w-10 h-10 flex items-center justify-center rounded-full text-on-surface-variant hover:text-primary transition-colors relative"
              >
                <MaterialIcon name="notifications" className="text-[21px]" />
                <span className="absolute top-2.5 right-2.5 w-1.5 h-1.5 rounded-full bg-secondary" />
              </button>
              <button
                type="button"
                aria-label="Profile and Settings"
                onClick={() => navigate('settings-profile')}
                className="w-8 h-8 rounded-full overflow-hidden border border-outline-variant/40 shrink-0"
              >
                <BotanicalImage
                  src={ASSETS.avatarAnanya}
                  alt={household.primaryUserName}
                  className="w-full h-full object-cover"
                />
              </button>
            </div>

            {notificationsOpen && (
              <div className="absolute right-4 top-16 w-72 rounded-2xl bg-surface-container-lowest shadow-lg border border-surface-variant p-space-md z-50 flex flex-col gap-space-sm">
                <div className="flex items-center justify-between">
                  <span className="font-label-md text-label-md text-primary">
                    Family Air Alerts
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotificationsOpen(false)}
                    className="text-on-surface-variant"
                  >
                    <MaterialIcon name="close" className="text-base" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNotificationsOpen(false);
                    navigate('neighbourhood-circle');
                  }}
                  className="p-2.5 rounded-xl bg-surface-container-low text-left flex items-center justify-between"
                >
                  <span className="font-body-sm text-body-sm text-on-surface">
                    Neighbourhood Circle · 142 Homes
                  </span>
                  <MaterialIcon name="chevron_right" className="text-base text-secondary" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNotificationsOpen(false);
                    navigate('onboarding');
                  }}
                  className="p-2.5 rounded-xl bg-surface-container-low text-left flex items-center justify-between"
                >
                  <span className="font-body-sm text-body-sm text-on-surface">
                    Household Setup Wizard
                  </span>
                  <MaterialIcon name="chevron_right" className="text-base text-secondary" />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Main Scrollable Viewport */}
        <main className="relative pt-16 pb-24 lg:pb-margin-lg bg-surface w-full lg:px-space-xl min-h-screen">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (< lg) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-50 pb-safe bg-surface/90 backdrop-blur-xl shadow-[0_-2px_12px_rgba(22,61,50,0.05)]"
      >
        <div className="flex justify-around items-center h-16 px-2">
          {MOBILE_TAB_ITEMS.map((item) => {
            const isActive = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => navigate(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-w-[56px] h-12 transition-colors ${
                  isActive
                    ? 'text-primary-container font-semibold'
                    : 'text-on-surface-variant hover:text-primary'
                }`}
              >
                <MaterialIcon name={item.icon} className="text-[22px]" filled={isActive} />
                <span className="font-label-sm text-label-sm whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <ToastBanner message={toastMessage} onDismiss={dismissToast} />
    </div>
  );
};
