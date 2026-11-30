import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeExamBehaviorLogs } from '../src/pages/teacher/examBehaviorLogSummary.ts';

test('groups repeated behavior logs and orders groups by most recent event', () => {
  const summaries = summarizeExamBehaviorLogs([
    { id: 's1', eventType: 'speech_activity', occurredAt: '2026-11-30T09:00:00Z', durationSeconds: 1.5 },
    { id: 't1', eventType: 'tab_hidden', occurredAt: '2026-11-30T09:01:00Z', durationSeconds: 0 },
    { id: 's2', eventType: 'speech_activity', occurredAt: '2026-11-30T09:02:00Z', durationSeconds: 1.6 },
  ]);

  assert.deepEqual(summaries.map(({ eventType, count }) => ({ eventType, count })), [
    { eventType: 'speech_activity', count: 2 },
    { eventType: 'tab_hidden', count: 1 },
  ]);
  assert.equal(summaries[0].latestAt, '2026-11-30T09:02:00Z');
  assert.deepEqual(summaries[0].logs.map(({ id }) => id), ['s2', 's1']);
});
