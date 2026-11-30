import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_OBJECT_EPISODE_CONFIG,
  ObjectEpisodeManager,
} from '../src/pages/student/exams/objectEpisodeManager.ts';

function detection(sourceIndex, bbox, association = 'BOX_OVERLAPS_HAND', className = 'cell phone', cropQuality = 0.6) {
  return {
    frameId: `frame-${sourceIndex}`,
    frameNumber: 1,
    observedAt: 0,
    sourceIndex,
    className,
    confidence: 0.75,
    bbox,
    association,
    cropQuality,
  };
}

function createManager(config = {}) {
  return new ObjectEpisodeManager({
    ...DEFAULT_OBJECT_EPISODE_CONFIG,
    trackRetentionMs: 1_000,
    episodeCooldownMs: 45_000,
    candidateWindowMs: 0,
    priorityStableFrames: 1,
    fallbackStableFrames: 1,
    farFallbackFrames: 5,
    maxRequestsPerMinute: 100,
    maxRequestsPerExam: 100,
    maxBudgetUnitsPerExam: 100,
    ...config,
  });
}

function observe(manager, frameNumber, detections, observedAt = frameNumber * 400) {
  const mapped = detections.map((item, index) => ({
    ...item,
    frameId: `frame-${frameNumber}`,
    frameNumber,
    observedAt,
    sourceIndex: item.sourceIndex ?? index,
  }));
  return manager.observeFrame({
    frameId: `frame-${frameNumber}`,
    frameNumber,
    observedAt,
    frameWidth: 1280,
    frameHeight: 720,
    detections: mapped,
  });
}

const phone = (
  sourceIndex = 0,
  bbox = [400, 250, 140, 180],
  association = 'BOX_OVERLAPS_HAND',
  className = 'cell phone',
  cropQuality = 0.6,
) => (
  detection(sourceIndex, bbox, association, className, cropQuality)
);

test('one held phone across 1,000 frames gets at most one Gemini request', () => {
  const manager = createManager();
  let episodeId;
  for (let frameNumber = 1; frameNumber <= 1_000; frameNumber += 1) {
    const result = observe(manager, frameNumber, [phone()]);
    episodeId ??= result.readyCandidates[0]?.id;
    if (frameNumber === 1) {
      const admission = manager.reserveGeminiRequest(episodeId, frameNumber * 400);
      assert.equal(admission.admitted, true);
      manager.completeRequest(episodeId, 'PHONE');
    }
  }
  assert.equal(manager.getTelemetry().geminiRequests, 1);
  assert.equal(manager.getEpisodes()[0].state, 'CLASSIFIED');
});

test('a configured episode stops after one failed classification attempt', () => {
  const manager = createManager({ maxRequestsPerEpisode: 1, maxRetriesPerEpisode: 0 });
  const candidate = observe(manager, 1, [phone()]).readyCandidates[0];
  assert.ok(candidate);
  assert.equal(manager.reserveGeminiRequest(candidate.id, 400).admitted, true);
  assert.equal(manager.failRequest(candidate.id, 500, 'Gemini timeout', true), false);
  assert.equal(manager.getEpisodes()[0].state, 'FAILED');
  assert.equal(manager.reserveGeminiRequest(candidate.id, 600).admitted, false);
  assert.equal(manager.getTelemetry().geminiRequests, 1);
});

test('rejecting an unusable crop ends the candidate without consuming a Gemini request', () => {
  const manager = createManager();
  const candidate = observe(manager, 1, [phone()]).readyCandidates[0];
  assert.ok(candidate);

  assert.equal(manager.rejectCandidate(candidate.id, 'crop too small'), true);
  assert.equal(manager.getEpisodes()[0].state, 'FAILED');
  assert.equal(manager.getEpisodes()[0].failureReason, 'crop too small');
  assert.equal(manager.reserveGeminiRequest(candidate.id, 500).admitted, false);
  assert.equal(manager.getTelemetry().geminiRequests, 0);
});

test('calculator in hand is eligible without treating its COCO label as semantic classification', () => {
  const manager = createManager();
  const result = observe(manager, 1, [
    detection(0, [400, 250, 120, 160], 'POSSIBLE_INTERACTION', 'remote'),
  ]);
  assert.equal(result.readyCandidates.length, 1);
  assert.equal(result.readyCandidates[0].bestSample.className, 'remote');
  assert.equal(result.readyCandidates[0].classification, null);
});

test('raw prediction totals include boxes that cannot be tracked', () => {
  const manager = createManager();
  const result = manager.observeFrame({
    frameId: 'frame-1',
    frameNumber: 1,
    observedAt: 400,
    frameWidth: 1280,
    frameHeight: 720,
    rawDetectionCount: 3,
    detections: [phone(0)],
  });
  assert.equal(result.rawDetectionCount, 3);
  assert.equal(result.uniqueObjectTracks, 1);
  assert.equal(result.telemetry.rawDetectionsTotal, 3);
});

test('phone and calculator on a desk remain raw and enter a delayed FAR fallback candidate', () => {
  const manager = createManager({ farFallbackFrames: 3 });
  let last;
  for (let frameNumber = 1; frameNumber <= 3; frameNumber += 1) {
    last = observe(manager, frameNumber, [
      phone(0, [40, 40, 120, 120], 'FAR_FROM_HAND'),
      detection(1, [900, 500, 100, 80], 'FAR_FROM_HAND', 'remote'),
    ]);
  }
  assert.equal(last.rawDetectionCount, 2);
  assert.equal(last.uniqueObjectTracks, 2);
  assert.equal(last.readyCandidates.length, 2);
  assert.ok(last.readyCandidates.every((episode) => episode.bestSample.association === 'FAR_FROM_HAND'));
});

test('NO_HAND and occluded-hand AMBIGUOUS observations take the fallback path', () => {
  const manager = createManager({ fallbackStableFrames: 2 });
  const first = observe(manager, 1, [
    phone(0, [400, 250, 140, 180], 'NO_HAND'),
    detection(1, [800, 280, 100, 120], 'AMBIGUOUS', 'book'),
  ]);
  assert.equal(first.readyCandidates.length, 0);
  const second = observe(manager, 2, [
    phone(0, [400, 250, 140, 180], 'NO_HAND'),
    detection(1, [800, 280, 100, 120], 'AMBIGUOUS', 'book'),
  ]);
  assert.equal(second.readyCandidates.length, 2);
  assert.equal(second.rawDetectionCount, 2);
});

test('nearby distinct objects get separate tracks while overlapping duplicate boxes share one episode', () => {
  const manager = createManager();
  const result = observe(manager, 1, [
    phone(0, [400, 250, 140, 180]),
    phone(1, [410, 260, 135, 175], 'NEAR_HAND'),
    detection(2, [850, 300, 100, 100], 'BOX_OVERLAPS_HAND', 'remote'),
  ]);
  assert.equal(result.rawDetectionCount, 3);
  assert.equal(result.duplicateDetectionsSuppressed, 1);
  assert.equal(result.uniqueObjectTracks, 2);
  assert.equal(result.readyCandidates.length, 2);
  assert.deepEqual(result.readyCandidates[0].sourceIndices, [0, 1]);
});

test('brief one- or two-frame detector gaps and bbox jitter retain the same episode', () => {
  const manager = createManager();
  const first = observe(manager, 1, [phone()]);
  const episodeId = first.readyCandidates[0].id;
  observe(manager, 2, []);
  observe(manager, 3, []);
  const returned = observe(manager, 4, [phone(0, [408, 254, 138, 178])]);
  assert.equal(returned.readyCandidates[0].id, episodeId);
  assert.equal(returned.uniqueObjectTracks, 1);
});

test('a classified track remains one episode until disappearance and cooldown expire', () => {
  const manager = createManager({ trackRetentionMs: 1_000, episodeCooldownMs: 45_000 });
  const first = observe(manager, 1, [phone()], 0);
  const episodeId = first.readyCandidates[0].id;
  assert.equal(manager.reserveGeminiRequest(episodeId, 0).admitted, true);
  manager.completeRequest(episodeId, 'UNCERTAIN');

  const cooling = observe(manager, 2, [], 2_000);
  assert.equal(cooling.telemetry.cooldownEpisodes, 1);
  const duringCooldown = observe(manager, 3, [phone()], 20_000);
  assert.equal(duringCooldown.readyCandidates.length, 0);
  assert.equal(duringCooldown.uniqueObjectTracks, 1);

  observe(manager, 4, [], 70_000);
  const afterCooldown = observe(manager, 5, [phone()], 70_400);
  assert.notEqual(afterCooldown.readyCandidates[0].id, episodeId);
});

test('an in-flight episode cannot reserve a second request from later frames', () => {
  const manager = createManager();
  const episodeId = observe(manager, 1, [phone()]).readyCandidates[0].id;
  assert.equal(manager.reserveGeminiRequest(episodeId, 400).admitted, true);
  observe(manager, 2, [phone()]);
  assert.equal(manager.reserveGeminiRequest(episodeId, 800).reason, 'not_candidate');
  assert.equal(manager.getTelemetry().geminiRequests, 1);
  manager.completeRequest(episodeId, 'OTHER');
  assert.equal(manager.getTelemetry().geminiSuccesses, 1);
});

test('an in-flight request can complete after its object temporarily disappears', () => {
  const manager = createManager({ trackRetentionMs: 1_000 });
  const episodeId = observe(manager, 1, [phone()], 0).readyCandidates[0].id;
  assert.equal(manager.reserveGeminiRequest(episodeId, 0).admitted, true);

  const missingFrame = observe(manager, 2, [], 2_000);
  assert.equal(missingFrame.telemetry.cooldownEpisodes, 0);
  assert.equal(manager.getEpisodes()[0].state, 'PROCESSING');
  assert.equal(manager.completeRequest(episodeId, 'PHONE'), true);
  assert.equal(manager.getEpisodes()[0].state, 'CLASSIFIED');
  assert.equal(manager.getTelemetry().geminiSuccesses, 1);
});

test('transient failure permits only one retry and then terminates the episode', () => {
  const manager = createManager();
  const episodeId = observe(manager, 1, [phone()]).readyCandidates[0].id;
  assert.equal(manager.reserveGeminiRequest(episodeId, 400).admitted, true);
  assert.equal(manager.failRequest(episodeId, 500, 'network timeout', true), true);
  assert.equal(manager.reserveGeminiRequest(episodeId, 500).admitted, true);
  assert.equal(manager.failRequest(episodeId, 600, 'network timeout', true), false);
  assert.equal(manager.reserveGeminiRequest(episodeId, 700).reason, 'not_candidate');
  assert.equal(manager.getTelemetry().geminiRequests, 2);
  assert.equal(manager.getTelemetry().geminiFailures, 2);
});

test('rate, exam budget, and room concurrency block admission without affecting tracking', () => {
  const rateLimited = createManager({ maxRequestsPerMinute: 1 });
  const rateCandidates = observe(rateLimited, 1, [
    phone(0, [100, 100, 100, 100]),
    phone(1, [700, 300, 100, 100]),
  ]).readyCandidates;
  assert.equal(rateLimited.reserveGeminiRequest(rateCandidates[0].id, 400).admitted, true);
  assert.equal(rateLimited.reserveGeminiRequest(rateCandidates[1].id, 400).reason, 'rate_limit');
  assert.equal(rateLimited.getTelemetry().requestsBlockedByRateLimit, 1);
  assert.equal(rateLimited.getTelemetry().uniqueObjectTracks, 2);

  const budgetLimited = createManager({ maxBudgetUnitsPerExam: 1 });
  const budgetCandidates = observe(budgetLimited, 1, [
    phone(0, [100, 100, 100, 100]),
    phone(1, [700, 300, 100, 100]),
  ]).readyCandidates;
  assert.equal(budgetLimited.reserveGeminiRequest(budgetCandidates[0].id, 400).admitted, true);
  assert.equal(budgetLimited.reserveGeminiRequest(budgetCandidates[1].id, 400).reason, 'budget');
  assert.equal(budgetLimited.getTelemetry().requestsBlockedByBudget, 1);

  const concurrencyLimited = createManager({ maxRoomConcurrency: 1 });
  const concurrencyCandidates = observe(concurrencyLimited, 1, [
    phone(0, [100, 100, 100, 100]),
    phone(1, [700, 300, 100, 100]),
  ]).readyCandidates;
  assert.equal(concurrencyLimited.reserveGeminiRequest(concurrencyCandidates[0].id, 400).admitted, true);
  assert.equal(concurrencyLimited.reserveGeminiRequest(concurrencyCandidates[1].id, 400).reason, 'room_concurrency');
  assert.equal(concurrencyLimited.getTelemetry().requestsBlockedByRoomConcurrency, 1);
});

test('queue backpressure leaves one candidate tracked for admission when capacity returns', () => {
  const manager = createManager();
  const episodeId = observe(manager, 1, [phone()]).readyCandidates[0].id;
  assert.equal(manager.reserveGeminiRequest(episodeId, 400, 3).reason, 'room_concurrency');
  const next = observe(manager, 2, [phone()]);
  assert.equal(next.uniqueObjectTracks, 1);
  assert.equal(manager.reserveGeminiRequest(episodeId, 800).admitted, true);
  assert.equal(manager.getTelemetry().geminiRequests, 1);
});

test('candidate window retains the highest quality crop mapping from its source frame', () => {
  const manager = createManager({ candidateWindowMs: 800, priorityStableFrames: 1 });
  observe(manager, 1, [phone(0, [400, 250, 140, 180], 'BOX_OVERLAPS_HAND', 'cell phone', 0.2)], 400);
  observe(manager, 2, [phone(0, [404, 252, 138, 176], 'BOX_OVERLAPS_HAND', 'cell phone', 0.9)], 800);
  const ready = observe(manager, 3, [phone(0, [406, 253, 136, 174], 'BOX_OVERLAPS_HAND', 'cell phone', 0.5)], 1_200);
  assert.equal(ready.readyCandidates.length, 1);
  assert.equal(ready.readyCandidates[0].bestSample.frameId, 'frame-2');
  assert.equal(ready.readyCandidates[0].bestSample.sourceIndex, 0);
  assert.deepEqual(ready.readyCandidates[0].bestSample.bbox, [404, 252, 138, 176]);
});

test('shadow planning is one-shot per episode and records zero actual Gemini requests', () => {
  const manager = createManager();
  const episodeId = observe(manager, 1, [phone()]).readyCandidates[0].id;
  assert.equal(manager.recordShadowPlan(episodeId, 400).admitted, true);
  for (let frameNumber = 2; frameNumber <= 1_000; frameNumber += 1) {
    const result = observe(manager, frameNumber, [phone()]);
    assert.equal(result.readyCandidates.length, 0);
  }
  const telemetry = manager.getTelemetry();
  assert.equal(telemetry.shadowPlannedRequests, 1);
  assert.equal(telemetry.geminiRequests, 0);
});
