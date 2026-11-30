import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findPendingConsecutivePhoneAlert,
  nextPhoneClassificationStreak,
} from '../src/utils/phoneReviewPause.ts';

const classification = (eventId, label, status = 'complete') => ({
  eventId,
  status,
  classification: label,
});

test('phone detector pauses only after two consecutive completed PHONE results', () => {
  const first = nextPhoneClassificationStreak([], classification('one', 'PHONE'));
  const incomplete = nextPhoneClassificationStreak(first.eventIds, classification('pending', null, 'processing'));
  const second = nextPhoneClassificationStreak(incomplete.eventIds, classification('two', 'PHONE'));

  assert.deepEqual(first, { eventIds: ['one'], shouldPause: false });
  assert.deepEqual(incomplete, { eventIds: ['one'], shouldPause: false });
  assert.deepEqual(second, { eventIds: ['one', 'two'], shouldPause: true });
});

test('a completed non-PHONE result breaks the consecutive PHONE streak', () => {
  const first = nextPhoneClassificationStreak([], classification('one', 'PHONE'));
  const calculator = nextPhoneClassificationStreak(first.eventIds, classification('two', 'CALCULATOR'));
  const nextPhone = nextPhoneClassificationStreak(calculator.eventIds, classification('three', 'PHONE'));

  assert.deepEqual(calculator, { eventIds: [], shouldPause: false });
  assert.deepEqual(nextPhone, { eventIds: ['three'], shouldPause: false });
});

test('teacher alert requires consecutive pending PHONE events and survives later outcomes until reviewed', () => {
  const events = [
    { ...classification('phone-1', 'PHONE'), detectedAt: '2026-01-01T10:00:00Z', reviewStatus: 'PENDING_REVIEW' },
    { ...classification('phone-2', 'PHONE'), detectedAt: '2026-01-01T10:00:01Z', reviewStatus: 'PENDING_REVIEW' },
    { ...classification('other', 'CALCULATOR'), detectedAt: '2026-01-01T10:00:02Z', reviewStatus: 'NOT_REQUIRED' },
  ];

  assert.equal(findPendingConsecutivePhoneAlert(events)?.eventId, 'phone-2');
  assert.equal(findPendingConsecutivePhoneAlert([
    events[0],
    { ...events[1], reviewStatus: 'REVIEWED' },
  ]), null);
  assert.equal(findPendingConsecutivePhoneAlert([
    events[0],
    { ...events[2], detectedAt: '2026-01-01T10:00:00.500Z' },
    events[1],
  ]), null);
});
