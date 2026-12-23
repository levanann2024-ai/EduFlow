import type { ShadowAssociationStatus } from '../../../objectDetectionLabShadow';
import type { ObjectBoundingBox } from './objectDetectionGeometry';

export type ObjectEpisodeState =
  | 'NEW'
  | 'CANDIDATE'
  | 'PROCESSING'
  | 'CLASSIFIED'
  | 'COOLDOWN'
  | 'ENDED'
  | 'FAILED';

export type ObjectEpisodeClassification = 'PHONE' | 'CALCULATOR' | 'OTHER' | 'UNCERTAIN';
type ObjectEpisodeLimitReason = 'rate_limit' | 'exam_limit' | 'budget' | 'room_concurrency';

export interface ObjectEpisodeObservation {
  frameId: string;
  frameNumber: number;
  observedAt: number;
  sourceIndex: number;
  className: string;
  confidence: number | null;
  bbox: ObjectBoundingBox;
  association: ShadowAssociationStatus;
  cropQuality: number;
}

export interface ObjectEpisodeSample {
  frameId: string;
  frameNumber: number;
  sourceIndex: number;
  className: string;
  confidence: number | null;
  bbox: ObjectBoundingBox;
  association: ShadowAssociationStatus;
  cropQuality: number;
}

export interface ObjectEpisode {
  id: string;
  trackId: string;
  state: ObjectEpisodeState;
  bbox: ObjectBoundingBox;
  detectorClass: string;
  firstSeenAt: number;
  lastSeenAt: number;
  lastSeenFrameNumber: number;
  hitFrames: number;
  qualifiedFrames: number;
  candidateReadyAt: number | null;
  bestSample: ObjectEpisodeSample;
  sourceIndices: number[];
  requestAttempts: number;
  retryCount: number;
  retryAllowed: boolean;
  classification: ObjectEpisodeClassification | null;
  failureReason: string | null;
  cooldownUntil: number | null;
  stateBeforeCooldown: ObjectEpisodeState | null;
  shadowPlanned: boolean;
  blockedReason: ObjectEpisodeLimitReason | null;
}

export interface ObjectEpisodeConfig {
  trackRetentionMs: number;
  episodeCooldownMs: number;
  minTrackIou: number;
  minTrackContainment: number;
  maxCentroidDistanceRatio: number;
  duplicateIou: number;
  duplicateContainment: number;
  priorityStableFrames: number;
  fallbackStableFrames: number;
  farFallbackFrames: number;
  candidateWindowMs: number;
  maxRequestsPerMinute: number;
  maxRequestsPerExam: number;
  maxBudgetUnitsPerExam: number;
  budgetUnitsPerRequest: number;
  maxRoomConcurrency: number;
  maxRequestsPerEpisode: number;
  maxRetriesPerEpisode: number;
}

export const DEFAULT_OBJECT_EPISODE_CONFIG: ObjectEpisodeConfig = {
  trackRetentionMs: 2_500,
  episodeCooldownMs: 45_000,
  minTrackIou: 0.2,
  minTrackContainment: 0.65,
  maxCentroidDistanceRatio: 0.08,
  duplicateIou: 0.45,
  duplicateContainment: 0.65,
  priorityStableFrames: 2,
  fallbackStableFrames: 3,
  farFallbackFrames: 5,
  candidateWindowMs: 1_200,
  maxRequestsPerMinute: 4,
  maxRequestsPerExam: 30,
  maxBudgetUnitsPerExam: 30,
  budgetUnitsPerRequest: 1,
  maxRoomConcurrency: 3,
  maxRequestsPerEpisode: 2,
  maxRetriesPerEpisode: 1,
};

export interface ObjectEpisodeTelemetry {
  rawDetections: number;
  rawDetectionsTotal: number;
  uniqueObjectTracks: number;
  objectEpisodes: number;
  newEpisodes: number;
  candidateEpisodes: number;
  processingEpisodes: number;
  classifiedEpisodes: number;
  cooldownEpisodes: number;
  endedEpisodes: number;
  failedEpisodes: number;
  geminiRequests: number;
  geminiSuccesses: number;
  geminiFailures: number;
  duplicateDetectionsSuppressed: number;
  requestsSuppressedAsDuplicate: number;
  requestsBlockedByRateLimit: number;
  requestsBlockedByBudget: number;
  requestsBlockedByExamLimit: number;
  requestsBlockedByRoomConcurrency: number;
  shadowPlannedRequests: number;
  budgetUnitsUsed: number;
}

export interface ObjectEpisodeRuntimeTelemetry extends ObjectEpisodeTelemetry {
  handCount: number | null;
  cocoInferenceMs: number | null;
  handModelLoadMs: number | null;
  handInferenceMs: number | null;
  pipelineLatencyMs: number | null;
  associationCounts: Record<ShadowAssociationStatus, number>;
}

export interface ObjectEpisodeFrameResult {
  rawDetectionCount: number;
  uniqueObjectTracks: number;
  duplicateDetectionsSuppressed: number;
  readyCandidates: ObjectEpisode[];
  telemetry: ObjectEpisodeTelemetry;
}

export type ObjectEpisodeAdmission =
  | { admitted: true; attempt: number; episodeId: string }
  | {
    admitted: false;
    reason: 'not_candidate' | 'duplicate' | 'rate_limit' | 'exam_limit' | 'budget' | 'room_concurrency';
    episodeId: string;
  };

const PRIORITY_ASSOCIATIONS = new Set<ShadowAssociationStatus>([
  'BOX_OVERLAPS_HAND',
  'NEAR_HAND',
  'POSSIBLE_INTERACTION',
]);
const FALLBACK_ASSOCIATIONS = new Set<ShadowAssociationStatus>(['AMBIGUOUS', 'NO_HAND']);

function boxArea(bbox: ObjectBoundingBox) {
  return Math.max(0, bbox[2]) * Math.max(0, bbox[3]);
}

function overlapMeasures(first: ObjectBoundingBox, second: ObjectBoundingBox) {
  const width = Math.max(0, Math.min(first[0] + first[2], second[0] + second[2]) - Math.max(first[0], second[0]));
  const height = Math.max(0, Math.min(first[1] + first[3], second[1] + second[3]) - Math.max(first[1], second[1]));
  const intersection = width * height;
  const firstArea = boxArea(first);
  const secondArea = boxArea(second);
  const union = firstArea + secondArea - intersection;
  return {
    iou: union > 0 ? intersection / union : 0,
    containment: Math.min(firstArea, secondArea) > 0
      ? intersection / Math.min(firstArea, secondArea)
      : 0,
  };
}

function centerDistanceRatio(first: ObjectBoundingBox, second: ObjectBoundingBox, diagonal: number) {
  if (diagonal <= 0) return 1;
  const firstX = first[0] + first[2] / 2;
  const firstY = first[1] + first[3] / 2;
  const secondX = second[0] + second[2] / 2;
  const secondY = second[1] + second[3] / 2;
  return Math.hypot(firstX - secondX, firstY - secondY) / diagonal;
}

function isDuplicate(first: ObjectEpisodeObservation, second: ObjectEpisodeObservation, config: ObjectEpisodeConfig) {
  const overlap = overlapMeasures(first.bbox, second.bbox);
  return overlap.iou >= config.duplicateIou || overlap.containment >= config.duplicateContainment;
}

function associationRank(status: ShadowAssociationStatus) {
  if (status === 'POSSIBLE_INTERACTION') return 5;
  if (status === 'BOX_OVERLAPS_HAND') return 4;
  if (status === 'NEAR_HAND') return 3;
  if (FALLBACK_ASSOCIATIONS.has(status)) return 2;
  return 1;
}

function groupDuplicateDetections(
  observations: ObjectEpisodeObservation[],
  config: ObjectEpisodeConfig,
) {
  const parent = observations.map((_, index) => index);
  const find = (index: number): number => {
    if (parent[index] !== index) parent[index] = find(parent[index]);
    return parent[index];
  };
  const unite = (first: number, second: number) => {
    const firstRoot = find(first);
    const secondRoot = find(second);
    if (firstRoot !== secondRoot) parent[secondRoot] = firstRoot;
  };

  for (let first = 0; first < observations.length; first += 1) {
    for (let second = first + 1; second < observations.length; second += 1) {
      if (isDuplicate(observations[first], observations[second], config)) unite(first, second);
    }
  }

  const groups = new Map<number, ObjectEpisodeObservation[]>();
  observations.forEach((observation, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), observation]);
  });
  return [...groups.values()].map((members) => {
    const ordered = [...members].sort((first, second) => (
      second.cropQuality - first.cropQuality
      || (second.confidence ?? -1) - (first.confidence ?? -1)
    ));
    const representative = ordered[0];
    const bestAssociation = [...members].sort(
      (first, second) => associationRank(second.association) - associationRank(first.association),
    )[0].association;
    return {
      representative: { ...representative, association: bestAssociation },
      members,
    };
  });
}

function requiredStableFrames(status: ShadowAssociationStatus, config: ObjectEpisodeConfig) {
  if (PRIORITY_ASSOCIATIONS.has(status)) return config.priorityStableFrames;
  if (FALLBACK_ASSOCIATIONS.has(status)) return config.fallbackStableFrames;
  return config.farFallbackFrames;
}

export class ObjectEpisodeManager {
  private readonly config: ObjectEpisodeConfig;

  private episodes: ObjectEpisode[] = [];

  private nextEpisodeNumber = 1;

  private requestTimes: number[] = [];

  private requests = 0;

  private successes = 0;

  private failures = 0;

  private activeRequests = 0;

  private budgetUnitsUsed = 0;

  private shadowPlanTimes: number[] = [];

  private shadowPlans = 0;

  private duplicateDetectionsSuppressed = 0;

  private duplicateRequestSuppressedEpisodes = new Set<string>();

  private rateBlockedEpisodes = new Set<string>();

  private budgetBlockedEpisodes = new Set<string>();

  private examLimitBlockedEpisodes = new Set<string>();

  private roomConcurrencyBlockedEpisodes = new Set<string>();

  private rawDetectionsTotal = 0;

  constructor(config: Partial<ObjectEpisodeConfig> = {}) {
    this.config = { ...DEFAULT_OBJECT_EPISODE_CONFIG, ...config };
    if (
      this.config.trackRetentionMs < 0
      || this.config.episodeCooldownMs < 0
      || this.config.candidateWindowMs < 0
      || this.config.maxRequestsPerMinute < 1
      || this.config.maxRequestsPerExam < 1
      || this.config.maxBudgetUnitsPerExam < 0
      || this.config.budgetUnitsPerRequest < 0
      || this.config.maxRoomConcurrency < 1
      || this.config.maxRequestsPerEpisode < 1
      || this.config.maxRetriesPerEpisode < 0
    ) {
      throw new Error('Object episode configuration contains invalid limits.');
    }
  }

  observeFrame(input: {
    frameId: string;
    frameNumber: number;
    observedAt: number;
    frameWidth: number;
    frameHeight: number;
    rawDetectionCount?: number;
    detections: ObjectEpisodeObservation[];
  }): ObjectEpisodeFrameResult {
    if (
      !input.frameId
      || !Number.isInteger(input.frameNumber)
      || !Number.isFinite(input.observedAt)
      || input.frameWidth <= 0
      || input.frameHeight <= 0
    ) {
      throw new Error('Object episode frame metadata is invalid.');
    }

    const grouped = groupDuplicateDetections(input.detections, this.config);
    const frameDuplicateCount = input.detections.length - grouped.length;
    const rawDetectionCount = input.rawDetectionCount ?? input.detections.length;
    this.rawDetectionsTotal += rawDetectionCount;
    this.duplicateDetectionsSuppressed += frameDuplicateCount;
    const seenEpisodeIds = new Set<string>();
    const diagonal = Math.hypot(input.frameWidth, input.frameHeight);

    for (const group of grouped) {
      const { representative, members } = group;
      let episode = this.findTrack(representative, input.observedAt, diagonal, seenEpisodeIds);
      if (!episode) {
        episode = this.createEpisode(representative);
        this.episodes.push(episode);
      }
      seenEpisodeIds.add(episode.id);
      this.updateEpisode(episode, representative, members, input.frameNumber, input.observedAt);
    }

    this.advanceMissingEpisodes(input.observedAt, seenEpisodeIds);
    this.pruneRequestWindows(input.observedAt);

    const readyCandidates = this.episodes.filter((episode) => (
      episode.state === 'CANDIDATE'
       && episode.candidateReadyAt !== null
       && input.observedAt >= episode.candidateReadyAt
       && !episode.shadowPlanned
       && !episode.retryAllowed
    ));

    return {
      rawDetectionCount,
      uniqueObjectTracks: this.episodes.filter((episode) => episode.state !== 'ENDED').length,
      duplicateDetectionsSuppressed: frameDuplicateCount,
      readyCandidates,
      telemetry: this.getTelemetry(rawDetectionCount),
    };
  }

  reserveGeminiRequest(
    episodeId: string,
    now: number,
    roomRequestsInFlight = 0,
  ): ObjectEpisodeAdmission {
    const episode = this.findEpisode(episodeId);
    if (!episode || episode.state !== 'CANDIDATE' || episode.candidateReadyAt === null || now < episode.candidateReadyAt) {
      return { admitted: false, reason: 'not_candidate', episodeId };
    }
    if (
      episode.requestAttempts > 0
       && (!episode.retryAllowed || episode.retryCount > this.config.maxRetriesPerEpisode)
    ) {
      this.duplicateRequestSuppressedEpisodes.add(episodeId);
      return { admitted: false, reason: 'duplicate', episodeId };
    }

    const blockedReason = this.checkAdmission(episodeId, now, roomRequestsInFlight, false);
    if (blockedReason) return { admitted: false, reason: blockedReason, episodeId };

    episode.requestAttempts += 1;
    if (episode.requestAttempts > 1) episode.retryCount += 1;
    episode.retryAllowed = false;
    episode.state = 'PROCESSING';
    episode.blockedReason = null;
    this.requests += 1;
    this.requestTimes.push(now);
    this.budgetUnitsUsed += this.config.budgetUnitsPerRequest;
    this.activeRequests += 1;
    return { admitted: true, attempt: episode.requestAttempts, episodeId };
  }

  recordShadowPlan(episodeId: string, now: number, roomRequestsInFlight = 0): ObjectEpisodeAdmission {
    const episode = this.findEpisode(episodeId);
    if (!episode || episode.state !== 'CANDIDATE' || episode.candidateReadyAt === null || now < episode.candidateReadyAt) {
      return { admitted: false, reason: 'not_candidate', episodeId };
    }
    if (episode.shadowPlanned || episode.requestAttempts > 0) {
      this.duplicateRequestSuppressedEpisodes.add(episodeId);
      return { admitted: false, reason: 'duplicate', episodeId };
    }
    const blockedReason = this.checkAdmission(episodeId, now, roomRequestsInFlight, true);
    if (blockedReason) {
      episode.blockedReason = blockedReason;
      return { admitted: false, reason: blockedReason, episodeId };
    }
    episode.shadowPlanned = true;
    episode.blockedReason = null;
    this.shadowPlans += 1;
    this.shadowPlanTimes.push(now);
    this.budgetUnitsUsed += this.config.budgetUnitsPerRequest;
    return { admitted: true, attempt: 1, episodeId };
  }

  completeRequest(episodeId: string, classification: ObjectEpisodeClassification) {
    const episode = this.findEpisode(episodeId);
    if (!episode || episode.state !== 'PROCESSING') return false;
    episode.state = 'CLASSIFIED';
    episode.classification = classification;
    episode.failureReason = null;
    this.successes += 1;
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    return true;
  }

  rejectCandidate(episodeId: string, reason: string) {
    const episode = this.findEpisode(episodeId);
    if (!episode || episode.state !== 'CANDIDATE' || !reason.trim()) return false;
    episode.state = 'FAILED';
    episode.failureReason = reason;
    episode.retryAllowed = false;
    episode.blockedReason = null;
    return true;
  }

  failRequest(episodeId: string, now: number, error: string, retryable: boolean) {
    const episode = this.findEpisode(episodeId);
    if (!episode || episode.state !== 'PROCESSING') return false;
    this.failures += 1;
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    episode.failureReason = error;
    if (
      retryable
       && episode.retryCount < this.config.maxRetriesPerEpisode
       && episode.requestAttempts < this.config.maxRequestsPerEpisode
    ) {
      episode.retryAllowed = true;
      episode.state = 'CANDIDATE';
      episode.candidateReadyAt = now;
      return true;
    }
    episode.retryAllowed = false;
    episode.state = 'FAILED';
    return false;
  }

  getTelemetry(rawDetections = 0): ObjectEpisodeTelemetry {
    const count = (state: ObjectEpisodeState) => this.episodes.filter((episode) => episode.state === state).length;
    return {
      rawDetections,
      rawDetectionsTotal: this.rawDetectionsTotal,
      uniqueObjectTracks: this.episodes.filter((episode) => episode.state !== 'ENDED').length,
      objectEpisodes: this.episodes.length,
      newEpisodes: count('NEW'),
      candidateEpisodes: count('CANDIDATE'),
      processingEpisodes: count('PROCESSING'),
      classifiedEpisodes: count('CLASSIFIED'),
      cooldownEpisodes: count('COOLDOWN'),
      endedEpisodes: count('ENDED'),
      failedEpisodes: count('FAILED'),
      geminiRequests: this.requests,
      geminiSuccesses: this.successes,
      geminiFailures: this.failures,
      duplicateDetectionsSuppressed: this.duplicateDetectionsSuppressed,
      requestsSuppressedAsDuplicate: this.duplicateRequestSuppressedEpisodes.size,
      requestsBlockedByRateLimit: this.rateBlockedEpisodes.size,
      requestsBlockedByBudget: this.budgetBlockedEpisodes.size,
      requestsBlockedByExamLimit: this.examLimitBlockedEpisodes.size,
      requestsBlockedByRoomConcurrency: this.roomConcurrencyBlockedEpisodes.size,
      shadowPlannedRequests: this.shadowPlans,
      budgetUnitsUsed: this.budgetUnitsUsed,
    };
  }

  getEpisodes() {
    return this.episodes.map((episode) => ({ ...episode, bbox: [...episode.bbox] as ObjectBoundingBox }));
  }

  private findTrack(
    observation: ObjectEpisodeObservation,
    now: number,
    diagonal: number,
    seenEpisodeIds: Set<string>,
  ) {
    const matches = this.episodes
      .filter((episode) => (
        !seenEpisodeIds.has(episode.id)
         && episode.state !== 'ENDED'
         && now - episode.lastSeenAt <= this.config.trackRetentionMs + this.config.episodeCooldownMs
         && (episode.state !== 'COOLDOWN' || episode.cooldownUntil === null || now <= episode.cooldownUntil)
      ))
      .map((episode) => {
        const overlap = overlapMeasures(episode.bbox, observation.bbox);
        const centerDistance = centerDistanceRatio(episode.bbox, observation.bbox, diagonal);
        const isMatch = overlap.iou >= this.config.minTrackIou
          || overlap.containment >= this.config.minTrackContainment
          || centerDistance <= this.config.maxCentroidDistanceRatio;
        const score = overlap.iou * 2 + overlap.containment * 0.25
          - centerDistance + (episode.detectorClass === observation.className ? 0.05 : 0);
        return { episode, isMatch, score };
      })
      .filter(({ isMatch }) => isMatch)
      .sort((first, second) => second.score - first.score);
    return matches[0]?.episode ?? null;
  }

  private createEpisode(observation: ObjectEpisodeObservation): ObjectEpisode {
    const id = `episode-${this.nextEpisodeNumber}`;
    this.nextEpisodeNumber += 1;
    return {
      id,
      trackId: `track-${this.nextEpisodeNumber - 1}`,
      state: 'NEW',
      bbox: [...observation.bbox],
      detectorClass: observation.className,
      firstSeenAt: observation.observedAt,
      lastSeenAt: observation.observedAt,
      lastSeenFrameNumber: observation.frameNumber - 1,
      hitFrames: 0,
      qualifiedFrames: 0,
      candidateReadyAt: null,
      bestSample: {
        frameId: observation.frameId,
        frameNumber: observation.frameNumber,
        sourceIndex: observation.sourceIndex,
        className: observation.className,
        confidence: observation.confidence,
        bbox: [...observation.bbox],
        association: observation.association,
        cropQuality: observation.cropQuality,
      },
      sourceIndices: [],
      requestAttempts: 0,
      retryCount: 0,
      retryAllowed: false,
      classification: null,
      failureReason: null,
      cooldownUntil: null,
      stateBeforeCooldown: null,
      shadowPlanned: false,
      blockedReason: null,
    };
  }

  private updateEpisode(
    episode: ObjectEpisode,
    observation: ObjectEpisodeObservation,
    members: ObjectEpisodeObservation[],
    frameNumber: number,
    now: number,
  ) {
    if (episode.state === 'COOLDOWN') {
      episode.state = episode.stateBeforeCooldown
        ?? (episode.classification ? 'CLASSIFIED' : episode.requestAttempts > 0 ? 'FAILED' : 'NEW');
      episode.stateBeforeCooldown = null;
      episode.cooldownUntil = null;
    }
    const consecutive = episode.lastSeenFrameNumber === frameNumber - 1;
    episode.hitFrames = consecutive ? episode.hitFrames + 1 : 1;
    episode.qualifiedFrames = consecutive ? episode.qualifiedFrames + 1 : 1;
    episode.lastSeenAt = now;
    episode.lastSeenFrameNumber = frameNumber;
    episode.bbox = episode.bbox.map((value, index) => value * 0.65 + observation.bbox[index] * 0.35) as ObjectBoundingBox;
    if (observation.confidence !== null  && observation.confidence >= (episode.bestSample.confidence ?? -1)) {
      episode.detectorClass = observation.className;
    }
    for (const member of members) {
      if (!episode.sourceIndices.includes(member.sourceIndex)) episode.sourceIndices.push(member.sourceIndex);
    }

    const sample: ObjectEpisodeSample = {
      frameId: observation.frameId,
      frameNumber: observation.frameNumber,
      sourceIndex: observation.sourceIndex,
      className: observation.className,
      confidence: observation.confidence,
      bbox: [...observation.bbox],
      association: observation.association,
      cropQuality: observation.cropQuality,
    };
    if (sample.cropQuality > episode.bestSample.cropQuality) episode.bestSample = sample;

    if (episode.state === 'NEW') {
      const needed = requiredStableFrames(observation.association, this.config);
      if (episode.qualifiedFrames >= needed) {
        episode.state = 'CANDIDATE';
        episode.candidateReadyAt = now + this.config.candidateWindowMs;
      }
    }
  }

  private advanceMissingEpisodes(now: number, seenEpisodeIds: Set<string>) {
    for (const episode of this.episodes) {
      if (seenEpisodeIds.has(episode.id) || episode.state === 'ENDED') continue;
      if (episode.state === 'PROCESSING') continue;
      const missingFor = now - episode.lastSeenAt;
      if (episode.state === 'COOLDOWN') {
        if (episode.cooldownUntil !== null  && now > episode.cooldownUntil) {
          episode.state = 'ENDED';
          episode.stateBeforeCooldown = null;
        }
        continue;
      }
      if (missingFor > this.config.trackRetentionMs) {
        episode.stateBeforeCooldown = episode.state;
        episode.state = 'COOLDOWN';
        episode.cooldownUntil = episode.lastSeenAt + this.config.trackRetentionMs + this.config.episodeCooldownMs;
        if (now > episode.cooldownUntil) {
          episode.state = 'ENDED';
          episode.stateBeforeCooldown = null;
        }
      }
    }
  }

  private checkAdmission(
    episodeId: string,
    now: number,
    roomRequestsInFlight: number,
    shadow: boolean,
  ): ObjectEpisodeLimitReason | null {
    const times = shadow ? this.shadowPlanTimes : this.requestTimes;
    const inWindow = times.filter((requestAt) => now - requestAt < 60_000  && now >= requestAt).length;
    let reason: 'rate_limit' | 'exam_limit' | 'budget' | 'room_concurrency' | null = null;
    if (inWindow >= this.config.maxRequestsPerMinute) {
      reason = 'rate_limit';
      this.rateBlockedEpisodes.add(episodeId);
    } else if ((shadow ? this.shadowPlans : this.requests) >= this.config.maxRequestsPerExam) {
      reason = 'exam_limit';
      this.examLimitBlockedEpisodes.add(episodeId);
    } else if (this.budgetUnitsUsed + this.config.budgetUnitsPerRequest > this.config.maxBudgetUnitsPerExam) {
      reason = 'budget';
      this.budgetBlockedEpisodes.add(episodeId);
    } else if (roomRequestsInFlight + this.activeRequests >= this.config.maxRoomConcurrency) {
      reason = 'room_concurrency';
      this.roomConcurrencyBlockedEpisodes.add(episodeId);
    }
    return reason;
  }

  private findEpisode(id: string) {
    return this.episodes.find((episode) => episode.id === id);
  }

  private pruneRequestWindows(now: number) {
    this.requestTimes = this.requestTimes.filter((requestAt) => now - requestAt < 60_000);
    this.shadowPlanTimes = this.shadowPlanTimes.filter((requestAt) => now - requestAt < 60_000);
  }
}
