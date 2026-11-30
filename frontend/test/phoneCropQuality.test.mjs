import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPhoneCropRejectionReason } from '../src/pages/student/exams/objectDetectionGeometry.ts';

test('rejects crops whose shortest edge is below the minimum classification size', () => {
  assert.match(
    getPhoneCropRejectionReason([10, 10, 24, 80], 640, 480, 0.9),
    /quá nhỏ/,
  );
});

test('rejects low-quality crops before they can be classified', () => {
  assert.match(
    getPhoneCropRejectionReason([10, 10, 80, 120], 640, 480, 0.2),
    /Chất lượng ảnh crop thấp/,
  );
});

test('allows crops that meet both size and quality thresholds', () => {
  assert.equal(
    getPhoneCropRejectionReason([10, 10, 80, 120], 640, 480, 0.6),
    null,
  );
});
