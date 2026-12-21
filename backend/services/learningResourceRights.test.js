const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  canProcessLearningResourceWithAi,
  normalizeLearningResourceRights,
} = require('./learningResourceRights');

test('learning-resource rights default to unknown, class-scoped, and excluded from AI', () => {
  assert.deepEqual(normalizeLearningResourceRights(), {
    source_type: 'unknown',
    author: '',
    source_url: '',
    license_type: '',
    copyright_status: 'unknown',
    access_scope: 'class',
    ai_processing_allowed: false,
    rights_notes: '',
  });
  assert.throws(() => normalizeLearningResourceRights({ accessScope: null }), {
    code: 'SCHOOL_INVALID_RESOURCE_RIGHTS',
  });
});

test('AI processing requires an explicit rights declaration and a supported basis', () => {
  assert.throws(() => normalizeLearningResourceRights({
    sourceType: 'unknown',
    aiProcessingAllowed: true,
  }), { code: 'SCHOOL_INVALID_RESOURCE_RIGHTS' });
  assert.throws(() => normalizeLearningResourceRights({
    sourceType: 'open_license',
    copyrightStatus: 'teacher_declared',
    licenseType: 'CC BY 4.0',
    aiProcessingAllowed: true,
  }), { code: 'SCHOOL_INVALID_RESOURCE_RIGHTS' });

  const rights = normalizeLearningResourceRights({
    sourceType: 'open_license',
    sourceUrl: 'https://example.test/source',
    licenseType: 'CC BY 4.0',
    copyrightStatus: 'teacher_declared',
    aiProcessingAllowed: true,
  });
  assert.equal(rights.ai_processing_allowed, true);
  assert.equal(rights.copyright_status, 'teacher_declared');
});

test('AI eligibility is re-evaluated from stored rights metadata and does not imply verification', () => {
  const resource = {
    source_type: 'self_authored',
    copyright_status: 'teacher_declared',
    access_scope: 'personal',
    ai_processing_allowed: true,
  };
  assert.equal(canProcessLearningResourceWithAi(resource), true);
  assert.equal(canProcessLearningResourceWithAi({ ...resource, ai_processing_allowed: false }), false);
  assert.equal(canProcessLearningResourceWithAi({ ...resource, copyright_status: 'unknown' }), false);
  assert.equal(canProcessLearningResourceWithAi({ ...resource, source_type: 'external_link' }), false);
  assert.equal(canProcessLearningResourceWithAi({
    sourceType: 'self_authored',
    copyrightStatus: 'teacher_declared',
    aiProcessingAllowed: true,
  }), true);
});
