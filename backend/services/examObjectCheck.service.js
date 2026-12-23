const { randomUUID } = require('node:crypto');
const { getPool } = require('../db/pool');
const { classifyExamObject } = require('./ai.service');

const WORKER_LOCK_NAMESPACE = 742032;
const WORKER_SLOTS = 3;
const MAX_SLOT_WAIT_MS = 45_000;
const PROCESSING_EVENT_TIMEOUT_MS = 90_000;
const FINAL_RESULT_PERSIST_ATTEMPTS = 2;
const EXAM_OBJECT_EVIDENCE_RETENTION_DAYS = 5;
const OTHER_EVIDENCE_TTL_MS = 10 * 60_000;
const OTHER_EVIDENCE_MAX_ITEMS = 100;
const MAX_IMAGE_BYTES = 500 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const transientOtherEvidence = new Map();

function objectCheckError(status, code, message, retryAfterSeconds) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (retryAfterSeconds !== undefined) error.retryAfterSeconds = retryAfterSeconds;
  return error;
}

function parseObjectCheckPayload(payload) {
  const detection = payload?.detection;
  const bbox = detection?.bbox;
  const imagePayload = payload?.image;
  const validScore = detection?.score === null
    || (typeof detection?.score === 'number'
       && Number.isFinite(detection.score)
       && detection.score >= 0
       && detection.score <= 1);
  const validBbox = bbox  && typeof bbox === 'object'  && !Array.isArray(bbox)
     && bbox.coordinateSpace === 'pixels'
     && ['x', 'y', 'width', 'height', 'frameWidth', 'frameHeight'].every((key) => (
      Number.isFinite(bbox[key])
    ))
     && typeof bbox.frameId === 'string'  && UUID_PATTERN.test(bbox.frameId)
     && Number.isInteger(bbox.detectionIndex)  && bbox.detectionIndex >= 0
     && Number.isInteger(bbox.frameDetectedCount)  && bbox.frameDetectedCount > 0
     && bbox.detectionIndex < bbox.frameDetectedCount
     && Number.isInteger(bbox.frameQueuedCount)  && bbox.frameQueuedCount > 0
     && bbox.frameQueuedCount <= bbox.frameDetectedCount
     && bbox.queuedForCrop === true
     && Number.isInteger(bbox.frameWidth)  && bbox.frameWidth > 0  && bbox.frameWidth <= 16_384
     && Number.isInteger(bbox.frameHeight)  && bbox.frameHeight > 0  && bbox.frameHeight <= 16_384
     && bbox.x >= 0  && bbox.y >= 0  && bbox.width > 0  && bbox.height > 0
     && bbox.x + bbox.width <= bbox.frameWidth
     && bbox.y + bbox.height <= bbox.frameHeight;
  const validMetric = (value) => Number.isFinite(value)  && value >= 0  && value <= 60_000;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || typeof payload.eventId !== 'string' || !UUID_PATTERN.test(payload.eventId)
    || typeof payload.detectedAt !== 'string'
    || !Number.isFinite(Date.parse(payload.detectedAt))
    || Date.parse(payload.detectedAt) > Date.now() + 5 * 60_000
    || Date.parse(payload.detectedAt) < Date.now() - 10 * 60_000
    || !detection || typeof detection !== 'object' || Array.isArray(detection)
    || typeof detection.label !== 'string' || detection.label.trim().length === 0 || detection.label.length > 80
    || !validScore || !Number.isInteger(detection.durationMs)
    || detection.durationMs < 0 || detection.durationMs > 36_000_000
    || !validBbox || !validMetric(detection.detectionMs) || !validMetric(detection.cropMs)
    || !imagePayload || typeof imagePayload !== 'object'
    || imagePayload.mimeType !== 'image/jpeg'
    || typeof imagePayload.base64 !== 'string') {
    throw objectCheckError(400, 'EXAM_OBJECT_CHECK_INVALID', 'Dữ liệu kiểm tra vật thể không hợp lệ.');
  }

  const base64 = imagePayload.base64;
  if (base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
    throw objectCheckError(400, 'EXAM_OBJECT_CHECK_INVALID_IMAGE', 'Ảnh evidence phải là JPEG hợp lệ và không vượt quá 500 KiB.');
  }
  const image = Buffer.from(base64, 'base64');
  if (image.length < 4 || image.length > MAX_IMAGE_BYTES
    || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff
    || image.toString('base64') !== base64) {
    throw objectCheckError(400, 'EXAM_OBJECT_CHECK_INVALID_IMAGE', 'Ảnh evidence phải là JPEG hợp lệ và không vượt quá 500 KiB.');
  }

  return {
    eventId: payload.eventId,
    detectedAt: new Date(payload.detectedAt),
    detectorLabel: detection.label.trim(),
    detectorScore: detection.score,
    bbox,
    durationMs: detection.durationMs,
    detectionMs: detection.detectionMs,
    cropMs: detection.cropMs,
    image,
  };
}

function parseObjectCropFailurePayload(payload) {
  const bbox = payload?.bbox;
  const validScore = payload?.score === null
    || (typeof payload?.score === 'number'
       && Number.isFinite(payload.score)
       && payload.score >= 0
       && payload.score <= 1);
  const validCoordinates = bbox === null
    || (Array.isArray(bbox)  && bbox.length === 4  && bbox.every((value) => (
      value === null || (typeof value === 'number'  && Number.isFinite(value))
    )));
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || typeof payload.eventId !== 'string' || !UUID_PATTERN.test(payload.eventId)
    || typeof payload.frameId !== 'string' || !UUID_PATTERN.test(payload.frameId)
    || !Number.isInteger(payload.detectionIndex) || payload.detectionIndex < 0
    || !Number.isInteger(payload.frameDetectedCount) || payload.frameDetectedCount < 1
    || payload.frameDetectedCount > 10_000 || payload.detectionIndex >= payload.frameDetectedCount
    || !Number.isInteger(payload.frameQueuedCount) || payload.frameQueuedCount < 0
    || payload.frameQueuedCount > payload.frameDetectedCount
    || typeof payload.wasQueued !== 'boolean'
    || (payload.wasQueued  && payload.frameQueuedCount === 0)
    || !Number.isInteger(payload.frameWidth) || payload.frameWidth < 1 || payload.frameWidth > 16_384
    || !Number.isInteger(payload.frameHeight) || payload.frameHeight < 1 || payload.frameHeight > 16_384
    || typeof payload.detectedAt !== 'string' || !Number.isFinite(Date.parse(payload.detectedAt))
    || Date.parse(payload.detectedAt) > Date.now() + 5 * 60_000
    || Date.parse(payload.detectedAt) < Date.now() - 10 * 60_000
    || typeof payload.label !== 'string' || payload.label.trim().length === 0 || payload.label.length > 80
    || !validScore || !Number.isInteger(payload.durationMs)
    || payload.durationMs < 0 || payload.durationMs > 36_000_000
    || !Number.isFinite(payload.detectionMs) || payload.detectionMs < 0 || payload.detectionMs > 60_000
    || typeof payload.reason !== 'string' || payload.reason.trim().length === 0 || payload.reason.length > 300
    || !validCoordinates) {
    throw objectCheckError(400, 'EXAM_OBJECT_CROP_FAILURE_INVALID', 'Dữ liệu ghi nhận crop failure không hợp lệ.');
  }
  const [x, y, width, height] = bbox ?? [null, null, null, null];
  return {
    eventId: payload.eventId,
    frameId: payload.frameId,
    detectionIndex: payload.detectionIndex,
    frameDetectedCount: payload.frameDetectedCount,
    frameQueuedCount: payload.frameQueuedCount,
    detectedAt: new Date(payload.detectedAt),
    detectorLabel: payload.label.trim(),
    detectorScore: payload.score,
    bbox: {
      x,
      y,
      width,
      height,
      frameWidth: payload.frameWidth,
      frameHeight: payload.frameHeight,
      coordinateSpace: 'pixels',
      frameId: payload.frameId,
      detectionIndex: payload.detectionIndex,
      frameDetectedCount: payload.frameDetectedCount,
      frameQueuedCount: payload.frameQueuedCount,
      queuedForCrop: payload.wasQueued,
    },
    durationMs: payload.durationMs,
    detectionMs: payload.detectionMs,
    reason: payload.reason.trim(),
  };
}

function isExamObjectCheckEnabled() {
  return process.env.EXAM_OBJECT_CHECK_ENABLED === 'true';
}

async function getObjectCheckRow(client, id) {
  const result = await client.query(
    `SELECT id, event_id, processing_status, classification, confidence, reason, review_status, error_code
       FROM teacher_exam_object_checks
      WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

async function markObjectCheckFailed(client, id, errorCode) {
  const result = await client.query(
    `UPDATE teacher_exam_object_checks
        SET processing_status = 'failed',
            review_status = 'NOT_REQUIRED',
            error_code = $2,
            updated_at = now()
      WHERE id = $1 AND processing_status = 'processing'
      RETURNING id, event_id, processing_status, classification, confidence, reason, review_status, error_code`,
    [id, errorCode],
  );
  return result.rows[0] ?? getObjectCheckRow(client, id);
}

async function persistObjectCheckResult(client, id, result, dependencies = {}) {
  const needsReview = result.classification === 'PHONE' || result.classification === 'UNCERTAIN';
  let lastError;
  for (let attempt = 0; attempt < FINAL_RESULT_PERSIST_ATTEMPTS; attempt += 1) {
    try {
      const saved = await client.query(
        `UPDATE teacher_exam_object_checks
            SET processing_status = 'complete',
                classification = $2,
                confidence = $3,
                reason = $4,
                review_status = $5,
                evidence = CASE WHEN $6 THEN $7::bytea ELSE NULL END,
                evidence_reference = CASE WHEN $6 THEN id ELSE NULL END,
                gemini_ms = $8,
                error_code = $9,
                updated_at = now()
          WHERE id = $1
            AND processing_status = 'processing'
            AND processing_deadline_at > now()
          RETURNING id, event_id, processing_status, classification, confidence, reason, review_status, error_code`,
        [
          id,
          result.classification,
          result.confidence,
          result.reason,
          needsReview ? 'PENDING_REVIEW' : 'NOT_REQUIRED',
          needsReview,
          needsReview ? dependencies.image : null,
          result.geminiMs,
          dependencies.errorCode ?? null,
        ],
      );
      if (saved.rows[0]) return saved.rows[0];

      const timedOut = await client.query(
        `UPDATE teacher_exam_object_checks
            SET processing_status = 'failed',
                error_code = 'OBJECT_CHECK_PROCESSING_TIMEOUT',
                review_status = 'NOT_REQUIRED',
                updated_at = now()
          WHERE id = $1
            AND processing_status = 'processing'
            AND processing_deadline_at <= now()
          RETURNING id, event_id, processing_status, classification, confidence, reason, review_status, error_code`,
        [id],
      );
      if (timedOut.rows[0]) return timedOut.rows[0];

      const existing = await getObjectCheckRow(client, id);
      if (existing  && existing.processing_status !== 'processing') return existing;
      throw new Error('Object-check result was not persisted before its processing deadline.');
    } catch (error) {
      lastError = error;
      if (attempt + 1 < FINAL_RESULT_PERSIST_ATTEMPTS) {
        await (dependencies.delay ?? delay)(100);
      }
    }
  }
  throw lastError;
}

async function recoverStaleExamObjectChecks(dependencies = {}) {
  const pool = (dependencies.getPool ?? getPool)();
  const result = await pool.query(
    `UPDATE teacher_exam_object_checks
        SET processing_status = 'failed',
            error_code = 'OBJECT_CHECK_PROCESSING_TIMEOUT',
            review_status = 'NOT_REQUIRED',
            updated_at = now()
      WHERE processing_status = 'processing'
        AND processing_deadline_at <= now()
      RETURNING id`,
  );
  return result.rowCount;
}

async function submitExamObjectCheck(auth, sessionId, payload, dependencies = {}) {
  if (auth.role !== 'student') {
    throw objectCheckError(403, 'SCHOOL_ROLE_FORBIDDEN', 'Chỉ học sinh được gửi sự kiện phòng thi.');
  }
  if (!isExamObjectCheckEnabled()) {
    throw objectCheckError(503, 'EXAM_OBJECT_CHECK_DISABLED', 'Tính năng kiểm tra vật thể hiện chưa được bật.');
  }
  const input = parseObjectCheckPayload(payload);
  const pool = (dependencies.getPool ?? getPool)();
  const classify = dependencies.classifyExamObject ?? classifyExamObject;
  const client = await pool.connect();
  let transactionStarted = false;
  let slot = null;
  let jobId = null;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const sessionResult = await client.query(
      `SELECT s.status, r.payload->'settings' AS settings
         FROM teacher_exam_sessions s
         JOIN teacher_exam_rooms r ON r.id = s.room_id
         JOIN schools sc ON sc.id = r.school_id AND sc.status = 'active'
         JOIN school_memberships sm
           ON sm.school_id = r.school_id AND sm.user_id = s.student_user_id AND sm.status = 'active'
        WHERE s.id = $1 AND s.student_user_id = $2
          AND r.school_id = ANY($3::uuid[])
        FOR UPDATE OF s`,
      [sessionId, auth.userId, auth.schoolIds],
    );
    const session = sessionResult.rows[0];
    if (!session) {
      throw objectCheckError(404, 'SCHOOL_EXAM_SESSION_NOT_FOUND', 'Không tìm thấy phiên thi trong tài khoản hiện tại.');
    }
    if (session.status !== 'in-progress') {
      throw objectCheckError(409, 'SCHOOL_EXAM_SESSION_NOT_ACTIVE', 'Phiên thi không còn hoạt động.');
    }
    if (session.settings?.monitorObjectCheck !== true) {
      throw objectCheckError(403, 'SCHOOL_EXAM_MONITORING_DISABLED', 'Kiểm tra vật thể không được bật cho phòng thi.');
    }

    const duplicateResult = await client.query(
      `SELECT id, event_id, processing_status, classification, confidence, reason, review_status, error_code
         FROM teacher_exam_object_checks
        WHERE session_id = $1 AND event_id = $2`,
      [sessionId, input.eventId],
    );
    if (duplicateResult.rows[0]) {
      await client.query('COMMIT');
      transactionStarted = false;
      return { duplicate: true, event: publicEvent(duplicateResult.rows[0]) };
    }

    const inserted = await client.query(
      `INSERT INTO teacher_exam_object_checks
         (id, session_id, student_user_id, event_id, detected_at, detector_label,
          detector_score, bbox, duration_ms, detection_ms, crop_ms,
          processing_started_at, processing_deadline_at, processing_status)
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11,
         clock_timestamp(), clock_timestamp() + interval '90 seconds', 'processing'
       )
       RETURNING id, event_id, processing_status, classification, confidence, reason, review_status, error_code`,
      [
        randomUUID(),
        sessionId,
        auth.userId,
        input.eventId,
        input.detectedAt,
        input.detectorLabel,
        input.detectorScore,
        JSON.stringify(input.bbox),
        input.durationMs,
        input.detectionMs,
        input.cropMs,
      ],
    );
    jobId = inserted.rows[0].id;
    await client.query('COMMIT');
    transactionStarted = false;

    try {
      try {
        slot = await acquireObjectCheckSlot(client, dependencies.slotWaitMs);
        if (slot === null) {
          throw objectCheckError(503, 'EXAM_OBJECT_CONCURRENCY_LIMIT', 'Các lượt phân tích đang bận; box đã được ghi nhận nhưng chưa phân loại.');
        }
      } catch (error) {
        const errorCode = typeof error.code === 'string' ? error.code.slice(0, 80) : 'GEMINI_REQUEST_FAILED';
        const failed = await markObjectCheckFailed(client, jobId, errorCode);
        return { duplicate: false, event: publicEvent(failed) };
      }

      let result;
      try {
        result = await classify(input.image, 'image/jpeg');
      } catch (error) {
        const errorCode = typeof error.code === 'string' ? error.code.slice(0, 80) : 'GEMINI_REQUEST_FAILED';
        const failed = await markObjectCheckFailed(client, jobId, errorCode);
        return { duplicate: false, event: publicEvent(failed) };
      }

      let previewErrorCode = null;
      if (result.classification === 'OTHER') {
        try {
          const sessionStatus = await client.query(
            'SELECT status FROM teacher_exam_sessions WHERE id = $1',
            [sessionId],
          );
          if (sessionStatus.rows[0]?.status === 'in-progress') {
            cacheOtherEvidence(sessionId, input.eventId, input.image);
          }
        } catch (error) {
          previewErrorCode = 'OTHER_PREVIEW_UNAVAILABLE';
          console.error('Temporary OTHER preview unavailable.', {
            code: typeof error.code === 'string' ? error.code : 'DATABASE_ERROR',
          });
        }
      }

      try {
        const completed = await persistObjectCheckResult(client, jobId, result, {
          image: input.image,
          errorCode: previewErrorCode,
          delay: dependencies.delay,
        });
        return { duplicate: false, event: publicEvent(completed) };
      } catch (error) {
        console.error('Object-check Gemini result could not be persisted; recovery will expire the event.', {
          eventId: input.eventId,
          code: typeof error.code === 'string' ? error.code : 'OBJECT_CHECK_RESULT_PERSIST_FAILED',
        });
        throw error;
      }
    } finally {
      if (slot !== null) {
        await client.query('SELECT pg_advisory_unlock($1, $2)', [WORKER_LOCK_NAMESPACE, slot]);
      }
    }
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Không thể rollback giao dịch object check.', rollbackError);
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

function publicEvent(row) {
  return {
    id: row.id,
    eventId: row.event_id ?? row.eventId ?? null,
    status: row.processing_status,
    classification: row.classification ?? null,
    confidence: row.confidence === null ? null : Number(row.confidence),
    reason: row.reason ?? null,
    reviewStatus: row.review_status,
    errorCode: row.error_code ?? null,
    ...(row.session_status ? { sessionStatus: row.session_status } : {}),
  };
}

async function recordExamObjectCropFailure(auth, sessionId, payload, dependencies = {}) {
  if (auth.role !== 'student') {
    throw objectCheckError(403, 'SCHOOL_ROLE_FORBIDDEN', 'Chỉ học sinh được gửi sự kiện phòng thi.');
  }
  if (!isExamObjectCheckEnabled()) {
    throw objectCheckError(503, 'EXAM_OBJECT_CHECK_DISABLED', 'Tính năng kiểm tra vật thể hiện chưa được bật.');
  }
  const input = parseObjectCropFailurePayload(payload);
  const pool = (dependencies.getPool ?? getPool)();
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const sessionResult = await client.query(
      `SELECT s.status, r.payload->'settings' AS settings
         FROM teacher_exam_sessions s
         JOIN teacher_exam_rooms r ON r.id = s.room_id
         JOIN schools sc ON sc.id = r.school_id AND sc.status = 'active'
         JOIN school_memberships sm
           ON sm.school_id = r.school_id AND sm.user_id = s.student_user_id AND sm.status = 'active'
        WHERE s.id = $1 AND s.student_user_id = $2
          AND r.school_id = ANY($3::uuid[])
        FOR UPDATE OF s`,
      [sessionId, auth.userId, auth.schoolIds],
    );
    const session = sessionResult.rows[0];
    if (!session) {
      throw objectCheckError(404, 'SCHOOL_EXAM_SESSION_NOT_FOUND', 'Không tìm thấy phiên thi trong tài khoản hiện tại.');
    }
    if (session.status !== 'in-progress') {
      throw objectCheckError(409, 'SCHOOL_EXAM_SESSION_NOT_ACTIVE', 'Phiên thi không còn hoạt động.');
    }
    if (session.settings?.monitorObjectCheck !== true) {
      throw objectCheckError(403, 'SCHOOL_EXAM_MONITORING_DISABLED', 'Kiểm tra vật thể không được bật cho phòng thi.');
    }

    const duplicateResult = await client.query(
      `SELECT id, event_id, processing_status, classification, confidence, reason, review_status, error_code
         FROM teacher_exam_object_checks
        WHERE session_id = $1 AND event_id = $2`,
      [sessionId, input.eventId],
    );
    if (duplicateResult.rows[0]) {
      await client.query('COMMIT');
      transactionStarted = false;
      return { duplicate: true, event: publicEvent(duplicateResult.rows[0]) };
    }

    const inserted = await client.query(
      `INSERT INTO teacher_exam_object_checks
         (id, session_id, student_user_id, event_id, detected_at, detector_label,
          detector_score, bbox, duration_ms, detection_ms, processing_status,
          classification, confidence, reason, review_status, error_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10,
               'failed', NULL, NULL, $11, 'NOT_REQUIRED', 'OBJECT_CHECK_CROP_FAILED')
       RETURNING id, event_id, processing_status, classification, confidence, reason, review_status, error_code`,
      [
        randomUUID(),
        sessionId,
        auth.userId,
        input.eventId,
        input.detectedAt,
        input.detectorLabel,
        input.detectorScore,
        JSON.stringify(input.bbox),
        input.durationMs,
        input.detectionMs,
        input.reason,
      ],
    );
    await client.query('COMMIT');
    transactionStarted = false;
    return { duplicate: false, event: publicEvent(inserted.rows[0]) };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Không thể rollback crop failure event.', rollbackError);
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

async function getStudentExamObjectCheck(auth, sessionId, eventId) {
  if (auth.role !== 'student') {
    throw objectCheckError(403, 'SCHOOL_ROLE_FORBIDDEN', 'Chỉ học sinh được xem trạng thái sự kiện của mình.');
  }
  const result = await getPool().query(
    `SELECT e.id, e.event_id, e.processing_status, e.classification, e.confidence,
            e.reason, e.review_status, e.error_code, s.status AS session_status
       FROM teacher_exam_object_checks e
       JOIN teacher_exam_sessions s ON s.id = e.session_id
       JOIN teacher_exam_rooms r ON r.id = s.room_id
       JOIN schools sc ON sc.id = r.school_id AND sc.status = 'active'
      WHERE s.id = $1 AND e.event_id = $2 AND s.student_user_id = $3
        AND r.school_id = ANY($4::uuid[])`,
    [sessionId, eventId, auth.userId, auth.schoolIds],
  );
  if (!result.rows[0]) {
    throw objectCheckError(404, 'EXAM_OBJECT_CHECK_NOT_FOUND', 'Không tìm thấy sự kiện kiểm tra vật thể.');
  }
  return publicEvent(result.rows[0]);
}

function teacherAccessPredicate(auth, roomAlias = 'r', firstParameter = 3) {
  if (auth.role === 'lecturer') {
    return {
      sql: `${roomAlias}.teacher_user_id = $${firstParameter} AND ${roomAlias}.school_id = ANY($${firstParameter + 1}::uuid[])`,
      values: [auth.userId, auth.schoolIds],
    };
  }
  if (auth.role === 'admin'  && auth.adminScope === 'system') {
    return { sql: 'TRUE', values: [] };
  }
  if (auth.role === 'admin') {
    return {
      sql: `${roomAlias}.school_id = ANY($${firstParameter}::uuid[])`,
      values: [auth.schoolIds],
    };
  }
  throw objectCheckError(403, 'SCHOOL_ROLE_FORBIDDEN', 'Không có quyền xem sự kiện phòng thi.');
}

async function listTeacherExamObjectChecks(auth, roomId, sessionId, dependencies = {}) {
  const access = teacherAccessPredicate(auth);
  await pruneTransientOtherEvidence();
  const pool = (dependencies.getPool ?? getPool)();
  const result = await pool.query(
    `SELECT e.id, e.event_id, e.detected_at, e.detector_label, e.detector_score,
            e.bbox, e.duration_ms, e.detection_ms, e.crop_ms, e.gemini_ms,
            e.classification, e.confidence, e.reason,
            e.review_status, e.processing_status, e.error_code,
            e.evidence IS NOT NULL AS has_evidence,
            s.status AS session_status, e.created_at
       FROM teacher_exam_object_checks e
       JOIN teacher_exam_sessions s ON s.id = e.session_id
       JOIN teacher_exam_rooms r ON r.id = s.room_id
       JOIN schools sc ON sc.id = r.school_id AND sc.status = 'active'
      WHERE r.id = $1 AND s.id = $2 AND ${access.sql}
      ORDER BY e.created_at DESC`,
    [roomId, sessionId, ...access.values],
  );
  return result.rows.map((row) => ({
    id: row.id,
    eventId: row.event_id,
    detectedAt: row.detected_at.toISOString(),
    detectorLabel: row.detector_label,
    detectorScore: row.detector_score === null ? null : Number(row.detector_score),
    bbox: row.bbox,
    durationMs: row.duration_ms,
    detectionMs: row.detection_ms === null ? null : Number(row.detection_ms),
    cropMs: row.crop_ms === null ? null : Number(row.crop_ms),
    geminiMs: row.gemini_ms === null ? null : Number(row.gemini_ms),
    classification: row.classification,
    confidence: row.confidence === null ? null : Number(row.confidence),
    reason: row.reason,
    reviewStatus: row.review_status,
    status: row.processing_status,
    hasEvidence: row.has_evidence || (
      row.classification === 'OTHER'
       && row.session_status === 'in-progress'
       && transientOtherEvidence.has(transientEvidenceKey(sessionId, row.event_id))
    ),
    errorCode: row.error_code ?? null,
    createdAt: row.created_at.toISOString(),
  }));
}

async function acknowledgeTeacherExamObjectCheck(auth, roomId, sessionId, eventId, dependencies = {}) {
  const access = teacherAccessPredicate(auth, 'r', 4);
  const result = await (dependencies.getPool ?? getPool)().query(
    `WITH authorized_trigger AS (
       SELECT e.session_id
         FROM teacher_exam_object_checks e
         JOIN teacher_exam_sessions s ON s.id = e.session_id
         JOIN teacher_exam_rooms r ON r.id = s.room_id
         JOIN schools sc ON sc.id = r.school_id AND sc.status = 'active'
        WHERE r.id = $1 AND s.id = $2 AND e.event_id = $3
          AND e.processing_status = 'complete' AND e.classification = 'PHONE'
          AND e.review_status IN ('PENDING_REVIEW', 'REVIEWED')
          AND ${access.sql}
     ),
     updated AS (
       UPDATE teacher_exam_object_checks e
          SET review_status = 'REVIEWED', updated_at = now()
         FROM authorized_trigger t
        WHERE e.session_id = t.session_id
          AND e.processing_status = 'complete' AND e.classification = 'PHONE'
          AND e.review_status = 'PENDING_REVIEW'
       RETURNING e.event_id
     )
     SELECT event_id FROM updated
     UNION
     SELECT e.event_id
       FROM teacher_exam_object_checks e
       JOIN authorized_trigger t ON t.session_id = e.session_id
      WHERE e.processing_status = 'complete' AND e.classification = 'PHONE'
        AND e.review_status = 'REVIEWED'`,
    [roomId, sessionId, eventId, ...access.values],
  );
  const eventIds = result.rows.map((row) => row.event_id);
  if (!eventIds.includes(eventId)) {
    throw objectCheckError(404, 'EXAM_OBJECT_CHECK_NOT_FOUND', 'Không tìm thấy cảnh báo PHONE cần xác nhận.');
  }
  return { eventIds };
}

async function terminateTeacherExamSessionForPhoneAlert(auth, roomId, sessionId, eventId, dependencies = {}) {
  const access = teacherAccessPredicate(auth, 'r', 3);
  const client = await (dependencies.getPool ?? getPool)().connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const sessionResult = await client.query(
      `SELECT s.status, s.termination_reason
         FROM teacher_exam_sessions s
         JOIN teacher_exam_rooms r ON r.id = s.room_id
         JOIN schools sc ON sc.id = r.school_id AND sc.status = 'active'
        WHERE r.id = $1 AND s.id = $2 AND ${access.sql}
        FOR UPDATE OF s`,
      [roomId, sessionId, ...access.values],
    );
    const session = sessionResult.rows[0];
    if (!session) {
      throw objectCheckError(404, 'EXAM_SESSION_NOT_FOUND', 'Không tìm thấy phiên thi trong phòng được phép quản lý.');
    }
    if (session.status === 'terminated'  && session.termination_reason === 'PHONE_REVIEW_REJECTED') {
      await client.query('COMMIT');
      transactionStarted = false;
      return { status: 'terminated', eventIds: [] };
    }
    if (!['in-progress', 'review'].includes(session.status)) {
      throw objectCheckError(409, 'EXAM_SESSION_TERMINATION_UNAVAILABLE', 'Phiên thi không còn ở trạng thái có thể kết thúc.');
    }

    const recentPhoneEvents = await client.query(
      `SELECT event_id, classification, review_status
         FROM teacher_exam_object_checks
        WHERE session_id = $1 AND processing_status = 'complete' AND classification IS NOT NULL
        ORDER BY detected_at DESC, created_at DESC
        LIMIT 2
        FOR UPDATE`,
      [sessionId],
    );
    const events = recentPhoneEvents.rows;
    if (events.length !== 2
      || events[0].event_id !== eventId
      || events.some((event) => event.classification !== 'PHONE' || event.review_status !== 'PENDING_REVIEW')) {
      throw objectCheckError(409, 'EXAM_PHONE_ALERT_NOT_PENDING', 'Cảnh báo PHONE liên tiếp không còn chờ xử lý.');
    }
    const eventIds = events.map((event) => event.event_id);

    const terminated = await client.query(
      `UPDATE teacher_exam_sessions
          SET status = 'terminated',
              terminated_at = now(),
              terminated_by = $2,
              termination_reason = 'PHONE_REVIEW_REJECTED',
              last_activity_at = now()
        WHERE id = $1 AND status IN ('in-progress', 'review')
        RETURNING terminated_at`,
      [sessionId, auth.userId],
    );
    if (!terminated.rows[0]) {
      throw objectCheckError(409, 'EXAM_SESSION_TERMINATION_UNAVAILABLE', 'Phiên thi vừa thay đổi trạng thái và chưa được kết thúc.');
    }
    await client.query(
      `UPDATE teacher_exam_object_checks
          SET review_status = 'REVIEWED', updated_at = now()
        WHERE session_id = $1 AND event_id = ANY($2::uuid[])
          AND review_status = 'PENDING_REVIEW'`,
      [sessionId, eventIds],
    );
    await client.query(
      'DELETE FROM teacher_exam_mobile_upload_sessions WHERE session_id = $1',
      [sessionId],
    );
    await client.query('COMMIT');
    transactionStarted = false;
    return { status: 'terminated', eventIds, terminatedAt: terminated.rows[0].terminated_at.toISOString() };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Không thể hoàn tác thao tác kết thúc phiên thi.', rollbackError);
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

async function getTeacherExamObjectEvidence(auth, roomId, sessionId, eventId, dependencies = {}) {
  const access = teacherAccessPredicate(auth, 'r', 4);
  const poolProvider = dependencies.getPool ?? getPool;
  await pruneTransientOtherEvidence(poolProvider);
  const result = await poolProvider().query(
    `SELECT e.id, e.evidence, e.classification, s.status AS session_status
       FROM teacher_exam_object_checks e
       JOIN teacher_exam_sessions s ON s.id = e.session_id
       JOIN teacher_exam_rooms r ON r.id = s.room_id
       JOIN schools sc ON sc.id = r.school_id AND sc.status = 'active'
      WHERE r.id = $1 AND s.id = $2 AND e.event_id = $3
        AND (e.evidence IS NOT NULL OR e.classification = 'OTHER') AND ${access.sql}`,
    [roomId, sessionId, eventId, ...access.values],
  );
  if (!result.rows[0]) {
    throw objectCheckError(404, 'EXAM_OBJECT_EVIDENCE_NOT_FOUND', 'Không tìm thấy evidence còn hạn trong phiên thi.');
  }
  if (result.rows[0].evidence) {
    return { name: `${result.rows[0].id}.jpg`, content: result.rows[0].evidence };
  }
  const cached = result.rows[0].session_status === 'in-progress'
    ? transientOtherEvidence.get(transientEvidenceKey(sessionId, eventId))
    : null;
  if (!cached || cached.expiresAt <= Date.now()) {
    throw objectCheckError(404, 'EXAM_OBJECT_EVIDENCE_NOT_FOUND', 'Ảnh OTHER chỉ có sẵn tạm thời trong phiên thi.');
  }
  return { name: `${result.rows[0].id}.jpg`, content: cached.image };
}

async function purgeExpiredExamObjectEvidence(dependencies = {}) {
  const poolProvider = dependencies.getPool ?? getPool;
  await pruneTransientOtherEvidence(poolProvider);
  const result = await poolProvider().query(
    `UPDATE teacher_exam_object_checks e
        SET evidence = NULL, evidence_reference = NULL, updated_at = now()
       FROM teacher_exam_sessions s
      WHERE e.session_id = s.id
        AND e.evidence IS NOT NULL
        AND s.status = 'submitted'
        AND s.submitted_at <= now() - make_interval(days => $1)
     RETURNING e.id`,
    [EXAM_OBJECT_EVIDENCE_RETENTION_DAYS],
  );
  return result.rowCount;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function transientEvidenceKey(sessionId, eventId) {
  return `${sessionId}:${eventId}`;
}

function cacheOtherEvidence(sessionId, eventId, image) {
  const now = Date.now();
  for (const [key, value] of transientOtherEvidence) {
    if (value.expiresAt <= now) transientOtherEvidence.delete(key);
  }
  while (transientOtherEvidence.size >= OTHER_EVIDENCE_MAX_ITEMS) {
    const oldestKey = transientOtherEvidence.keys().next().value;
    if (!oldestKey) break;
    transientOtherEvidence.delete(oldestKey);
  }
  transientOtherEvidence.set(transientEvidenceKey(sessionId, eventId), {
    image,
    expiresAt: now + OTHER_EVIDENCE_TTL_MS,
  });
}

async function pruneTransientOtherEvidence(poolProvider = getPool) {
  const now = Date.now();
  for (const [key, value] of transientOtherEvidence) {
    if (value.expiresAt <= now) transientOtherEvidence.delete(key);
  }
  if (transientOtherEvidence.size === 0) return;

  const sessionIds = [...new Set(
    [...transientOtherEvidence.keys()].map((key) => key.slice(0, key.indexOf(':'))),
  )];
  const activeSessions = await poolProvider().query(
    "SELECT id FROM teacher_exam_sessions WHERE id = ANY($1::uuid[]) AND status = 'in-progress'",
    [sessionIds],
  );
  const activeIds = new Set(activeSessions.rows.map((row) => row.id));
  for (const key of transientOtherEvidence.keys()) {
    const sessionId = key.slice(0, key.indexOf(':'));
    if (!activeIds.has(sessionId)) transientOtherEvidence.delete(key);
  }
}

async function acquireObjectCheckSlot(client, maxWaitMs = MAX_SLOT_WAIT_MS) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    for (let slot = 1; slot <= WORKER_SLOTS; slot += 1) {
      const lock = await client.query(
        'SELECT pg_try_advisory_lock($1, $2) AS locked',
        [WORKER_LOCK_NAMESPACE, slot],
      );
      if (lock.rows[0].locked) return slot;
    }
    await delay(100);
  }
  return null;
}

module.exports = {
  acknowledgeTeacherExamObjectCheck,
  getStudentExamObjectCheck,
  getTeacherExamObjectEvidence,
  isExamObjectCheckEnabled,
  listTeacherExamObjectChecks,
  parseObjectCheckPayload,
  parseObjectCropFailurePayload,
  publicEvent,
  purgeExpiredExamObjectEvidence,
  recoverStaleExamObjectChecks,
  recordExamObjectCropFailure,
  terminateTeacherExamSessionForPhoneAlert,
  submitExamObjectCheck,
};
