import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HandLandmarker } from '@mediapipe/tasks-vision';
import {
  cropPhoneEvidence,
  detectPhone,
  estimateObjectCropQuality,
  loadPhoneDetectionModel,
  type LoadedPhoneDetectionModel,
  type PhoneDetectionDebugPrediction,
} from './pages/student/exams/phoneDetectionPrototype';
import {
  ObjectEpisodeManager,
  type ObjectEpisodeClassification,
  type ObjectEpisode,
  type ObjectEpisodeTelemetry,
} from './pages/student/exams/objectEpisodeManager';
import { cropPaddedLabObjectEvidence } from './objectDetectionLabCrop';
import {
  DEFAULT_EPISODE_CROP_CACHE_LIMITS,
  EpisodeCropBlobCache,
  type EpisodeCropBlob,
  type EpisodeCropBlobCacheStats,
} from './objectDetectionLabEpisodeCache';
import {
  associateShadowPredictions,
  DEFAULT_SHADOW_ASSOCIATION_CONFIG,
  makeAmbiguousShadowAssociations,
  type ShadowAssociation,
  type ShadowAssociationTrack,
  type ShadowHandRegion,
} from './objectDetectionLabShadow';
import {
  HAND_LANDMARKER_MODEL_URL,
  loadLabHandLandmarker,
  type LoadedLabHandLandmarker,
} from './objectDetectionLabHand';
import { isLabCandidate, type LabCandidateFilter } from './objectDetectionLabCandidates';

const CONTINUOUS_INTERVAL_MS = 400;
const GEMINI_LAB_PROXY_URL = 'http://127.0.0.1:5175';
const COCO_CLASSES = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
  'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat',
  'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack',
  'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball',
  'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket',
  'bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple',
  'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'couch', 'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink',
  'refrigerator', 'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier',
  'toothbrush',
];
const INITIAL_CANDIDATE_CLASSES = [
  'cell phone', 'remote', 'book', 'laptop', 'keyboard', 'mouse', 'tv',
];

type OverlayMode = 'raw' | 'kept';

interface LabFrameResult {
  frameId: string;
  frame: HTMLCanvasElement;
  frameWidth: number;
  frameHeight: number;
  predictions: PhoneDetectionDebugPrediction[];
  hands: ShadowHandRegion[];
  associations: ShadowAssociation[];
}

interface GeminiLabProxyHealth {
  status: 'ok';
  model: 'gemini-3.6-flash';
  credentialConfigured: boolean;
  maxImageBytes: number;
}

interface GeminiLabResult {
  status: 'sending' | 'success' | 'failed';
  sentAt: number;
  latencyMs: number | null;
  geminiLatencyMs: number | null;
  classification: ObjectEpisodeClassification | null;
  confidence: number | null;
  reason: string | null;
  warning: string | null;
  error: string | null;
}

interface LocalCropProxyTestResult {
  sampleKey: string;
  status: 'sending' | 'received' | 'failed';
  testedAt: number;
  bytes: number | null;
  error: string | null;
}

interface EpisodeCropPreviewMetadata {
  episodeId: string;
  sampleKey: string;
  frameId: string;
  detectionIndex: number;
  bbox: [number, number, number, number];
  cropBounds: [number, number, number, number];
  purpose: 'gemini' | 'preview';
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Unknown browser error.';
}

function drawInferenceFrame(
  canvas: HTMLCanvasElement,
  result: LabFrameResult,
  predictions: PhoneDetectionDebugPrediction[],
  showHandOverlay: boolean,
  showShadowOverlay: boolean,
) {
  canvas.width = result.frameWidth;
  canvas.height = result.frameHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create the inference-frame canvas context.');

  context.drawImage(result.frame, 0, 0, result.frameWidth, result.frameHeight);
  const fontSize = Math.max(12, Math.round(result.frameWidth / 60));
  context.font = `600 ${fontSize}px sans-serif`;
  context.lineWidth = Math.max(2, fontSize / 8);
  const associationByIndex = new Map(
    result.associations.map((association) => [association.sourceIndex, association]),
  );
  const associationColors: Record<ShadowAssociation['status'], string> = {
    BOX_OVERLAPS_HAND: '#ef4444',
    NEAR_HAND: '#f97316',
    POSSIBLE_INTERACTION: '#a855f7',
    FAR_FROM_HAND: '#94a3b8',
    NO_HAND: '#64748b',
    AMBIGUOUS: '#eab308',
  };

  for (const prediction of predictions) {
    const bbox = prediction.bbox;
    if (!bbox || !prediction.boundingBoxValid) continue;

    const [x, y, width, height] = bbox;
    const association = associationByIndex.get(prediction.sourceIndex);
    context.strokeStyle = showShadowOverlay  && association
      ? associationColors[association.status]
      : '#22c55e';
    context.strokeRect(x, y, width, height);
    const label = `${prediction.className} ${((prediction.confidence ?? 0) * 100).toFixed(1)}%${showShadowOverlay  && association ? ` · ${association.status}` : ''}`;
    const labelWidth = context.measureText(label).width + fontSize;
    const labelHeight = fontSize + 8;
    const labelY = Math.max(0, y - labelHeight);
    context.fillStyle = showShadowOverlay  && association
      ? `${associationColors[association.status]}cc`
      : '#14532dcc';
    context.fillRect(x, labelY, labelWidth, labelHeight);
    context.fillStyle = '#ffffff';
    context.fillText(label, x + fontSize / 2, labelY + fontSize + 1);
  }

  if (!showHandOverlay) return;
  context.setLineDash([Math.max(4, fontSize / 2), Math.max(3, fontSize / 3)]);
  context.lineWidth = Math.max(2, fontSize / 6);
  context.strokeStyle = '#38bdf8';
  context.fillStyle = '#38bdf8';
  result.hands.forEach((hand, handIndex) => {
    context.strokeRect(hand.roi.x, hand.roi.y, hand.roi.width, hand.roi.height);
    context.setLineDash([]);
    context.strokeStyle = '#facc15';
    context.lineWidth = Math.max(2, fontSize / 7);
    if (hand.hull.length >= 3) {
      context.beginPath();
      context.moveTo(hand.hull[0].x, hand.hull[0].y);
      for (const point of hand.hull.slice(1)) context.lineTo(point.x, point.y);
      context.closePath();
      context.stroke();
    }
    context.strokeRect(hand.bounds.x, hand.bounds.y, hand.bounds.width, hand.bounds.height);
    context.fillText(`Hand ${handIndex + 1} landmark hull`, hand.bounds.x, Math.max(fontSize, hand.bounds.y - 4));
    context.strokeStyle = '#38bdf8';
    for (const connection of HandLandmarker.HAND_CONNECTIONS) {
      const start = hand.landmarks[connection.start];
      const end = hand.landmarks[connection.end];
      if (!start || !end) continue;
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
      context.stroke();
    }
    context.fillStyle = '#22c55e';
    for (const point of hand.landmarks) {
      if (!point) continue;
      context.beginPath();
      context.arc(point.x, point.y, Math.max(2, fontSize / 5), 0, Math.PI * 2);
      context.fill();
    }
    context.setLineDash([Math.max(4, fontSize / 2), Math.max(3, fontSize / 3)]);
    context.strokeStyle = '#38bdf8';
    context.fillStyle = '#38bdf8';
  });
  context.setLineDash([]);
}

export function ObjectDetectionLab() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const inferenceCanvasRef = useRef<HTMLCanvasElement>(null);
  const modelRef = useRef<LoadedPhoneDetectionModel | null>(null);
  const handModelRef = useRef<LoadedLabHandLandmarker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastFrameRef = useRef<HTMLCanvasElement | null>(null);
  const lastResultRef = useRef<LabFrameResult | null>(null);
  const inferencePromiseRef = useRef<Promise<void> | null>(null);
  const continuousRef = useRef(false);
  const continuousTimerRef = useRef<number | null>(null);
  const lifecycleRef = useRef(0);
  const frameSequenceRef = useRef(0);
  const handTimestampRef = useRef(0);
  const cooldownReappearancesRef = useRef(0);
  const duplicatePlanSuppressionsRef = useRef(0);
  const shadowPlannedEpisodeIdsRef = useRef(new Set<string>());
  const geminiEnabledRef = useRef(false);
  const geminiProxyHealthRef = useRef<GeminiLabProxyHealth | null>(null);
  const geminiInFlightEpisodeIdsRef = useRef(new Set<string>());
  const episodeManagerRef = useRef<ObjectEpisodeManager | null>(null);
  const episodeCropCacheRef = useRef(new EpisodeCropBlobCache());
  const associationTracksRef = useRef<ShadowAssociationTrack[]>([]);
  const nextAssociationTrackIdRef = useRef(1);
  const cropUrlRef = useRef<string | null>(null);
  const episodeCropUrlRef = useRef<string | null>(null);
  const episodeCropPreviewKeyRef = useRef<string | null>(null);
  const modelLoadInFlightRef = useRef(false);
  const componentMountedRef = useRef(false);

  const [model, setModel] = useState<LoadedPhoneDetectionModel | null>(null);
  const [handModel, setHandModel] = useState<LoadedLabHandLandmarker | null>(null);
  const [modelLoading, setModelLoading] = useState(true);
  const [modelError, setModelError] = useState('');
  const [handModelLoading, setHandModelLoading] = useState(true);
  const [handModelError, setHandModelError] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [inferenceBusy, setInferenceBusy] = useState(false);
  const [continuous, setContinuous] = useState(false);
  const [inferenceError, setInferenceError] = useState('');
  const [predictions, setPredictions] = useState<PhoneDetectionDebugPrediction[]>([]);
  const [classFilterEnabled, setClassFilterEnabled] = useState(true);
  const [selectedClasses, setSelectedClasses] = useState<Set<string>>(
    () => new Set(INITIAL_CANDIDATE_CLASSES),
  );
  const [confidenceThreshold, setConfidenceThreshold] = useState(0.25);
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('kept');
  const [showHandOverlay, setShowHandOverlay] = useState(true);
  const [showShadowOverlay, setShowShadowOverlay] = useState(true);
  const [roiPaddingPct, setRoiPaddingPct] = useState(35);
  const [nearDistancePct, setNearDistancePct] = useState(3.5);
  const [farDistancePct, setFarDistancePct] = useState(15);
  const [interactionFrames, setInteractionFrames] = useState(3);
  const [coMotionFrames, setCoMotionFrames] = useState(2);
  const [frameCount, setFrameCount] = useState(0);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [handInferenceMs, setHandInferenceMs] = useState<number | null>(null);
  const [pipelineMs, setPipelineMs] = useState<number | null>(null);
  const [associationMs, setAssociationMs] = useState<number | null>(null);
  const [episodeManagerMs, setEpisodeManagerMs] = useState<number | null>(null);
  const [episodeCropMs, setEpisodeCropMs] = useState<number | null>(null);
  const [episodeTelemetry, setEpisodeTelemetry] = useState<ObjectEpisodeTelemetry | null>(null);
  const [episodes, setEpisodes] = useState<ObjectEpisode[]>([]);
  const [episodeCrops, setEpisodeCrops] = useState<EpisodeCropBlob[]>([]);
  const [episodeCropCacheStats, setEpisodeCropCacheStats] = useState<EpisodeCropBlobCacheStats>(
    () => episodeCropCacheRef.current.getStats(),
  );
  const [episodeCropUrl, setEpisodeCropUrl] = useState<string | null>(null);
  const [episodeCropPreviewMetadata, setEpisodeCropPreviewMetadata] =
    useState<EpisodeCropPreviewMetadata | null>(null);
  const [episodeCropError, setEpisodeCropError] = useState('');
  const [episodeFrameId, setEpisodeFrameId] = useState('');
  const [episodePipelineError, setEpisodePipelineError] = useState('');
  const [cooldownReappearances, setCooldownReappearances] = useState(0);
  const [duplicatePlanSuppressions, setDuplicatePlanSuppressions] = useState(0);
  const [shadowPlannedCount, setShadowPlannedCount] = useState(0);
  const [geminiEnabled, setGeminiEnabled] = useState(false);
  const [geminiProxyHealth, setGeminiProxyHealth] = useState<GeminiLabProxyHealth | null>(null);
  const [geminiProxyError, setGeminiProxyError] = useState('');
  const [geminiResults, setGeminiResults] = useState<Record<string, GeminiLabResult>>({});
  const [localProxyCropTests, setLocalProxyCropTests] = useState<Record<string, LocalCropProxyTestResult>>({});
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  const [handRegions, setHandRegions] = useState<ShadowHandRegion[]>([]);
  const [handCount, setHandCount] = useState<number | null>(null);
  const [shadowAssociations, setShadowAssociations] = useState<ShadowAssociation[]>([]);
  const [selectedSourceIndex, setSelectedSourceIndex] = useState<number | null>(null);
  const [cropUrl, setCropUrl] = useState<string | null>(null);
  const [cropError, setCropError] = useState('');
  const candidateFilterRef = useRef<LabCandidateFilter>({
    classFilterEnabled,
    selectedClasses,
    confidenceThreshold,
  });
  candidateFilterRef.current = {
    classFilterEnabled,
    selectedClasses,
    confidenceThreshold,
  };

  if (!episodeManagerRef.current) episodeManagerRef.current = new ObjectEpisodeManager();

  const shadowConfig = useMemo(() => ({
    ...DEFAULT_SHADOW_ASSOCIATION_CONFIG,
    roiPaddingRatio: roiPaddingPct / 100,
    nearDistanceRatio: nearDistancePct / 100,
    farDistanceRatio: farDistancePct / 100,
    interactionFrames,
    coMotionFrames,
  }), [coMotionFrames, farDistancePct, interactionFrames, nearDistancePct, roiPaddingPct]);
  const shadowConfigRef = useRef(shadowConfig);
  shadowConfigRef.current = shadowConfig;

  const evaluatedPredictions = useMemo(() => predictions.map((prediction) => {
    const reasons: string[] = [];
    if (classFilterEnabled  && !selectedClasses.has(prediction.className)) {
      reasons.push(`Class "${prediction.className}" is not selected.`);
    }
    if (prediction.confidence === null || prediction.confidence < confidenceThreshold) {
      reasons.push(
        `Confidence ${prediction.confidence === null ? 'unavailable' : `${(prediction.confidence * 100).toFixed(1)}%`} is below ${(confidenceThreshold * 100).toFixed(0)}%.`,
      );
    }
    return { prediction, reasons };
  }), [classFilterEnabled, confidenceThreshold, predictions, selectedClasses]);
  const candidatePredictions = useMemo(
    () => evaluatedPredictions.filter(({ reasons }) => reasons.length === 0)
      .map(({ prediction }) => prediction),
    [evaluatedPredictions],
  );
  const excludedPredictions = useMemo(
    () => evaluatedPredictions.filter(({ reasons }) => reasons.length > 0),
    [evaluatedPredictions],
  );
  const overlayPredictions = overlayMode === 'raw' ? predictions : candidatePredictions;
  const classOptions = useMemo(
    () => [...new Set([...COCO_CLASSES, ...predictions.map(({ className }) => className)])].sort(),
    [predictions],
  );
  const shadowCounts = useMemo(() => {
    const counts: Record<ShadowAssociation['status'], number> = {
      BOX_OVERLAPS_HAND: 0,
      NEAR_HAND: 0,
      POSSIBLE_INTERACTION: 0,
      FAR_FROM_HAND: 0,
      NO_HAND: 0,
      AMBIGUOUS: 0,
    };
    for (const association of shadowAssociations) counts[association.status] += 1;
    return counts;
  }, [shadowAssociations]);
  const nextEpisodeCropExpiry = useMemo(
    () => episodeCrops.reduce(
      (next, entry) => Math.min(next, entry.expiresAt),
      Number.POSITIVE_INFINITY,
    ),
    [episodeCrops],
  );
  const shadowKept = useMemo(
    () => shadowAssociations.filter(({ status }) => (
      status === 'BOX_OVERLAPS_HAND' || status === 'NEAR_HAND' || status === 'POSSIBLE_INTERACTION'
    )),
    [shadowAssociations],
  );
  const shadowFar = useMemo(
    () => shadowAssociations.filter(({ status }) => status === 'FAR_FROM_HAND'),
    [shadowAssociations],
  );
  const shadowUnresolved = useMemo(
    () => shadowAssociations.filter(({ status }) => status === 'AMBIGUOUS' || status === 'NO_HAND'),
    [shadowAssociations],
  );
  const latestGeminiResult = useMemo(() => {
    let latest: { episodeId: string; result: GeminiLabResult } | null = null;
    for (const [episodeId, result] of Object.entries(geminiResults)) {
      if (!latest || result.sentAt > latest.result.sentAt) latest = { episodeId, result };
    }
    return latest;
  }, [geminiResults]);
  const latestGeminiEpisode = latestGeminiResult
    ? episodes.find(({ id }) => id === latestGeminiResult.episodeId) ?? null
    : null;
  const geminiRequestInFlight = Object.values(geminiResults).some(
    ({ status }) => status === 'sending',
  );

  const clearCropPreview = useCallback(() => {
    if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current);
    cropUrlRef.current = null;
    setCropUrl(null);
    setCropError('');
  }, []);

  const clearEpisodeCropPreview = useCallback(() => {
    if (episodeCropUrlRef.current) URL.revokeObjectURL(episodeCropUrlRef.current);
    episodeCropUrlRef.current = null;
    episodeCropPreviewKeyRef.current = null;
    setEpisodeCropUrl(null);
    setEpisodeCropPreviewMetadata(null);
    setEpisodeCropError('');
  }, []);

  const displayEpisodeCrop = useCallback((crop: EpisodeCropBlob, purpose: 'gemini' | 'preview') => {
    if (episodeCropUrlRef.current) URL.revokeObjectURL(episodeCropUrlRef.current);
    const url = URL.createObjectURL(crop.image);
    episodeCropUrlRef.current = url;
    episodeCropPreviewKeyRef.current = `${crop.episodeId}:${crop.sampleKey}`;
    setEpisodeCropUrl(url);
    setEpisodeCropPreviewMetadata({
      episodeId: crop.episodeId,
      sampleKey: crop.sampleKey,
      frameId: crop.frameId,
      detectionIndex: crop.detectionIndex,
      bbox: crop.bbox,
      cropBounds: crop.cropBounds,
      purpose,
    });
    setEpisodeCropError('');
  }, []);

  const updateGeminiProxyHealth = useCallback(async () => {
    try {
      const response = await fetch(`${GEMINI_LAB_PROXY_URL}/health`, {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Local Gemini proxy returned HTTP ${response.status}.`);
      const health = await response.json() as GeminiLabProxyHealth;
      if (
        health.status !== 'ok'
        || health.model !== 'gemini-3.6-flash'
        || typeof health.credentialConfigured !== 'boolean'
        || !Number.isInteger(health.maxImageBytes)
      ) {
        throw new Error('Local Gemini proxy returned an invalid health response.');
      }
      geminiProxyHealthRef.current = health;
      setGeminiProxyHealth(health);
      setGeminiProxyError('');
      return health;
    } catch (error: unknown) {
      geminiProxyHealthRef.current = null;
      setGeminiProxyHealth(null);
      setGeminiProxyError(getErrorMessage(error));
      return null;
    }
  }, []);

  const testLocalCropProxyDelivery = useCallback(async (crop: EpisodeCropBlob) => {
    const sampleKey = crop.sampleKey;
    setLocalProxyCropTests((current) => ({
      ...current,
      [crop.episodeId]: {
        sampleKey,
        status: 'sending',
        testedAt: Date.now(),
        bytes: null,
        error: null,
      },
    }));
    try {
      const response = await fetch(`${GEMINI_LAB_PROXY_URL}/validate-crop`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: crop.image,
      });
      const result = await response.json() as {
        received?: boolean;
        bytes?: number;
        forwardedToGemini?: boolean;
        error?: { message?: string };
      };
      if (!response.ok || result.received !== true || result.forwardedToGemini !== false) {
        throw new Error(result.error?.message ?? `Local proxy returned HTTP ${response.status}.`);
      }
      setLocalProxyCropTests((current) => ({
        ...current,
        [crop.episodeId]: {
          sampleKey,
          status: 'received',
          testedAt: Date.now(),
          bytes: result.bytes ?? crop.image.size,
          error: null,
        },
      }));
    } catch (error: unknown) {
      setLocalProxyCropTests((current) => ({
        ...current,
        [crop.episodeId]: {
          sampleKey,
          status: 'failed',
          testedAt: Date.now(),
          bytes: null,
          error: getErrorMessage(error),
        },
      }));
    }
  }, []);

  const requestReadyGeminiEpisodes = useCallback((now = Date.now()) => {
    if (!geminiEnabledRef.current) return;
    const health = geminiProxyHealthRef.current;
    const manager = episodeManagerRef.current;
    if (!manager || !health?.credentialConfigured) return;

    for (const episode of manager.getEpisodes()) {
      if (
        episode.state !== 'CANDIDATE'
        || episode.candidateReadyAt === null
        || now < episode.candidateReadyAt
        || geminiInFlightEpisodeIdsRef.current.has(episode.id)
      ) continue;

      const sample = episode.bestSample;
      const sampleKey = `${sample.frameId}:${sample.sourceIndex}`;
      const crop = episodeCropCacheRef.current.get(episode.id, sampleKey, now);
      if (!crop) continue;

      const admission = manager.reserveGeminiRequest(episode.id, now);
      if (!admission.admitted) {
        setEpisodeTelemetry(manager.getTelemetry());
        setEpisodes(manager.getEpisodes());
        continue;
      }

      displayEpisodeCrop(crop, 'gemini');
      geminiInFlightEpisodeIdsRef.current.add(episode.id);
      const sentAt = Date.now();
      const requestStartedAt = performance.now();
      setGeminiResults((current) => ({
        ...current,
        [episode.id]: {
          status: 'sending',
          sentAt,
          latencyMs: null,
          geminiLatencyMs: null,
          classification: null,
          confidence: null,
          reason: null,
          warning: null,
          error: null,
        },
      }));

      void (async () => {
        try {
          const response = await fetch(`${GEMINI_LAB_PROXY_URL}/classify-crop`, {
            method: 'POST',
            headers: { 'Content-Type': 'image/jpeg' },
            body: crop.image,
          });
          const result = await response.json() as {
            classification?: ObjectEpisodeClassification;
            confidence?: number;
            reason?: string;
            geminiMs?: number | null;
            error?: { message?: string };
          };
          if (!response.ok) {
            throw new Error(result.error?.message ?? `Local Gemini proxy returned HTTP ${response.status}.`);
          }
          if (
            !result.classification
            || !['PHONE', 'CALCULATOR', 'OTHER', 'UNCERTAIN'].includes(result.classification)
            || typeof result.confidence !== 'number'
            || !Number.isFinite(result.confidence)
            || result.confidence < 0
            || result.confidence > 1
            || typeof result.reason !== 'string'
            || result.reason.trim().length === 0
          ) {
            throw new Error('Gemini proxy returned an invalid classification result.');
          }
          const latencyMs = performance.now() - requestStartedAt;
          const managerCompleted = manager.completeRequest(episode.id, result.classification);
          if (componentMountedRef.current  && episodeManagerRef.current === manager) {
            setGeminiResults((current) => ({
              ...current,
              [episode.id]: {
                status: 'success',
                sentAt,
                latencyMs,
                geminiLatencyMs: typeof result.geminiMs === 'number'  && Number.isFinite(result.geminiMs)
                  ? result.geminiMs
                  : null,
                classification: result.classification ?? null,
                confidence: result.confidence ?? null,
                reason: result.reason?.trim() ?? null,
                warning: managerCompleted
                  ? null
                  : 'Gemini returned a valid classification, but the episode manager could not finalize its state.',
                error: null,
              },
            }));
          }
        } catch (error: unknown) {
          const message = getErrorMessage(error);
          const latencyMs = performance.now() - requestStartedAt;
          manager.failRequest(episode.id, Date.now(), message, false);
          if (componentMountedRef.current  && episodeManagerRef.current === manager) {
            setGeminiResults((current) => ({
              ...current,
              [episode.id]: {
                status: 'failed',
                sentAt,
                latencyMs,
                geminiLatencyMs: null,
                classification: null,
                confidence: null,
                reason: null,
                warning: null,
                error: message,
              },
            }));
          }
        } finally {
          geminiInFlightEpisodeIdsRef.current.delete(episode.id);
          if (componentMountedRef.current  && episodeManagerRef.current === manager) {
            setEpisodeTelemetry(manager.getTelemetry());
            setEpisodes(manager.getEpisodes());
          }
        }
      })();
    }
  }, [displayEpisodeCrop]);

  const resetEpisodeState = useCallback(() => {
    episodeManagerRef.current = new ObjectEpisodeManager();
    episodeCropCacheRef.current.reset();
    cooldownReappearancesRef.current = 0;
    duplicatePlanSuppressionsRef.current = 0;
    shadowPlannedEpisodeIdsRef.current.clear();
    setCooldownReappearances(0);
    setDuplicatePlanSuppressions(0);
    setShadowPlannedCount(0);
    setEpisodeTelemetry(episodeManagerRef.current.getTelemetry());
    setEpisodes([]);
    setEpisodeCrops([]);
    setEpisodeCropCacheStats(episodeCropCacheRef.current.getStats());
    setEpisodePipelineError('');
    setEpisodeFrameId('');
    setGeminiResults({});
    setLocalProxyCropTests({});
    clearEpisodeCropPreview();
  }, [clearEpisodeCropPreview]);

  useEffect(() => {
    void updateGeminiProxyHealth();
    const timer = window.setInterval(() => {
      void updateGeminiProxyHealth();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [updateGeminiProxyHealth]);

  useEffect(() => {
    if (geminiEnabled  && geminiProxyHealth?.credentialConfigured) {
      requestReadyGeminiEpisodes();
    }
  }, [geminiEnabled, geminiProxyHealth, requestReadyGeminiEpisodes]);

  useEffect(() => {
    const result = lastResultRef.current;
    const canvas = inferenceCanvasRef.current;
    if (result  && canvas) {
      drawInferenceFrame(
        canvas,
        result,
        overlayPredictions,
        showHandOverlay,
        showShadowOverlay,
      );
    }
  }, [frameCount, overlayPredictions, showHandOverlay, showShadowOverlay, shadowAssociations, handRegions]);

  useEffect(() => {
    associationTracksRef.current = [];
    nextAssociationTrackIdRef.current = 1;
  }, [shadowConfig]);

  useEffect(() => {
    if (candidatePredictions.length === 0) {
      if (selectedSourceIndex !== null) {
        setSelectedSourceIndex(null);
        clearCropPreview();
      }
      return;
    }
    if (!candidatePredictions.some(({ sourceIndex }) => sourceIndex === selectedSourceIndex)) {
      setSelectedSourceIndex(candidatePredictions[0].sourceIndex);
      clearCropPreview();
    }
  }, [candidatePredictions, clearCropPreview, selectedSourceIndex]);

  useEffect(() => {
    if (!Number.isFinite(nextEpisodeCropExpiry)) return undefined;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      const cache = episodeCropCacheRef.current;
      const entries = cache.list(now);
      setEpisodeCrops(entries);
      setEpisodeCropCacheStats(cache.getStats(now));
      const previewKey = episodeCropPreviewKeyRef.current;
      if (previewKey  && !entries.some(
        (entry) => `${entry.episodeId}:${entry.sampleKey}` === previewKey,
      )) {
        clearEpisodeCropPreview();
      }
    }, Math.max(0, nextEpisodeCropExpiry - Date.now() + 1));
    return () => window.clearTimeout(timer);
  }, [clearEpisodeCropPreview, nextEpisodeCropExpiry]);

  const loadModels = useCallback(async () => {
    if (modelLoadInFlightRef.current || (modelRef.current  && handModelRef.current)) return;
    modelLoadInFlightRef.current = true;
    try {
      if (!modelRef.current) {
        setModelLoading(true);
        setModelError('');
        const loaded = await loadPhoneDetectionModel();
        if (!componentMountedRef.current) {
          loaded.model.dispose();
          return;
        }
        modelRef.current = loaded;
        setModel(loaded);
      }
      if (!handModelRef.current) {
        setHandModelLoading(true);
        setHandModelError('');
        const loaded = await loadLabHandLandmarker();
        if (!componentMountedRef.current) {
          loaded.landmarker.close();
          return;
        }
        handModelRef.current = loaded;
        setHandModel(loaded);
      }
    } catch (error: unknown) {
      if (componentMountedRef.current) {
        const message = getErrorMessage(error);
        if (modelRef.current) setHandModelError(message);
        else setModelError(message);
      }
    } finally {
      modelLoadInFlightRef.current = false;
      if (componentMountedRef.current) {
        setModelLoading(false);
        setHandModelLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    componentMountedRef.current = true;
    void loadModels();
    const videoElement = videoRef.current;
    const episodeCropCache = episodeCropCacheRef.current;
    return () => {
      componentMountedRef.current = false;
      lifecycleRef.current += 1;
      continuousRef.current = false;
      if (continuousTimerRef.current !== null) {
        window.clearTimeout(continuousTimerRef.current);
        continuousTimerRef.current = null;
      }
      const activeStream = streamRef.current;
      streamRef.current = null;
      activeStream?.getTracks().forEach((track) => track.stop());
      if (videoElement) videoElement.srcObject = null;
      setCameraActive(false);
      setContinuous(false);
      const loadedModel = modelRef.current;
      const loadedHandModel = handModelRef.current;
      const runningInference = inferencePromiseRef.current;
      modelRef.current = null;
      handModelRef.current = null;
      lastFrameRef.current = null;
      lastResultRef.current = null;
      associationTracksRef.current = [];
      episodeCropCache.reset();
      episodeManagerRef.current = null;
      if (runningInference) {
        void runningInference.then(
          () => {
            loadedModel?.model.dispose();
            loadedHandModel?.landmarker.close();
          },
          () => {
            loadedModel?.model.dispose();
            loadedHandModel?.landmarker.close();
          },
        );
      } else {
        loadedModel?.model.dispose();
        loadedHandModel?.landmarker.close();
      }
      setModel(null);
      setHandModel(null);
      setPredictions([]);
      setHandRegions([]);
      setShadowAssociations([]);
      setHandCount(null);
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current);
      if (episodeCropUrlRef.current) URL.revokeObjectURL(episodeCropUrlRef.current);
    };
  }, [loadModels]);

  const runInference = useCallback(async () => {
    if (inferencePromiseRef.current) return inferencePromiseRef.current;
    const loaded = modelRef.current;
    const loadedHandModel = handModelRef.current;
    const video = videoRef.current;
    if (!loaded || !loadedHandModel || !video || !streamRef.current) return;

    const lifecycle = lifecycleRef.current;
    const pipelineStartedAt = performance.now();
    setInferenceBusy(true);
    setInferenceError('');
    const task = (async () => {
      const detectionResult = await detectPhone(loaded.model, video);
      const cocoLatencyMs = detectionResult.inferenceMs;
      const frame = detectionResult.frame;
      const frameWidth = detectionResult.frameWidth;
      const frameHeight = detectionResult.frameHeight;
      const frameTimestamp = performance.now();
      const rawPredictions = detectionResult.predictions;
      if (
        lifecycle !== lifecycleRef.current
        || loaded !== modelRef.current
        || loadedHandModel !== handModelRef.current
      ) return;

      const frameNumber = ++frameSequenceRef.current;
      const frameId = detectionResult.frameCurrentTime >= 0
        ? `${Date.now()}-${frameNumber}-${Math.round(detectionResult.frameCurrentTime * 1000)}`
        : `${Date.now()}-${frameNumber}`;
      const waitingAssociations = makeAmbiguousShadowAssociations(
        rawPredictions,
        'Waiting for Hand Landmarker analysis.',
      );
      lastFrameRef.current = frame;
      lastResultRef.current = {
        frameId,
        frame,
        frameWidth,
        frameHeight,
        predictions: rawPredictions,
        hands: [],
        associations: waitingAssociations,
      };
      setPredictions(rawPredictions);
      setShadowAssociations(waitingAssociations);
      setHandRegions([]);
      setHandCount(null);
      setInferenceMs(cocoLatencyMs);
      setHandInferenceMs(null);
      setPipelineMs(null);
      setAssociationMs(null);
      setEpisodeManagerMs(null);
      setEpisodeCropMs(null);
      setEpisodePipelineError('');
      setEpisodeFrameId(frameId);
      setFrameSize({ width: frameWidth, height: frameHeight });
      setFrameCount((count) => count + 1);
      const initialSelection = rawPredictions.find((prediction) => prediction.boundingBoxValid)
        ?? rawPredictions[0];
      setSelectedSourceIndex(initialSelection?.sourceIndex ?? null);
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current);
      cropUrlRef.current = null;
      setCropUrl(null);
      setCropError('');

      const handTimestamp = Math.max(Math.round(frameTimestamp), handTimestampRef.current + 1);
      handTimestampRef.current = handTimestamp;
      const handStartedAt = performance.now();
      let handLatencyMs: number | null = null;
      let handCountValue: number | null = null;
      let hands: ShadowHandRegion[] = [];
      let associations: ShadowAssociation[] = [];
      let handFailure = '';
      let associationLatencyMs = 0;
      try {
        const handResult = loadedHandModel.landmarker.detectForVideo(frame, handTimestamp);
        handLatencyMs = performance.now() - handStartedAt;
        if (
          lifecycle !== lifecycleRef.current
          || loaded !== modelRef.current
          || loadedHandModel !== handModelRef.current
        ) return;

        const associationStartedAt = performance.now();
        const associationResult = associateShadowPredictions(
          rawPredictions,
          handResult.landmarks,
          frameWidth,
          frameHeight,
          frameNumber,
          associationTracksRef.current,
          nextAssociationTrackIdRef.current,
          shadowConfigRef.current,
        );
        associationLatencyMs = performance.now() - associationStartedAt;
        associationTracksRef.current = associationResult.tracks;
        nextAssociationTrackIdRef.current = associationResult.nextTrackId;
        hands = associationResult.hands;
        associations = associationResult.associations;
        handCountValue = handResult.landmarks.length;
      } catch (error: unknown) {
        const message = getErrorMessage(error);
        handLatencyMs = performance.now() - handStartedAt;
        handFailure = message;
        associations = makeAmbiguousShadowAssociations(
          rawPredictions,
          `Hand Landmarker failed: ${message}`,
        );
        associationTracksRef.current = [];
      }
      if (
        lifecycle !== lifecycleRef.current
        || loaded !== modelRef.current
        || loadedHandModel !== handModelRef.current
      ) return;

      lastResultRef.current = {
        frameId,
        frame,
        frameWidth,
        frameHeight,
        predictions: rawPredictions,
        hands,
        associations,
      };
      setHandRegions(hands);
      setShadowAssociations(associations);
      setHandCount(handCountValue);
      setHandInferenceMs(handLatencyMs);
      setAssociationMs(associationLatencyMs);

      const associationBySourceIndex = new Map(
        associations.map((association) => [association.sourceIndex, association]),
      );
      const observedAt = Date.now();
      const cropStartedAt = performance.now();
      let cropFailure = '';
      const eligiblePredictions = rawPredictions.filter((prediction) => (
        isLabCandidate(prediction, candidateFilterRef.current)
      ));
      const observations = eligiblePredictions.flatMap((prediction) => {
        if (!prediction.bbox || !prediction.boundingBoxValid) return [];
        let cropQuality = 0;
        try {
          cropQuality = estimateObjectCropQuality(frame, prediction.bbox, prediction.confidence);
        } catch (error: unknown) {
          cropFailure = getErrorMessage(error);
        }
        return [{
          frameId,
          frameNumber,
          observedAt,
          sourceIndex: prediction.sourceIndex,
          className: prediction.className,
          confidence: prediction.confidence,
          bbox: prediction.bbox,
          association: associationBySourceIndex.get(prediction.sourceIndex)?.status ?? 'AMBIGUOUS',
          cropQuality,
        }];
      });

      const manager = episodeManagerRef.current;
      if (!manager) throw new Error('Production Object Episode Manager is unavailable.');
      const episodesBeforeFrame = manager.getEpisodes();
      const cooldownEpisodeIds = new Set(
        episodesBeforeFrame
          .filter((episode) => episode.state === 'COOLDOWN'  && (
            episode.cooldownUntil === null || observedAt <= episode.cooldownUntil
          ))
          .map((episode) => episode.id),
      );
      const plannedEpisodeIds = new Set(shadowPlannedEpisodeIdsRef.current);
      const managerStartedAt = performance.now();
      const frameResult = manager.observeFrame({
        frameId,
        frameNumber,
        observedAt,
        frameWidth,
        frameHeight,
        rawDetectionCount: rawPredictions.length,
        detections: observations,
      });
      let managerLatencyMs = performance.now() - managerStartedAt;
      const reappearedCooldownCount = manager.getEpisodes().filter((episode) => (
        cooldownEpisodeIds.has(episode.id)
         && episode.lastSeenFrameNumber === frameNumber
         && episode.state !== 'COOLDOWN'
      )).length;
      const repeatedPlanCount = manager.getEpisodes().filter((episode) => (
        !geminiEnabledRef.current
         &&
        plannedEpisodeIds.has(episode.id)
         && episode.lastSeenFrameNumber === frameNumber
      )).length;
      cooldownReappearancesRef.current += reappearedCooldownCount;
      duplicatePlanSuppressionsRef.current += repeatedPlanCount;
      if (geminiEnabledRef.current) {
        duplicatePlanSuppressionsRef.current += manager.getEpisodes().filter((episode) => (
          episode.requestAttempts > 0  && episode.lastSeenFrameNumber === frameNumber
        )).length;
      }

      const cropCache = episodeCropCacheRef.current;
      cropCache.prune(observedAt);
      const currentEpisodes = manager.getEpisodes();
      for (const episode of currentEpisodes) {
        const sample = episode.bestSample;
        if (sample.frameId !== frameId) continue;
        const sampleKey = `${sample.frameId}:${sample.sourceIndex}`;
        if (cropCache.get(episode.id, sampleKey, observedAt)) continue;
        const samplePrediction = rawPredictions.find(({ sourceIndex }) => sourceIndex === sample.sourceIndex);
        if (!samplePrediction?.bbox || !samplePrediction.boundingBoxValid) continue;
        try {
          const crop = await cropPaddedLabObjectEvidence(frame, samplePrediction.bbox);
          if (lifecycle !== lifecycleRef.current) return;
          cropCache.set({
            episodeId: episode.id,
            sampleKey,
            frameId,
            detectionIndex: sample.sourceIndex,
            bbox: [...samplePrediction.bbox],
            cropBounds: [crop.bounds.x, crop.bounds.y, crop.bounds.width, crop.bounds.height],
            image: crop.image,
          }, observedAt);
        } catch (error: unknown) {
          cropFailure = getErrorMessage(error);
        }
      }

      const shadowPlanStartedAt = performance.now();
      if (geminiEnabledRef.current) {
        requestReadyGeminiEpisodes(observedAt);
      } else {
        for (const candidate of frameResult.readyCandidates) {
          const sample = candidate.bestSample;
          const sampleKey = `${sample.frameId}:${sample.sourceIndex}`;
          if (!cropCache.get(candidate.id, sampleKey, observedAt)) continue;
          shadowPlannedEpisodeIdsRef.current.add(candidate.id);
        }
        setShadowPlannedCount(shadowPlannedEpisodeIdsRef.current.size);
      }
      if (!geminiEnabledRef.current) {
        managerLatencyMs += performance.now() - shadowPlanStartedAt;
      }

      const cacheNow = Date.now();
      const cacheEntries = cropCache.list(cacheNow);
      const cacheStats = cropCache.getStats(cacheNow);
      const updatedEpisodes = manager.getEpisodes();
      const previewKey = episodeCropPreviewKeyRef.current;
      if (previewKey  && !cacheEntries.some(
        (entry) => `${entry.episodeId}:${entry.sampleKey}` === previewKey,
      )) {
        if (episodeCropUrlRef.current) URL.revokeObjectURL(episodeCropUrlRef.current);
        episodeCropUrlRef.current = null;
        episodeCropPreviewKeyRef.current = null;
        setEpisodeCropUrl(null);
      }
      const pipelineWarnings = [
        handFailure ? `Hand Landmarker failed; ambiguous fallback used: ${handFailure}` : '',
        cropFailure ? `Best-sample crop unavailable: ${cropFailure}` : '',
      ].filter(Boolean);

      setEpisodeTelemetry(manager.getTelemetry(rawPredictions.length));
      setCooldownReappearances(cooldownReappearancesRef.current);
      setDuplicatePlanSuppressions(duplicatePlanSuppressionsRef.current);
      setEpisodes(updatedEpisodes);
      setEpisodeCrops(cacheEntries);
      setEpisodeCropCacheStats(cacheStats);
      setEpisodeCropMs(performance.now() - cropStartedAt);
      setEpisodeManagerMs(managerLatencyMs);
      setEpisodePipelineError(pipelineWarnings.join(' '));
      setPipelineMs(performance.now() - pipelineStartedAt);
    })();
    inferencePromiseRef.current = task;
    try {
      await task;
    } catch (error: unknown) {
      if (lifecycle === lifecycleRef.current) {
        setInferenceError(getErrorMessage(error));
        continuousRef.current = false;
        setContinuous(false);
        if (continuousTimerRef.current !== null) {
          window.clearTimeout(continuousTimerRef.current);
          continuousTimerRef.current = null;
        }
      }
    } finally {
      if (inferencePromiseRef.current === task) {
        inferencePromiseRef.current = null;
        if (componentMountedRef.current) setInferenceBusy(false);
      }
    }
  }, [requestReadyGeminiEpisodes]);

  const startCamera = async () => {
    if (streamRef.current || cameraStarting) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('This browser does not support camera access on this page.');
      return;
    }

    setCameraStarting(true);
    setCameraError('');
    const lifecycle = ++lifecycleRef.current;
    try {
      if (!modelRef.current || !handModelRef.current) {
        await loadModels();
        if (lifecycle !== lifecycleRef.current) return;
      }
      if (!modelRef.current || !handModelRef.current) {
        setCameraError('COCO-SSD and Hand Landmarker must both load before starting the camera.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (lifecycle !== lifecycleRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error('Webcam preview element is unavailable.');
      video.srcObject = stream;
      await video.play();
      setCameraActive(true);
    } catch (error: unknown) {
      setCameraError(getErrorMessage(error));
      const stream = streamRef.current;
      streamRef.current = null;
      stream?.getTracks().forEach((track) => track.stop());
      setCameraActive(false);
    } finally {
      if (lifecycle === lifecycleRef.current) setCameraStarting(false);
    }
  };

  const stopCamera = async () => {
    lifecycleRef.current += 1;
    continuousRef.current = false;
    geminiEnabledRef.current = false;
    setGeminiEnabled(false);
    setContinuous(false);
    if (continuousTimerRef.current !== null) {
      window.clearTimeout(continuousTimerRef.current);
      continuousTimerRef.current = null;
    }
    const runningInference = inferencePromiseRef.current;
    if (runningInference) await runningInference.catch(() => undefined);

    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    const loadedModel = modelRef.current;
    const loadedHandModel = handModelRef.current;
    modelRef.current = null;
    handModelRef.current = null;
    loadedModel?.model.dispose();
    loadedHandModel?.landmarker.close();
    setModel(null);
    setHandModel(null);
    setModelError('');
    setHandModelError('');
    setCameraError('');
    setInferenceError('');
    setCameraActive(false);
    setCameraStarting(false);
    setPredictions([]);
    setShadowAssociations([]);
    setHandRegions([]);
    setHandCount(null);
    setInferenceMs(null);
    setHandInferenceMs(null);
    setPipelineMs(null);
    setFrameSize(null);
    setSelectedSourceIndex(null);
    setCropError('');
    if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current);
    cropUrlRef.current = null;
    setCropUrl(null);
    lastFrameRef.current = null;
    lastResultRef.current = null;
    associationTracksRef.current = [];
    nextAssociationTrackIdRef.current = 1;
    frameSequenceRef.current = 0;
    handTimestampRef.current = 0;
    setAssociationMs(null);
    setEpisodeManagerMs(null);
    setEpisodeCropMs(null);
    resetEpisodeState();
    const canvas = inferenceCanvasRef.current;
    const context = canvas?.getContext('2d');
    context?.clearRect(0, 0, canvas?.width ?? 0, canvas?.height ?? 0);
  };

  const startContinuous = () => {
    if (!modelRef.current || !handModelRef.current || !streamRef.current || continuousRef.current) return;
    continuousRef.current = true;
    setContinuous(true);
    const tick = async () => {
      if (!continuousRef.current) return;
      await runInference();
      if (continuousRef.current) {
        continuousTimerRef.current = window.setTimeout(() => { void tick(); }, CONTINUOUS_INTERVAL_MS);
      }
    };
    void tick();
  };

  const stopContinuous = () => {
    continuousRef.current = false;
    setContinuous(false);
    if (continuousTimerRef.current !== null) {
      window.clearTimeout(continuousTimerRef.current);
      continuousTimerRef.current = null;
    }
  };

  const previewSelectedCrop = async () => {
    const selected = candidatePredictions.find((prediction) => prediction.sourceIndex === selectedSourceIndex);
    if (!lastFrameRef.current || !selected) {
      setCropError('Select a kept candidate before creating a crop preview.');
      return;
    }
    if (!selected.bbox || !selected.boundingBoxValid) {
      setCropError('Selected candidate has no valid crop box.');
      return;
    }

    setCropError('');
    try {
      const { image } = await cropPhoneEvidence(lastFrameRef.current, selected.bbox);
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current);
      const url = URL.createObjectURL(image);
      cropUrlRef.current = url;
      setCropUrl(url);
    } catch (error: unknown) {
      setCropError(getErrorMessage(error));
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current);
      cropUrlRef.current = null;
      setCropUrl(null);
    }
  };

  const previewEpisodeCrop = (episode: ObjectEpisode) => {
    const sampleKey = `${episode.bestSample.frameId}:${episode.bestSample.sourceIndex}`;
    const cached = episodeCrops.find(
      (entry) => entry.episodeId === episode.id  && entry.sampleKey === sampleKey,
    );
    if (!cached) {
      setEpisodeCropError('The episode best-sample crop is not currently cached in RAM.');
      return;
    }
    if (episodeCropUrlRef.current) URL.revokeObjectURL(episodeCropUrlRef.current);
    displayEpisodeCrop(cached, 'preview');
  };

  const aspectRatio = frameSize ? `${frameSize.width} / ${frameSize.height}` : '4 / 3';
  const renderShadowRows = (associations: ShadowAssociation[]) => associations.map((association) => {
    const prediction = predictions.find(({ sourceIndex }) => sourceIndex === association.sourceIndex);
    if (!prediction) return null;
    return (
      <tr key={association.sourceIndex}>
        <td>{association.sourceIndex}</td>
        <td>
          {prediction.className}<br />
          {((prediction.confidence ?? 0) * 100).toFixed(1)}%
        </td>
        <td>
          {prediction.bbox
            ? `[${prediction.bbox.map((value) => value.toFixed(1)).join(', ')}]`
            : 'missing'}
        </td>
        <td>
          <strong>{association.status}</strong><br />
          {association.reason}<br />
          {association.distancePx === null
            ? 'distance —'
            : `${association.distancePx.toFixed(1)} px (${((association.distanceRatio ?? 0) * 100).toFixed(1)}% diagonal)`}
          {association.handIndex === null ? '' : ` · hand ${association.handIndex + 1}`}
          {association.trackId === null ? '' : ` · track ${association.trackId}`}
        </td>
      </tr>
    );
  });

  return (
    <main className="lab-shell">
      <style>{`
        :root { color-scheme: light; font-family: system-ui, Segoe UI, sans-serif; background: #f3f6fb; color: #172033; }
        * { box-sizing: border-box; }
        body { margin: 0; min-width: 320px; }
        button { border: 0; border-radius: 9px; padding: 10px 14px; font: inherit; font-weight: 650; cursor: pointer; }
        button:disabled { opacity: .48; cursor: not-allowed; }
        button:focus-visible, select:focus-visible, input:focus-visible, summary:focus-visible { outline: 3px solid #93c5fd; outline-offset: 2px; }
        .lab-shell { max-width: 1440px; margin: 0 auto; padding: 24px; }
        .lab-header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 20px; }
        .lab-header h1 { margin: 0; font-size: clamp(24px, 3vw, 34px); }
        .lab-header p { margin: 8px 0 0; max-width: 760px; color: #475569; line-height: 1.5; }
        .lab-badge { border: 1px solid #bbf7d0; background: #f0fdf4; color: #166534; border-radius: 999px; padding: 7px 12px; font-weight: 700; }
        .lab-gemini-card { margin-bottom: 16px; padding: 16px; border: 2px solid #bfdbfe; border-radius: 14px; background: white; box-shadow: 0 4px 18px #1720330a; }
        .lab-gemini-top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, .75fr); gap: 16px; align-items: start; }
        .lab-gemini-top h2 { margin: 0 0 6px; font-size: 19px; }
        .lab-gemini-controls { display: grid; gap: 8px; }
        .lab-gemini-toggle { display: flex; align-items: center; gap: 8px; font-weight: 700; }
        .lab-gemini-result { margin-top: 12px; padding: 14px; border-radius: 10px; background: #eff6ff; }
        .lab-gemini-result.success { background: #f0fdf4; }
        .lab-gemini-result.failed { background: #fef2f2; }
        .lab-gemini-class { margin: 2px 0 8px; font-size: clamp(24px, 4vw, 36px); font-weight: 800; letter-spacing: .02em; }
        .lab-gemini-warning { padding: 8px 10px; border-radius: 8px; background: #fffbeb; color: #92400e; }
        .lab-advanced-section { margin: 12px 0; }
        .lab-advanced-section > summary { cursor: pointer; padding: 10px 12px; border: 1px solid #dbe3ee; border-radius: 9px; background: #f8fafc; color: #334155; font-size: 13px; font-weight: 700; }
        .lab-advanced-section[open] > summary { margin-bottom: 8px; }
        .lab-grid { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(320px, .85fr); gap: 16px; align-items: start; }
        .lab-panel { background: white; border: 1px solid #dbe3ee; border-radius: 14px; padding: 16px; box-shadow: 0 4px 18px #1720330a; }
        .lab-panel h2 { margin: 0 0 12px; font-size: 17px; }
        .lab-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0; }
        .lab-primary { background: #1d4ed8; color: white; }
        .lab-secondary { background: #e2e8f0; color: #172033; }
        .lab-danger { background: #fee2e2; color: #991b1b; }
        .lab-status { border-radius: 9px; padding: 10px 12px; background: #f1f5f9; color: #334155; font-size: 14px; line-height: 1.5; }
        .lab-status.ok { background: #f0fdf4; color: #166534; }
        .lab-status.error { background: #fef2f2; color: #991b1b; }
        .lab-stage-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .lab-stage { min-width: 0; }
        .lab-stage h3 { margin: 0 0 7px; font-size: 13px; color: #475569; }
        .lab-media { position: relative; overflow: hidden; width: 100%; aspect-ratio: var(--frame-ratio, 4 / 3); background: #0f172a; border-radius: 10px; }
        .lab-media video, .lab-media canvas { display: block; width: 100%; height: 100%; object-fit: contain; }
        .lab-placeholder { position: absolute; inset: 0; display: grid; place-items: center; padding: 16px; color: #cbd5e1; text-align: center; font-size: 14px; }
        .lab-small { color: #64748b; font-size: 12px; line-height: 1.5; }
        .lab-metrics { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0; }
        .lab-metric { padding: 10px; border: 1px solid #e2e8f0; border-radius: 9px; }
        .lab-metric strong { display: block; font-size: 18px; }
        .lab-metric span { color: #64748b; font-size: 11px; }
        .lab-table-wrap { max-height: 470px; overflow: auto; border: 1px solid #e2e8f0; border-radius: 9px; }
        .lab-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .lab-table th, .lab-table td { border-bottom: 1px solid #e2e8f0; padding: 8px; text-align: left; vertical-align: top; }
        .lab-table th { position: sticky; top: 0; background: #f8fafc; z-index: 1; }
        .lab-table tr.selected { background: #eff6ff; }
        .lab-table button { padding: 4px 7px; font-size: 11px; background: #dbeafe; }
        .lab-filter-box { margin: 12px 0; padding: 12px; border: 1px solid #dbe3ee; border-radius: 10px; background: #f8fafc; }
        .lab-filter-box label { font-size: 13px; }
        .lab-filter-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
        .lab-range { display: flex; align-items: center; gap: 10px; margin-top: 12px; }
        .lab-range input { flex: 1; min-width: 100px; }
        .lab-filter-options { margin-top: 12px; }
        .lab-filter-options summary { cursor: pointer; font-size: 13px; font-weight: 650; }
        .lab-class-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 8px; max-height: 190px; overflow: auto; margin-top: 10px; padding: 8px; background: white; border: 1px solid #e2e8f0; border-radius: 8px; }
        .lab-class-options label { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 11px; }
        .lab-class-options input { margin: 0; }
        .lab-filter-tools { display: flex; gap: 6px; margin-top: 8px; }
        .lab-filter-tools button { padding: 5px 8px; font-size: 11px; background: #e2e8f0; }
        .lab-overlay-options { display: flex; flex-wrap: wrap; gap: 12px; margin: 12px 0; }
        .lab-overlay-options label { display: flex; align-items: center; gap: 5px; font-size: 12px; }
        .lab-reasons { color: #991b1b; line-height: 1.45; }
        .lab-crop { width: min(100%, 480px); height: 300px; object-fit: contain; border: 1px solid #cbd5e1; border-radius: 8px; background: #0f172a; }
        .lab-checks { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
        .lab-checks span { border: 1px solid #dbe3ee; border-radius: 999px; padding: 5px 9px; font-size: 12px; color: #475569; }
        @media (max-width: 900px) { .lab-grid, .lab-gemini-top { grid-template-columns: 1fr; } }
        @media (max-width: 620px) { .lab-shell { padding: 14px; } .lab-stage-grid { grid-template-columns: 1fr; } .lab-metrics { grid-template-columns: repeat(2, 1fr); } .lab-class-options { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      `}</style>

      <header className="lab-header">
        <div>
          <h1>COCO-SSD object detection lab</h1>
          <p>
            Trang cô lập để thử model trong trình duyệt. Không đăng nhập, không gọi EduFlow API,
            không gửi frame lên server. Chỉ gửi JPEG crop tốt nhất tới Gemini qua proxy localhost
            khi bạn bật Gemini bên dưới. Webcam chỉ mở sau khi nhấn Start Camera.
          </p>
        </div>
        <span className="lab-badge">Local-only · Gemini {geminiEnabled ? 'ON' : 'OFF'}</span>
      </header>

      <section className="lab-gemini-card" aria-label="Gemini result">
        <div className="lab-gemini-top">
          <div>
            <h2>Kết quả Gemini gần nhất</h2>
            <p className="lab-small">
              Chỉ detection đang được giữ bởi bộ lọc mới tạo episode và có thể gửi crop; raw boxes khác
              vẫn được giữ để đối chiếu nhưng không được gửi.
            </p>
          </div>
          <div className="lab-gemini-controls">
            <label className="lab-gemini-toggle">
              <input
                type="checkbox"
                checked={geminiEnabled}
                disabled={!geminiProxyHealth?.credentialConfigured}
                onChange={(event) => {
                  const enabled = event.currentTarget.checked;
                  geminiEnabledRef.current = enabled;
                  setGeminiEnabled(enabled);
                }}
              />
              Bật Gemini thật (chỉ gửi ảnh crop)
            </label>
            <div className={`lab-status ${geminiProxyHealth?.credentialConfigured ? 'ok' : geminiProxyError ? 'error' : ''}`} role="status">
              {geminiProxyHealth
                ? geminiProxyHealth.credentialConfigured
                  ? `Proxy sẵn sàng · ${geminiProxyHealth.model} · crop tối đa ${Math.round(geminiProxyHealth.maxImageBytes / 1024)} KiB`
                  : 'Không tìm thấy GEMINI_API_KEY trong backend/.env.'
                : geminiProxyError
                  ? `Proxy localhost không khả dụng: ${geminiProxyError}`
                  : 'Đang kiểm tra proxy Gemini…'}
            </div>
            <button type="button" className="lab-secondary" onClick={() => void updateGeminiProxyHealth()}>
              Kiểm tra proxy
            </button>
            <button
              type="button"
              className="lab-secondary"
              disabled={geminiRequestInFlight}
              onClick={resetEpisodeState}
              title="Xóa episode và kết quả trong Lab nhưng giữ nguyên camera cùng các model đang tải."
            >
              Bắt đầu lượt test mới (không reload)
            </button>
          </div>
        </div>

        <div
          className={`lab-gemini-result ${latestGeminiResult?.result.status ?? ''}`}
          role="status"
          aria-live="polite"
        >
          {latestGeminiResult ? (
            <>
              <div className="lab-small">
                {latestGeminiResult.result.status === 'sending'
                  ? 'Gemini đang phân loại crop…'
                  : latestGeminiResult.result.status === 'success'
                    ? 'Kết quả phân loại'
                    : 'Gửi yêu cầu Gemini thất bại'}
                {latestGeminiEpisode  && ` · episode ${latestGeminiEpisode.id}`}
              </div>
              <div className="lab-gemini-class">
                {latestGeminiResult.result.status === 'sending'
                  ? 'ĐANG XỬ LÝ'
                  : latestGeminiResult.result.classification ?? 'CHƯA CÓ KẾT QUẢ'}
              </div>
              {latestGeminiResult.result.classification  && (
                <p>
                  Độ tin cậy: {((latestGeminiResult.result.confidence ?? 0) * 100).toFixed(1)}%
                  {latestGeminiResult.result.reason  && ` · ${latestGeminiResult.result.reason}`}
                </p>
              )}
              {latestGeminiResult.result.status !== 'sending'  && (
                <p className="lab-small">
                  Thời gian Gemini: {latestGeminiResult.result.geminiLatencyMs === null
                    ? '—'
                    : `${latestGeminiResult.result.geminiLatencyMs.toFixed(0)} ms`}
                  {' · '}
                  Tổng thời gian: {latestGeminiResult.result.latencyMs === null
                    ? '—'
                    : `${latestGeminiResult.result.latencyMs.toFixed(0)} ms`}
                  {' · '}
                  {new Date(latestGeminiResult.result.sentAt).toLocaleString()}
                </p>
              )}
              {latestGeminiResult.result.error  && (
                <p className="lab-reasons" role="alert">{latestGeminiResult.result.error}</p>
              )}
              {latestGeminiResult.result.warning  && (
                <p className="lab-gemini-warning" role="status">{latestGeminiResult.result.warning}</p>
              )}
            </>
          ) : (
            <>
              <strong>Chưa có kết quả từ Gemini</strong>
              <p className="lab-small">
                {geminiEnabled
                  ? 'Gemini đang bật. Nhấn Start Camera rồi chạy inference để tạo crop hợp lệ.'
                  : 'Gemini đang tắt. Bật công tắc, nhấn Start Camera rồi chạy inference; kết quả sẽ hiện ở đây.'}
              </p>
            </>
          )}
        </div>
        {episodeCropUrl  && (
          <>
            <p className="lab-small">
              {episodeCropPreviewMetadata?.purpose === 'gemini'
                ? 'Đây là JPEG chính xác đã gửi Gemini.'
                : 'Crop preview, chưa chắc đã được gửi Gemini.'}
              {episodeCropPreviewMetadata  && (
                <>
                  {' '}· episode {episodeCropPreviewMetadata.episodeId}
                  {' '}· frame {episodeCropPreviewMetadata.frameId}
                  {' '}· detection #{episodeCropPreviewMetadata.detectionIndex}
                </>
              )}
            </p>
            {episodeCropPreviewMetadata  && (
              <p className="lab-small">
                BBox nguồn [{episodeCropPreviewMetadata.bbox.map((value) => value.toFixed(1)).join(', ')}]
                {' '}· crop bounds [{episodeCropPreviewMetadata.cropBounds.map((value) => value.toFixed(1)).join(', ')}]
              </p>
            )}
            <img className="lab-crop" src={episodeCropUrl} alt="Exact JPEG crop selected for Gemini" />
          </>
        )}
        {episodeCropError  && <p className="lab-status error" role="alert">{episodeCropError}</p>}
      </section>

      <div className="lab-grid">
        <section className="lab-panel" aria-label="Webcam and detections">
          <h2>Webcam and inference frame</h2>
          <div
            className={`lab-status ${model  && handModel ? 'ok' : modelError || handModelError ? 'error' : ''}`}
            role="status"
            aria-live="polite"
          >
            <div>
              {modelLoading
                ? 'Loading COCO-SSD Lite…'
                : model
                  ? `COCO-SSD Lite · base=${model.modelBase} · TFJS=${model.backend} · load=${model.loadMs.toFixed(0)} ms`
                  : modelError
                    ? `COCO-SSD load failed: ${modelError}`
                    : 'COCO-SSD not loaded; it will load before camera start.'}
            </div>
            <div>
              {handModelLoading
                ? 'Loading MediaPipe Hand Landmarker…'
                : handModel
                  ? `Hand Landmarker · 2 hands · delegate=CPU · load=${handModel.loadMs.toFixed(0)} ms`
                  : handModelError
                    ? `Hand Landmarker load failed: ${handModelError}`
                    : 'Hand Landmarker not loaded; it will load before camera start.'}
            </div>
            <div>Model asset: {HAND_LANDMARKER_MODEL_URL}</div>
          </div>
          {(modelError || handModelError)  && (
            <div className="lab-actions">
              <button type="button" className="lab-secondary" onClick={() => void loadModels()}>
                Retry model loading
              </button>
            </div>
          )}

          <div className="lab-actions">
            {!cameraActive ? (
              <button
                type="button"
                className="lab-primary"
                disabled={cameraStarting || modelLoading || handModelLoading}
                onClick={() => void startCamera()}
              >
                {cameraStarting
                  ? 'Starting camera…'
                  : modelLoading || handModelLoading
                    ? 'Loading models…'
                    : 'Start Camera'}
              </button>
            ) : (
              <button type="button" className="lab-danger" onClick={() => void stopCamera()}>
                Stop Camera
              </button>
            )}
            <button
              type="button"
              className="lab-secondary"
              disabled={!model || !handModel || !cameraActive || inferenceBusy || continuous}
              onClick={() => void runInference()}
            >
              {inferenceBusy ? 'Running inference…' : 'Run inference once'}
            </button>
            {!continuous ? (
              <button
                type="button"
                className="lab-secondary"
                disabled={!model || !handModel || !cameraActive}
                onClick={startContinuous}
              >
                Start continuous (400 ms interval)
              </button>
            ) : (
              <button type="button" className="lab-danger" onClick={stopContinuous}>
                Stop continuous
              </button>
            )}
          </div>
          {cameraError  && <p className="lab-status error" role="alert">{cameraError}</p>}
          {inferenceError  && <p className="lab-status error" role="alert">{inferenceError}</p>}

          <div className="lab-stage-grid">
            <div className="lab-stage">
              <h3>Live webcam</h3>
              <div className="lab-media" style={{ aspectRatio }}>
                <video ref={videoRef} autoPlay muted playsInline aria-label="Live webcam preview" />
                {!cameraActive  && <div className="lab-placeholder">Camera is off</div>}
              </div>
            </div>
            <div className="lab-stage">
              <h3>Inference snapshot · {overlayMode === 'raw' ? 'all raw boxes' : 'filtered candidates only'}</h3>
              <div className="lab-media" style={{ aspectRatio }}>
                <canvas ref={inferenceCanvasRef} aria-label="Inference frame with bounding boxes" />
                {frameCount === 0  && <div className="lab-placeholder">Run one inference or start continuous mode.</div>}
              </div>
            </div>
          </div>

          <div className="lab-metrics">
            <div className="lab-metric"><strong>{predictions.length}</strong><span>raw detections</span></div>
            <div className="lab-metric"><strong>{candidatePredictions.length}</strong><span>kept candidates</span></div>
            <div className="lab-metric"><strong>{inferenceMs === null ? '—' : `${inferenceMs.toFixed(1)} ms`}</strong><span>COCO detect latency</span></div>
            <div className="lab-metric"><strong>{frameCount}</strong><span>COCO frames completed</span></div>
          </div>
          <details className="lab-advanced-section">
            <summary>Hand / pipeline diagnostics</summary>
            <div className="lab-metrics lab-metrics-shadow">
            <div className="lab-metric"><strong>{shadowCounts.BOX_OVERLAPS_HAND}</strong><span>BOX_OVERLAPS_HAND</span></div>
            <div className="lab-metric"><strong>{shadowCounts.NEAR_HAND}</strong><span>NEAR_HAND</span></div>
            <div className="lab-metric"><strong>{shadowCounts.POSSIBLE_INTERACTION}</strong><span>POSSIBLE_INTERACTION</span></div>
            <div className="lab-metric"><strong>{shadowCounts.FAR_FROM_HAND}</strong><span>FAR_FROM_HAND</span></div>
            <div className="lab-metric"><strong>{shadowCounts.AMBIGUOUS}</strong><span>AMBIGUOUS</span></div>
            <div className="lab-metric"><strong>{shadowCounts.NO_HAND}</strong><span>NO_HAND</span></div>
            <div className="lab-metric"><strong>{handCount === null ? '—' : handCount}</strong><span>hands detected</span></div>
            <div className="lab-metric"><strong>{handInferenceMs === null ? '—' : `${handInferenceMs.toFixed(1)} ms`}</strong><span>Hand Landmarker</span></div>
            <div className="lab-metric"><strong>{pipelineMs === null ? '—' : `${pipelineMs.toFixed(1)} ms`}</strong><span>total pipeline</span></div>
          </div>
          </details>
          <details className="lab-advanced-section">
            <summary>
              Advanced episode telemetry · {episodeTelemetry?.geminiRequests ?? 0} requests, {episodeTelemetry?.geminiSuccesses ?? 0} successes
            </summary>
            <div className="lab-filter-box" aria-label="Production Object Episode Manager telemetry">
            <h3>Production Object Episode Manager · Gemini request gate</h3>
            <p className="lab-small">
              The production manager tracks every raw detection and gates each episode. With Gemini OFF it
              records shadow plans only; with Gemini ON it reserves an episode before sending its cached crop.
              There are no mock classifications.
            </p>
            <div className="lab-metrics">
              <div className="lab-metric"><strong>{episodeTelemetry?.rawDetectionsTotal ?? 0}</strong><span>raw detections total</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.uniqueObjectTracks ?? 0}</strong><span>unique active tracks</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.objectEpisodes ?? 0}</strong><span>episodes</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.candidateEpisodes ?? 0}</strong><span>candidate episodes</span></div>
              <div className="lab-metric"><strong>{shadowPlannedCount}</strong><span>local shadow planned episodes · no budget reservation</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.duplicateDetectionsSuppressed ?? 0}</strong><span>duplicate boxes grouped</span></div>
              <div className="lab-metric"><strong>{duplicatePlanSuppressions}</strong><span>repeat-frame plans suppressed</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.requestsSuppressedAsDuplicate ?? 0}</strong><span>manager duplicate requests blocked</span></div>
              <div className="lab-metric"><strong>{cooldownReappearances}</strong><span>cooldown reuses · no new episode</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.cooldownEpisodes ?? 0}</strong><span>cooldown episodes</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.requestsBlockedByRateLimit ?? 0}</strong><span>rate-limit blocked</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.requestsBlockedByBudget ?? 0}</strong><span>budget blocked</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.requestsBlockedByExamLimit ?? 0}</strong><span>exam-limit blocked</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.requestsBlockedByRoomConcurrency ?? 0}</strong><span>room-concurrency blocked</span></div>
              <div className="lab-metric"><strong>{episodeCropCacheStats.entries} / {episodeCropCacheStats.maxEntries}</strong><span>best crops cached · RAM</span></div>
              <div className="lab-metric"><strong>{(episodeCropCacheStats.bytes / 1024).toFixed(0)} KiB</strong><span>crop bytes · max {(episodeCropCacheStats.maxBytes / (1024 * 1024)).toFixed(0)} MiB · {Math.round(episodeCropCacheStats.ttlMs / 1000)}s TTL</span></div>
            </div>
            <div className="lab-metrics">
              <div className="lab-metric"><strong>{episodeTelemetry?.geminiRequests ?? 0}</strong><span>actual Gemini requests</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.geminiSuccesses ?? 0}</strong><span>Gemini successes</span></div>
              <div className="lab-metric"><strong>{episodeTelemetry?.geminiFailures ?? 0}</strong><span>Gemini failures</span></div>
              <div className="lab-metric"><strong>{episodeCropCacheStats.evictions}</strong><span>crop cache evictions</span></div>
              <div className="lab-metric"><strong>{episodeCropCacheStats.expired}</strong><span>TTL expirations</span></div>
              <div className="lab-metric"><strong>{associationMs === null ? '—' : `${associationMs.toFixed(1)} ms`}</strong><span>association latency</span></div>
              <div className="lab-metric"><strong>{episodeManagerMs === null ? '—' : `${episodeManagerMs.toFixed(1)} ms`}</strong><span>episode manager latency</span></div>
              <div className="lab-metric"><strong>{episodeCropMs === null ? '—' : `${episodeCropMs.toFixed(1)} ms`}</strong><span>quality + crop cache latency</span></div>
            </div>
            <p className="lab-small">
              Current frame ID: {episodeFrameId || 'waiting for inference'} · shadow planned request is not an API call.
              Crop policy: at most one JPEG Blob per episode; ≤{Math.round(DEFAULT_EPISODE_CROP_CACHE_LIMITS.maxEntryBytes / 1024)} KiB each,
              {` `}{episodeCropCacheStats.maxEntries} entries maximum, TTL {Math.round(episodeCropCacheStats.ttlMs / 1000)}s.
              Requests remain 0 while disabled or while the proxy has no credential.
            </p>
            {episodePipelineError  && (
              <p className="lab-status error" role="alert">{episodePipelineError}</p>
            )}
            </div>
          </details>
          <details className="lab-advanced-section">
            <summary>Episode records and crop metadata · {episodes.length} episodes</summary>
          <h3>Production episode samples (latest 20)</h3>
          <div className="lab-table-wrap">
            <table className="lab-table">
              <thead>
                <tr>
                  <th>State / IDs</th><th>Class / association</th><th>Best sample</th><th>Crop / Gemini</th><th>Classification result</th>
                </tr>
              </thead>
              <tbody>
                {episodes.slice(-20).reverse().map((episode) => {
                  const sample = episode.bestSample;
                  const sampleKey = `${sample.frameId}:${sample.sourceIndex}`;
                  const geminiResult = geminiResults[episode.id];
                  const cached = episodeCrops.find(
                    (entry) => entry.episodeId === episode.id  && entry.sampleKey === sampleKey,
                  );
                  return (
                    <tr key={episode.id}>
                      <td><strong>{episode.state}</strong><br />episode {episode.id}<br />track {episode.trackId}<br />{episode.hitFrames} observed frames</td>
                      <td>{episode.detectorClass}<br />association: {sample.association}<br />{episode.blockedReason ? `blocked: ${episode.blockedReason}` : 'not blocked'}</td>
                      <td>
                        {sample.frameId}<br />detection #{sample.sourceIndex}<br />
                        score {sample.confidence === null ? '—' : `${(sample.confidence * 100).toFixed(1)}%`} · quality {sample.cropQuality.toFixed(3)}<br />
                        Original bbox: [{sample.bbox.map((value) => value.toFixed(1)).join(', ')}]
                      </td>
                      <td>
                        {cached
                          ? `${(cached.image.size / 1024).toFixed(1)} KiB · expires in ${Math.max(0, Math.ceil((cached.expiresAt - Date.now()) / 1000))}s`
                          : 'best crop not cached'}
                        {cached  && (
                          <>
                            <br />Padded crop: [{cached.cropBounds.map((value) => value.toFixed(1)).join(', ')}]
                          </>
                        )}
                        <br />{shadowPlannedEpisodeIdsRef.current.has(episode.id)  && !episode.requestAttempts ? 'SHADOW PLANNED' : episode.requestAttempts ? 'REQUEST RESERVED' : 'not planned'}
                        <br />
                        <button
                          type="button"
                          disabled={!cached}
                          onClick={() => previewEpisodeCrop(episode)}
                        >
                          Preview best sample
                        </button>
                        <br />
                        <button
                          type="button"
                          disabled={!cached}
                          onClick={() => {
                            if (cached) void testLocalCropProxyDelivery(cached);
                          }}
                        >
                          Verify local proxy receipt
                        </button>
                        {localProxyCropTests[episode.id]?.sampleKey === sampleKey  && (
                          <div className="lab-small" role="status">
                            {localProxyCropTests[episode.id].status === 'sending'
                              ? 'Sending to localhost only…'
                              : localProxyCropTests[episode.id].status === 'received'
                                ? `Proxy received ${localProxyCropTests[episode.id].bytes} bytes; not forwarded to Gemini.`
                                : `Local proxy test failed: ${localProxyCropTests[episode.id].error}`}
                          </div>
                        )}
                      </td>
                      <td>
                        {geminiResult
                          ? <>
                            <strong>{geminiResult.status === 'sending' ? 'SENDING' : geminiResult.status.toUpperCase()}</strong><br />
                            Sent: {new Date(geminiResult.sentAt).toLocaleString()}<br />
                            Round-trip: {geminiResult.latencyMs === null ? '—' : `${geminiResult.latencyMs.toFixed(0)} ms`}<br />
                            Gemini: {geminiResult.geminiLatencyMs === null ? '—' : `${geminiResult.geminiLatencyMs.toFixed(0)} ms`}<br />
                            {geminiResult.classification  && (
                              <>
                                Result: {geminiResult.classification} · {((geminiResult.confidence ?? 0) * 100).toFixed(1)}%<br />
                                {geminiResult.reason}
                              </>
                            )}
                            {geminiResult.error  && <span className="lab-reasons">{geminiResult.error}</span>}
                          </>
                          : 'No Gemini request for this episode.'}
                      </td>
                    </tr>
                  );
                })}
                {episodes.length === 0  && (
                  <tr><td colSpan={5}>No object episodes yet. Start the camera and run inference manually or continuously.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="lab-small">
            Every raw COCO box stays in the raw list. COCO runs first with detect(frame, 20, 0.01);
            Hand Landmarker processes the same captured canvas on CPU. Only selected padded JPEG crops may be sent
            when Gemini is enabled; raw frames and all other detections remain local.
          </p>
          </details>
        </section>

        <aside className="lab-panel">
          <h2>Detection filters and candidates</h2>
          <p className="lab-small">
            Filtered boxes are shown by default. Changing class/confidence filters returns the overlay to filtered mode;
            switch to All raw to compare. Raw predictions and shadow associations are always retained.
          </p>

          <div className="lab-filter-box">
            <div className="lab-filter-row">
              <label>
                <input
                  type="checkbox"
                  checked={classFilterEnabled}
                  onChange={(event) => {
                    setClassFilterEnabled(event.currentTarget.checked);
                    setOverlayMode('kept');
                  }}
                />{' '}
                Apply class filter
              </label>
              <strong>{selectedClasses.size} classes selected</strong>
            </div>
            <label className="lab-range">
              Confidence threshold
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={confidenceThreshold}
                onChange={(event) => {
                  setConfidenceThreshold(Number(event.currentTarget.value));
                  setOverlayMode('kept');
                }}
                aria-label="Minimum confidence threshold"
              />
              <output>{(confidenceThreshold * 100).toFixed(0)}%</output>
            </label>
            <details className="lab-filter-options">
              <summary>Choose classes to keep when class filtering is enabled</summary>
              <div className="lab-filter-tools">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClasses(new Set(classOptions));
                    setOverlayMode('kept');
                  }}
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClasses(new Set());
                    setOverlayMode('kept');
                  }}
                >
                  Clear all
                </button>
              </div>
              <div className="lab-class-options">
                {classOptions.map((className) => (
                  <label key={className}>
                    <input
                      type="checkbox"
                      checked={selectedClasses.has(className)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelectedClasses((current) => {
                          const next = new Set(current);
                          if (checked) next.add(className);
                          else next.delete(className);
                          return next;
                        });
                        setOverlayMode('kept');
                      }}
                    />
                    <span>{className}</span>
                  </label>
                ))}
              </div>
            </details>
          </div>

          <div className="lab-filter-box">
            <strong>Shadow overlays</strong>
            <div className="lab-filter-row" style={{ marginTop: 8 }}>
              <label>
                <input
                  type="checkbox"
                  checked={showHandOverlay}
                  onChange={(event) => setShowHandOverlay(event.currentTarget.checked)}
                />{' '}
                Hand landmarks + ROI
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={showShadowOverlay}
                  onChange={(event) => setShowShadowOverlay(event.currentTarget.checked)}
                />{' '}
                Shadow status colors / labels
              </label>
            </div>
            <details className="lab-filter-options">
              <summary>Adjust shadow ROI and temporal thresholds</summary>
              <label className="lab-range">
                ROI padding
                <input
                  type="range"
                  min="0"
                  max="80"
                  step="5"
                  value={roiPaddingPct}
                  onChange={(event) => setRoiPaddingPct(Number(event.currentTarget.value))}
                  aria-label="Hand ROI padding"
                />
                <output>{roiPaddingPct}%</output>
              </label>
              <label className="lab-range">
                Near-hand gap
                <input
                  type="range"
                  min="0"
                  max="10"
                  step="0.5"
                  value={nearDistancePct}
                  onChange={(event) => setNearDistancePct(Number(event.currentTarget.value))}
                  aria-label="Near-hand distance threshold"
                />
                <output>{nearDistancePct}% frame diagonal</output>
              </label>
              <label className="lab-range">
                Far-hand gap
                <input
                  type="range"
                  min="11"
                  max="40"
                  step="1"
                  value={farDistancePct}
                  onChange={(event) => setFarDistancePct(Number(event.currentTarget.value))}
                  aria-label="Far-hand distance threshold"
                />
                <output>{farDistancePct}% frame diagonal</output>
              </label>
              <label className="lab-range">
                Near frames
                <input
                  type="range"
                  min="2"
                  max="8"
                  step="1"
                  value={interactionFrames}
                  onChange={(event) => setInteractionFrames(Number(event.currentTarget.value))}
                  aria-label="Minimum near frames for possible interaction"
                />
                <output>{interactionFrames}</output>
              </label>
              <label className="lab-range">
                Co-motion intervals
                <input
                  type="range"
                  min="1"
                  max="5"
                  step="1"
                  value={coMotionFrames}
                  onChange={(event) => setCoMotionFrames(Number(event.currentTarget.value))}
                  aria-label="Minimum co-motion intervals"
                />
                <output>{coMotionFrames}</output>
              </label>
              <p className="lab-small">
                POSSIBLE_INTERACTION requires sustained near-hand association and object/hand co-motion;
                static proximity stays NEAR_HAND. All values are shadow-only and reset temporal tracks when adjusted.
              </p>
            </details>
          </div>

          <fieldset className="lab-overlay-options" aria-label="Bounding-box overlay mode">
            <legend className="lab-small">Box view (display only; raw predictions are never filtered)</legend>
            <label>
              <input
                type="radio"
                name="overlay-mode"
                checked={overlayMode === 'raw'}
                onChange={() => setOverlayMode('raw')}
              />
              All raw ({predictions.length})
            </label>
            <label>
              <input
                type="radio"
                name="overlay-mode"
                checked={overlayMode === 'kept'}
                onChange={() => setOverlayMode('kept')}
              />
              Filtered only ({candidatePredictions.length})
            </label>
          </fieldset>
          <p className="lab-small">
            BOX_OVERLAPS_HAND means the detection covers part of the convex hull of hand landmarks; NEAR_HAND means it is nearby without enough hull overlap.
            Both are geometry only, not proof of holding. Raw predictions and shadow analysis remain unfiltered;
            the episode manager and Gemini candidate gate use only detections kept by the current class/confidence filters.
            Calculator is not a COCO-SSD class; its box may be labeled cell phone, remote, book, or another class.
          </p>

          <details className="lab-advanced-section">
            <summary>
              Detection details · {predictions.length} raw, {candidatePredictions.length} kept, {excludedPredictions.length} excluded
            </summary>
          <h3>Kept candidates ({candidatePredictions.length})</h3>
          <div className="lab-table-wrap">
            <table className="lab-table">
              <thead>
                <tr><th>#</th><th>Class / score</th><th>BBox [x, y, w, h]</th><th>Crop</th></tr>
              </thead>
              <tbody>
                {candidatePredictions.map((prediction) => (
                  <tr
                    key={prediction.sourceIndex}
                    className={selectedSourceIndex === prediction.sourceIndex ? 'selected' : ''}
                  >
                    <td>{prediction.sourceIndex}</td>
                    <td>{prediction.className}<br />{(prediction.confidence ?? 0).toFixed(4)} ({((prediction.confidence ?? 0) * 100).toFixed(1)}%)</td>
                    <td>{prediction.bbox ? `[${prediction.bbox.map((value) => value.toFixed(1)).join(', ')}]` : 'missing'}<br />{prediction.boundingBoxValid ? 'valid' : 'invalid'}</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSourceIndex(prediction.sourceIndex);
                          clearCropPreview();
                        }}
                      >
                        {selectedSourceIndex === prediction.sourceIndex ? 'Selected' : 'Select'}
                      </button>
                    </td>
                  </tr>
                ))}
                {candidatePredictions.length === 0  && (
                  <tr><td colSpan={4}>No predictions currently pass the filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <h3 style={{ marginTop: 16 }}>Excluded detections ({excludedPredictions.length})</h3>
          <div className="lab-table-wrap">
            <table className="lab-table">
              <thead>
                <tr><th>#</th><th>Class / score</th><th>Reason excluded</th></tr>
              </thead>
              <tbody>
                {excludedPredictions.map(({ prediction, reasons }) => (
                  <tr key={prediction.sourceIndex}>
                    <td>{prediction.sourceIndex}</td>
                    <td>
                      {prediction.className}<br />
                      {(prediction.confidence ?? 0).toFixed(4)} ({((prediction.confidence ?? 0) * 100).toFixed(1)}%)
                      <br />
                      {prediction.bbox
                        ? `[${prediction.bbox.map((value) => value.toFixed(1)).join(', ')}]`
                        : 'bbox missing'}
                    </td>
                    <td className="lab-reasons">{reasons.join(' ')}</td>
                  </tr>
                ))}
                {excludedPredictions.length === 0  && (
                  <tr><td colSpan={3}>No detections excluded by the current filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <h3 style={{ marginTop: 20 }}>Shadow-kept detections ({shadowKept.length})</h3>
          <p className="lab-small">BOX_OVERLAPS_HAND, NEAR_HAND and POSSIBLE_INTERACTION are geometric/temporal observations only, not proof that an item is held.</p>
          <div className="lab-table-wrap">
            <table className="lab-table">
              <thead><tr><th>#</th><th>Class / score</th><th>BBox</th><th>Shadow association</th></tr></thead>
              <tbody>
                {renderShadowRows(shadowKept)}
                {shadowKept.length === 0  && <tr><td colSpan={4}>No raw detections are near a hand yet.</td></tr>}
              </tbody>
            </table>
          </div>

          <h3 style={{ marginTop: 16 }}>Hypothetically excluded as FAR_FROM_HAND ({shadowFar.length})</h3>
          <p className="lab-small">These boxes remain in the raw predictions and are not actually excluded.</p>
          <div className="lab-table-wrap">
            <table className="lab-table">
              <thead><tr><th>#</th><th>Class / score</th><th>BBox</th><th>Shadow association</th></tr></thead>
              <tbody>
                {renderShadowRows(shadowFar)}
                {shadowFar.length === 0  && <tr><td colSpan={4}>No raw detections are far from a hand.</td></tr>}
              </tbody>
            </table>
          </div>

          <h3 style={{ marginTop: 16 }}>Unresolved: AMBIGUOUS / NO_HAND ({shadowUnresolved.length})</h3>
          <div className="lab-table-wrap">
            <table className="lab-table">
              <thead><tr><th>#</th><th>Class / score</th><th>BBox</th><th>Shadow association</th></tr></thead>
              <tbody>
                {renderShadowRows(shadowUnresolved)}
                {shadowUnresolved.length === 0  && <tr><td colSpan={4}>No unresolved raw detections.</td></tr>}
              </tbody>
            </table>
          </div>
          </details>

          <h3 style={{ marginTop: 16 }}>Candidate crop preview</h3>
          <p className="lab-small">
            Select a kept candidate to preview its crop. Excluded predictions cannot be cropped.
          </p>
          <div className="lab-actions">
            <button
              type="button"
              className="lab-secondary"
              disabled={
                !lastFrameRef.current
                || !candidatePredictions.some(({ sourceIndex }) => sourceIndex === selectedSourceIndex)
              }
              onClick={() => void previewSelectedCrop()}
            >
              Preview selected crop
            </button>
          </div>
          {cropError  && <p className="lab-status error" role="alert">Crop error: {cropError}</p>}
          {cropUrl  && <img className="lab-crop" src={cropUrl} alt="Selected detector bounding box crop preview" />}
          {frameSize  && <p className="lab-small">Source frame: {frameSize.width} × {frameSize.height}; latest inference #{frameCount}.</p>}

          <h2 style={{ marginTop: 22 }}>Test cases</h2>
          <p className="lab-small">Try each item separately, centered and then at the frame edges:</p>
          <div className="lab-checks" aria-label="Suggested test cases">
            <span>No object</span><span>Phone</span><span>Calculator</span><span>Remote</span><span>Book / notebook</span>
          </div>
          <p className="lab-small" style={{ marginTop: 12 }}>
            No exam/auth/database or production backend calls are made. The only optional network route is the
            localhost Gemini test proxy, used for a JPEG crop only when the explicit Gemini toggle is on.
            Model weights load directly through the TensorFlow.js model package.
          </p>
        </aside>
      </div>
    </main>
  );
}
