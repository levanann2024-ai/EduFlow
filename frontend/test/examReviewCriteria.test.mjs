import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isFaceMissingLongerThanThreshold,
  needsTeacherReview,
} from '../src/utils/examReviewCriteria.ts';

const session = (overrides = {}) => ({
  status: 'in-progress',
  eventCount: 0,
  behaviorLogs: [],
  ...overrides,
});

test('requires review for a pending PHONE detection', () => {
  assert.equal(needsTeacherReview(session({ hasPendingPhoneDetection: true })), true);
});

test('requires review only after face-missing duration exceeds ten seconds', () => {
  assert.equal(isFaceMissingLongerThanThreshold(10), false);
  assert.equal(isFaceMissingLongerThanThreshold(10.01), true);
  assert.equal(needsTeacherReview(session({
    behaviorLogs: [{ eventType: 'face_missing', durationSeconds: 10 }],
  })), false);
  assert.equal(needsTeacherReview(session({
    behaviorLogs: [{ eventType: 'face_missing', durationSeconds: 10.01 }],
  })), true);
});

test('preserves the existing review status and event threshold', () => {
  assert.equal(needsTeacherReview(session({ status: 'review' })), true);
  assert.equal(needsTeacherReview(session({ eventCount: 3 })), true);
  assert.equal(needsTeacherReview(session({
    behaviorLogs: [{ eventType: 'speech_activity', durationSeconds: 20 }],
  })), false);
});
