import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  drawExactCrop,
  createBoundedTaskQueue,
  filterCellPhonePredictions,
  getSubmittableDetectionAssignments,
  getExactCropRect,
  mapCocoSsdDetections,
  mapObjectDetections,
  reportInvalidDetectionBoxes,
  updateObjectTracks,
} from '../src/pages/student/exams/objectDetectionGeometry.ts';

test('maps and tracks every returned class without a confidence threshold', () => {
  const detections = [
    { categories: [{ categoryName: 'book', score: 0.02 }], boundingBox: { originX: 1, originY: 2, width: 12, height: 13 } },
    { categories: [{ categoryName: 'laptop', score: 0.3 }], boundingBox: { originX: 20, originY: 2, width: 12, height: 13 } },
    { categories: [{ categoryName: 'cell phone', score: 0.01 }], boundingBox: { originX: 40, originY: 2, width: 12, height: 13 } },
    { categories: [{ categoryName: 'remote', score: 0.001 }], boundingBox: { originX: 60, originY: 2, width: 12, height: 13 } },
  ];

  const predictions = mapObjectDetections(detections, 100, 100);
  const tracking = updateObjectTracks([], predictions, 1000, () => `track-${Math.random()}`);

  assert.equal(predictions.length, detections.length);
  assert.deepEqual(predictions.map(({ className }) => className), ['book', 'laptop', 'cell phone', 'remote']);
  assert.deepEqual(predictions.map(({ sourceIndex }) => sourceIndex), [0, 1, 2, 3]);
  assert.ok(predictions.every(({ boundingBoxValid }) => boundingBoxValid));
  assert.equal(tracking.assignments.length, detections.length);
  assert.equal(getSubmittableDetectionAssignments(tracking.assignments).length, detections.length);
  assert.ok(tracking.assignments.every(({ isNew }) => isNew));
  assert.equal(predictions[0].confidence, 0.02);
  assert.equal(predictions[3].confidence, 0.001);
});

test('maps every COCO-SSD result in order without class or confidence filtering', () => {
  const detections = [
    { bbox: [1, 2, 12, 13], class: 'book', score: 0.02 },
    { bbox: [20, 2, 12, 13], class: 'laptop', score: 0.3 },
    { bbox: [40, 2, 12, 13], class: 'cell phone', score: 0.01 },
    { bbox: [60, 2, 12, 13], class: 'remote', score: 0.001 },
  ];

  const predictions = mapCocoSsdDetections(detections, 100, 100);

  assert.equal(predictions.length, detections.length);
  assert.deepEqual(predictions.map(({ sourceIndex }) => sourceIndex), [0, 1, 2, 3]);
  assert.deepEqual(predictions.map(({ className }) => className), detections.map(({ class: name }) => name));
  assert.deepEqual(predictions.map(({ confidence }) => confidence), detections.map(({ score }) => score));
  assert.deepEqual(predictions.map(({ bbox }) => bbox), detections.map(({ bbox }) => bbox));
  assert.ok(predictions.every(({ boundingBoxValid }) => boundingBoxValid));
});

test('only exact cell phone detections enter the exam crop candidate list', () => {
  const predictions = mapCocoSsdDetections([
    { bbox: [1, 2, 12, 13], class: 'chair', score: 0.9 },
    { bbox: [20, 2, 12, 13], class: 'cell phone', score: 0.01 },
    { bbox: [40, 2, 12, 13], class: 'phone', score: 0.9 },
    { bbox: [60, 2, 12, 13], class: 'Cell Phone', score: 0.9 },
  ], 100, 100);
  const phoneCandidates = filterCellPhonePredictions(predictions);
  const tracking = updateObjectTracks([], phoneCandidates, 1000, () => 'phone-track');

  assert.equal(predictions.length, 4);
  assert.deepEqual(phoneCandidates.map(({ sourceIndex, className }) => ({ sourceIndex, className })), [
    { sourceIndex: 1, className: 'cell phone' },
  ]);
  assert.equal(getSubmittableDetectionAssignments(tracking.assignments).length, 1);
});

test('tracking never suppresses a detector result from a later frame or overlapping boxes', () => {
  const firstFrame = mapObjectDetections([
    { categories: [{ categoryName: 'book', score: 0.02 }], boundingBox: { originX: 10, originY: 10, width: 30, height: 30 } },
    { categories: [{ categoryName: 'cell phone', score: 0.001 }], boundingBox: { originX: 20, originY: 20, width: 30, height: 30 } },
  ], 100, 100);
  const firstTracking = updateObjectTracks([], firstFrame, 1000, (() => {
    let id = 0;
    return () => `track-${id++}`;
  })());
  const secondFrame = mapObjectDetections([
    { categories: [{ categoryName: 'laptop', score: 0.01 }], boundingBox: { originX: 10, originY: 10, width: 30, height: 30 } },
    { categories: [{ categoryName: 'cell phone', score: 0.001 }], boundingBox: { originX: 20, originY: 20, width: 30, height: 30 } },
  ], 100, 100);
  const secondTracking = updateObjectTracks(firstTracking.tracks, secondFrame, 1400, () => 'unused');

  assert.ok(secondTracking.assignments.every(({ isNew }) => !isNew));
  assert.equal(getSubmittableDetectionAssignments(secondTracking.assignments).length, 2);
  assert.equal(new Set(secondTracking.assignments.map(({ track }) => track.id)).size, 2);
  assert.deepEqual(secondTracking.assignments.map(({ prediction }) => prediction.sourceIndex), [0, 1]);
});

test('crop geometry uses the exact detector rectangle and reports invalid or tiny boxes', () => {
  const result = getExactCropRect([12.5, 6.25, 30.5, 20.75], 100, 80);
  assert.deepEqual(result, {
    ok: true,
    rect: { x: 12.5, y: 6.25, width: 30.5, height: 20.75 },
  });
  assert.deepEqual(getExactCropRect([0, 0, 7, 20], 100, 80), {
    ok: false,
    reason: 'bounding-box-too-small',
  });
  assert.deepEqual(getExactCropRect([90, 0, 20, 20], 100, 80), {
    ok: false,
    reason: 'bounding-box-out-of-frame',
  });
  assert.deepEqual(getExactCropRect([0, 0, 100, 80], 100, 80), {
    ok: true,
    rect: { x: 0, y: 0, width: 100, height: 80 },
  });
  assert.deepEqual(getExactCropRect([-1, 0, 10, 10], 100, 80), {
    ok: false,
    reason: 'bounding-box-out-of-frame',
  });
});

test('bounded submission queue runs every enqueued detection once with capped concurrency', async () => {
  const seenErrors = [];
  const queue = createBoundedTaskQueue(2, (error) => seenErrors.push(error.message));
  const completed = [];
  const attempted = [];
  let active = 0;
  let peak = 0;
  const detections = ['book', 'laptop', 'cell phone', 'low-confidence'];
  for (const detection of detections) {
    await queue.enqueue(async () => {
      active += 1;
      peak = Math.max(peak, active);
      attempted.push(detection);
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (detection === 'laptop') throw new Error('simulated API failure');
        completed.push(detection);
      } finally {
        active -= 1;
      }
    });
  }
  await queue.drain();

  assert.ok(peak <= 2);
  assert.equal(queue.pendingCount, 0);
  assert.equal(queue.activeCount, 0);
  assert.deepEqual(attempted, detections);
  assert.deepEqual(completed, ['book', 'cell phone', 'low-confidence']);
  assert.deepEqual(seenErrors, ['simulated API failure']);
});

test('bounded queue applies backpressure across large multi-frame batches without dropping boxes', async () => {
  const seenErrors = [];
  let queue;
  let peakOutstanding = 0;
  let peakBlocked = 0;
  queue = createBoundedTaskQueue(
    2,
    (error) => seenErrors.push(error.message),
    6,
    () => {
      peakOutstanding = Math.max(peakOutstanding, queue.outstandingCount);
      peakBlocked = Math.max(peakBlocked, queue.blockedCount);
    },
  );
  const attempted = [];
  const admitted = [];
  const frames = Array.from({ length: 8 }, (_, frame) => (
    Array.from({ length: 25 }, (_, box) => `frame-${frame}-box-${box}`)
  ));

  for (const frame of frames) {
    for (const boxId of frame) {
      await queue.enqueue(async () => {
        attempted.push(boxId);
        await new Promise((resolve) => setTimeout(resolve, 1));
        if (boxId === 'frame-3-box-7') throw new Error('one task failed');
      });
      admitted.push(boxId);
    }
  }
  await queue.drain();

  const expected = frames.flat();
  assert.equal(peakOutstanding, 6);
  assert.ok(peakBlocked > 0);
  assert.equal(queue.outstandingCount, 0);
  assert.equal(queue.blockedCount, 0);
  assert.equal(admitted.length, expected.length);
  assert.equal(attempted.length, expected.length);
  assert.equal(new Set(admitted).size, expected.length);
  assert.equal(new Set(attempted).size, expected.length);
  assert.deepEqual(seenErrors, ['one task failed']);
});

test('queue backpressure wait resumes only after outstanding work reaches the low watermark', async () => {
  const queue = createBoundedTaskQueue(2, () => {}, 4);
  const releases = [];
  for (let index = 0; index < 4; index += 1) {
    await queue.enqueue(() => new Promise((resolve) => { releases[index] = resolve; }));
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(queue.outstandingCount, 4);

  let resumed = false;
  const wait = queue.waitForOutstandingAtMost(2).then(() => { resumed = true; });
  releases[0]();
  releases[1]();
  await wait;
  assert.equal(resumed, true);
  assert.equal(queue.outstandingCount, 2);

  releases[2]();
  releases[3]();
  await queue.drain();
});

test('pause/resume preserves queued work and stop drains tasks already accepted', async () => {
  const queue = createBoundedTaskQueue(1, () => {}, 2);
  const observed = [];
  let releaseFirst;
  await queue.enqueue(async () => {
    observed.push('before-pause');
    await new Promise((resolve) => { releaseFirst = resolve; });
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  releaseFirst();
  await queue.drain();

  await queue.enqueue(async () => { observed.push('after-resume'); });
  const drainResult = await queue.closeAndDrain(100);

  assert.deepEqual(observed, ['before-pause', 'after-resume']);
  assert.deepEqual(drainResult, { drained: true, cancelled: 0 });
});

test('stop times out explicitly and cancels pending plus blocked work', async () => {
  const cancellations = [];
  const queue = createBoundedTaskQueue(1, () => {}, 2);
  let releaseActive;
  await queue.enqueue(() => new Promise((resolve) => { releaseActive = resolve; }), (started) => {
    cancellations.push({ task: 'active', started });
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await queue.enqueue(async () => {}, (started) => {
    cancellations.push({ task: 'pending', started });
  });
  const blockedAdmission = queue.enqueue(async () => {}, (started) => {
    cancellations.push({ task: 'blocked', started });
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const result = await queue.closeAndDrain(0);
  const blockedWasAdmitted = await blockedAdmission;
  releaseActive();
  await queue.drain();

  assert.deepEqual(result, { drained: false, cancelled: 3 });
  assert.equal(blockedWasAdmitted, false);
  assert.deepEqual(cancellations, [
    { task: 'pending', started: false },
    { task: 'blocked', started: false },
    { task: 'active', started: true },
  ]);
  assert.equal(queue.outstandingCount, 0);
  assert.equal(queue.blockedCount, 0);
});

test('bounded queue limits blocked producer waiters and rejects overflow explicitly', async () => {
  const queue = createBoundedTaskQueue(1, () => {}, 1, () => {}, 2);
  let releaseActive;
  const activeAdmission = queue.enqueue(() => new Promise((resolve) => { releaseActive = resolve; }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const blockedOne = queue.enqueue(async () => {});
  const blockedTwo = queue.enqueue(async () => {});
  const overflow = queue.enqueue(async () => {});

  await assert.rejects(overflow, (error) => error.code === 'OBJECT_DETECTION_QUEUE_WAIT_LIMIT');
  assert.equal(queue.blockedCount, 2);
  assert.equal(queue.outstandingCount + queue.blockedCount, 3);

  releaseActive();
  await Promise.all([activeAdmission, blockedOne, blockedTwo]);
  await queue.drain();
  assert.equal(queue.blockedCount, 0);
});

test('closed queue rejects new crop-error delivery while accepted work drains', async () => {
  const queue = createBoundedTaskQueue(1, () => {}, 2);
  let releaseAccepted;
  let postCount = 0;
  const accepted = queue.enqueue(async (signal) => {
    await new Promise((resolve) => { releaseAccepted = resolve; });
    if (!signal.aborted) postCount += 1;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  queue.close();
  await assert.rejects(queue.enqueue(async () => { postCount += 1; }), /closed/);
  const drain = queue.closeAndDrain(100);
  releaseAccepted();
  await Promise.all([accepted, drain]);

  assert.equal(postCount, 1);
});

test('crop draw call passes the exact source coordinates', () => {
  let drawArgs;
  const source = {};
  const context = {
    drawImage: (...args) => { drawArgs = args; },
  };
  const rect = { x: 12.5, y: 6.25, width: 30.5, height: 20.75 };
  drawExactCrop(context, source, rect, 31, 21);

  assert.deepEqual(drawArgs, [source, 12.5, 6.25, 30.5, 20.75, 0, 0, 31, 21]);
});

test('a detector result without a valid box stays visible as an explicit invalid item', () => {
  const predictions = mapObjectDetections([
    { categories: [{ categoryName: 'unknown', score: 0.4 }] },
  ], 100, 100);
  const tracking = updateObjectTracks([], predictions, 1000, () => 'unused');

  assert.equal(predictions.length, 1);
  assert.equal(predictions[0].boundingBoxValid, false);
  assert.equal(tracking.assignments[0].track, null);
});

test('invalid crops are reported with their reason instead of being silently dropped', () => {
  const predictions = mapObjectDetections([
    { categories: [{ categoryName: 'book', score: 0.02 }] },
    { categories: [{ categoryName: 'laptop', score: 0.01 }], boundingBox: { originX: 95, originY: 2, width: 10, height: 10 } },
  ], 100, 100);
  const tracking = updateObjectTracks([], predictions, 1000, () => 'unused');
  const issues = [];

  const reported = reportInvalidDetectionBoxes(
    tracking.assignments,
    100,
    100,
    (prediction, reason) => issues.push({ className: prediction.className, reason }),
  );

  assert.equal(reported, 2);
  assert.deepEqual(issues, [
    { className: 'book', reason: 'missing-bounding-box' },
    { className: 'laptop', reason: 'bounding-box-out-of-frame' },
  ]);
});
