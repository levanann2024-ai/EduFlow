const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const {
  acknowledgeTeacherExamObjectCheck,
  parseObjectCheckPayload,
  parseObjectCropFailurePayload,
  getTeacherExamObjectEvidence,
  listTeacherExamObjectChecks,
  purgeExpiredExamObjectEvidence,
  recoverStaleExamObjectChecks,
  recordExamObjectCropFailure,
  submitExamObjectCheck,
  terminateTeacherExamSessionForPhoneAlert,
} = require('./examObjectCheck.service');

test('teacher acknowledgement marks only a completed PHONE event reviewed', async () => {
  const roomId = randomUUID();
  const sessionId = randomUUID();
  const eventId = randomUUID();
  const teacherId = randomUUID();
  const schoolId = randomUUID();
  const pool = {
    query: async (sql, values) => {
      assert.match(sql, /e\.classification = 'PHONE'/);
      assert.match(sql, /e\.processing_status = 'complete'/);
      assert.match(sql, /r\.teacher_user_id = \$4/);
      assert.deepEqual(values, [roomId, sessionId, eventId, teacherId, [schoolId]]);
      return { rows: [{ event_id: eventId }, { event_id: randomUUID() }] };
    },
  };
  const result = await acknowledgeTeacherExamObjectCheck(
    { role: 'lecturer', userId: teacherId, schoolIds: [schoolId] },
    roomId,
    sessionId,
    eventId,
    { getPool: () => pool },
  );

  assert.equal(result.eventIds[0], eventId);
  assert.equal(result.eventIds.length, 2);
});

test('teacher acknowledgement rejects events that are not a completed PHONE', async () => {
  const pool = { query: async () => ({ rows: [] }) };
  await assert.rejects(
    acknowledgeTeacherExamObjectCheck(
      { role: 'lecturer', userId: randomUUID(), schoolIds: [randomUUID()] },
      randomUUID(),
      randomUUID(),
      randomUUID(),
      { getPool: () => pool },
    ),
    { code: 'EXAM_OBJECT_CHECK_NOT_FOUND' },
  );
});

test('teacher can terminate a session only for the newest two pending PHONE classifications', async () => {
  const roomId = randomUUID();
  const sessionId = randomUUID();
  const eventId = randomUUID();
  const previousEventId = randomUUID();
  const teacherId = randomUUID();
  const schoolId = randomUUID();
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('SELECT s.status, s.termination_reason')) {
        return { rows: [{ status: 'in-progress', termination_reason: null }] };
      }
      if (sql.includes('SELECT event_id, classification, review_status')) {
        return {
          rows: [
            { event_id: eventId, classification: 'PHONE', review_status: 'PENDING_REVIEW' },
            { event_id: previousEventId, classification: 'PHONE', review_status: 'PENDING_REVIEW' },
          ],
        };
      }
      if (sql.includes('UPDATE teacher_exam_sessions')) {
        return { rows: [{ terminated_at: new Date('2025-01-02T03:04:05.000Z') }] };
      }
      return { rows: [] };
    },
    release() {
      calls.push({ sql: 'RELEASE' });
    },
  };
  const result = await terminateTeacherExamSessionForPhoneAlert(
    { role: 'lecturer', userId: teacherId, schoolIds: [schoolId] },
    roomId,
    sessionId,
    eventId,
    { getPool: () => ({ connect: async () => client }) },
  );

  assert.equal(result.status, 'terminated');
  assert.deepEqual(result.eventIds, [eventId, previousEventId]);
  assert.equal(result.terminatedAt, '2025-01-02T03:04:05.000Z');
  assert.deepEqual(calls[0], { sql: 'BEGIN', values: undefined });
  assert.ok(calls.some(({ sql, values }) => sql.includes('r.teacher_user_id = $3')
     && values[0] === roomId  && values[1] === sessionId  && values[2] === teacherId));
  assert.ok(calls.some(({ sql, values }) => sql.includes('UPDATE teacher_exam_object_checks')
     && values[1].join(',') === `${eventId},${previousEventId}`));
  assert.ok(calls.some(({ sql }) => sql.includes('DELETE FROM teacher_exam_mobile_upload_sessions')));
  assert.equal(calls[calls.length - 2].sql, 'COMMIT');
  assert.equal(calls[calls.length - 1].sql, 'RELEASE');
});

test('teacher termination rolls back when the PHONE alert is stale or no longer pending', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('SELECT s.status, s.termination_reason')) {
        return { rows: [{ status: 'in-progress', termination_reason: null }] };
      }
      if (sql.includes('SELECT event_id, classification, review_status')) {
        return {
          rows: [
            { event_id: randomUUID(), classification: 'CALCULATOR', review_status: 'PENDING_REVIEW' },
            { event_id: randomUUID(), classification: 'PHONE', review_status: 'PENDING_REVIEW' },
          ],
        };
      }
      return { rows: [] };
    },
    release() {
      calls.push('RELEASE');
    },
  };
  await assert.rejects(
    terminateTeacherExamSessionForPhoneAlert(
      { role: 'lecturer', userId: randomUUID(), schoolIds: [randomUUID()] },
      randomUUID(),
      randomUUID(),
      randomUUID(),
      { getPool: () => ({ connect: async () => client }) },
    ),
    { code: 'EXAM_PHONE_ALERT_NOT_PENDING' },
  );
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.some((sql) => typeof sql === 'string'  && sql.includes('UPDATE teacher_exam_sessions')));
  assert.equal(calls[calls.length - 1], 'RELEASE');
});

test('teacher object-check list includes nullable errorCode for the UI contract', async () => {
  const eventId = randomUUID();
  const row = {
    id: randomUUID(),
    event_id: eventId,
    detected_at: new Date(),
    detector_label: 'cell phone',
    detector_score: 0.95,
    bbox: { x: 1, y: 2, width: 30, height: 40 },
    duration_ms: 2000,
    detection_ms: 100,
    crop_ms: 5,
    gemini_ms: 900,
    classification: 'PHONE',
    confidence: 0.95,
    reason: 'A phone is visible.',
    review_status: 'PENDING_REVIEW',
    processing_status: 'complete',
    error_code: null,
    has_evidence: true,
    session_status: 'in-progress',
    created_at: new Date(),
  };
  const pool = {
    query: async (sql) => {
      assert.match(sql, /e\.error_code/);
      return { rows: [row] };
    },
  };
  const events = await listTeacherExamObjectChecks(
    { role: 'lecturer', userId: randomUUID(), schoolIds: [randomUUID()] },
    randomUUID(),
    randomUUID(),
    { getPool: () => pool },
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].eventId, eventId);
  assert.equal(events[0].errorCode, null);
});

test('teacher evidence lookup binds access parameters after room, session, and event IDs', async () => {
  const roomId = randomUUID();
  const sessionId = randomUUID();
  const eventId = randomUUID();
  const schoolId = randomUUID();
  const userId = randomUUID();
  const image = Buffer.from([0xff, 0xd8, 0xff]);
  const cases = [
    {
      auth: { role: 'lecturer', userId, schoolIds: [schoolId] },
      expectedAccessSql: 'r.teacher_user_id = $4 AND r.school_id = ANY($5::uuid[])',
      expectedValues: [roomId, sessionId, eventId, userId, [schoolId]],
    },
    {
      auth: { role: 'admin', adminScope: 'school', schoolIds: [schoolId] },
      expectedAccessSql: 'r.school_id = ANY($4::uuid[])',
      expectedValues: [roomId, sessionId, eventId, [schoolId]],
    },
    {
      auth: { role: 'admin', adminScope: 'system' },
      expectedAccessSql: 'AND TRUE',
      expectedValues: [roomId, sessionId, eventId],
    },
  ];

  for (const { auth, expectedAccessSql, expectedValues } of cases) {
    let evidenceQuery;
    const pool = {
      async query(sql, values) {
        if (sql.includes('SELECT id FROM teacher_exam_sessions WHERE id = ANY')) {
          return { rows: [] };
        }
        evidenceQuery = { sql, values };
        return {
          rows: [{
            id: randomUUID(),
            evidence: image,
            classification: 'PHONE',
            session_status: 'submitted',
          }],
        };
      },
    };

    const result = await getTeacherExamObjectEvidence(
      auth,
      roomId,
      sessionId,
      eventId,
      { getPool: () => pool },
    );

    assert.ok(evidenceQuery.sql.includes(expectedAccessSql));
    assert.deepEqual(evidenceQuery.values, expectedValues);
    assert.deepEqual(result.content, image);
  }
});

function validPayload(overrides = {}) {
  return {
    eventId: randomUUID(),
    detectedAt: new Date().toISOString(),
    detection: {
      label: 'cell phone',
      score: 0.8,
      bbox: {
        x: 20,
        y: 30,
        width: 30,
        height: 40,
        frameId: randomUUID(),
        detectionIndex: 2,
        frameDetectedCount: 3,
        frameQueuedCount: 3,
        queuedForCrop: true,
        frameWidth: 100,
        frameHeight: 100,
        coordinateSpace: 'pixels',
      },
      durationMs: 0,
      detectionMs: 14.2,
      cropMs: 2.4,
    },
    image: {
      mimeType: 'image/jpeg',
      base64: Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString('base64'),
    },
    ...overrides,
  };
}

test('object-check payload accepts pixel-coordinate JPEG detections for any COCO class', () => {
  const parsed = parseObjectCheckPayload(validPayload());

  assert.equal(parsed.detectorLabel, 'cell phone');
  assert.equal(parsed.detectorScore, 0.8);
  assert.equal(parsed.durationMs, 0);
  assert.deepEqual(parsed.bbox, {
    x: 20,
    y: 30,
    width: 30,
    height: 40,
    frameId: parsed.bbox.frameId,
    detectionIndex: 2,
    frameDetectedCount: 3,
    frameQueuedCount: 3,
    queuedForCrop: true,
    frameWidth: 100,
    frameHeight: 100,
    coordinateSpace: 'pixels',
  });
  assert.equal(parsed.detectionMs, 14.2);
  assert.equal(parsed.cropMs, 2.4);
  assert.equal(parsed.image.length, 4);
  assert.equal(parsed.bbox.detectionIndex, 2);
  assert.match(parsed.bbox.frameId, /^[0-9a-f-]{36}$/i);

  for (const [label, score] of [['book', 0.01], ['laptop', 0.4], ['cell phone', 0.01]]) {
    const lowConfidence = parseObjectCheckPayload(validPayload({
      detection: { ...validPayload().detection, label, score },
    }));
    assert.equal(lowConfidence.detectorLabel, label);
    assert.equal(lowConfidence.detectorScore, score);
  }
});

function createFakePool(options = {}) {
  const rows = new Map();
  const lockedSlots = new Set();
  let insertedCount = 0;
  let completionUpdateAttempts = 0;
  const pool = {
    rows,
    get insertedCount() {
      return insertedCount;
    },
    get completionUpdateAttempts() {
      return completionUpdateAttempts;
    },
    async connect() {
      return {
        async query(sql, values = []) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
          if (sql.includes('SELECT s.status, r.payload')) {
            return { rows: [{ status: 'in-progress', settings: { monitorObjectCheck: true } }] };
          }
          if (sql.includes('SELECT id, event_id, processing_status')) {
            const row = sql.includes('WHERE id = $1')
              ? [...rows.values()].find((item) => item.id === values[0])
              : rows.get(`${values[0]}:${values[1]}`);
            return { rows: row ? [{ ...row }] : [] };
          }
          if (sql.includes('INSERT INTO teacher_exam_object_checks')) {
            const [id, sessionId, , eventId] = values;
            const cropFailure = sql.includes('OBJECT_CHECK_CROP_FAILED');
            const row = {
              id,
              event_id: eventId,
              bbox: JSON.parse(values[7]),
              processing_status: cropFailure ? 'failed' : 'processing',
              classification: null,
              confidence: null,
              reason: cropFailure ? values[10] : null,
              review_status: cropFailure ? 'NOT_REQUIRED' : 'PENDING_REVIEW',
              error_code: cropFailure ? 'OBJECT_CHECK_CROP_FAILED' : null,
            };
            rows.set(`${sessionId}:${eventId}`, row);
            insertedCount += 1;
            return { rows: [{ ...row }] };
          }
          if (sql.includes('SELECT pg_try_advisory_lock')) {
            const slot = values[1];
            if (lockedSlots.has(slot)) return { rows: [{ locked: false }] };
            lockedSlots.add(slot);
            return { rows: [{ locked: true }] };
          }
          if (sql.includes("error_code = 'OBJECT_CHECK_PROCESSING_TIMEOUT'")) {
            return { rows: [] };
          }
          if (sql.includes("SET processing_status = 'failed'")) {
            const row = [...rows.values()].find((item) => item.id === values[0]);
            if (!row || row.processing_status !== 'processing') return { rows: [] };
            row.processing_status = 'failed';
            row.review_status = 'NOT_REQUIRED';
            row.error_code = values[1];
            return { rows: [{ ...row }] };
          }
          if (sql.includes("SET processing_status = 'complete'")) {
            completionUpdateAttempts += 1;
            if (options.failCompletionUpdates > 0) {
              options.failCompletionUpdates -= 1;
              throw new Error('simulated final-result database write failure');
            }
            const row = [...rows.values()].find((item) => item.id === values[0]);
            if (!row || row.processing_status !== 'processing') return { rows: [] };
            row.processing_status = 'complete';
            row.classification = values[1];
            row.confidence = values[2];
            row.reason = values[3];
            row.review_status = values[4];
            row.needsReview = values[5];
            row.evidenceParameter = values[6];
            row.evidence = values[5] ? values[6] : null;
            row.error_code = values[8];
            return { rows: [{ ...row }] };
          }
          if (sql.includes('pg_advisory_unlock')) {
            lockedSlots.delete(values[1]);
            return { rows: [{ pg_advisory_unlock: true }] };
          }
          if (sql.includes('SELECT status FROM teacher_exam_sessions')) {
            return { rows: [{ status: 'in-progress' }] };
          }
          throw new Error(`Unexpected SQL in object-check test fake: ${sql}`);
        },
        release() {},
      };
    },
  };
  return pool;
}

function studentAuth() {
  return { role: 'student', userId: randomUUID(), schoolIds: [randomUUID()] };
}

function validCropFailurePayload(overrides = {}) {
  return {
    eventId: randomUUID(),
    frameId: randomUUID(),
    detectionIndex: 0,
    frameDetectedCount: 1,
    frameQueuedCount: 0,
    wasQueued: false,
    detectedAt: new Date().toISOString(),
    label: 'cell phone',
    score: 0.02,
    bbox: [10, 10, 4, 4],
    frameWidth: 100,
    frameHeight: 80,
    durationMs: 0,
    detectionMs: 8,
    reason: 'bounding-box-too-small',
    ...overrides,
  };
}

test('crop failure payload retains frame/box identity and accepts missing/invalid coordinates', () => {
  const parsed = parseObjectCropFailurePayload(validCropFailurePayload());
  assert.equal(parsed.bbox.frameId, parsed.frameId);
  assert.equal(parsed.bbox.detectionIndex, 0);
  assert.equal(parsed.bbox.queuedForCrop, false);
  assert.deepEqual([parsed.bbox.x, parsed.bbox.y, parsed.bbox.width, parsed.bbox.height], [10, 10, 4, 4]);
  const noBox = parseObjectCropFailurePayload(validCropFailurePayload({ bbox: null }));
  assert.deepEqual([noBox.bbox.x, noBox.bbox.y, noBox.bbox.width, noBox.bbox.height], [null, null, null, null]);
  const queuedCrop = parseObjectCropFailurePayload(validCropFailurePayload({
    frameQueuedCount: 1,
    wasQueued: true,
  }));
  assert.equal(queuedCrop.bbox.queuedForCrop, true);
  assert.throws(
    () => parseObjectCropFailurePayload(validCropFailurePayload({ frameQueuedCount: 2 })),
    { code: 'EXAM_OBJECT_CROP_FAILURE_INVALID' },
  );
});

test('crop failure creates an idempotent teacher-visible event without evidence', async (t) => {
  const previousEnabled = process.env.EXAM_OBJECT_CHECK_ENABLED;
  process.env.EXAM_OBJECT_CHECK_ENABLED = 'true';
  t.after(() => {
    if (previousEnabled === undefined) delete process.env.EXAM_OBJECT_CHECK_ENABLED;
    else process.env.EXAM_OBJECT_CHECK_ENABLED = previousEnabled;
  });
  const pool = createFakePool();
  const sessionId = randomUUID();
  const auth = studentAuth();
  const payload = validCropFailurePayload();
  const first = await recordExamObjectCropFailure(auth, sessionId, payload, {
    getPool: () => pool,
  });
  const duplicate = await recordExamObjectCropFailure(auth, sessionId, payload, {
    getPool: () => pool,
  });
  const stored = pool.rows.get(`${sessionId}:${payload.eventId}`);

  assert.equal(first.duplicate, false);
  assert.equal(first.event.status, 'failed');
  assert.equal(first.event.errorCode, 'OBJECT_CHECK_CROP_FAILED');
  assert.equal(first.event.reason, payload.reason);
  assert.equal(stored.bbox.queuedForCrop, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(pool.insertedCount, 1);
  assert.equal('evidenceParameter' in stored, false);
});

test('submission is idempotent and preserves source frame/detection mapping', async (t) => {
  const previousEnabled = process.env.EXAM_OBJECT_CHECK_ENABLED;
  process.env.EXAM_OBJECT_CHECK_ENABLED = 'true';
  t.after(() => {
    if (previousEnabled === undefined) delete process.env.EXAM_OBJECT_CHECK_ENABLED;
    else process.env.EXAM_OBJECT_CHECK_ENABLED = previousEnabled;
  });
  const pool = createFakePool();
  let classificationCalls = 0;
  const payload = validPayload();
  const sessionId = randomUUID();
  const auth = studentAuth();

  const first = await submitExamObjectCheck(auth, sessionId, payload, {
    getPool: () => pool,
    classifyExamObject: async () => {
      classificationCalls += 1;
      return { classification: 'PHONE', confidence: 0.9, reason: 'Mobile phone', geminiMs: 2 };
    },
  });
  const duplicate = await submitExamObjectCheck(auth, sessionId, payload, {
    getPool: () => pool,
    classifyExamObject: async () => {
      classificationCalls += 1;
      return { classification: 'PHONE', confidence: 0.9, reason: 'Mobile phone', geminiMs: 2 };
    },
  });
  assert.equal(classificationCalls, 1);
  assert.equal(pool.insertedCount, 1);
  assert.equal(first.duplicate, false);
  assert.equal(first.event.status, 'complete');
  assert.equal(duplicate.duplicate, true);
  const saved = pool.rows.get(`${sessionId}:${payload.eventId}`);
  assert.equal(saved.bbox.frameId, payload.detection.bbox.frameId);
  assert.equal(saved.bbox.detectionIndex, payload.detection.bbox.detectionIndex);
});

test('backend object-check slots cap concurrent Gemini calls without losing events', async (t) => {
  const previousEnabled = process.env.EXAM_OBJECT_CHECK_ENABLED;
  process.env.EXAM_OBJECT_CHECK_ENABLED = 'true';
  t.after(() => {
    if (previousEnabled === undefined) delete process.env.EXAM_OBJECT_CHECK_ENABLED;
    else process.env.EXAM_OBJECT_CHECK_ENABLED = previousEnabled;
  });
  const pool = createFakePool();
  let active = 0;
  let peak = 0;
  const sessionId = randomUUID();
  const auth = studentAuth();
  const results = await Promise.all(Array.from({ length: 5 }, () => {
    const payload = validPayload();
    return submitExamObjectCheck(auth, sessionId, payload, {
      getPool: () => pool,
      classifyExamObject: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return { classification: 'OTHER', confidence: 0.8, reason: 'Other object', geminiMs: 20 };
      },
    });
  }));
  assert.equal(results.length, 5);
  assert.ok(results.every(({ event }) => event.status === 'complete'));
  assert.equal(pool.insertedCount, 5);
  assert.ok(peak <= 3);
});

test('backend queue timeout records a failed event without calling Gemini', async (t) => {
  const previousEnabled = process.env.EXAM_OBJECT_CHECK_ENABLED;
  process.env.EXAM_OBJECT_CHECK_ENABLED = 'true';
  t.after(() => {
    if (previousEnabled === undefined) delete process.env.EXAM_OBJECT_CHECK_ENABLED;
    else process.env.EXAM_OBJECT_CHECK_ENABLED = previousEnabled;
  });
  const pool = createFakePool();
  let classificationCalls = 0;
  const result = await submitExamObjectCheck(studentAuth(), randomUUID(), validPayload(), {
    getPool: () => pool,
    slotWaitMs: 0,
    classifyExamObject: async () => {
      classificationCalls += 1;
      return { classification: 'PHONE', confidence: 0.9, reason: 'Phone', geminiMs: 1 };
    },
  });
  assert.equal(result.event.status, 'failed');
  assert.equal(result.event.errorCode, 'EXAM_OBJECT_CONCURRENCY_LIMIT');
  assert.equal(result.event.reviewStatus, 'NOT_REQUIRED');
  assert.equal(classificationCalls, 0);
});

test('Gemini 429, 500, timeout, and invalid-output errors remain recorded as failures', async (t) => {
  const previousEnabled = process.env.EXAM_OBJECT_CHECK_ENABLED;
  process.env.EXAM_OBJECT_CHECK_ENABLED = 'true';
  t.after(() => {
    if (previousEnabled === undefined) delete process.env.EXAM_OBJECT_CHECK_ENABLED;
    else process.env.EXAM_OBJECT_CHECK_ENABLED = previousEnabled;
  });
  const cases = [
    ['GEMINI_RATE_LIMIT', 429],
    ['GEMINI_SERVICE_UNAVAILABLE', 503],
    ['GEMINI_TIMEOUT', 503],
    ['GEMINI_INVALID_RESPONSE', 502],
  ];
  for (const [code, status] of cases) {
    const error = Object.assign(new Error(code), { code, status });
    const result = await submitExamObjectCheck(studentAuth(), randomUUID(), validPayload(), {
      getPool: () => createFakePool(),
      classifyExamObject: async () => { throw error; },
    });
    assert.equal(result.event.status, 'failed');
    assert.equal(result.event.errorCode, code);
    assert.equal(result.event.reviewStatus, 'NOT_REQUIRED');
  }
});

test('stale processing recovery is atomic, idempotent, and does not overwrite completed events', async () => {
  const rows = [
    { id: 'expired', processing_status: 'processing', processing_deadline_at: 1, classification: null, confidence: null },
    { id: 'already-complete', processing_status: 'complete', processing_deadline_at: 1, classification: 'PHONE', confidence: 0.9 },
  ];
  const pool = {
    async query(sql) {
      assert.match(sql, /WHERE processing_status = 'processing'/);
      assert.match(sql, /processing_deadline_at <= now\(\)/);
      const expired = rows.filter((row) => (
        row.processing_status === 'processing'  && row.processing_deadline_at <= Date.now()
      ));
      for (const row of expired) {
        row.processing_status = 'failed';
        row.error_code = 'OBJECT_CHECK_PROCESSING_TIMEOUT';
      }
      return { rows: expired.map(({ id }) => ({ id })), rowCount: expired.length };
    },
  };

  const counts = await Promise.all([
    recoverStaleExamObjectChecks({ getPool: () => pool }),
    recoverStaleExamObjectChecks({ getPool: () => pool }),
  ]);

  assert.deepEqual(counts.sort(), [0, 1]);
  assert.equal(rows[0].processing_status, 'failed');
  assert.equal(rows[0].error_code, 'OBJECT_CHECK_PROCESSING_TIMEOUT');
  assert.equal(rows[0].classification, null);
  assert.equal(rows[1].processing_status, 'complete');
  assert.equal(rows[1].classification, 'PHONE');
});

test('failed final-result writes retry boundedly and leave recovery to expire the event', async (t) => {
  const previousEnabled = process.env.EXAM_OBJECT_CHECK_ENABLED;
  process.env.EXAM_OBJECT_CHECK_ENABLED = 'true';
  t.after(() => {
    if (previousEnabled === undefined) delete process.env.EXAM_OBJECT_CHECK_ENABLED;
    else process.env.EXAM_OBJECT_CHECK_ENABLED = previousEnabled;
  });
  const pool = createFakePool({ failCompletionUpdates: 2 });
  const payload = validPayload();

  await assert.rejects(
    submitExamObjectCheck(studentAuth(), randomUUID(), payload, {
      getPool: () => pool,
      delay: async () => {},
      classifyExamObject: async () => ({
        classification: 'PHONE',
        confidence: 0.99,
        reason: 'Fixture result',
        geminiMs: 1,
      }),
    }),
    /simulated final-result database write failure/,
  );

  const stored = [...pool.rows.values()][0];
  assert.equal(pool.completionUpdateAttempts, 2);
  assert.equal(stored.processing_status, 'processing');
  assert.equal(stored.classification, null);
  assert.equal(stored.evidence, undefined);
});

test('only PHONE and UNCERTAIN bind image evidence for database retention', async (t) => {
  const previousEnabled = process.env.EXAM_OBJECT_CHECK_ENABLED;
  process.env.EXAM_OBJECT_CHECK_ENABLED = 'true';
  t.after(() => {
    if (previousEnabled === undefined) delete process.env.EXAM_OBJECT_CHECK_ENABLED;
    else process.env.EXAM_OBJECT_CHECK_ENABLED = previousEnabled;
  });
  for (const classification of ['PHONE', 'UNCERTAIN', 'CALCULATOR', 'OTHER']) {
    const pool = createFakePool();
    const payload = validPayload();
    const sessionId = randomUUID();
    const result = await submitExamObjectCheck(studentAuth(), sessionId, payload, {
      getPool: () => pool,
      classifyExamObject: async () => ({
        classification,
        confidence: 0.9,
        reason: 'Fixture',
        geminiMs: 1,
      }),
    });
    const stored = pool.rows.get(`${sessionId}:${payload.eventId}`);
    assert.equal(result.event.status, 'complete');
    if (classification === 'PHONE' || classification === 'UNCERTAIN') {
      assert.ok(Buffer.isBuffer(stored.evidenceParameter));
      assert.ok(Buffer.isBuffer(stored.evidence));
    } else {
      assert.equal(stored.evidenceParameter, null);
      assert.equal(stored.evidence, null);
    }
  }
});

test('purges retained evidence five days after exam submission without deleting event metadata', async () => {
  const calls = [];
  const pool = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes('SELECT id FROM teacher_exam_sessions')) return { rows: [] };
      if (sql.includes('UPDATE teacher_exam_object_checks e')) {
        return { rowCount: 2, rows: [{ id: 'one' }, { id: 'two' }] };
      }
      throw new Error(`Unexpected SQL in retention test fake: ${sql}`);
    },
  };

  const deletedCount = await purgeExpiredExamObjectEvidence({ getPool: () => pool });
  const purge = calls.find(({ sql }) => sql.includes('UPDATE teacher_exam_object_checks e'));

  assert.equal(deletedCount, 2);
  assert.deepEqual(purge.values, [5]);
  assert.match(purge.sql, /s\.submitted_at <= now\(\) - make_interval\(days => \$1\)/);
  assert.match(purge.sql, /SET evidence = NULL, evidence_reference = NULL/);
  assert.doesNotMatch(purge.sql, /DELETE FROM teacher_exam_object_checks/i);
});

test('object-check payload rejects boxes outside the image and non-JPEG bytes', () => {
  assert.throws(
    () => parseObjectCheckPayload(validPayload({
      detection: {
        label: 'cell phone',
        score: 0.8,
        bbox: { ...validPayload().detection.bbox, x: 80, width: 30 },
        durationMs: 0,
        detectionMs: 1,
        cropMs: 1,
      },
    })),
    { code: 'EXAM_OBJECT_CHECK_INVALID' },
  );
  assert.throws(
    () => parseObjectCheckPayload(validPayload({
      image: { mimeType: 'image/jpeg', base64: Buffer.from('not-jpeg').toString('base64') },
    })),
    { code: 'EXAM_OBJECT_CHECK_INVALID_IMAGE' },
  );
});

test('public object-check response preserves the source event identifier', () => {
  const { publicEvent } = require('./examObjectCheck.service');
  const eventId = randomUUID();
  const event = publicEvent({
    id: randomUUID(),
    event_id: eventId,
    processing_status: 'complete',
    classification: 'OTHER',
    confidence: 0.92,
    reason: 'Identifiable object',
    review_status: 'NOT_REQUIRED',
    error_code: null,
  });

  assert.equal(event.eventId, eventId);
  assert.equal(event.classification, 'OTHER');
  assert.equal(event.reviewStatus, 'NOT_REQUIRED');
});
