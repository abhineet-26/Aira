/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppShell } from './components/layout/AppShell';
import { AiraProvider, useAira } from './context/AiraContext';
import { AuthProvider } from './context/AuthContext';
import { AskAiraPage } from './pages/AskAiraPage';
import { ImpactReceiptsPage } from './pages/ImpactReceiptsPage';
import { IndoorAirCoachPage } from './pages/IndoorAirCoachPage';
import { NeighbourhoodCirclePage } from './pages/NeighbourhoodCirclePage';
import { OnboardingPage } from './pages/OnboardingPage';
import { RoutineRadarPage } from './pages/RoutineRadarPage';
import { SettingsPage } from './pages/SettingsPage';
import { TodayPage } from './pages/TodayPage';

const ActiveRouteView: React.FC = () => {
  const { activeRoute } = useAira();

  switch (activeRoute) {
    case 'today':
      return <TodayPage />;
    case 'routine-radar':
      return <RoutineRadarPage />;
    case 'indoor-air-coach':
      return <IndoorAirCoachPage />;
    case 'impact-receipts':
      return <ImpactReceiptsPage />;
    case 'neighbourhood-circle':
      return <NeighbourhoodCirclePage />;
    case 'ask-aira':
      return <AskAiraPage />;
    case 'settings-profile':
      return <SettingsPage />;
    case 'onboarding':
      return <OnboardingPage />;
    default:
      return <TodayPage />;
  }
};

export default function App() {
  return (
    <AuthProvider>
      <AiraProvider>
        <AppShell>
          <ActiveRouteView />
        </AppShell>
      </AiraProvider>
    </AuthProvider>
  );
}
