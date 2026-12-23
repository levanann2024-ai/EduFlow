const { createHash, randomUUID } = require('node:crypto');
const { getPool } = require('../db/pool');
const { canProcessLearningResourceWithAi } = require('./learningResourceRights');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const TARGETS = Object.freeze({
  class_learning_resources: { table: 'class_learning_resources', owner: 'teacher_user_id', itemType: 'document' },
  teacher_lesson_drafts: { table: 'teacher_lesson_drafts', owner: 'teacher_user_id', itemType: 'document' },
  teacher_assessments: { table: 'teacher_assessments', owner: 'teacher_user_id', itemType: 'assessment' },
  ai_chat_messages: { table: 'ai_chat_messages', owner: null, itemType: 'chat_message' },
});
const ITEM_TYPES = new Set(['document', 'assessment', 'question', 'chat_message']);
const CHANGE_KINDS = new Set(['ai_generated', 'ai_edited', 'user_edited', 'copied']);
const PROVENANCE_STATUSES = new Set(['unknown_legacy', 'unverified', 'traced', 'review_required']);
const RELATION_BY_CHANGE = Object.freeze({
  ai_generated: 'generated_from',
  ai_edited: 'ai_edited_from',
  user_edited: 'user_edited_from',
  copied: 'copied_from',
});
const SOURCE_KINDS = new Set(['user_composed_claim', 'external_url_claim', 'unknown']);
const INPUT_KINDS = new Set([
  'resource_segment',
  'claim_text',
  'user_prompt',
  'revision_content',
  'chat_history',
  'other',
  'application_context',
  'image_attachment',
]);
const SNAPSHOT_RAW_KEYS = new Set([
  'answer',
  'body',
  'content',
  'context',
  'message',
  'messages',
  'prompt',
  'question',
  'text',
  'transcript',
]);
const SNAPSHOT_METADATA_KEYS = new Set([
  'accessscope',
  'aiprocessingallowed',
  'artifactid',
  'author',
  'chapter',
  'contenthash',
  'copiedfromrevisionid',
  'copyrightstatus',
  'createdat',
  'difficulty',
  'durationms',
  'filename',
  'filesizebytes',
  'format',
  'generationoutputid',
  'grade',
  'hash',
  'imageoutputid',
  'itemid',
  'language',
  'lesson',
  'licensetype',
  'mimetype',
  'model',
  'outputkey',
  'parentrevisionid',
  'points',
  'policyversion',
  'position',
  'provider',
  'questioncount',
  'questionid',
  'questionitemid',
  'questiontype',
  'resourceid',
  'resourceversionid',
  'revisionid',
  'rightsnotes',
  'sectioncount',
  'segmentid',
  'segments',
  'sourcehash',
  'sourceurl',
  'sourcetype',
  'senderrole',
  'stablekey',
  'subject',
  'title',
  'type',
  'updatedat',
  'versionid',
  'versionno',
]);
const QUESTION_VERSION_FIELDS = [
  'question',
  'type',
  'options',
  'correctIndex',
  'correctAnswer',
  'correctAnswers',
  'explanation',
  'difficulty',
  'points',
];

function questionVersionPayload(question) {
  if (!question || typeof question !== 'object' || Array.isArray(question)) return {};
  return Object.fromEntries(QUESTION_VERSION_FIELDS
    .filter((key) => Object.prototype.hasOwnProperty.call(question, key))
    .map((key) => [key, question[key]]));
}

function provenanceError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  error.code = code;
  return error;
}

function assertUuid(value, field) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', `${field} is not a valid UUID.`);
  }
  return value;
}

function assertOperationKey(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 160) {
    throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'A valid internal operation key is required.');
  }
  return value;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object' || Buffer.isBuffer(value)) return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]),
  );
}

function hashContent(value) {
  const bytes = Buffer.isBuffer(value)
    ? value
    : Buffer.from(typeof value === 'string' ? value : JSON.stringify(canonicalize(value)), 'utf8');
  return createHash('sha256').update(bytes).digest('hex');
}

function generatedQuestionContentMatches(source, saved) {
  const normalize = (value) => {
    const question = value  && typeof value === 'object'  && !Array.isArray(value) ? value : {};
    const type = question.type ?? question.questionType
      ?? ((Array.isArray(question.options ?? question.choices)  && (question.options ?? question.choices).length === 4)
        ? 'multiple-choice'
        : '');
    const options = Array.isArray(question.options ?? question.choices)
      ? (question.options ?? question.choices).filter((option) => typeof option === 'string')
      : [];
    const answer = question.correctAnswer ?? question.answer;
    const correctAnswer = typeof answer === 'string'
      ? answer
      : type === 'multiple-choice' ? options[question.correctIndex] ?? '' : '';
    const correctIndex = type === 'multiple-choice'
      ? Number.isInteger(question.correctIndex) ? question.correctIndex : options.indexOf(correctAnswer)
      : -1;
    const questionText = question.question ?? question.content ?? question.text;
    const normalizedText = typeof questionText === 'string'
      ? questionText.replace(/^Phần (?:I: Đọc hiểu - Câu \d+ \((?:Nhận biết|Thông hiểu|Vận dụng)\)|II: Viết - Câu \d+(?:: Viết (?:đoạn văn|bài văn))?): /u, '')
      : '';
    return {
      type,
      question: normalizedText,
      options,
      correctIndex,
      correctAnswer,
      ...(Array.isArray(question.correctAnswers)
         && question.correctAnswers.every((item) => typeof item === 'boolean')
        ? { correctAnswers: question.correctAnswers }
        : {}),
      explanation: typeof question.explanation === 'string' ? question.explanation : '',
      difficulty: ['easy', 'medium', 'hard'].includes(question.difficulty) ? question.difficulty : 'medium',
    };
  };
  return hashContent(normalize(source)) === hashContent(normalize(saved));
}

function effectiveGeneratedQuestionChangeKind(changeKind, source, saved) {
  return changeKind === 'user_edited'  && source  && generatedQuestionContentMatches(source, saved)
    ? 'copied'
    : changeKind;
}

function stableUuid(namespace, key) {
  const bytes = createHash('sha256').update(`${namespace}\u0000${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]  & 0x0f) | 0x50;
  bytes[8] = (bytes[8]  & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function normalizeSnapshot(snapshot = {}) {
  let serialized;
  try {
    serialized = JSON.stringify(snapshot);
  } catch {
    throw provenanceError(400, 'PROVENANCE_INVALID_SNAPSHOT', 'Revision snapshots must be valid JSON metadata.');
  }
  if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > 262144) {
    throw provenanceError(400, 'PROVENANCE_INVALID_SNAPSHOT', 'Revision snapshots must be valid JSON metadata.');
  }

  const parsed = JSON.parse(serialized);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw provenanceError(400, 'PROVENANCE_INVALID_SNAPSHOT', 'Revision snapshots must be metadata objects.');
  }
  const inspect = (value) => {
    if (Array.isArray(value)) {
      value.forEach(inspect);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const normalizedKey = key.toLowerCase();
      if (SNAPSHOT_RAW_KEYS.has(normalizedKey)) {
        throw provenanceError(400, 'PROVENANCE_RAW_CONTENT_NOT_ALLOWED', 'Revision snapshots may contain hashes and metadata, not raw prompt or content.');
      }
      if (!SNAPSHOT_METADATA_KEYS.has(normalizedKey)) {
        throw provenanceError(400, 'PROVENANCE_INVALID_SNAPSHOT', 'Revision snapshots contain an unsupported metadata field.');
      }
      inspect(child);
    }
  };
  inspect(parsed);
  return parsed;
}

function allowlistedSnapshotMetadata(snapshot) {
  const filterValue = (value) => {
    if (Array.isArray(value)) return value.map(filterValue);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => SNAPSHOT_METADATA_KEYS.has(key.toLowerCase()))
        .map(([key, child]) => [key, filterValue(child)]),
    );
  };
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return {};
  return filterValue(snapshot);
}

function readPageInteger(value, { field, defaultValue, maximum, allowZero = false }) {
  if (value === undefined) return defaultValue;
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string'  && /^\d+$/.test(value)
      ? Number(value)
      : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < (allowZero ? 0 : 1)
    || (maximum !== undefined  && parsed > maximum)) {
    throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', `${field} is outside the allowed range.`);
  }
  return parsed;
}

function validateContentHash(value) {
  if (typeof value !== 'string' || !HASH_PATTERN.test(value)) {
    throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'A SHA-256 content hash is required.');
  }
  return value;
}

function normalizeDatabaseError(error) {
  if (typeof error?.code === 'string'  && error.code.startsWith('PROVENANCE_')) return error;
  if (error?.code === '23505') {
    return provenanceError(409, 'PROVENANCE_CONFLICT', 'The provenance operation conflicts with an existing record.');
  }
  if (['23502', '23503', '23514'].includes(error?.code)) {
    return provenanceError(409, 'PROVENANCE_INTEGRITY_VIOLATION', 'The provenance operation violates a database integrity rule.');
  }
  const safeError = provenanceError(500, 'PROVENANCE_STORAGE_ERROR', 'The provenance operation could not be stored.');
  safeError.cause = error;
  return safeError;
}

async function transaction(poolProvider, operation) {
  let client;
  let began = false;
  try {
    client = await poolProvider().connect();
    await client.query('BEGIN');
    began = true;
    const result = await operation(client);
    await client.query('COMMIT');
    began = false;
    return result;
  } catch (error) {
    const safeError = normalizeDatabaseError(error);
    if (client  && began) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        safeError.rollbackError = rollbackError;
      }
    }
    throw safeError;
  } finally {
    if (client) client.release();
  }
}

async function transactionWithClient(poolProvider, client, operation) {
  if (!client) return transaction(poolProvider, operation);
  if (typeof client.query !== 'function') {
    throw provenanceError(400, 'PROVENANCE_INVALID_TRANSACTION', 'A valid transaction client is required.');
  }
  try {
    return await operation(client);
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

function requireOwner(ownerUserId) {
  return assertUuid(ownerUserId, 'ownerUserId');
}

function validateRevisionSpec(input, { initial = false } = {}) {
  const contentHash = input.contentHash
    ? validateContentHash(input.contentHash)
    : input.content !== undefined
      ? hashContent(input.content)
      : null;
  if (!contentHash) {
    throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'Revision content or its SHA-256 hash is required.');
  }
  const changeKind = input.changeKind ?? (initial ? 'user_edited' : undefined);
  const provenanceStatus = input.provenanceStatus ?? 'unverified';
  if ((!CHANGE_KINDS.has(changeKind)  && !(initial  && changeKind === 'unknown_legacy'))
    || !PROVENANCE_STATUSES.has(provenanceStatus)) {
    throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'Revision change kind or provenance status is invalid.');
  }
  const snapshot = normalizeSnapshot(input.contentSnapshot ?? {});
  return { contentHash, changeKind, provenanceStatus, snapshot };
}

function validateRelation(changeKind, sourceRevisionId, relationType) {
  if (!sourceRevisionId  && !relationType) return null;
  if (!sourceRevisionId || relationType !== RELATION_BY_CHANGE[changeKind]) {
    throw provenanceError(400, 'PROVENANCE_INVALID_RELATION', 'Revision lineage type must match the change kind.');
  }
  return assertUuid(sourceRevisionId, 'sourceRevisionId');
}

async function deriveRevisionProvenanceStatus(client, {
  changeKind,
  fallbackStatus,
  parentRevisionId,
  sourceRevisionId,
}) {
  if (!['user_edited', 'copied'].includes(changeKind)) return fallbackStatus;
  const lineageIds = [parentRevisionId, sourceRevisionId].filter(Boolean);
  if (!lineageIds.length) return fallbackStatus;
  const lineage = await client.query(
    `SELECT DISTINCT provenance_status
       FROM content_revisions
      WHERE id = ANY($1::uuid[])`,
    [lineageIds],
  );
  const statuses = new Set(lineage.rows.map((row) => row.provenance_status));
  if (statuses.has('review_required')) return 'review_required';
  if (statuses.has('unknown_legacy')) return 'unknown_legacy';
  if (statuses.has('unverified')) return 'unverified';
  if (statuses.has('traced')) return 'traced';
  return fallbackStatus;
}

async function verifyTargetOwner(client, targetKind, targetId, ownerUserId) {
  const target = TARGETS[targetKind];
  if (!target) {
    throw provenanceError(400, 'PROVENANCE_INVALID_TARGET', 'The artifact target kind is not supported.');
  }
  const query = targetKind === 'ai_chat_messages'
    ? `SELECT message.id, message.provenance_artifact_id
         FROM ai_chat_messages message
         JOIN ai_chat_conversations conversation ON conversation.id = message.conversation_id
        WHERE message.id = $1 AND conversation.user_id = $2
        FOR UPDATE OF message`
    : `SELECT id, provenance_artifact_id
         FROM ${target.table}
        WHERE id = $1 AND ${target.owner} = $2
        FOR UPDATE`;
  const result = await client.query(query, [targetId, ownerUserId]);
  if (!result.rows[0]) {
    throw provenanceError(404, 'PROVENANCE_TARGET_NOT_FOUND', 'The artifact target was not found for this owner.');
  }
  return result.rows[0];
}

async function requireArtifact(client, ownerUserId, artifactId, { lock = false } = {}) {
  const result = await client.query(
    `SELECT id, target_kind, target_id, owner_user_id, status, created_at, updated_at
       FROM content_provenance_artifacts
      WHERE id = $1 AND owner_user_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [artifactId, ownerUserId],
  );
  const artifact = result.rows[0];
  if (!artifact) {
    throw provenanceError(404, 'PROVENANCE_ARTIFACT_NOT_FOUND', 'The artifact was not found for this owner.');
  }
  if (artifact.status === 'tombstoned') {
    throw provenanceError(409, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The artifact is no longer available for new revisions.');
  }
  return artifact;
}

async function requireItem(client, ownerUserId, artifactId, itemId, { lock = false } = {}) {
  const result = await client.query(
    `SELECT item.id, item.artifact_id, item.item_type, item.item_key, artifact.owner_user_id
       FROM content_items item
       JOIN content_provenance_artifacts artifact ON artifact.id = item.artifact_id
      WHERE item.id = $1 AND item.artifact_id = $2 AND artifact.owner_user_id = $3
      ${lock ? 'FOR UPDATE OF item' : ''}`,
    [itemId, artifactId, ownerUserId],
  );
  if (!result.rows[0]) {
    throw provenanceError(404, 'PROVENANCE_ITEM_NOT_FOUND', 'The content item was not found for this artifact owner.');
  }
  return result.rows[0];
}

async function requireRunAttempt(client, actorUserId, runId, attemptId, { lock = false } = {}) {
  const result = await client.query(
    `SELECT run.id AS run_id, run.actor_user_id, run.status AS run_status,
          run.endpoint AS run_endpoint, run.provenance_artifact_id,
            attempt.id AS attempt_id, attempt.status AS attempt_status,
          attempt.manifest_hash, attempt.provider_request_started_at,
          attempt.provider_input_hash, attempt.provider_input_length_bytes
       FROM content_generation_runs run
       JOIN content_generation_attempts attempt ON attempt.run_id = run.id
      WHERE run.id = $1 AND attempt.id = $2 AND run.actor_user_id = $3
      ${lock ? 'FOR UPDATE OF run, attempt' : ''}`,
    [runId, attemptId, actorUserId],
  );
  if (!result.rows[0]) {
    throw provenanceError(404, 'PROVENANCE_ATTEMPT_NOT_FOUND', 'The generation attempt was not found for this actor.');
  }
  return result.rows[0];
}

function rightsSnapshot(resource, version) {
  return {
    sourceType: resource.source_type,
    author: resource.author,
    sourceUrl: resource.source_url,
    licenseType: resource.license_type,
    copyrightStatus: resource.copyright_status,
    accessScope: resource.access_scope,
    aiProcessingAllowed: resource.ai_processing_allowed,
    rightsNotes: resource.rights_notes,
    versionId: version?.id ?? null,
    versionNo: version?.version_no ?? null,
    policyVersion: 'content-provenance-v1',
  };
}

async function loadContentActor(client, userId) {
  const result = await client.query(
    'SELECT role FROM users WHERE id = $1',
    [userId],
  );
  const role = result.rows[0]?.role;
  if (!['lecturer', 'student'].includes(role)) {
    throw provenanceError(403, 'PROVENANCE_ROLE_FORBIDDEN', 'This role cannot use content provenance sources.');
  }
  return { userId, role };
}

async function loadResourceForActor(client, actor, resourceId) {
  const result = await client.query(
    `SELECT resource.id, resource.teacher_user_id, resource.class_id, resource.school_id,
            resource.subject, resource.deleted_at, resource.source_type, resource.author,
            resource.source_url, resource.license_type, resource.copyright_status,
            resource.access_scope, resource.ai_processing_allowed, resource.rights_notes,
            (resource.teacher_user_id = $2 AND $3 = 'lecturer' AND EXISTS (
              SELECT 1 FROM teacher_class_assignments assignment
               WHERE assignment.class_id = resource.class_id
                 AND assignment.teacher_user_id = $2
                 AND assignment.school_id = resource.school_id
                 AND lower(trim(assignment.subject)) = lower(trim(resource.subject))
                 AND assignment.revoked_at IS NULL
            )) OR ($3 = 'student' AND resource.access_scope = 'class' AND EXISTS (
              SELECT 1 FROM class_memberships membership
               WHERE membership.class_id = resource.class_id
                 AND membership.student_user_id = $2
                 AND membership.status = 'active'
            )) AS can_access,
            latest.id AS version_id, latest.version_no,
            latest.source_type AS version_source_type, latest.author AS version_author,
            latest.source_url AS version_source_url, latest.license_type AS version_license_type,
            latest.copyright_status AS version_copyright_status,
            latest.access_scope AS version_access_scope,
            latest.ai_processing_allowed AS version_ai_processing_allowed,
            latest.rights_notes AS version_rights_notes
       FROM class_learning_resources resource
       JOIN classes classroom ON classroom.id = resource.class_id
                            AND classroom.school_id = resource.school_id
       JOIN schools school ON school.id = resource.school_id AND school.status = 'active'
       LEFT JOIN LATERAL (
         SELECT version.id, version.version_no, version.source_type, version.author,
                version.source_url, version.license_type, version.copyright_status,
                version.access_scope, version.ai_processing_allowed, version.rights_notes
           FROM class_learning_resource_versions version
          WHERE version.resource_id = resource.id
          ORDER BY version.version_no DESC
          LIMIT 1
       ) latest ON true
      WHERE resource.id = $1 AND resource.deleted_at IS NULL
        AND classroom.status = 'active'`,
    [resourceId, actor.userId, actor.role],
  );
  return result.rows[0] ?? null;
}

function hasCurrentAiRights(resource) {
  if (!resource || !resource.version_id || !resource.can_access) return false;
  const currentAllowed = canProcessLearningResourceWithAi(resource);
  const versionAllowed = canProcessLearningResourceWithAi({
    source_type: resource.version_source_type,
    author: resource.version_author,
    source_url: resource.version_source_url,
    license_type: resource.version_license_type,
    copyright_status: resource.version_copyright_status,
    access_scope: resource.version_access_scope,
    ai_processing_allowed: resource.version_ai_processing_allowed,
    rights_notes: resource.version_rights_notes,
  });
  const rightsMatch = resource.source_type === resource.version_source_type
     && resource.author === resource.version_author
     && resource.source_url === resource.version_source_url
     && resource.license_type === resource.version_license_type
     && resource.copyright_status === resource.version_copyright_status
     && resource.access_scope === resource.version_access_scope
     && resource.ai_processing_allowed === resource.version_ai_processing_allowed
     && resource.rights_notes === resource.version_rights_notes;
  return currentAllowed  && versionAllowed  && rightsMatch;
}

async function requireRevisionReusable(client, actor, revisionId, {
  forAi = true,
  lineagePath = new Set(),
  allowUnknownLegacyChatHistory = false,
} = {}) {
  if (lineagePath.has(revisionId)) {
    throw provenanceError(409, 'PROVENANCE_LINEAGE_CYCLE', 'The source lineage contains a cycle.');
  }
  const nextPath = new Set(lineagePath);
  nextPath.add(revisionId);
  const authorizedActor = await loadContentActor(client, actor.userId);
  const rootResult = await client.query(
    `SELECT revision.id, revision.artifact_id, revision.provenance_status,
            revision.change_kind, artifact.owner_user_id, artifact.status,
            artifact.target_kind, artifact.target_id,
            EXISTS (
              SELECT 1 FROM content_generation_outputs output
               WHERE output.revision_id = revision.id
            ) AS has_generation_output,
            EXISTS (
              SELECT 1
                FROM content_revision_relations relation
                JOIN content_generation_outputs output
                  ON output.revision_id = relation.source_revision_id
               WHERE relation.derived_revision_id = revision.id
                 AND relation.relation_type = 'generated_from'
            ) AS has_chat_generation_lineage
       FROM content_revisions revision
       JOIN content_provenance_artifacts artifact ON artifact.id = revision.artifact_id
      WHERE revision.id = $1`,
    [revisionId],
  );
  const root = rootResult.rows[0];
  if (!root) {
    throw provenanceError(404, 'PROVENANCE_REVISION_NOT_FOUND', 'The source revision was not found.');
  }
  if (root.status === 'tombstoned' || root.status === 'review_required'
    || root.provenance_status === 'review_required') {
    throw provenanceError(403, 'PROVENANCE_REUSE_REVIEW_REQUIRED', 'The source lineage requires review before reuse.');
  }
  if (forAi  && root.target_kind !== 'class_learning_resources'
     && ['unknown_legacy', 'unverified'].includes(root.provenance_status)
     && !root.has_generation_output) {
    const allowedUnknownChatHistory = allowUnknownLegacyChatHistory
       && root.target_kind === 'ai_chat_messages'
       && root.provenance_status === 'unknown_legacy';
    const linkedChatOutput = root.target_kind === 'ai_chat_messages'
       && root.provenance_status === 'unverified'
       && root.has_chat_generation_lineage;
    if (!allowedUnknownChatHistory  && !linkedChatOutput) {
      throw provenanceError(403, 'PROVENANCE_SOURCE_UNVERIFIED', 'The source revision does not have sufficient provenance for AI use.');
    }
  }
  if (root.owner_user_id !== actor.userId) {
    if (root.target_kind !== 'class_learning_resources') {
      throw provenanceError(404, 'PROVENANCE_REVISION_NOT_FOUND', 'The source revision was not found for this actor.');
    }
    const resource = await loadResourceForActor(client, authorizedActor, root.target_id);
    if (!resource?.can_access) {
      throw provenanceError(404, 'PROVENANCE_REVISION_NOT_FOUND', 'The source revision was not found for this actor.');
    }
  }
  if (root.target_kind === 'class_learning_resources') {
    const resource = await loadResourceForActor(client, authorizedActor, root.target_id);
    if (!resource?.can_access) {
      throw provenanceError(404, 'PROVENANCE_REVISION_NOT_FOUND', 'The source revision was not found for this actor.');
    }
    if (forAi  && !hasCurrentAiRights(resource)) {
      throw provenanceError(403, 'PROVENANCE_SOURCE_RIGHTS_REVOKED', 'The source no longer has current rights for AI processing.');
    }
  }

  const inputs = await client.query(
    `WITH RECURSIVE lineage(revision_id) AS (
       SELECT $1::uuid
       UNION
       SELECT edge.source_revision_id
         FROM lineage current
         CROSS JOIN LATERAL (
           SELECT revision.parent_revision_id AS source_revision_id
             FROM content_revisions revision
            WHERE revision.id = current.revision_id
              AND revision.parent_revision_id IS NOT NULL
           UNION
           SELECT relation.source_revision_id
             FROM content_revision_relations relation
            WHERE relation.derived_revision_id = current.revision_id
         ) edge
     )
     SELECT DISTINCT resolution.source_kind, resolution.resolution_status,
            resolution.resource_id, resolution.source_revision_id,
            resolution.source_claim_id
       FROM lineage
       JOIN content_generation_outputs output ON output.revision_id = lineage.revision_id
       JOIN generation_attempt_inputs input ON input.attempt_id = output.attempt_id
       JOIN generation_source_resolutions resolution
         ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id`,
    [revisionId],
  );
  for (const input of inputs.rows) {
    if (input.resolution_status === 'denied' || input.resolution_status === 'claim_only') {
      throw provenanceError(403, 'PROVENANCE_REUSE_REVIEW_REQUIRED', 'The source lineage is not authorized for reuse.');
    }
    if (input.source_kind === 'library_resource') {
      const current = await loadResourceForActor(client, authorizedActor, input.resource_id);
      if (!current?.can_access || (forAi  && !hasCurrentAiRights(current))) {
        throw provenanceError(403, 'PROVENANCE_SOURCE_RIGHTS_REVOKED', 'The source no longer has current rights for AI processing.');
      }
    }
    if (forAi  && input.source_kind === 'source_claim') {
      throw provenanceError(403, 'PROVENANCE_SOURCE_UNVERIFIED', 'A user-declared source claim is not verified for AI reuse.');
    }
    if (input.source_kind === 'derived_revision') {
      await requireRevisionReusable(client, authorizedActor, input.source_revision_id, {
        forAi,
        lineagePath: nextPath,
        allowUnknownLegacyChatHistory,
      });
    }
  }
  const claims = await client.query(
    `SELECT 1
       FROM content_revision_sources source
       JOIN content_revisions revision ON revision.id = source.revision_id
      WHERE revision.id = $1
      LIMIT 1`,
    [revisionId],
  );
  if (forAi  && claims.rowCount > 0) {
    throw provenanceError(403, 'PROVENANCE_SOURCE_UNVERIFIED', 'A user-declared source claim is not independently verified for AI use.');
  }
  return root;
}

async function createRevisionInternal(client, {
  actorUserId,
  artifactId,
  itemId,
  operationKey,
  contentHash,
  contentSnapshot = {},
  changeKind,
  provenanceStatus = 'unverified',
  parentRevisionId,
  sourceRevisionId,
  relationType,
  allowReviewRequiredSource = false,
}) {
  const item = await requireItem(client, actorUserId, artifactId, itemId, { lock: true });
  const snapshot = normalizeSnapshot(contentSnapshot);
  const hash = validateContentHash(contentHash);
  if (!CHANGE_KINDS.has(changeKind) || !PROVENANCE_STATUSES.has(provenanceStatus)) {
    throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'Revision change kind or provenance status is invalid.');
  }
  const sourceId = validateRelation(changeKind, sourceRevisionId, relationType);
  if (sourceId) {
    if (allowReviewRequiredSource  && changeKind === 'copied') {
      const source = await client.query(
        `SELECT revision.id
           FROM content_revisions revision
           JOIN content_provenance_artifacts artifact ON artifact.id = revision.artifact_id
          WHERE revision.id = $1 AND artifact.owner_user_id = $2
            AND artifact.status <> 'tombstoned'`,
        [sourceId, actorUserId],
      );
      if (!source.rows[0]) {
        throw provenanceError(404, 'PROVENANCE_REVISION_NOT_FOUND', 'The source revision was not found for this owner.');
      }
    } else {
      await requireRevisionReusable(client, { userId: actorUserId }, sourceId, {
        forAi: changeKind === 'ai_edited',
      });
    }
  }

  const id = stableUuid('content-revision', `${itemId}:${assertOperationKey(operationKey)}`);
  const previous = await client.query(
    `SELECT id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
            content_hash, content_snapshot, change_kind, provenance_status
       FROM content_revisions
      WHERE id = $1`,
    [id],
  );
  if (previous.rows[0]) {
    const existing = previous.rows[0];
    const expectedProvenanceStatus = await deriveRevisionProvenanceStatus(client, {
      changeKind,
      fallbackStatus: provenanceStatus,
      parentRevisionId: existing.parent_revision_id,
      sourceRevisionId: sourceId,
    });
    if (existing.item_id !== itemId || existing.artifact_id !== artifactId
      || existing.content_hash !== hash || existing.change_kind !== changeKind
      || existing.provenance_status !== expectedProvenanceStatus
      || JSON.stringify(existing.content_snapshot) !== JSON.stringify(snapshot)
      || (parentRevisionId !== undefined  && existing.parent_revision_id !== parentRevisionId)) {
      throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The operation key was already used for a different revision.');
    }
    const existingRelations = await client.query(
      `SELECT source_revision_id, relation_type
         FROM content_revision_relations
        WHERE derived_revision_id = $1`,
      [id],
    );
    if (sourceId
      ? existingRelations.rowCount !== 1
        || existingRelations.rows[0].source_revision_id !== sourceId
        || existingRelations.rows[0].relation_type !== relationType
      : existingRelations.rowCount !== 0) {
      throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The operation key was already used with different lineage.');
    }
    if (sourceId) {
      const relation = await client.query(
        `INSERT INTO content_revision_relations
           (id, derived_revision_id, source_revision_id, relation_type)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (derived_revision_id, source_revision_id, relation_type) DO NOTHING
         RETURNING id`,
        [stableUuid('content-relation', `${id}:${sourceId}:${relationType}`), id, sourceId, relationType],
      );
      if (!relation.rows[0]) {
        const sameRelation = await client.query(
          `SELECT 1 FROM content_revision_relations
            WHERE derived_revision_id = $1 AND source_revision_id = $2 AND relation_type = $3`,
          [id, sourceId, relationType],
        );
        if (!sameRelation.rows[0]) {
          throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The revision lineage could not be recorded.');
        }
      }
    }
    return existing;
  }

  const latestResult = await client.query(
    `SELECT id, revision_no
       FROM content_revisions
      WHERE item_id = $1
      ORDER BY revision_no DESC
      LIMIT 1`,
    [itemId],
  );
  const latest = latestResult.rows[0] ?? null;
  const nextRevisionNo = (latest?.revision_no ?? 0) + 1;
  const parentId = parentRevisionId === undefined ? latest?.id ?? null : parentRevisionId;
  if (parentId !== null) {
    assertUuid(parentId, 'parentRevisionId');
    const parent = await client.query(
      `SELECT id
         FROM content_revisions
        WHERE id = $1 AND item_id = $2 AND artifact_id = $3 AND item_type = $4
          AND revision_no < $5`,
      [parentId, itemId, artifactId, item.item_type, nextRevisionNo],
    );
    if (!parent.rows[0]) {
      throw provenanceError(409, 'PROVENANCE_PARENT_MISMATCH', 'The parent revision must belong to this item and precede the new revision.');
    }
  }

  const revisionProvenanceStatus = await deriveRevisionProvenanceStatus(client, {
    changeKind,
    fallbackStatus: provenanceStatus,
    parentRevisionId: parentId,
    sourceRevisionId: sourceId,
  });
  const created = await client.query(
    `INSERT INTO content_revisions
       (id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
        change_kind, provenance_status, content_hash, content_snapshot, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
     RETURNING id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
               change_kind, provenance_status, content_hash, content_snapshot, created_at`,
    [
      id, artifactId, itemId, item.item_type, nextRevisionNo, parentId, changeKind,
      revisionProvenanceStatus, hash, JSON.stringify(snapshot), actorUserId,
    ],
  );
  if (sourceId) {
    await client.query(
      `INSERT INTO content_revision_relations
         (id, derived_revision_id, source_revision_id, relation_type)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (derived_revision_id, source_revision_id, relation_type) DO NOTHING`,
      [stableUuid('content-relation', `${id}:${sourceId}:${relationType}`), id, sourceId, relationType],
    );
  }
  return created.rows[0];
}

function createContentProvenanceService(poolProvider = getPool) {
  async function createArtifactForTarget({
    ownerUserId,
    targetKind,
    targetId,
    contentHash,
    content,
    contentSnapshot = {},
    initialChangeKind = 'user_edited',
    initialProvenanceStatus = 'unverified',
    reuseExistingTarget = false,
    client: transactionClient,
  }) {
    const owner = requireOwner(ownerUserId);
    const id = assertUuid(targetId, 'targetId');
    const target = TARGETS[targetKind];
    if (!target) throw provenanceError(400, 'PROVENANCE_INVALID_TARGET', 'The artifact target kind is not supported.');
    const initial = validateRevisionSpec({
      contentHash,
      content,
      contentSnapshot,
      changeKind: initialChangeKind,
      provenanceStatus: initialProvenanceStatus,
    }, { initial: true });

    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const targetRow = await verifyTargetOwner(client, targetKind, id, owner);
      let artifactResult = await client.query(
        `SELECT id, target_kind, target_id, owner_user_id, status
           FROM content_provenance_artifacts
          WHERE target_kind = $1 AND target_id = $2
          FOR UPDATE`,
        [targetKind, id],
      );
      let artifact = artifactResult.rows[0];
      if (artifact  && artifact.owner_user_id !== owner) {
        throw provenanceError(404, 'PROVENANCE_TARGET_NOT_FOUND', 'The artifact target was not found for this owner.');
      }
      if (!artifact) {
        const inserted = await client.query(
          `INSERT INTO content_provenance_artifacts
             (id, target_kind, target_id, owner_user_id, status)
           VALUES ($1, $2, $3, $4, 'active')
           ON CONFLICT (target_kind, target_id) DO NOTHING
           RETURNING id, target_kind, target_id, owner_user_id, status`,
          [randomUUID(), targetKind, id, owner],
        );
        artifact = inserted.rows[0];
        if (!artifact) {
          artifactResult = await client.query(
            `SELECT id, target_kind, target_id, owner_user_id, status
               FROM content_provenance_artifacts
              WHERE target_kind = $1 AND target_id = $2
              FOR UPDATE`,
            [targetKind, id],
          );
          artifact = artifactResult.rows[0];
          if (!artifact || artifact.owner_user_id !== owner) {
            throw provenanceError(404, 'PROVENANCE_TARGET_NOT_FOUND', 'The artifact target was not found for this owner.');
          }
        }
      }
      if (artifact.status === 'tombstoned') {
        throw provenanceError(409, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The artifact is no longer available.');
      }
      if (targetRow.provenance_artifact_id  && targetRow.provenance_artifact_id !== artifact.id) {
        throw provenanceError(409, 'PROVENANCE_TARGET_ALREADY_LINKED', 'The target is already linked to another provenance artifact.');
      }
      const linkSql = targetKind === 'ai_chat_messages'
        ? `UPDATE ai_chat_messages message
              SET provenance_artifact_id = $2
             WHERE message.id = $1
               AND (message.provenance_artifact_id IS NULL OR message.provenance_artifact_id = $2)
               AND EXISTS (
                 SELECT 1 FROM ai_chat_conversations conversation
                  WHERE conversation.id = message.conversation_id
                    AND conversation.user_id = $3
               )
             RETURNING message.id`
        : `UPDATE ${target.table}
              SET provenance_artifact_id = $2
             WHERE id = $1 AND ${target.owner} = $3
               AND (provenance_artifact_id IS NULL OR provenance_artifact_id = $2)
             RETURNING id`;
      const linked = await client.query(linkSql, [id, artifact.id, owner]);
      if (linked.rowCount !== 1) {
        throw provenanceError(409, 'PROVENANCE_TARGET_ALREADY_LINKED', 'The target could not be linked to this artifact.');
      }

      const itemResult = await client.query(
        `INSERT INTO content_items (id, artifact_id, item_type, item_key)
         VALUES ($1, $2, $3, 'root')
         ON CONFLICT (artifact_id, item_type, item_key) DO NOTHING
         RETURNING id, artifact_id, item_type, item_key`,
        [randomUUID(), artifact.id, target.itemType],
      );
      const item = itemResult.rows[0] ?? (await client.query(
        `SELECT id, artifact_id, item_type, item_key
           FROM content_items
          WHERE artifact_id = $1 AND item_type = $2 AND item_key = 'root'
          FOR UPDATE`,
        [artifact.id, target.itemType],
      )).rows[0];
      if (!item) throw provenanceError(409, 'PROVENANCE_ITEM_CONFLICT', 'The root content item could not be created.');

      if (reuseExistingTarget  && targetRow.provenance_artifact_id === artifact.id) {
        const revision = (await client.query(
          `SELECT id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
                  change_kind, provenance_status, content_hash, content_snapshot, created_at
             FROM content_revisions
            WHERE item_id = $1 AND revision_no = 1`,
          [item.id],
        )).rows[0];
        if (!revision) {
          throw provenanceError(409, 'PROVENANCE_TARGET_REVISION_MISSING', 'The assessment provenance baseline is missing.');
        }
        return { artifact, item, revision };
      }

      const initialId = stableUuid('content-revision', `${item.id}:initial`);
      let revision = (await client.query(
        `SELECT id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
                change_kind, provenance_status, content_hash, content_snapshot, created_at
           FROM content_revisions
          WHERE item_id = $1 AND revision_no = 1`,
        [item.id],
      )).rows[0];
      if (!revision) {
        revision = (await client.query(
          `INSERT INTO content_revisions
             (id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
              change_kind, provenance_status, content_hash, content_snapshot, created_by)
           VALUES ($1, $2, $3, $4, 1, NULL, $5, $6, $7, $8::jsonb, $9)
           RETURNING id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
                     change_kind, provenance_status, content_hash, content_snapshot, created_at`,
          [
            initialId, artifact.id, item.id, item.item_type, initial.changeKind,
            initial.provenanceStatus, initial.contentHash, JSON.stringify(initial.snapshot), owner,
          ],
        )).rows[0];
      } else if (revision.content_hash !== initial.contentHash
        || revision.change_kind !== initial.changeKind
        || revision.provenance_status !== initial.provenanceStatus
        || JSON.stringify(revision.content_snapshot) !== JSON.stringify(initial.snapshot)) {
        throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The target already has a different initial revision.');
      }
      return { artifact, item, revision };
    });
  }

  async function getArtifact(ownerUserId, artifactId) {
    const owner = requireOwner(ownerUserId);
    const id = assertUuid(artifactId, 'artifactId');
    const result = await poolProvider().query(
      `SELECT id, target_kind, target_id, owner_user_id, status, created_at, updated_at
         FROM content_provenance_artifacts
        WHERE id = $1 AND owner_user_id = $2`,
      [id, owner],
    );
    if (!result.rows[0]) throw provenanceError(404, 'PROVENANCE_ARTIFACT_NOT_FOUND', 'The artifact was not found for this owner.');
    return result.rows[0];
  }

  async function getItem(ownerUserId, artifactId, itemId) {
    const owner = requireOwner(ownerUserId);
    const artifact = assertUuid(artifactId, 'artifactId');
    const item = assertUuid(itemId, 'itemId');
    const result = await poolProvider().query(
      `SELECT item.id, item.artifact_id, item.item_type, item.item_key, item.legacy_key, item.created_at
         FROM content_items item
         JOIN content_provenance_artifacts artifact ON artifact.id = item.artifact_id
        WHERE item.id = $1 AND item.artifact_id = $2 AND artifact.owner_user_id = $3`,
      [item, artifact, owner],
    );
    if (!result.rows[0]) throw provenanceError(404, 'PROVENANCE_ITEM_NOT_FOUND', 'The content item was not found for this artifact owner.');
    return result.rows[0];
  }

  async function getRevision(ownerUserId, artifactId, itemId, revisionId) {
    const owner = requireOwner(ownerUserId);
    const artifact = assertUuid(artifactId, 'artifactId');
    const item = assertUuid(itemId, 'itemId');
    const revision = assertUuid(revisionId, 'revisionId');
    const result = await poolProvider().query(
      `SELECT revision.id, revision.artifact_id, revision.item_id, revision.item_type,
              revision.revision_no, revision.parent_revision_id, revision.change_kind,
              revision.provenance_status, revision.content_hash, revision.content_snapshot,
              revision.created_by, revision.created_at
         FROM content_revisions revision
         JOIN content_provenance_artifacts artifact ON artifact.id = revision.artifact_id
        WHERE revision.id = $1 AND revision.artifact_id = $2
          AND revision.item_id = $3 AND artifact.owner_user_id = $4`,
      [revision, artifact, item, owner],
    );
    if (!result.rows[0]) throw provenanceError(404, 'PROVENANCE_REVISION_NOT_FOUND', 'The revision was not found for this artifact owner.');
    return result.rows[0];
  }

  async function createItem({ ownerUserId, artifactId, itemType, itemKey }) {
    const owner = requireOwner(ownerUserId);
    const artifact = assertUuid(artifactId, 'artifactId');
    if (!ITEM_TYPES.has(itemType) || typeof itemKey !== 'string' || !itemKey.trim() || itemKey.length > 200) {
      throw provenanceError(400, 'PROVENANCE_INVALID_ITEM', 'The content item type or key is invalid.');
    }
    return transaction(poolProvider, async (client) => {
      await requireArtifact(client, owner, artifact, { lock: true });
      const inserted = await client.query(
        `INSERT INTO content_items (id, artifact_id, item_type, item_key)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (artifact_id, item_type, item_key) DO NOTHING
         RETURNING id, artifact_id, item_type, item_key, created_at`,
        [randomUUID(), artifact, itemType, itemKey.trim()],
      );
      if (inserted.rows[0]) return inserted.rows[0];
      const existing = await client.query(
        `SELECT id, artifact_id, item_type, item_key, created_at
           FROM content_items
          WHERE artifact_id = $1 AND item_type = $2 AND item_key = $3`,
        [artifact, itemType, itemKey.trim()],
      );
      if (!existing.rows[0]) throw provenanceError(409, 'PROVENANCE_ITEM_CONFLICT', 'The content item could not be created.');
      return existing.rows[0];
    });
  }

  async function createRevision(input) {
    const owner = requireOwner(input.ownerUserId);
    const artifactId = assertUuid(input.artifactId, 'artifactId');
    const itemId = assertUuid(input.itemId, 'itemId');
    const operationKey = assertOperationKey(input.operationKey);
    const spec = validateRevisionSpec({ ...input, provenanceStatus: 'unverified' });
    if (!['user_edited', 'copied'].includes(spec.changeKind)
      || (input.provenanceStatus !== undefined  && input.provenanceStatus !== 'unverified')) {
      throw provenanceError(400, 'PROVENANCE_INVALID_REVISION', 'This operation cannot assert AI provenance or create an AI revision.');
    }
    const relationType = input.relationType ?? null;
    const sourceRevisionId = validateRelation(spec.changeKind, input.sourceRevisionId, relationType);
    return transaction(poolProvider, async (client) => {
      let provenanceStatus = 'unverified';
      if (sourceRevisionId) {
        const source = await requireRevisionReusable(client, { userId: owner }, sourceRevisionId, { forAi: false });
        if (source.provenance_status === 'traced' || source.provenance_status === 'review_required'
          || source.provenance_status === 'unknown_legacy') {
          provenanceStatus = source.provenance_status;
        }
      }
      return createRevisionInternal(client, {
      actorUserId: owner,
      artifactId,
      itemId,
      operationKey,
      contentHash: spec.contentHash,
      contentSnapshot: spec.snapshot,
      changeKind: spec.changeKind,
      provenanceStatus,
      parentRevisionId: input.parentRevisionId,
      sourceRevisionId,
      relationType,
      });
    });
  }

  async function createAssessmentRevision({
    ownerUserId,
    artifactId,
    assessmentItemId,
    orderedQuestionItemIds,
    operationKey,
    contentHash,
    contentSnapshot = {},
    parentRevisionId,
  }) {
    const owner = requireOwner(ownerUserId);
    const artifact = assertUuid(artifactId, 'artifactId');
    const assessmentItem = assertUuid(assessmentItemId, 'assessmentItemId');
    const key = assertOperationKey(operationKey);
    const hash = validateContentHash(contentHash);
    const snapshot = normalizeSnapshot(contentSnapshot);
    if (!Array.isArray(orderedQuestionItemIds) || orderedQuestionItemIds.length > 500) {
      throw provenanceError(400, 'PROVENANCE_INVALID_MEMBERSHIP', 'Assessment question membership is invalid.');
    }
    const questionIds = orderedQuestionItemIds.map((id) => assertUuid(id, 'questionItemId'));
    if (new Set(questionIds).size !== questionIds.length) {
      throw provenanceError(400, 'PROVENANCE_INVALID_MEMBERSHIP', 'A question may occur only once in an assessment revision.');
    }
    return transaction(poolProvider, async (client) => {
      const assessment = await requireItem(client, owner, artifact, assessmentItem, { lock: true });
      if (assessment.item_type !== 'assessment') {
        throw provenanceError(409, 'PROVENANCE_ITEM_TYPE_MISMATCH', 'The assessment identity is not an assessment item.');
      }
      if (questionIds.length) {
        const questions = await client.query(
          `SELECT id
             FROM content_items
            WHERE artifact_id = $1 AND item_type = 'question' AND id = ANY($2::uuid[])
            FOR UPDATE`,
          [artifact, questionIds],
        );
        if (questions.rowCount !== questionIds.length) {
          throw provenanceError(404, 'PROVENANCE_QUESTION_NOT_FOUND', 'Every question must belong to this artifact.');
        }
      }
      const revision = await createRevisionInternal(client, {
        actorUserId: owner,
        artifactId: artifact,
        itemId: assessmentItem,
        operationKey: key,
        contentHash: hash,
        contentSnapshot: snapshot,
        changeKind: 'user_edited',
        provenanceStatus: 'unverified',
        parentRevisionId,
      });
      for (const [index, questionItemId] of questionIds.entries()) {
        await client.query(
          `INSERT INTO content_revision_members
             (assessment_revision_id, assessment_item_id, question_revision_id,
              question_item_id, artifact_id, position)
           SELECT $1, $2, question_revision.id, $3, $4, $5
             FROM content_revisions question_revision
            WHERE question_revision.item_id = $3
            ORDER BY question_revision.revision_no DESC
            LIMIT 1
           ON CONFLICT (assessment_revision_id, question_item_id) DO NOTHING`,
          [revision.id, assessmentItem, questionItemId, artifact, index + 1],
        );
      }
      const members = await client.query(
        `SELECT question_item_id, position
           FROM content_revision_members
          WHERE assessment_revision_id = $1
          ORDER BY position`,
        [revision.id],
      );
      if (members.rowCount !== questionIds.length
        || members.rows.some((member, index) => member.question_item_id !== questionIds[index]
          || member.position !== index + 1)) {
        throw provenanceError(409, 'PROVENANCE_MEMBERSHIP_CONFLICT', 'The assessment revision already has different question membership.');
      }
      return { revision, members: members.rows };
    });
  }

  async function duplicateQuestion({
    ownerUserId,
    sourceRevisionId,
    destinationArtifactId,
    operationKey,
    contentSnapshot = {},
  }) {
    const owner = requireOwner(ownerUserId);
    const sourceId = assertUuid(sourceRevisionId, 'sourceRevisionId');
    const destinationArtifact = assertUuid(destinationArtifactId, 'destinationArtifactId');
    const key = assertOperationKey(operationKey);
    const snapshot = normalizeSnapshot(contentSnapshot);
    return transaction(poolProvider, async (client) => {
      const destination = await requireArtifact(client, owner, destinationArtifact, { lock: true });
      const sourceResult = await client.query(
        `SELECT revision.id, revision.artifact_id, revision.item_id, revision.item_type,
                revision.content_hash, revision.provenance_status, item.item_type AS source_item_type
           FROM content_revisions revision
           JOIN content_items item ON item.id = revision.item_id
          WHERE revision.id = $1`,
        [sourceId],
      );
      const source = sourceResult.rows[0];
      if (!source || source.source_item_type !== 'question') {
        throw provenanceError(404, 'PROVENANCE_QUESTION_NOT_FOUND', 'The source question revision was not found.');
      }
      await requireRevisionReusable(client, { userId: owner, role: 'lecturer' }, sourceId, { forAi: false });
      const itemId = stableUuid('content-item', `${destinationArtifact}:duplicate-question:${key}`);
      const itemKey = `question-copy-${itemId}`;
      const item = (await client.query(
        `INSERT INTO content_items (id, artifact_id, item_type, item_key)
         VALUES ($1, $2, 'question', $3)
         ON CONFLICT (artifact_id, item_type, item_key) DO NOTHING
         RETURNING id, artifact_id, item_type, item_key`,
        [itemId, destinationArtifact, itemKey],
      )).rows[0] ?? (await client.query(
        `SELECT id, artifact_id, item_type, item_key
           FROM content_items
          WHERE artifact_id = $1 AND item_type = 'question' AND item_key = $2`,
        [destinationArtifact, itemKey],
      )).rows[0];
      const revision = await createRevisionInternal(client, {
        actorUserId: owner,
        artifactId: destination.id,
        itemId: item.id,
        operationKey: `${key}:copied-question`,
        contentHash: source.content_hash,
        contentSnapshot: { ...snapshot, copiedFromRevisionId: sourceId },
        changeKind: 'copied',
        provenanceStatus: source.provenance_status === 'review_required'
          ? 'review_required'
          : source.provenance_status,
        sourceRevisionId: sourceId,
        relationType: 'copied_from',
      });
      return { item, revision };
    });
  }

  async function createSourceClaim({ ownerUserId, idempotencyKey, claim = {} }) {
    const owner = requireOwner(ownerUserId);
    const key = assertOperationKey(idempotencyKey);
    const sourceKind = claim.sourceKind ?? 'unknown';
    const title = claim.title ?? '';
    const author = claim.author ?? '';
    const sourceUrl = claim.sourceUrl ?? '';
    const licenseType = claim.licenseType ?? '';
    const rightsNotes = claim.rightsNotes ?? '';
    if (!SOURCE_KINDS.has(sourceKind)
      || typeof title !== 'string' || title.length > 200
      || typeof author !== 'string' || author.length > 200
      || typeof sourceUrl !== 'string' || sourceUrl.length > 2048
      || typeof licenseType !== 'string' || licenseType.length > 160
      || typeof rightsNotes !== 'string' || rightsNotes.length > 1000) {
      throw provenanceError(400, 'PROVENANCE_INVALID_SOURCE_CLAIM', 'The source claim metadata is invalid.');
    }
    let normalizedUrl = sourceUrl.trim();
    if (normalizedUrl) {
      try {
        const url = new URL(normalizedUrl);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported protocol.');
        normalizedUrl = url.toString();
      } catch {
        throw provenanceError(400, 'PROVENANCE_INVALID_SOURCE_CLAIM', 'The source URL must use HTTP or HTTPS.');
      }
    }
    if (sourceKind === 'external_url_claim'  && !normalizedUrl) {
      throw provenanceError(400, 'PROVENANCE_INVALID_SOURCE_CLAIM', 'An external URL claim requires a source URL.');
    }
    const id = stableUuid('provenance-source-claim', `${owner}:${key}`);
    const result = await poolProvider().query(
      `INSERT INTO provenance_source_claims
         (id, owner_user_id, source_kind, title, author, source_url, license_type,
          rights_notes, verification_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'unverified')
       ON CONFLICT (id) DO NOTHING
       RETURNING id, owner_user_id, source_kind, title, author, source_url, license_type,
                 rights_notes, verification_status, created_at`,
      [id, owner, sourceKind, title.trim(), author.trim(), normalizedUrl, licenseType.trim(), rightsNotes.trim()],
    );
    if (result.rows[0]) return result.rows[0];
    const existing = await poolProvider().query(
      `SELECT id, owner_user_id, source_kind, title, author, source_url, license_type,
              rights_notes, verification_status, created_at
         FROM provenance_source_claims
        WHERE id = $1 AND owner_user_id = $2`,
      [id, owner],
    );
    const claimRow = existing.rows[0];
    if (!claimRow || claimRow.source_kind !== sourceKind || claimRow.title !== title.trim()
      || claimRow.author !== author.trim() || claimRow.source_url !== normalizedUrl
      || claimRow.license_type !== licenseType.trim() || claimRow.rights_notes !== rightsNotes.trim()) {
      throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The operation key was already used for a different source claim.');
    }
    return claimRow;
  }

  async function attachSourceClaim({ ownerUserId, artifactId, itemId, revisionId, sourceClaimId }) {
    const owner = requireOwner(ownerUserId);
    const artifact = assertUuid(artifactId, 'artifactId');
    const item = assertUuid(itemId, 'itemId');
    const revision = assertUuid(revisionId, 'revisionId');
    const claimId = assertUuid(sourceClaimId, 'sourceClaimId');
    return transaction(poolProvider, async (client) => {
      await requireArtifact(client, owner, artifact, { lock: true });
      const result = await client.query(
        `INSERT INTO content_revision_sources
           (id, revision_id, item_id, artifact_id, owner_user_id, source_claim_id)
         SELECT $1, revision.id, revision.item_id, revision.artifact_id, artifact.owner_user_id, claim.id
           FROM content_revisions revision
           JOIN content_provenance_artifacts artifact
             ON artifact.id = revision.artifact_id AND artifact.owner_user_id = $5
           JOIN provenance_source_claims claim
             ON claim.id = $6 AND claim.owner_user_id = $5
          WHERE revision.id = $3 AND revision.item_id = $4
            AND revision.artifact_id = $2
         ON CONFLICT (revision_id, source_claim_id) DO NOTHING
         RETURNING id, revision_id, source_claim_id, relation_type, created_at`,
        [randomUUID(), artifact, revision, item, owner, claimId],
      );
      if (result.rows[0]) return result.rows[0];
      const existing = await client.query(
        `SELECT edge.id, edge.revision_id, edge.source_claim_id, edge.relation_type, edge.created_at
           FROM content_revision_sources edge
           JOIN content_revisions revision ON revision.id = edge.revision_id
           JOIN content_provenance_artifacts artifact ON artifact.id = revision.artifact_id
          WHERE edge.revision_id = $1 AND edge.source_claim_id = $2
            AND revision.item_id = $3 AND artifact.id = $4 AND artifact.owner_user_id = $5`,
        [revision, claimId, item, artifact, owner],
      );
      if (!existing.rows[0]) {
        throw provenanceError(404, 'PROVENANCE_SOURCE_NOT_FOUND', 'The revision or source claim was not found for this owner.');
      }
      return existing.rows[0];
    });
  }

  async function createGenerationRun({
    actorUserId,
    endpoint,
    policyVersion,
    idempotencyKey,
    provider = '',
    model = '',
    requestHash,
    chatConversationId = null,
  }) {
    const actor = requireOwner(actorUserId);
    const key = assertOperationKey(idempotencyKey);
    const endpoints = new Set(['chat', 'questions', 'lesson_plan', 'generic', 'slides']);
    if (!endpoints.has(endpoint) || typeof policyVersion !== 'string' || !policyVersion.trim()
      || policyVersion.length > 120 || typeof provider !== 'string' || provider.length > 120
      || typeof model !== 'string' || model.length > 160
      || (requestHash !== undefined  && requestHash !== null  && !HASH_PATTERN.test(requestHash))) {
      throw provenanceError(400, 'PROVENANCE_INVALID_GENERATION', 'Generation metadata is invalid.');
    }
    const id = stableUuid('content-generation-run', `${actor}:${endpoint}:${key}`);
    return transaction(poolProvider, async (client) => {
      const result = await client.query(
        `INSERT INTO content_generation_runs
           (id, actor_user_id, endpoint, provider, model, policy_version, request_hash, chat_conversation_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, actor_user_id, endpoint, provider, model, policy_version, request_hash,
                   chat_conversation_id, status, created_at`,
        [id, actor, endpoint, provider, model, policyVersion.trim(), requestHash ?? null, chatConversationId],
      );
      if (result.rows[0]) return result.rows[0];
      const existing = await client.query(
        `SELECT id, actor_user_id, endpoint, provider, model, policy_version, request_hash,
                chat_conversation_id, status, created_at
           FROM content_generation_runs
          WHERE id = $1 AND actor_user_id = $2`,
        [id, actor],
      );
      const run = existing.rows[0];
      if (!run || run.endpoint !== endpoint || run.policy_version !== policyVersion.trim()
        || run.provider !== provider || run.model !== model
        || (requestHash !== undefined  && run.request_hash !== requestHash)
        || (chatConversationId  && run.chat_conversation_id
           && run.chat_conversation_id !== chatConversationId)) {
        throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The operation key was already used for a different generation run.');
      }
      return run;
    });
  }

  async function createGenerationRunArtifact({ actorUserId, runId, client: transactionClient }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const runResult = await client.query(
        `SELECT id, actor_user_id, status, provenance_artifact_id
           FROM content_generation_runs
          WHERE id = $1 AND actor_user_id = $2
          FOR UPDATE`,
        [run, actor],
      );
      const runRow = runResult.rows[0];
      if (!runRow) {
        throw provenanceError(404, 'PROVENANCE_RUN_NOT_FOUND', 'The generation run was not found for this actor.');
      }

      if (runRow.provenance_artifact_id) {
        const existing = await client.query(
          `SELECT id, target_kind, target_id, owner_user_id, status, created_at, updated_at
             FROM content_provenance_artifacts
            WHERE id = $1 AND target_kind = 'content_generation_runs'
              AND target_id = $2 AND owner_user_id = $3
            FOR UPDATE`,
          [runRow.provenance_artifact_id, run, actor],
        );
        if (!existing.rows[0]) {
          throw provenanceError(409, 'PROVENANCE_INTEGRITY_VIOLATION', 'The generation run artifact mapping is inconsistent.');
        }
        if (existing.rows[0].status === 'tombstoned') {
          throw provenanceError(409, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The generation output is no longer available.');
        }
        return { artifact: existing.rows[0] };
      }
      if (runRow.status !== 'pending') {
        throw provenanceError(409, 'PROVENANCE_RUN_CLOSED', 'A completed generation run cannot be assigned a new artifact.');
      }

      let artifactResult = await client.query(
        `SELECT id, target_kind, target_id, owner_user_id, status, created_at, updated_at
           FROM content_provenance_artifacts
          WHERE target_kind = 'content_generation_runs' AND target_id = $1
          FOR UPDATE`,
        [run],
      );
      let artifact = artifactResult.rows[0];
      if (artifact  && artifact.owner_user_id !== actor) {
        throw provenanceError(404, 'PROVENANCE_RUN_NOT_FOUND', 'The generation run was not found for this actor.');
      }
      if (!artifact) {
        const inserted = await client.query(
          `INSERT INTO content_provenance_artifacts
             (id, target_kind, target_id, owner_user_id, status)
           VALUES ($1, 'content_generation_runs', $2, $3, 'active')
           ON CONFLICT (target_kind, target_id) DO NOTHING
           RETURNING id, target_kind, target_id, owner_user_id, status, created_at, updated_at`,
          [stableUuid('content-generation-run-artifact', run), run, actor],
        );
        artifact = inserted.rows[0];
        if (!artifact) {
          artifactResult = await client.query(
            `SELECT id, target_kind, target_id, owner_user_id, status, created_at, updated_at
               FROM content_provenance_artifacts
              WHERE target_kind = 'content_generation_runs' AND target_id = $1
              FOR UPDATE`,
            [run],
          );
          artifact = artifactResult.rows[0];
        }
      }
      if (!artifact || artifact.owner_user_id !== actor) {
        throw provenanceError(409, 'PROVENANCE_TARGET_ALREADY_LINKED', 'The generation run is already linked to another artifact.');
      }
      if (artifact.status === 'tombstoned') {
        throw provenanceError(409, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The generation output is no longer available.');
      }

      const linked = await client.query(
        `UPDATE content_generation_runs
            SET provenance_artifact_id = $3
          WHERE id = $1 AND actor_user_id = $2
            AND provenance_artifact_id IS NULL
          RETURNING id`,
        [run, actor, artifact.id],
      );
      if (linked.rowCount !== 1) {
        throw provenanceError(409, 'PROVENANCE_TARGET_ALREADY_LINKED', 'The generation run could not be linked to this artifact.');
      }
      return { artifact };
    });
  }

  async function createGenerationAttempt({ actorUserId, runId, idempotencyKey }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const key = assertOperationKey(idempotencyKey);
    const id = stableUuid('content-generation-attempt', `${run}:${key}`);
    return transaction(poolProvider, async (client) => {
      const runResult = await client.query(
        `SELECT id, status
           FROM content_generation_runs
          WHERE id = $1 AND actor_user_id = $2
          FOR UPDATE`,
        [run, actor],
      );
      if (!runResult.rows[0]) throw provenanceError(404, 'PROVENANCE_RUN_NOT_FOUND', 'The generation run was not found for this actor.');
      const existing = await client.query(
        `SELECT id, run_id, attempt_no, status, started_at, provider_request_started_at,
                completed_at, manifest_hash, error_code
           FROM content_generation_attempts
          WHERE id = $1`,
        [id],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].run_id !== run) {
          throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The operation key was already used for another attempt.');
        }
        return existing.rows[0];
      }
      if (runResult.rows[0].status !== 'pending') {
        throw provenanceError(409, 'PROVENANCE_RUN_CLOSED', 'The generation run is no longer accepting attempts.');
      }
      const number = await client.query(
        'SELECT COALESCE(MAX(attempt_no), 0)::int + 1 AS attempt_no FROM content_generation_attempts WHERE run_id = $1',
        [run],
      );
      const activeAttempt = await client.query(
        `SELECT id
           FROM content_generation_attempts
          WHERE run_id = $1 AND status IN ('queued', 'provider_started')
          LIMIT 1
          FOR UPDATE`,
        [run],
      );
      if (activeAttempt.rows[0]) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_IN_PROGRESS', 'Another provider attempt is already being prepared for this generation run.');
      }
      const inserted = await client.query(
        `INSERT INTO content_generation_attempts (id, run_id, attempt_no, status)
         VALUES ($1, $2, $3, 'queued')
         RETURNING id, run_id, attempt_no, status, started_at, provider_request_started_at,
                   completed_at, manifest_hash, error_code`,
        [id, run, number.rows[0].attempt_no],
      );
      return inserted.rows[0];
    });
  }

  async function resolveLibrarySource({
    actor,
    runId,
    attemptId,
    resourceId,
    resolutionKey,
    expectedVersionId = null,
  }) {
    if (!actor || typeof actor !== 'object') {
      throw provenanceError(403, 'PROVENANCE_ROLE_FORBIDDEN', 'This role cannot resolve a learning-resource source.');
    }
    const actorUserId = requireOwner(actor.userId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const requestedResourceId = assertUuid(resourceId, 'resourceId');
    const expectedVersion = expectedVersionId === null
      ? null
      : assertUuid(expectedVersionId, 'expectedVersionId');
    const key = assertOperationKey(resolutionKey);
    const resolutionId = stableUuid('source-resolution', `${attempt}:${key}`);
    return transaction(poolProvider, async (client) => {
      const currentAttempt = await requireRunAttempt(client, actorUserId, run, attempt, { lock: true });
      if (currentAttempt.attempt_status !== 'queued' || currentAttempt.provider_request_started_at) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'Sources can only be resolved before the provider request starts.');
      }
      const trustedActor = await loadContentActor(client, actorUserId);
      const resource = await loadResourceForActor(client, trustedActor, requestedResourceId);
      const versionMatches = !expectedVersion || resource?.version_id === expectedVersion;
      const allowed = hasCurrentAiRights(resource)  && versionMatches;
      const rights = resource ? rightsSnapshot(resource, resource.version_id ? { id: resource.version_id, version_no: resource.version_no } : null) : { policyVersion: 'content-provenance-v1' };
      if (!versionMatches) rights.expectedVersionId = expectedVersion;
      const status = allowed ? 'authorized' : 'denied';
      const existing = await client.query(
        `SELECT id, requested_resource_id, resolution_status, resource_id,
                resource_version_id, rights_snapshot
           FROM generation_source_resolutions
          WHERE id = $1 AND attempt_id = $2`,
        [resolutionId, attempt],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].requested_resource_id !== requestedResourceId
          || existing.rows[0].resource_id !== (resource?.id ?? null)
          || existing.rows[0].resource_version_id !== (allowed ? resource.version_id : null)
          || existing.rows[0].resolution_status !== status
          || hashContent(existing.rows[0].rights_snapshot) !== hashContent(rights)) {
          throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The resolution key was already used for a different source result.');
        }
        return existing.rows[0];
      }
      const result = await client.query(
        `INSERT INTO generation_source_resolutions
           (id, run_id, attempt_id, actor_user_id, source_kind, requested_resource_id,
            resource_id, resource_version_id, resolution_status, selection_status,
            policy_version, rights_snapshot)
         VALUES ($1, $2, $3, $4, 'library_resource', $5, $6, $7, $8, 'not_selected',
                 'content-provenance-v1', $9::jsonb)
         RETURNING id, run_id, attempt_id, actor_user_id, source_kind, requested_resource_id,
                   resource_id, resource_version_id, resolution_status, selection_status,
                   checked_at, policy_version, rights_snapshot`,
        [
          resolutionId, run, attempt, actorUserId, requestedResourceId,
          resource?.id ?? null, allowed ? resource.version_id : null, status, JSON.stringify(rights),
        ],
      );
      return result.rows[0];
    });
  }

  async function resolveSourceClaim({ actorUserId, runId, attemptId, sourceClaimId, resolutionKey }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const claimId = assertUuid(sourceClaimId, 'sourceClaimId');
    const key = assertOperationKey(resolutionKey);
    const resolutionId = stableUuid('source-resolution', `${attempt}:${key}`);
    return transaction(poolProvider, async (client) => {
      const currentAttempt = await requireRunAttempt(client, actor, run, attempt, { lock: true });
      if (currentAttempt.attempt_status !== 'queued' || currentAttempt.provider_request_started_at) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'Sources can only be resolved before the provider request starts.');
      }
      const claim = await client.query(
        `SELECT id, verification_status
           FROM provenance_source_claims
          WHERE id = $1 AND owner_user_id = $2`,
        [claimId, actor],
      );
      if (!claim.rows[0]) throw provenanceError(404, 'PROVENANCE_SOURCE_NOT_FOUND', 'The source claim was not found for this actor.');
      const result = await client.query(
        `INSERT INTO generation_source_resolutions
           (id, run_id, attempt_id, actor_user_id, source_kind, source_claim_id,
            resolution_status, selection_status, policy_version, rights_snapshot)
         VALUES ($1, $2, $3, $4, 'source_claim', $5, 'claim_only', 'not_selected',
                 'content-provenance-v1', $6::jsonb)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, run_id, attempt_id, source_kind, source_claim_id,
                   resolution_status, selection_status, policy_version, rights_snapshot`,
        [resolutionId, run, attempt, actor, claimId, JSON.stringify({ verificationStatus: claim.rows[0].verification_status })],
      );
      if (result.rows[0]) return result.rows[0];
      const existing = await client.query(
        `SELECT id, run_id, attempt_id, source_kind, source_claim_id,
                resolution_status, selection_status, policy_version, rights_snapshot
           FROM generation_source_resolutions
          WHERE id = $1 AND attempt_id = $2`,
        [resolutionId, attempt],
      );
      if (!existing.rows[0] || existing.rows[0].source_claim_id !== claimId) {
        throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The resolution key was already used for another source.');
      }
      return existing.rows[0];
    });
  }

  async function recordUserPrompt({
    actorUserId,
    runId,
    attemptId,
    resolutionKey,
    provenanceStatus = 'unverified',
  }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const key = assertOperationKey(resolutionKey);
    if (!['unverified', 'unknown_legacy'].includes(provenanceStatus)) {
      throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'User text provenance status is invalid.');
    }
    const resolutionId = stableUuid('source-resolution', `${attempt}:${key}`);
    return transaction(poolProvider, async (client) => {
      const currentAttempt = await requireRunAttempt(client, actor, run, attempt, { lock: true });
      if (currentAttempt.attempt_status !== 'queued' || currentAttempt.provider_request_started_at) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'User prompt inputs can only be recorded before the provider request starts.');
      }
      const result = await client.query(
        `INSERT INTO generation_source_resolutions
           (id, run_id, attempt_id, actor_user_id, source_kind, resolution_status,
            selection_status, policy_version, rights_snapshot)
         VALUES ($1, $2, $3, $4, 'user_text', 'not_a_source', 'not_selected',
                 'content-provenance-v1', $5::jsonb)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, run_id, attempt_id, actor_user_id, source_kind,
                   resolution_status, selection_status, policy_version, rights_snapshot`,
        [resolutionId, run, attempt, actor, JSON.stringify({ provenanceStatus })],
      );
      if (result.rows[0]) return result.rows[0];
      const existing = await client.query(
        `SELECT id, run_id, attempt_id, actor_user_id, source_kind,
                resolution_status, selection_status, policy_version, rights_snapshot
           FROM generation_source_resolutions
          WHERE id = $1 AND run_id = $2 AND attempt_id = $3 AND actor_user_id = $4`,
        [resolutionId, run, attempt, actor],
      );
      if (!existing.rows[0] || existing.rows[0].source_kind !== 'user_text'
        || existing.rows[0].resolution_status !== 'not_a_source'
        || existing.rows[0].rights_snapshot?.provenanceStatus !== provenanceStatus) {
        throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The resolution key was already used for a different source.');
      }
      return existing.rows[0];
    });
  }

  async function resolveDerivedRevision({
    actor,
    runId,
    attemptId,
    sourceRevisionId,
    resolutionKey,
    allowUnknownLegacyChatHistory = false,
  }) {
    if (!actor || typeof actor !== 'object') {
      throw provenanceError(403, 'PROVENANCE_ROLE_FORBIDDEN', 'This role cannot resolve a derived revision.');
    }
    const actorUserId = requireOwner(actor.userId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const sourceId = assertUuid(sourceRevisionId, 'sourceRevisionId');
    const key = assertOperationKey(resolutionKey);
    const resolutionId = stableUuid('source-resolution', `${attempt}:${key}`);
    return transaction(poolProvider, async (client) => {
      const currentAttempt = await requireRunAttempt(client, actorUserId, run, attempt, { lock: true });
      if (currentAttempt.attempt_status !== 'queued' || currentAttempt.provider_request_started_at) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'Sources can only be resolved before the provider request starts.');
      }
      const trustedActor = await loadContentActor(client, actorUserId);
      let status = 'authorized';
      let reason = null;
      let provenanceStatus = null;
      try {
        const revision = await requireRevisionReusable(client, trustedActor, sourceId, {
          allowUnknownLegacyChatHistory,
        });
        provenanceStatus = revision.provenance_status;
      } catch (error) {
        if (error.code === 'PROVENANCE_REVISION_NOT_FOUND') throw error;
        if (error.status !== 403) throw error;
        status = 'denied';
        reason = error.code;
      }
      const snapshot = {
        policyVersion: 'content-provenance-v1',
        denialReason: reason,
        provenanceStatus: status === 'authorized' ? provenanceStatus : null,
        legacyHistoryException: Boolean(allowUnknownLegacyChatHistory  && provenanceStatus === 'unknown_legacy'),
      };
      const result = await client.query(
        `INSERT INTO generation_source_resolutions
           (id, run_id, attempt_id, actor_user_id, source_kind, source_revision_id,
            resolution_status, selection_status, policy_version, rights_snapshot)
         VALUES ($1, $2, $3, $4, 'derived_revision', $5, $6, 'not_selected',
                 'content-provenance-v1', $7::jsonb)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, run_id, attempt_id, source_kind, source_revision_id,
                   resolution_status, selection_status, policy_version, rights_snapshot`,
        [resolutionId, run, attempt, actorUserId, sourceId, status, JSON.stringify(snapshot)],
      );
      if (result.rows[0]) return result.rows[0];
      const existing = await client.query(
        `SELECT id, run_id, attempt_id, source_kind, source_revision_id,
                resolution_status, selection_status, policy_version, rights_snapshot
           FROM generation_source_resolutions
          WHERE id = $1 AND attempt_id = $2`,
        [resolutionId, attempt],
      );
      if (!existing.rows[0] || existing.rows[0].source_revision_id !== sourceId
        || existing.rows[0].resolution_status !== status
        || hashContent(existing.rows[0].rights_snapshot ?? {}) !== hashContent(snapshot)) {
        throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The resolution key was already used for another source.');
      }
      return existing.rows[0];
    });
  }

  async function resolveApplicationContext({
    actorUserId,
    runId,
    attemptId,
    resolutionKey,
    contextType,
    recordKeyHash,
    version = null,
    updatedAt = null,
    authorized = true,
  }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const key = assertOperationKey(resolutionKey);
    const type = typeof contextType === 'string' ? contextType.trim() : '';
    const hash = validateContentHash(recordKeyHash);
    if (!type || type.length > 120 || (version !== null
       && (typeof version !== 'string' || version.length > 160))
      || (updatedAt !== null  && !Number.isFinite(new Date(updatedAt).getTime()))
      || typeof authorized !== 'boolean') {
      throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'Application context metadata is invalid.');
    }
    const resolutionId = stableUuid('source-resolution', `${attempt}:${key}`);
    const status = authorized ? 'authorized' : 'denied';
    const snapshot = { policyVersion: 'content-provenance-v1', provenanceStatus: 'traced' };
    return transaction(poolProvider, async (client) => {
      const currentAttempt = await requireRunAttempt(client, actor, run, attempt, { lock: true });
      if (currentAttempt.attempt_status !== 'queued' || currentAttempt.provider_request_started_at) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'Application context can only be resolved before the provider request starts.');
      }
      const result = await client.query(
        `INSERT INTO generation_source_resolutions
           (id, run_id, attempt_id, actor_user_id, source_kind, resolution_status,
            selection_status, policy_version, rights_snapshot, application_context_type,
            application_context_record_key_hash, application_context_version,
            application_context_updated_at)
         VALUES ($1, $2, $3, $4, 'application_context', $5, 'not_selected',
                 'content-provenance-v1', $6::jsonb, $7, $8, $9, $10)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, source_kind, resolution_status, application_context_type,
                   application_context_record_key_hash, application_context_version,
                   application_context_updated_at`,
        [
          resolutionId, run, attempt, actor, status, JSON.stringify(snapshot),
          type, hash, version, updatedAt,
        ],
      );
      if (result.rows[0]) return result.rows[0];
      const existing = await client.query(
        `SELECT id, source_kind, resolution_status, rights_snapshot, application_context_type,
                application_context_record_key_hash, application_context_version,
                application_context_updated_at
           FROM generation_source_resolutions
          WHERE id = $1 AND run_id = $2 AND attempt_id = $3 AND actor_user_id = $4`,
        [resolutionId, run, attempt, actor],
      );
      const row = existing.rows[0];
      if (!row || row.source_kind !== 'application_context' || row.resolution_status !== status
        || row.application_context_type !== type || row.application_context_record_key_hash !== hash
        || row.application_context_version !== version
        || (row.application_context_updated_at?.toISOString() ?? null)
          !== (updatedAt === null ? null : new Date(updatedAt).toISOString())
        || hashContent(row.rights_snapshot ?? {}) !== hashContent(snapshot)) {
        throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The resolution key was already used for different application context.');
      }
      return row;
    });
  }

  async function resolveImageAttachment({ actorUserId, runId, attemptId, resolutionKey }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const key = assertOperationKey(resolutionKey);
    const resolutionId = stableUuid('source-resolution', `${attempt}:${key}`);
    return transaction(poolProvider, async (client) => {
      const currentAttempt = await requireRunAttempt(client, actor, run, attempt, { lock: true });
      if (currentAttempt.attempt_status !== 'queued' || currentAttempt.provider_request_started_at) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'Attachments can only be recorded before the provider request starts.');
      }
      const result = await client.query(
        `INSERT INTO generation_source_resolutions
           (id, run_id, attempt_id, actor_user_id, source_kind, resolution_status,
            selection_status, policy_version, rights_snapshot)
         VALUES ($1, $2, $3, $4, 'user_attachment', 'not_a_source', 'not_selected',
                 'content-provenance-v1', $5::jsonb)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, source_kind, resolution_status`,
        [resolutionId, run, attempt, actor, JSON.stringify({ provenanceStatus: 'unverified' })],
      );
      if (result.rows[0]) return result.rows[0];
      const existing = await client.query(
        `SELECT id, run_id, attempt_id, actor_user_id, source_kind, resolution_status,
                rights_snapshot
           FROM generation_source_resolutions
          WHERE id = $1 AND run_id = $2 AND attempt_id = $3 AND actor_user_id = $4`,
        [resolutionId, run, attempt, actor],
      );
      const row = existing.rows[0];
      if (!row || row.source_kind !== 'user_attachment' || row.resolution_status !== 'not_a_source'
        || row.rights_snapshot?.provenanceStatus !== 'unverified') {
        throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The resolution key was already used for a different attachment.');
      }
      return row;
    });
  }

  async function startProviderAttempt({
    actor,
    runId,
    attemptId,
    inputs,
    providerInputHash,
    providerInputLengthBytes,
  }) {
    if (!actor || typeof actor !== 'object') {
      throw provenanceError(403, 'PROVENANCE_ROLE_FORBIDDEN', 'This role cannot start a generation attempt.');
    }
    const actorUserId = requireOwner(actor.userId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 1000) {
      throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'The manifest must contain the exact ordered inputs prepared for the provider.');
    }
    const normalizedProviderInputHash = providerInputHash === undefined
      ? null
      : validateContentHash(providerInputHash);
    if ((normalizedProviderInputHash === null) !== (providerInputLengthBytes === undefined)
      || (providerInputLengthBytes !== undefined
         && (!Number.isSafeInteger(providerInputLengthBytes) || providerInputLengthBytes < 0))) {
      throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'The provider input fingerprint is invalid.');
    }
    const normalized = inputs.map((input) => {
      const resolutionId = assertUuid(input.resolutionId, 'resolutionId');
      if (!INPUT_KINDS.has(input.inputKind)
        || (input.segmentId !== null  && input.segmentId !== undefined
           && (typeof input.segmentId !== 'string' || input.segmentId.length > 240))
        || !Number.isSafeInteger(input.contentLengthBytes) || input.contentLengthBytes < 0
        || (input.tokenCount !== undefined  && input.tokenCount !== null
           && (!Number.isInteger(input.tokenCount) || input.tokenCount < 0))
        || (input.extractorVersion !== undefined
           && (typeof input.extractorVersion !== 'string' || input.extractorVersion.length > 120))) {
        throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'A manifest input is invalid.');
      }
      return {
        resolutionId,
        inputKind: input.inputKind,
        segmentId: input.segmentId ?? null,
        includedContentHash: validateContentHash(input.includedContentHash),
        contentLengthBytes: input.contentLengthBytes,
        tokenCount: input.tokenCount ?? null,
        extractorVersion: input.extractorVersion ?? '',
      };
    });

    return transaction(poolProvider, async (client) => {
      const current = await requireRunAttempt(client, actorUserId, run, attempt, { lock: true });
      if (current.run_status !== 'pending') {
        throw provenanceError(409, 'PROVENANCE_RUN_CLOSED', 'The generation run is no longer accepting provider requests.');
      }
      const trustedActor = await loadContentActor(client, actorUserId);
      const rows = [];
      for (const input of normalized) {
        const result = await client.query(
          `SELECT resolution.id, resolution.source_kind, resolution.resolution_status,
                  resolution.selection_status, resolution.resource_id,
                  resolution.resource_version_id, resolution.source_revision_id,
                  resolution.rights_snapshot, resolution.application_context_type,
                  resolution.application_context_record_key_hash,
                  resolution.application_context_version, resolution.application_context_updated_at,
                  revision.provenance_status AS revision_provenance_status
             FROM generation_source_resolutions resolution
             LEFT JOIN content_revisions revision ON revision.id = resolution.source_revision_id
            WHERE resolution.id = $1 AND resolution.run_id = $2
              AND resolution.attempt_id = $3 AND resolution.actor_user_id = $4
            FOR UPDATE OF resolution`,
          [input.resolutionId, run, attempt, actorUserId],
        );
        const resolution = result.rows[0];
        if (!resolution || !['authorized', 'not_a_source'].includes(resolution.resolution_status)) {
          if (resolution?.source_kind === 'library_resource') {
            throw provenanceError(403, 'PROVENANCE_SOURCE_RIGHTS_REVOKED', 'The resource no longer has current rights for this provider request.');
          }
          throw provenanceError(403, 'PROVENANCE_SOURCE_NOT_AUTHORIZED', 'A manifest input is not authorized for processing.');
        }
        if (resolution.source_kind === 'library_resource') {
          if (input.inputKind !== 'resource_segment' || !input.segmentId) {
            throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'Library resource inputs require a segment ID.');
          }
          const resource = await loadResourceForActor(client, trustedActor, resolution.resource_id);
          if (!hasCurrentAiRights(resource) || resource.version_id !== resolution.resource_version_id) {
            throw provenanceError(403, 'PROVENANCE_SOURCE_RIGHTS_REVOKED', 'The resource no longer has current rights for this provider request.');
          }
        } else if (resolution.source_kind === 'derived_revision') {
          if (input.inputKind !== 'revision_content') {
            throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'Derived revision inputs must use revision_content.');
          }
          await requireRevisionReusable(client, trustedActor, resolution.source_revision_id, {
            allowUnknownLegacyChatHistory: resolution.rights_snapshot?.legacyHistoryException === true,
          });
        } else if (resolution.source_kind === 'user_text') {
          if (input.inputKind !== 'user_prompt'  && input.inputKind !== 'chat_history'  && input.inputKind !== 'other') {
            throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'User-entered text must be recorded as prompt or chat history, not as a verified source.');
          }
        } else if (resolution.source_kind === 'application_context') {
          if (current.run_endpoint !== 'chat' || input.inputKind !== 'application_context'
            || resolution.application_context_record_key_hash === null
            || resolution.application_context_record_key_hash === undefined) {
            throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'Application context must have a hashed record identity and use the chat context input kind.');
          }
        } else if (resolution.source_kind === 'user_attachment') {
          if (current.run_endpoint !== 'chat' || input.inputKind !== 'image_attachment') {
            throw provenanceError(400, 'PROVENANCE_INVALID_MANIFEST', 'Chat attachments must use the image_attachment input kind.');
          }
        } else {
          throw provenanceError(403, 'PROVENANCE_SOURCE_NOT_AUTHORIZED', 'Unverified source claims cannot be included in a provider request.');
        }
        rows.push({
          ...input,
          sourceKind: resolution.source_kind,
          resourceId: resolution.resource_id,
          resourceVersionId: resolution.resource_version_id,
          applicationContextType: resolution.application_context_type,
          applicationContextRecordKeyHash: resolution.application_context_record_key_hash,
          applicationContextVersion: resolution.application_context_version,
          applicationContextUpdatedAt: resolution.application_context_updated_at,
          provenanceStatus: resolution.source_kind === 'derived_revision'
            ? resolution.revision_provenance_status
            : resolution.rights_snapshot?.provenanceStatus ?? null,
        });
      }
      const manifest = rows.map((row, index) => ({
        ordinal: index + 1,
        resolutionId: row.resolutionId,
        sourceKind: row.sourceKind,
        resourceId: row.resourceId,
        resourceVersionId: row.resourceVersionId,
        inputKind: row.inputKind,
        segmentId: row.segmentId,
        contentHash: row.includedContentHash,
        contentLengthBytes: row.contentLengthBytes,
        tokenCount: row.tokenCount,
        extractorVersion: row.extractorVersion,
        applicationContextType: row.applicationContextType,
        applicationContextRecordKeyHash: row.applicationContextRecordKeyHash,
        applicationContextVersion: row.applicationContextVersion,
        applicationContextUpdatedAt: row.applicationContextUpdatedAt,
        provenanceStatus: row.provenanceStatus,
      }));
      const manifestHash = hashContent(manifest);
      if (current.attempt_status === 'provider_started') {
        if (current.manifest_hash !== manifestHash
          || current.provider_input_hash !== normalizedProviderInputHash
          || current.provider_input_length_bytes !== (providerInputLengthBytes ?? null)) {
          throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'This attempt already started with a different manifest.');
        }
        return {
          attemptId: attempt,
          status: current.attempt_status,
          manifestHash,
          providerCallClaimed: false,
        };
      }
      if (current.attempt_status !== 'queued' || current.provider_request_started_at || current.manifest_hash) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'The generation attempt is not ready to start.');
      }
      const activeAttempt = await client.query(
        `SELECT id
           FROM content_generation_attempts
        WHERE run_id = $1 AND status IN ('queued', 'provider_started') AND id <> $2
          LIMIT 1
          FOR UPDATE`,
        [run, attempt],
      );
      if (activeAttempt.rows[0]) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_IN_PROGRESS', 'Another attempt is already processing this generation run.');
      }
      for (const [index, row] of rows.entries()) {
        await client.query(
          `INSERT INTO generation_attempt_inputs
             (id, attempt_id, resolution_id, ordinal, input_kind, segment_id,
              included_content_hash, content_length_bytes, token_count, extractor_version)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            stableUuid('generation-attempt-input', `${attempt}:${index + 1}`),
            attempt, row.resolutionId, index + 1, row.inputKind, row.segmentId,
            row.includedContentHash, row.contentLengthBytes, row.tokenCount, row.extractorVersion,
          ],
        );
        await client.query(
          `UPDATE generation_source_resolutions
              SET selection_status = 'included'
            WHERE id = $1 AND attempt_id = $2`,
          [row.resolutionId, attempt],
        );
      }
      const updated = await client.query(
        `UPDATE content_generation_attempts
            SET status = 'provider_started', provider_request_started_at = now(),
                manifest_hash = $3, provider_input_hash = $4,
                provider_input_length_bytes = $5
          WHERE id = $1 AND run_id = $2 AND status = 'queued'
          RETURNING id, status, manifest_hash, provider_request_started_at,
                    provider_input_hash, provider_input_length_bytes`,
        [attempt, run, manifestHash, normalizedProviderInputHash, providerInputLengthBytes ?? null],
      );
      if (!updated.rows[0]) throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'The generation attempt could not be started.');
      return {
        attemptId: attempt,
        status: updated.rows[0].status,
        manifestHash,
        providerCallClaimed: true,
      };
    });
  }

  async function failGenerationAttempt({ actorUserId, runId, attemptId, errorCode }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    if (typeof errorCode !== 'string' || !/^[A-Z0-9_]{1,120}$/.test(errorCode)) {
      throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'The generation error code is invalid.');
    }
    return transaction(poolProvider, async (client) => {
      const current = await requireRunAttempt(client, actor, run, attempt, { lock: true });
      if (current.attempt_status === 'succeeded'  && current.run_status === 'completed') {
        return current;
      }
      if (!['queued', 'provider_started'].includes(current.attempt_status)) {
        if (current.attempt_status === 'failed'  && current.manifest_hash) return current;
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_CLOSED', 'The generation attempt cannot be failed from its current state.');
      }
      const result = await client.query(
        `UPDATE content_generation_attempts
            SET status = 'failed', completed_at = now(), error_code = $3
          WHERE id = $1 AND run_id = $2
          RETURNING id, run_id, status, manifest_hash, provider_request_started_at, completed_at, error_code`,
        [attempt, run, errorCode],
      );
      return result.rows[0];
    });
  }

  async function completeGenerationAttempt({
    actorUserId,
    runId,
    attemptId,
    outputs,
    responseMetadata,
    client: transactionClient,
  }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    if (!Array.isArray(outputs) || outputs.length === 0 || outputs.length > 50) {
      throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'At least one provider output is required.');
    }
    const normalized = outputs.map((output) => {
      if (typeof output.outputKey !== 'string' || !output.outputKey.trim() || output.outputKey.length > 160) {
        throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'An output key is invalid.');
      }
      return {
        outputKey: output.outputKey.trim(),
        artifactId: assertUuid(output.artifactId, 'artifactId'),
        itemId: assertUuid(output.itemId, 'itemId'),
        itemType: output.itemType ?? 'question',
        itemKey: output.itemKey ?? output.outputKey.trim(),
        operationKey: assertOperationKey(output.operationKey ?? `${attempt}:${output.outputKey}`),
        contentHash: validateContentHash(output.contentHash),
        contentSnapshot: normalizeSnapshot(output.contentSnapshot ?? {}),
        changeKind: output.changeKind ?? 'ai_generated',
        parentRevisionId: output.parentRevisionId,
        outputPayload: output.outputPayload ?? null,
      };
    });
    if (normalized.some((output) => !['ai_generated', 'ai_edited'].includes(output.changeKind))) {
      throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'Provider outputs must be marked as AI-generated or AI-edited.');
    }
    if (new Set(normalized.map((output) => output.outputKey)).size !== normalized.length) {
      throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'Output keys must be unique within an attempt.');
    }
    let normalizedResponseMetadata = null;
    if (responseMetadata !== undefined  && responseMetadata !== null) {
      try {
        const serializedMetadata = JSON.stringify(responseMetadata);
        if (!responseMetadata || typeof responseMetadata !== 'object' || Array.isArray(responseMetadata)
          || Buffer.byteLength(serializedMetadata, 'utf8') > 262144) {
          throw new Error('invalid metadata');
        }
        normalizedResponseMetadata = JSON.parse(serializedMetadata);
      } catch {
        throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'Generation response metadata must be a bounded JSON object.');
      }
    }
    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const current = await requireRunAttempt(client, actor, run, attempt, { lock: true });
      if (current.run_endpoint === 'questions'
         && normalized.some((output) => !output.outputPayload || typeof output.outputPayload !== 'object'
          || Array.isArray(output.outputPayload) || output.itemType !== 'question')) {
        throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'Question-generation outputs require structured question payloads.');
      }
      for (const output of normalized) {
        if (output.outputPayload !== null) {
          let payloadJson;
          try {
            payloadJson = JSON.stringify(output.outputPayload);
          } catch {
            throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'A generation output payload must be valid JSON.');
          }
          if (Buffer.byteLength(payloadJson, 'utf8') > 16 * 1024 * 1024
            || !output.outputPayload || typeof output.outputPayload !== 'object'
            || Array.isArray(output.outputPayload)
            || hashContent(output.outputPayload) !== output.contentHash) {
            throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'A generation output payload is invalid or does not match its content hash.');
          }
          output.outputPayload = JSON.parse(payloadJson);
        }
        if (!ITEM_TYPES.has(output.itemType) || typeof output.itemKey !== 'string'
          || !output.itemKey.trim() || output.itemKey.length > 200) {
          throw provenanceError(400, 'PROVENANCE_INVALID_OUTPUT', 'A generation output item identity is invalid.');
        }
      }
      if (!current.provenance_artifact_id) {
        throw provenanceError(409, 'PROVENANCE_RUN_ARTIFACT_REQUIRED', 'The generation run must have its own provenance artifact before it can store outputs.');
      }
      const runArtifactResult = await client.query(
        `SELECT id, target_kind, target_id, owner_user_id, status
           FROM content_provenance_artifacts
          WHERE id = $1 AND target_kind = 'content_generation_runs'
            AND target_id = $2 AND owner_user_id = $3
          FOR UPDATE`,
        [current.provenance_artifact_id, run, actor],
      );
      if (!runArtifactResult.rows[0]) {
        throw provenanceError(409, 'PROVENANCE_INTEGRITY_VIOLATION', 'The generation run artifact mapping is inconsistent.');
      }
      if (runArtifactResult.rows[0].status === 'tombstoned') {
        throw provenanceError(409, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The generation output is no longer available.');
      }
      for (const output of normalized) {
        if (output.artifactId !== current.provenance_artifact_id) {
          throw provenanceError(409, 'PROVENANCE_OUTPUT_ARTIFACT_MISMATCH', 'A generation output must belong to its run artifact.');
        }
        const insertedItem = await client.query(
          `INSERT INTO content_items (id, artifact_id, item_type, item_key, legacy_key)
           VALUES ($1, $2, $3, $4, $4)
           ON CONFLICT DO NOTHING
           RETURNING id, artifact_id, item_type, item_key`,
          [output.itemId, output.artifactId, output.itemType, output.itemKey.trim()],
        );
        const outputItem = insertedItem.rows[0] ?? (await client.query(
          `SELECT id, artifact_id, item_type, item_key
             FROM content_items
            WHERE artifact_id = $1 AND item_type = $2 AND item_key = $3
            FOR UPDATE`,
          [output.artifactId, output.itemType, output.itemKey.trim()],
        )).rows[0];
        if (!outputItem || outputItem.id !== output.itemId) {
          throw provenanceError(409, 'PROVENANCE_OUTPUT_ITEM_CONFLICT', 'The generation output item identity conflicts with existing content.');
        }
        await requireItem(client, actor, output.artifactId, output.itemId, { lock: true });
      }
      const inputSources = await client.query(
        `SELECT DISTINCT resolution.source_kind,
                resolution.rights_snapshot->>'provenanceStatus' AS resolution_provenance_status,
                revision.provenance_status AS revision_provenance_status
           FROM generation_attempt_inputs input
           JOIN generation_source_resolutions resolution
             ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id
           LEFT JOIN content_revisions revision ON revision.id = resolution.source_revision_id
          WHERE input.attempt_id = $1`,
        [attempt],
      );
      const provenanceStatus = inputSources.rows.some((row) =>
        row.resolution_provenance_status === 'unknown_legacy'
          || row.revision_provenance_status === 'unknown_legacy')
        ? 'unverified'
        : inputSources.rows.some((row) =>
          ['library_resource', 'derived_revision', 'application_context'].includes(row.source_kind))
        ? 'traced'
        : 'unverified';
      if (current.attempt_status === 'succeeded') {
        const existing = await client.query(
          `SELECT output.id, output.output_key, output.artifact_id, output.item_id, output.revision_id,
                  output.output_hash, output.output_payload, revision.change_kind, revision.provenance_status,
                  revision.content_snapshot, revision.parent_revision_id
             FROM content_generation_outputs output
             JOIN content_revisions revision ON revision.id = output.revision_id
            WHERE output.run_id = $1 AND output.attempt_id = $2
            ORDER BY output.output_key`,
          [run, attempt],
        );
        if (existing.rowCount !== normalized.length
          || existing.rows.some((row) => {
            const requested = normalized.find((output) => output.outputKey === row.output_key);
            return !requested || requested.artifactId !== row.artifact_id
              || requested.itemId !== row.item_id || requested.contentHash !== row.output_hash
              || hashContent(requested.outputPayload) !== hashContent(row.output_payload)
              || requested.changeKind !== row.change_kind
              || row.provenance_status !== provenanceStatus
              || stableUuid('content-revision', `${requested.itemId}:${requested.operationKey}`) !== row.revision_id
              || hashContent(requested.contentSnapshot) !== hashContent(row.content_snapshot)
              || (requested.parentRevisionId !== undefined
                 && requested.parentRevisionId !== row.parent_revision_id);
          })) {
          throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The successful attempt already has different outputs.');
        }
        if (normalizedResponseMetadata !== null) {
          const existingMetadata = await client.query(
            'SELECT response_metadata FROM content_generation_runs WHERE id = $1 AND actor_user_id = $2',
            [run, actor],
          );
          if (hashContent(existingMetadata.rows[0]?.response_metadata ?? {}) !== hashContent(normalizedResponseMetadata)) {
            throw provenanceError(409, 'PROVENANCE_IDEMPOTENCY_CONFLICT', 'The successful attempt already has different response metadata.');
          }
        }
        return { attemptId: attempt, status: 'succeeded', outputs: existing.rows };
      }
      if (current.attempt_status !== 'provider_started' || !current.manifest_hash) {
        throw provenanceError(409, 'PROVENANCE_ATTEMPT_NOT_STARTED', 'Only a provider-started attempt can produce outputs.');
      }
      await client.query(
        `UPDATE content_generation_attempts
            SET status = 'succeeded', completed_at = now()
          WHERE id = $1 AND run_id = $2`,
        [attempt, run],
      );
      const createdOutputs = [];
      for (const output of normalized) {
        const revision = await createRevisionInternal(client, {
          actorUserId: actor,
          artifactId: output.artifactId,
          itemId: output.itemId,
          operationKey: output.operationKey,
          contentHash: output.contentHash,
          contentSnapshot: output.contentSnapshot,
          changeKind: output.changeKind,
          provenanceStatus,
          parentRevisionId: output.parentRevisionId,
        });
        const outputId = stableUuid('generation-output', `${attempt}:${output.outputKey}`);
        const inserted = await client.query(
          `INSERT INTO content_generation_outputs
             (id, run_id, attempt_id, actor_user_id, output_key, artifact_id, item_id,
              revision_id, output_hash, output_payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
           ON CONFLICT (run_id, output_key) DO NOTHING
           RETURNING id, run_id, attempt_id, output_key, artifact_id, item_id, revision_id, output_hash, output_payload`,
          [
            outputId, run, attempt, actor, output.outputKey, output.artifactId,
            output.itemId, revision.id, output.contentHash,
            output.outputPayload === null ? null : JSON.stringify(output.outputPayload),
          ],
        );
        if (!inserted.rows[0]) {
          throw provenanceError(409, 'PROVENANCE_OUTPUT_CONFLICT', 'The generation output key already belongs to a different attempt.');
        }
        createdOutputs.push({ ...inserted.rows[0], revision });
      }
      await client.query(
        `UPDATE content_generation_runs
            SET status = 'completed', completed_at = now(), response_metadata = $3::jsonb
          WHERE id = $1 AND actor_user_id = $2`,
        [run, actor, normalizedResponseMetadata === null ? null : JSON.stringify(normalizedResponseMetadata)],
      );
      return { attemptId: attempt, status: 'succeeded', outputs: createdOutputs };
    });
  }

  async function getGenerationAttemptOutputs({ actorUserId, runId, attemptId }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const pool = poolProvider();
    const attemptResult = await pool.query(
      `SELECT run.id AS run_id, run.endpoint, run.status AS run_status,
              run.response_metadata, attempt.id AS attempt_id, attempt.status AS attempt_status,
              attempt.manifest_hash
         FROM content_generation_runs run
         JOIN content_generation_attempts attempt ON attempt.run_id = run.id
        WHERE run.id = $1 AND attempt.id = $2 AND run.actor_user_id = $3`,
      [run, attempt, actor],
    );
    const current = attemptResult.rows[0];
    if (!current) {
      throw provenanceError(404, 'PROVENANCE_ATTEMPT_NOT_FOUND', 'The generation attempt was not found for this actor.');
    }
    if (!['questions', 'generic', 'lesson_plan', 'slides', 'chat'].includes(current.endpoint)) {
      throw provenanceError(404, 'PROVENANCE_ATTEMPT_NOT_FOUND', 'The generation attempt does not expose replayable outputs.');
    }
    if (current.attempt_status !== 'succeeded') {
      return {
        runId: run,
        attemptId: attempt,
        status: current.attempt_status,
        manifestHash: current.manifest_hash,
        responseMetadata: current.response_metadata,
        outputs: [],
      };
    }
    const result = await pool.query(
      `SELECT output.id, output.run_id, output.attempt_id, output.output_key,
              output.artifact_id, output.item_id, output.revision_id,
              output.output_hash, output.output_payload
         FROM content_generation_outputs output
         JOIN content_generation_runs run ON run.id = output.run_id
        WHERE output.run_id = $1 AND output.attempt_id = $2
          AND output.actor_user_id = $3 AND run.endpoint = $4
        ORDER BY output.output_key`,
      [run, attempt, actor, current.endpoint],
    );
    if (!result.rows.length || result.rows.some((output) => (
      !output.output_payload || hashContent(output.output_payload) !== output.output_hash
    ))) {
      throw provenanceError(409, 'PROVENANCE_OUTPUT_PAYLOAD_UNAVAILABLE', 'A stored generation result is incomplete or inconsistent.');
    }
    if (current.endpoint === 'chat') {
      await transaction(poolProvider, async (client) => {
        const runResult = await client.query(
          `SELECT run.chat_conversation_id, run.provenance_artifact_id,
                  artifact.status AS artifact_status, conversation.deleted_at
             FROM content_generation_runs run
             JOIN content_provenance_artifacts artifact
               ON artifact.id = run.provenance_artifact_id
             LEFT JOIN ai_chat_conversations conversation
               ON conversation.id = run.chat_conversation_id
            WHERE run.id = $1 AND run.actor_user_id = $2 AND run.endpoint = 'chat'`,
          [run, actor],
        );
        const chatRun = runResult.rows[0];
        if (!chatRun || chatRun.artifact_status === 'tombstoned' || chatRun.deleted_at) {
          throw provenanceError(410, 'PROVENANCE_CHAT_DELETED', 'The conversation output is no longer available.');
        }
        if (chatRun.artifact_status === 'review_required') {
          throw provenanceError(403, 'PROVENANCE_REUSE_REVIEW_REQUIRED', 'The chat output requires review before reuse.');
        }
        for (const output of result.rows) {
          const outputRevision = await requireRevisionReusable(client, { userId: actor }, output.revision_id, {
            allowUnknownLegacyChatHistory: true,
          });
          if (outputRevision.target_kind !== 'content_generation_runs'
            || output.artifact_id !== chatRun.provenance_artifact_id) {
            throw provenanceError(409, 'PROVENANCE_OUTPUT_MAPPING_INVALID', 'The chat output mapping is inconsistent.');
          }
        }
      });
    }
    return {
      runId: run,
      attemptId: attempt,
      status: current.attempt_status,
      manifestHash: current.manifest_hash,
      responseMetadata: current.response_metadata,
      outputs: result.rows,
    };
  }

  async function getGenerationRunOutputs({ actorUserId, runId, endpoint = 'lesson_plan' }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    if (!['lesson_plan', 'generic', 'slides', 'chat'].includes(endpoint)) {
      throw provenanceError(400, 'PROVENANCE_INVALID_GENERATION', 'The generation endpoint is invalid for output replay.');
    }
    const result = await poolProvider().query(
      `SELECT run.status AS run_status, run.endpoint, attempt.id AS attempt_id
         FROM content_generation_runs run
         JOIN content_generation_attempts attempt ON attempt.run_id = run.id
        WHERE run.id = $1 AND run.actor_user_id = $2
          AND run.endpoint = $3 AND attempt.status = 'succeeded'
        ORDER BY attempt.attempt_no DESC
        LIMIT 1`,
      [run, actor, endpoint],
    );
    if (!result.rows[0] || result.rows[0].run_status !== 'completed') {
      return null;
    }
    return getGenerationAttemptOutputs({
      actorUserId: actor,
      runId: run,
      attemptId: result.rows[0].attempt_id,
    });
  }

  async function persistChatTurnLineage({
    actor,
    conversationId,
    runId,
    attemptId,
    outputId,
    userMessageId,
    assistantMessageId,
    client: transactionClient,
  }) {
    if (!actor || typeof actor !== 'object') {
      throw provenanceError(403, 'PROVENANCE_ROLE_FORBIDDEN', 'This role cannot persist chat lineage.');
    }
    const owner = requireOwner(actor.userId);
    const conversation = assertUuid(conversationId, 'conversationId');
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const output = assertUuid(outputId, 'outputId');
    const userMessage = assertUuid(userMessageId, 'userMessageId');
    const assistantMessage = assertUuid(assistantMessageId, 'assistantMessageId');

    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const conversationResult = await client.query(
        `SELECT id, user_id, user_role, deleted_at
           FROM ai_chat_conversations
          WHERE id = $1 AND user_id = $2 AND user_role = $3
          FOR UPDATE`,
        [conversation, owner, actor.role],
      );
      if (!conversationResult.rows[0] || conversationResult.rows[0].deleted_at) {
        throw provenanceError(404, 'PROVENANCE_CHAT_CONVERSATION_NOT_FOUND', 'The chat conversation is unavailable for this actor.');
      }
      const runResult = await client.query(
        `SELECT id, endpoint, actor_user_id, status, provenance_artifact_id,
                chat_conversation_id
           FROM content_generation_runs
          WHERE id = $1 AND actor_user_id = $2
          FOR UPDATE`,
        [run, owner],
      );
      const runRow = runResult.rows[0];
      if (!runRow || runRow.endpoint !== 'chat' || runRow.status !== 'completed'
        || !runRow.provenance_artifact_id
        || (runRow.chat_conversation_id  && runRow.chat_conversation_id !== conversation)) {
        throw provenanceError(409, 'PROVENANCE_CHAT_RUN_MISMATCH', 'The chat generation run does not match the saved conversation.');
      }
      const outputResult = await client.query(
        `SELECT output.id, output.run_id, output.attempt_id, output.actor_user_id,
                output.output_key, output.artifact_id, output.item_id, output.revision_id,
                output.output_hash, output.output_payload, revision.provenance_status,
                revision.content_hash AS revision_hash
           FROM content_generation_outputs output
           JOIN content_revisions revision ON revision.id = output.revision_id
          WHERE output.id = $1 AND output.run_id = $2 AND output.attempt_id = $3
            AND output.actor_user_id = $4
          FOR UPDATE OF output`,
        [output, run, attempt, owner],
      );
      const outputRow = outputResult.rows[0];
      if (!outputRow || outputRow.output_key !== 'chat-reply'
        || outputRow.artifact_id !== runRow.provenance_artifact_id
        || !outputRow.output_payload
        || hashContent(outputRow.output_payload) !== outputRow.output_hash
        || typeof outputRow.output_payload.reply !== 'string') {
        throw provenanceError(409, 'PROVENANCE_CHAT_OUTPUT_MISMATCH', 'The stored chat output does not match this generation run.');
      }
      const messagesResult = await client.query(
        `SELECT id, conversation_id, sender_role, content, subject, image_content,
                generation_run_id, generation_output_id, provenance_artifact_id
           FROM ai_chat_messages
          WHERE id = ANY($1::uuid[]) AND conversation_id = $2
          FOR UPDATE`,
        [[userMessage, assistantMessage], conversation],
      );
      const byId = new Map(messagesResult.rows.map((row) => [row.id, row]));
      const userRow = byId.get(userMessage);
      const assistantRow = byId.get(assistantMessage);
      if (!userRow || userRow.sender_role !== 'user'
        || !assistantRow || assistantRow.sender_role !== 'assistant'
        || hashContent(assistantRow.content) !== hashContent(outputRow.output_payload.reply)
        || (assistantRow.generation_run_id  && assistantRow.generation_run_id !== run)
        || (assistantRow.generation_output_id  && assistantRow.generation_output_id !== output)
        || (userRow.generation_run_id  && userRow.generation_run_id !== run)) {
        throw provenanceError(409, 'PROVENANCE_CHAT_MESSAGE_MISMATCH', 'The saved chat messages do not match the generation output.');
      }
      const inputResult = await client.query(
        `SELECT input.input_kind, input.included_content_hash, input.content_length_bytes,
                resolution.source_kind
           FROM generation_attempt_inputs input
           JOIN generation_source_resolutions resolution
             ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id
          WHERE input.attempt_id = $1
          ORDER BY input.ordinal`,
        [attempt],
      );
      const promptInput = inputResult.rows.find((row) =>
        row.source_kind === 'user_text'  && row.input_kind === 'user_prompt');
      if (!promptInput || promptInput.included_content_hash !== hashContent(userRow.content)
        || promptInput.content_length_bytes !== Buffer.byteLength(userRow.content, 'utf8')) {
        throw provenanceError(409, 'PROVENANCE_CHAT_PROMPT_MISMATCH', 'The saved user message does not match the provider manifest.');
      }
      const imageInputs = inputResult.rows.filter((row) => row.source_kind === 'user_attachment');
      if (userRow.image_content
        ? imageInputs.length !== 1
          || imageInputs[0].included_content_hash !== hashContent(userRow.image_content)
          || imageInputs[0].content_length_bytes !== userRow.image_content.length
        : imageInputs.length !== 0) {
        throw provenanceError(409, 'PROVENANCE_CHAT_ATTACHMENT_MISMATCH', 'The saved chat attachment does not match the provider manifest.');
      }

      for (const [messageRow, role] of [[userRow, 'user'], [assistantRow, 'assistant']]) {
        const mapping = await verifyTargetOwner(client, 'ai_chat_messages', messageRow.id, owner);
        let artifactId = mapping.provenance_artifact_id;
        if (artifactId) {
          await requireArtifact(client, owner, artifactId, { lock: true });
        } else {
          artifactId = stableUuid('chat-message-artifact', messageRow.id);
          await client.query(
            `INSERT INTO content_provenance_artifacts
               (id, target_kind, target_id, owner_user_id, status)
             VALUES ($1, 'ai_chat_messages', $2, $3, 'active')
             ON CONFLICT (target_kind, target_id) DO NOTHING`,
            [artifactId, messageRow.id, owner],
          );
          const artifactResult = await client.query(
            `SELECT id, owner_user_id, status
               FROM content_provenance_artifacts
              WHERE target_kind = 'ai_chat_messages' AND target_id = $1
              FOR UPDATE`,
            [messageRow.id],
          );
          if (!artifactResult.rows[0] || artifactResult.rows[0].owner_user_id !== owner
            || artifactResult.rows[0].status !== 'active') {
            throw provenanceError(409, 'PROVENANCE_CHAT_ARTIFACT_MISMATCH', 'The chat message provenance artifact is unavailable.');
          }
          artifactId = artifactResult.rows[0].id;
          await client.query(
            `UPDATE ai_chat_messages
                SET provenance_artifact_id = $2
              WHERE id = $1 AND provenance_artifact_id IS NULL`,
            [messageRow.id, artifactId],
          );
        }
        const itemId = stableUuid('chat-message-item', messageRow.id);
        const itemResult = await client.query(
          `INSERT INTO content_items (id, artifact_id, item_type, item_key, legacy_key)
           VALUES ($1, $2, 'chat_message', 'root', 'root')
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [itemId, artifactId],
        );
        if (!itemResult.rows[0]) {
          const existingItem = await client.query(
            `SELECT id FROM content_items
              WHERE artifact_id = $1 AND item_type = 'chat_message' AND item_key = 'root'
              FOR UPDATE`,
            [artifactId],
          );
          if (!existingItem.rows[0] || existingItem.rows[0].id !== itemId) {
            throw provenanceError(409, 'PROVENANCE_CHAT_ITEM_MISMATCH', 'The chat message content item mapping is inconsistent.');
          }
        }
        const messageHash = hashContent(messageRow.content);
        const snapshot = {
          format: 'chat-message-v1',
          senderRole: role,
          contentHash: messageHash,
          ...(role === 'assistant' ? { generationOutputId: output } : {}),
        };
        if (role === 'user') {
          await createRevisionInternal(client, {
            actorUserId: owner,
            artifactId,
            itemId,
            operationKey: `chat:${run}:user`,
            contentHash: messageHash,
            contentSnapshot: snapshot,
            changeKind: 'user_edited',
            provenanceStatus: 'unverified',
          });
        } else {
          await createRevisionInternal(client, {
            actorUserId: owner,
            artifactId,
            itemId,
            operationKey: `chat:${run}:assistant`,
            contentHash: messageHash,
            contentSnapshot: snapshot,
            changeKind: 'ai_generated',
            provenanceStatus: outputRow.provenance_status,
            sourceRevisionId: outputRow.revision_id,
            relationType: 'generated_from',
          });
        }
      }
      await client.query(
        `UPDATE ai_chat_messages
            SET generation_run_id = $3,
                generation_output_id = CASE WHEN id = $2 THEN $4::uuid ELSE NULL::uuid END
          WHERE id = ANY($1::uuid[])`,
        [[userMessage, assistantMessage], assistantMessage, run, output],
      );
      await client.query(
        `UPDATE content_generation_runs
            SET chat_conversation_id = $2
          WHERE id = $1 AND actor_user_id = $3
            AND (chat_conversation_id IS NULL OR chat_conversation_id = $2)`,
        [run, conversation, owner],
      );
      return { conversationId: conversation, outputId: output };
    });
  }

  async function persistGeneratedLessonDraftRevision({
    ownerUserId,
    targetId,
    runId,
    attemptId,
    outputId,
    revisionId,
    contentHash,
    client: transactionClient,
  }) {
    const owner = requireOwner(ownerUserId);
    const target = assertUuid(targetId, 'targetId');
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const output = assertUuid(outputId, 'outputId');
    const sourceRevisionId = assertUuid(revisionId, 'revisionId');
    const draftHash = validateContentHash(contentHash);
    const snapshot = normalizeSnapshot({ format: 'lesson-editor-document-v1', contentHash: draftHash });

    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const targetRow = await verifyTargetOwner(client, 'teacher_lesson_drafts', target, owner);
      const sourceResult = await client.query(
        `SELECT output.id, output.run_id, output.attempt_id, output.output_key,
                output.revision_id, run.endpoint,
                output.artifact_id, output.output_hash, output.output_payload,
                run.response_metadata, attempt.manifest_hash,
                revision.provenance_status, revision.content_hash AS revision_hash,
                artifact.status AS artifact_status
           FROM content_generation_outputs output
           JOIN content_generation_runs run
             ON run.id = output.run_id AND run.provenance_artifact_id = output.artifact_id
           JOIN content_generation_attempts attempt
             ON attempt.id = output.attempt_id AND attempt.run_id = output.run_id
           JOIN content_revisions revision
             ON revision.id = output.revision_id AND revision.artifact_id = output.artifact_id
           JOIN content_provenance_artifacts artifact
             ON artifact.id = output.artifact_id AND artifact.owner_user_id = output.actor_user_id
          WHERE output.id = $1 AND output.run_id = $2 AND output.attempt_id = $3
            AND output.revision_id = $5
            AND output.actor_user_id = $4 AND run.actor_user_id = $4
            AND run.status = 'completed'
            AND ((run.endpoint = 'lesson_plan' AND output.output_key = 'lesson-plan')
              OR (run.endpoint = 'generic' AND output.output_key = 'lesson-material'))
            AND attempt.status = 'succeeded' AND revision.change_kind = 'ai_generated'
          FOR UPDATE OF output, run, attempt`,
        [output, run, attempt, owner, sourceRevisionId],
      );
      const source = sourceResult.rows[0];
      if (!source) {
        throw provenanceError(404, 'PROVENANCE_OUTPUT_NOT_FOUND', 'The lesson output was not found for this owner and generation attempt.');
      }
      const sourceText = source.endpoint === 'lesson_plan'
        ? source.output_payload?.text
        : source.output_payload?.data;
      if (typeof sourceText !== 'string'
        || hashContent(source.output_payload) !== source.output_hash
        || source.revision_hash !== source.output_hash
        || source.artifact_status === 'tombstoned') {
        throw provenanceError(409, 'PROVENANCE_OUTPUT_PAYLOAD_UNAVAILABLE', 'The stored lesson output is incomplete or inconsistent.');
      }

      let artifact;
      if (targetRow.provenance_artifact_id) {
        const existing = await client.query(
          `SELECT id, target_kind, target_id, owner_user_id, status
             FROM content_provenance_artifacts
            WHERE id = $1 AND target_kind = 'teacher_lesson_drafts'
              AND target_id = $2 AND owner_user_id = $3
            FOR UPDATE`,
          [targetRow.provenance_artifact_id, target, owner],
        );
        artifact = existing.rows[0];
        if (!artifact) {
          throw provenanceError(409, 'PROVENANCE_INTEGRITY_VIOLATION', 'The lesson draft artifact mapping is inconsistent.');
        }
      } else {
        const inserted = await client.query(
          `INSERT INTO content_provenance_artifacts
             (id, target_kind, target_id, owner_user_id, status)
           VALUES ($1, 'teacher_lesson_drafts', $2, $3, 'active')
           ON CONFLICT (target_kind, target_id) DO NOTHING
           RETURNING id, target_kind, target_id, owner_user_id, status`,
          [randomUUID(), target, owner],
        );
        artifact = inserted.rows[0] ?? (await client.query(
          `SELECT id, target_kind, target_id, owner_user_id, status
             FROM content_provenance_artifacts
            WHERE target_kind = 'teacher_lesson_drafts' AND target_id = $1
            FOR UPDATE`,
          [target],
        )).rows[0];
        if (!artifact || artifact.owner_user_id !== owner || artifact.status === 'tombstoned') {
          throw provenanceError(409, 'PROVENANCE_TARGET_ALREADY_LINKED', 'The lesson draft could not be linked to its provenance artifact.');
        }
        const linked = await client.query(
          `UPDATE teacher_lesson_drafts
              SET provenance_artifact_id = $2
            WHERE id = $1 AND teacher_user_id = $3
              AND (provenance_artifact_id IS NULL OR provenance_artifact_id = $2)
            RETURNING id`,
          [target, artifact.id, owner],
        );
        if (linked.rowCount !== 1) {
          throw provenanceError(409, 'PROVENANCE_TARGET_ALREADY_LINKED', 'The lesson draft could not be linked to this provenance artifact.');
        }
      }
      if (artifact.status === 'tombstoned') {
        throw provenanceError(409, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The lesson draft artifact is no longer available.');
      }

      const insertedItem = await client.query(
        `INSERT INTO content_items (id, artifact_id, item_type, item_key)
         VALUES ($1, $2, 'document', 'root')
         ON CONFLICT (artifact_id, item_type, item_key) DO NOTHING
         RETURNING id, artifact_id, item_type, item_key`,
        [randomUUID(), artifact.id],
      );
      const item = insertedItem.rows[0] ?? (await client.query(
        `SELECT id, artifact_id, item_type, item_key
           FROM content_items
          WHERE artifact_id = $1 AND item_type = 'document' AND item_key = 'root'
          FOR UPDATE`,
        [artifact.id],
      )).rows[0];
      if (!item) throw provenanceError(409, 'PROVENANCE_ITEM_CONFLICT', 'The lesson draft content item could not be created.');

      const latestResult = await client.query(
        `SELECT id, content_hash, content_snapshot, provenance_status
           FROM content_revisions
          WHERE item_id = $1
          ORDER BY revision_no DESC
          LIMIT 1
          FOR UPDATE`,
        [item.id],
      );
      const latest = latestResult.rows[0] ?? null;
      const revisionSnapshot = normalizeSnapshot({
        ...snapshot,
        copiedFromRevisionId: source.revision_id,
        sourceHash: source.output_hash,
      });
      if (latest?.content_hash === draftHash
         && hashContent(latest.content_snapshot) === hashContent(revisionSnapshot)) {
        return {
          artifact,
          item,
          revision: latest,
          generation: {
            runId: run,
            attemptId: attempt,
            outputId: output,
            revisionId: source.revision_id,
            manifestHash: source.manifest_hash,
          },
        };
      }
      const sameSource = latest?.content_snapshot?.copiedFromRevisionId === source.revision_id;
      const revision = await createRevisionInternal(client, {
        actorUserId: owner,
        artifactId: artifact.id,
        itemId: item.id,
        operationKey: `lesson-draft:${hashContent({
          target,
          contentHash: draftHash,
          parentRevisionId: latest?.id ?? null,
          sourceRevisionId: source.revision_id,
        })}`,
        contentHash: draftHash,
        contentSnapshot: revisionSnapshot,
        changeKind: sameSource ? 'user_edited' : 'copied',
        provenanceStatus: source.provenance_status,
        parentRevisionId: latest?.id ?? null,
        ...(sameSource ? {} : {
          sourceRevisionId: source.revision_id,
          relationType: 'copied_from',
          allowReviewRequiredSource: true,
        }),
      });
      return {
        artifact,
        item,
        revision,
        generation: {
          runId: run,
          attemptId: attempt,
          outputId: output,
          revisionId: source.revision_id,
          manifestHash: source.manifest_hash,
        },
      };
    });
  }

  async function persistTeacherLessonDraftRevision({
    ownerUserId,
    targetId,
    contentHash,
    targetIsNew = false,
    client: transactionClient,
  }) {
    const owner = requireOwner(ownerUserId);
    const target = assertUuid(targetId, 'targetId');
    const draftHash = validateContentHash(contentHash);
    const snapshot = normalizeSnapshot({
      format: 'lesson-editor-document-v1',
      contentHash: draftHash,
    });

    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const targetRow = await verifyTargetOwner(client, 'teacher_lesson_drafts', target, owner);
      const initialProvenanceStatus = targetIsNew ? 'unverified' : 'unknown_legacy';
      const { artifact, item } = await createArtifactForTarget({
        ownerUserId: owner,
        targetKind: 'teacher_lesson_drafts',
        targetId: target,
        contentHash: draftHash,
        contentSnapshot: snapshot,
        initialChangeKind: targetIsNew ? 'user_edited' : 'unknown_legacy',
        initialProvenanceStatus,
        reuseExistingTarget: true,
        client,
      });
      if (targetRow.provenance_artifact_id
         && targetRow.provenance_artifact_id !== artifact.id) {
        throw provenanceError(409, 'PROVENANCE_TARGET_ALREADY_LINKED', 'The lesson draft is linked to another provenance artifact.');
      }

      const latestResult = await client.query(
        `SELECT id, content_hash, content_snapshot
           FROM content_revisions
          WHERE item_id = $1
          ORDER BY revision_no DESC
          LIMIT 1
          FOR UPDATE`,
        [item.id],
      );
      const latest = latestResult.rows[0];
      if (!latest) {
        throw provenanceError(409, 'PROVENANCE_TARGET_REVISION_MISSING', 'The lesson draft provenance revision is missing.');
      }
      if (latest.content_hash === draftHash
         && hashContent(latest.content_snapshot) === hashContent(snapshot)) {
        return { artifact, item, revision: latest };
      }

      const revision = await createRevisionInternal(client, {
        actorUserId: owner,
        artifactId: artifact.id,
        itemId: item.id,
        operationKey: `lesson-draft:${hashContent({
          target,
          contentHash: draftHash,
          parentRevisionId: latest.id,
        })}`,
        contentHash: draftHash,
        contentSnapshot: snapshot,
        changeKind: 'user_edited',
        provenanceStatus: 'unverified',
        parentRevisionId: latest.id,
      });
      return { artifact, item, revision };
    });
  }

  async function getTeacherLessonDraftGeneration({ ownerUserId, targetId, client: transactionClient }) {
    const owner = requireOwner(ownerUserId);
    const target = assertUuid(targetId, 'targetId');
    const client = transactionClient ?? poolProvider();
    const result = await client.query(
      `WITH RECURSIVE draft_item AS (
         SELECT item.id
           FROM teacher_lesson_drafts draft
           JOIN content_provenance_artifacts artifact
             ON artifact.id = draft.provenance_artifact_id
           JOIN content_items item
             ON item.artifact_id = artifact.id AND item.item_type = 'document' AND item.item_key = 'root'
          WHERE draft.id = $1 AND draft.teacher_user_id = $2
       ), latest_revision AS (
         SELECT revision.id, revision.parent_revision_id
           FROM content_revisions revision
           JOIN draft_item item ON item.id = revision.item_id
          ORDER BY revision.revision_no DESC
          LIMIT 1
       ), lineage AS (
         SELECT revision.id, revision.parent_revision_id, 0 AS depth
           FROM latest_revision revision
         UNION ALL
         SELECT parent.id, parent.parent_revision_id, lineage.depth + 1
           FROM content_revisions parent
           JOIN lineage ON lineage.parent_revision_id = parent.id
       )
       SELECT output.run_id, output.attempt_id, output.id AS output_id,
              output.revision_id, attempt.manifest_hash
         FROM lineage
         JOIN content_revision_relations relation
           ON relation.derived_revision_id = lineage.id AND relation.relation_type = 'copied_from'
         JOIN content_generation_outputs output ON output.revision_id = relation.source_revision_id
         JOIN content_generation_runs run
           ON run.id = output.run_id AND run.actor_user_id = $2
          AND ((run.endpoint = 'lesson_plan' AND output.output_key = 'lesson-plan')
            OR (run.endpoint = 'generic' AND output.output_key = 'lesson-material'))
         JOIN content_generation_attempts attempt
           ON attempt.id = output.attempt_id AND attempt.run_id = output.run_id
        WHERE output.actor_user_id = $2
        ORDER BY lineage.depth
        LIMIT 1`,
      [target, owner],
    );
    const generation = result.rows[0];
    return generation ? {
      runId: generation.run_id,
      attemptId: generation.attempt_id,
      outputId: generation.output_id,
      revisionId: generation.revision_id,
      manifestHash: generation.manifest_hash,
    } : null;
  }

  async function loadReadableResources(client, actor, resourceIds) {
    const ids = [...new Set(resourceIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const result = await client.query(
      `SELECT resource.id, resource.title, true AS can_access, resource.source_type, resource.author, resource.source_url,
              resource.license_type, resource.copyright_status, resource.access_scope,
              resource.ai_processing_allowed, resource.rights_notes,
              latest.id AS version_id, latest.version_no,
              latest.source_type AS version_source_type, latest.author AS version_author,
              latest.source_url AS version_source_url, latest.license_type AS version_license_type,
              latest.copyright_status AS version_copyright_status,
              latest.access_scope AS version_access_scope,
              latest.ai_processing_allowed AS version_ai_processing_allowed,
              latest.rights_notes AS version_rights_notes
         FROM class_learning_resources resource
         JOIN classes classroom ON classroom.id = resource.class_id
                              AND classroom.school_id = resource.school_id
         JOIN schools school ON school.id = resource.school_id AND school.status = 'active'
         LEFT JOIN LATERAL (
           SELECT version.id, version.version_no, version.source_type, version.author,
                  version.source_url, version.license_type, version.copyright_status,
                  version.access_scope, version.ai_processing_allowed, version.rights_notes
             FROM class_learning_resource_versions version
            WHERE version.resource_id = resource.id
            ORDER BY version.version_no DESC
            LIMIT 1
         ) latest ON true
        WHERE resource.id = ANY($1::uuid[]) AND resource.deleted_at IS NULL
          AND classroom.status = 'active'
          AND (
            (resource.teacher_user_id = $2 AND $3 = 'lecturer' AND EXISTS (
              SELECT 1 FROM teacher_class_assignments assignment
               WHERE assignment.class_id = resource.class_id
                 AND assignment.teacher_user_id = $2
                 AND assignment.school_id = resource.school_id
                 AND lower(trim(assignment.subject)) = lower(trim(resource.subject))
                 AND assignment.revoked_at IS NULL
            ))
            OR ($3 = 'student' AND resource.access_scope = 'class' AND EXISTS (
              SELECT 1 FROM class_memberships membership
               WHERE membership.class_id = resource.class_id
                 AND membership.student_user_id = $2
                 AND membership.status = 'active'
            ))
          )`,
      [ids, actor.userId, actor.role],
    );
    return new Map(result.rows.map((row) => [row.id, row]));
  }

  function presentCurrentRights(resource) {
    const aiProcessingAllowed = hasCurrentAiRights(resource);
    return {
      status: aiProcessingAllowed ? 'allowed' : 'review_required',
      aiProcessingAllowed,
    };
  }

  function presentCapturedRights(snapshot) {
    const allowedKeys = new Set([
      'sourceType',
      'author',
      'sourceUrl',
      'licenseType',
      'copyrightStatus',
      'accessScope',
      'aiProcessingAllowed',
      'rightsNotes',
      'versionId',
      'versionNo',
      'policyVersion',
    ]);
    return Object.fromEntries(
      Object.entries(snapshot ?? {}).filter(([key]) => allowedKeys.has(key)),
    );
  }

  async function getRevisionReadDetails(ownerUserId, artifactId, revisions) {
    const owner = requireOwner(ownerUserId);
    const artifact = assertUuid(artifactId, 'artifactId');
    const rows = revisions.filter(Boolean);
    const details = new Map(rows.map((revision) => [revision.id, {
      relations: [],
      sources: [],
      generation: null,
      generationOutputPayload: null,
      reviewRequired: revision.provenance_status === 'review_required',
    }]));
    if (!rows.length) return details;

    const revisionIds = rows.map((revision) => revision.id);
    const client = poolProvider();
    const generations = await client.query(
      `WITH RECURSIVE revision_lineage(root_revision_id, revision_id, depth, visited) AS (
         SELECT revision.id, revision.id, 0, ARRAY[revision.id]::uuid[]
           FROM content_revisions revision
           JOIN content_provenance_artifacts artifact ON artifact.id = revision.artifact_id
          WHERE revision.id = ANY($1::uuid[]) AND artifact.owner_user_id = $2
         UNION ALL
         SELECT lineage.root_revision_id, source.id, lineage.depth + 1,
                lineage.visited || source.id
           FROM revision_lineage lineage
           CROSS JOIN LATERAL (
             SELECT current.parent_revision_id AS source_revision_id
               FROM content_revisions current
              WHERE current.id = lineage.revision_id
                AND current.parent_revision_id IS NOT NULL
             UNION
             SELECT relation.source_revision_id
               FROM content_revision_relations relation
              WHERE relation.derived_revision_id = lineage.revision_id
           ) edge
           JOIN content_revisions source ON source.id = edge.source_revision_id
           JOIN content_provenance_artifacts source_artifact
             ON source_artifact.id = source.artifact_id AND source_artifact.owner_user_id = $2
          WHERE NOT source.id = ANY(lineage.visited)
       )
       SELECT DISTINCT ON (lineage.root_revision_id)
              lineage.root_revision_id, source_revision.id AS origin_revision_id,
              source_revision.created_at AS generation_created_at,
              output.id AS output_id, output.run_id, output.attempt_id,
              output.output_key,
              CASE WHEN source_revision.item_type = 'question' THEN output.output_payload END AS output_payload,
              run.response_metadata, run.endpoint, run.status AS run_status,
              attempt.attempt_no, attempt.status AS attempt_status, attempt.manifest_hash
         FROM revision_lineage lineage
         JOIN content_revisions source_revision ON source_revision.id = lineage.revision_id
         JOIN content_generation_outputs output
           ON output.revision_id = source_revision.id
          AND output.artifact_id = source_revision.artifact_id
          AND output.actor_user_id = $2
         JOIN content_generation_runs run
           ON run.id = output.run_id AND run.actor_user_id = $2
         JOIN content_generation_attempts attempt
           ON attempt.id = output.attempt_id AND attempt.run_id = output.run_id
        ORDER BY lineage.root_revision_id, lineage.depth, output.created_at DESC, output.id`,
      [revisionIds, owner],
    );
    const generationByRevision = new Map();
    for (const row of generations.rows) {
      const generation = {
        runId: row.run_id,
        attemptId: row.attempt_id,
        attemptNo: row.attempt_no,
        outputId: row.output_id,
        outputKey: row.output_key,
        endpoint: row.endpoint,
        runStatus: row.run_status,
        attemptStatus: row.attempt_status,
        manifestHash: row.manifest_hash,
        sourceStatus: ['grounded', 'no_grounded_sources', 'not_requested'].includes(row.response_metadata?.sourceStatus)
          ? row.response_metadata.sourceStatus
          : null,
        revisionId: row.origin_revision_id,
        generatedAt: row.generation_created_at,
      };
      generationByRevision.set(row.root_revision_id, generation);
      details.get(row.root_revision_id).generation = generation;
      details.get(row.root_revision_id).generationOutputPayload = row.output_payload;
      const outputSources = Array.isArray(row.response_metadata?.sources)
        ? row.response_metadata.sources
        : [];
      for (const source of outputSources) {
        if (typeof source?.url !== 'string' || typeof source?.title !== 'string') continue;
        try {
          const url = new URL(source.url);
          if (url.protocol !== 'https:' || !source.title.trim()) continue;
          details.get(row.root_revision_id).sources.push({
            sourceKind: 'google_search_grounding',
            sourceType: 'web',
            title: source.title.trim().slice(0, 300),
            sourceUrl: url.href,
            ...(typeof source.citation === 'string'  && source.citation.trim()
              ? { citation: source.citation.trim().slice(0, 1500) }
              : {}),
          });
        } catch {
          continue;
        }
      }
    }

    const relations = await client.query(
      `SELECT relation.derived_revision_id, relation.relation_type,
              source.id AS source_revision_id, source.revision_no,
              source.change_kind, source.provenance_status,
              source_artifact.status AS source_artifact_status
         FROM content_revision_relations relation
         JOIN content_revisions derived ON derived.id = relation.derived_revision_id
         JOIN content_revisions source ON source.id = relation.source_revision_id
         JOIN content_provenance_artifacts source_artifact
           ON source_artifact.id = source.artifact_id
        WHERE relation.derived_revision_id = ANY($1::uuid[])
          AND derived.artifact_id = $2
          AND source_artifact.owner_user_id = $3
        ORDER BY relation.created_at, relation.id`,
      [revisionIds, artifact, owner],
    );
    for (const row of relations.rows) {
      const entry = details.get(row.derived_revision_id);
      if (!entry) continue;
      entry.relations.push({
        type: row.relation_type,
        sourceRevisionId: row.source_revision_id,
        revisionNo: row.revision_no,
        changeKind: row.change_kind,
        provenanceStatus: row.provenance_status,
      });
      if (row.source_artifact_status === 'review_required'
        || row.provenance_status === 'review_required') entry.reviewRequired = true;
    }

    const directClaims = await client.query(
      `SELECT source.revision_id, claim.id AS source_claim_id, claim.source_kind,
              claim.title, claim.author, claim.source_url, claim.license_type,
              claim.rights_notes, claim.verification_status
         FROM content_revision_sources source
         JOIN content_revisions revision
           ON revision.id = source.revision_id
          AND revision.item_id = source.item_id
          AND revision.artifact_id = source.artifact_id
         JOIN provenance_source_claims claim
           ON claim.id = source.source_claim_id
          AND claim.owner_user_id = source.owner_user_id
        WHERE source.revision_id = ANY($1::uuid[])
          AND source.artifact_id = $2 AND source.owner_user_id = $3
        ORDER BY source.created_at, source.id`,
      [revisionIds, artifact, owner],
    );
    for (const row of directClaims.rows) {
      details.get(row.revision_id)?.sources.push({
        sourceKind: row.source_kind,
        sourceClaimId: row.source_claim_id,
        title: row.title,
        author: row.author,
        sourceUrl: row.source_url,
        licenseType: row.license_type,
        rightsNotes: row.rights_notes,
        verificationStatus: row.verification_status,
      });
    }

    const generationRoots = [...generationByRevision.entries()];
    if (generationRoots.length) {
      const inputSources = await client.query(
        `WITH selected(root_revision_id, attempt_id) AS (
           SELECT * FROM unnest($1::uuid[], $2::uuid[])
         )
         SELECT selected.root_revision_id, resolution.id AS resolution_id,
                resolution.source_kind, resolution.resolution_status,
                resolution.selection_status, resolution.checked_at,
                resolution.resource_id, resolution.resource_version_id,
                resolution.source_claim_id, resolution.source_revision_id,
                resolution.rights_snapshot,
                claim.source_kind AS claim_source_kind, claim.title AS claim_title,
                claim.author AS claim_author, claim.source_url AS claim_source_url,
                claim.license_type AS claim_license_type, claim.rights_notes AS claim_rights_notes,
                claim.verification_status AS claim_verification_status,
                source_revision.revision_no AS source_revision_no,
                source_revision.change_kind AS source_change_kind,
                source_revision.provenance_status AS source_provenance_status,
                source_artifact.owner_user_id AS source_owner_user_id,
                source_artifact.status AS source_artifact_status
           FROM selected
           JOIN generation_attempt_inputs input ON input.attempt_id = selected.attempt_id
           JOIN generation_source_resolutions resolution
             ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id
           LEFT JOIN provenance_source_claims claim
             ON claim.id = resolution.source_claim_id AND claim.owner_user_id = $3
           LEFT JOIN content_revisions source_revision
             ON source_revision.id = resolution.source_revision_id
           LEFT JOIN content_provenance_artifacts source_artifact
             ON source_artifact.id = source_revision.artifact_id
          WHERE resolution.source_kind IN ('library_resource', 'source_claim', 'derived_revision')
          ORDER BY selected.root_revision_id, resolution.checked_at, resolution.id`,
        [
          generationRoots.map(([revisionId]) => revisionId),
          generationRoots.map(([, generation]) => generation.attemptId),
          owner,
        ],
      );
      const resources = await loadReadableResources(
        client,
        { userId: owner, role: 'lecturer' },
        inputSources.rows
          .filter((row) => row.source_kind === 'library_resource')
          .map((row) => row.resource_id),
      );
      for (const row of inputSources.rows) {
        const entry = details.get(row.root_revision_id);
        if (!entry) continue;
        if (row.source_kind === 'library_resource') {
          const resource = resources.get(row.resource_id);
          if (!resource) {
            entry.sources.push({
              sourceKind: 'library_resource',
              resolutionStatus: row.resolution_status,
              selectionStatus: row.selection_status,
              currentRights: { status: 'unavailable' },
            });
            entry.reviewRequired = true;
            continue;
          }
          const currentRights = presentCurrentRights(resource);
          const resourceSummary = {
            id: resource.id,
            title: resource.title,
            sourceType: resource.source_type,
            author: resource.author,
            sourceUrl: resource.source_url,
            licenseType: resource.license_type,
            copyrightStatus: resource.copyright_status,
            accessScope: resource.access_scope,
            aiProcessingAllowed: resource.ai_processing_allowed,
            versionId: resource.version_id,
            versionNo: resource.version_no,
          };
          if (!currentRights.aiProcessingAllowed) {
            entry.sources.push({
              sourceKind: 'library_resource',
              resolutionStatus: row.resolution_status,
              selectionStatus: row.selection_status,
              resource: resourceSummary,
              capturedRights: presentCapturedRights(row.rights_snapshot),
              currentRights,
            });
            entry.reviewRequired = true;
            continue;
          }
          entry.sources.push({
            sourceKind: 'library_resource',
            resolutionStatus: row.resolution_status,
            selectionStatus: row.selection_status,
            checkedAt: row.checked_at,
            resource: resourceSummary,
            capturedRights: presentCapturedRights(row.rights_snapshot),
            currentRights,
          });
        } else if (row.source_kind === 'source_claim'  && row.source_claim_id
           && row.claim_verification_status === 'unverified') {
          entry.sources.push({
            sourceKind: row.claim_source_kind,
            resolutionStatus: row.resolution_status,
            selectionStatus: row.selection_status,
            checkedAt: row.checked_at,
            sourceClaimId: row.source_claim_id,
            title: row.claim_title,
            author: row.claim_author,
            sourceUrl: row.claim_source_url,
            licenseType: row.claim_license_type,
            rightsNotes: row.claim_rights_notes,
            verificationStatus: 'unverified',
          });
        } else if (row.source_kind === 'derived_revision'
           && row.source_revision_id  && row.source_owner_user_id === owner) {
          entry.sources.push({
            sourceKind: 'derived_revision',
            resolutionStatus: row.resolution_status,
            selectionStatus: row.selection_status,
            checkedAt: row.checked_at,
            sourceRevisionId: row.source_revision_id,
            revisionNo: row.source_revision_no,
            changeKind: row.source_change_kind,
            provenanceStatus: row.source_provenance_status,
          });
          if (row.source_artifact_status === 'review_required'
            || row.source_provenance_status === 'review_required') entry.reviewRequired = true;
        }
      }
    }

    for (const entry of details.values()) {
      const seen = new Set();
      entry.sources = entry.sources.filter((source) => {
        const key = source.sourceClaimId
          ? `claim:${source.sourceClaimId}`
          : source.sourceKind === 'google_search_grounding'  && source.sourceUrl
            ? `grounding:${source.sourceUrl}`
          : source.resource?.id
            ? `resource:${source.resource.id}:${source.resource.versionId}`
            : source.sourceRevisionId
              ? `revision:${source.sourceRevisionId}`
              : `${source.sourceKind}:${source.resolutionStatus}:${source.currentRights?.status ?? ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    return details;
  }

  function presentRevision(revision, details, isCurrent = false) {
    if (!revision) return null;
    const readDetails = details.get(revision.id) ?? {
      relations: [],
      sources: [],
      generation: null,
      reviewRequired: revision.provenance_status === 'review_required',
    };
    return {
      id: revision.id,
      revisionNo: revision.revision_no,
      createdAt: revision.created_at,
      createdBy: revision.created_by,
      changeKind: revision.change_kind,
      provenanceStatus: revision.provenance_status,
      contentHash: revision.content_hash,
      ...(isCurrent ? { metadata: allowlistedSnapshotMetadata(revision.content_snapshot ?? {}) } : {
        contentSnapshot: allowlistedSnapshotMetadata(revision.content_snapshot ?? {}),
      }),
      parentRevisionId: revision.parent_revision_id,
      relations: readDetails.relations,
      generation: readDetails.generation,
      sources: readDetails.sources,
      reviewRequired: readDetails.reviewRequired,
    };
  }

  async function resolveTeacherLessonDraftProvenanceTarget(ownerUserId, targetId) {
    const owner = requireOwner(ownerUserId);
    const target = assertUuid(targetId, 'targetId');
    const result = await poolProvider().query(
      `SELECT draft.id AS target_id, artifact.id AS artifact_id,
              artifact.status AS artifact_status, artifact.updated_at AS artifact_updated_at,
              item.id AS item_id
         FROM teacher_lesson_drafts draft
         LEFT JOIN content_provenance_artifacts artifact
           ON artifact.id = draft.provenance_artifact_id
          AND artifact.target_kind = 'teacher_lesson_drafts'
          AND artifact.target_id = draft.id
          AND artifact.owner_user_id = draft.teacher_user_id
         LEFT JOIN content_items item
           ON item.artifact_id = artifact.id AND item.item_type = 'document' AND item.item_key = 'root'
        WHERE draft.id = $1 AND draft.teacher_user_id = $2`,
      [target, owner],
    );
    const row = result.rows[0];
    if (!row) {
      throw provenanceError(404, 'PROVENANCE_TARGET_NOT_FOUND', 'The lesson draft was not found for this owner.');
    }
    if (!row.artifact_id || !row.item_id) {
      throw provenanceError(409, 'PROVENANCE_TARGET_NOT_INITIALIZED', 'The lesson draft has no complete provenance record.');
    }
    if (row.artifact_status === 'tombstoned') {
      throw provenanceError(410, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The lesson draft provenance is no longer available.');
    }
    return row;
  }

  async function getTeacherLessonDraftProvenance({ ownerUserId, targetId }) {
    const target = await resolveTeacherLessonDraftProvenanceTarget(ownerUserId, targetId);
    const latest = await poolProvider().query(
      `SELECT id, revision_no, parent_revision_id, change_kind, provenance_status,
              content_hash, content_snapshot, created_by, created_at
         FROM content_revisions
        WHERE artifact_id = $1 AND item_id = $2
        ORDER BY revision_no DESC
        LIMIT 1`,
      [target.artifact_id, target.item_id],
    );
    const revision = latest.rows[0] ?? null;
    const details = await getRevisionReadDetails(ownerUserId, target.artifact_id, [revision]);
    const revisionDetails = revision ? details.get(revision.id) : null;
    const reviewRequired = target.artifact_status === 'review_required'
      || Boolean(revisionDetails?.reviewRequired);
    return {
      artifact: {
        status: target.artifact_status,
        updatedAt: target.artifact_updated_at,
      },
      currentRevision: presentRevision(revision, details, true),
      generation: revisionDetails?.generation ?? null,
      sources: revisionDetails?.sources ?? [],
      rights: { reviewRequired },
    };
  }

  async function listTeacherLessonDraftRevisions({
    ownerUserId,
    targetId,
    beforeRevisionNo,
    limit,
  }) {
    const before = readPageInteger(beforeRevisionNo, {
      field: 'beforeRevisionNo',
      defaultValue: undefined,
    });
    const pageSize = readPageInteger(limit, {
      field: 'limit',
      defaultValue: 25,
      maximum: 100,
    });
    const target = await resolveTeacherLessonDraftProvenanceTarget(ownerUserId, targetId);
    const [current, page] = await Promise.all([
      poolProvider().query(
        `SELECT id
           FROM content_revisions
          WHERE artifact_id = $1 AND item_id = $2
          ORDER BY revision_no DESC
          LIMIT 1`,
        [target.artifact_id, target.item_id],
      ),
      poolProvider().query(
        `SELECT id, revision_no, parent_revision_id, change_kind, provenance_status,
                content_hash, content_snapshot, created_by, created_at
           FROM content_revisions
          WHERE artifact_id = $1 AND item_id = $2
            AND ($3::integer IS NULL OR revision_no < $3)
          ORDER BY revision_no DESC
          LIMIT $4`,
        [target.artifact_id, target.item_id, before ?? null, pageSize + 1],
      ),
    ]);
    const hasMore = page.rows.length > pageSize;
    const revisions = hasMore ? page.rows.slice(0, pageSize) : page.rows;
    const details = await getRevisionReadDetails(ownerUserId, target.artifact_id, revisions);
    return {
      currentRevisionId: current.rows[0]?.id ?? null,
      revisions: revisions.map((revision) => presentRevision(revision, details)),
      nextBeforeRevisionNo: hasMore ? revisions[revisions.length - 1].revision_no : null,
    };
  }

  async function getTeacherAssessmentProvenance({
    ownerUserId,
    schoolId,
    kind,
    clientId,
    questionsAfterPosition,
    questionsLimit,
  }) {
    const owner = requireOwner(ownerUserId);
    const school = assertUuid(schoolId, 'schoolId');
    if (!['exam', 'assignment'].includes(kind)
      || typeof clientId !== 'string' || !clientId.trim() || clientId.length > 160) {
      throw provenanceError(400, 'PROVENANCE_INVALID_INPUT', 'The assessment kind or identifier is invalid.');
    }
    const afterPosition = readPageInteger(questionsAfterPosition, {
      field: 'questionsAfterPosition',
      defaultValue: 0,
      allowZero: true,
    });
    const pageSize = readPageInteger(questionsLimit, {
      field: 'questionsLimit',
      defaultValue: 100,
      maximum: 500,
    });
    const targetResult = await poolProvider().query(
      `SELECT assessment.id AS target_id, assessment.payload,
              artifact.id AS artifact_id,
              artifact.status AS artifact_status, artifact.updated_at AS artifact_updated_at,
              item.id AS assessment_item_id
         FROM teacher_assessments assessment
         LEFT JOIN content_provenance_artifacts artifact
           ON artifact.id = assessment.provenance_artifact_id
          AND artifact.target_kind = 'teacher_assessments'
          AND artifact.target_id = assessment.id
          AND artifact.owner_user_id = assessment.teacher_user_id
         LEFT JOIN content_items item
           ON item.artifact_id = artifact.id AND item.item_type = 'assessment' AND item.item_key = 'root'
        WHERE assessment.teacher_user_id = $1 AND assessment.school_id = $2
          AND assessment.kind = $3 AND assessment.client_id = $4`,
      [owner, school, kind, clientId],
    );
    const target = targetResult.rows[0];
    if (!target) {
      throw provenanceError(404, 'PROVENANCE_TARGET_NOT_FOUND', 'The assessment was not found for this owner.');
    }
    if (!target.artifact_id || !target.assessment_item_id) {
      throw provenanceError(409, 'PROVENANCE_TARGET_NOT_INITIALIZED', 'The assessment has no complete provenance record.');
    }
    if (target.artifact_status === 'tombstoned') {
      throw provenanceError(410, 'PROVENANCE_ARTIFACT_TOMBSTONED', 'The assessment provenance is no longer available.');
    }
    const latest = await poolProvider().query(
      `SELECT id, revision_no, parent_revision_id, change_kind, provenance_status,
              content_hash, content_snapshot, created_by, created_at
         FROM content_revisions
        WHERE artifact_id = $1 AND item_id = $2 AND item_type = 'assessment'
        ORDER BY revision_no DESC
        LIMIT 1`,
      [target.artifact_id, target.assessment_item_id],
    );
    const assessmentRevision = latest.rows[0] ?? null;
    const assessmentVersions = assessmentRevision
      ? await poolProvider().query(
        `SELECT revision_id, revision_no, title, payload, sections, created_at
           FROM teacher_assessment_content_snapshots
          WHERE assessment_id = $1 AND is_restorable
          ORDER BY revision_no DESC
          LIMIT 3`,
        [target.target_id],
      )
      : { rows: [] };
    let total = 0;
    let memberRows = [];
    if (assessmentRevision) {
      const [count, members] = await Promise.all([
        poolProvider().query(
          `SELECT count(*)::int AS total
             FROM content_revision_members member
            WHERE member.assessment_revision_id = $1
              AND member.assessment_item_id = $2 AND member.artifact_id = $3`,
          [assessmentRevision.id, target.assessment_item_id, target.artifact_id],
        ),
        poolProvider().query(
          `SELECT member.position, member.question_item_id,
                  question_item.id AS verified_question_item_id,
                  question_revision.id AS revision_id, question_revision.revision_no,
                  question_revision.change_kind, question_revision.provenance_status,
                  question_revision.parent_revision_id, question_revision.content_hash,
                  question_revision.content_snapshot, question_revision.created_by,
                  question_revision.created_at
             FROM content_revision_members member
             LEFT JOIN content_items question_item
               ON question_item.id = member.question_item_id
              AND question_item.artifact_id = $3 AND question_item.item_type = 'question'
             LEFT JOIN content_revisions question_revision
               ON question_revision.id = member.question_revision_id
              AND question_revision.item_id = member.question_item_id
              AND question_revision.artifact_id = $3
              AND question_revision.item_type = 'question'
            WHERE member.assessment_revision_id = $1
              AND member.assessment_item_id = $2 AND member.artifact_id = $3
              AND member.position > $4
            ORDER BY member.position
            LIMIT $5`,
          [assessmentRevision.id, target.assessment_item_id, target.artifact_id, afterPosition, pageSize + 1],
        ),
      ]);
      total = count.rows[0]?.total ?? 0;
      memberRows = members.rows;
      if (memberRows.some((member) => !member.verified_question_item_id || !member.revision_id)) {
        throw provenanceError(409, 'PROVENANCE_MEMBERSHIP_CONFLICT', 'The assessment question membership is inconsistent.');
      }
    }
    const hasMore = memberRows.length > pageSize;
    if (hasMore) memberRows = memberRows.slice(0, pageSize);
    const historyResult = memberRows.length
      ? await poolProvider().query(
        `SELECT snapshot.item_id, snapshot.revision_id, snapshot.ready_version_no,
                snapshot.ready_at, snapshot.question_payload,
                revision.revision_no, revision.change_kind
           FROM content_question_revision_snapshots snapshot
           JOIN content_revisions revision
             ON revision.id = snapshot.revision_id
            AND revision.item_id = snapshot.item_id
            AND revision.artifact_id = snapshot.artifact_id
            AND revision.item_type = 'question'
          WHERE snapshot.artifact_id = $1
            AND snapshot.item_id = ANY($2::uuid[])
            AND snapshot.is_restorable
          ORDER BY snapshot.item_id, snapshot.ready_version_no DESC`,
        [target.artifact_id, memberRows.map((member) => member.question_item_id)],
      )
      : { rows: [] };
    const historyByItem = new Map();
    for (const row of historyResult.rows) {
      const versions = historyByItem.get(row.item_id) ?? [];
      versions.push({
        revisionId: row.revision_id,
        readyVersionNo: row.ready_version_no,
        revisionNo: row.revision_no,
        createdAt: row.ready_at,
        changeKind: row.change_kind,
        content: questionVersionPayload(row.question_payload),
      });
      historyByItem.set(row.item_id, versions);
    }
    const revisions = [
      assessmentRevision,
      ...memberRows.map((member) => ({ ...member, id: member.revision_id })),
    ];
    const details = await getRevisionReadDetails(owner, target.artifact_id, revisions);
    const assessmentDetails = assessmentRevision
      ? presentRevision(assessmentRevision, details)
      : null;
    const questions = memberRows.map((member) => {
      const questionDetails = details.get(member.revision_id);
      const currentQuestion = Array.isArray(target.payload.questions)
        ? target.payload.questions.find((question) => question?.id === member.question_item_id)
        : null;
      const readyVersions = (historyByItem.get(member.question_item_id) ?? []).map((version) => ({
        ...version,
        changeKind: effectiveGeneratedQuestionChangeKind(
          version.changeKind,
          questionDetails?.generationOutputPayload,
          version.content,
        ),
      }));
      const changeKind = effectiveGeneratedQuestionChangeKind(
        member.change_kind,
        questionDetails?.generationOutputPayload,
        currentQuestion,
      );
      if (readyVersions.length === 0  && target.payload?.status === 'ready') {
        const content = questionVersionPayload(currentQuestion);
        if (typeof content.question === 'string') {
          readyVersions.push({
            revisionId: member.revision_id,
            readyVersionNo: null,
            revisionNo: member.revision_no,
            createdAt: target.artifact_updated_at,
            changeKind,
            content,
          });
        }
      }
      return {
        position: member.position,
        itemId: member.question_item_id,
        revisionId: member.revision_id,
        revisionNo: member.revision_no,
        createdAt: member.created_at,
        changeKind,
        provenanceStatus: member.provenance_status,
        relations: questionDetails?.relations ?? [],
        generation: questionDetails?.generation ?? null,
        sources: questionDetails?.sources ?? [],
        readyVersions: readyVersions.sort((left, right) => (
          (left.readyVersionNo ?? left.revisionNo) - (right.readyVersionNo ?? right.revisionNo)
        )),
        pendingReady: !readyVersions.some((version) => version.revisionId === member.revision_id),
      };
    });
    const reviewRequired = target.artifact_status === 'review_required'
      || Boolean(assessmentDetails?.reviewRequired)
      || memberRows.some((member) => details.get(member.revision_id)?.reviewRequired);
    return {
      artifact: {
        status: target.artifact_status,
        updatedAt: target.artifact_updated_at,
        rights: { reviewRequired },
      },
      assessment: assessmentDetails ? {
        itemId: target.assessment_item_id,
        currentRevisionId: assessmentDetails.id,
        revisionNo: assessmentDetails.revisionNo,
        changeKind: assessmentDetails.changeKind,
        provenanceStatus: assessmentDetails.provenanceStatus,
        contentHash: assessmentDetails.contentHash,
        metadata: assessmentDetails.metadata ?? allowlistedSnapshotMetadata(assessmentRevision.content_snapshot ?? {}),
        relations: assessmentDetails.relations,
        generation: assessmentDetails.generation,
        sources: assessmentDetails.sources,
        versions: assessmentVersions.rows.map((version) => ({
          revisionId: version.revision_id,
          revisionNo: version.revision_no,
          title: version.title,
          payload: version.payload,
          sections: version.sections,
          createdAt: version.created_at,
        })),
        rights: { reviewRequired: assessmentDetails.reviewRequired },
      } : {
        itemId: target.assessment_item_id,
        currentRevisionId: null,
        revisionNo: null,
        changeKind: null,
        provenanceStatus: null,
        contentHash: null,
        metadata: {},
        relations: [],
        generation: null,
        sources: [],
        versions: [],
        rights: { reviewRequired: false },
      },
      membership: {
        total,
        questions,
        nextAfterPosition: hasMore ? questions[questions.length - 1].position : null,
      },
    };
  }

  async function attachQuestionIllustration({
    actorUserId,
    runId,
    attemptId,
    questionOutputId,
    imageOutputId,
  }) {
    const actor = requireOwner(actorUserId);
    const run = assertUuid(runId, 'runId');
    const attempt = assertUuid(attemptId, 'attemptId');
    const questionOutput = assertUuid(questionOutputId, 'questionOutputId');
    const imageOutput = assertUuid(imageOutputId, 'imageOutputId');
    return transaction(poolProvider, async (client) => {
      const questionResult = await client.query(
        `SELECT output.id, output.output_key, output.artifact_id, output.item_id,
                output.revision_id, output.output_hash, output.output_payload,
                run.provenance_artifact_id, run.endpoint, run.status AS run_status,
                attempt.status AS attempt_status, revision.provenance_status,
                revision.parent_revision_id, revision.change_kind
           FROM content_generation_outputs output
           JOIN content_generation_runs run ON run.id = output.run_id
           JOIN content_generation_attempts attempt
             ON attempt.id = output.attempt_id AND attempt.run_id = output.run_id
           JOIN content_revisions revision ON revision.id = output.revision_id
          WHERE output.id = $1 AND output.run_id = $2 AND output.attempt_id = $3
            AND output.actor_user_id = $4 AND run.actor_user_id = $4
          FOR UPDATE OF output, run, attempt`,
        [questionOutput, run, attempt, actor],
      );
      const question = questionResult.rows[0];
      if (!question || question.endpoint !== 'questions' || question.run_status !== 'completed'
        || question.attempt_status !== 'succeeded' || !question.output_payload
        || hashContent(question.output_payload) !== question.output_hash
        || question.output_payload.id !== question.item_id) {
        throw provenanceError(404, 'PROVENANCE_OUTPUT_NOT_FOUND', 'The generated question output was not found for this actor.');
      }

      const imageResult = await client.query(
        `SELECT output.id, output.output_key, output.revision_id, output.output_payload,
                run.response_metadata, run.endpoint, run.status AS run_status,
                attempt.status AS attempt_status
           FROM content_generation_outputs output
           JOIN content_generation_runs run ON run.id = output.run_id
           JOIN content_generation_attempts attempt
             ON attempt.id = output.attempt_id AND attempt.run_id = output.run_id
          WHERE output.id = $1 AND output.actor_user_id = $2
          FOR UPDATE OF output, run, attempt`,
        [imageOutput, actor],
      );
      const image = imageResult.rows[0];
      const existingIllustration = question.output_payload.illustration;
      const alreadyAttached = existingIllustration?.provenanceOutputId === image?.id;
      const imageSourceRevisionId = image?.response_metadata?.questionRevisionId;
      if (!image || image.endpoint !== 'generic' || image.run_status !== 'completed'
        || image.attempt_status !== 'succeeded'
        || image.output_key !== `question-illustration:${question.id}`
        || image.response_metadata?.questionOutputId !== question.id
        || typeof imageSourceRevisionId !== 'string'
        || !UUID_PATTERN.test(imageSourceRevisionId)
        || (imageSourceRevisionId !== question.revision_id
           && !(alreadyAttached  && question.change_kind === 'ai_edited'
             && question.parent_revision_id === imageSourceRevisionId))
        || !image.output_payload
        || !['image/jpeg', 'image/png', 'image/webp'].includes(image.output_payload.mimeType)
        || typeof image.output_payload.data !== 'string'
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.output_payload.data)) {
        throw provenanceError(404, 'PROVENANCE_IMAGE_OUTPUT_NOT_FOUND', 'The generated illustration was not found for this question output.');
      }
      const sourceResolution = await client.query(
        `SELECT 1
           FROM generation_attempt_inputs input
           JOIN generation_source_resolutions resolution
             ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id
          WHERE input.attempt_id = (
            SELECT attempt_id FROM content_generation_outputs WHERE id = $1
          )
            AND resolution.source_kind = 'derived_revision'
            AND resolution.source_revision_id = $2
            AND resolution.resolution_status = 'authorized'
            AND input.input_kind = 'revision_content'
          LIMIT 1`,
        [image.id, imageSourceRevisionId],
      );
      if (!sourceResolution.rows[0]) {
        throw provenanceError(409, 'PROVENANCE_IMAGE_LINEAGE_CONFLICT', 'The generated illustration is not linked to this question revision.');
      }

      if (alreadyAttached) {
        const attachmentRelation = await client.query(
          `SELECT 1
             FROM content_revision_relations
            WHERE derived_revision_id = $1 AND source_revision_id = $2
              AND relation_type = 'ai_edited_from'
            LIMIT 1`,
          [question.revision_id, imageSourceRevisionId],
        );
        if (question.change_kind !== 'ai_edited'
          || question.parent_revision_id !== imageSourceRevisionId
          || !attachmentRelation.rows[0]) {
          throw provenanceError(409, 'PROVENANCE_IMAGE_LINEAGE_CONFLICT', 'The attached illustration revision has inconsistent lineage.');
        }
        return {
          outputId: question.id,
          revisionId: question.revision_id,
          outputPayload: question.output_payload,
        };
      }
      if (existingIllustration) {
        throw provenanceError(409, 'PROVENANCE_IMAGE_ALREADY_ATTACHED', 'A different illustration is already attached to this question output.');
      }
      const illustration = {
        dataUrl: `data:${image.output_payload.mimeType};base64,${image.output_payload.data}`,
        alt: typeof image.output_payload.alt === 'string'  && image.output_payload.alt.trim()
          ? image.output_payload.alt.trim()
          : 'Ảnh minh họa cho tình huống thực tế trong câu hỏi.',
        provenanceOutputId: image.id,
      };
      const updatedPayload = { ...question.output_payload, illustration };
      const contentHash = hashContent(updatedPayload);
      const revision = await createRevisionInternal(client, {
        actorUserId: actor,
        artifactId: question.artifact_id,
        itemId: question.item_id,
        operationKey: `${question.id}:illustration:${image.id}`,
        contentHash,
        contentSnapshot: {
          format: 'question-illustration-v1',
          questionId: question.item_id,
          imageOutputId: image.id,
          contentHash,
        },
        changeKind: 'ai_edited',
        provenanceStatus: question.provenance_status,
        sourceRevisionId: question.revision_id,
        relationType: 'ai_edited_from',
      });
      await client.query(
        `UPDATE content_generation_outputs
            SET revision_id = $2, output_hash = $3, output_payload = $4::jsonb
          WHERE id = $1 AND run_id = $5 AND attempt_id = $6
            AND actor_user_id = $7 AND revision_id = $8`,
        [
          question.id, revision.id, contentHash, JSON.stringify(updatedPayload),
          run, attempt, actor, question.revision_id,
        ],
      );
      return {
        outputId: question.id,
        revisionId: revision.id,
        outputPayload: updatedPayload,
      };
    });
  }

  async function persistQuestionAssessment({
    ownerUserId,
    targetId,
    kind,
    title,
    assessment,
    generation,
    recordReadyVersions = false,
    allowRestoredGeneratedQuestionIds = false,
    client: transactionClient,
  }) {
    const owner = requireOwner(ownerUserId);
    const target = assertUuid(targetId, 'targetId');
    if (!['exam', 'assignment'].includes(kind)
      || typeof title !== 'string'
      || !assessment || typeof assessment !== 'object' || Array.isArray(assessment)
      || !Array.isArray(assessment.questions) || !Array.isArray(assessment.sections)
      || typeof recordReadyVersions !== 'boolean'
      || typeof allowRestoredGeneratedQuestionIds !== 'boolean'
      || (generation !== undefined  && generation !== null
         && (typeof generation !== 'object' || Array.isArray(generation)))) {
      throw provenanceError(400, 'PROVENANCE_INVALID_ASSESSMENT', 'The assessment provenance input is invalid.');
    }
    const run = generation ? assertUuid(generation.runId, 'runId') : null;
    const attempt = generation ? assertUuid(generation.attemptId, 'attemptId') : null;
    if (generation  && (!Array.isArray(generation.outputs)
      || generation.outputs.length < 1 || generation.outputs.length > 500)) {
      throw provenanceError(400, 'PROVENANCE_INVALID_ASSESSMENT', 'Assessment output mappings are invalid.');
    }
    const mappings = (generation?.outputs ?? []).map((mapping) => {
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)
        || typeof mapping.questionId !== 'string' || !mapping.questionId.trim()
        || mapping.questionId.length > 160) {
        throw provenanceError(400, 'PROVENANCE_INVALID_ASSESSMENT', 'An assessment output mapping is invalid.');
      }
      return {
        questionId: mapping.questionId,
        outputId: assertUuid(mapping.outputId, 'outputId'),
      };
    });
    if (new Set(mappings.map(({ questionId }) => questionId)).size !== mappings.length
      || new Set(mappings.map(({ outputId }) => outputId)).size !== mappings.length) {
      throw provenanceError(400, 'PROVENANCE_INVALID_ASSESSMENT', 'Assessment output mappings must be unique.');
    }
    const questions = assessment.questions;
    const questionIds = questions.map((question) => question?.id);
    if (questionIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 160)
      || new Set(questionIds).size !== questionIds.length
      || mappings.some(({ questionId }) => !questionIds.includes(questionId))) {
      throw provenanceError(400, 'PROVENANCE_INVALID_ASSESSMENT', 'Generated questions must map to existing assessment questions.');
    }

    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const targetRow = await verifyTargetOwner(client, 'teacher_assessments', target, owner);
      const outputByQuestion = new Map();
      const generatedQuestionIds = questionIds.filter((id) => (
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
      ));
      if (generatedQuestionIds.length) {
        const knownOutputs = await client.query(
          `SELECT item_id, actor_user_id
             FROM content_generation_outputs
            WHERE item_id = ANY($1::uuid[])`,
          [generatedQuestionIds],
        );
        if (knownOutputs.rows.some((row) => row.actor_user_id !== owner)) {
          throw provenanceError(404, 'PROVENANCE_OUTPUT_NOT_FOUND', 'The generated question output was not found for this actor.');
        }
        if (!allowRestoredGeneratedQuestionIds
           && knownOutputs.rows.some((row) => !mappings.some((mapping) => mapping.questionId === row.item_id))) {
          throw provenanceError(400, 'PROVENANCE_OUTPUT_MAPPING_REQUIRED', 'Every generated question must include its server-issued output mapping.');
        }
      }
      for (const mapping of mappings) {
        const outputResult = await client.query(
          `SELECT output.id, output.run_id, output.attempt_id, output.actor_user_id,
                  output.output_key, output.artifact_id, output.item_id, output.revision_id,
                  output.output_hash, output.output_payload,
                  run.status AS run_status, run.endpoint,
                  attempt.status AS attempt_status, revision.content_hash AS revision_hash
             FROM content_generation_outputs output
             JOIN content_generation_runs run ON run.id = output.run_id
             JOIN content_generation_attempts attempt
               ON attempt.id = output.attempt_id AND attempt.run_id = output.run_id
             JOIN content_revisions revision ON revision.id = output.revision_id
            WHERE output.id = $1 AND output.run_id = $2 AND output.attempt_id = $3
              AND output.actor_user_id = $4 AND run.actor_user_id = $4
            FOR UPDATE OF output, run, attempt`,
          [mapping.outputId, run, attempt, owner],
        );
        const output = outputResult.rows[0];
        if (!output || output.endpoint !== 'questions' || output.run_status !== 'completed'
          || output.attempt_status !== 'succeeded' || !output.output_payload
          || output.item_id !== mapping.questionId
          || output.output_hash !== output.revision_hash
          || hashContent(output.output_payload) !== output.output_hash
          || output.output_payload.id !== output.item_id) {
          throw provenanceError(404, 'PROVENANCE_OUTPUT_NOT_FOUND', 'The generated question output was not found for this actor and attempt.');
        }
        await requireRevisionReusable(client, { userId: owner, role: 'lecturer' }, output.revision_id, { forAi: true });
        const imageOutputId = output.output_payload.illustration?.provenanceOutputId;
        const submittedImageOutputId = assessment.questions.find((question) => question.id === mapping.questionId)
          ?.illustration?.provenanceOutputId;
        if (submittedImageOutputId !== undefined  && submittedImageOutputId !== imageOutputId) {
          throw provenanceError(409, 'PROVENANCE_IMAGE_OUTPUT_NOT_FOUND', 'The illustration is not linked to the generated question output.');
        }
        if (submittedImageOutputId) {
          assertUuid(submittedImageOutputId, 'imageOutputId');
          const imageLineage = await client.query(
            `SELECT image.id
               FROM content_generation_outputs image
               JOIN content_generation_runs image_run ON image_run.id = image.run_id
               JOIN content_generation_attempts image_attempt
                 ON image_attempt.id = image.attempt_id AND image_attempt.run_id = image.run_id
               JOIN content_revision_relations relation
                 ON relation.derived_revision_id = $1 AND relation.relation_type = 'ai_edited_from'
               WHERE image.id = $2 AND image.actor_user_id = $3
                 AND image_run.endpoint = 'generic' AND image_run.status = 'completed'
                 AND image_attempt.status = 'succeeded'
                 AND image.output_key = 'question-illustration:' || $4
                 AND image_run.response_metadata->>'questionOutputId' = $4
                 AND image_run.response_metadata->>'questionRevisionId' = relation.source_revision_id::text
                 AND jsonb_typeof(image.output_payload) = 'object'
               LIMIT 1`,
            [output.revision_id, submittedImageOutputId, owner, output.id],
          );
          if (!imageLineage.rows[0]) {
            throw provenanceError(404, 'PROVENANCE_IMAGE_OUTPUT_NOT_FOUND', 'The generated illustration output was not found for this actor and question.');
          }
        }
        outputByQuestion.set(mapping.questionId, output);
      }

      const existingQuestionItems = new Map();
      if (targetRow.provenance_artifact_id) {
        for (const questionId of questionIds) {
          const itemResult = await client.query(
            `SELECT id, artifact_id, item_type, item_key, legacy_key
               FROM content_items
              WHERE artifact_id = $1 AND item_type = 'question'
                AND (id::text = $2 OR legacy_key = $2)
              ORDER BY (id::text = $2) DESC
              LIMIT 1
              FOR UPDATE`,
            [targetRow.provenance_artifact_id, questionId],
          );
          if (itemResult.rows[0]) existingQuestionItems.set(questionId, itemResult.rows[0]);
        }
      }
      const questionItemIds = new Map();
      for (const questionId of questionIds) {
        questionItemIds.set(
          questionId,
          existingQuestionItems.get(questionId)?.id
            ?? stableUuid('assessment-question-item', `${target}:${questionId}`),
        );
      }
      const remappedAssessment = {
        ...assessment,
        questions: assessment.questions.map((question) => ({
          ...question,
          id: questionItemIds.get(question.id),
        })),
        sections: assessment.sections.map((section) => ({
          ...section,
          questionIds: section.questionIds.map((questionId) => questionItemIds.get(questionId) ?? questionId),
          ...(Array.isArray(section.questions) ? {
            questions: section.questions.map((question) => ({
              ...question,
              id: questionItemIds.get(question.id) ?? question.id,
            })),
          } : {}),
        })),
      };
      const assessmentHash = hashContent(remappedAssessment);
      const assessmentSnapshot = {
        format: 'teacher-assessment-v1',
        contentHash: assessmentHash,
      };
      const { artifact, item: assessmentItem } = await createArtifactForTarget({
        ownerUserId: owner,
        targetKind: 'teacher_assessments',
        targetId: target,
        contentHash: assessmentHash,
        contentSnapshot: assessmentSnapshot,
        reuseExistingTarget: true,
        client,
      });

      const assessmentQuestionItemIds = [];
      const targetQuestions = [];
      for (const question of questions) {
        const itemId = questionItemIds.get(question.id);
        const existingItem = existingQuestionItems.get(question.id);
        const itemKey = existingItem?.item_key ?? `question-${stableUuid('assessment-question-key', `${target}:${question.id}`)}`;
        let copiedFromRevisionId;
        if (!existingItem  && !outputByQuestion.has(question.id)
           && UUID_PATTERN.test(question.id)) {
          const sourceResult = await client.query(
            `SELECT revision.id
               FROM content_items source_item
               JOIN content_provenance_artifacts source_artifact
                 ON source_artifact.id = source_item.artifact_id
               JOIN content_revisions revision ON revision.item_id = source_item.id
              WHERE source_item.id = $1 AND source_item.item_type = 'question'
                AND source_artifact.owner_user_id = $2
                AND source_artifact.id <> $3
              ORDER BY revision.revision_no DESC
              LIMIT 1`,
            [question.id, owner, artifact.id],
          );
          copiedFromRevisionId = sourceResult.rows[0]?.id;
        }
        const itemResult = existingItem
          ? { rows: [existingItem] }
          : await client.query(
            `INSERT INTO content_items (id, artifact_id, item_type, item_key, legacy_key)
             VALUES ($1, $2, 'question', $3, $4)
             ON CONFLICT (artifact_id, item_type, item_key) DO NOTHING
             RETURNING id, artifact_id, item_type, item_key, legacy_key`,
            [itemId, artifact.id, itemKey, question.id],
          );
        const item = itemResult.rows[0] ?? (await client.query(
          `SELECT id, artifact_id, item_type, item_key, legacy_key
             FROM content_items
            WHERE artifact_id = $1 AND item_type = 'question'
              AND (id = $2 OR legacy_key = $3)
            ORDER BY (id = $2) DESC
            LIMIT 1
            FOR UPDATE`,
          [artifact.id, itemId, question.id],
        )).rows[0];
        if (!item || item.id !== itemId) {
          throw provenanceError(409, 'PROVENANCE_ITEM_CONFLICT', 'The assessment question identity conflicts with existing content.');
        }
        const normalizedQuestion = remappedAssessment.questions.find((entry) => entry.id === item.id);
        const questionHash = hashContent(normalizedQuestion);
        const latestResult = await client.query(
          `SELECT id, content_hash, revision_no
             FROM content_revisions
            WHERE item_id = $1
            ORDER BY revision_no DESC
            LIMIT 1
            FOR UPDATE`,
          [item.id],
        );
        let revision = latestResult.rows[0] ?? null;
        if (!revision || revision.content_hash !== questionHash) {
          const output = outputByQuestion.get(question.id);
          let changeKind = 'user_edited';
          let sourceRevisionId;
          let relationType;
          if (output) {
            const unchanged = generatedQuestionContentMatches(output.output_payload, question);
            changeKind = unchanged ? 'copied' : 'user_edited';
            sourceRevisionId = output.revision_id;
            relationType = unchanged ? 'copied_from' : 'user_edited_from';
          } else if (copiedFromRevisionId) {
            changeKind = 'copied';
            sourceRevisionId = copiedFromRevisionId;
            relationType = 'copied_from';
          }
          const operationKey = hashContent({
            targetId: target,
            questionId: question.id,
            parentRevisionId: revision?.id ?? null,
            contentHash: questionHash,
            sourceRevisionId: sourceRevisionId ?? null,
          });
          revision = await createRevisionInternal(client, {
            actorUserId: owner,
            artifactId: artifact.id,
            itemId: item.id,
            operationKey,
            contentHash: questionHash,
            contentSnapshot: {
              questionId: item.id,
              position: assessmentQuestionItemIds.length + 1,
              contentHash: questionHash,
            },
            changeKind,
            provenanceStatus: 'unverified',
            parentRevisionId: revision?.id,
            sourceRevisionId,
            relationType,
          });
        } else if (outputByQuestion.has(question.id)) {
          const output = outputByQuestion.get(question.id);
          const expectedRelation = generatedQuestionContentMatches(output.output_payload, question)
            ? 'copied_from'
            : 'user_edited_from';
          const relationResult = await client.query(
            `SELECT source_revision_id, relation_type
               FROM content_revision_relations
              WHERE derived_revision_id = $1`,
            [revision.id],
          );
          if (relationResult.rowCount !== 1
            || relationResult.rows[0].source_revision_id !== output.revision_id
            || relationResult.rows[0].relation_type !== expectedRelation) {
            throw provenanceError(409, 'PROVENANCE_LINEAGE_CONFLICT', 'The saved question lineage does not match its generated output.');
          }
        }
        assessmentQuestionItemIds.push(item.id);
        targetQuestions.push({ item, revision, question: normalizedQuestion });
      }

      if (recordReadyVersions) {
        await client.query(
          `WITH snapshot_inputs AS (
             SELECT (entry->>'revisionId')::uuid AS revision_id,
                    (entry->>'itemId')::uuid AS item_id,
                    entry->'payload' AS question_payload
               FROM jsonb_array_elements($3::jsonb) AS input(entry)
           ),
           numbered_snapshots AS (
             SELECT input.revision_id, input.item_id, input.question_payload,
                    (COALESCE(existing.latest_version_no, 0)
                      + row_number() OVER (
                        PARTITION BY input.item_id ORDER BY input.revision_id
                      ))::integer AS ready_version_no
               FROM snapshot_inputs input
               CROSS JOIN LATERAL (
                 SELECT max(ready_version_no) AS latest_version_no
                   FROM content_question_revision_snapshots
                  WHERE item_id = input.item_id AND artifact_id = $1
               ) existing
           )
           INSERT INTO content_question_revision_snapshots
             (revision_id, item_id, artifact_id, item_type, ready_version_no,
              created_by, question_payload)
           SELECT revision_id, item_id, $1, 'question', ready_version_no,
                  $2, question_payload
             FROM numbered_snapshots
           ON CONFLICT (revision_id) DO NOTHING`,
          [
            artifact.id,
            owner,
            JSON.stringify(targetQuestions.map((question) => ({
              revisionId: question.revision.id,
              itemId: question.item.id,
              payload: questionVersionPayload(question.question),
            }))),
          ],
        );
        await client.query(
          `WITH ranked_snapshots AS (
             SELECT revision_id,
                    row_number() OVER (
                      PARTITION BY item_id ORDER BY ready_version_no DESC
                    ) AS version_rank
               FROM content_question_revision_snapshots
              WHERE artifact_id = $1 AND item_id = ANY($2::uuid[])
           )
           UPDATE content_question_revision_snapshots snapshot
              SET is_restorable = ranked.version_rank <= 3
             FROM ranked_snapshots ranked
            WHERE snapshot.revision_id = ranked.revision_id`,
          [artifact.id, targetQuestions.map((question) => question.item.id)],
        );
        await client.query(
          `DELETE FROM content_question_revision_snapshots snapshot
            WHERE snapshot.artifact_id = $1
              AND snapshot.item_id = ANY($2::uuid[])
              AND NOT snapshot.is_restorable
              AND NOT EXISTS (
                SELECT 1 FROM generation_source_resolutions resolution
                 WHERE resolution.source_revision_id = snapshot.revision_id
              )`,
          [artifact.id, targetQuestions.map((question) => question.item.id)],
        );
      }

      const latestAssessmentResult = await client.query(
        `SELECT id, content_hash
           FROM content_revisions
          WHERE item_id = $1
          ORDER BY revision_no DESC
          LIMIT 1
          FOR UPDATE`,
        [assessmentItem.id],
      );
      let assessmentRevision = latestAssessmentResult.rows[0] ?? null;
      if (!assessmentRevision || assessmentRevision.content_hash !== assessmentHash) {
        const operationKey = hashContent({
          targetId: target,
          parentRevisionId: assessmentRevision?.id ?? null,
          contentHash: assessmentHash,
        });
        assessmentRevision = await createRevisionInternal(client, {
          actorUserId: owner,
          artifactId: artifact.id,
          itemId: assessmentItem.id,
          operationKey,
          contentHash: assessmentHash,
          contentSnapshot: assessmentSnapshot,
          changeKind: 'user_edited',
          provenanceStatus: 'unverified',
          parentRevisionId: assessmentRevision?.id,
        });
      }
      for (const [index, question] of targetQuestions.entries()) {
        await client.query(
          `INSERT INTO content_revision_members
             (assessment_revision_id, assessment_item_id, question_revision_id,
              question_item_id, artifact_id, position)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (assessment_revision_id, question_item_id) DO NOTHING`,
          [assessmentRevision.id, assessmentItem.id, question.revision.id, question.item.id, artifact.id, index + 1],
        );
      }
      const members = await client.query(
        `SELECT question_item_id, position
           FROM content_revision_members
          WHERE assessment_revision_id = $1
          ORDER BY position`,
        [assessmentRevision.id],
      );
      if (members.rowCount !== targetQuestions.length
        || members.rows.some((member, index) => (
          member.question_item_id !== targetQuestions[index]?.item.id
          || member.position !== index + 1
        ))) {
        throw provenanceError(409, 'PROVENANCE_MEMBERSHIP_CONFLICT', 'The assessment revision membership could not be recorded consistently.');
      }
      return {
        artifactId: artifact.id,
        assessmentItemId: assessmentItem.id,
        assessmentRevisionId: assessmentRevision.id,
        questionItemIds: assessmentQuestionItemIds,
      };
    });
  }

  async function markResourceDerivativesReviewRequired(resourceId, {
    client: transactionClient,
    ownerUserId,
  } = {}) {
    const resource = assertUuid(resourceId, 'resourceId');
    const owner = ownerUserId === undefined || ownerUserId === null
      ? null
      : requireOwner(ownerUserId);
    return transactionWithClient(poolProvider, transactionClient, async (client) => {
      const result = await client.query(
        `WITH RECURSIVE affected_revisions(revision_id) AS (
           SELECT output.revision_id
             FROM generation_source_resolutions resolution
             JOIN generation_attempt_inputs input
               ON input.resolution_id = resolution.id AND input.attempt_id = resolution.attempt_id
             JOIN content_generation_outputs output ON output.attempt_id = input.attempt_id
            WHERE resolution.resource_id = $1
           UNION
             SELECT edge.revision_id
             FROM affected_revisions affected
             CROSS JOIN LATERAL (
               SELECT revision.id AS revision_id
                 FROM content_revisions revision
                WHERE revision.parent_revision_id = affected.revision_id
               UNION
               SELECT relation.derived_revision_id AS revision_id
                 FROM content_revision_relations relation
                WHERE relation.source_revision_id = affected.revision_id
               UNION
               SELECT output.revision_id
                 FROM generation_source_resolutions resolution
                 JOIN generation_attempt_inputs input
                   ON input.resolution_id = resolution.id
                  AND input.attempt_id = resolution.attempt_id
                 JOIN content_generation_outputs output
                   ON output.attempt_id = input.attempt_id
                WHERE resolution.source_kind = 'derived_revision'
                  AND resolution.source_revision_id = affected.revision_id
             ) edge
         ),
         affected_artifacts AS (
           SELECT DISTINCT revision.artifact_id
             FROM affected_revisions affected
             JOIN content_revisions revision ON revision.id = affected.revision_id
         )
         UPDATE content_provenance_artifacts artifact
            SET status = 'review_required', updated_at = now()
           FROM affected_artifacts affected
          WHERE artifact.id = affected.artifact_id
            AND artifact.status <> 'tombstoned'
            AND artifact.status <> 'review_required'
            AND ($2::uuid IS NULL OR artifact.owner_user_id = $2)
         RETURNING artifact.id`,
        [resource, owner],
      );
      return { updatedArtifacts: result.rowCount };
    });
  }

  return Object.freeze({
    attachSourceClaim,
    attachQuestionIllustration,
    completeGenerationAttempt,
    createArtifactForTarget,
    createAssessmentRevision,
    createGenerationAttempt,
    createGenerationRun,
    createGenerationRunArtifact,
    createItem,
    createRevision,
    createSourceClaim,
    duplicateQuestion,
    failGenerationAttempt,
    getArtifact,
    getGenerationAttemptOutputs,
    getGenerationRunOutputs,
    getTeacherAssessmentProvenance,
    getTeacherLessonDraftProvenance,
    getTeacherLessonDraftGeneration,
    listTeacherLessonDraftRevisions,
    getItem,
    getRevision,
    markResourceDerivativesReviewRequired,
    persistQuestionAssessment,
    persistChatTurnLineage,
    persistGeneratedLessonDraftRevision,
    persistTeacherLessonDraftRevision,
    recordUserPrompt,
    resolveApplicationContext,
    resolveDerivedRevision,
    resolveImageAttachment,
    resolveLibrarySource,
    resolveSourceClaim,
    startProviderAttempt,
  });
}

module.exports = {
  createContentProvenanceService,
  effectiveGeneratedQuestionChangeKind,
  generatedQuestionContentMatches,
  hashContent,
  normalizeSnapshot,
  stableUuid,
};
