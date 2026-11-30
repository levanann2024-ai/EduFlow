import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  loadObjectDetectionClientState,
  saveObjectDetectionClientState,
} from '../src/pages/student/exams/objectDetectionClientState.ts';

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

function frameStats(overrides = {}) {
  return {
    frameId: 'frame-1',
    detected: 2,
    queued: 1,
    crop_failed_detected: 1,
    crop_failed_enqueued: 1,
    crop_failed_persisted: 0,
    crop_failed_unconfirmed: 0,
    backend_confirmed: 0,
    gemini_succeeded: 0,
    gemini_failed: 0,
    processing_failed: 0,
    server_pending: 0,
    pending: 2,
    delivery_unconfirmed: 0,
    cancelled_before_delivery: 0,
    ...overrides,
  };
}

test('pause/resume and remount retain frame counters and mark interrupted work unconfirmed', () => {
  const storage = createStorage();
  const original = frameStats();
  saveObjectDetectionClientState('session-1', [original], storage);

  const restored = loadObjectDetectionClientState('session-1', storage);

  assert.equal(restored.length, 1);
  assert.equal(restored[0].detected, 2);
  assert.equal(restored[0].queued, 1);
  assert.equal(restored[0].crop_failed_detected, 1);
  assert.equal(restored[0].crop_failed_unconfirmed, 1);
  assert.equal(restored[0].delivery_unconfirmed, 2);
  assert.equal(restored[0].pending, 0);

  saveObjectDetectionClientState('session-1', restored, storage);
  const resumed = loadObjectDetectionClientState('session-1', storage);
  assert.deepEqual(resumed, restored);
});

test('client state rejects corruption instead of silently resetting session statistics', () => {
  const storage = createStorage();
  saveObjectDetectionClientState('session-1', [frameStats()], storage);
  const key = 'eduflow:exam-object-check:client-state:session-1';
  storage.setItem(key, '{"version":99,"sessionId":"session-1","frames":[]}');

  assert.throws(
    () => loadObjectDetectionClientState('session-1', storage),
    /unsupported version or invalid frame data/,
  );
});
