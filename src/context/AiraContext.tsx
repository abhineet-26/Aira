import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  INITIAL_HOURLY_FORECAST,
  INITIAL_HOUSEHOLD_PROFILE,
  LOCATION_STATION_MAP,
  build24HourAqiTrend,
} from '../data/mockData';
import {
  airQualityService,
  communityService,
  householdService,
  indoorCoachService,
  routineService,
} from '../services/airaService';
import {
  AirQualityStationReading,
  AppRoute,
  AqiTrendPoint,
  CommunityChallenge,
  HouseholdProfile,
  HourlyForecastPoint,
  IndoorPriorityAction,
  IndoorZoneTelemetry,
  NeighbourhoodActivity,
} from '../types/aira';

interface AiraContextValue {
  activeRoute: AppRoute;
  navigate: (route: AppRoute) => void;
  pendingPrompt: string | null;
  askAiraWithPrompt: (prompt: string) => void;
  clearPendingPrompt: () => void;
  household: HouseholdProfile;
  updateHousehold: (updater: (prev: HouseholdProfile) => HouseholdProfile) => void;
  station: AirQualityStationReading;
  hourlyForecast: HourlyForecastPoint[];
  aqiTrend24h: AqiTrendPoint[];
  purifierBoosted: boolean;
  togglePurifierBoost: () => void;
  routineApplied: boolean;
  toggleRoutineApplied: () => void;
  completedPriorityIds: string[];
  togglePriorityAction: (id: string, doneMessage: string) => void;
  indoorZones: IndoorZoneTelemetry[];
  pairGuestRoomNode: () => void;
  indoorActions: IndoorPriorityAction[];
  toggleIndoorActionDone: (id: string) => void;
  snoozeIndoorAction: (id: string) => void;
  challenges: CommunityChallenge[];
  toggleChallengeJoin: (id: string) => void;
  activities: NeighbourhoodActivity[];
  toggleActivityPledge: (id: string) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  dismissToast: () => void;
}

const AiraContext = createContext<AiraContextValue | null>(null);

export const AiraProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeRoute, setActiveRoute] = useState<AppRoute>('today');
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [household, setHousehold] = useState<HouseholdProfile>(() =>
    householdService.getProfile()
  );
  const [station, setStation] = useState<AirQualityStationReading>(
    LOCATION_STATION_MAP[INITIAL_HOUSEHOLD_PROFILE.location]
  );
  const [hourlyForecast, setHourlyForecast] = useState<HourlyForecastPoint[]>(
    INITIAL_HOURLY_FORECAST
  );
  const [aqiTrend24h, setAqiTrend24h] = useState<AqiTrendPoint[]>(() =>
    build24HourAqiTrend(LOCATION_STATION_MAP[INITIAL_HOUSEHOLD_PROFILE.location])
  );
  const [purifierBoosted, setPurifierBoosted] = useState<boolean>(() =>
    indoorCoachService.getPurifierBoosted()
  );
  const [routineApplied, setRoutineApplied] = useState<boolean>(() =>
    routineService.getRoutineApplied()
  );
  const [completedPriorityIds, setCompletedPriorityIds] = useState<string[]>(() =>
    routineService.getCompletedPriorities()
  );
  const [indoorZones, setIndoorZones] = useState<IndoorZoneTelemetry[]>(() =>
    indoorCoachService.getZones()
  );
  const [indoorActions, setIndoorActions] = useState<IndoorPriorityAction[]>(() =>
    indoorCoachService.getIndoorActions()
  );
  const [challenges, setChallenges] = useState<CommunityChallenge[]>(() =>
    communityService.getChallenges()
  );
  const [activities, setActivities] = useState<NeighbourhoodActivity[]>(() =>
    communityService.getActivities()
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => {
      setToastMessage(null);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    let active = true;
    airQualityService.getStationReading(household.location).then((reading) => {
      if (active) setStation(reading);
    });
    airQualityService.getHourlyForecast().then((forecast) => {
      if (active) setHourlyForecast(forecast);
    });
    airQualityService.getLast24HoursTrend(household.location).then((trend) => {
      if (active) setAqiTrend24h(trend);
    });
    return () => {
      active = false;
    };
  }, [household.location]);

  const navigate = useCallback((route: AppRoute) => {
    setActiveRoute(route);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const askAiraWithPrompt = useCallback(
    (prompt: string) => {
      setPendingPrompt(prompt);
      setActiveRoute('ask-aira');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const clearPendingPrompt = useCallback(() => {
    setPendingPrompt(null);
  }, []);

  const updateHousehold = useCallback(
    (updater: (prev: HouseholdProfile) => HouseholdProfile) => {
      setHousehold((prev) => {
        const next = updater(prev);
        householdService.saveProfile(next);
        return next;
      });
    },
    []
  );

  const togglePurifierBoost = useCallback(() => {
    setPurifierBoosted((prev) => {
      const next = !prev;
      indoorCoachService.setPurifierBoosted(next);
      setIndoorZones(indoorCoachService.getZones());
      showToast(
        next
          ? 'Living Room Purifier boosted to Medium-High'
          : 'Living Room Purifier returned to Eco Active'
      );
      return next;
    });
  }, [showToast]);

  const toggleRoutineApplied = useCallback(() => {
    setRoutineApplied((prev) => {
      const next = !prev;
      routineService.setRoutineApplied(next);
      showToast(
        next
          ? 'Suggested routine applied for today'
          : 'Reverted to original routine baseline'
      );
      return next;
    });
  }, [showToast]);

  const togglePriorityAction = useCallback(
    (id: string, doneMessage: string) => {
      setCompletedPriorityIds((prev) => {
        const exists = prev.includes(id);
        const next = exists ? prev.filter((item) => item !== id) : [...prev, id];
        routineService.setCompletedPriorities(next);
        if (!exists) {
          showToast(doneMessage);
        }
        return next;
      });
    },
    [showToast]
  );

  const pairGuestRoomNode = useCallback(() => {
    indoorCoachService.pairGuestRoom();
    setIndoorZones(indoorCoachService.getZones());
    showToast('Guest Bedroom node paired (demonstration telemetry)');
  }, [showToast]);

  const toggleIndoorActionDone = useCallback(
    (id: string) => {
      setIndoorActions((prev) => {
        const next = prev.map((act) =>
          act.id === id ? { ...act, done: !act.done, snoozed: false } : act
        );
        indoorCoachService.saveIndoorActions(next);
        return next;
      });
    },
    []
  );

  const snoozeIndoorAction = useCallback(
    (id: string) => {
      setIndoorActions((prev) => {
        const next = prev.map((act) =>
          act.id === id ? { ...act, snoozed: true } : act
        );
        indoorCoachService.saveIndoorActions(next);
        return next;
      });
      showToast('Reminder snoozed for 15 minutes');
    },
    [showToast]
  );

  const toggleChallengeJoin = useCallback(
    (id: string) => {
      setChallenges((prev) => {
        const next = prev.map((ch) => {
          if (ch.id !== id) return ch;
          const joined = !ch.joined;
          showToast(
            joined ? 'Challenge added to your weekly routine' : 'Left challenge for now'
          );
          return {
            ...ch,
            joined,
            householdsCount: joined
              ? ch.householdsCount + 1
              : Math.max(0, ch.householdsCount - 1),
          };
        });
        communityService.saveChallenges(next);
        return next;
      });
    },
    [showToast]
  );

  const toggleActivityPledge = useCallback(
    (id: string) => {
      setActivities((prev) => {
        const next = prev.map((act) => {
          if (act.id !== id) return act;
          const pledged = !act.pledged;
          if (pledged) showToast(act.toastText);
          return { ...act, pledged };
        });
        communityService.saveActivities(next);
        return next;
      });
    },
    [showToast]
  );

  return (
    <AiraContext.Provider
      value={{
        activeRoute,
        navigate,
        pendingPrompt,
        askAiraWithPrompt,
        clearPendingPrompt,
        household,
        updateHousehold,
        station,
        hourlyForecast,
        aqiTrend24h,
        purifierBoosted,
        togglePurifierBoost,
        routineApplied,
        toggleRoutineApplied,
        completedPriorityIds,
        togglePriorityAction,
        indoorZones,
        pairGuestRoomNode,
        indoorActions,
        toggleIndoorActionDone,
        snoozeIndoorAction,
        challenges,
        toggleChallengeJoin,
        activities,
        toggleActivityPledge,
        toastMessage,
        showToast,
        dismissToast,
      }}
    >
      {children}
    </AiraContext.Provider>
  );
};

export function useAira(): AiraContextValue {
  const ctx = useContext(AiraContext);
  if (!ctx) throw new Error('useAira must be used within AiraProvider');
  return ctx;
}
