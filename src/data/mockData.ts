import {
  ActivityWindowCard,
  AirQualityStationReading,
  AqiTrendPoint,
  ChatMessage,
  CommunityChallenge,
  DataSourceStatus,
  HouseholdProfile,
  HourlyForecastPoint,
  ImpactReceiptItem,
  IndoorHabitItem,
  IndoorPriorityAction,
  IndoorZoneTelemetry,
  NeighbourhoodActivity,
  PriorityRecommendation,
  RoutineSlot,
  WeeklyRhythmBar,
} from '../types/aira';

export const ASSETS = {
  livingRoom: '/src/assets/images/botanical_living_room_1795801599005.jpg',
  greenPathway: '/src/assets/images/sunlit_green_pathway_1795801599307.jpg',
  neighbourhoodMap: '/src/assets/images/neighbourhood_map_preview_1795801599308.jpg',
  avatarAnanya: '/src/assets/images/ananya_profile_avatar_1795801599702.jpg',
};

export const POPULAR_LOCATIONS = [
  'Indiranagar, Bengaluru',
  'Koramangala, Bengaluru',
  'Jayanagar, Bengaluru',
  'Whitefield, Bengaluru',
];

export const LOCATION_STATION_MAP: Record<string, AirQualityStationReading> = {
  'Indiranagar, Bengaluru': {
    stationId: 'cpcb-04',
    stationName: 'CPCB Station #04 · BTM & Indiranagar Cluster',
    city: 'Bengaluru Central',
    neighbourhood: 'Indiranagar, Bengaluru, IN',
    aqi: 168,
    aqiCategory: 'Unhealthy',
    pm25: 88.4,
    pm10: 142,
    no2: 34,
    humidity: 62,
    windSpeedKmh: 7,
    windDirection: 'East Stagnant',
    updatedLabel: 'Updated 8 mins ago via CPCB (Sample Feed)',
    calibrationNote: 'Calibration pass: Today at 06:00 AM IST',
    sourceLabel: 'Sensor telemetry cross-referenced with CPCB Continuous Ambient Network',
    isDemoData: true,
    classification: 'measured',
  },
  'Koramangala, Bengaluru': {
    stationId: 'cpcb-07',
    stationName: 'CPCB Station #07 · Koramangala 4th Block',
    city: 'Bengaluru South',
    neighbourhood: 'Koramangala, Bengaluru, IN',
    aqi: 148,
    aqiCategory: 'Unhealthy',
    pm25: 74.2,
    pm10: 128,
    no2: 31,
    humidity: 60,
    windSpeedKmh: 9,
    windDirection: 'East Light',
    updatedLabel: 'Updated 10 mins ago via CPCB (Sample Feed)',
    calibrationNote: 'Calibration pass: Today at 06:00 AM IST',
    sourceLabel: 'Sensor telemetry cross-referenced with CPCB Continuous Ambient Network',
    isDemoData: true,
    classification: 'measured',
  },
  'Jayanagar, Bengaluru': {
    stationId: 'cpcb-02',
    stationName: 'CPCB Station #02 · Jayanagar 5th Block',
    city: 'Bengaluru South',
    neighbourhood: 'Jayanagar, Bengaluru, IN',
    aqi: 112,
    aqiCategory: 'Moderate',
    pm25: 52.8,
    pm10: 98,
    no2: 24,
    humidity: 58,
    windSpeedKmh: 11,
    windDirection: 'South-East',
    updatedLabel: 'Updated 6 mins ago via CPCB (Sample Feed)',
    calibrationNote: 'Calibration pass: Today at 06:00 AM IST',
    sourceLabel: 'Sensor telemetry cross-referenced with CPCB Continuous Ambient Network',
    isDemoData: true,
    classification: 'measured',
  },
  'Whitefield, Bengaluru': {
    stationId: 'cpcb-11',
    stationName: 'CPCB Station #11 · Whitefield ITPL Corridor',
    city: 'Bengaluru East',
    neighbourhood: 'Whitefield, Bengaluru, IN',
    aqi: 184,
    aqiCategory: 'Unhealthy',
    pm25: 96.1,
    pm10: 158,
    no2: 41,
    humidity: 64,
    windSpeedKmh: 6,
    windDirection: 'Calm Basin',
    updatedLabel: 'Updated 11 mins ago via CPCB (Sample Feed)',
    calibrationNote: 'Calibration pass: Today at 06:00 AM IST',
    sourceLabel: 'Sensor telemetry cross-referenced with CPCB Continuous Ambient Network',
    isDemoData: true,
    classification: 'measured',
  },
};

export const INITIAL_HOURLY_FORECAST: HourlyForecastPoint[] = [
  { time: '06:00', aqi: 178, pm25: 94, label: 'Sunrise Spike', classification: 'measured' },
  {
    time: '09:00',
    aqi: 168,
    pm25: 88,
    label: 'Unhealthy',
    isCurrent: true,
    isHighRisk: true,
    classification: 'measured',
  },
  { time: '12:00', aqi: 142, pm25: 68, label: 'Moderate', classification: 'forecast' },
  {
    time: '15:00',
    aqi: 110,
    pm25: 44,
    label: 'Best Time',
    isOptimal: true,
    classification: 'forecast',
  },
  { time: '18:00', aqi: 155, pm25: 76, label: 'Traffic Spike', classification: 'forecast' },
  { time: '21:00', aqi: 182, pm25: 96, label: 'Inversion', classification: 'forecast' },
];

const DIURNAL_OFFSETS_24H = [
  0.96, 0.89, 0.81, 0.74, 0.66, 0.61, // 10:00 -> 15:00 yesterday (dispersion dip)
  0.64, 0.72, 0.84, 0.95, 1.04, 1.09, // 16:00 -> 21:00 (evening rush & inversion)
  1.12, 1.07, 1.01, 0.96, 0.92, 0.90, // 22:00 -> 03:00 (overnight trap)
  0.93, 0.99, 1.06, 1.08, 1.03, 1.00, // 04:00 -> 09:00 Now
];

function categorizeAqi(aqi: number): AqiTrendPoint['category'] {
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 200) return 'Unhealthy';
  return 'Poor';
}

export function build24HourAqiTrend(station: AirQualityStationReading): AqiTrendPoint[] {
  const baseAqi = station.aqi;
  const basePm25 = station.pm25;
  const startHour = 10; // Yesterday 10:00 -> Today 09:00 (24 points)

  return DIURNAL_OFFSETS_24H.map((factor, idx) => {
    const hour24 = (startHour + idx) % 24;
    const isNow = idx === DIURNAL_OFFSETS_24H.length - 1;
    const isYesterday = idx < 14;
    const hh = String(hour24).padStart(2, '0');
    const aqi = Math.max(25, Math.round(baseAqi * factor));
    const pm25 = Number(Math.max(8, basePm25 * factor).toFixed(1));

    return {
      hourOffset: idx - 23,
      timeLabel: isNow ? 'Now' : `${hh}:00`,
      fullTimeLabel: isNow
        ? `Today · ${hh}:00 (Current)`
        : `${isYesterday ? 'Yesterday' : 'Today'} · ${hh}:00`,
      aqi,
      pm25,
      category: categorizeAqi(aqi),
      classification: 'measured',
    };
  });
}

export const INITIAL_HOUSEHOLD_PROFILE: HouseholdProfile = {
  householdName: 'The Sharma Residence',
  primaryUserName: 'Ananya Sharma',
  location: 'Indiranagar, Bengaluru',
  cityShort: 'Bengaluru Central',
  adultsCount: 2,
  childrenCount: 1,
  seniorsCount: 1,
  sensitivities: ['Young Children', 'Pollen / Dust Allergies'],
  routines: ['morning-walk', 'metro-commute', 'school-dropoff'],
  equipment: ['HEPA Purifier', 'Cross-Ventilation'],
  budgetTier: 'Low-cost',
  schedule: {
    wakeSleep: '06:30 AM – 10:45 PM',
    commuteHours: '08:45 AM & 06:15 PM',
    exerciseWindow: '06:45 AM – 07:45 AM (Outdoor Park)',
  },
  notifications: {
    highAqiSpikeAlerts: true,
    cleanestWindowReminders: true,
    weeklyImpactSummary: false,
  },
  shareAggregateCircle: true,
  onboardingCompleted: true,
  members: [
    {
      id: 'kabir',
      name: 'Kabir (7 yrs)',
      initial: 'K',
      roleLabel: 'Child · 7y',
      ageLabel: '7 yrs',
      conditionLabel: 'Mild Asthma',
      sensitivityLevel: 'High Sensitivity',
      tags: ['Mild Asthma', 'PM2.5'],
      dailyGuidance:
        'Keep rescue inhaler in school bag. Request indoor physical education session during morning recess.',
      mobileGuidance:
        'Playground recess safe before 16:30. Keep classroom HEPA on fan speed 2.',
      roomMetricLabel: 'Nursery AQI: 18',
      iconName: 'child_care',
      accentTone: 'error',
    },
    {
      id: 'ananya',
      name: 'Ananya (Adult)',
      initial: 'A',
      roleLabel: 'Adult · Primary',
      conditionLabel: 'Active Runner',
      sensitivityLevel: 'Moderate Sensitivity',
      tags: ['Pollen', 'Runner'],
      dailyGuidance:
        'Outdoor 5k postponed. Clubhouse treadmill run or indoor yoga session suggested before 10 AM.',
      mobileGuidance:
        'Best 5k loop at Cubbon Park from 14:30. Ozone dips below 18 ppb during mid-run.',
      roomMetricLabel: 'Target Heart Effort: Safe',
      iconName: 'directions_run',
      accentTone: 'tertiary',
    },
    {
      id: 'maya',
      name: 'Grandma Maya (68 yrs)',
      initial: 'M',
      roleLabel: 'Senior · 68y',
      ageLabel: '68 yrs',
      conditionLabel: 'Respiratory Care',
      sensitivityLevel: 'High Sensitivity',
      tags: ['Asthma Care', 'Respiratory'],
      dailyGuidance:
        'Keep bedroom air purifier on Auto mode. Current indoor air index is safe at 24 AQI.',
      mobileGuidance:
        'Evening garden stroll discouraged after 18:00. Balcony air purifier on quiet night mode.',
      roomMetricLabel: 'Bedroom AQI: 21',
      iconName: 'medical_services',
      accentTone: 'secondary',
    },
  ],
};

export const INITIAL_PRIORITIES: PriorityRecommendation[] = [
  {
    id: 'p1',
    priorityNumber: 'Priority 01',
    category: 'Physical Well-being',
    title: 'Move morning walk indoors',
    description:
      'Ambient PM2.5 at 168 will trigger respiratory strain during aerobic exertion. Shift Aarav and your brisk walk to the community clubhouse gym.',
    actionLabel: 'Set 7:30 AM Gym Reminder',
    completedLabel: '7:30 AM Reminder Set',
    iconName: 'fitness_center',
    tone: 'tertiary',
    mobileTitle: 'Outdoor Aerobic Window',
    mobileTimeWindow: '14:30 – 15:30 (Today)',
    mobileBadge: 'High Value',
    mobileDescription:
      'Plan school pickup walks or park runs now. Solar thermal chimney effect has pushed particulate layers above 80m.',
    mobileActionLabel: 'Add to Family Calendar',
    actionType: 'reminder',
  },
  {
    id: 'p2',
    priorityNumber: 'Priority 02',
    category: 'Indoor Protection',
    title: 'Check indoor air sources & seal kitchen',
    description:
      'Breakfast tadka and frying will spike indoor VOCs by 4x. Keep kitchen chimney at Max speed and seal dining corridor doors.',
    actionLabel: 'Turn Living Purifier to Boost',
    completedLabel: 'Living Purifier Boosting',
    iconName: 'skillet',
    tone: 'secondary',
    mobileTitle: 'Kitchen Exhaust Pre-boost',
    mobileTimeWindow: 'Auto-trigger at 19:15',
    mobileBadge: 'Indoor Safeguard',
    mobileDescription:
      'Evening frying creates an average spike of 140 AQI indoors. Aira can initiate negative-pressure zone 15 mins prior.',
    mobileActionLabel: 'Arm Kitchen Purifier',
    actionType: 'purifier-boost',
  },
  {
    id: 'p3',
    priorityNumber: 'Priority 03',
    category: 'Transit Defense',
    title: 'Plan a cleaner school commute',
    description:
      'Heavy ring-road congestion expected at 8:15 AM. Recirculate cabin AC mode and equip Kabir with child-fit N95 mask for school drop.',
    actionLabel: 'View Low-Exposure Route',
    completedLabel: 'Route Brief Open',
    iconName: 'directions_car',
    tone: 'neutral',
    mobileTitle: 'Shift Evening Commute',
    mobileTimeWindow: 'Depart at 17:40 instead of 18:00',
    mobileBadge: '-35% PM2.5',
    mobileDescription:
      'Leaving 20 minutes earlier bypasses the idling traffic buildup along Hosur corridor, reducing alveolar soot exposure significantly.',
    mobileActionLabel: 'Set Departure Reminder',
    actionType: 'route-view',
  },
];

export const ROUTINE_ORIGINAL_SLOTS: RoutineSlot[] = [
  {
    id: 'orig-1',
    time: '07:30',
    title: 'Morning Run · Cubbon Park',
    subtitle: 'Heavy breathing during 168 AQI peak',
    metricBadge: '168 AQI',
    modeTag: 'High Exposure',
    iconName: 'directions_run',
    mobileTitle: 'Morning 6km Road Run',
    mobileBadge: 'High Exposure',
    mobileLocation: 'Cubbon Road · AQI 168',
    mobileDesc:
      'Deep breathing during acute temperature inversion leads to elevated PM2.5 lung retention.',
    mobileMetric: '112 µg/m³ high particulate load',
    mobileDuration: '35 min',
  },
  {
    id: 'orig-2',
    time: '09:00',
    title: 'Commute · Solo Car',
    subtitle: '42 min in stop-and-go traffic',
    metricBadge: '1.8 kg CO₂e',
    modeTag: 'High Emission',
    iconName: 'directions_car',
    mobileTitle: 'Solo Car Commute',
    mobileBadge: 'High Emission',
    mobileLocation: 'MG Road Jam · +2.4 kg CO2e',
    mobileDesc:
      'Stuck in 42-minute bumper-to-bumper queue. Cabin filters overwhelmed by vehicle exhaust.',
    mobileMetric: '42 min idling in traffic grid',
    mobileDuration: '42 min',
  },
  {
    id: 'orig-3',
    time: '13:00',
    title: 'Outdoor Errands · Auto',
    subtitle: 'Open-cabin road dust exposure',
    metricBadge: '0.6 kg CO₂e',
    modeTag: 'Indoor Lull',
    iconName: 'laptop_mac',
    mobileTitle: 'Desk Bound Work Block',
    mobileBadge: 'Indoor Lull',
    mobileLocation: 'Office Desk · Static',
    mobileDesc:
      'Misses the cleanest outdoor atmospheric window when tropospheric mixing height is highest.',
    mobileMetric: 'Zero direct sunlight exposure',
    mobileDuration: '120 min',
  },
  {
    id: 'orig-4',
    time: '18:30',
    title: 'Evening Walk · Main Road',
    subtitle: 'Post-sunset inversion buildup',
    metricBadge: '154 AQI',
    modeTag: 'Smog Trap',
    iconName: 'fitness_center',
    mobileTitle: 'Evening Calisthenics Park',
    mobileBadge: 'Smog Trap',
    mobileLocation: 'Outdoor Gym · AQI 155',
    mobileDesc:
      'High particulate exposure as heavy diesel delivery fleets enter city limits post-7pm.',
    mobileMetric: 'Post-sunset particulate spikes',
    mobileDuration: '40 min',
  },
];

export const ROUTINE_SUGGESTED_SLOTS: RoutineSlot[] = [
  {
    id: 'sug-1',
    time: '07:30',
    title: 'Indoor Mobility & Yoga',
    subtitle: 'Purified living room (32 AQI) · Mode switch',
    metricBadge: '32 AQI',
    modeTag: 'Shifted Indoor',
    iconName: 'self_improvement',
    mobileTitle: 'Mobility & Vinyasa Flow',
    mobileBadge: 'Shifted Indoor',
    mobileLocation: 'Living Rm · AQI 32',
    mobileDesc:
      'Living Room HEPA filter boosted to Stage 3. Avoids outdoor smog peak of 168 AQI.',
    mobileMetric: '74 μg/m³ exposure averted',
    mobileDuration: '45 min',
  },
  {
    id: 'sug-2',
    time: '09:00',
    title: 'Metro + 6-min Shaded Walk',
    subtitle: 'Replaces solo car · Cuts 1.5 kg CO₂e',
    metricBadge: '−82% CO₂e',
    modeTag: 'Smart Transit',
    iconName: 'directions_subway',
    mobileTitle: 'Metro Line + 6-min Canopy Walk',
    mobileBadge: 'Smart Transit',
    mobileLocation: '-1.5 kg CO2e',
    mobileDesc:
      'Bypasses ring road bottleneck idling. Filtered cabin transit with green corridor transfer.',
    mobileMetric: 'Cubbon Park Green Link',
    hasPhoto: true,
  },
  {
    id: 'sug-3',
    time: '15:00',
    title: 'Outdoor Run & Errands',
    subtitle: 'Shifted to Cleanest Window · Time shift',
    metricBadge: '110 AQI',
    modeTag: 'Gold Window',
    iconName: 'directions_run',
    mobileTitle: '5 km Shaded Tempo Run',
    mobileBadge: 'Gold Window',
    mobileLocation: 'Cubbon Track · 110 AQI',
    mobileDesc:
      'Peak daytime solar lift has dispersed boundary-layer smog. Lowest lung burden window of the day.',
    mobileMetric: '35% more lung clearance capacity',
    mobileDuration: '28 min',
  },
  {
    id: 'sug-4',
    time: '19:30',
    title: 'Indoor Stretch & Breathwork',
    subtitle: 'Avoids evening traffic inversion',
    metricBadge: '34 AQI',
    modeTag: 'Twilight Haven',
    iconName: 'spa',
    mobileTitle: 'Restorative Indoor Unwind',
    mobileBadge: 'Twilight Haven',
    mobileLocation: 'Outdoor Smog 155',
    mobileDesc:
      'Sunset cools earth surface, trapping fresh diesel emissions. Windows auto-latched; ionizer idling.',
    mobileMetric: 'Protected evening recovery',
    mobileDuration: '30 min',
  },
];

export const ACTIVITY_WINDOWS: ActivityWindowCard[] = [
  {
    id: 'w1',
    activity: 'Walking',
    timeWindow: '14:30 – 15:30',
    description: 'Tree-lined residential loop during peak afternoon dispersion (110 AQI).',
    iconName: 'directions_walk',
    tone: 'secondary',
  },
  {
    id: 'w2',
    activity: 'Commuting',
    timeWindow: '09:00 & 18:15',
    description: 'Metro + short walk avoids arterial congestion and cuts 1.5 kg CO₂e.',
    iconName: 'subway',
    tone: 'primary',
  },
  {
    id: 'w3',
    activity: 'Exercising',
    timeWindow: '07:30 · Indoor',
    description: 'Swap morning outdoor cardio for indoor mobility; run at 15:00 instead.',
    iconName: 'self_improvement',
    tone: 'tertiary',
  },
  {
    id: 'w4',
    activity: 'Outdoor Chores',
    timeWindow: '15:30 – 16:00',
    description: 'Batch grocery pickup on foot while AQI is at its daily minimum.',
    iconName: 'local_mall',
    tone: 'neutral',
  },
];

export const INITIAL_INDOOR_ZONES: IndoorZoneTelemetry[] = [
  {
    id: 'living-room',
    name: 'Living Room',
    aqi: 24,
    pm25: 6,
    humidity: 48,
    tempC: 23.8,
    statusLabel: 'Pure',
    freshnessLabel: 'Measured 2m ago',
    classification: 'measured',
    isPaired: true,
    modeLabel: 'Eco Active',
    filterEfficiency: 94,
  },
  {
    id: 'nursery',
    name: 'Nursery',
    aqi: 19,
    pm25: 4,
    humidity: 51,
    tempC: 23.2,
    statusLabel: 'Pure',
    freshnessLabel: 'Measured 1m ago',
    classification: 'measured',
    isPaired: true,
    modeLabel: 'Quiet Night',
    filterEfficiency: 97,
  },
  {
    id: 'kitchen',
    name: 'Kitchen',
    aqi: 48,
    pm25: 14,
    humidity: 56,
    tempC: 25.1,
    statusLabel: 'Moderate',
    freshnessLabel: 'Estimated · Cooking',
    classification: 'estimate',
    note: 'Est. from stove activity',
    isPaired: true,
    modeLabel: 'Extracting',
  },
  {
    id: 'guest-bedroom',
    name: 'Guest Bedroom',
    aqi: null,
    pm25: null,
    humidity: null,
    tempC: null,
    statusLabel: 'Unavailable',
    freshnessLabel: 'No sensor connected',
    classification: 'unavailable',
    note: 'No telemetry device linked to this micro-zone.',
    isPaired: false,
  },
];

export const INITIAL_INDOOR_ACTIONS: IndoorPriorityAction[] = [
  {
    id: 'ia-1',
    order: 1,
    title: 'Run kitchen exhaust on high',
    description: 'Clears cooking aerosols before they drift into the Living Room.',
    mobileDescription:
      'Thermal plumes during sautéing quickly cross into the hallway. Exhaust prevents oil droplet nucleation.',
    timingLabel: 'Immediate',
    iconName: 'mode_fan',
    done: false,
    snoozed: false,
  },
  {
    id: 'ia-2',
    order: 2,
    title: 'Keep balcony doors sealed',
    description: 'Outdoor AQI is 68; wait until 14:00 for cross-ventilation.',
    mobileDescription:
      'City ambient particulates are 3.8× higher than your interior sanctuary. Let the HEPA stages recycle current air.',
    timingLabel: 'Until 14:00',
    iconName: 'door_front',
    done: false,
    snoozed: false,
  },
  {
    id: 'ia-3',
    order: 3,
    title: 'Damp-wipe entry console',
    description: 'Prevents settled outdoor dust from resuspending indoors.',
    mobileDescription:
      "Dry dusting resuspends settled coarse particles into children's breathing zone. Use a microfiber cloth.",
    timingLabel: 'Prevents Dust',
    iconName: 'cleaning_services',
    done: false,
    snoozed: false,
  },
];

export const INDOOR_HABITS: IndoorHabitItem[] = [
  {
    id: 'hab-free-1',
    tier: 'free',
    categoryTitle: 'Cooking',
    mobileTitle: 'Cross-Ventilation Flush',
    description:
      'Cover pans with lids while simmering and switch on the exhaust fan 5 minutes before lighting the stove.',
    mobileDetail:
      'Open opposite windows for precisely 8 minutes when city AQI drops below 45. Creates an efficient pressure differential that exhausts trapped VOCs without cooling floors.',
    iconName: 'skillet',
  },
  {
    id: 'hab-free-2',
    tier: 'free',
    categoryTitle: 'Cleaning',
    mobileTitle: 'Shoe-Free Entry Boundary',
    description:
      'Use unscented castile soap or plain water instead of aerosol sprays, which release VOCs indoors.',
    mobileDetail:
      'Street shoes carry 85% of outdoor polycyclic aromatic hydrocarbons into rugs. Establish a 1-meter shoe boundary inside the entryway.',
    iconName: 'cleaning_services',
  },
  {
    id: 'hab-free-3',
    tier: 'free',
    categoryTitle: 'Dust Management',
    mobileTitle: 'Damp Floor Mopping',
    description:
      'Wet-mop hard floors and wipe sills with a damp cloth rather than dry sweeping, which kicks fine dust back into the air.',
    mobileDetail:
      'Damp wiping captures settled coarse particulate matter instead of dispersing it into lower breathing zones.',
    iconName: 'mop',
  },
  {
    id: 'hab-free-4',
    tier: 'free',
    categoryTitle: 'Ventilation',
    mobileTitle: 'Timed Afternoon Flush',
    description:
      'Time cross-ventilation for 14:00–17:00 when outdoor traffic pollution disperses and AQI dips.',
    mobileDetail:
      'Keep cross-breeze windows latched during early morning and late evening thermal inversions.',
    iconName: 'window',
  },
  {
    id: 'hab-low-1',
    tier: 'low-cost',
    categoryTitle: 'Cooking',
    mobileTitle: 'Splatter Screen & High Smoke Point',
    description:
      'Use a splatter screen when frying and switch to high-smoke-point oils to cut ultrafine particle bursts.',
    mobileDetail:
      'Reduces thermal aerosol bursts during frying and high-heat tempering.',
    iconName: 'skillet',
  },
  {
    id: 'hab-low-2',
    tier: 'low-cost',
    categoryTitle: 'Cleaning',
    mobileTitle: 'Microfiber Damp Sweeping',
    description:
      'Stock washable microfiber cloths that trap 0.3µm+ dust particles without chemical sprays.',
    mobileDetail:
      'Replace dry brooms with reusable electrostatic microfiber pads moistened with tap water. Captures settled ultra-fine particles rather than billowing them.',
    iconName: 'water_drop',
  },
  {
    id: 'hab-low-3',
    tier: 'low-cost',
    categoryTitle: 'Dust Management',
    mobileTitle: 'Entrance Coir Trap',
    description:
      'Place coir or rubberized doormat traps at the main entrance and enforce a shoes-off indoor zone.',
    mobileDetail:
      'Stops coarse street dust at the threshold before it reaches carpets and sofas.',
    iconName: 'mop',
  },
  {
    id: 'hab-low-4',
    tier: 'low-cost',
    categoryTitle: 'Ventilation',
    mobileTitle: 'Felt Window Weather-strips',
    description:
      'Apply inexpensive foam weatherstripping to balcony door gaps to block overnight smog infiltration.',
    mobileDetail:
      'Inexpensive high-density wool pile sealing strips along balcony track crevices reduce particulate infiltration by up to 34% during dust storms.',
    iconName: 'door_sliding',
  },
  {
    id: 'hab-eq-1',
    tier: 'equipment',
    categoryTitle: 'Cooking',
    mobileTitle: 'True HEPA H13 Cycle',
    description:
      'Set your Living Room HEPA purifier to Turbo for 20 minutes after cooking to clear drifting PM2.5.',
    mobileDetail:
      'Keep main purifier on automated low-draw circulation 24/7. Short bursts at maximum power consume more energy and create acoustic fatigue.',
    iconName: 'filter_alt',
  },
  {
    id: 'hab-eq-2',
    tier: 'equipment',
    categoryTitle: 'Cleaning',
    mobileTitle: 'Sealed HEPA Vacuuming',
    description:
      'Vacuum rugs and upholstery weekly using a sealed HEPA-filter vacuum cleaner.',
    mobileDetail:
      'Prevents exhaust leaks from pushing ultrafine allergens back into bedroom air.',
    iconName: 'cleaning_services',
  },
  {
    id: 'hab-eq-3',
    tier: 'equipment',
    categoryTitle: 'Dust Management',
    mobileTitle: 'Pre-Filter Mesh Rinse',
    description:
      "Rinse or vacuum your purifier's pre-filter mesh every 14 days to maintain peak airflow and CADR.",
    mobileDetail:
      'Keeps clean air delivery rate steady without straining the purifier fan motor.',
    iconName: 'mop',
  },
  {
    id: 'hab-eq-4',
    tier: 'equipment',
    categoryTitle: 'Ventilation',
    mobileTitle: 'Laser Particle Calibration',
    description:
      'Keep the Living Room Purifier on Eco Auto (32 AQI target) while windows remain closed.',
    mobileDetail:
      'Clean your optical PM2.5 photometer sensors every 6 months using clean dry compressed air to clear lens lint buildup.',
    iconName: 'sensors',
  },
];

export const INITIAL_WEEKLY_RHYTHM: WeeklyRhythmBar[] = [
  { day: 'Mon', actionsHeight: 60, hoursHeight: 40, actionsCount: 1, hoursShifted: 0.7 },
  { day: 'Tue', actionsHeight: 30, hoursHeight: 30, actionsCount: 1, hoursShifted: 0.5 },
  { day: 'Wed', actionsHeight: 90, hoursHeight: 70, actionsCount: 2, hoursShifted: 1.2 },
  { day: 'Thu', actionsHeight: 60, hoursHeight: 50, actionsCount: 1, hoursShifted: 0.8 },
  { day: 'Fri', actionsHeight: 0, hoursHeight: 20, actionsCount: 0, hoursShifted: 0.3 },
  { day: 'Sat', actionsHeight: 80, hoursHeight: 60, actionsCount: 1, hoursShifted: 1.0 },
  {
    day: 'Today',
    actionsHeight: 120,
    hoursHeight: 95,
    actionsCount: 2,
    hoursShifted: 1.5,
    isToday: true,
  },
];

export const INITIAL_IMPACT_RECEIPTS: ImpactReceiptItem[] = [
  {
    id: 'rec-1',
    title: 'Namma Metro Commute',
    timestampLabel: 'Today · 9:15 AM',
    period: 'today',
    badgeLabel: 'Estimate',
    badgeTone: 'estimate',
    impactValueLabel: '~1.2 kg CO₂e avoided',
    contextLabel: '8 km trip',
    basisTitle: 'Calculation Basis:',
    basisDetail:
      'Assumes 8 km solo petrol car trip replaced by metro rail; car emission factor 0.19 kg CO₂e/km minus metro per-passenger share of 0.04 kg CO₂e/km.',
    iconName: 'directions_subway',
  },
  {
    id: 'rec-2',
    title: 'Wet Mopping Living Area',
    timestampLabel: 'Today · 11:30 AM',
    period: 'today',
    badgeLabel: 'Habit',
    badgeTone: 'habit',
    impactValueLabel: 'Reduced indoor dust resuspension',
    contextLabel: '25 mins',
    basisTitle: 'Why it matters:',
    basisDetail:
      'Damp mopping captures settled particulate matter rather than kicking it back into the breathing zone. No CO₂e estimate is claimed for this household habit.',
    iconName: 'mop',
  },
  {
    id: 'rec-3',
    title: 'Shifted Cross-Ventilation',
    timestampLabel: 'Yesterday · 2:15 PM',
    period: 'week',
    badgeLabel: 'Time Shift',
    badgeTone: 'time-shift',
    impactValueLabel: '1.5 hrs shifted to cleaner window',
    contextLabel: 'Afternoon',
    basisTitle: 'Timing Basis:',
    basisDetail:
      'Windows were opened during the 2:00 PM – 3:30 PM forecast dip instead of the 8:00 AM morning traffic peak.',
    iconName: 'window',
  },
  {
    id: 'rec-4',
    title: 'Namma Metro Commute',
    timestampLabel: 'Thu, Oct 17 · 8:50 AM',
    period: 'week',
    badgeLabel: 'Estimate',
    badgeTone: 'estimate',
    impactValueLabel: '~1.2 kg CO₂e avoided',
    contextLabel: '8 km trip',
    basisTitle: 'Calculation Basis:',
    basisDetail:
      'Assumes 8 km solo petrol car trip replaced by metro rail; car emission factor 0.19 kg CO₂e/km minus metro per-passenger share of 0.04 kg CO₂e/km.',
    iconName: 'directions_subway',
  },
];

export const INITIAL_CHALLENGES: CommunityChallenge[] = [
  {
    id: 'chal-1',
    category: 'Mobility',
    timeframe: 'Ends Sunday',
    title: 'Car-Free Morning Commute Week',
    mobileTitle: 'Car-Free Morning Commute Week',
    description:
      'Swap solo car trips before 10:00 AM for walking, cycling, or metro rides. Only your aggregate distance is added to the Indiranagar total.',
    mobileDescription:
      'Opt for walking, metro, or cycling for short errands within 3km radius before 11:00 AM.',
    householdsCount: 86,
    progressText: '2,140 km logged',
    mobileHighlight: '2,140 km logged',
    joined: true,
    iconName: 'pedal_bike',
    tone: 'secondary',
  },
  {
    id: 'chal-2',
    category: 'School Zone',
    timeframe: 'Ongoing',
    title: 'No-Idling School Zone',
    mobileTitle: 'No-Idling School Gate Zone',
    description:
      'Switch off engines while waiting at school gates along 12th Main. Protects children from concentrated tailpipe PM2.5 spikes.',
    mobileDescription:
      'Turn off engines while waiting during morning pickup near National Public School & Sophia perimeter.',
    householdsCount: 54,
    progressText: '~410 idle-free mins',
    mobileHighlight: '41% peak drop',
    joined: false,
    iconName: 'school',
    tone: 'tertiary',
  },
  {
    id: 'chal-3',
    category: 'Indoor Habit',
    timeframe: '14-Day Streak',
    title: 'Clean Cooking & Exhaust Habit',
    mobileTitle: 'Clean Cooking & Exhaust Habit',
    description:
      'Run kitchen exhausts 10 minutes before and after high-heat cooking to keep indoor NO2 and fine aerosols from drifting.',
    mobileDescription:
      'Run your exhaust hood 10 mins before & after frying to prevent shared ventilation corridor buildup.',
    householdsCount: 98,
    progressText: '92% daily consistency',
    mobileHighlight: 'Top Ranked',
    joined: false,
    iconName: 'mode_fan',
    tone: 'primary',
  },
];

export const INITIAL_NEIGHBOURHOOD_ACTIVITIES: NeighbourhoodActivity[] = [
  {
    id: 'act-1',
    title: 'Morning Walkpool to 100ft Road',
    mobileTitle: 'Morning Walkpool',
    subtitle: '7:30 AM · Low-traffic shaded route',
    mobileSubtitle: 'Shaded tree canopies · 7:30 AM daily',
    iconName: 'directions_walk',
    pledged: false,
    toastText: 'Joined morning walkpool group route',
  },
  {
    id: 'act-2',
    title: 'Weekend Tree-Canopy Watering',
    mobileTitle: 'Weekend Tree-Care Walk',
    subtitle: 'Supports young avenue saplings',
    mobileSubtitle: 'Water young avenue saplings · Sat 8 AM',
    iconName: 'park',
    pledged: false,
    toastText: 'Reminder set for Saturday sapling care',
  },
  {
    id: 'act-3',
    title: 'EV & Cycle-Only Errand Hour',
    mobileTitle: 'EV & Cycle-Only Errands',
    subtitle: 'Combine grocery runs after 6:00 PM',
    mobileSubtitle: 'Quiet market runs after 6:00 PM',
    iconName: 'electric_moped',
    pledged: false,
    toastText: 'Pledged EV-only evening errands',
  },
];

export const INITIAL_CHAT_HISTORY: ChatMessage[] = [
  {
    id: 'msg-1',
    sender: 'user',
    text: "We want to take Aarav to the park this afternoon, and I'm about to start cooking dinner. What's the best plan for our air today?",
    timestamp: '4:18 PM',
  },
  {
    id: 'msg-2',
    sender: 'aira',
    text: "Right now is actually your clearest outdoor window before evening traffic peaks. Outdoor PM2.5 in Indiranagar has dipped to 21 µg/m³ (AQI 68 · Moderate forecast window), aided by a light 14 km/h easterly breeze.",
    secondaryText:
      "For dinner prep, I recommend sealing the balcony doors by 6:00 PM and pre-boosting your kitchen-adjacent purifier so cooking aerosols don't linger into bedtime.",
    timestamp: '4:18 PM',
    sourceAttribution:
      'Based on Indiranagar CPCB Station (Sample) & Living Room Node · Updated 12 mins ago',
    cards: [
      {
        id: 'card-outdoor',
        eyebrow: 'Outdoor Window',
        badge: 'Optimal Now',
        title: '4:15 PM – 5:45 PM',
        description:
          "Best 90-minute window for Aarav's park play before evening rush-hour particulate buildup.",
        footerLeft: 'Peak Wind: 14 km/h E',
        actionLabel: 'Set 5:30 PM Alert',
        completedLabel: 'Alert Set for 5:30 PM',
        iconName: 'wb_sunny',
        tone: 'secondary',
        actionKind: 'park-alert',
      },
      {
        id: 'card-indoor',
        eyebrow: 'Indoor Action',
        badge: 'Pre-Cook Prep',
        title: 'Living Room Purifier',
        description:
          'Switch from Eco (32 AQI) to Medium-High for 30 mins while cooking to capture fine oil aerosols.',
        footerLeft: 'Est. Energy: 18W',
        actionLabel: 'Boost Purifier',
        completedLabel: 'Purifier Boosted',
        iconName: 'mode_fan',
        tone: 'tertiary',
        actionKind: 'purifier-boost',
      },
    ],
  },
];

export const INITIAL_DATA_SOURCES: DataSourceStatus[] = [
  {
    id: 'ds-cpcb',
    name: 'CPCB / OpenAQ (Sample Feed)',
    subtitle: 'Last synced 12 mins ago',
    statusLabel: 'Demo Verified',
    isLive: false,
  },
  {
    id: 'ds-indoor',
    name: 'Indoor Sensor Network',
    subtitle: 'Sample · 2 Nodes Connected',
    statusLabel: 'Simulated',
    isLive: true,
  },
];
