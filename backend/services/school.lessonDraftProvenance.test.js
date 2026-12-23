const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');

const realProvenance = require('./contentProvenance.service');
const calls = {
  generationLookups: [],
  generatedRevisions: [],
  teacherRevisions: [],
  draftUpdates: [],
};
let existingGeneration = null;
const ownerUserId = '10000000-0000-4000-8000-000000000001';
const draftId = '50000000-0000-4000-8000-000000000001';
const generated = {
  runId: '20000000-0000-4000-8000-000000000001',
  attemptId: '20000000-0000-4000-8000-000000000002',
  outputId: '20000000-0000-4000-8000-000000000003',
  revisionId: '20000000-0000-4000-8000-000000000004',
  manifestHash: 'manifest-hash',
};

const client = {
  async query(sql, values = []) {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.includes('FROM content_revisions revision')
       && sql.includes('teacher_lesson_drafts draft')) {
      return {
        rowCount: 1,
        rows: [{
          id: values[1],
          item_id: '60000000-0000-4000-8000-000000000001',
          artifact_id: '60000000-0000-4000-8000-000000000002',
          item_type: 'document',
          revision_no: 1,
        }],
      };
    }
    if (sql.includes('INSERT INTO teacher_lesson_draft_content_snapshots')) {
      return {
        rowCount: 1,
        rows: [{
          id: values[0],
          editor_document: JSON.parse(values[8]),
        }],
      };
    }
    if (sql.includes('SELECT id, editor_document FROM teacher_lesson_draft_content_snapshots')) {
      return {
        rowCount: 1,
        rows: [{ id: values[1], editor_document: JSON.parse(calls.draftUpdates.at(-1).values[3]) }],
      };
    }
    if (sql.includes('WITH ranked_snapshots')
      || sql.includes('DELETE FROM teacher_lesson_draft_content_snapshots')
      || sql.includes('SELECT editor_document FROM teacher_lesson_drafts')) {
      return { rowCount: 0, rows: [] };
    }
    if (sql.includes('UPDATE teacher_lesson_drafts')) {
      calls.draftUpdates.push({ sql, values });
      return {
        rowCount: 1,
        rows: [{
          id: draftId,
          title: values[2],
          editor_document: values[3],
          updated_at: '2025-01-01T00:00:00.000Z',
        }],
      };
    }
    throw new Error(`Unexpected transaction query: ${sql}`);
  },
  release() {},
};

const pool = {
  async connect() {
    return client;
  },
  async query(sql, values = []) {
    if (sql.includes('FROM teacher_lesson_drafts')) {
      assert.equal(values[0], draftId);
      assert.equal(values[1], ownerUserId);
      return {
        rowCount: 1,
        rows: [{
          id: draftId,
          title: 'Bài giảng',
          editor_document: { type: 'doc', content: [] },
          updated_at: '2025-01-01T00:00:00.000Z',
        }],
      };
    }
    throw new Error(`Unexpected pool query: ${sql}`);
  },
};

const poolPath = require.resolve('../db/pool');
const poolModule = new Module(poolPath);
poolModule.filename = poolPath;
poolModule.loaded = true;
poolModule.exports = { getPool: () => pool };
require.cache[poolPath] = poolModule;

const provenancePath = require.resolve('./contentProvenance.service');
const provenanceModule = new Module(provenancePath);
provenanceModule.filename = provenancePath;
provenanceModule.loaded = true;
provenanceModule.exports = {
  ...realProvenance,
  createContentProvenanceService: () => ({
    getTeacherLessonDraftGeneration: async (input) => {
      calls.generationLookups.push(input);
      return existingGeneration;
    },
    persistGeneratedLessonDraftRevision: async (input) => {
      calls.generatedRevisions.push(input);
      return { generation: existingGeneration, revision: { id: '60000000-0000-4000-8000-000000000003' } };
    },
    persistTeacherLessonDraftRevision: async (input) => {
      calls.teacherRevisions.push(input);
      return { revision: { id: '60000000-0000-4000-8000-000000000004' } };
    },
  }),
};
require.cache[provenancePath] = provenanceModule;

const schoolService = require('./school.service');
const auth = { role: 'lecturer', userId: ownerUserId };

function resetCalls(generation) {
  existingGeneration = generation;
  calls.generationLookups.length = 0;
  calls.generatedRevisions.length = 0;
  calls.teacherRevisions.length = 0;
  calls.draftUpdates.length = 0;
}

test('lesson draft edits preserve saved AI generation when the editor omits generation metadata', async () => {
  resetCalls(generated);
  const firstDocument = { type: 'doc', content: [{ type: 'paragraph', content: [] }] };
  const secondDocument = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Sửa nội dung' }] }] };

  const firstSave = await schoolService.updateTeacherLessonDraft(auth, draftId, {
    title: 'Bài giảng',
    editorDocument: firstDocument,
  });
  const unchangedSave = await schoolService.updateTeacherLessonDraft(auth, draftId, {
    title: 'Bài giảng',
    editorDocument: firstDocument,
  });
  const secondSave = await schoolService.updateTeacherLessonDraft(auth, draftId, {
    title: 'Bài giảng',
    editorDocument: secondDocument,
  });

  assert.equal(calls.generationLookups.length, 3);
  assert.ok(calls.generationLookups.every((lookup) => lookup.client === client));
  assert.equal(calls.generatedRevisions.length, 3);
  assert.deepEqual(calls.generatedRevisions[0], {
    ownerUserId,
    targetId: draftId,
    ...generated,
    contentHash: realProvenance.hashContent(firstDocument),
    client,
  });
  assert.equal(calls.generatedRevisions[1].contentHash, realProvenance.hashContent(firstDocument));
  assert.equal(calls.generatedRevisions[2].contentHash, realProvenance.hashContent(secondDocument));
  assert.equal(calls.teacherRevisions.length, 0);
  assert.deepEqual(firstSave.generation, generated);
  assert.deepEqual(unchangedSave.generation, generated);
  assert.deepEqual(secondSave.generation, generated);
});

test('manual lesson drafts remain unlinked to AI generation', async () => {
  resetCalls(null);
  const editorDocument = { type: 'doc', content: [] };

  const saved = await schoolService.updateTeacherLessonDraft(auth, draftId, {
    title: 'Bài giảng thủ công',
    editorDocument,
  });

  assert.equal(calls.generationLookups.length, 1);
  assert.equal(calls.generatedRevisions.length, 0);
  assert.equal(calls.teacherRevisions.length, 1);
  assert.equal(calls.teacherRevisions[0].contentHash, realProvenance.hashContent(editorDocument));
  assert.equal(saved.generation, undefined);
});

test('draft readback resolves the persisted generation metadata', async () => {
  resetCalls(generated);

  const draft = await schoolService.getTeacherLessonDraft(auth, draftId);

  assert.deepEqual(draft.generation, generated);
});
