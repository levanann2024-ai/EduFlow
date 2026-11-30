import test from 'node:test';
import assert from 'node:assert/strict';
import { getPaddedLabCropBounds } from '../src/objectDetectionLabCropGeometry.ts';

test('pads the detector box while keeping bounds inside the source frame', () => {
  assert.deepEqual(
    getPaddedLabCropBounds([40, 30, 100, 50], 320, 240),
    { x: 28, y: 24, width: 124, height: 62 },
  );
});

test('clamps padding at all source-frame edges', () => {
  assert.deepEqual(
    getPaddedLabCropBounds([0, 0, 10, 10], 20, 20),
    { x: 0, y: 0, width: 12, height: 12 },
  );
  assert.deepEqual(
    getPaddedLabCropBounds([90, 90, 10, 10], 100, 100),
    { x: 88, y: 88, width: 12, height: 12 },
  );
});

test('rejects invalid boxes, dimensions, and boxes fully outside the frame', () => {
  assert.throws(() => getPaddedLabCropBounds([0, 0, 0, 10], 100, 100), /no area/);
  assert.throws(() => getPaddedLabCropBounds([101, 0, 10, 10], 100, 100), /outside the frame/);
  assert.throws(() => getPaddedLabCropBounds([0, 0, 10, 10], 0, 100), /invalid/);
  assert.throws(() => getPaddedLabCropBounds([0, 0, 10, 10], 100, 100, -0.1), /invalid/);
});
