import type { ObjectDetection } from '@tensorflow-models/coco-ssd';
import {
  drawExactCrop,
  filterCellPhonePredictions,
  getExactCropRect,
  mapCocoSsdDetections,
  updateObjectTracks,
  type ObjectDetectionTrack,
} from './objectDetectionGeometry';
import type {
  ObjectEpisode,
  ObjectEpisodeClassification,
  ObjectEpisodeRuntimeTelemetry,
} from './objectEpisodeManager';
import type {
  ShadowAssociation,
  ShadowAssociationStatus,
  ShadowHandRegion,
} from '../../../objectDetectionLabShadow';

const EVIDENCE_MAX_EDGE = 512;
const EVIDENCE_MAX_BYTES = 500 * 1024;
const MIN_CROP_EDGE = 8;
export const PHONE_DETECTION_MODEL_BASE = 'lite_mobilenet_v2';

export type PhoneDetectionPrototypeStatus =
  | 'off'
  | 'loading'
  | 'active'
  | 'paused-qr'
  | 'paused-camera'
  | 'error';

export interface PhoneDetectionPrototypeMetrics {
  modelLoadMs: number | null;
  lastInferenceMs: number | null;
  inferenceCount: number;
  backend: string | null;
}

export interface PhoneDetectionFrameStats {
  frameId: string;
  detected: number;
  queued: number;
  crop_failed_detected: number;
  crop_failed_enqueued: number;
  crop_failed_persisted: number;
  crop_failed_unconfirmed: number;
  backend_confirmed: number;
  gemini_succeeded: number;
  gemini_failed: number;
  processing_failed: number;
  server_pending: number;
  pending: number;
  delivery_unconfirmed: number;
  cancelled_before_delivery: number;
}

export interface PhoneDetectionQueueStats {
  active: number;
  pending: number;
  waiting: number;
  outstanding: number;
  capacity: number;
  backpressure_paused: boolean;
  backpressure_pause_count: number;
}

export interface PhoneDetectionCropFailure {
  eventId: string;
  frameId: string;
  detectionIndex: number;
  detectedAt: string;
  label: string;
  score: number | null;
  bbox: [number, number, number, number] | null;
  frameWidth: number;
  frameHeight: number;
  frameDetectedCount: number;
  frameQueuedCount: number;
  wasQueued: boolean;
  durationMs: number;
  detectionMs: number;
  reason: string;
}

export interface PhoneDetectionDebugPrediction {
  sourceIndex: number;
  className: string;
  confidence: number | null;
  bbox: [number, number, number, number] | null;
  boundingBoxValid: boolean;
}

export type PhoneDetectionExclusionReason =
  | 'no-predictions'
  | 'all-boxes-queued'
  | 'invalid-boxes-reported'
  | 'shadow-only'
  | 'episode-managed';

export type PhoneDetectionObjectOutcome =
  | { status: 'complete'; classification: ObjectEpisodeClassification }
  | { status: 'gemini_failed' | 'processing_failed' | 'server_pending' };

export interface PhoneDetectionPrototypeDebug {
  frameId: string;
  frameWidth: number;
  frameHeight: number;
  frameReadyState: number;
  frameCurrentTime: number;
  rawPredictionCount: number;
  predictionCount: number;
  predictions: PhoneDetectionDebugPrediction[];
  frameStats: PhoneDetectionFrameStats[];
  queueStats: PhoneDetectionQueueStats;
  faceBusySkipCount: number;
  inferenceBusySkipCount: number;
  staleResultDiscardCount: number;
  exclusionReason: PhoneDetectionExclusionReason;
  associations?: ShadowAssociation[];
  hands?: ShadowHandRegion[];
  handCount?: number | null;
  handInferenceMs?: number | null;
  pipelineLatencyMs?: number | null;
  associationCounts?: Record<ShadowAssociationStatus, number>;
  episodes?: ObjectEpisode[];
}

export interface PhoneDetectionPrototypeControls {
  setEnabled: (enabled: boolean) => void;
  setQrUploadExpiry: (expiresAt: string | null) => void;
  setEssayCameraActive: (active: boolean) => void;
  stop: () => void;
}

export interface PhoneDetectionPrototypeCallbacks {
  onControls: (controls: PhoneDetectionPrototypeControls | null) => void;
  onStatus: (status: PhoneDetectionPrototypeStatus, error?: string) => void;
  onCandidate: (confidence: number | null) => void;
  onObject: (candidate: {
    eventId: string;
    frameId: string;
    detectionIndex: number;
    detectedAt: string;
    label: string;
    score: number | null;
    bbox: { x: number; y: number; width: number; height: number };
    frameWidth: number;
    frameHeight: number;
    frameDetectedCount: number;
    frameQueuedCount: number;
    durationMs: number;
    detectionMs: number;
    cropMs: number;
    image: Blob;
    signal: AbortSignal;
  }) => Promise<PhoneDetectionObjectOutcome>;
  onCropError: (failure: PhoneDetectionCropFailure, signal: AbortSignal) => Promise<void>;
  onEventError: (error: string) => void;
  onMetrics: (metrics: PhoneDetectionPrototypeMetrics) => void;
  onDebug: (debug: PhoneDetectionPrototypeDebug | null) => void;
  onFrameStats: (stats: PhoneDetectionFrameStats[]) => void;
  onEpisodeTelemetry?: (telemetry: ObjectEpisodeRuntimeTelemetry | null) => void;
}

export interface LoadedPhoneDetectionModel {
  model: ObjectDetection;
  modelBase: typeof PHONE_DETECTION_MODEL_BASE;
  loadMs: number;
  backend: string;
}

export interface PhoneDetectionFrameResult {
  predictions: PhoneDetectionDebugPrediction[];
  phonePredictions: PhoneDetectionDebugPrediction[];
  frame: HTMLCanvasElement;
  frameWidth: number;
  frameHeight: number;
  frameReadyState: number;
  frameCurrentTime: number;
  inferenceMs: number;
}

export async function loadPhoneDetectionModel(): Promise<LoadedPhoneDetectionModel> {
  const startedAt = performance.now();
  const [, , tf] = await Promise.all([
    import('@tensorflow/tfjs-backend-webgl'),
    import('@tensorflow/tfjs-backend-cpu'),
    import('@tensorflow/tfjs-core'),
  ]);
  const [{ load }] = await Promise.all([
    import('@tensorflow-models/coco-ssd'),
    tf.ready(),
  ]);
  const model = await load({ base: PHONE_DETECTION_MODEL_BASE });
  return {
    model,
    modelBase: PHONE_DETECTION_MODEL_BASE,
    loadMs: performance.now() - startedAt,
    backend: tf.getBackend() ?? 'unknown',
  };
}

export async function detectPhone(
  model: ObjectDetection,
  video: HTMLVideoElement,
): Promise<PhoneDetectionFrameResult> {
  const frameWidth = video.videoWidth;
  const frameHeight = video.videoHeight;
  const frameReadyState = video.readyState;
  const frameCurrentTime = video.currentTime;
  if (frameReadyState < HTMLMediaElement.HAVE_CURRENT_DATA || frameWidth <= 0 || frameHeight <= 0) {
    throw new Error(`Webcam frame is not ready (${frameWidth}x${frameHeight}, readyState ${frameReadyState}).`);
  }

  const frame = document.createElement('canvas');
  frame.width = frameWidth;
  frame.height = frameHeight;
  const frameContext = frame.getContext('2d');
  if (!frameContext) throw new Error('Không thể chụp frame camera để phát hiện vật thể.');
  frameContext.drawImage(video, 0, 0, frameWidth, frameHeight);

  const startedAt = performance.now();
  const detections = await model.detect(frame, 20, 0.01);
  const mappedPredictions = mapCocoSsdDetections(
    detections,
    frameWidth,
    frameHeight,
  );
  return {
    predictions: mappedPredictions,
    phonePredictions: filterCellPhonePredictions(mappedPredictions),
    frame,
    frameWidth,
    frameHeight,
    frameReadyState,
    frameCurrentTime,
    inferenceMs: performance.now() - startedAt,
  };
}

export function estimateObjectCropQuality(
  frame: HTMLCanvasElement,
  bbox: [number, number, number, number],
  confidence: number | null,
) {
  const crop = getExactCropRect(bbox, frame.width, frame.height, MIN_CROP_EDGE);
  if (!crop.ok) throw new Error(`Crop quality cannot be measured: ${crop.reason}.`);

  const sampleSize = 32;
  const sample = document.createElement('canvas');
  sample.width = sampleSize;
  sample.height = sampleSize;
  const context = sample.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not create the crop-quality sampling context.');
  context.drawImage(
    frame,
    crop.rect.x,
    crop.rect.y,
    crop.rect.width,
    crop.rect.height,
    0,
    0,
    sampleSize,
    sampleSize,
  );
  const pixels = context.getImageData(0, 0, sampleSize, sampleSize).data;
  const luminance = (x: number, y: number) => {
    const offset = (y * sampleSize + x) * 4;
    return (0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2]) / 255;
  };
  let luminanceSum = 0;
  for (let y = 0; y < sampleSize; y += 1) {
    for (let x = 0; x < sampleSize; x += 1) luminanceSum += luminance(x, y);
  }
  const meanLuminance = luminanceSum / (sampleSize * sampleSize);
  let edgeEnergy = 0;
  let edgeSamples = 0;
  for (let y = 1; y < sampleSize - 1; y += 1) {
    for (let x = 1; x < sampleSize - 1; x += 1) {
      edgeEnergy += Math.abs(
        4 * luminance(x, y)
        - luminance(x - 1, y)
        - luminance(x + 1, y)
        - luminance(x, y - 1)
        - luminance(x, y + 1),
      );
      edgeSamples += 1;
    }
  }
  const sharpnessScore = Math.min(1, (edgeEnergy / Math.max(1, edgeSamples)) * 3);
  const exposureScore = Math.max(0, 1 - Math.abs(meanLuminance - 0.5) * 2);
  const areaRatio = (crop.rect.width * crop.rect.height) / (frame.width * frame.height);
  const sizeScore = Math.min(1, Math.sqrt(areaRatio / 0.02));
  const confidenceScore = confidence === null ? 0.5 : Math.max(0, Math.min(1, confidence));
  return sharpnessScore * 0.6 + exposureScore * 0.2 + confidenceScore * 0.15 + sizeScore * 0.05;
}

export async function cropPhoneEvidence(
  frame: HTMLCanvasElement,
  bbox: [number, number, number, number],
): Promise<{ image: Blob; cropMs: number; cropBounds: [number, number, number, number] }> {
  const startedAt = performance.now();
  const crop = getExactCropRect(bbox, frame.width, frame.height, MIN_CROP_EDGE);
  if (!crop.ok) {
    throw new Error(`Crop không hợp lệ: ${crop.reason}.`);
  }
  const { rect } = crop;
  const scale = Math.min(1, EVIDENCE_MAX_EDGE / Math.max(rect.width, rect.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rect.width * scale));
  canvas.height = Math.max(1, Math.round(rect.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Không thể tạo vùng crop evidence.');
  drawExactCrop(context, frame, rect, canvas.width, canvas.height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('Không thể mã hóa ảnh evidence.'));
    }, 'image/jpeg', 0.8);
  });
  if (blob.size > EVIDENCE_MAX_BYTES) {
    throw new Error('Ảnh crop vượt quá giới hạn 500 KiB.');
  }
  return {
    image: blob,
    cropMs: performance.now() - startedAt,
    cropBounds: [rect.x, rect.y, rect.width, rect.height],
  };
}

export { updateObjectTracks };
export type { ObjectDetectionTrack };