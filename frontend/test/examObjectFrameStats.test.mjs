import test from 'node:test';
import assert from 'node:assert/strict';
import { getObjectCheckFrameStats } from '../src/pages/teacher/examObjectFrameStats.ts';

test('teacher frame stats distinguish queued crop failures from invalid boxes', () => {
  const stats = getObjectCheckFrameStats([
    {
      status: 'failed',
      errorCode: 'OBJECT_CHECK_CROP_FAILED',
      bbox: { frameId: 'frame-a', frameDetectedCount: 5, frameQueuedCount: 3, queuedForCrop: true },
    },
    {
      status: 'complete',
      errorCode: null,
      bbox: { frameId: 'frame-a', frameDetectedCount: 5, frameQueuedCount: 3, queuedForCrop: true },
    },
    {
      status: 'failed',
      errorCode: 'GEMINI_TIMEOUT',
      bbox: { frameId: 'frame-a', frameDetectedCount: 5, frameQueuedCount: 3, queuedForCrop: true },
    },
    {
      status: 'failed',
      errorCode: 'OBJECT_CHECK_CROP_FAILED',
      bbox: { frameId: 'frame-a', frameDetectedCount: 5, frameQueuedCount: 3, queuedForCrop: false },
    },
    {
      status: 'failed',
      errorCode: 'OBJECT_CHECK_CROP_FAILED',
      bbox: { frameId: 'frame-a', frameDetectedCount: 5, frameQueuedCount: 3, queuedForCrop: false },
    },
    {
      status: 'failed',
      errorCode: 'EXAM_OBJECT_CONCURRENCY_LIMIT',
      bbox: { frameId: 'frame-b', frameDetectedCount: 2, frameQueuedCount: 2, queuedForCrop: true },
    },
    {
      status: 'processing',
      errorCode: null,
      bbox: { frameId: 'frame-b', frameDetectedCount: 2, frameQueuedCount: 2, queuedForCrop: true },
    },
  ]);

  assert.deepEqual(stats, [
    {
      frameId: 'frame-a',
      client_reported_detected: 5,
      client_reported_queued: 3,
      server_events_saved: 5,
      server_confirmed_queued: 3,
      server_processing: 0,
      crop_failed: 3,
      gemini_succeeded: 1,
      gemini_failed: 1,
      processing_failed: 0,
    },
    {
      frameId: 'frame-b',
      client_reported_detected: 2,
      client_reported_queued: 2,
      server_events_saved: 2,
      server_confirmed_queued: 2,
      server_processing: 1,
      crop_failed: 0,
      gemini_succeeded: 0,
      gemini_failed: 0,
      processing_failed: 1,
    },
  ]);
});
