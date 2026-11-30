import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SpeechActivityTracker } from '../src/pages/student/exams/speechActivityTracker.ts';

test('reports one full segment after sustained speech ends', () => {
  const tracker = new SpeechActivityTracker();
  for (let timestamp = 0; timestamp <= 30_000; timestamp += 30) {
    assert.equal(tracker.observe(true, timestamp), null);
  }

  assert.deepEqual(tracker.observe(false, 30_330), {
    startedAt: 0,
    durationSeconds: 30,
  });
  assert.equal(tracker.flush(), null);
});

test('merges brief VAD gaps but separates speech after the silence threshold', () => {
  const tracker = new SpeechActivityTracker();
  for (let timestamp = 0; timestamp <= 1_500; timestamp += 30) {
    tracker.observe(true, timestamp);
  }
  assert.equal(tracker.observe(false, 1_770), null);
  assert.equal(tracker.observe(true, 1_800), null);
  for (let timestamp = 1_830; timestamp <= 3_000; timestamp += 30) {
    tracker.observe(true, timestamp);
  }
  assert.deepEqual(tracker.observe(false, 3_330), {
    startedAt: 0,
    durationSeconds: 3,
  });
});

test('ignores segments shorter than the existing 1.5 second threshold', () => {
  const tracker = new SpeechActivityTracker();
  tracker.observe(true, 100);
  tracker.observe(true, 1_500);
  assert.equal(tracker.observe(false, 1_830), null);
});

test('flushes an active segment when monitoring stops', () => {
  const tracker = new SpeechActivityTracker();
  for (let timestamp = 1_000; timestamp <= 31_000; timestamp += 30) {
    tracker.observe(true, timestamp);
  }
  assert.deepEqual(tracker.flush(), {
    startedAt: 1_000,
    durationSeconds: 30,
  });
});
