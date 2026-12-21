const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const path = require('node:path');
const { PDFDocument } = require('pdf-lib');
const { connectVerifiedDatabase } = require('./stage4e-e2e-safety');
const { signAccessToken } = require('../auth/tokens');
const { getPool } = require('../db/pool');

process.env.NODE_ENV = 'test';
process.env.EDUFLOW_AI_PROVIDER_MOCK = 'true';
process.env.EDUFLOW_DEMO_MODE = 'false';
process.env.AUTH_JWT_SECRET = crypto.randomBytes(48).toString('base64url');
const mockPath = path.resolve(__dirname, '..', 'test-support', 'gemini-provider-mock.js');
process.env.NODE_OPTIONS = `--require="${mockPath}"`;
require(mockPath);

const fixture = {
  schoolId: 'e4000000-0000-4000-8000-000000000001',
  teacherId: 'e4000000-0000-4000-8000-000000000011',
  classId: 'e4000000-0000-4000-8000-000000000031',
  subject: 'Science',
  academicYear: '2025-2026',
};
const teacherSessionId = crypto.randomUUID();
const outsiderId = crypto.randomUUID();
const outsiderMembershipId = crypto.randomUUID();
const outsiderSessionId = crypto.randomUUID();
let dbClient;
let appServer;
let teacherSessionCreated = false;
let outsiderCreated = false;

function assertApiSuccess(response, label, expectedStatus = 200) {
  assert.equal(response.status, expectedStatus, `${label}: ${JSON.stringify(response.body)}`);
  assert.equal(response.body?.success, true, `${label}: ${JSON.stringify(response.body)}`);
}

async function apiRequest(origin, method, requestPath, token, body) {
  const response = await fetch(`${origin}${requestPath}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body,
  });
  const isJson = response.headers.get('content-type')?.includes('application/json');
  return {
    status: response.status,
    body: isJson ? await response.json() : Buffer.from(await response.arrayBuffer()),
  };
}

function textbookForm(bytes, filename, title, metadata = null, aiProcessingAllowed = 'false') {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    academicYear: fixture.academicYear,
    semester: 'Kỳ 1',
    subject: fixture.subject,
    chapter: 'Sách giáo khoa',
    lesson: '__eduflow_chapter_level__',
    title,
    content: '',
    note: '',
    resourceType: 'document',
    resourceTypeCustom: '',
    linkUrl: '',
    sourceType: 'unknown',
    author: '',
    sourceUrl: '',
    licenseType: '',
    copyrightStatus: 'unknown',
    accessScope: 'class',
    aiProcessingAllowed,
    rightsNotes: '',
  })) {
    form.append(key, value);
  }
  if (metadata) form.append('textbookMetadata', JSON.stringify(metadata));
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), filename);
  return form;
}

async function createTemporaryAuthFixtures() {
  await dbClient.query('BEGIN');
  try {
    await dbClient.query(
      'INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval \'20 minutes\')',
      [teacherSessionId, fixture.teacherId],
    );
    teacherSessionCreated = true;
    await dbClient.query(
      `INSERT INTO users (id, email, full_name, password_hash, role, admin_scope, profile_completed_at)
       VALUES ($1, $2, 'SGK E2E outsider', $3, 'student', NULL, now())`,
      [outsiderId, `stage4e-outsider-${outsiderId}@eduflow.invalid`, crypto.randomBytes(32).toString('hex')],
    );
    await dbClient.query(
      'INSERT INTO school_memberships (id, user_id, school_id, role) VALUES ($1, $2, $3, \'student\')',
      [outsiderMembershipId, outsiderId, fixture.schoolId],
    );
    await dbClient.query(
      `INSERT INTO student_profiles (user_id, membership_id, school_id, student_number)
       VALUES ($1, $2, $3, $4)`,
      [outsiderId, outsiderMembershipId, fixture.schoolId, `E2E-${outsiderId.slice(0, 8)}`],
    );
    await dbClient.query(
      'INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval \'20 minutes\')',
      [outsiderSessionId, outsiderId],
    );
    outsiderCreated = true;
    await dbClient.query('COMMIT');
  } catch (error) {
    await dbClient.query('ROLLBACK');
    throw error;
  }
}

async function cleanupTemporaryAuthFixtures() {
  await dbClient.query('BEGIN');
  try {
    if (teacherSessionCreated) {
      await dbClient.query('DELETE FROM auth_sessions WHERE id = $1', [teacherSessionId]);
    }
    if (outsiderCreated) {
      await dbClient.query('DELETE FROM auth_sessions WHERE id = $1', [outsiderSessionId]);
      await dbClient.query('DELETE FROM student_profiles WHERE user_id = $1', [outsiderId]);
      await dbClient.query('DELETE FROM school_memberships WHERE id = $1', [outsiderMembershipId]);
      await dbClient.query('DELETE FROM users WHERE id = $1', [outsiderId]);
    }
    await dbClient.query('COMMIT');
  } catch (error) {
    await dbClient.query('ROLLBACK');
    throw error;
  }
}

async function run() {
  const verified = await connectVerifiedDatabase();
  dbClient = verified.client;
  const identity = await dbClient.query(
    `SELECT version() AS postgres_version,
            (SELECT count(*)::int FROM public.eduflow_schema_migrations) AS migration_count,
            (SELECT max(name) FROM public.eduflow_schema_migrations) AS latest_migration`,
  );
  assert.equal(identity.rows[0].migration_count, 59);
  assert.equal(identity.rows[0].latest_migration, '059_learning_resource_textbook_metadata');

  const fixtureCheck = await dbClient.query(
    `SELECT EXISTS(SELECT 1 FROM users WHERE id = $1 AND role = 'lecturer' AND status = 'active') AS teacher,
            EXISTS(SELECT 1 FROM classes WHERE id = $2 AND school_id = $3 AND status = 'active') AS classroom,
            EXISTS(SELECT 1 FROM teacher_class_assignments
                    WHERE class_id = $2 AND teacher_user_id = $1 AND school_id = $3
                      AND lower(trim(subject)) = lower(trim($4)) AND revoked_at IS NULL) AS assigned`,
    [fixture.teacherId, fixture.classId, fixture.schoolId, fixture.subject],
  );
  assert.deepEqual(fixtureCheck.rows[0], { teacher: true, classroom: true, assigned: true });

  await createTemporaryAuthFixtures();
  const app = express();
  app.use(express.json());
  app.use('/api', require('../routes/school.routes'));
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({
      success: false,
      code: error.code || null,
      message: error.message || 'Internal E2E error.',
    });
  });
  appServer = await new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
  const origin = `http://127.0.0.1:${appServer.address().port}/api`;
  const teacherToken = signAccessToken(fixture.teacherId, teacherSessionId);
  const outsiderToken = signAccessToken(outsiderId, outsiderSessionId);

  const title = `Stage4E Textbook ${crypto.randomUUID()}`;
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setAuthor('Original PDF Author');
  pdf.setSubject(fixture.subject);
  pdf.addPage().drawText('Synthetic local textbook fixture; no external AI processing.');
  const originalBytes = Buffer.from(await pdf.save());

  const preview = await apiRequest(
    origin,
    'POST',
    `/classes/${fixture.classId}/resources/textbook-metadata-preview`,
    teacherToken,
    textbookForm(originalBytes, 'stage4e-textbook.pdf', title),
  );
  assertApiSuccess(preview, 'PDF preview');
  assert.equal(preview.body.metadata.fields.title.extractedValue, title);
  assert.equal(preview.body.metadata.fields.author.extractedValue, 'Original PDF Author');
  assert.ok(preview.body.metadata.pageCount >= 1);

  const metadataSubmission = {
    series: 'Kết nối tri thức với cuộc sống',
    subject: fixture.subject,
    grade: '6',
    volume: '1',
    title,
    author: 'Teacher Confirmed Author',
    publisher: 'Synthetic Test Publisher',
    confirmedFields: {
      series: true,
      subject: true,
      grade: true,
      volume: true,
      title: true,
      author: true,
      publisher: true,
    },
  };
  const resourcesBeforeRejectedUpload = await dbClient.query(
    'SELECT count(*)::int AS count FROM class_learning_resources WHERE class_id = $1',
    [fixture.classId],
  );
  const aiEnabledUpload = await apiRequest(
    origin,
    'POST',
    `/classes/${fixture.classId}/resources/upload`,
    teacherToken,
    textbookForm(originalBytes, 'stage4e-textbook-ai-rejected.pdf', title, metadataSubmission, 'true'),
  );
  assert.equal(aiEnabledUpload.status, 400);
  assert.equal(aiEnabledUpload.body.code, 'SCHOOL_INVALID_RESOURCE_RIGHTS');
  const resourcesAfterRejectedUpload = await dbClient.query(
    'SELECT count(*)::int AS count FROM class_learning_resources WHERE class_id = $1',
    [fixture.classId],
  );
  assert.equal(resourcesAfterRejectedUpload.rows[0].count, resourcesBeforeRejectedUpload.rows[0].count);

  const uploaded = await apiRequest(
    origin,
    'POST',
    `/classes/${fixture.classId}/resources/upload`,
    teacherToken,
    textbookForm(originalBytes, 'stage4e-textbook.pdf', title, metadataSubmission),
  );
  assertApiSuccess(uploaded, 'textbook upload', 201);
  const resourceId = uploaded.body.resource.id;
  const firstFileId = uploaded.body.resource.file.id;
  assert.equal(uploaded.body.resource.textbookMetadata.fileId, firstFileId);

  const readBack = await apiRequest(
    origin,
    'GET',
    `/classes/${fixture.classId}/resources/${resourceId}`,
    teacherToken,
  );
  assertApiSuccess(readBack, 'metadata read-back');
  const saved = readBack.body.resource.textbook_metadata;
  assert.equal(saved.fileId, firstFileId);
  assert.equal(saved.metadata.fields.author.extractedValue, 'Original PDF Author');
  assert.equal(saved.metadata.fields.author.finalValue, 'Teacher Confirmed Author');
  assert.equal(saved.metadata.fields.author.status, 'teacher_edited');
  assert.equal(saved.metadata.fields.author.confirmed, true);
  assert.equal(saved.metadata.fields.publisher.finalValue, 'Synthetic Test Publisher');
  assert.equal(readBack.body.resource.access_scope, 'class');
  assert.equal(readBack.body.resource.ai_processing_allowed, false);

  const storedMetadata = await dbClient.query(
    'SELECT metadata FROM class_learning_resource_textbook_metadata WHERE resource_id = $1 AND file_id = $2',
    [resourceId, firstFileId],
  );
  assert.equal(storedMetadata.rowCount, 1);
  assert.equal(storedMetadata.rows[0].metadata.fields.author.extractedValue, 'Original PDF Author');
  assert.equal(storedMetadata.rows[0].metadata.fields.author.finalValue, 'Teacher Confirmed Author');

  const originalDownload = await apiRequest(
    origin,
    'GET',
    `/resources/${resourceId}/files/${firstFileId}`,
    teacherToken,
  );
  assert.equal(originalDownload.status, 200);
  assert.deepEqual(originalDownload.body, originalBytes);
  const originalHash = crypto.createHash('sha256').update(originalDownload.body).digest('hex');

  const outsiderResource = await apiRequest(
    origin,
    'GET',
    `/student/resources/${resourceId}`,
    outsiderToken,
  );
  assert.equal(outsiderResource.status, 404);
  const outsiderFile = await apiRequest(
    origin,
    'GET',
    `/resources/${resourceId}/files/${firstFileId}`,
    outsiderToken,
  );
  assert.equal(outsiderFile.status, 404);

  const replacementPdf = await PDFDocument.create();
  replacementPdf.setTitle(`${title} replacement`);
  replacementPdf.addPage().drawText('Second file version.');
  const replacementBytes = Buffer.from(await replacementPdf.save());
  const replacement = await apiRequest(
    origin,
    'PUT',
    `/classes/${fixture.classId}/resources/${resourceId}`,
    teacherToken,
    textbookForm(replacementBytes, 'stage4e-textbook-v2.pdf', title),
  );
  assertApiSuccess(replacement, 'file version replacement');

  const latest = await apiRequest(
    origin,
    'GET',
    `/classes/${fixture.classId}/resources/${resourceId}`,
    teacherToken,
  );
  assertApiSuccess(latest, 'new version detail');
  const secondFileId = latest.body.resource.files[0].id;
  assert.notEqual(secondFileId, firstFileId);
  assert.equal(latest.body.resource.textbook_metadata, null);

  const oldEvidence = await dbClient.query(
    'SELECT metadata FROM class_learning_resource_textbook_metadata WHERE resource_id = $1 AND file_id = $2',
    [resourceId, firstFileId],
  );
  assert.equal(oldEvidence.rowCount, 1);
  assert.equal(oldEvidence.rows[0].metadata.fields.author.finalValue, 'Teacher Confirmed Author');
  const versions = await dbClient.query(
    'SELECT id, is_current, content FROM class_learning_resource_files WHERE resource_id = $1 ORDER BY version_no',
    [resourceId],
  );
  assert.equal(versions.rowCount, 2);
  assert.equal(versions.rows.filter((file) => file.is_current).length, 1);
  assert.equal(versions.rows.find((file) => file.id === firstFileId).is_current, false);
  assert.equal(versions.rows.find((file) => file.id === secondFileId).is_current, true);
  assert.deepEqual(versions.rows.find((file) => file.id === firstFileId).content, originalBytes);

  const originalDownloadAfterReplacement = await apiRequest(
    origin,
    'GET',
    `/resources/${resourceId}/files/${firstFileId}`,
    teacherToken,
  );
  assert.equal(originalDownloadAfterReplacement.status, 200);
  assert.equal(
    crypto.createHash('sha256').update(originalDownloadAfterReplacement.body).digest('hex'),
    originalHash,
  );

  process.stdout.write(`${JSON.stringify({
    status: 'PASS',
    database: {
      name: verified.identity.database_name,
      user: verified.identity.database_user,
      schema: verified.identity.schema_name,
      serverPort: verified.identity.server_port,
      postgresVersion: identity.rows[0].postgres_version.split('\n')[0],
      containerId: verified.containers.test.id,
    },
    migration: identity.rows[0].latest_migration,
    preview: 'PASS',
    uploadAndPersist: 'PASS',
    readBackAfterCommit: 'PASS',
    editedValueAndOriginalEvidence: 'PASS',
    versionBindingAndOldEvidenceRetention: 'PASS',
    originalFileBytesUnchanged: 'PASS',
    outsiderResourceStatus: outsiderResource.status,
    outsiderFileStatus: outsiderFile.status,
    accessScope: readBack.body.resource.access_scope,
    aiProcessingAllowed: readBack.body.resource.ai_processing_allowed,
    rejectAIEnabledUpload: 'PASS',
    resourceId,
    firstFileId,
    secondFileId,
    originalFileSha256: originalHash,
  })}\n`);
}

async function main() {
  try {
    await run();
  } finally {
    if (appServer) await new Promise((resolve) => appServer.close(resolve));
    if (dbClient) {
      try {
        await getPool().end();
      } catch {
        process.exitCode = 1;
      }
      try {
        await cleanupTemporaryAuthFixtures();
      } catch (error) {
        process.stderr.write(`Test-only auth fixture cleanup failed: ${error.message}`);
        process.exitCode = 1;
      }
      await dbClient.end().catch(() => {});
    }
  }
}

main().catch((error) => {
  process.stderr.write(`Stage4E textbook persistence failed: ${error.message}`);
  process.exitCode = 1;
});
