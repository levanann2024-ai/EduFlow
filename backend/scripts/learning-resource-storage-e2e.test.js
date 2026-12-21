const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  assertTarget,
  hashContent,
  lessonAssetIds,
} = require('./learning-resource-storage-e2e');

test('storage E2E guard accepts only the approved loopback database identity', () => {
  assert.deepEqual(
    assertTarget('postgresql://eduflow_e2e:test-only@127.0.0.1:5433/eduflow_test'),
    { database: 'eduflow_test', host: '127.0.0.1', port: 5433, user: 'eduflow_e2e' },
  );
  for (const url of [
    'postgresql://eduflow_e2e:test-only@localhost:5433/eduflow_test',
    'postgresql://eduflow_e2e:test-only@127.0.0.1:5432/eduflow_test',
    'postgresql://other:test-only@127.0.0.1:5433/eduflow_test',
    'postgresql://eduflow_e2e:test-only@127.0.0.1:5433/production',
    'postgresql://eduflow_e2e@127.0.0.1:5433/eduflow_test',
  ]) {
    assert.throws(() => assertTarget(url), /only 127\.0\.0\.1:5433\/eduflow_test/);
  }
});

test('snapshot hashes are canonical across object key ordering', () => {
  assert.equal(
    hashContent({ title: 'Lesson', format: { color: 'blue', fontSize: 14 } }),
    hashContent({ format: { fontSize: 14, color: 'blue' }, title: 'Lesson' }),
  );
  assert.notEqual(hashContent(Buffer.from('same name, other bytes')), hashContent(Buffer.from('other')));
});

test('lesson snapshot asset references are deduplicated and scoped to the matching draft/resource', () => {
  const firstId = 'c0a80123-0000-4000-8000-000000000001';
  const secondId = 'c0a80123-0000-4000-8000-000000000002';
  const doc = {
    type: 'doc',
    content: [
      { type: 'image', attrs: { src: `/api/teacher/lesson-drafts/draft-1/assets/${firstId}` } },
      { type: 'image', attrs: { src: `/api/teacher/lesson-drafts/draft-1/assets/${firstId}` } },
      { type: 'image', attrs: { src: `/api/resources/resource-1/assets/${secondId}` } },
    ],
  };
  assert.deepEqual(
    lessonAssetIds(doc, '/api/teacher/lesson-drafts/draft-1/assets/'),
    [firstId],
  );
  assert.throws(
    () => lessonAssetIds({ type: 'doc', content: [{ type: 'image', attrs: { src: '/api/assets/invalid' } }] }, '/api/assets/'),
    /invalid lesson image ID/,
  );
});
