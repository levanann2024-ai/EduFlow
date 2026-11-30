import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupAmbiguousObjectCheck } from '../src/api/objectCheckDelivery.ts';

test('ambiguous POST reconciliation accepts a matching persisted event with one lookup', async () => {
  const eventId = 'event-1';
  let lookupCount = 0;
  const event = await lookupAmbiguousObjectCheck(eventId, async () => {
    lookupCount += 1;
    return { eventId, status: 'processing' };
  });

  assert.equal(lookupCount, 1);
  assert.equal(event.status, 'processing');
});

test('ambiguous POST reconciliation preserves not-found and mismatched-event errors without retry', async () => {
  let lookupCount = 0;
  await assert.rejects(
    lookupAmbiguousObjectCheck('event-1', async () => {
      lookupCount += 1;
      throw new Error('HTTP 404: event not found');
    }),
    /404/,
  );
  await assert.rejects(
    lookupAmbiguousObjectCheck('event-1', async () => {
      lookupCount += 1;
      return { eventId: 'event-2', status: 'complete' };
    }),
    /matching object-check event/,
  );
  assert.equal(lookupCount, 2);
});
