import test from 'node:test';
import assert from 'node:assert/strict';
import { isLabCandidate } from '../src/objectDetectionLabCandidates.ts';

const filter = {
  classFilterEnabled: true,
  selectedClasses: new Set(['cell phone']),
  confidenceThreshold: 0.25,
};

test('only selected classes above the confidence threshold become episode candidates', () => {
  assert.equal(isLabCandidate({ className: 'cell phone', confidence: 0.8 }, filter), true);
  assert.equal(isLabCandidate({ className: 'person', confidence: 0.99 }, filter), false);
  assert.equal(isLabCandidate({ className: 'cell phone', confidence: 0.2 }, filter), false);
  assert.equal(isLabCandidate({ className: 'cell phone', confidence: null }, filter), false);
});

test('disabling class filtering still honors the confidence threshold', () => {
  assert.equal(isLabCandidate(
    { className: 'person', confidence: 0.5 },
    { ...filter, classFilterEnabled: false },
  ), true);
  assert.equal(isLabCandidate(
    { className: 'person', confidence: 0.1 },
    { ...filter, classFilterEnabled: false },
  ), false);
});
