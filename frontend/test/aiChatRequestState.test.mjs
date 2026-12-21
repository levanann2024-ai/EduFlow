import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPendingChatRequest } from '../src/pages/aiChatRequestState.ts';

test('a retry of the same chat request reuses its key and optimistic message identity', () => {
  const first = getPendingChatRequest(null, 'same-request');
  const retry = getPendingChatRequest(first, 'same-request');

  assert.equal(retry, first);
  assert.equal(retry.idempotencyKey, first.idempotencyKey);
  assert.equal(retry.optimisticMessageId, first.optimisticMessageId);
});

test('a changed chat request receives a new key and optimistic message identity', () => {
  const first = getPendingChatRequest(null, 'first-request');
  const next = getPendingChatRequest(first, 'changed-request');

  assert.notEqual(next.idempotencyKey, first.idempotencyKey);
  assert.notEqual(next.optimisticMessageId, first.optimisticMessageId);
});
