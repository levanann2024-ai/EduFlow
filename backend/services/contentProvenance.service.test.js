const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  createContentProvenanceService,
  effectiveGeneratedQuestionChangeKind,
  generatedQuestionContentMatches,
  hashContent,
  normalizeSnapshot,
  stableUuid,
} = require('./contentProvenance.service');

test('provenance hashes and deterministic IDs are stable', () => {
  assert.equal(hashContent({ b: 2, a: 1 }), hashContent({ a: 1, b: 2 }));
  assert.equal(
    stableUuid('revision', 'same-operation'),
    stableUuid('revision', 'same-operation'),
  );
  assert.notEqual(stableUuid('revision', 'first'), stableUuid('revision', 'second'));
});

test('generated question comparison ignores editor-only normalization but detects content edits', () => {
  const generated = {
    id: 'generated-id',
    type: 'multiple-choice',
    question: 'Which answer is correct?',
    options: ['A', 'B', 'C', 'D'],
    correctIndex: 1,
    correctAnswer: 'B',
    explanation: 'Because B is correct.',
    difficulty: 'medium',
    points: 0.25,
    imagePrompt: 'Illustrate this question',
  };
  const saved = {
    ...generated,
    id: 'assessment-item-id',
    points: 1,
    imagePrompt: undefined,
    illustration: { dataUrl: 'data:image/jpeg;base64,compressed', alt: 'A diagram' },
  };

  assert.equal(generatedQuestionContentMatches(generated, saved), true);
  assert.equal(generatedQuestionContentMatches(generated, {
    ...saved,
    question: 'Which option is correct?',
  }), false);
  assert.equal(effectiveGeneratedQuestionChangeKind('user_edited', generated, saved), 'copied');
  assert.equal(effectiveGeneratedQuestionChangeKind('user_edited', generated, {
    ...saved,
    question: 'Which option is correct?',
  }), 'user_edited');
  assert.equal(generatedQuestionContentMatches(
    { ...generated, question: 'What is the answer?' },
    { ...saved, question: 'Phần I: Đọc hiểu - Câu 1 (Nhận biết): What is the answer?' },
  ), true);
});

test('revision snapshots reject raw prompt and content fields at every nesting level', () => {
  assert.deepEqual(normalizeSnapshot({ contentHash: 'abc', segments: [{ hash: 'def' }] }), {
    contentHash: 'abc',
    segments: [{ hash: 'def' }],
  });
  assert.throws(
    () => normalizeSnapshot({ segments: [{ prompt: 'private text' }] }),
    (error) => error.code === 'PROVENANCE_RAW_CONTENT_NOT_ALLOWED',
  );
  assert.throws(
    () => normalizeSnapshot({ QUESTION: 'private text' }),
    (error) => error.code === 'PROVENANCE_RAW_CONTENT_NOT_ALLOWED',
  );
  assert.throws(
    () => normalizeSnapshot({ generatedText: 'private text' }),
    (error) => error.code === 'PROVENANCE_INVALID_SNAPSHOT',
  );
});

test('public revision operations cannot assert AI provenance or accept AI change kinds', async () => {
  let connectionAttempts = 0;
  const service = createContentProvenanceService(() => {
    connectionAttempts += 1;
    throw new Error('Database should not be reached for invalid input.');
  });
  await assert.rejects(
    service.createRevision({
      ownerUserId: '00000000-0000-4000-8000-000000000001',
      artifactId: '00000000-0000-4000-8000-000000000002',
      itemId: '00000000-0000-4000-8000-000000000003',
      operationKey: 'not-an-ai-write',
      contentHash: hashContent('metadata'),
      changeKind: 'ai_generated',
    }),
    (error) => error.code === 'PROVENANCE_INVALID_REVISION',
  );
  assert.equal(connectionAttempts, 0);
});

test('source claims require idempotency keys and never accept verification status', async () => {
  let queryAttempts = 0;
  const service = createContentProvenanceService(() => ({
    query: async (sql, values) => {
      queryAttempts += 1;
      assert.match(sql, /verification_status\)\s+VALUES[\s\S]*'unverified'/);
      assert.equal(values.includes('verified'), false);
      return {
        rows: [{
          id: values[0],
          owner_user_id: values[1],
          source_kind: values[2],
          title: values[3],
          author: values[4],
          source_url: values[5],
          license_type: values[6],
          rights_notes: values[7],
          verification_status: 'unverified',
        }],
      };
    },
  }));
  await assert.rejects(
    service.createSourceClaim({
      ownerUserId: '00000000-0000-4000-8000-000000000001',
      claim: { sourceKind: 'user_composed_claim', verificationStatus: 'verified' },
    }),
    (error) => error.code === 'PROVENANCE_INVALID_INPUT',
  );
  assert.equal(queryAttempts, 0);
  const claim = await service.createSourceClaim({
    ownerUserId: '00000000-0000-4000-8000-000000000001',
    idempotencyKey: 'teacher-claim-1',
    claim: { sourceKind: 'user_composed_claim', verificationStatus: 'verified' },
  });
  assert.equal(claim.verification_status, 'unverified');
  assert.equal(queryAttempts, 1);
});

test('provenance service exposes append-only revision operations', () => {
  const service = createContentProvenanceService(() => {
    throw new Error('Database should not be reached.');
  });
  assert.equal(service.updateRevision, undefined);
  assert.equal(service.deleteRevision, undefined);
});

test('lesson draft generation lookup can read through the caller transaction', async () => {
  const ownerUserId = '10000000-0000-4000-8000-000000000001';
  const targetId = '50000000-0000-4000-8000-000000000001';
  const generation = {
    run_id: '20000000-0000-4000-8000-000000000001',
    attempt_id: '20000000-0000-4000-8000-000000000002',
    output_id: '20000000-0000-4000-8000-000000000003',
    revision_id: '20000000-0000-4000-8000-000000000004',
    manifest_hash: 'manifest-hash',
  };
  let poolQueries = 0;
  const transactionClient = {
    query: async (sql, values) => {
      assert.match(sql, /WITH RECURSIVE draft_item/);
      assert.deepEqual(values, [targetId, ownerUserId]);
      return { rows: [generation] };
    },
  };
  const service = createContentProvenanceService(() => ({
    query: async () => {
      poolQueries += 1;
      throw new Error('The caller transaction should be used.');
    },
  }));

  const result = await service.getTeacherLessonDraftGeneration({
    ownerUserId,
    targetId,
    client: transactionClient,
  });

  assert.deepEqual(result, {
    runId: generation.run_id,
    attemptId: generation.attempt_id,
    outputId: generation.output_id,
    revisionId: generation.revision_id,
    manifestHash: generation.manifest_hash,
  });
  assert.equal(poolQueries, 0);
});

test('lesson provenance surfaces generation ancestry for a teacher-edited current revision', async () => {
  const ownerUserId = '10000000-0000-4000-8000-000000000001';
  const targetId = '50000000-0000-4000-8000-000000000001';
  const artifactId = '30000000-0000-4000-8000-000000000001';
  const itemId = '30000000-0000-4000-8000-000000000002';
  const currentRevisionId = '40000000-0000-4000-8000-000000000001';
  const sourceRevisionId = '40000000-0000-4000-8000-000000000002';
  const resourceId = '60000000-0000-4000-8000-000000000001';
  const generatedAt = '2026-12-18T02:00:00.000Z';
  const service = createContentProvenanceService(() => ({
    query: async (sql, values) => {
      if (sql.includes('SELECT draft.id AS target_id')) {
        assert.deepEqual(values, [targetId, ownerUserId]);
        return { rows: [{
          target_id: targetId,
          artifact_id: artifactId,
          artifact_status: 'active',
          artifact_updated_at: '2026-12-18T03:00:00.000Z',
          item_id: itemId,
        }] };
      }
      if (sql.includes('SELECT id, revision_no, parent_revision_id, change_kind, provenance_status')) {
        return { rows: [{
          id: currentRevisionId,
          revision_no: 2,
          parent_revision_id: sourceRevisionId,
          change_kind: 'user_edited',
          provenance_status: 'unverified',
          content_hash: 'b'.repeat(64),
          content_snapshot: { format: 'lesson-editor-document-v1' },
          created_by: ownerUserId,
          created_at: '2026-12-18T03:00:00.000Z',
        }] };
      }
      if (sql.includes('WITH RECURSIVE revision_lineage')) {
        assert.deepEqual(values, [[currentRevisionId], ownerUserId]);
        return { rows: [{
          root_revision_id: currentRevisionId,
          origin_revision_id: sourceRevisionId,
          generation_created_at: generatedAt,
          output_id: '20000000-0000-4000-8000-000000000001',
          run_id: '20000000-0000-4000-8000-000000000002',
          attempt_id: '20000000-0000-4000-8000-000000000003',
          output_key: 'lesson-material',
          endpoint: 'generic',
          run_status: 'completed',
          attempt_no: 1,
          attempt_status: 'succeeded',
          manifest_hash: 'manifest-hash',
          response_metadata: {
            sourceStatus: 'grounded',
            sources: [{
              title: 'Grounded source',
              url: 'https://example.edu/lesson',
              citation: 'A sentence supported by Google Search.',
            }],
          },
        }] };
      }
      if (sql.includes('SELECT relation.derived_revision_id')) return { rows: [] };
      if (sql.includes('SELECT source.revision_id')) return { rows: [] };
      if (sql.includes('WITH selected(root_revision_id, attempt_id)')) {
        return { rows: [{
          root_revision_id: currentRevisionId,
          source_kind: 'library_resource',
          resolution_status: 'resolved',
          selection_status: 'included',
          resource_id: resourceId,
          rights_snapshot: { copyrightStatus: 'teacher_declared' },
        }] };
      }
      if (sql.includes('FROM class_learning_resources resource')) {
        return { rows: [{
          id: resourceId,
          title: 'Nguồn Toán lớp 11',
          source_type: 'teacher_authored',
          author: 'Tổ Toán',
          copyright_status: 'unknown',
          access_scope: 'class',
          ai_processing_allowed: false,
          version_id: '60000000-0000-4000-8000-000000000002',
          version_no: 2,
        }] };
      }
      throw new Error(`Unexpected provenance read query: ${sql}`);
    },
  }));

  const provenance = await service.getTeacherLessonDraftProvenance({ ownerUserId, targetId });

  assert.equal(provenance.currentRevision.changeKind, 'user_edited');
  assert.equal(provenance.generation.outputKey, 'lesson-material');
  assert.equal(provenance.currentRevision.generation.runId, '20000000-0000-4000-8000-000000000002');
  assert.equal(provenance.currentRevision.generation.generatedAt, generatedAt);
  assert.equal(provenance.currentRevision.generation.sourceStatus, 'grounded');
  assert.deepEqual(
    provenance.currentRevision.sources.find((source) => source.sourceKind === 'google_search_grounding'),
    {
      sourceKind: 'google_search_grounding',
      sourceType: 'web',
      title: 'Grounded source',
      sourceUrl: 'https://example.edu/lesson',
      citation: 'A sentence supported by Google Search.',
    },
  );
  const librarySource = provenance.currentRevision.sources.find((source) => source.sourceKind === 'library_resource');
  assert.equal(librarySource.resource.title, 'Nguồn Toán lớp 11');
  assert.equal(librarySource.currentRights.aiProcessingAllowed, false);
});
