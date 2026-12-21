import assert from 'node:assert/strict';
import test from 'node:test';
import { getGenerateImagesSetting } from '../src/pages/teacher/assessmentDraftSettings.ts';

test('restores the saved image-generation preference', () => {
  assert.equal(getGenerateImagesSetting({ generateImages: true }), true);
  assert.equal(getGenerateImagesSetting({ generateImages: false }), false);
});

test('defaults legacy drafts without an image-generation preference to false', () => {
  assert.equal(getGenerateImagesSetting({}), false);
  assert.equal(getGenerateImagesSetting(null), false);
  assert.equal(getGenerateImagesSetting({ generateImages: 'true' }), false);
});
