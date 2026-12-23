const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { connectVerifiedDatabase } = require('./stage4e-e2e-safety');
const { FIXTURE } = require('./stage4e-e2e-fixtures');
const {
  createContentProvenanceService,
  hashContent,
} = require('../services/contentProvenance.service');

const API_ORIGIN = 'http://127.0.0.1:3001';
const LOGIN_ORIGIN = API_ORIGIN;
const results = [];
const provenanceService = createContentProvenanceService();
const runScope = randomUUID().replace(/-/g, '').slice(0, 12);
const runKey = (name) => `stage4e-${runScope}-${name}`;

async function seedFreshLegacyConversation(client) {
  const conversationId = randomUUID();
  const messageId = randomUUID();
  const content = 'Synthetic legacy conversation message for this API E2E run.';
  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO ai_chat_conversations (id, user_id, user_role, title, subject)
       VALUES ($1, $2, 'lecturer', 'Synthetic legacy E2E conversation', 'Science')`,
      [conversationId, FIXTURE.teacher],
    );
    await client.query(
      `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content, subject)
       VALUES ($1, $2, 'user', $3, 'Science')`,
      [messageId, conversationId, content],
    );
    const contentHash = hashContent(content);
    await provenanceService.createArtifactForTarget({
      ownerUserId: FIXTURE.teacher,
      targetKind: 'ai_chat_messages',
      targetId: messageId,
      contentHash,
      contentSnapshot: { format: 'chat-message-v1', senderRole: 'user', contentHash },
      initialChangeKind: 'copied',
      initialProvenanceStatus: 'unknown_legacy',
      client,
    });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return { conversationId, messageId };
}

function request(method, requestPath, { token, body, origin } = {}) {
  const serializedBody = body === undefined ? null : JSON.stringify(body);
  const headers = {};
  if (serializedBody !== null) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(serializedBody);
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;

  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: 3001,
      method,
      path: requestPath,
      headers,
      timeout: 20_000,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = text;
        }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Local API request timed out.')));
    req.on('error', reject);
    if (serializedBody !== null) req.write(serializedBody);
    req.end();
  });
}

function assertApiSuccess(response, expectedStatus = 200) {
  assert.equal(response.status, expectedStatus, JSON.stringify(response.body));
  assert.equal(response.body?.success, true, JSON.stringify(response.body));
}

async function record(name, operation) {
  try {
    const value = await operation();
    results.push({ name, status: 'PASS' });
    return value;
  } catch (error) {
    results.push({ name, status: 'FAIL', error: error.message });
    return null;
  }
}

function markNotVerified(name, reason) {
  results.push({ name, status: 'NOT VERIFIED', reason });
}

function waitForChildReady(child, pendingMessages) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Backend did not become ready within 30 seconds.')), 30_000);
    const onMessage = (message) => {
      if (message?.type !== 'ready') return;
      clearTimeout(timeout);
      child.off('message', onMessage);
      if (
        message.database !== 'eduflow_test'
        || message.address?.address !== '127.0.0.1'
        || message.address?.port !== 3001
      ) {
        reject(new Error('Backend announced an unexpected bind address or database.'));
        return;
      }
      resolve();
    };
    child.on('message', onMessage);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Backend exited before readiness (code ${code}).`));
    });
  });
}

function startBackend() {
  const child = spawn(
    process.execPath,
    [path.join(__dirname, 'stage4e-e2e-server.js')],
    {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  const logs = { stdout: '', stderr: '' };
  child.stdout.on('data', (chunk) => { logs.stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { logs.stderr += chunk.toString('utf8'); });

  const pending = new Map();
  child.on('message', (message) => {
    if (!message?.id) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.type === 'shutdown-error') entry.reject(new Error(message.message));
    else entry.resolve(message);
  });

  const send = (message) => new Promise((resolve, reject) => {
    const id = `${Date.now()}-${Math.random()}`;
    pending.set(id, { resolve, reject });
    child.send({ ...message, id }, (error) => {
      if (error) {
        pending.delete(id);
        reject(error);
      }
    });
    setTimeout(() => {
      const entry = pending.get(id);
      if (entry) {
        pending.delete(id);
        reject(new Error(`Backend IPC request ${message.type} timed out.`));
      }
    }, 10_000).unref();
  });

  return {
    child,
    logs,
    send,
    ready: waitForChildReady(child, pending),
  };
}

async function waitForHealth() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await request('GET', '/health');
      if (response.status === 200  && response.body?.status === 'ok') return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error('Backend did not answer the loopback health check.');
}

function generatedDraftMetadata(generation) {
  const output = generation?.outputs?.[0];
  assert.ok(output?.outputId  && output?.revisionId, 'Generation output mapping is missing.');
  return {
    runId: generation.runId,
    attemptId: generation.attemptId,
    outputId: output.outputId,
    revisionId: output.revisionId,
  };
}

async function login(email, password) {
  const response = await request('POST', '/api/auth/login', {
    origin: LOGIN_ORIGIN,
    body: { email, password },
  });
  assertApiSuccess(response);
  assert.equal(typeof response.body.accessToken, 'string');
  return response.body.accessToken;
}

async function assertDatabase(client, teacherToken, studentToken, adminToken, resourceState) {
  const ledger = await client.query('SELECT count(*)::int AS count FROM eduflow_schema_migrations');
  assert.equal(ledger.rows[0].count, 58);

  const questionRun = await client.query(
    `SELECT run.id, run.status, attempt.status AS attempt_status, attempt.manifest_hash,
            count(output.id)::int AS output_count
       FROM content_generation_runs run
       JOIN content_generation_attempts attempt ON attempt.run_id = run.id
       LEFT JOIN content_generation_outputs output ON output.run_id = run.id
      WHERE run.actor_user_id = $1 AND run.endpoint = 'questions'
      GROUP BY run.id, run.status, attempt.status, attempt.manifest_hash`,
    [FIXTURE.teacher],
  );
  assert.ok(questionRun.rows.some((row) => row.status === 'completed'
     && row.attempt_status === 'succeeded'  && row.output_count === 1  && row.manifest_hash));

  const contextRows = await client.query(
    `SELECT source_kind, application_context_type, application_context_record_key_hash,
            application_context_version, application_context_updated_at,
            source_revision_id, rights_snapshot::text AS rights_snapshot
       FROM generation_source_resolutions
      WHERE actor_user_id IN ($1, $2)`,
    [FIXTURE.teacher, FIXTURE.student],
  );
  for (const row of contextRows.rows) {
    if (row.source_kind === 'application_context') {
      assert.equal(typeof row.application_context_type, 'string');
      assert.match(row.application_context_record_key_hash, /^[0-9a-f]{64}$/);
      const rightsSnapshot = JSON.parse(row.rights_snapshot);
      assert.equal(rightsSnapshot.policyVersion, 'content-provenance-v1');
      assert.equal(rightsSnapshot.provenanceStatus, 'traced');
      assert.deepEqual(Object.keys(rightsSnapshot).sort(), ['policyVersion', 'provenanceStatus']);
    }
  }
  assert.ok(contextRows.rows.some((row) => row.source_kind === 'application_context'));
  const manifestText = JSON.stringify(contextRows.rows);
  for (const privateValue of [
    'Synthetic Teacher',
    'Synthetic Student',
    'stage4e-teacher@eduflow.invalid',
    'stage4e-student@eduflow.invalid',
    'E2E-001',
  ]) {
    assert.equal(manifestText.includes(privateValue), false, `Raw fixture identity appeared in provenance metadata: ${privateValue}`);
  }

  const legacy = await client.query(
    `SELECT count(*)::int AS count
       FROM content_revisions
      WHERE created_by = $1 AND provenance_status = 'unknown_legacy'
        AND change_kind = 'unknown_legacy'`,
    [FIXTURE.teacher],
  );
  assert.equal(legacy.rows[0].count, 5);

  const newConversationRows = await client.query(
    `SELECT conversation.id, conversation.deleted_at, message.id AS message_id,
            message.content, message.generation_run_id, message.generation_output_id,
            run.provenance_artifact_id AS run_artifact_id,
            run_artifact.status AS run_artifact_status,
            output.output_payload
       FROM ai_chat_conversations conversation
       JOIN ai_chat_messages message ON message.conversation_id = conversation.id
       LEFT JOIN content_generation_runs run ON run.id = message.generation_run_id
       LEFT JOIN content_provenance_artifacts run_artifact
         ON run_artifact.id = run.provenance_artifact_id
       LEFT JOIN content_generation_outputs output
         ON output.id = message.generation_output_id
      WHERE conversation.id = $1`,
    [resourceState.deletedConversationId],
  );
  assert.ok(newConversationRows.rows.length >= 2);
  assert.ok(newConversationRows.rows.every((row) => row.deleted_at !== null  && row.content === '[redacted]'));
  const assistantRow = newConversationRows.rows.find((row) => row.generation_output_id);
  assert.ok(assistantRow);
  assert.equal(assistantRow.run_artifact_status, 'tombstoned');
  assert.equal(assistantRow.output_payload, null);

  const rightsStatus = await client.query(
    `SELECT artifact.status, revision.provenance_status
       FROM generation_source_resolutions resolution
       JOIN content_generation_runs run ON run.id = resolution.run_id
       JOIN content_provenance_artifacts artifact ON artifact.id = run.provenance_artifact_id
       JOIN content_generation_outputs output ON output.run_id = run.id
       JOIN content_revisions revision ON revision.id = output.revision_id
      WHERE resolution.resource_id = $1
        AND resolution.source_kind = 'library_resource'`,
    [resourceState.resourceId],
  );
  assert.ok(rightsStatus.rows.length > 0);
  assert.ok(rightsStatus.rows.some((row) => row.status === 'review_required'
    || row.provenance_status === 'review_required'));
  assert.ok(rightsStatus.rows.every((row) => row.status === 'review_required'
    || row.provenance_status === 'review_required'
    || row.status === 'tombstoned'));

  const assignment = await client.query(
    'SELECT revoked_at FROM teacher_class_assignments WHERE id = $1',
    [resourceState.activeAssignmentId],
  );
  assert.ok(assignment.rows[0]?.revoked_at);

  const resource = await client.query(
    `SELECT ai_processing_allowed, source_type, copyright_status
       FROM class_learning_resources WHERE id = $1`,
    [resourceState.resourceId],
  );
  assert.deepEqual(resource.rows[0], {
    ai_processing_allowed: false,
    source_type: 'self_authored',
    copyright_status: 'teacher_declared',
  });

  const ownerProbe = await request('GET', `/api/ai/conversations/${resourceState.deletedConversationId}`, {
    token: studentToken,
  });
  assert.equal(ownerProbe.status, 404);
  const adminProbe = await request('GET', `/api/ai/conversations/${resourceState.deletedConversationId}`, {
    token: adminToken,
  });
  assert.equal(adminProbe.status, 404);
  assert.equal(typeof teacherToken, 'string');
}

async function main() {
  if (typeof process.env.EDUFLOW_E2E_PASSWORD !== 'string'
    || process.env.EDUFLOW_E2E_PASSWORD.length < 24
    || Buffer.byteLength(process.env.AUTH_JWT_SECRET || '', 'utf8') < 32) {
    throw new Error('Temporary test-only E2E password/JWT secret is not configured.');
  }

  const { client, identity, containers } = await connectVerifiedDatabase();
  const migrationCount = await client.query('SELECT count(*)::int AS count FROM eduflow_schema_migrations');
  if (migrationCount.rows[0].count !== 58) {
    await client.end();
    throw new Error('API E2E requires verified migrations 001-058 on the isolated target.');
  }
  const activeAssignment = await client.query(
    `SELECT id
       FROM teacher_class_assignments
      WHERE class_id = $1 AND teacher_user_id = $2 AND school_id = $3
        AND school_subject_id = $4 AND revoked_at IS NULL
      LIMIT 1`,
    [FIXTURE.class, FIXTURE.teacher, FIXTURE.school, FIXTURE.subject],
  );
  const activeAssignmentId = activeAssignment.rows[0]?.id ?? randomUUID();
  if (!activeAssignment.rows[0]) {
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, assigned_by, school_subject_id)
       VALUES ($1, $2, $3, $4, 'Science', $5, $6)`,
      [
        activeAssignmentId,
        FIXTURE.class,
        FIXTURE.teacher,
        FIXTURE.school,
        FIXTURE.admin,
        FIXTURE.subject,
      ],
    );
  }
  const legacyConversation = await seedFreshLegacyConversation(client);

  const backend = startBackend();
  let teacherToken;
  let studentToken;
  let adminToken;
  let resourceId = null;
  let deletedConversationId = null;
  let resourceChatIdempotencyKey = runKey('resource-chat-replay');
  let resourceChatRequest = null;
  let resourceCreated = false;
  let questionData = null;
  let questionGeneration = null;
  let lessonDraftId = null;
  let lessonGeneration = null;
  let materialRunId = null;
  let slidesRunId = null;
  let teacherConversationId = null;
  let studentConversationId = null;
  let legacyContinuationConversationId = null;
  let statsBeforeRevocation = null;
  let providerStats = null;

  try {
    await backend.ready;
    await waitForHealth();
    results.push({ name: 'backend loopback startup and health', status: 'PASS' });

    const password = process.env.EDUFLOW_E2E_PASSWORD;
    teacherToken = await login('stage4e-teacher@eduflow.invalid', password);
    studentToken = await login('stage4e-student@eduflow.invalid', password);
    adminToken = await login('stage4e-admin@eduflow.invalid', password);
    results.push({ name: 'synthetic teacher/student/admin authentication', status: 'PASS' });

    const deniedDefault = await record('unknown-rights resource rejected before provider call', async () => {
      const before = await backend.send({ type: 'provider-mock-stats' });
      const response = await request('POST', '/api/ai/lesson-plan', {
        token: teacherToken,
        body: {
          topic: 'Synthetic rights check',
          subject: 'Science',
          grade: '6',
          contentSource: 'library',
          resourceId: FIXTURE.resource,
          idempotencyKey: 'stage4e-unknown-resource',
          attemptIdempotencyKey: 'stage4e-unknown-resource-attempt',
        },
      });
      assert.equal(response.status, 403, JSON.stringify(response.body));
      const after = await backend.send({ type: 'provider-mock-stats' });
      assert.equal(after.snapshot.totalCalls, before.snapshot.totalCalls);
    });

    const resourceResponse = await record('create synthetic rights-enabled library resource over HTTP', async () => {
      const response = await request('POST', `/api/classes/${FIXTURE.class}/resources`, {
        token: teacherToken,
        body: {
          academicYear: '2025-2026',
          semester: 'Kỳ 1',
          subject: 'Science',
          chapter: 'Synthetic Rights Chapter',
          lesson: 'Synthetic Rights Lesson',
          title: 'Synthetic AI rights test resource',
          content: 'Synthetic text for end-to-end rights testing only.',
          sourceType: 'self_authored',
          author: 'Synthetic Test Fixture',
          copyrightStatus: 'teacher_declared',
          accessScope: 'class',
          aiProcessingAllowed: true,
        },
      });
      assertApiSuccess(response, 201);
      assert.equal(typeof response.body.resource.id, 'string');
      resourceId = response.body.resource.id;
      resourceCreated = true;
      return resourceId;
    });
    if (resourceResponse === null) {
      markNotVerified('resource-backed generation and revocation', 'Synthetic resource creation failed.');
    }

    const questions = await record('questions generation and assessment persistence', async () => {
      const response = await request('POST', '/api/ai/questions', {
        token: teacherToken,
        body: {
          subject: 'Science',
          grade: '6',
          topic: 'Synthetic rights fixture content',
          quantity: 1,
          difficulty: 'easy',
          questionFormat: 'multiple-choice',
          ...(resourceId ? { contentSource: 'library', resourceId } : {}),
          idempotencyKey: runKey('questions-generation'),
          attemptIdempotencyKey: runKey('questions-attempt'),
        },
      });
      assertApiSuccess(response);
      assert.equal(response.body.data.length, 1);
      assert.equal(response.body.generation.outputs.length, 1);
      questionData = response.body.data;
      questionGeneration = response.body.generation;

      const replayBefore = await backend.send({ type: 'provider-mock-stats' });
      const replay = await request('POST', '/api/ai/questions', {
        token: teacherToken,
        body: {
          subject: 'Science',
          grade: '6',
          topic: 'Synthetic rights fixture content',
          quantity: 1,
          difficulty: 'easy',
          questionFormat: 'multiple-choice',
          ...(resourceId ? { contentSource: 'library', resourceId } : {}),
          idempotencyKey: runKey('questions-generation'),
          attemptIdempotencyKey: runKey('questions-attempt'),
        },
      });
      assertApiSuccess(replay);
      assert.equal(replay.body.generation.runId, questionGeneration.runId);
      assert.deepEqual(replay.body.data, questionData);
      const replayAfter = await backend.send({ type: 'provider-mock-stats' });
      assert.equal(replayAfter.snapshot.totalCalls, replayBefore.snapshot.totalCalls);

      const save = await request('POST', '/api/teacher/assessments/assignment', {
        token: teacherToken,
        body: {
          id: runKey('assessment'),
          title: 'Synthetic generated assessment',
          subject: 'Science',
          grade: '6',
          topic: 'Synthetic rights fixture content',
          questions: questionData,
          generation: questionGeneration,
        },
      });
      assertApiSuccess(save, 201);
      const stored = await client.query(
        `SELECT assessment.id, assessment.provenance_artifact_id,
                count(revision.id)::int AS revision_count
           FROM teacher_assessments assessment
           LEFT JOIN content_revisions revision
             ON revision.artifact_id = assessment.provenance_artifact_id
          WHERE assessment.teacher_user_id = $1 AND assessment.client_id = $2
          GROUP BY assessment.id`,
        [FIXTURE.teacher, runKey('assessment')],
      );
      assert.equal(stored.rows.length, 1);
      assert.ok(stored.rows[0].provenance_artifact_id);
      assert.ok(stored.rows[0].revision_count >= 2);
    });
    if (questions === null) {
      markNotVerified('assessment persistence', 'Question generation failed.');
    }

    const lesson = await record('lesson plan generation and draft create/update', async () => {
      const response = await request('POST', '/api/ai/lesson-plan', {
        token: teacherToken,
        body: {
          topic: 'Synthetic classroom lesson',
          subject: 'Science',
          grade: '6',
          duration: 45,
          ...(resourceId ? { contentSource: 'library', resourceId } : {}),
          idempotencyKey: runKey('lesson-plan'),
          attemptIdempotencyKey: runKey('lesson-plan-attempt'),
        },
      });
      assertApiSuccess(response);
      assert.equal(typeof response.body.data, 'string');
      lessonGeneration = response.body.generation;
      const generation = generatedDraftMetadata(lessonGeneration);
      const document = {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: response.body.data }] }],
      };
      const create = await request('POST', '/api/teacher/lesson-drafts', {
        token: teacherToken,
        body: { title: 'Synthetic generated lesson', editorDocument: document, generation },
      });
      assertApiSuccess(create, 201);
      lessonDraftId = create.body.draft.id;
      assert.ok(create.body.draft.generation?.revisionId);

      const update = await request('PUT', `/api/teacher/lesson-drafts/${lessonDraftId}`, {
        token: teacherToken,
        body: {
          title: 'Synthetic edited lesson',
          editorDocument: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: `${response.body.data}\nUpdated synthetically.` }] }],
          },
          generation,
        },
      });
      assertApiSuccess(update);
      const stored = await client.query(
        `SELECT count(*)::int AS revisions,
                count(*) FILTER (WHERE relation.relation_type = 'copied_from')::int AS copied_relations
           FROM content_provenance_artifacts artifact
           JOIN content_items item ON item.artifact_id = artifact.id
           JOIN content_revisions revision ON revision.item_id = item.id
           LEFT JOIN content_revision_relations relation ON relation.derived_revision_id = revision.id
          WHERE artifact.target_kind = 'teacher_lesson_drafts' AND artifact.target_id = $1`,
        [lessonDraftId],
      );
      assert.ok(stored.rows[0].revisions >= 2);
    });
    if (lesson === null) markNotVerified('lesson plan draft persistence', 'Lesson plan generation failed.');

    await record('lesson material output and provenance', async () => {
      const response = await request('POST', '/api/ai', {
        token: teacherToken,
        body: {
          type: 'lesson-material',
          prompt: 'Create a short synthetic science learning material.',
          idempotencyKey: runKey('lesson-material'),
        },
      });
      assertApiSuccess(response);
      assert.equal(typeof response.body.data, 'string');
      materialRunId = response.body.generation.runId;
      assert.ok(response.body.generation.outputs[0].revisionId);
    });

    await record('slides output and provenance', async () => {
      const response = await request('POST', '/api/ai/slides', {
        token: teacherToken,
        body: {
          topic: 'Synthetic science lesson',
          subject: 'Science',
          grade: '6',
          slideCount: 3,
          idempotencyKey: runKey('slides'),
        },
      });
      assertApiSuccess(response);
      assert.ok(Array.isArray(response.body.data));
      slidesRunId = response.body.generation.runId;
      assert.ok(response.body.generation.outputs[0].revisionId);
    });

    const teacherChat = await record('teacher chat, history, replay/idempotency and owner isolation', async () => {
      const chatBody = {
        message: 'Explain this synthetic science topic.',
        subject: 'Science',
        explanationStyle: 'concise',
        idempotencyKey: runKey('chat-idempotency'),
      };
      const first = await request('POST', '/api/ai/chat', { token: teacherToken, body: chatBody });
      assertApiSuccess(first);
      teacherConversationId = first.body.data.conversationId;
      const firstMessageIds = [first.body.data.userMessageId, first.body.data.assistantMessageId];
      assert.ok(firstMessageIds.every(Boolean));

      const conversation = await request('GET', `/api/ai/conversations/${teacherConversationId}`, {
        token: teacherToken,
      });
      assertApiSuccess(conversation);
      assert.equal(conversation.body.data.conversation.messages.length, 2);

      const beforeReplay = await backend.send({ type: 'provider-mock-stats' });
      const replay = await request('POST', '/api/ai/chat', { token: teacherToken, body: chatBody });
      assertApiSuccess(replay);
      assert.equal(replay.body.data.conversationId, teacherConversationId);
      assert.equal(replay.body.data.userMessageId, firstMessageIds[0]);
      assert.equal(replay.body.data.assistantMessageId, firstMessageIds[1]);
      const afterReplay = await backend.send({ type: 'provider-mock-stats' });
      assert.equal(afterReplay.snapshot.totalCalls, beforeReplay.snapshot.totalCalls);
      const messageCount = await client.query(
        'SELECT count(*)::int AS count FROM ai_chat_messages WHERE conversation_id = $1',
        [teacherConversationId],
      );
      assert.equal(messageCount.rows[0].count, 2);

      const otherOwner = await request('GET', `/api/ai/conversations/${teacherConversationId}`, {
        token: studentToken,
      });
      assert.equal(otherOwner.status, 404);

      const deleted = await request('DELETE', `/api/ai/conversations/${teacherConversationId}`, {
        token: teacherToken,
      });
      assertApiSuccess(deleted);
      const inaccessible = await request('GET', `/api/ai/conversations/${teacherConversationId}`, {
        token: teacherToken,
      });
      assert.equal(inaccessible.status, 404);
      deletedConversationId = teacherConversationId;
    });

    await record('student application context and chat history', async () => {
      const response = await request('POST', '/api/ai/chat', {
        token: studentToken,
        body: {
          message: 'Give a short synthetic study tip.',
          subject: 'Science',
          explanationStyle: 'concise',
          idempotencyKey: runKey('student-chat'),
        },
      });
      assertApiSuccess(response);
      studentConversationId = response.body.data.conversationId;
      const history = await request('GET', `/api/ai/conversations/${studentConversationId}`, {
        token: studentToken,
      });
      assertApiSuccess(history);
      assert.equal(history.body.data.conversation.messages.length, 2);
      const otherOwner = await request('GET', `/api/ai/conversations/${studentConversationId}`, {
        token: teacherToken,
      });
      assert.equal(otherOwner.status, 404);
    });

    await record('legacy history continues with unknown_legacy lineage', async () => {
      const response = await request('POST', '/api/ai/chat', {
        token: teacherToken,
        body: {
          message: 'Continue this synthetic legacy conversation.',
          subject: 'Science',
          conversationId: legacyConversation.conversationId,
          idempotencyKey: runKey('legacy-conversation-continuation'),
        },
      });
      assertApiSuccess(response);
      legacyContinuationConversationId = response.body.data.conversationId;
      assert.equal(legacyContinuationConversationId, legacyConversation.conversationId);
      const resolution = await client.query(
        `SELECT resolution.source_kind, resolution.rights_snapshot,
                revision.provenance_status, input.input_kind
           FROM content_generation_runs run
           JOIN generation_source_resolutions resolution ON resolution.run_id = run.id
           LEFT JOIN content_revisions revision ON revision.id = resolution.source_revision_id
           LEFT JOIN generation_attempt_inputs input
             ON input.resolution_id = resolution.id AND input.attempt_id = resolution.attempt_id
          WHERE run.id = (
            SELECT candidate.id
              FROM content_generation_runs candidate
             WHERE candidate.endpoint = 'chat'
               AND candidate.actor_user_id = $1
               AND candidate.chat_conversation_id = $2
             ORDER BY candidate.created_at DESC
             LIMIT 1
          )
            AND input.input_kind = 'chat_history'`,
        [FIXTURE.teacher, legacyConversation.conversationId],
      );
      assert.ok(resolution.rows.some((row) => (
        row.source_kind === 'user_text'
         && row.rights_snapshot?.provenanceStatus === 'unknown_legacy'
      )));
    });

    if (resourceCreated) {
      await record('resource chat generation and replay blocked after rights revocation', async () => {
        resourceChatRequest = {
          message: 'Summarize only the synthetic approved resource.',
          subject: 'Science',
          contentSource: 'library',
          resourceId,
          idempotencyKey: resourceChatIdempotencyKey,
        };
        const generated = await request('POST', '/api/ai/chat', {
          token: teacherToken,
          body: resourceChatRequest,
        });
        assertApiSuccess(generated);
        const resourceConversationId = generated.body.data.conversationId;
        const runIdResult = await client.query(
          `SELECT id FROM content_generation_runs
            WHERE actor_user_id = $1 AND endpoint = 'chat' AND chat_conversation_id = $2
            ORDER BY created_at DESC LIMIT 1`,
          [FIXTURE.teacher, resourceConversationId],
        );
        assert.equal(runIdResult.rows.length, 1);
        const source = await client.query(
          `SELECT source_kind, resolution_status, resource_version_id
             FROM generation_source_resolutions
            WHERE run_id = $1 AND source_kind = 'library_resource'`,
          [runIdResult.rows[0].id],
        );
        assert.ok(source.rows.length >= 1);
        assert.ok(source.rows.every((row) => row.resolution_status === 'authorized'
           && row.resource_version_id));

        const update = await request('PUT', `/api/classes/${FIXTURE.class}/resources/${resourceId}`, {
          token: teacherToken,
          body: {
            academicYear: '2025-2026',
            semester: 'Kỳ 1',
            subject: 'Science',
            chapter: 'Synthetic Rights Chapter',
            lesson: 'Synthetic Rights Lesson',
            title: 'Synthetic AI rights test resource',
            content: 'Synthetic text for end-to-end rights testing only.',
            sourceType: 'self_authored',
            author: 'Synthetic Test Fixture',
            copyrightStatus: 'teacher_declared',
            accessScope: 'class',
            aiProcessingAllowed: false,
          },
        });
        assertApiSuccess(update);

        const beforeReplay = await backend.send({ type: 'provider-mock-stats' });
        const replay = await request('POST', '/api/ai/chat', {
          token: teacherToken,
          body: resourceChatRequest,
        });
        assert.equal(replay.status, 403, JSON.stringify(replay.body));
        const afterReplay = await backend.send({ type: 'provider-mock-stats' });
        assert.equal(afterReplay.snapshot.totalCalls, beforeReplay.snapshot.totalCalls);

        const fresh = await request('POST', '/api/ai/lesson-plan', {
          token: teacherToken,
          body: {
            topic: 'Synthetic revoked resource',
            subject: 'Science',
            grade: '6',
            contentSource: 'library',
            resourceId,
                idempotencyKey: runKey('revoked-fresh-generation'),
                attemptIdempotencyKey: runKey('revoked-fresh-attempt'),
          },
        });
        assert.equal(fresh.status, 403, JSON.stringify(fresh.body));
        const afterFresh = await backend.send({ type: 'provider-mock-stats' });
        assert.equal(afterFresh.snapshot.totalCalls, beforeReplay.snapshot.totalCalls);
        statsBeforeRevocation = beforeReplay.snapshot.totalCalls;
      });
    } else {
      markNotVerified('resource rights revocation and replay', 'Resource creation or teacher chat was not available.');
    }

    if (resourceCreated) {
      await record('assignment revocation endpoint and backend access enforcement', async () => {
        const response = await request(
          'DELETE',
          `/api/admin/schools/${FIXTURE.school}/assignments/${activeAssignmentId}`,
          { token: adminToken },
        );
        assertApiSuccess(response);
        const denied = await request('POST', '/api/ai/lesson-plan', {
          token: teacherToken,
          body: {
            topic: 'Synthetic assignment-revoked resource',
            subject: 'Science',
            grade: '6',
            contentSource: 'library',
            resourceId,
            idempotencyKey: runKey('assignment-revoked-generation'),
            attemptIdempotencyKey: runKey('assignment-revoked-attempt'),
          },
        });
        assert.equal(denied.status, 404, JSON.stringify(denied.body));
      });
    } else {
      markNotVerified('assignment revocation endpoint', 'Synthetic resource setup failed.');
    }

    const statsReply = await backend.send({ type: 'provider-mock-stats' });
    providerStats = statsReply.snapshot;
    await record('provider mock request accounting and fail-closed status', async () => {
      assert.equal(providerStats.active, true);
      assert.ok(providerStats.totalCalls > 0);
      assert.deepEqual(providerStats.blockedRequests, []);
      assert.equal(providerStats.providerNetworkFallbacks, 0);
      assert.ok(providerStats.requests.every((entry) => (
        ['sdk', 'fetch'].includes(entry.transport)
         && ['questions', 'lesson-plan', 'lesson-material', 'slides', 'chat'].includes(entry.requestType)
      )));
      for (const requestType of ['questions', 'lesson-plan', 'lesson-material', 'slides', 'chat']) {
        assert.ok(providerStats.counts[requestType] > 0, `No ${requestType} provider fixture was used.`);
      }
    });

    await record('PostgreSQL persistence, privacy metadata, lineage and lifecycle assertions', async () => {
      if (!deletedConversationId || !resourceId) {
        throw new Error('Required API scenario identifiers are missing.');
      }
      await assertDatabase(client, teacherToken, studentToken, adminToken, {
        deletedConversationId,
        resourceId,
        activeAssignmentId,
      });
      if (materialRunId) {
        const material = await client.query(
          `SELECT count(*)::int AS count
             FROM content_generation_outputs output
             JOIN content_generation_runs run ON run.id = output.run_id
            WHERE run.id = $1 AND output.output_payload ? 'data'`,
          [materialRunId],
        );
        assert.equal(material.rows[0].count, 1);
      }
      if (slidesRunId) {
        const slides = await client.query(
          `SELECT count(*)::int AS count
             FROM content_generation_outputs output
             JOIN content_generation_runs run ON run.id = output.run_id
            WHERE run.id = $1 AND output.output_payload ? 'data'`,
          [slidesRunId],
        );
        assert.equal(slides.rows[0].count, 1);
      }
      if (questionGeneration) assert.ok(questionGeneration.manifestHash);
      if (lessonGeneration) assert.ok(lessonGeneration.manifestHash);
      if (lessonDraftId) {
        const draft = await request('GET', `/api/teacher/lesson-drafts/${lessonDraftId}`, {
          token: teacherToken,
        });
        assertApiSuccess(draft);
        assert.ok(draft.body.draft.generation?.revisionId);
      }
      if (teacherConversationId  && studentConversationId) {
        assert.notEqual(teacherConversationId, studentConversationId);
      }
      if (legacyContinuationConversationId) {
        const legacyPreserved = await client.query(
          `SELECT provenance_status
             FROM content_revisions
            WHERE artifact_id = (
              SELECT provenance_artifact_id
                FROM ai_chat_messages WHERE id = $1
            )
            ORDER BY revision_no
            LIMIT 1`,
          [legacyConversation.messageId],
        );
        assert.equal(legacyPreserved.rows[0]?.provenance_status, 'unknown_legacy');
      }
    });

    await record('isolated DB and old-instance identity remain pinned', async () => {
      assert.equal(identity.database_name, 'eduflow_test');
      assert.equal(identity.database_user, 'eduflow_e2e');
      assert.equal(identity.server_port, 5432);
      assert.equal(containers.test.id, '855f5748887b3cc063efbf44c5e170dc473ccec18cf7eed67114974dd834a305');
      assert.equal(containers.old.id, 'fee3580c4adb0d51142a984c349bd0c762880eced114a750f165edcaa3270819');
      assert.ok(statsBeforeRevocation !== null);
    });
  } finally {
    try {
      await backend.send({ type: 'shutdown' });
      results.push({ name: 'backend graceful shutdown', status: 'PASS' });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Backend did not exit after graceful shutdown.')), 10_000);
        backend.child.once('exit', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(`Backend shutdown exited with code ${code}.`));
        });
      });
    } catch (error) {
      results.push({ name: 'backend graceful shutdown', status: 'FAIL', error: error.message });
    }
    await client.end();
  }

  const report = {
    target: {
      containerId: containers.test.id,
      database: identity.database_name,
      databaseUser: identity.database_user,
      serverPort: identity.server_port,
      oldContainerId: containers.old.id,
    },
    results,
    providerMock: providerStats,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (results.some((result) => result.status === 'FAIL' || result.status === 'NOT VERIFIED')) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`Stage 4E API E2E failed: ${error.stack || error.message}\n`);
  process.exitCode = 1;
});
