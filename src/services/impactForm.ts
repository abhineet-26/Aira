import { buildImpactEventCreateRequest, ImpactEventFormDraft } from './adapters';
import type {
  BackendClientContextTag,
  BackendCommuteReplacementMode,
  BackendDisplacedVehicleMode,
  BackendIdlingContextKind,
  BackendImpactEventCreateRequest,
  BackendImpactEventType,
  BackendIndoorActionKind,
  BackendProtectionMeasureKind,
  BackendWindowShiftKind,
} from '../types/backend';

export interface ImpactLoggerFormState {
  confirmedCompleted: boolean;
  eventType: BackendImpactEventType | '';
  indoorActionKind: BackendIndoorActionKind | '';
  windowShiftKind: BackendWindowShiftKind | '';
  shiftedMinutes: string;
  protectionMeasure: BackendProtectionMeasureKind | '';
  replacementMode: BackendCommuteReplacementMode | '';
  displacedMode: BackendDisplacedVehicleMode;
  distanceKm: string;
  idlingContext: BackendIdlingContextKind | '';
  durationMinutes: string;
  clientContextTag: BackendClientContextTag | '';
}

const QUANTIFIABLE_COMMUTE_REPLACEMENTS = new Set<BackendCommuteReplacementMode>([
  'walk',
  'cycle',
  'suburban_rail',
]);

/**
 * Create an honest blank initial logger state with zero preselected actions,
 * zero hypothetical trip distances, `'unspecified'` displaced vehicle, and
 * unchecked confirmation attestation.
 */
export function createInitialImpactFormState(): ImpactLoggerFormState {
  return {
    confirmedCompleted: false,
    eventType: '',
    indoorActionKind: '',
    windowShiftKind: '',
    shiftedMinutes: '',
    protectionMeasure: '',
    replacementMode: '',
    displacedMode: 'unspecified',
    distanceKm: '',
    idlingContext: '',
    durationMinutes: '',
    clientContextTag: '',
  };
}

/**
 * Reset event-specific fields whenever the action category changes so stale
 * subtypes or numeric entries never carry across unrelated event types.
 */
export function resetImpactFormForEventType(
  nextEventType: BackendImpactEventType | ''
): ImpactLoggerFormState {
  return {
    ...createInitialImpactFormState(),
    eventType: nextEventType,
  };
}

export interface CommuteQuantificationPreview {
  canQuantify: boolean;
  summary: string;
}

/**
 * Describe transparently whether current commute inputs satisfy all requirements
 * for deterministic WRI India emissions quantification or will remain unquantified.
 */
export function assessCommuteQuantificationReadiness(
  state: Pick<ImpactLoggerFormState, 'replacementMode' | 'displacedMode' | 'distanceKm'>
): CommuteQuantificationPreview {
  if (!state.replacementMode) {
    return {
      canQuantify: false,
      summary: 'Select a replacement commute mode before logging.',
    };
  }
  if (!QUANTIFIABLE_COMMUTE_REPLACEMENTS.has(state.replacementMode)) {
    return {
      canQuantify: false,
      summary:
        'This replacement mode will be recorded honestly as an unquantified receipt (CO₂ = null) because no verified India-specific factor applies.',
    };
  }
  const hasSpecificVehicle = state.displacedMode !== 'unspecified';
  const rawDistance = state.distanceKm.trim();
  const parsedDistance = rawDistance === '' ? null : Number(rawDistance);
  const hasValidDistance =
    parsedDistance !== null &&
    Number.isFinite(parsedDistance) &&
    parsedDistance > 0 &&
    parsedDistance <= 500;

  if (!hasSpecificVehicle || !hasValidDistance) {
    return {
      canQuantify: false,
      summary:
        'Missing specific displaced vehicle and/or trip distance — this confirmed commute will be logged honestly as an unquantified receipt (CO₂ = null).',
    };
  }

  return {
    canQuantify: true,
    summary:
      'Replacement mode, specific displaced vehicle, and trip distance provided — backend will compute a deterministic tailpipe CO₂ estimate.',
  };
}

function parseOptionalPositiveInt(
  raw: string,
  opts: {
    min: number;
    max: number;
    label: string;
  }
): number | null {
  const { min, max, label } = opts;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} must be a whole number between ${min} and ${max}.`);
  }
  return parsed;
}

/**
 * Validate raw UI form state strictly without substituting default values,
 * then construct a strict `extra="forbid"` backend request payload.
 */
export function buildImpactRequestFromFormState(
  state: ImpactLoggerFormState,
  metadata: {
    occurredAt: string;
    timezone: string;
    idempotencyKey?: string | null;
    householdId?: string | null;
  }
): BackendImpactEventCreateRequest {
  if (state.confirmedCompleted !== true) {
    throw new Error('Please explicitly confirm that you actually completed this action.');
  }
  if (!state.eventType) {
    throw new Error('Select the completed action category before submitting.');
  }

  const draftBase = {
    confirmedCompleted: true as const,
    occurredAt: metadata.occurredAt,
    timezone: metadata.timezone,
    idempotencyKey: metadata.idempotencyKey ?? null,
    householdId: metadata.householdId ?? null,
    clientContextTag: state.clientContextTag || null,
  };

  let draft: ImpactEventFormDraft;

  switch (state.eventType) {
    case 'indoor_source_control': {
      if (!state.indoorActionKind) {
        throw new Error('Select the specific indoor source-control action completed.');
      }
      const durationMinutes = parseOptionalPositiveInt(state.durationMinutes, {
        min: 1,
        max: 1440,
        label: 'Duration (minutes)',
      });
      draft = {
        ...draftBase,
        eventType: 'indoor_source_control',
        indoorActionKind: state.indoorActionKind,
        durationMinutes,
      };
      break;
    }
    case 'clean_window_shift': {
      if (!state.windowShiftKind) {
        throw new Error('Select the clean-window shift action completed.');
      }
      if (state.shiftedMinutes.trim() === '') {
        throw new Error('Enter the shifted duration in minutes (5–720) before submitting.');
      }
      const shiftedMinutes = parseOptionalPositiveInt(state.shiftedMinutes, {
        min: 5,
        max: 720,
        label: 'Shifted duration (minutes)',
      });
      draft = {
        ...draftBase,
        eventType: 'clean_window_shift',
        windowShiftKind: state.windowShiftKind,
        shiftedMinutes,
      };
      break;
    }
    case 'mask_or_route_protection': {
      if (!state.protectionMeasure) {
        throw new Error('Select the protection measure used.');
      }
      const durationMinutes = parseOptionalPositiveInt(state.durationMinutes, {
        min: 1,
        max: 1440,
        label: 'Duration (minutes)',
      });
      draft = {
        ...draftBase,
        eventType: 'mask_or_route_protection',
        protectionMeasure: state.protectionMeasure,
        durationMinutes,
      };
      break;
    }
    case 'commute_mode_shift': {
      if (!state.replacementMode) {
        throw new Error('Select the replacement commute mode used.');
      }
      const rawDist = state.distanceKm.trim();
      let parsedDistance: number | null = null;
      if (rawDist !== '') {
        const num = Number(rawDist);
        if (!Number.isFinite(num) || num <= 0 || num > 500) {
          throw new Error('Distance must be greater than 0 and at most 500 km.');
        }
        parsedDistance = num;
      }
      draft = {
        ...draftBase,
        eventType: 'commute_mode_shift',
        replacementMode: state.replacementMode,
        displacedMode: state.displacedMode || 'unspecified',
        distanceKm: parsedDistance,
      };
      break;
    }
    case 'idling_avoidance': {
      if (!state.idlingContext) {
        throw new Error('Select the vehicle idling-avoidance context completed.');
      }
      const durationMinutes = parseOptionalPositiveInt(state.durationMinutes, {
        min: 1,
        max: 1440,
        label: 'Duration (minutes)',
      });
      draft = {
        ...draftBase,
        eventType: 'idling_avoidance',
        idlingContext: state.idlingContext,
        displacedMode: state.displacedMode || 'unspecified',
        durationMinutes,
      };
      break;
    }
  }

  return buildImpactEventCreateRequest(draft);
}
