import type { PhoneDetectionFrameStats } from './phoneDetectionPrototype';

const STORAGE_VERSION = 1;
const STORAGE_PREFIX = 'eduflow:exam-object-check:client-state:';

type StateStorage = Pick<Storage, 'getItem' | 'setItem'>;

function storageKey(sessionId: string) {
  return `${STORAGE_PREFIX}${encodeURIComponent(sessionId)}`;
}

function isFrameStats(value: unknown): value is PhoneDetectionFrameStats {
  if (!value || typeof value !== 'object') return false;
  const stats = value as Record<string, unknown>;
  const numericFields = [
    'detected',
    'queued',
    'crop_failed_detected',
    'crop_failed_enqueued',
    'crop_failed_persisted',
    'crop_failed_unconfirmed',
    'backend_confirmed',
    'gemini_succeeded',
    'gemini_failed',
    'processing_failed',
    'server_pending',
    'pending',
    'delivery_unconfirmed',
    'cancelled_before_delivery',
  ];
  return typeof stats.frameId === 'string'
     && stats.frameId.length > 0
     && numericFields.every((field) => (
      typeof stats[field] === 'number'  && Number.isSafeInteger(stats[field])  && Number(stats[field]) >= 0
    ));
}

export function loadObjectDetectionClientState(
  sessionId: string,
  storage: StateStorage = window.sessionStorage,
): PhoneDetectionFrameStats[] {
  let serialized: string | null;
  try {
    serialized = storage.getItem(storageKey(sessionId));
  } catch (error) {
    throw new Error(`Could not read object-detection client state: ${String(error)}`);
  }
  if (serialized === null) return [];

  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch (error) {
    throw new Error(`Object-detection client state is invalid JSON: ${String(error)}`);
  }
  if (!value || typeof value !== 'object') {
    throw new Error('Object-detection client state has an invalid shape.');
  }
  const state = value as Record<string, unknown>;
  if (state.version !== STORAGE_VERSION || state.sessionId !== sessionId || !Array.isArray(state.frames)
    || !state.frames.every(isFrameStats)) {
    throw new Error('Object-detection client state has an unsupported version or invalid frame data.');
  }

  return state.frames.map((stored) => {
    const stats = { ...stored };
    if (stats.pending > 0) {
      const unsettledCropFailures = Math.max(
        0,
        stats.crop_failed_detected - stats.crop_failed_persisted - stats.crop_failed_unconfirmed,
      );
      stats.crop_failed_unconfirmed += unsettledCropFailures;
      stats.delivery_unconfirmed += stats.pending;
      stats.pending = 0;
    }
    return stats;
  });
}

export function saveObjectDetectionClientState(
  sessionId: string,
  frames: PhoneDetectionFrameStats[],
  storage: StateStorage = window.sessionStorage,
) {
  const state = JSON.stringify({
    version: STORAGE_VERSION,
    sessionId,
    updatedAt: new Date().toISOString(),
    frames,
  });
  try {
    storage.setItem(storageKey(sessionId), state);
  } catch (error) {
    throw new Error(`Could not persist object-detection client state: ${String(error)}`);
  }
}
