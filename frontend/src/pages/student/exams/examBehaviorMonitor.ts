import type { FaceMesh as FaceMeshInstance } from '@mediapipe/face_mesh';
import faceMeshAssetsLoaderUrl from '@mediapipe/face_mesh/face_mesh_solution_packed_assets_loader.js?url';
import faceMeshWasmUrl from '@mediapipe/face_mesh/face_mesh_solution_wasm_bin.js?url';
import faceMeshWasmBinaryUrl from '@mediapipe/face_mesh/face_mesh_solution_wasm_bin.wasm?url';
import faceMeshSimdWasmUrl from '@mediapipe/face_mesh/face_mesh_solution_simd_wasm_bin.js?url';
import faceMeshSimdWasmBinaryUrl from '@mediapipe/face_mesh/face_mesh_solution_simd_wasm_bin.wasm?url';
import faceMeshGraphUrl from '@mediapipe/face_mesh/face_mesh.binarypb?url';
import faceMeshDataUrl from '@mediapipe/face_mesh/face_mesh_solution_simd_wasm_bin.data?url';
import faceMeshPackedDataUrl from '@mediapipe/face_mesh/face_mesh_solution_packed_assets.data?url';
import type { StudentExamBehaviorEventData } from '@/api/schoolApi';
import type {
  PhoneDetectionPrototypeCallbacks,
  PhoneDetectionPrototypeControls,
  PhoneDetectionPrototypeDebug,
  PhoneDetectionFrameStats,
  PhoneDetectionFrameResult,
  ObjectDetectionTrack,
} from './phoneDetectionPrototype';
import { estimateObjectCropQuality } from './phoneDetectionPrototype';
import {
  associateShadowPredictions,
  DEFAULT_SHADOW_ASSOCIATION_CONFIG,
  makeAmbiguousShadowAssociations,
  type ShadowAssociation,
  type ShadowAssociationStatus,
  type ShadowHandRegion,
  type ShadowAssociationTrack,
} from '../../../objectDetectionLabShadow';
import { loadLabHandLandmarker, type LoadedLabHandLandmarker } from '../../../objectDetectionLabHand';
import { EpisodeCropBlobCache } from '../../../objectDetectionLabEpisodeCache';
import { ObjectEpisodeManager } from './objectEpisodeManager';
import { SpeechActivityTracker } from './speechActivityTracker';
import {
  createBoundedTaskQueue,
  getPhoneCropRejectionReason,
  getSubmittableDetectionAssignments,
  reportInvalidDetectionBoxes,
} from './objectDetectionGeometry';
import {
  loadObjectDetectionClientState,
  saveObjectDetectionClientState,
} from './objectDetectionClientState';
import { isFaceMissingLongerThanThreshold } from '@/utils/examReviewCriteria';

type WebRtcVad = import('@ozymandiasthegreat/vad').VAD;

const PHONE_DETECTION_INTERVAL_MS = 400;
const PHONE_QUEUE_CAPACITY = 8;
const PHONE_QUEUE_RESUME_AT = 4;
const PHONE_QUEUE_STOP_DRAIN_TIMEOUT_MS = 5_000;
const PHONE_MODEL_LOAD_FACE_WAIT_TIMEOUT_MS = 2_000;

interface PhoneEpisodeCropMetadata {
  frameId: string;
  observedAt: number;
  frameWidth: number;
  frameHeight: number;
  frameDetectedCount: number;
  sourceIndex: number;
  label: string;
  score: number | null;
  bbox: [number, number, number, number];
  detectionMs: number;
  cropMs: number;
}

const faceMeshAssets: Record<string, string> = {
  'face_mesh_solution_packed_assets_loader.js': faceMeshAssetsLoaderUrl,
  'face_mesh_solution_wasm_bin.js': faceMeshWasmUrl,
  'face_mesh_solution_wasm_bin.wasm': faceMeshWasmBinaryUrl,
  'face_mesh_solution_simd_wasm_bin.js': faceMeshSimdWasmUrl,
  'face_mesh_solution_simd_wasm_bin.wasm': faceMeshSimdWasmBinaryUrl,
  'face_mesh.binarypb': faceMeshGraphUrl,
  'face_mesh_solution_simd_wasm_bin.data': faceMeshDataUrl,
  'face_mesh_solution_packed_assets.data': faceMeshPackedDataUrl,
};

interface ExamBehaviorMonitorOptions {
  sessionId: string;
  stream: MediaStream;
  monitorTabSwitch: boolean;
  monitorFace: boolean;
  monitorSpeech: boolean;
  sendEventToBackend: (eventData: StudentExamBehaviorEventData) => Promise<unknown>;
  onDetection: (eventData: StudentExamBehaviorEventData) => void;
  onReady: () => void;
  onError: (error: Error) => void;
  phoneDetectionPrototype?: PhoneDetectionPrototypeCallbacks;
  phoneDetectionMode?: 'live' | 'episode-live' | 'episode-shadow';
}

function resampleTo16kHz(input: Float32Array, sourceRate: number) {
  const outputLength = Math.floor(input.length * 16_000 / sourceRate);
  const output = new Float32Array(outputLength);
  for (let index = 0; index < outputLength; index += 1) {
    output[index] = input[Math.min(input.length - 1, Math.floor(index * sourceRate / 16_000))];
  }
  return output;
}

export async function startExamBehaviorMonitor({
  sessionId,
  stream,
  monitorTabSwitch,
  monitorFace,
  monitorSpeech,
  sendEventToBackend,
  onDetection,
  onReady,
  onError,
  phoneDetectionPrototype,
  phoneDetectionMode = 'live',
}: ExamBehaviorMonitorOptions) {
  let active = true;
  let faceLoopTimer = 0;
  let phoneLoopTimer = 0;
  let audioWatchdogTimer = 0;
  let faceProcessing = false;
  const faceIdleWaiters: Array<() => void> = [];
  let phoneInferenceProcessing = false;
  let faceProcessingFailed = false;
  let faceResultsReceived = false;
  let faceStartedAt = 0;
  let faceMesh: FaceMeshInstance | null = null;
  let faceVideo: HTMLVideoElement | null = null;
  let videoTrack: MediaStreamTrack | null = null;
  let audioContext: AudioContext | null = null;
  let audioSource: MediaStreamAudioSourceNode | null = null;
  let audioProcessor: ScriptProcessorNode | null = null;
  let audioTrack: MediaStreamTrack | null = null;
  let audioFramesReceived = false;
  let silentOutput: GainNode | null = null;
  let vad: WebRtcVad | null = null;
  let vadFailed = false;
  let hiddenAt: number | null = null;
  let faceCondition: { eventType: 'face_missing' | 'multiple_faces'; startedAt: number; sent: boolean } | null = null;
  const speechActivityTracker = new SpeechActivityTracker();
  const speechSamples: number[] = [];
  let phoneEnabled = false;
  let phoneQrExpiry = 0;
  let phoneEssayCameraActive = false;
  let phoneGeneration = 0;
  let phoneLastInferenceAt = 0;
  let phoneInferenceCount = 0;
  let phoneFaceBusySkipCount = 0;
  let phoneInferenceBusySkipCount = 0;
  let phoneQueueBackpressurePauseCount = 0;
  let phoneQueueBackpressurePaused = false;
  let phoneStaleResultDiscardCount = 0;
  let phoneModelLoadMs: number | null = null;
  let phoneLastInferenceMs: number | null = null;
  let phoneModelBackend: string | null = null;
  let phoneModel: import('@tensorflow-models/coco-ssd').ObjectDetection | null = null;
  let phoneHandModel: LoadedLabHandLandmarker | null = null;
  let phoneModelLoading: Promise<void> | null = null;
  let phoneDisposePending = false;
  let stopDrainPromise: Promise<void> | null = null;
  let phoneTracks: ObjectDetectionTrack[] = [];
  let phoneEpisodeManager = new ObjectEpisodeManager({
    maxRequestsPerEpisode: 1,
    maxRetriesPerEpisode: 0,
  });
  const phoneEpisodeCropCache = new EpisodeCropBlobCache();
  const phoneEpisodeCropMetadata = new Map<string, PhoneEpisodeCropMetadata>();
  const phoneEpisodeCropFailures = new Map<string, {
    sampleKey: string;
    reason: string;
    eventId: string;
  }>();
  const phoneEpisodeCropFailureReported = new Set<string>();
  const phoneEpisodeEventIds = new Map<string, string>();
  let phoneEpisodeFrameNumber = 0;
  let phoneHandTimestamp = 0;
  let phoneHandAssociationTracks: ShadowAssociationTrack[] = [];
  let nextPhoneHandAssociationTrackId = 1;
  let phoneHandModelLoadMs: number | null = null;
  let phoneHandFailureReported = false;
  let phoneCandidateConfidence: number | null = null;
  let phoneStatePersistenceFailed = false;
  let phoneControls: PhoneDetectionPrototypeControls | null = null;
  const phoneFrameStats = new Map<string, PhoneDetectionFrameStats>();
  if (phoneDetectionPrototype) {
    try {
      for (const stats of loadObjectDetectionClientState(sessionId)) {
        phoneFrameStats.set(stats.frameId, stats);
      }
      if (phoneFrameStats.size > 0) {
        saveObjectDetectionClientState(sessionId, [...phoneFrameStats.values()]);
      }
    } catch (error: unknown) {
      phoneStatePersistenceFailed = true;
      phoneDetectionPrototype.onEventError(
        error instanceof Error ? error.message : 'Could not restore object-detection client state.',
      );
    }
    phoneDetectionPrototype.onFrameStats([...phoneFrameStats.values()]);
  }
  const phoneProducers = new Set<Promise<void>>();
  let latestPhoneDebug: PhoneDetectionPrototypeDebug | null = null;
  const phoneSubmissionQueue = createBoundedTaskQueue(
    2,
    (error) => {
      phoneDetectionPrototype?.onEventError(
        error instanceof Error ? error.message : 'Unexpected object-check queue error.',
      );
    },
    PHONE_QUEUE_CAPACITY,
    () => publishPhoneDebug(),
  );

  const reportFailure = (message: string, error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    stopPhoneDetection('error', `${message}: ${detail}`);
    onError(new Error(`${message}: ${detail}`));
  };

  const isPhonePausedForQr = () => phoneQrExpiry > Date.now();

  const isPhoneDetectionAvailable = () => active
     && phoneEnabled
     && !phoneStatePersistenceFailed
     && !faceProcessingFailed
     && !isPhonePausedForQr()
     && !phoneEssayCameraActive
     && document.visibilityState !== 'hidden'
     && videoTrack?.readyState === 'live'
     && faceVideo?.readyState !== undefined
     && faceVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;

  const reportPhoneStatus = (error?: string) => {
    if (!phoneDetectionPrototype) return;
    if (error) {
      phoneDetectionPrototype.onStatus('error', error);
    } else if (!active || !phoneEnabled) {
      phoneDetectionPrototype.onStatus('off');
    } else if (isPhonePausedForQr()) {
      phoneDetectionPrototype.onStatus('paused-qr');
    } else if (phoneEssayCameraActive) {
      phoneDetectionPrototype.onStatus('paused-camera');
    } else if (phoneModelLoading || !phoneModel) {
      phoneDetectionPrototype.onStatus('loading');
    } else {
      phoneDetectionPrototype.onStatus('active');
    }
  };

  const reportPhoneMetrics = () => {
    phoneDetectionPrototype?.onMetrics({
      modelLoadMs: phoneModelLoadMs,
      lastInferenceMs: phoneLastInferenceMs,
      inferenceCount: phoneInferenceCount,
      backend: phoneModelBackend,
    });
  };

  const getPhoneQueueStats = () => ({
    active: phoneSubmissionQueue.activeCount,
    pending: phoneSubmissionQueue.pendingCount,
    waiting: phoneSubmissionQueue.blockedCount,
    outstanding: phoneSubmissionQueue.outstandingCount,
    capacity: phoneSubmissionQueue.maxOutstanding,
    backpressure_paused: phoneQueueBackpressurePaused,
    backpressure_pause_count: phoneQueueBackpressurePauseCount,
  });

  const publishPhoneDebug = () => {
    phoneDetectionPrototype?.onFrameStats(
      phoneDetectionMode !== 'live' ? [] : [...phoneFrameStats.values()],
    );
    if (!latestPhoneDebug) return;
    phoneDetectionPrototype?.onDebug({
      ...latestPhoneDebug,
      frameStats: phoneDetectionMode !== 'live' ? [] : [...phoneFrameStats.values()],
      queueStats: getPhoneQueueStats(),
    });
  };

  const trimPhoneFrameStats = () => {
    while (phoneFrameStats.size > 10) {
      const completedFrame = [...phoneFrameStats.entries()].find(([, stats]) => (
        stats.pending === 0
         && stats.crop_failed_unconfirmed === 0
         && stats.delivery_unconfirmed === 0
         && stats.cancelled_before_delivery === 0
      ));
      if (!completedFrame) return;
      phoneFrameStats.delete(completedFrame[0]);
    }
  };

  const persistPhoneFrameStats = () => {
    if (!phoneDetectionPrototype) return;
    try {
      saveObjectDetectionClientState(sessionId, [...phoneFrameStats.values()]);
    } catch (error: unknown) {
      phoneStatePersistenceFailed = true;
      phoneEnabled = false;
      phoneGeneration += 1;
      phoneDisposePending = true;
      phoneDetectionPrototype.onEventError(
        error instanceof Error ? error.message : 'Could not persist object-detection client state.',
      );
      phoneDetectionPrototype.onStatus(
        'error',
        'Object-detection state could not be saved; new inference has been stopped.',
      );
    }
  };

  const updatePhoneFrameStats = (
    frameId: string,
    increments: Partial<Record<Exclude<keyof PhoneDetectionFrameStats, 'frameId'>, number>>,
    settlePending = 1,
  ) => {
    const stats = phoneFrameStats.get(frameId);
    if (!stats) return;
    const updated: PhoneDetectionFrameStats = {
      ...stats,
      pending: Math.max(0, stats.pending - settlePending),
    };
    for (const field of Object.keys(increments) as Array<Exclude<keyof PhoneDetectionFrameStats, 'frameId'>>) {
      updated[field] += increments[field] ?? 0;
    }
    phoneFrameStats.set(frameId, updated);
    trimPhoneFrameStats();
    persistPhoneFrameStats();
    publishPhoneDebug();
  };

  const recordCropFailure = async (
    failure: Parameters<PhoneDetectionPrototypeCallbacks['onCropError']>[0],
    signal: AbortSignal,
    onPersisted: () => void,
    onUnconfirmed: () => void,
  ) => {
    try {
      await phoneDetectionPrototype?.onCropError(failure, signal);
      onPersisted();
    } catch (error: unknown) {
      onUnconfirmed();
      phoneDetectionPrototype?.onEventError(
        `Crop failure record was not confirmed for event ${failure.eventId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  };

  const resetPhoneCandidate = () => {
    phoneTracks = [];
    phoneHandAssociationTracks = [];
    nextPhoneHandAssociationTrackId = 1;
    phoneEpisodeManager = new ObjectEpisodeManager({
      maxRequestsPerEpisode: 1,
      maxRetriesPerEpisode: 0,
    });
    phoneEpisodeFrameNumber = 0;
    phoneEpisodeCropCache.reset();
    phoneEpisodeCropMetadata.clear();
    phoneEpisodeCropFailures.clear();
    phoneEpisodeCropFailureReported.clear();
    phoneEpisodeEventIds.clear();
    latestPhoneDebug = null;
    phoneCandidateConfidence = null;
    phoneDetectionPrototype?.onCandidate(null);
    phoneDetectionPrototype?.onDebug(null);
    phoneDetectionPrototype?.onFrameStats([...phoneFrameStats.values()]);
  };

  const disposePhoneModels = () => {
    if (phoneInferenceProcessing) {
      phoneDisposePending = true;
      return;
    }
    const model = phoneModel;
    const handModel = phoneHandModel;
    phoneModel = null;
    phoneHandModel = null;
    phoneDisposePending = false;
    try {
      model?.dispose();
    } catch (error: unknown) {
      phoneDetectionPrototype?.onEventError(
        `Could not dispose COCO-SSD model: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
    try {
      handModel?.landmarker.close();
    } catch (error: unknown) {
      phoneDetectionPrototype?.onEventError(
        `Could not close Hand Landmarker: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  };

  const stopPhoneDetection = (status: 'off' | 'error', error?: string) => {
    phoneEnabled = false;
    phoneGeneration += 1;
    resetPhoneCandidate();
    phoneDetectionPrototype?.onEpisodeTelemetry?.(null);
    disposePhoneModels();
    if (status === 'error') reportPhoneStatus(error ?? 'Phone detection stopped.');
    else reportPhoneStatus();
  };

  const waitForFaceIdle = () => {
    if (!faceProcessing) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timeoutId = 0;
      const finish = (idle: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        const waiterIndex = faceIdleWaiters.indexOf(onFaceIdle);
        if (waiterIndex >= 0) faceIdleWaiters.splice(waiterIndex, 1);
        resolve(idle);
      };
      const onFaceIdle = () => finish(true);
      faceIdleWaiters.push(onFaceIdle);
      timeoutId = window.setTimeout(() => finish(false), PHONE_MODEL_LOAD_FACE_WAIT_TIMEOUT_MS);
    });
  };

  const ensurePhoneModel = async () => {
    if (!phoneDetectionPrototype || !phoneEnabled || isPhonePausedForQr() || phoneEssayCameraActive) return;
    if (phoneModel  && (phoneDetectionMode === 'live' || phoneHandModel)) {
      reportPhoneStatus();
      return;
    }
    if (phoneModelLoading) return phoneModelLoading;

    reportPhoneStatus();
    const loadPromise = Promise.resolve().then(async () => {
      if (monitorFace  && !(await waitForFaceIdle())) {
        throw new Error('Face Mesh đang bận quá lâu; detector đã dừng để tránh xung đột tài nguyên.');
      }
      if (!active || !phoneEnabled) return;
      if (!phoneModel) {
        const { loadPhoneDetectionModel } = await import('./phoneDetectionPrototype');
        const loaded = await loadPhoneDetectionModel();
        if (!active || !phoneEnabled) {
          loaded.model.dispose();
          return;
        }
        phoneModel = loaded.model;
        phoneModelLoadMs = loaded.loadMs;
        phoneModelBackend = loaded.backend;
        reportPhoneMetrics();
      }
      if (phoneDetectionMode !== 'live'  && !phoneHandModel) {
        try {
          const handLoaded = await loadLabHandLandmarker();
          if (!active || !phoneEnabled) {
            handLoaded.landmarker.close();
            return;
          }
          phoneHandModel = handLoaded;
          phoneHandModelLoadMs = handLoaded.loadMs;
          phoneHandFailureReported = false;
        } catch (error: unknown) {
          phoneHandModel = null;
          phoneHandModelLoadMs = null;
          phoneHandFailureReported = true;
          if (phoneDetectionMode === 'episode-live') {
            stopPhoneDetection(
              'error',
              `Hand Landmarker is required for episode classification: ${
                error instanceof Error ? error.message : 'unknown load error'
              }`,
            );
            return;
          }
          phoneDetectionPrototype.onEventError(
            `Hand Landmarker unavailable; COCO detections remain AMBIGUOUS and continue through shadow fallback: ${
              error instanceof Error ? error.message : 'unknown error'
            }`,
          );
        }
      }
      reportPhoneStatus();
    }).catch((error: unknown) => {
      if (active  && phoneEnabled) {
        stopPhoneDetection(
          'error',
          error instanceof Error ? error.message : 'Không thể tải COCO-SSD Lite.',
        );
      }
    }).finally(() => {
      if (phoneModelLoading === loadPromise) phoneModelLoading = null;
      if (phoneEnabled  && active) reportPhoneStatus();
    });
    phoneModelLoading = loadPromise;
    return loadPromise;
  };

  const setPhoneDetectionEnabled = (enabled: boolean) => {
    if (!phoneDetectionPrototype) return;
    if (!enabled) {
      stopPhoneDetection('off');
      return;
    }
    if (phoneStatePersistenceFailed) {
      stopPhoneDetection('error', 'Object-detection client state could not be restored or saved.');
      return;
    }
    if (!active || faceProcessingFailed || videoTrack?.readyState !== 'live' || !faceVideo) {
      stopPhoneDetection('error', 'Webcam/Face Mesh không còn sẵn sàng.');
      return;
    }
    phoneEnabled = true;
    phoneGeneration += 1;
    phoneLastInferenceAt = performance.now();
    resetPhoneCandidate();
    reportPhoneStatus();
    void ensurePhoneModel();
  };

  const setPhoneQrExpiry = (expiresAt: string | null) => {
    const parsedExpiry = expiresAt ? Date.parse(expiresAt) : 0;
    const validExpiry = Number.isFinite(parsedExpiry)  && parsedExpiry > Date.now() ? parsedExpiry : 0;
    if (phoneQrExpiry === validExpiry) return;
    phoneQrExpiry = validExpiry;
    phoneGeneration += 1;
    phoneLastInferenceAt = performance.now();
    resetPhoneCandidate();
    reportPhoneStatus();
    if (phoneEnabled  && validExpiry === 0) void ensurePhoneModel();
  };

  const setPhoneEssayCameraActive = (activeCapture: boolean) => {
    if (phoneEssayCameraActive === activeCapture) return;
    phoneEssayCameraActive = activeCapture;
    phoneGeneration += 1;
    phoneLastInferenceAt = performance.now();
    resetPhoneCandidate();
    reportPhoneStatus();
    if (phoneEnabled  && !activeCapture) void ensurePhoneModel();
  };

  const createPhoneDetectionControls = () => {
    if (!phoneDetectionPrototype) return;
    phoneControls = {
      setEnabled: setPhoneDetectionEnabled,
      setQrUploadExpiry: setPhoneQrExpiry,
      setEssayCameraActive: setPhoneEssayCameraActive,
      stop: () => stopPhoneDetection('off'),
    };
    phoneDetectionPrototype.onControls(phoneControls);
    reportPhoneStatus();
  };

  const trimEpisodeCropMetadata = () => {
    const cachedSampleKeys = new Set(phoneEpisodeCropCache.list().map((entry) => entry.sampleKey));
    while (phoneEpisodeCropMetadata.size > 40) {
      const staleSampleKey = [...phoneEpisodeCropMetadata.keys()].find((key) => !cachedSampleKeys.has(key));
      if (!staleSampleKey) return;
      phoneEpisodeCropMetadata.delete(staleSampleKey);
      for (const [episodeId, failure] of phoneEpisodeCropFailures) {
        if (failure.sampleKey === staleSampleKey) phoneEpisodeCropFailures.delete(episodeId);
      }
    }
  };

  const cacheEpisodeBestCrops = async (
    result: PhoneDetectionFrameResult,
    frameId: string,
    observedAt: number,
    generation: number,
    cropFrame: typeof import('./phoneDetectionPrototype').cropPhoneEvidence,
  ) => {
    for (const episode of phoneEpisodeManager.getEpisodes()) {
      if (episode.state !== 'NEW'  && episode.state !== 'CANDIDATE') continue;
      const sample = episode.bestSample;
      if (sample.frameId !== frameId) continue;
      const sampleKey = `${sample.frameId}:${sample.sourceIndex}`;
      if (phoneEpisodeCropCache.get(episode.id, sampleKey)) continue;
      const metadata: PhoneEpisodeCropMetadata = {
        frameId,
        observedAt,
        frameWidth: result.frameWidth,
        frameHeight: result.frameHeight,
        frameDetectedCount: result.predictions.length,
        sourceIndex: sample.sourceIndex,
        label: sample.className,
        score: sample.confidence,
        bbox: [...sample.bbox],
        detectionMs: result.inferenceMs,
        cropMs: 0,
      };
      phoneEpisodeCropMetadata.set(sampleKey, metadata);
      try {
        const { image, cropMs, cropBounds } = await cropFrame(result.frame, sample.bbox);
        if (generation !== phoneGeneration || !active) return;
        const previous = phoneEpisodeCropCache.get(episode.id);
        phoneEpisodeCropCache.set({
          episodeId: episode.id,
          sampleKey,
          frameId,
          detectionIndex: sample.sourceIndex,
          bbox: [...sample.bbox],
          cropBounds,
          image,
        }, observedAt);
        metadata.cropMs = cropMs;
        if (previous  && previous.sampleKey !== sampleKey) {
          phoneEpisodeCropMetadata.delete(previous.sampleKey);
        }
        phoneEpisodeCropFailures.delete(episode.id);
      } catch (error: unknown) {
        if (generation !== phoneGeneration || !active) return;
        const reason = error instanceof Error ? error.message : 'unknown crop error';
        phoneEpisodeCropFailures.set(episode.id, {
          sampleKey,
          reason,
          eventId: phoneEpisodeCropFailures.get(episode.id)?.eventId ?? crypto.randomUUID(),
        });
        phoneDetectionPrototype?.onEventError(
          `Episode ${episode.id}, best crop from frame ${frameId} could not be created: ${reason}`,
        );
      }
    }
    trimEpisodeCropMetadata();
  };

  const reportEpisodeCropFailure = async (
    episodeId: string,
    failure: { sampleKey: string; reason: string; eventId: string },
    episode: ReturnType<typeof phoneEpisodeManager.getEpisodes>[number],
    generation: number,
  ) => {
    if (phoneEpisodeCropFailureReported.has(episodeId)) return;
    const metadata = phoneEpisodeCropMetadata.get(failure.sampleKey);
    if (!metadata || !phoneDetectionPrototype || generation !== phoneGeneration) return;
    phoneEpisodeCropFailureReported.add(episodeId);
    const cropFailure: Parameters<PhoneDetectionPrototypeCallbacks['onCropError']>[0] = {
      eventId: failure.eventId,
      frameId: metadata.frameId,
      detectionIndex: metadata.sourceIndex,
      detectedAt: new Date(metadata.observedAt).toISOString(),
      label: metadata.label,
      score: metadata.score,
      bbox: metadata.bbox,
      frameWidth: metadata.frameWidth,
      frameHeight: metadata.frameHeight,
      frameDetectedCount: metadata.frameDetectedCount,
      frameQueuedCount: 0,
      wasQueued: false,
      durationMs: Math.max(0, episode.lastSeenAt - episode.firstSeenAt),
      detectionMs: metadata.detectionMs,
      reason: failure.reason,
    };
    try {
      await phoneSubmissionQueue.enqueue(async (signal) => {
        if (signal.aborted || generation !== phoneGeneration || !isPhoneDetectionAvailable()) return;
        try {
          await phoneDetectionPrototype.onCropError(cropFailure, signal);
        } catch (error: unknown) {
          phoneDetectionPrototype.onEventError(
            `Crop-failure record for episode ${episodeId} was not confirmed: ${
              error instanceof Error ? error.message : 'unknown error'
            }`,
          );
        }
      }, () => {
        phoneDetectionPrototype?.onEventError(
          `Crop-failure record for episode ${episodeId} was cancelled before delivery.`,
        );
      });
    } catch (error: unknown) {
      phoneDetectionPrototype.onEventError(
        `Crop-failure record for episode ${episodeId} could not enter the delivery queue: ${
          error instanceof Error ? error.message : 'unknown queue error'
        }`,
      );
    }
  };

  const enqueueEpisodeClassification = async (
    episode: ReturnType<typeof phoneEpisodeManager.getEpisodes>[number],
    generation: number,
    observedAt: number,
  ) => {
    const sample = episode.bestSample;
    const sampleKey = `${sample.frameId}:${sample.sourceIndex}`;
    const crop = phoneEpisodeCropCache.get(episode.id, sampleKey);
    if (!crop) {
      let failure = phoneEpisodeCropFailures.get(episode.id);
      if (!failure  && phoneEpisodeCropMetadata.has(sampleKey)) {
        failure = {
          sampleKey,
          reason: 'Best crop expired or was evicted before it could be queued.',
          eventId: crypto.randomUUID(),
        };
        phoneEpisodeCropFailures.set(episode.id, failure);
      }
      if (failure  && failure.sampleKey === sampleKey) {
        await reportEpisodeCropFailure(episode.id, failure, episode, generation);
      }
      return;
    }
    const metadata = phoneEpisodeCropMetadata.get(sampleKey);
    if (!metadata || !phoneDetectionPrototype) {
      phoneDetectionPrototype?.onEventError(
        `Episode ${episode.id} has a cached crop without source-frame metadata; classification was not sent.`,
      );
      return;
    }

    const manager = phoneEpisodeManager;
    const cropRejectionReason = getPhoneCropRejectionReason(
      sample.bbox,
      metadata.frameWidth,
      metadata.frameHeight,
      sample.cropQuality,
    );
    if (cropRejectionReason) {
      if (!manager.rejectCandidate(episode.id, cropRejectionReason)) {
        phoneDetectionPrototype.onEventError(
          `Episode ${episode.id} could not be rejected as a low-quality crop because it was no longer a candidate.`,
        );
        return;
      }
      const previousFailure = phoneEpisodeCropFailures.get(episode.id);
      const failure = previousFailure?.sampleKey === sampleKey
        ? previousFailure
        : { sampleKey, reason: cropRejectionReason, eventId: crypto.randomUUID() };
      phoneEpisodeCropFailures.set(episode.id, failure);
      await reportEpisodeCropFailure(episode.id, failure, episode, generation);
      return;
    }

    const admission = manager.reserveGeminiRequest(episode.id, observedAt);
    if (!admission.admitted) return;
    const eventId = phoneEpisodeEventIds.get(episode.id) ?? crypto.randomUUID();
    phoneEpisodeEventIds.set(episode.id, eventId);
    const candidate = {
      eventId,
      frameId: crop.frameId,
      detectionIndex: crop.detectionIndex,
      detectedAt: new Date(metadata.observedAt).toISOString(),
      label: metadata.label,
      score: metadata.score,
      bbox: {
        x: metadata.bbox[0],
        y: metadata.bbox[1],
        width: metadata.bbox[2],
        height: metadata.bbox[3],
      },
      frameWidth: metadata.frameWidth,
      frameHeight: metadata.frameHeight,
      frameDetectedCount: metadata.frameDetectedCount,
      frameQueuedCount: 1,
      durationMs: Math.max(0, episode.lastSeenAt - episode.firstSeenAt),
      detectionMs: metadata.detectionMs,
      cropMs: metadata.cropMs,
      image: crop.image,
    };
    let settled = false;
    const failRequest = (reason: string) => {
      if (settled) return;
      settled = true;
      manager.failRequest(episode.id, Date.now(), reason, false);
    };
    try {
      const admitted = await phoneSubmissionQueue.enqueue(async (signal) => {
        if (signal.aborted || generation !== phoneGeneration || !isPhoneDetectionAvailable()) {
          failRequest('Episode request cancelled before delivery.');
          return;
        }
        try {
          const outcome = await phoneDetectionPrototype.onObject({ ...candidate, signal });
          if (settled) return;
          if (outcome.status === 'complete') {
            settled = true;
            if (!manager.completeRequest(episode.id, outcome.classification)) {
              phoneDetectionPrototype.onEventError(
                `Gemini returned for episode ${episode.id}, but its manager state was no longer PROCESSING.`,
              );
            }
          } else {
            failRequest(`Object-check ended with ${outcome.status}.`);
          }
        } catch (error: unknown) {
          const reason = error instanceof Error ? error.message : 'unknown object-check error';
          failRequest(reason);
          phoneDetectionPrototype.onEventError(
            `Object-check request for episode ${episode.id} failed: ${reason}`,
          );
        }
      }, (started) => {
        failRequest(started
          ? 'Episode request was cancelled while processing.'
          : 'Episode request was cancelled before queue admission.');
      });
      if (!admitted) failRequest('Episode request was not admitted to the delivery queue.');
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : 'unknown queue error';
      failRequest(reason);
      phoneDetectionPrototype.onEventError(
        `Object-check request for episode ${episode.id} was not queued: ${reason}`,
      );
    }
  };

  const processEpisodeShadowFrame = async (
    result: PhoneDetectionFrameResult,
    frameId: string,
    observedAt: number,
    pipelineStartedAt: number,
    generation: number,
    cropFrame: typeof import('./phoneDetectionPrototype').cropPhoneEvidence,
  ) => {
    if (phoneDetectionMode === 'episode-live'  && !phoneHandModel) {
      stopPhoneDetection('error', 'Hand Landmarker is required for episode classification but is unavailable.');
      return;
    }
    phoneEpisodeFrameNumber += 1;
    const frameNumber = phoneEpisodeFrameNumber;
    let associations: ShadowAssociation[];
    let hands: ShadowHandRegion[] = [];
    let handCount: number | null = null;
    let handInferenceMs: number | null = null;

    if (phoneHandModel  && result.phonePredictions.length > 0) {
      const handStartedAt = performance.now();
      try {
        phoneHandTimestamp = Math.max(performance.now(), phoneHandTimestamp + 1);
        const handResult = phoneHandModel.landmarker.detectForVideo(result.frame, phoneHandTimestamp);
        handInferenceMs = performance.now() - handStartedAt;
        handCount = handResult.landmarks.length;
        const shadowResult = associateShadowPredictions(
          result.phonePredictions,
          handResult.landmarks,
          result.frameWidth,
          result.frameHeight,
          frameNumber,
          phoneHandAssociationTracks,
          nextPhoneHandAssociationTrackId,
          DEFAULT_SHADOW_ASSOCIATION_CONFIG,
        );
        associations = shadowResult.associations;
        hands = shadowResult.hands;
        phoneHandAssociationTracks = shadowResult.tracks;
        nextPhoneHandAssociationTrackId = shadowResult.nextTrackId;
      } catch (error: unknown) {
        handInferenceMs = performance.now() - handStartedAt;
        phoneHandAssociationTracks = [];
        nextPhoneHandAssociationTrackId = 1;
        if (phoneDetectionMode === 'episode-live') {
          try {
            phoneHandModel.landmarker.close();
          } catch (closeError: unknown) {
            phoneDetectionPrototype?.onEventError(
              `Could not close failed Hand Landmarker: ${
                closeError instanceof Error ? closeError.message : 'unknown error'
              }`,
            );
          }
          phoneHandModel = null;
          stopPhoneDetection(
            'error',
            `Hand Landmarker inference failed; episode classification has stopped: ${
              error instanceof Error ? error.message : 'unknown inference error'
            }`,
          );
          return;
        }
        if (!phoneHandFailureReported) {
          phoneHandFailureReported = true;
          phoneDetectionPrototype?.onEventError(
            `Hand Landmarker failed; all raw detections remain AMBIGUOUS in shadow mode: ${
              error instanceof Error ? error.message : 'unknown inference error'
            }`,
          );
        }
        try {
          phoneHandModel.landmarker.close();
        } catch (closeError: unknown) {
          phoneDetectionPrototype?.onEventError(
            `Could not close failed Hand Landmarker: ${
              closeError instanceof Error ? closeError.message : 'unknown error'
            }`,
          );
        }
        phoneHandModel = null;
        associations = makeAmbiguousShadowAssociations(
          result.phonePredictions,
          'Hand Landmarker inference failed; cell phone detections are retained without hand association.',
        );
      }
    } else if (result.phonePredictions.length === 0) {
      associations = [];
    } else {
      associations = makeAmbiguousShadowAssociations(
        result.phonePredictions,
        phoneHandFailureReported
          ? 'Hand Landmarker is unavailable; cell phone detections are retained without hand association.'
          : 'Hand Landmarker is not available; association is uncertain.',
      );
    }

    const associationBySourceIndex = new Map(
      associations.map((association) => [association.sourceIndex, association]),
    );
    let cropQualityError: string | null = null;
    const observations = result.phonePredictions.flatMap((prediction) => {
      if (!prediction.bbox || !prediction.boundingBoxValid) return [];
      let cropQuality = 0;
      try {
        cropQuality = estimateObjectCropQuality(result.frame, prediction.bbox, prediction.confidence);
      } catch (error: unknown) {
        cropQualityError ??= error instanceof Error ? error.message : 'unknown crop quality error';
      }
      const association = associationBySourceIndex.get(prediction.sourceIndex);
      return [{
        frameId,
        frameNumber,
        observedAt,
        sourceIndex: prediction.sourceIndex,
        className: prediction.className,
        confidence: prediction.confidence,
        bbox: prediction.bbox,
        association: association?.status ?? 'AMBIGUOUS',
        cropQuality,
      }];
    });
    if (cropQualityError) {
      phoneDetectionPrototype?.onEventError(
        `Shadow crop-quality sampling failed; detections remain tracked with quality 0: ${cropQualityError}`,
      );
    }

    const frameResult = phoneEpisodeManager.observeFrame({
      frameId,
      frameNumber,
      observedAt,
      frameWidth: result.frameWidth,
      frameHeight: result.frameHeight,
      rawDetectionCount: result.phonePredictions.length,
      detections: observations,
    });
    if (phoneDetectionMode === 'episode-shadow') {
      for (const candidate of frameResult.readyCandidates) {
        phoneEpisodeManager.recordShadowPlan(candidate.id, observedAt);
      }
    } else {
      await cacheEpisodeBestCrops(result, frameId, observedAt, generation, cropFrame);
      if (generation !== phoneGeneration || !isPhoneDetectionAvailable()) return;
      for (const episode of phoneEpisodeManager.getEpisodes()) {
        if (episode.state === 'ENDED') {
          const cachedCrop = phoneEpisodeCropCache.get(episode.id);
          if (cachedCrop) phoneEpisodeCropMetadata.delete(cachedCrop.sampleKey);
          phoneEpisodeCropCache.remove(episode.id);
          phoneEpisodeEventIds.delete(episode.id);
          phoneEpisodeCropFailureReported.delete(episode.id);
          phoneEpisodeCropFailures.delete(episode.id);
        }
      }
      for (const candidate of frameResult.readyCandidates) {
        await enqueueEpisodeClassification(candidate, generation, observedAt);
        if (generation !== phoneGeneration || !isPhoneDetectionAvailable()) return;
      }
    }
    phoneDetectionPrototype?.onFrameStats([]);

    const associationCounts: Record<ShadowAssociationStatus, number> = {
      BOX_OVERLAPS_HAND: 0,
      NEAR_HAND: 0,
      POSSIBLE_INTERACTION: 0,
      FAR_FROM_HAND: 0,
      AMBIGUOUS: 0,
      NO_HAND: 0,
    };
    for (const association of associations) associationCounts[association.status] += 1;
    const pipelineLatencyMs = performance.now() - pipelineStartedAt;
    const telemetry = {
      ...phoneEpisodeManager.getTelemetry(result.phonePredictions.length),
      handCount,
      cocoInferenceMs: result.inferenceMs,
      handModelLoadMs: phoneHandModelLoadMs,
      handInferenceMs,
      pipelineLatencyMs,
      associationCounts,
    };
    phoneDetectionPrototype?.onEpisodeTelemetry?.(telemetry);
    phoneCandidateConfidence = result.phonePredictions.find((prediction) => prediction.confidence !== null)?.confidence ?? null;
    phoneDetectionPrototype?.onCandidate(phoneCandidateConfidence);
    latestPhoneDebug = {
      frameId,
      frameWidth: result.frameWidth,
      frameHeight: result.frameHeight,
      frameReadyState: result.frameReadyState,
      frameCurrentTime: result.frameCurrentTime,
      rawPredictionCount: result.predictions.length,
      predictionCount: result.phonePredictions.length,
      predictions: result.phonePredictions,
      frameStats: [],
      queueStats: getPhoneQueueStats(),
      faceBusySkipCount: phoneFaceBusySkipCount,
      inferenceBusySkipCount: phoneInferenceBusySkipCount,
      staleResultDiscardCount: phoneStaleResultDiscardCount,
      exclusionReason: phoneDetectionMode === 'episode-shadow' ? 'shadow-only' : 'episode-managed',
      associations,
      hands,
      handCount,
      handInferenceMs,
      pipelineLatencyMs,
      associationCounts,
      episodes: phoneEpisodeManager.getEpisodes().slice(-15),
    };
    publishPhoneDebug();
  };

  const processPhoneFrame = async () => {
    if (!isPhoneDetectionAvailable() || !phoneModel
      || (phoneDetectionMode !== 'live'  && phoneModelLoading)
      || (phoneDetectionMode === 'episode-live'  && !phoneHandModel)
      || performance.now() - phoneLastInferenceAt < PHONE_DETECTION_INTERVAL_MS) return;
    if (faceProcessing) {
      phoneFaceBusySkipCount += 1;
      return;
    }
    if (phoneInferenceProcessing) {
      phoneInferenceBusySkipCount += 1;
      return;
    }
    const video = faceVideo;
    const model = phoneModel;
    if (!video) return;
    phoneInferenceProcessing = true;
    const generation = phoneGeneration;
    try {
      if (phoneDetectionMode !== 'episode-shadow'
         && phoneSubmissionQueue.outstandingCount >= PHONE_QUEUE_CAPACITY) {
        phoneQueueBackpressurePaused = true;
        phoneQueueBackpressurePauseCount += 1;
        publishPhoneDebug();
        await phoneSubmissionQueue.waitForOutstandingAtMost(PHONE_QUEUE_RESUME_AT);
        phoneQueueBackpressurePaused = false;
        publishPhoneDebug();
        if (generation !== phoneGeneration || !isPhoneDetectionAvailable() || !phoneModel) return;
      }
      phoneLastInferenceAt = performance.now();
      const { cropPhoneEvidence, detectPhone, updateObjectTracks } = await import('./phoneDetectionPrototype');
      const pipelineStartedAt = performance.now();
      const result = await detectPhone(model, video);
      phoneInferenceCount += 1;
      phoneLastInferenceMs = result.inferenceMs;
      reportPhoneMetrics();
      if (generation !== phoneGeneration || !isPhoneDetectionAvailable()) {
        phoneStaleResultDiscardCount += result.predictions.length;
        return;
      }
      const observedAt = Date.now();
      const frameId = crypto.randomUUID();
      if (phoneDetectionMode !== 'live') {
        await processEpisodeShadowFrame(
          result,
          frameId,
          observedAt,
          pipelineStartedAt,
          generation,
          cropPhoneEvidence,
        );
        return;
      }
      const invalidBoxes: Array<{ prediction: (typeof result.phonePredictions)[number]; reason: string }> = [];
      const invalidBoxCount = reportInvalidDetectionBoxes(
        result.phonePredictions.map((prediction) => ({ prediction, track: null, isNew: true })),
        result.frameWidth,
        result.frameHeight,
        (prediction, reason) => invalidBoxes.push({ prediction, reason }),
      );
      const createEmptyFrameStats = (): PhoneDetectionFrameStats => ({
        frameId,
        detected: result.phonePredictions.length,
        queued: 0,
        crop_failed_detected: 0,
        crop_failed_enqueued: 0,
        crop_failed_persisted: 0,
        crop_failed_unconfirmed: 0,
        backend_confirmed: 0,
        gemini_succeeded: 0,
        gemini_failed: 0,
        processing_failed: 0,
        server_pending: 0,
        pending: result.phonePredictions.length,
        delivery_unconfirmed: 0,
        cancelled_before_delivery: 0,
      });
      if (!active) {
        phoneStaleResultDiscardCount += result.predictions.length;
        const stats = createEmptyFrameStats();
        stats.crop_failed_detected = invalidBoxes.length;
        stats.crop_failed_unconfirmed = invalidBoxes.length;
        stats.cancelled_before_delivery = result.phonePredictions.length;
        stats.pending = 0;
        phoneFrameStats.set(frameId, stats);
        trimPhoneFrameStats();
        persistPhoneFrameStats();
        publishPhoneDebug();
        phoneDetectionPrototype?.onEventError(
          `Frame ${frameId}: ${result.phonePredictions.length} cell phone detections were returned after stop and marked cancelled before delivery.`,
        );
        return;
      }

      const tracking = updateObjectTracks(
        phoneTracks,
        result.phonePredictions,
        observedAt,
        () => crypto.randomUUID(),
      );
      phoneTracks = tracking.tracks;
      phoneCandidateConfidence = result.phonePredictions.find((prediction) => prediction.confidence !== null)?.confidence ?? null;
      phoneDetectionPrototype?.onCandidate(phoneCandidateConfidence);

      const submissionAssignments = getSubmittableDetectionAssignments(tracking.assignments);
      phoneFrameStats.set(frameId, createEmptyFrameStats());
      trimPhoneFrameStats();
      persistPhoneFrameStats();

      const cancelRemaining = (cropFailureCount: number, normalCount: number) => {
        const total = cropFailureCount + normalCount;
        if (total === 0) return;
        updatePhoneFrameStats(frameId, {
          crop_failed_detected: cropFailureCount,
          crop_failed_unconfirmed: cropFailureCount,
          cancelled_before_delivery: total,
        }, total);
        phoneDetectionPrototype?.onEventError(
          `Frame ${frameId}: ${total} detected boxes were cancelled before delivery when monitoring stopped.`,
        );
      };

      for (let index = 0; index < invalidBoxes.length; index += 1) {
        if (!active || !phoneSubmissionQueue.isAccepting) {
          cancelRemaining(invalidBoxes.length - index, submissionAssignments.length);
          break;
        }
        const { prediction, reason } = invalidBoxes[index];
        const eventId = crypto.randomUUID();
        updatePhoneFrameStats(frameId, { crop_failed_detected: 1 }, 0);
        phoneDetectionPrototype?.onEventError(
          `Frame ${frameId}, detector box #${prediction.sourceIndex} (${prediction.className}) không thể crop: ${reason}.`,
        );
        const failure: Parameters<PhoneDetectionPrototypeCallbacks['onCropError']>[0] = {
            eventId,
            frameId,
            detectionIndex: prediction.sourceIndex,
            detectedAt: new Date(observedAt).toISOString(),
            label: prediction.className,
            score: prediction.confidence,
            bbox: prediction.bbox,
            frameWidth: result.frameWidth,
            frameHeight: result.frameHeight,
            frameDetectedCount: result.predictions.length,
            frameQueuedCount: submissionAssignments.length,
            wasQueued: false,
            durationMs: 0,
            detectionMs: result.inferenceMs,
            reason,
          };
        let settled = false;
        let deliveryStarted = false;
        const finish = (increments: Partial<Record<Exclude<keyof PhoneDetectionFrameStats, 'frameId'>, number>>) => {
          if (settled) return;
          settled = true;
          updatePhoneFrameStats(frameId, increments);
        };
        try {
          const admitted = await phoneSubmissionQueue.enqueue(async (signal) => {
            if (signal.aborted) {
              finish({ crop_failed_unconfirmed: 1, cancelled_before_delivery: 1 });
              return;
            }
            deliveryStarted = true;
            await recordCropFailure(
              failure,
              signal,
              () => finish({ backend_confirmed: 1, crop_failed_persisted: 1 }),
              () => finish({ crop_failed_unconfirmed: 1, delivery_unconfirmed: 1 }),
            );
          }, (started) => finish({
            crop_failed_unconfirmed: 1,
            ...(started  && deliveryStarted
              ? { delivery_unconfirmed: 1 }
              : { cancelled_before_delivery: 1 }),
          }));
          if (admitted) updatePhoneFrameStats(frameId, { crop_failed_enqueued: 1 }, 0);
        } catch (error: unknown) {
          finish({ crop_failed_unconfirmed: 1, cancelled_before_delivery: 1 });
          phoneDetectionPrototype?.onEventError(
            `Crop-failure event ${eventId} for frame ${frameId}, detector box #${prediction.sourceIndex} was not admitted to the delivery queue: ${
              error instanceof Error ? error.message : 'unknown queue error'
            }`,
          );
        }
      }

      for (let index = 0; index < submissionAssignments.length; index += 1) {
        if (!active || !phoneSubmissionQueue.isAccepting) {
          cancelRemaining(0, submissionAssignments.length - index);
          break;
        }
        const assignment = submissionAssignments[index];
        const bbox = assignment.prediction.bbox;
        const { prediction, track } = assignment;
        const eventId = crypto.randomUUID();
        const detectedAt = new Date(observedAt).toISOString();
        if (!track || !bbox) {
          updatePhoneFrameStats(frameId, { cancelled_before_delivery: 1 });
          phoneDetectionPrototype?.onEventError(
            `Detector box #${prediction.sourceIndex} (${prediction.className}), event ${eventId}, has no track/bbox assignment and was not submitted.`,
          );
          continue;
        }
        const durationMs = Math.max(0, observedAt - track.startedAt);
        let settled = false;
        let deliveryStarted = false;
        let cropFailureDetected = false;
        const finish = (increments: Partial<Record<Exclude<keyof PhoneDetectionFrameStats, 'frameId'>, number>>) => {
          if (settled) return;
          settled = true;
          updatePhoneFrameStats(frameId, increments);
        };
        try {
          const admitted = await phoneSubmissionQueue.enqueue(async (signal) => {
            if (signal.aborted) {
              finish({ cancelled_before_delivery: 1 });
              return;
            }
          let cropCompleted = false;
          try {
            const { image, cropMs } = await cropPhoneEvidence(result.frame, bbox);
            cropCompleted = true;
            if (signal.aborted) {
              finish({ cancelled_before_delivery: 1 });
              return;
            }
            const onObject = phoneDetectionPrototype?.onObject;
            if (!onObject) throw new Error('Object-check callback is unavailable.');
            deliveryStarted = true;
            const outcome = await onObject({
              eventId,
              frameId,
              detectionIndex: prediction.sourceIndex,
              detectedAt,
              label: prediction.className,
              score: prediction.confidence,
              bbox: {
                x: bbox[0],
                y: bbox[1],
                width: bbox[2],
                height: bbox[3],
              },
              frameWidth: result.frameWidth,
              frameHeight: result.frameHeight,
              frameDetectedCount: result.predictions.length,
              frameQueuedCount: submissionAssignments.length,
              durationMs,
              detectionMs: result.inferenceMs,
              cropMs,
              image,
              signal,
            });
            finish({
              backend_confirmed: 1,
              [outcome.status === 'complete'
                ? 'gemini_succeeded'
                : outcome.status === 'gemini_failed'
                  ? 'gemini_failed'
                  : outcome.status === 'processing_failed'
                    ? 'processing_failed'
                    : 'server_pending']: 1,
            });
          } catch (error: unknown) {
            if (!cropCompleted) {
              const reason = error instanceof Error ? error.message : 'unknown crop error';
              cropFailureDetected = true;
              updatePhoneFrameStats(frameId, { crop_failed_detected: 1 }, 0);
              if (signal.aborted) {
                finish({
                  crop_failed_unconfirmed: 1,
                  cancelled_before_delivery: 1,
                });
                return;
              }
              updatePhoneFrameStats(frameId, { crop_failed_enqueued: 1 }, 0);
              deliveryStarted = true;
              await recordCropFailure({
                eventId,
                frameId,
                detectionIndex: prediction.sourceIndex,
                detectedAt,
                label: prediction.className,
                score: prediction.confidence,
                bbox,
                frameWidth: result.frameWidth,
                frameHeight: result.frameHeight,
                frameDetectedCount: result.predictions.length,
                frameQueuedCount: submissionAssignments.length,
                wasQueued: true,
                durationMs,
                detectionMs: result.inferenceMs,
                reason,
              }, signal,
              () => finish({ backend_confirmed: 1, crop_failed_persisted: 1 }),
              () => finish({ crop_failed_unconfirmed: 1, delivery_unconfirmed: 1 }));
            } else {
              const cancelledBeforeDelivery = typeof error === 'object'
                 && error !== null
                 && 'code' in error
                 && error.code === 'OBJECT_CHECK_CANCELLED_BEFORE_DELIVERY';
              finish(cancelledBeforeDelivery
                ? { cancelled_before_delivery: 1 }
                : { delivery_unconfirmed: 1 });
            }
            phoneDetectionPrototype?.onEventError(
              `Crop/send failed for ${prediction.className}, frame ${frameId}, detector box #${prediction.sourceIndex}, event ${eventId}: ${
                error instanceof Error ? error.message : 'unknown error'
              }`,
            );
          }
          }, (started) => finish({
            ...(cropFailureDetected ? { crop_failed_unconfirmed: 1 } : {}),
            ...(started  && deliveryStarted
              ? { delivery_unconfirmed: 1 }
              : { cancelled_before_delivery: 1 }),
          }));
          if (admitted) updatePhoneFrameStats(frameId, { queued: 1 }, 0);
        } catch (error: unknown) {
          finish({ cancelled_before_delivery: 1 });
          phoneDetectionPrototype?.onEventError(
            `Detection event ${eventId} for frame ${frameId}, detector box #${prediction.sourceIndex} was not admitted to the delivery queue: ${
              error instanceof Error ? error.message : 'unknown queue error'
            }`,
          );
        }
      }

      let exclusionReason: PhoneDetectionPrototypeDebug['exclusionReason'];
      if (result.phonePredictions.length === 0) {
        exclusionReason = 'no-predictions';
      } else if (invalidBoxCount > 0) {
        exclusionReason = 'invalid-boxes-reported';
      } else {
        exclusionReason = 'all-boxes-queued';
      }
      latestPhoneDebug = {
        frameId,
        frameWidth: result.frameWidth,
        frameHeight: result.frameHeight,
        frameReadyState: result.frameReadyState,
        frameCurrentTime: result.frameCurrentTime,
        rawPredictionCount: result.predictions.length,
        predictionCount: result.phonePredictions.length,
        predictions: result.phonePredictions,
        frameStats: [...phoneFrameStats.values()],
        queueStats: getPhoneQueueStats(),
        faceBusySkipCount: phoneFaceBusySkipCount,
        inferenceBusySkipCount: phoneInferenceBusySkipCount,
        staleResultDiscardCount: phoneStaleResultDiscardCount,
        exclusionReason,
      };
      publishPhoneDebug();
    } catch (error: unknown) {
      if (generation === phoneGeneration  && phoneEnabled) {
        stopPhoneDetection(
          'error',
          error instanceof Error ? error.message : 'Lỗi inference COCO-SSD Lite.',
        );
      }
    } finally {
      phoneInferenceProcessing = false;
      if (phoneDisposePending || !phoneEnabled || !active) disposePhoneModels();
    }
  };

  const launchPhoneFrame = () => {
    if (!active) return Promise.resolve();
    const trackedPromise = processPhoneFrame().finally(() => {
      phoneProducers.delete(trackedPromise);
    });
    phoneProducers.add(trackedPromise);
    return trackedPromise;
  };

  const sendEvent = (eventType: StudentExamBehaviorEventData['event_type'], timestamp: number, durationSeconds: number) => {
    if (!active) return;
    const eventData = {
      event_type: eventType,
      timestamp: new Date(timestamp).toISOString(),
      duration_seconds: Math.round(durationSeconds * 1000) / 1000,
    } satisfies StudentExamBehaviorEventData;
    onDetection(eventData);
    void sendEventToBackend(eventData).catch((error: unknown) => {
      reportFailure('Không thể gửi sự kiện giám sát phòng thi', error);
    });
  };

  const stop = () => {
    if (stopDrainPromise) return stopDrainPromise;
    if (!active) return Promise.resolve();
    const finalSpeechSegment = speechActivityTracker.flush();
    if (finalSpeechSegment) {
      sendEvent('speech_activity', finalSpeechSegment.startedAt, finalSpeechSegment.durationSeconds);
    }
    active = false;
    window.clearTimeout(faceLoopTimer);
    window.clearTimeout(phoneLoopTimer);
    window.clearTimeout(audioWatchdogTimer);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    videoTrack?.removeEventListener('ended', handleVideoTrackEnded);
    audioTrack?.removeEventListener('ended', handleAudioTrackEnded);
    if (audioProcessor) {
      audioProcessor.onaudioprocess = null;
      audioProcessor.disconnect();
    }
    audioSource?.disconnect();
    silentOutput?.disconnect();
    vad?.destroy();
    void audioContext?.close().catch((error: unknown) => {
      reportFailure('Không thể đóng bộ xử lý âm thanh cục bộ', error);
    });
    faceVideo?.pause();
    if (faceVideo) faceVideo.srcObject = null;
    if (faceMesh) {
      void faceMesh.close().catch((error: unknown) => {
        reportFailure('Không thể đóng bộ nhận diện khuôn mặt cục bộ', error);
      });
    }
    phoneSubmissionQueue.close();
    stopPhoneDetection('off');
    if (phoneControls) {
      phoneDetectionPrototype?.onControls(null);
      phoneControls = null;
    }
    const queueDrain = phoneSubmissionQueue.closeAndDrain(PHONE_QUEUE_STOP_DRAIN_TIMEOUT_MS);
    const producerDrain = Promise.all([...phoneProducers]);
    stopDrainPromise = Promise.all([queueDrain, producerDrain]).then(([result]) => {
      if (!result.drained) {
        phoneDetectionPrototype?.onEventError(
          `Object detection stopped after the drain timeout; ${result.cancelled} queued task(s) were marked unconfirmed or cancelled.`,
        );
      }
    });
    return stopDrainPromise;
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      if (hiddenAt === null) {
        hiddenAt = Date.now();
        sendEvent('tab_hidden', hiddenAt, 0);
      }
      faceCondition = null;
      return;
    }
    hiddenAt = null;
    if (!faceResultsReceived) faceStartedAt = Date.now();
  };

  const handleVideoTrackEnded = () => {
    faceCondition = null;
    faceProcessingFailed = true;
    reportFailure('Webcam đã ngừng hoạt động trong khi giám sát', new Error('Không thể tiếp tục phát hiện khuôn mặt.'));
  };

  const handleAudioTrackEnded = () => {
    vadFailed = true;
    if (audioProcessor) audioProcessor.onaudioprocess = null;
    reportFailure('Micro đã ngừng hoạt động trong khi giám sát', new Error('Không thể tiếp tục phát hiện giọng nói.'));
  };

  try {
    if (monitorTabSwitch) {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        sendEvent('tab_hidden', hiddenAt, 0);
      }
    }

    if (monitorFace || phoneDetectionPrototype) {
      videoTrack = stream.getVideoTracks().find((track) => track.readyState === 'live') ?? null;
      if (!videoTrack) throw new Error('Không có luồng webcam đang hoạt động để phân tích.');
      videoTrack.addEventListener('ended', handleVideoTrackEnded);

      faceVideo = document.createElement('video');
      faceVideo.muted = true;
      faceVideo.playsInline = true;
      faceVideo.srcObject = new MediaStream([videoTrack]);
      await faceVideo.play();
      if (monitorFace) {
        const { FaceMesh } = await import('@mediapipe/face_mesh');
        faceMesh = new FaceMesh({
          locateFile: (file) => {
            const assetUrl = faceMeshAssets[file];
            if (!assetUrl) throw new Error(`Không tìm thấy tài nguyên Face Mesh: ${file}`);
            return assetUrl;
          },
        });
        faceMesh.setOptions({
          maxNumFaces: 2,
          minDetectionConfidence: 0.6,
          minTrackingConfidence: 0.6,
        });
        faceMesh.onResults((results) => {
          if (!active || document.visibilityState === 'hidden') return;
          faceResultsReceived = true;
          const faceCount = results.multiFaceLandmarks?.length ?? 0;
          const eventType = faceCount === 0 ? 'face_missing' : faceCount > 1 ? 'multiple_faces' : null;
          if (!eventType) {
            faceCondition = null;
            return;
          }
          const now = Date.now();
          if (faceCondition?.eventType !== eventType) {
            faceCondition = { eventType, startedAt: now, sent: false };
          }
          const durationSeconds = (now - faceCondition.startedAt) / 1000;
          const reviewThresholdMet = eventType === 'face_missing'
            ? isFaceMissingLongerThanThreshold(durationSeconds)
            : durationSeconds >= 3;
          if (reviewThresholdMet  && !faceCondition.sent) {
            faceCondition.sent = true;
            sendEvent(eventType, faceCondition.startedAt, durationSeconds);
          }
        });
        await faceMesh.initialize();
        if (!active) return stop;
        faceStartedAt = Date.now();

        const processFaceFrame = async () => {
          if (!active || faceProcessingFailed) return;
          if (!faceResultsReceived  && Date.now() - faceStartedAt >= 10_000) {
            faceProcessingFailed = true;
            reportFailure('Bộ nhận diện khuôn mặt không phản hồi', new Error('Không nhận được kết quả từ webcam trong 10 giây.'));
            return;
          }
          if (document.visibilityState !== 'hidden'  && !faceProcessing  && !phoneInferenceProcessing
             && !phoneModelLoading  && faceVideo
             && faceVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            faceProcessing = true;
            try {
              await faceMesh?.send({ image: faceVideo });
            } catch (error) {
              faceProcessingFailed = true;
              reportFailure('Không thể phân tích khung hình webcam trên thiết bị', error);
            } finally {
              faceProcessing = false;
              for (const resolveFaceIdle of faceIdleWaiters.splice(0)) resolveFaceIdle();
            }
          }
          faceLoopTimer = window.setTimeout(() => { void processFaceFrame(); }, 200);
          void launchPhoneFrame();
        };
        void processFaceFrame();
      } else {
        const processPhoneOnlyFrame = async () => {
          if (!active) return;
          await launchPhoneFrame();
          if (!active) return;
          phoneLoopTimer = window.setTimeout(() => { void processPhoneOnlyFrame(); }, 100);
        };
        void processPhoneOnlyFrame();
      }
      if (phoneDetectionPrototype) createPhoneDetectionControls();
    }

    if (monitorSpeech) {
      audioTrack = stream.getAudioTracks().find((track) => track.readyState === 'live') ?? null;
      if (!audioTrack) throw new Error('Không có luồng micro đang hoạt động để phát hiện giọng nói.');
      audioTrack.addEventListener('ended', handleAudioTrackEnded);
      if (!window.AudioContext) throw new Error('Trình duyệt không hỗ trợ xử lý âm thanh trên thiết bị.');

      const { default: createVAD, VADEvent, VADMode } = await import('@ozymandiasthegreat/vad');
      if (!active) return stop;
      const VAD = await createVAD();
      if (!active) return stop;
      vad = new VAD(VADMode.AGGRESSIVE, 16_000);
      audioContext = new AudioContext();
      audioSource = audioContext.createMediaStreamSource(new MediaStream([audioTrack]));
      audioProcessor = audioContext.createScriptProcessor(4096, 1, 1);
      silentOutput = audioContext.createGain();
      silentOutput.gain.value = 0;
      audioSource.connect(audioProcessor);
      audioProcessor.connect(silentOutput);
      silentOutput.connect(audioContext.destination);
      audioProcessor.onaudioprocess = (event) => {
        if (!active || vadFailed || !vad || !audioContext) return;
        audioFramesReceived = true;
        const samples = resampleTo16kHz(event.inputBuffer.getChannelData(0), audioContext.sampleRate);
        for (const sample of samples) speechSamples.push(sample);
        while (speechSamples.length >= 480) {
          const frame = Float32Array.from(speechSamples.splice(0, 480));
          const result = vad.processFrame(VAD.floatTo16BitPCM(frame));
          const now = Date.now();
          if (result === VADEvent.ERROR) {
            vadFailed = true;
            reportFailure('Bộ phát hiện giọng nói trả về lỗi', new Error('WebRTC VAD không xử lý được khung âm thanh.'));
            speechActivityTracker.reset();
            return;
          }
          const completedSpeechSegment = speechActivityTracker.observe(result === VADEvent.VOICE, now);
          if (completedSpeechSegment) {
            sendEvent('speech_activity', completedSpeechSegment.startedAt, completedSpeechSegment.durationSeconds);
          }
        }
      };
      await audioContext.resume();
      if (audioContext.state !== 'running') {
        throw new Error('Trình duyệt đang tạm dừng xử lý âm thanh. Hãy bật lại micro trong cửa sổ bài thi.');
      }
      audioWatchdogTimer = window.setTimeout(() => {
        if (!active || audioFramesReceived) return;
        vadFailed = true;
        reportFailure('Không nhận được dữ liệu micro', new Error('Trình duyệt không chuyển âm thanh vào bộ phát hiện.'));
      }, 5_000);
    }
    if (active) onReady();
  } catch (error) {
    stop();
    throw error;
  }

  return stop;
}
