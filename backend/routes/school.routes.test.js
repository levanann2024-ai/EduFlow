const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const { after, before, beforeEach, test } = require('node:test');
const express = require('express');
const { PDFDocument } = require('pdf-lib');
const { getExamPeriodSlot } = require('../services/examRoomTimetable');

process.env.AUTH_JWT_SECRET = crypto.randomBytes(32).toString('base64');
process.env.NODE_ENV = 'test';

const ids = {
  systemAdmin: '10000000-0000-4000-8000-000000000001',
  schoolAdmin: '10000000-0000-4000-8000-000000000002',
  teacherA: '10000000-0000-4000-8000-000000000003',
  teacherB: '10000000-0000-4000-8000-000000000004',
  studentA: '10000000-0000-4000-8000-000000000005',
  studentB: '10000000-0000-4000-8000-000000000006',
  noSchoolTeacher: '10000000-0000-4000-8000-000000000007',
  multiSchoolStudent: '10000000-0000-4000-8000-000000000008',
  disabledTeacher: '10000000-0000-4000-8000-000000000009',
  inconsistentRosterStudent: '10000000-0000-4000-8000-000000000010',
  multiSchoolTeacher: '10000000-0000-4000-8000-000000000012',
  disabledStudent: '10000000-0000-4000-8000-000000000013',
  rosterStudent: '10000000-0000-4000-8000-000000000014',
  incompleteTeacher: '10000000-0000-4000-8000-000000000015',
  schoolA: '20000000-0000-4000-8000-000000000001',
  schoolB: '20000000-0000-4000-8000-000000000002',
  suspendedSchool: '20000000-0000-4000-8000-000000000003',
  classA: '30000000-0000-4000-8000-000000000001',
  classB: '30000000-0000-4000-8000-000000000002',
  archivedClass: '30000000-0000-4000-8000-000000000003',
  suspendedSchoolClass: '30000000-0000-4000-8000-000000000004',
  lessonResource: '30000000-0000-4000-8000-000000000005',
  lessonAsset: '40000000-0000-4000-8000-000000000001',
  lessonFile: '40000000-0000-4000-8000-000000000003',
  lessonDraft: '50000000-0000-4000-8000-000000000001',
  lessonDraftAsset: '40000000-0000-4000-8000-000000000002',
  endedStudent: '10000000-0000-4000-8000-000000000011',
};

function makeFixture() {
  const users = new Map([
    [ids.systemAdmin, { role: 'admin', admin_scope: 'system', status: 'active', full_name: 'System Admin', email: 'system@example.invalid' }],
    [ids.schoolAdmin, { role: 'admin', admin_scope: 'school', status: 'active', full_name: 'School Admin', email: 'school-admin@example.invalid' }],
    [ids.teacherA, { role: 'lecturer', admin_scope: null, status: 'active', full_name: 'Teacher A', email: 'teacher-a@example.invalid' }],
    [ids.teacherB, { role: 'lecturer', admin_scope: null, status: 'active', full_name: 'Teacher B', email: 'teacher-b@example.invalid' }],
    [ids.studentA, { role: 'student', admin_scope: null, status: 'active', full_name: 'Student A', email: 'student-a@example.invalid' }],
    [ids.studentB, { role: 'student', admin_scope: null, status: 'active', full_name: 'Student B', email: 'student-b@example.invalid' }],
    [ids.noSchoolTeacher, { role: 'lecturer', admin_scope: null, status: 'active', full_name: 'No School', email: 'no-school@example.invalid' }],
    [ids.multiSchoolStudent, { role: 'student', admin_scope: null, status: 'active', full_name: 'Multi School', email: 'multi-school@example.invalid' }],
    [ids.disabledTeacher, { role: 'lecturer', admin_scope: null, status: 'disabled', full_name: 'Disabled', email: 'disabled@example.invalid' }],
    [ids.inconsistentRosterStudent, { role: 'student', admin_scope: null, status: 'active', full_name: 'Inconsistent', email: 'inconsistent@example.invalid' }],
    [ids.endedStudent, { role: 'student', admin_scope: null, status: 'active', full_name: 'Ended Student', email: 'ended@example.invalid' }],
    [ids.multiSchoolTeacher, { role: 'lecturer', admin_scope: null, status: 'active', full_name: 'Multi School Teacher', email: 'multi-teacher@example.invalid' }],
    [ids.disabledStudent, { role: 'student', admin_scope: null, status: 'disabled', full_name: 'Disabled Student', email: 'disabled-student@example.invalid' }],
    [ids.rosterStudent, { role: 'student', admin_scope: null, status: 'active', full_name: 'Roster Only Student', email: 'roster-only@example.invalid' }],
    [ids.incompleteTeacher, {
      role: 'lecturer',
      admin_scope: null,
      status: 'active',
      full_name: 'Incomplete Teacher',
      email: 'incomplete-teacher@example.invalid',
      profile_completed_at: null,
    }],
  ]);
  const schools = new Map([
    [ids.schoolA, { name: 'School A', status: 'active' }],
    [ids.schoolB, { name: 'School B', status: 'active' }],
    [ids.suspendedSchool, { name: 'Suspended School', status: 'suspended' }],
  ]);
  const memberships = [
    { user_id: ids.schoolAdmin, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.teacherA, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.teacherB, school_id: ids.schoolB, status: 'active' },
    { user_id: ids.studentA, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.studentB, school_id: ids.schoolB, status: 'active' },
    { user_id: ids.noSchoolTeacher, school_id: ids.schoolA, status: 'inactive' },
    { user_id: ids.multiSchoolStudent, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.multiSchoolStudent, school_id: ids.schoolB, status: 'active' },
    { user_id: ids.inconsistentRosterStudent, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.inconsistentRosterStudent, school_id: ids.schoolB, status: 'active' },
    { user_id: ids.endedStudent, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.multiSchoolTeacher, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.multiSchoolTeacher, school_id: ids.schoolB, status: 'active' },
    { user_id: ids.disabledStudent, school_id: ids.schoolA, status: 'active' },
    { user_id: ids.rosterStudent, school_id: ids.schoolB, status: 'active' },
  ];
  const classes = [
    { id: ids.classA, school_id: ids.schoolA, code: '10A1', name: 'Lớp 10A1', grade: '10', academic_year: '2026-2027', status: 'active' },
    { id: ids.classB, school_id: ids.schoolB, code: '10B1', name: 'Lớp 10B1', grade: '10', academic_year: '2026-2027', status: 'active' },
    { id: ids.archivedClass, school_id: ids.schoolA, code: '10A2', name: 'Lớp lưu trữ', grade: '10', academic_year: '2026-2027', status: 'archived' },
    { id: ids.suspendedSchoolClass, school_id: ids.suspendedSchool, code: '10C1', name: 'Lớp trường tạm ngưng', grade: '10', academic_year: '2026-2027', status: 'active' },
  ];
  const classMemberships = [
    { class_id: ids.classA, student_user_id: ids.studentA, status: 'active' },
    { class_id: ids.classA, student_user_id: ids.endedStudent, status: 'ended' },
    { class_id: ids.classB, student_user_id: ids.studentB, status: 'active' },
    { class_id: ids.classB, student_user_id: ids.rosterStudent, status: 'active' },
    { class_id: ids.classA, student_user_id: ids.inconsistentRosterStudent, status: 'active' },
    { class_id: ids.classA, student_user_id: ids.disabledStudent, status: 'active' },
  ];
  const teacherAssignments = [
    { class_id: ids.classA, teacher_user_id: ids.teacherA, school_id: ids.schoolA, subject: 'Ngữ văn', revoked_at: null },
    { class_id: ids.classB, teacher_user_id: ids.teacherB, school_id: ids.schoolB, subject: 'Toán học', revoked_at: null },
  ];
  const studentTermGrades = [
    {
      class_id: ids.classA,
      student_user_id: ids.studentA,
      subject: 'Ngữ văn',
      academic_year: '2026-2027',
      semester: 'Kỳ 1',
      confirmed_average: 8,
    },
    {
      class_id: ids.classA,
      student_user_id: ids.disabledStudent,
      subject: 'Ngữ văn',
      academic_year: '2026-2027',
      semester: 'Kỳ 1',
      confirmed_average: 0,
    },
  ];
  const sessions = new Map([...users.keys()].map((userId) => [`session-${userId}`, userId]));
  return {
    users,
    schools,
    memberships,
    classes,
    classMemberships,
    teacherAssignments,
    homeroomAssignments: [],
    studentTermGrades,
    sessions,
    assessments: new Map(),
    provenanceReads: new Map(),
    examRooms: new Map(),
    classAssignments: [],
    classAssignmentSubmissions: [],
    classLearningResources: [],
    classLearningResourceVersions: [],
    classLearningResourceContentSnapshots: new Map(),
    classLearningResourceAssets: new Map(),
    classLearningResourceFiles: new Map(),
    learningResourceBlobs: new Map(),
    teacherAssessmentContentSnapshots: new Map(),
    classLearningResourceTextbookMetadata: new Map(),
    teacherLessonDraftAssets: new Map(),
    assetQueries: [],
    classTimetableEvents: new Map(),
    examSessions: new Map(),
    examSubmissionFiles: new Map(),
    mobileExamUploads: new Map(),
    mobileUploadSchemaAvailable: true,
    examGradeEvidenceFiles: new Map(),
    examGrades: new Map(),
    examGradeViews: new Map(),
    examEvents: [],
    examLogs: [],
    examObjectChecks: [],
  };
}

let fixture;
let activeServer;
let baseUrl;

function findLearningResourceBlobById(blobId) {
  return [...fixture.learningResourceBlobs.values()].find((blob) => blob.id === blobId);
}

function getLearningResourceContentHistory(resourceId) {
  const rows = fixture.classLearningResourceVersions
    .filter((version) => version.resource_id === resourceId)
    .flatMap((version) => {
      const snapshot = fixture.classLearningResourceContentSnapshots.get(version.id);
      if (snapshot  && !snapshot.is_restorable) return [];
      if (!snapshot  && version.content === null) return [];
      const file = [...fixture.classLearningResourceFiles.values()]
        .find((item) => item.id === (snapshot?.file_id ?? version.file_id));
      return [{
        id: snapshot?.id ?? version.id,
        restore_id: snapshot?.id ?? version.id,
        version_id: version.id,
        resource_id: resourceId,
        version_no: snapshot?.version_no ?? version.version_no,
        content: snapshot?.content ?? version.content,
        editor_document: snapshot?.editor_document ?? version.editor_document ?? null,
        file_id: snapshot?.file_id ?? version.file_id ?? null,
        created_at: snapshot?.created_at ?? version.captured_at ?? new Date(0),
        title: version.title ?? '',
        file_name: version.file_name ?? file?.originalName ?? null,
        file_media_type: version.file_media_type ?? file?.mediaType ?? null,
        file_size_bytes: version.file_size_bytes ?? file?.sizeBytes ?? null,
        change_kind: version.change_kind ?? 'created',
        is_current: file?.is_current === true,
      }];
    })
    .sort((left, right) => right.version_no - left.version_no);
  return rows.slice(0, 3);
}

const poolModulePath = require.resolve('../db/pool');
const poolModule = new Module(poolModulePath);
poolModule.filename = poolModulePath;
poolModule.loaded = true;
poolModule.exports = { getPool: () => fakePool };
require.cache[poolModulePath] = poolModule;
const provenanceModulePath = require.resolve('../services/contentProvenance.service');
const provenanceModule = require(provenanceModulePath);
const provenanceTestModule = new Module(provenanceModulePath);
provenanceTestModule.filename = provenanceModulePath;
provenanceTestModule.loaded = true;
provenanceTestModule.exports = {
  ...provenanceModule,
  createContentProvenanceService: () => ({
    persistQuestionAssessment: async ({ targetId }) => ({
      artifactId: targetId,
      assessmentItemId: ids.lessonResource,
      assessmentRevisionId: ids.lessonDraft,
    }),
    persistGeneratedLessonDraftRevision: async () => ({
      generation: null,
      revision: { id: ids.lessonDraft },
    }),
    persistTeacherLessonDraftRevision: async () => ({ revision: { id: ids.lessonDraft } }),
    getTeacherLessonDraftGeneration: async () => null,
    getTeacherLessonDraftProvenance: async ({ ownerUserId, targetId }) => {
      const result = fixture.provenanceReads.get(`draft:${ownerUserId}:${targetId}`);
      if (!result) {
        const error = new Error('Not found.');
        error.status = 404;
        throw error;
      }
      return result;
    },
    listTeacherLessonDraftRevisions: async ({ ownerUserId, targetId, beforeRevisionNo, limit }) => {
      const result = fixture.provenanceReads.get(`draft-revisions:${ownerUserId}:${targetId}`);
      if (!result) {
        const error = new Error('Not found.');
        error.status = 404;
        throw error;
      }
      assert.equal(beforeRevisionNo, undefined);
      assert.equal(limit, undefined);
      return result;
    },
    getTeacherAssessmentProvenance: async ({ ownerUserId, schoolId, kind, clientId }) => {
      const result = fixture.provenanceReads.get(`assessment:${ownerUserId}:${schoolId}:${kind}:${clientId}`);
      if (!result) {
        const error = new Error('Not found.');
        error.status = 404;
        throw error;
      }
      return result;
    },
    markResourceDerivativesReviewRequired: async () => ({ updatedArtifacts: 0 }),
  }),
};
require.cache[provenanceModulePath] = provenanceTestModule;
const schoolService = require('../services/school.service');

function getActiveSchoolIds(userId) {
  return [...new Set(fixture.memberships
    .filter((membership) => membership.user_id === userId  && membership.status === 'active')
    .filter((membership) => fixture.schools.get(membership.school_id)?.status === 'active')
    .map((membership) => membership.school_id))];
}

function classRow(classroom) {
  return {
    ...classroom,
    school_name: fixture.schools.get(classroom.school_id).name,
  };
}

const fakePool = {
  async connect() {
    return {
      query: (sql, values) => fakePool.query(sql, values),
      release() {},
    };
  },
  async query(sql, values = []) {
    const query = sql.replace(/\s+/g, ' ').trim();
    if (query.startsWith('INSERT INTO learning_resource_blobs')) {
      const [id, digest, sizeBytes, content] = values;
      const existing = fixture.learningResourceBlobs.get(digest);
      if (existing  && (!existing.content.equals(content) || existing.sizeBytes !== sizeBytes)) {
        return { rowCount: 0, rows: [] };
      }
      const blob = existing ?? { id, digest, sizeBytes, content: Buffer.from(content) };
      fixture.learningResourceBlobs.set(digest, blob);
      return {
        rowCount: 1,
        rows: [{ id: blob.id, content_sha256: digest, size_bytes: sizeBytes }],
      };
    }
    if (query.startsWith('SELECT id, content_sha256, size_bytes FROM learning_resource_blobs')) {
      const blob = [...fixture.learningResourceBlobs.values()].find((item) => item.id === values[0]);
      return {
        rowCount: blob ? 1 : 0,
        rows: blob ? [{ id: blob.id, content_sha256: blob.digest, size_bytes: blob.sizeBytes }] : [],
      };
    }
    if (query.includes('version_ai_processing_allowed')) {
      const [resourceId, schoolId, role, userId] = values;
      const resource = fixture.classLearningResources.find((item) => {
        if (item.id !== resourceId || item.school_id !== schoolId) return false;
        const classroom = fixture.classes.find((entry) => entry.id === item.class_id);
        if (!classroom || classroom.status !== 'active'
          || fixture.schools.get(classroom.school_id)?.status !== 'active') return false;
        if (role === 'lecturer') {
          return item.teacher_user_id === userId  && fixture.teacherAssignments.some((assignment) => (
            assignment.class_id === item.class_id
             && assignment.teacher_user_id === userId
             && assignment.school_id === item.school_id
             && assignment.subject.trim().toLowerCase() === item.subject.trim().toLowerCase()
             && assignment.revoked_at === null
          ));
        }
        return role === 'student'  && item.access_scope === 'class'
           && fixture.classMemberships.some((membership) => (
            membership.class_id === item.class_id
             && membership.student_user_id === userId
             && membership.status === 'active'
          ));
      });
      if (!resource) return { rowCount: 0, rows: [] };
      const version = fixture.classLearningResourceVersions
        .filter((item) => item.resource_id === resourceId)
        .sort((left, right) => right.version_no - left.version_no)[0];
      return {
        rowCount: 1,
        rows: [{
          ...resource,
          version_id: version?.id ?? null,
          version_no: version?.version_no ?? null,
          version_title: version?.title ?? null,
          version_content: version?.content ?? null,
          version_editor_document: version?.editor_document ?? null,
          version_source_type: version?.source_type ?? null,
          version_author: version?.author ?? null,
          version_source_url: version?.source_url ?? null,
          version_license_type: version?.license_type ?? null,
          version_copyright_status: version?.copyright_status ?? null,
          version_access_scope: version?.access_scope ?? null,
          version_ai_processing_allowed: version?.ai_processing_allowed ?? null,
          version_rights_notes: version?.rights_notes ?? null,
        }],
      };
    }
    if (query.startsWith('INSERT INTO class_learning_resource_versions')) {
      const [resourceId, versionId, userId, changeKind] = values;
      const resource = fixture.classLearningResources.find((item) => item.id === resourceId);
      if (!resource) return { rowCount: 0, rows: [] };
      const file = [...fixture.classLearningResourceFiles.values()].find((item) => (
        item.resourceId === resourceId  && item.is_current
      ));
      const versionNo = fixture.classLearningResourceVersions
        .filter((version) => version.resource_id === resourceId)
        .reduce((latest, version) => Math.max(latest, version.version_no), 0) + 1;
      const version = {
        id: versionId,
        resource_id: resourceId,
        version_no: versionNo,
        created_by: userId,
        change_kind: changeKind,
        file_id: file?.id ?? null,
        content: resource.content ?? '',
        editor_document: resource.editor_document ?? null,
      };
      fixture.classLearningResourceVersions.push(version);
      return { rowCount: 1, rows: [version] };
    }
    if (query.startsWith('UPDATE class_learning_resource_versions SET content_sha256')) {
      const version = fixture.classLearningResourceVersions.find((item) => item.id === values[0]);
      if (version) version.content_sha256 = values[1];
      return { rowCount: version ? 1 : 0, rows: [] };
    }
    if (query.startsWith('INSERT INTO class_learning_resource_content_snapshots')) {
      const [id, resourceId, versionId, versionNo, content, editorDocument, fileId, contentSha256] = values;
      const snapshot = {
        id,
        resource_id: resourceId,
        version_id: versionId,
        version_no: versionNo,
        content,
        editor_document: editorDocument,
        file_id: fileId,
        content_sha256: contentSha256,
        is_restorable: true,
      };
      fixture.classLearningResourceContentSnapshots.set(versionId, snapshot);
      return { rowCount: 1, rows: [] };
    }
    if (query.startsWith('SELECT id FROM class_learning_resource_assets WHERE resource_id')) {
      return { rowCount: 0, rows: [] };
    }
    if (query.startsWith('INSERT INTO class_learning_resource_snapshot_assets')
      || query.startsWith('WITH ranked_snapshots')
      || query.startsWith('DELETE FROM class_learning_resource_content_snapshots')
      || query.startsWith('UPDATE class_learning_resource_versions version SET content = NULL')) {
      return { rowCount: 0, rows: [] };
    }
    if (query.startsWith('SELECT r.id FROM class_learning_resources r WHERE r.id = $1')) {
      const [resourceId, classId, schoolId, teacherId] = values;
      const resource = fixture.classLearningResources.find((item) => (
        item.id === resourceId  && item.class_id === classId  && item.school_id === schoolId
           && item.teacher_user_id === teacherId  && !item.deleted_at
      ));
      return { rowCount: resource ? 1 : 0, rows: resource ? [{ id: resourceId }] : [] };
    }
    if (query.startsWith('SELECT v.version_no, v.change_kind, v.captured_at')) {
      const [resourceId] = values;
      const rows = fixture.classLearningResourceVersions
        .filter((version) => version.resource_id === resourceId)
        .sort((left, right) => right.version_no - left.version_no)
        .map((version) => {
          const file = [...fixture.classLearningResourceFiles.values()]
            .find((item) => item.id === version.file_id);
          return {
            version_no: version.version_no,
            change_kind: version.change_kind ?? 'created',
            captured_at: version.captured_at ?? new Date(0),
            file_id: version.file_id ?? null,
            file_name: version.file_name ?? file?.originalName ?? null,
            file_media_type: version.file_media_type ?? file?.mediaType ?? null,
            file_size_bytes: version.file_size_bytes ?? file?.sizeBytes ?? null,
            is_current: file?.is_current ?? false,
            replaces_file_id: file?.replaces_file_id ?? null,
            history_origin: 'application',
          };
        });
      return { rowCount: rows.length, rows };
    }
    if (query.startsWith('WITH candidate_content_versions AS')) {
      const [resourceId, restoreId, classId, schoolId, teacherId] = values;
      const rows = getLearningResourceContentHistory(resourceId);
      if (!query.includes('JOIN class_learning_resources resource ON resource.id = ranked.resource_id')) {
        return { rowCount: rows.length, rows };
      }
      const resource = fixture.classLearningResources.find((item) => (
        item.id === resourceId  && item.class_id === classId  && item.school_id === schoolId
           && item.teacher_user_id === teacherId  && !item.deleted_at
           && fixture.teacherAssignments.some((assignment) => (
            assignment.class_id === item.class_id  && assignment.teacher_user_id === teacherId
               && assignment.school_id === schoolId
               && assignment.subject.trim().toLowerCase() === item.subject.trim().toLowerCase()
               && assignment.revoked_at === null
          ))
      ));
      const row = resource  && rows.find((version) => version.restore_id === restoreId);
      return {
        rowCount: row ? 1 : 0,
        rows: row ? [{ ...row, subject: resource.subject }] : [],
      };
    }
    if (query.startsWith('SELECT id, version_no, is_current FROM class_learning_resource_files')) {
      const [resourceId] = values;
      const rows = [...fixture.classLearningResourceFiles.values()]
        .filter((file) => file.resourceId === resourceId)
        .sort((a, b) => b.version_no - a.version_no)
        .map((file) => ({ id: file.id, version_no: file.version_no, is_current: file.is_current }));
      return { rowCount: rows.length, rows };
    }
    if (query.startsWith('UPDATE class_learning_resource_files SET is_current = false')) {
      const [, fileId] = values;
      const file = [...fixture.classLearningResourceFiles.values()].find((item) => item.id === fileId);
      if (file) file.is_current = false;
      return { rowCount: file ? 1 : 0, rows: [] };
    }
    if (query.startsWith('UPDATE class_learning_resources r SET deleted_at = now()')) {
      const [resourceId, classId, schoolId, teacherId, subject] = values;
      const resource = fixture.classLearningResources.find((item) => (
        item.id === resourceId  && item.class_id === classId  && item.school_id === schoolId
           && item.teacher_user_id === teacherId  && item.subject === subject  && !item.deleted_at
      ));
      if (!resource) return { rowCount: 0, rows: [] };
      resource.deleted_at = new Date();
      return { rowCount: 1, rows: [{ id: resourceId }] };
    }
    if (query.startsWith('INSERT INTO class_learning_resource_files')) {
      const [id, resourceId, originalName, mediaType, sizeBytes] = values;
      const hasExplicitVersion = values.length === 9;
      const versionNo = hasExplicitVersion ? values[5] : 1;
      const replacesFileId = hasExplicitVersion ? values[6] : null;
      const blobId = hasExplicitVersion ? values[7] : values[5];
      const contentSha256 = hasExplicitVersion ? values[8] : values[6];
      const file = {
        id,
        resourceId,
        originalName,
        mediaType,
        sizeBytes,
        content: null,
        version_no: versionNo,
        is_current: true,
        replaces_file_id: replacesFileId,
        blob_id: blobId ?? null,
        content_sha256: contentSha256 ?? null,
      };
      fixture.classLearningResourceFiles.set(id, file);
      return {
        rowCount: 1,
        rows: [{ id, original_name: originalName, media_type: mediaType, size_bytes: sizeBytes }],
      };
    }
    if (query.startsWith('INSERT INTO class_learning_resource_textbook_metadata')) {
      const [resourceId, fileId, metadata] = values;
      fixture.classLearningResourceTextbookMetadata.set(fileId, {
        resource_id: resourceId,
        file_id: fileId,
        metadata: JSON.parse(metadata),
      });
      return { rowCount: 1, rows: [] };
    }
    if (query.includes('FROM teacher_lesson_draft_assets a')) {
      fixture.assetQueries.push(query);
      const [draftId, assetId, teacherUserId] = values;
      const asset = fixture.teacherLessonDraftAssets.get(assetId);
      const authorized = asset?.draftId === draftId  && asset.teacherUserId === teacherUserId;
      if (!authorized) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [query.includes('a.content')
          ? {
            original_name: asset.originalName,
            media_type: asset.mediaType,
            content: asset.blobId
              ? findLearningResourceBlobById(asset.blobId)?.content ?? asset.content
              : asset.content,
          }
          : { media_type: asset.mediaType, size_bytes: asset.sizeBytes }],
      };
    }
    if (query.includes('FROM class_learning_resource_assets a')) {
      fixture.assetQueries.push(query);
      const [resourceId, assetId, schoolId, role, userId] = values;
      const asset = fixture.classLearningResourceAssets.get(assetId);
      const resource = fixture.classLearningResources.find((item) => item.id === resourceId);
      const classroom = resource  && fixture.classes.find((item) => item.id === resource.class_id);
      const school = classroom  && fixture.schools.get(classroom.school_id);
      const authorizedTeacher = role === 'lecturer'
         && !resource?.deleted_at
         && resource?.teacher_user_id === userId
         && fixture.teacherAssignments.some((assignment) => (
          assignment.class_id === resource.class_id  && assignment.teacher_user_id === userId
             && assignment.school_id === schoolId  && assignment.subject === resource.subject
             && assignment.revoked_at === null
        ));
      const authorizedStudent = role === 'student'  && resource?.access_scope === 'class'
         && !resource?.deleted_at
         && fixture.classMemberships.some((membership) => (
          membership.class_id === resource?.class_id  && membership.student_user_id === userId
             && membership.status === 'active'
        ));
      const authorized = asset?.resourceId === resourceId  && classroom?.school_id === schoolId
         && classroom.status === 'active'  && school?.status === 'active'
         && (authorizedTeacher || authorizedStudent);
      if (!authorized) return { rowCount: 0, rows: [] };
      return {
        rowCount: 1,
        rows: [query.includes('a.content')
          ? {
            original_name: asset.originalName,
            media_type: asset.mediaType,
            content: asset.blobId
              ? findLearningResourceBlobById(asset.blobId)?.content ?? asset.content
              : asset.content,
          }
          : { media_type: asset.mediaType, size_bytes: asset.sizeBytes }],
      };
    }
    if (query.startsWith('SELECT f.original_name, f.media_type, f.size_bytes,')
       && query.includes('FROM class_learning_resource_files f')) {
      const [resourceId, fileId, schoolId, role, userId] = values;
      const file = fixture.classLearningResourceFiles.get(fileId);
      const resource = fixture.classLearningResources.find((item) => item.id === resourceId);
      const classroom = resource  && fixture.classes.find((item) => item.id === resource.class_id);
      const school = classroom  && fixture.schools.get(classroom.school_id);
      const authorizedTeacher = role === 'lecturer'
         && !resource?.deleted_at
         && resource?.teacher_user_id === userId
         && fixture.teacherAssignments.some((assignment) => (
          assignment.class_id === resource.class_id  && assignment.teacher_user_id === userId
             && assignment.school_id === schoolId  && assignment.subject === resource.subject
             && assignment.revoked_at === null
        ));
      const authorizedStudent = role === 'student'  && !resource?.deleted_at  && resource?.access_scope === 'class'
         && fixture.classMemberships.some((membership) => (
          membership.class_id === resource?.class_id  && membership.student_user_id === userId
             && membership.status === 'active'
        ));
      const authorized = file?.resourceId === resourceId  && classroom?.school_id === schoolId
         && classroom.status === 'active'  && school?.status === 'active'
         && (authorizedTeacher || authorizedStudent);
      return authorized
        ? {
          rowCount: 1,
          rows: [{
            original_name: file.originalName,
            media_type: file.mediaType,
            size_bytes: file.sizeBytes,
            content: file.blob_id
              ? findLearningResourceBlobById(file.blob_id)?.content ?? file.content
              : file.content,
          }],
        }
        : { rowCount: 0, rows: [] };
    }
    if (query.startsWith('SELECT payload, sections FROM teacher_exam_rooms')) {
      throw new Error('teacher_exam_rooms has no sections column.');
    }
    if (query.startsWith('SELECT id FROM teacher_exam_rooms')
       && query.includes('teacher_user_id = $1 AND school_id = $2')) {
      const [teacherUserId, schoolId] = values;
      return {
        rows: [...fixture.examRooms.values()]
          .filter((room) => room.teacher_user_id === teacherUserId  && room.school_id === schoolId)
          .map(({ id }) => ({ id })),
      };
    }
    if (query.startsWith('SELECT f.original_name, f.media_type, f.size_bytes, f.content')
       && query.includes('WHERE s.id = $1 AND f.id = $2 AND s.student_user_id = $3')
       && (query.includes('FROM teacher_exam_grade_evidence_files f')
        || query.includes('FROM teacher_exam_submission_files f'))) {
      const [sessionId, fileId, studentId, schoolId] = values;
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId  && item.status === 'submitted'
      ));
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      const file = query.includes('FROM teacher_exam_grade_evidence_files f')
        ? fixture.examGradeEvidenceFiles.get(fileId)
        : fixture.examSubmissionFiles.get(fileId);
      const gradeEvidence = query.includes('FROM teacher_exam_grade_evidence_files f');
      const authorized = room?.school_id === schoolId  && file?.sessionId === sessionId
         && fixture.examGrades.get(sessionId)?.published_at
         && fixture.classMemberships.some((membership) => (
          membership.class_id === session.class_id  && membership.student_user_id === studentId
             && membership.status === 'active'
        ));
      return authorized
        ? {
          rowCount: 1,
          rows: [{
            original_name: file.originalName,
            media_type: file.mediaType,
            size_bytes: file.sizeBytes,
            content: file.content,
          }],
        }
        : { rowCount: 0, rows: [] };
    }
    if (query.startsWith('SELECT s.id AS session_id, s.room_id, s.class_id, s.submitted_at, s.answers')) {
      const [schoolId, studentId] = values;
      const rows = [...fixture.examSessions.values()].flatMap((session) => {
        const room = fixture.examRooms.get(session.room_id);
        const classroom = fixture.classes.find((item) => item.id === session.class_id);
        const grade = fixture.examGrades.get(session.id);
        const hasMembership = fixture.classMemberships.some((membership) => (
          membership.class_id === session.class_id  && membership.student_user_id === studentId
             && membership.status === 'active'
        ));
        const hasSchoolMembership = fixture.memberships.some((membership) => (
          membership.user_id === studentId  && membership.school_id === schoolId  && membership.status === 'active'
        ));
        const user = fixture.users.get(studentId);
        if (session.student_user_id !== studentId || session.status !== 'submitted' || !grade
          || !grade.published_at
          || room?.school_id !== schoolId || classroom?.school_id !== schoolId || classroom.status !== 'active'
          || !hasMembership || !hasSchoolMembership || user?.status !== 'active' || user.role !== 'student') {
          return [];
        }
        return [{
          session_id: session.id,
          room_id: session.room_id,
          class_id: session.class_id,
          submitted_at: session.submitted_at,
          answers: session.answers,
          payload: room.payload,
          starts_at: new Date(room.starts_at),
          class_name: classroom.name,
          academic_year: classroom.academic_year,
          question_scores: grade.question_scores,
          question_feedback: grade.question_feedback,
          total_score: grade.total_score,
          teacher_feedback: grade.teacher_feedback,
          graded_at: grade.graded_at,
          published_at: grade.published_at,
          is_read: fixture.examGradeViews.get(session.id)?.getTime() === new Date(grade.graded_at).getTime(),
          files: [...fixture.examSubmissionFiles.values()]
            .filter((file) => file.sessionId === session.id)
            .map((file) => ({
              id: file.id,
              questionNumber: file.questionNumber,
              name: file.originalName,
              mediaType: file.mediaType,
              sizeBytes: file.sizeBytes,
            })),
          grade_evidence_files: [...fixture.examGradeEvidenceFiles.values()]
            .filter((file) => file.sessionId === session.id)
            .map((file) => ({
              id: file.id,
              questionId: file.questionId,
              name: file.originalName,
              mediaType: file.mediaType,
              sizeBytes: file.sizeBytes,
            })),
        }];
      });
      return { rows };
    }
    if (query.includes('INSERT INTO teacher_exam_grade_views')) {
      const [sessionId, studentId, schoolId] = values;
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId  && item.status === 'submitted'
      ));
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      const classroom = session ? fixture.classes.find((item) => item.id === session.class_id) : null;
      const grade = session ? fixture.examGrades.get(session.id) : null;
      const authorized = room?.school_id === schoolId  && classroom?.school_id === schoolId
         && classroom.status === 'active'  && grade?.published_at
         && fixture.classMemberships.some((item) => (
          item.class_id === session.class_id  && item.student_user_id === studentId  && item.status === 'active'
        ))
         && fixture.memberships.some((item) => (
          item.user_id === studentId  && item.school_id === schoolId  && item.status === 'active'
        ));
      if (!authorized) return { rows: [] };
      const readAt = new Date(grade.graded_at);
      fixture.examGradeViews.set(sessionId, readAt);
      return { rows: [{ viewed_graded_at: readAt }] };
    }
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(query)) return { rows: [] };
    if (query.includes('DELETE FROM teacher_exam_mobile_upload_sessions WHERE expires_at <= now()')) {
      if (!fixture.mobileUploadSchemaAvailable) {
        const error = new Error('relation "teacher_exam_mobile_upload_sessions" does not exist');
        error.code = '42P01';
        throw error;
      }
      for (const [hash, upload] of fixture.mobileExamUploads) {
        if (upload.expiresAt <= Date.now()) fixture.mobileExamUploads.delete(hash);
      }
      return { rows: [] };
    }
    if (query.includes('LEAST(')  && query.includes('FROM teacher_exam_sessions s')
       && query.includes('AS expires_at')) {
      const [sessionId, studentId, schoolId] = values;
      const session = [...fixture.examSessions.values()].find((item) => item.id === sessionId);
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      if (!session || session.student_user_id !== studentId || !room || room.school_id !== schoolId
        || !['in-progress', 'review'].includes(session.status)) return { rows: [] };
      const expiresAt = Math.min(
        Date.now() + 30 * 60_000,
        new Date(session.started_at).getTime() + room.payload.durationMinutes * 60_000,
      );
      if (Date.now() >= expiresAt) return { rows: [] };
      return { rows: [{
        started_at: session.started_at,
        status: session.status,
        payload: room.payload,
        expires_at: new Date(expiresAt),
      }] };
    }
    if (query.includes('SELECT count(*)::int AS count')
       && query.includes('FROM teacher_exam_mobile_upload_sessions')) {
      const [sessionId] = values;
      return {
        rows: [{
          count: [...fixture.mobileExamUploads.values()].filter((item) => (
            item.sessionId === sessionId  && item.expiresAt > Date.now()
          )).length,
        }],
      };
    }
    if (query.includes('INSERT INTO teacher_exam_mobile_upload_sessions')) {
      const [tokenHash, sessionId, questionNumber, expiresAt] = values;
      fixture.mobileExamUploads.set(tokenHash, {
        tokenHash,
        sessionId,
        questionNumber,
        expiresAt: new Date(expiresAt).getTime(),
        originalName: null,
        mediaType: null,
        sizeBytes: null,
        content: null,
      });
      return { rows: [{ expires_at: new Date(expiresAt) }] };
    }
    if (query.includes('SELECT m.content IS NOT NULL AS uploaded')) {
      const [tokenHash] = values;
      const upload = fixture.mobileExamUploads.get(tokenHash);
      const session = upload  && [...fixture.examSessions.values()].find((item) => item.id === upload.sessionId);
      return upload  && session  && session.status !== 'submitted'  && upload.expiresAt > Date.now()
        ? { rows: [{ uploaded: Boolean(upload.content), original_name: upload.originalName }] }
        : { rows: [] };
    }
    if (query.includes('SELECT m.question_number')
       && query.includes('teacher_exam_mobile_upload_sessions')
       && query.includes('m.content IS NULL')) {
      const [tokenHash] = values;
      const upload = fixture.mobileExamUploads.get(tokenHash);
      const session = upload  && [...fixture.examSessions.values()].find((item) => item.id === upload.sessionId);
      return upload  && session  && session.status !== 'submitted'  && upload.expiresAt > Date.now()
         && !upload.content ? { rows: [{ question_number: upload.questionNumber }] } : { rows: [] };
    }
    if (query.includes('UPDATE teacher_exam_mobile_upload_sessions m')) {
      const [tokenHash, originalName, mediaType, sizeBytes, content] = values;
      const upload = fixture.mobileExamUploads.get(tokenHash);
      const session = upload  && [...fixture.examSessions.values()].find((item) => item.id === upload.sessionId);
      if (!upload || !session || session.status === 'submitted' || upload.expiresAt <= Date.now()
        || upload.content) return { rows: [] };
      Object.assign(upload, { originalName, mediaType, sizeBytes, content });
      return { rows: [{ question_number: upload.questionNumber }] };
    }
    if (query.includes('SELECT m.original_name, m.media_type, m.size_bytes, m.content')
       && query.includes('teacher_exam_mobile_upload_sessions')) {
      const [tokenHash] = values;
      const upload = fixture.mobileExamUploads.get(tokenHash);
      const session = upload  && [...fixture.examSessions.values()].find((item) => item.id === upload.sessionId);
      return upload  && session  && session.status !== 'submitted'  && upload.expiresAt > Date.now()  && upload.content
        ? { rows: [{
          original_name: upload.originalName,
          media_type: upload.mediaType,
          size_bytes: upload.sizeBytes,
          content: upload.content,
        }] }
        : { rows: [] };
    }
    if (query.includes('DELETE FROM teacher_exam_mobile_upload_sessions m')
       && query.includes('USING teacher_exam_sessions s')) {
      const [tokenHash, sessionId, studentId, schoolId] = values;
      const upload = fixture.mobileExamUploads.get(tokenHash);
      const session = upload  && [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId
      ));
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      const authorized = upload?.sessionId === sessionId  && room?.school_id === schoolId;
      if (authorized) fixture.mobileExamUploads.delete(tokenHash);
      return { rowCount: authorized ? 1 : 0, rows: [] };
    }
    if (query.includes('FROM auth_sessions s')) {
      const userId = fixture.sessions.get(values[0]);
      const user = userId === values[1] ? fixture.users.get(userId) : null;
      if (!user || user.status !== 'active') return { rows: [] };
      return {
        rows: [{
          id: userId,
          role: user.role,
          admin_scope: user.admin_scope,
          must_change_password: false,
          profile_completed_at: user.profile_completed_at === undefined
            ? new Date()
            : user.profile_completed_at,
          school_ids: getActiveSchoolIds(userId),
        }],
      };
    }
    if (query.includes('COUNT(DISTINCT s.id)::int AS active_school_count')) {
      const user = fixture.users.get(values[0]);
      if (!user) return { rows: [] };
      const activeSchoolIds = getActiveSchoolIds(values[0]);
      return {
        rows: [{
          role: user.role,
          status: user.status,
          active_school_count: activeSchoolIds.length,
          school_id: activeSchoolIds[0] ?? null,
        }],
      };
    }
    if (query.includes('INSERT INTO teacher_assessments')) {
      const [id, teacherUserId, schoolId, kind, clientId, title, payload, sections] = values;
      const key = `${teacherUserId}:${kind}:${clientId}`;
      const existing = fixture.assessments.get(key);
      const row = {
        id: existing?.id ?? id,
        teacher_user_id: teacherUserId,
        school_id: schoolId,
        kind,
        client_id: clientId,
        title,
        payload: JSON.parse(payload),
        sections: JSON.parse(sections),
      };
      fixture.assessments.set(key, row);
      return { rows: [{ id: row.id, client_id: row.client_id, payload: row.payload, sections: row.sections }] };
    }
    if (query.startsWith('SELECT revision_no FROM content_revisions')) {
      return { rowCount: 1, rows: [{ revision_no: 1 }] };
    }
    if (query.startsWith('INSERT INTO teacher_assessment_content_snapshots')) {
      const [id, assessmentId, artifactId, itemId, revisionId, revisionNo, title, payload, sections] = values;
      fixture.teacherAssessmentContentSnapshots.set(assessmentId, {
        id,
        assessment_id: assessmentId,
        artifact_id: artifactId,
        item_id: itemId,
        revision_id: revisionId,
        revision_no: revisionNo,
        title,
        payload: JSON.parse(payload),
        sections: JSON.parse(sections),
        is_restorable: true,
      });
      return { rowCount: 1, rows: [] };
    }
    if (query.startsWith('WITH ranked_snapshots')
       && query.includes('teacher_assessment_content_snapshots')
      || query.startsWith('DELETE FROM teacher_assessment_content_snapshots')) {
      return { rowCount: 0, rows: [] };
    }
    if (query.includes('UPDATE teacher_assessments')
       && query.includes('content_provenance_remap_assessment_payload')) {
      const [id, teacherUserId] = values;
      const row = [...fixture.assessments.values()].find((assessment) => (
        assessment.id === id  && assessment.teacher_user_id === teacherUserId
      ));
      return row
        ? { rows: [{ client_id: row.client_id, payload: row.payload, sections: row.sections }] }
        : { rows: [] };
    }
    if (query.includes('DELETE FROM teacher_assessments')) {
      const [teacherUserId, schoolId, kind, clientId] = values;
      const key = `${teacherUserId}:${kind}:${clientId}`;
      const assessment = fixture.assessments.get(key);
      if (!assessment || assessment.school_id !== schoolId) return { rowCount: 0 };
      fixture.assessments.delete(key);
      return { rowCount: 1 };
    }
    if (query.includes('FROM teacher_assessments')
       && query.includes("kind = 'exam' AND client_id = $3")) {
      const [teacherUserId, schoolId, clientId] = values;
      const assessment = fixture.assessments.get(`${teacherUserId}:exam:${clientId}`);
      return {
        rows: assessment  && assessment.school_id === schoolId
          ? [{ payload: assessment.payload, sections: assessment.sections }]
          : [],
      };
    }
    if (query.includes('FROM teacher_assessments')) {
      const [teacherUserId, schoolId, kind] = values;
      return {
        rows: [...fixture.assessments.values()]
          .filter((assessment) => assessment.teacher_user_id === teacherUserId
             && assessment.school_id === schoolId  && assessment.kind === kind)
          .map(({ client_id, payload, sections }) => ({ client_id, payload, sections })),
      };
    }
    if (query.includes('FROM teacher_exam_rooms r')
       && query.includes('FROM class_memberships cm')
       && query.includes('r.payload->\'classIds\' ? c.id::text')) {
      const [schoolId, studentId] = values;
      const rooms = [...fixture.examRooms.values()]
        .filter((room) => room.school_id === schoolId
           && ['scheduled', 'open', 'closed', 'completed'].includes(room.status)
           && fixture.classMemberships.some((membership) => (
            membership.student_user_id === studentId
             && membership.status === 'active'
             && room.payload.classIds.includes(membership.class_id)
             && fixture.classes.some((classroom) => (
              classroom.id === membership.class_id  && classroom.status === 'active'
                 && classroom.school_id === schoolId
            ))
          )))
        .map((room) => ({
          payload: room.payload,
          status: room.status,
          starts_at: room.starts_at,
          in_progress_count: [...fixture.examSessions.values()]
            .filter((session) => session.room_id === room.id  && ['in-progress', 'review'].includes(session.status)).length,
          has_submitted: [...fixture.examSessions.values()].some((session) => (
            session.room_id === room.id  && session.student_user_id === studentId  && session.status === 'submitted'
          )),
        }));
      return { rows: rooms };
    }
    if (query.includes('SELECT token_hash, question_number, original_name, media_type, size_bytes, content')
       && query.includes('teacher_exam_mobile_upload_sessions')) {
      const [sessionId, tokenHashes] = values;
      return {
        rows: tokenHashes.flatMap((hash) => {
          const upload = fixture.mobileExamUploads.get(hash);
          return upload?.sessionId === sessionId  && upload.content  && upload.expiresAt > Date.now()
            ? [{
              token_hash: hash,
              question_number: upload.questionNumber,
              original_name: upload.originalName,
              media_type: upload.mediaType,
              size_bytes: upload.sizeBytes,
              content: upload.content,
            }]
            : [];
        }),
      };
    }
    if (query.includes('INSERT INTO teacher_exam_sessions')) {
      const [id, roomId, studentId, schoolId] = values;
      const room = fixture.examRooms.get(roomId);
      const membership = fixture.classMemberships.find((item) => (
        item.student_user_id === studentId  && item.status === 'active'
         && room?.payload.classIds.includes(item.class_id)
      ));
      const roomEnd = room
        ? new Date(room.payload.startsAt).getTime() + room.payload.durationMinutes * 60_000
        : Number.NaN;
      const roomStart = room ? new Date(room.payload.startsAt).getTime() : Number.NaN;
      if (!room || room.school_id !== schoolId || !['scheduled', 'open'].includes(room.status)
        || !Number.isFinite(roomStart) || Date.now() < roomStart
        || !Number.isFinite(roomEnd) || Date.now() >= roomEnd || !membership) return { rows: [] };
      const key = `${roomId}:${studentId}`;
      const existing = fixture.examSessions.get(key);
      if (existing?.status === 'submitted') return { rows: [] };
      const session = existing ?? {
        id,
        room_id: roomId,
        student_user_id: studentId,
        class_id: membership.class_id,
        status: 'in-progress',
        started_at: new Date(),
        submitted_at: null,
        answers: {},
        result: {},
      };
      fixture.examSessions.set(key, session);
      return { rows: [{ id: session.id, started_at: session.started_at }] };
    }
    if (query.includes('FROM teacher_exam_sessions s JOIN teacher_exam_rooms r')
       && query.includes("r.payload->'settings' AS settings")) {
      const [sessionId, studentId, schoolId] = values;
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId
      ));
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      return session  && room  && (!schoolId || room.school_id === schoolId) ? {
        rows: [{ room_id: session.room_id, status: session.status, settings: room.payload.settings }],
      } : { rows: [] };
    }
    if (query.startsWith('SELECT id FROM exam_logs')) {
      const [sessionId, eventType] = values;
      const existing = fixture.examLogs.find((item) => (
        item.session_id === sessionId  && item.event_type === eventType
           && Date.now() - item.received_at.getTime() < 3_000
      ));
      return { rows: existing ? [{ id: existing.id }] : [] };
    }
    if (query.startsWith('INSERT INTO exam_logs')) {
      const [id, sessionId, studentId, eventType, occurredAt, durationSeconds] = values;
      fixture.examLogs.push({
        id,
        session_id: sessionId,
        student_user_id: studentId,
        event_type: eventType,
        occurred_at: occurredAt,
        duration_seconds: durationSeconds,
        received_at: new Date(),
      });
      return { rowCount: 1, rows: [] };
    }
    if (query.includes('INSERT INTO teacher_exam_events')) {
      const [id, sessionId, eventType] = values;
      fixture.examEvents.push({ id, session_id: sessionId, event_type: eventType, occurred_at: new Date() });
      return { rows: [{ id }] };
    }
    if (query.includes('FROM teacher_exam_events e')
       && query.includes('warning_threshold')) {
      const [sessionId] = values;
      const eventCount = fixture.examEvents.filter((item) => item.session_id === sessionId).length;
      const session = [...fixture.examSessions.values()].find((item) => item.id === sessionId);
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      return room ? {
        rows: [{ event_count: eventCount, warning_threshold: room.payload.settings.warningThreshold }],
      } : { rows: [] };
    }
    if (query.includes("SET status = 'review'")) {
      const [sessionId, studentId] = values;
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId  && item.status === 'in-progress'
      ));
      if (session) session.status = 'review';
      return { rowCount: session ? 1 : 0 };
    }
    if (query.includes('SELECT r.payload FROM teacher_exam_sessions s')) {
      const [sessionId, studentId, schoolId] = values;
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId
           && ['in-progress', 'review'].includes(item.status)
      ));
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      return room?.school_id === schoolId ? { rows: [{ payload: room.payload }] } : { rows: [] };
    }
    if (query.includes('SELECT s.started_at, s.status, r.payload')
       && query.includes('FOR UPDATE OF s')) {
      const [sessionId, studentId, schoolId] = values;
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId
           && ['in-progress', 'review'].includes(item.status)
      ));
      const room = session ? fixture.examRooms.get(session.room_id) : null;
      const deadline = room  && session
        ? session.started_at.getTime() + room.payload.durationMinutes * 60_000
        : Number.NaN;
      return room?.school_id === schoolId  && Date.now() <= deadline
        ? { rows: [{ started_at: session.started_at, status: session.status, payload: room.payload }] }
        : { rows: [] };
    }
    if (query.includes('UPDATE teacher_exam_sessions s')
       && query.includes("SET status = 'submitted'")) {
      assert.match(query, /'answered', \$7::integer/);
      assert.match(query, /'automaticTotal', \$5::numeric/);
      const [
        sessionId, studentId, answers, automaticScores, automaticTotal, manualQuestionIds, answered, schoolId,
      ] = values;
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.student_user_id === studentId
         && ['in-progress', 'review'].includes(item.status)
      ));
      if (!session) return { rows: [] };
      const room = fixture.examRooms.get(session.room_id);
      if (room.school_id !== schoolId) return { rows: [] };
      const parsedAnswers = JSON.parse(answers);
      session.status = 'submitted';
      session.submitted_at = new Date();
      session.answers = parsedAnswers;
      session.result = {
        answered,
        total: room.payload.examSnapshot.questions.length,
        submittedAt: session.submitted_at.toISOString(),
        automaticScores: JSON.parse(automaticScores),
        automaticTotal: Number(automaticTotal),
        manualQuestionIds: JSON.parse(manualQuestionIds),
      };
      return { rows: [{ result: session.result }] };
    }
    if (query.includes('INSERT INTO teacher_exam_submission_files')) {
      const [id, sessionId, questionNumber, originalName, mediaType, sizeBytes, content] = values;
      const file = { id, sessionId, questionNumber, originalName, mediaType, sizeBytes, content };
      fixture.examSubmissionFiles.set(id, file);
      return { rows: [] };
    }
    if (query.includes('DELETE FROM teacher_exam_mobile_upload_sessions WHERE session_id = $1')) {
      const [sessionId] = values;
      for (const [hash, upload] of fixture.mobileExamUploads) {
        if (upload.sessionId === sessionId) fixture.mobileExamUploads.delete(hash);
      }
      return { rows: [] };
    }
    if (query.includes('SELECT f.original_name, f.media_type, f.size_bytes, f.content')
       && query.includes('FROM teacher_exam_submission_files f')) {
      const [teacherId, roomId, sessionId, fileId, schoolId] = values;
      const room = fixture.examRooms.get(roomId);
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.room_id === roomId  && item.status === 'submitted'
      ));
      const file = fixture.examSubmissionFiles.get(fileId);
      const authorized = room?.teacher_user_id === teacherId  && room.school_id === schoolId
         && session  && file?.sessionId === sessionId;
      return authorized
        ? {
          rowCount: 1,
          rows: [{
            original_name: file.originalName,
            media_type: file.mediaType,
            size_bytes: file.sizeBytes,
            content: file.content,
          }],
        }
        : { rowCount: 0, rows: [] };
    }
    if (query.includes('SELECT f.original_name, f.media_type, f.size_bytes, f.content')
       && query.includes('FROM teacher_exam_grade_evidence_files f')) {
      const [teacherId, roomId, sessionId, fileId, schoolId] = values;
      const room = fixture.examRooms.get(roomId);
      const session = [...fixture.examSessions.values()].find((item) => (
        item.id === sessionId  && item.room_id === roomId  && item.status === 'submitted'
      ));
      const file = fixture.examGradeEvidenceFiles.get(fileId);
      const authorized = room?.teacher_user_id === teacherId  && room.school_id === schoolId
         && session  && file?.sessionId === sessionId  && fixture.examGrades.has(sessionId);
      return authorized
        ? {
          rowCount: 1,
          rows: [{
            original_name: file.originalName,
            media_type: file.mediaType,
            size_bytes: file.sizeBytes,
            content: file.content,
          }],
        }
        : { rowCount: 0, rows: [] };
    }
    if (query.startsWith('SELECT id, session_id, event_type, occurred_at, duration_seconds FROM exam_logs')) {
      const [sessionIds] = values;
      return {
        rows: fixture.examLogs
          .filter((log) => sessionIds.includes(log.session_id))
          .sort((first, second) => second.occurred_at.getTime() - first.occurred_at.getTime())
          .map(({ id, session_id, event_type, occurred_at, duration_seconds }) => ({
            id,
            session_id,
            event_type,
            occurred_at,
            duration_seconds,
          })),
      };
    }
    if (query.includes('SELECT DISTINCT ON (r.id, u.id)')
       && query.includes('FROM teacher_exam_rooms r')
       && query.includes('JOIN class_memberships cm')) {
      const [roomIds, teacherUserId, schoolId] = values;
      const rows = [];
      for (const roomId of roomIds) {
        const room = fixture.examRooms.get(roomId);
        if (!room || room.teacher_user_id !== teacherUserId || room.school_id !== schoolId) continue;
        const roster = new Map();
        for (const membership of fixture.classMemberships) {
          if (membership.status !== 'active' || !room.payload.classIds.includes(membership.class_id)) continue;
          const classroom = fixture.classes.find((item) => item.id === membership.class_id
             && item.school_id === schoolId  && item.status === 'active');
          const user = fixture.users.get(membership.student_user_id);
          if (!classroom || !user || user.status !== 'active' || user.role !== 'student'
            || !getActiveSchoolIds(membership.student_user_id).includes(schoolId)) continue;
          roster.set(membership.student_user_id, {
            room_id: roomId,
            student_user_id: membership.student_user_id,
            student_name: user.full_name,
            class_name: classroom.name,
          });
        }
        rows.push(...roster.values());
      }
      return { rows };
    }
    if (query.includes('FROM teacher_exam_sessions s')
       && query.includes('jsonb_agg(jsonb_build_object')) {
      const [roomIds] = values;
      const rows = [...fixture.examSessions.values()]
        .filter((session) => roomIds.includes(session.room_id))
        .filter((session) => !query.includes("u.status = 'active'")
          || fixture.users.get(session.student_user_id)?.status === 'active')
        .map((session) => {
          const user = fixture.users.get(session.student_user_id);
          const classroom = fixture.classes.find((item) => item.id === session.class_id);
          const events = fixture.examEvents
            .filter((event) => event.session_id === session.id)
            .map((event) => ({
              id: event.id,
              at: '08:02',
              label: event.event_type,
              kind: 'warning',
            }));
          return {
            id: session.id,
            room_id: session.room_id,
            student_user_id: session.student_user_id,
            student_name: user.full_name,
            class_name: classroom.name,
            status: session.status,
            started_at: session.started_at,
            submitted_at: session.submitted_at,
            event_count: events.length,
            has_pending_phone_detection: fixture.examObjectChecks.some((check) => (
              check.session_id === session.id
               && check.processing_status === 'complete'
               && check.classification === 'PHONE'
               && check.review_status === 'PENDING_REVIEW'
            )),
            events,
            files: [...fixture.examSubmissionFiles.values()]
              .filter((file) => file.sessionId === session?.id)
              .map((file) => ({
                id: file.id,
                questionNumber: file.questionNumber,
                name: file.originalName,
                mediaType: file.mediaType,
                sizeBytes: file.sizeBytes,
              })),
          };
        });
      return { rows };
    }
    if (query.startsWith('SELECT payload')
       && query.includes('WHERE id = $1 AND teacher_user_id = $2 AND school_id = $3')) {
      const [roomId, teacherUserId, schoolId] = values;
      const room = fixture.examRooms.get(roomId);
      return room  && room.teacher_user_id === teacherUserId  && room.school_id === schoolId
        ? { rows: [{ payload: room.payload }] }
        : { rows: [] };
    }
    if (query.includes('FROM jsonb_array_elements_text($1::jsonb) selected(class_id)')) {
      const [classIds, schoolId, roomId] = values;
      const rows = [];
      for (const classId of JSON.parse(classIds)) {
        const classroom = fixture.classes.find((item) => item.id === classId
           && item.school_id === schoolId  && item.status === 'active');
        if (!classroom) continue;
        for (const membership of fixture.classMemberships.filter((item) => (
          item.class_id === classId  && item.status === 'active'
        ))) {
          const user = fixture.users.get(membership.student_user_id);
          if (!user || user.status !== 'active' || user.role !== 'student'
            || !fixture.memberships.some((item) => item.user_id === membership.student_user_id
               && item.school_id === schoolId  && item.status === 'active')) continue;
          const session = fixture.examSessions.get(`${roomId}:${membership.student_user_id}`);
          const grade = session ? fixture.examGrades.get(session.id) : null;
          rows.push({
            student_id: membership.student_user_id,
            student_name: user.full_name,
            class_name: classroom.name,
            session_id: session?.id ?? null,
            status: session?.status ?? null,
            submitted_at: session?.submitted_at ?? null,
            answers: session?.answers ?? null,
            question_scores: grade?.question_scores ?? null,
            question_feedback: grade?.question_feedback ?? null,
            total_score: grade?.total_score ?? null,
            teacher_feedback: grade?.teacher_feedback ?? null,
            graded_at: grade?.graded_at ?? null,
            published_at: grade?.published_at ?? null,
            grade_evidence_files: [...fixture.examGradeEvidenceFiles.values()]
              .filter((file) => file.sessionId === session?.id)
              .map((file) => ({
                id: file.id,
                questionId: file.questionId,
                name: file.originalName,
                mediaType: file.mediaType,
                sizeBytes: file.sizeBytes,
              })),
            files: [...fixture.examSubmissionFiles.values()]
              .filter((file) => file.sessionId === session?.id)
              .map((file) => ({
                id: file.id,
                questionNumber: file.questionNumber,
                name: file.originalName,
                mediaType: file.mediaType,
                sizeBytes: file.sizeBytes,
              })),
          });
        }
      }
      return { rows: rows.filter((row, index) => (
        rows.findIndex((candidate) => candidate.student_id === row.student_id) === index
      )) };
    }
    if (query.includes('FOR UPDATE OF s')) {
      const [roomId, sessionId, schoolId, teacherId] = values;
      const room = fixture.examRooms.get(roomId);
      const session = [...fixture.examSessions.values()].find((item) => item.id === sessionId);
      return room?.teacher_user_id === teacherId  && room.school_id === schoolId
         && session?.room_id === roomId  && session.status === 'submitted'
        ? { rows: [{ id: session.id }] }
        : { rows: [] };
    }
    if (query.includes('FROM teacher_exam_grade_evidence_files')
       && query.includes('FOR UPDATE')) {
      const [sessionId] = values;
      return {
        rows: [...fixture.examGradeEvidenceFiles.values()]
          .filter((file) => file.sessionId === sessionId)
          .map((file) => ({ id: file.id })),
      };
    }
    if (query.includes('INSERT INTO teacher_exam_session_grades')) {
      const [roomId, sessionId, schoolId, teacherId, questionScores, questionFeedback, totalScore, teacherFeedback] = values;
      const room = fixture.examRooms.get(roomId);
      const session = [...fixture.examSessions.values()].find((item) => item.id === sessionId);
      if (!room || room.teacher_user_id !== teacherId || room.school_id !== schoolId
        || !session || session.room_id !== roomId || session.status !== 'submitted') {
        return { rows: [] };
      }
      const grade = {
        question_scores: JSON.parse(questionScores),
        question_feedback: JSON.parse(questionFeedback),
        total_score: totalScore,
        teacher_feedback: teacherFeedback,
        graded_at: new Date(),
        published_at: fixture.examGrades.get(sessionId)?.published_at ?? null,
      };
      fixture.examGrades.set(sessionId, grade);
      return { rows: [grade] };
    }
    if (query.startsWith('SELECT id FROM teacher_exam_rooms')
       && query.includes('teacher_user_id = $2 AND school_id = $3')) {
      const [roomId, teacherId, schoolId] = values;
      const room = fixture.examRooms.get(roomId);
      return room?.teacher_user_id === teacherId  && room.school_id === schoolId
        ? { rowCount: 1, rows: [{ id: roomId }] }
        : { rowCount: 0, rows: [] };
    }
    if (query.startsWith('WITH published AS ( UPDATE teacher_exam_session_grades g')) {
      const [roomId] = values;
      const now = new Date();
      let publishedCount = 0;
      for (const [sessionId, grade] of fixture.examGrades) {
        const session = [...fixture.examSessions.values()].find((item) => item.id === sessionId);
        if (session?.room_id === roomId  && session.status === 'submitted') {
          grade.published_at = now;
          publishedCount += 1;
        }
      }
      const publishedGrades = [...fixture.examGrades.entries()].filter(([sessionId, grade]) => {
        const session = [...fixture.examSessions.values()].find((item) => item.id === sessionId);
        return session?.room_id === roomId  && Boolean(grade.published_at);
      });
      return {
        rows: [{
          published_count: publishedCount,
          total_published_count: publishedGrades.length,
          published_at: publishedGrades.length ? now : null,
        }],
      };
    }
    if (query.includes('DELETE FROM teacher_exam_grade_evidence_files')) {
      const [sessionId, idsToDelete] = values;
      for (const id of idsToDelete) {
        const file = fixture.examGradeEvidenceFiles.get(id);
        if (file?.sessionId === sessionId) fixture.examGradeEvidenceFiles.delete(id);
      }
      return { rows: [] };
    }
    if (query.includes('INSERT INTO teacher_exam_grade_evidence_files')) {
      const [id, sessionId, questionId, originalName, mediaType, sizeBytes, content] = values;
      fixture.examGradeEvidenceFiles.set(id, {
        id, sessionId, questionId, originalName, mediaType, sizeBytes, content,
      });
      return { rows: [] };
    }
    if (query.includes('SELECT id, question_id, original_name, media_type, size_bytes')
       && query.includes('FROM teacher_exam_grade_evidence_files')) {
      const [sessionId] = values;
      return {
        rows: [...fixture.examGradeEvidenceFiles.values()]
          .filter((file) => file.sessionId === sessionId)
          .map((file) => ({
            id: file.id,
            question_id: file.questionId,
            original_name: file.originalName,
            media_type: file.mediaType,
            size_bytes: file.sizeBytes,
          })),
      };
    }
    if (query.includes('FROM teacher_exam_sessions s')
       && query.includes('s.status = \'submitted\'')) {
      const [roomId, sessionId, schoolId, teacherId] = values;
      const room = fixture.examRooms.get(roomId);
      const session = [...fixture.examSessions.values()].find((item) => item.id === sessionId);
      return room?.school_id === schoolId  && room?.teacher_user_id === teacherId
         && session?.room_id === roomId  && session.status === 'submitted'
        ? { rows: [{ answers: session.answers }] }
        : { rows: [] };
    }
    if (query.includes('INSERT INTO teacher_exam_rooms')) {
      const [id, teacherUserId, schoolId, code, title, status, startsAt, payload] = values;
      const existing = fixture.examRooms.get(id);
      if (existing  && existing.school_id !== schoolId) return { rows: [] };
      const room = {
        id,
        teacher_user_id: teacherUserId,
        school_id: schoolId,
        code,
        title,
        status,
        starts_at: startsAt,
        payload: JSON.parse(payload),
        grades_published_at: existing?.grades_published_at ?? null,
      };
      fixture.examRooms.set(id, room);
      return { rows: [{ payload: room.payload }] };
    }
    if (query.startsWith('SELECT operation, has_exam, source_exam_room_id, teacher_user_id FROM class_timetable_events')) {
      const [classId, eventDate, period] = values;
      const event = fixture.classTimetableEvents.get(`${classId}:${eventDate}:${period}`);
      return {
        rowCount: event ? 1 : 0,
        rows: event ? [{
          operation: event.operation,
          has_exam: event.has_exam,
          source_exam_room_id: event.source_exam_room_id,
          teacher_user_id: event.teacher_user_id,
        }] : [],
      };
    }
    if (query.startsWith('SELECT class_id, trim(subject) AS subject FROM teacher_class_assignments')) {
      const [teacherId, schoolId, classIds] = values;
      const rows = fixture.teacherAssignments
        .filter((assignment) => assignment.teacher_user_id === teacherId
           && assignment.school_id === schoolId
           && assignment.revoked_at === null
           && classIds.includes(assignment.class_id))
        .map(({ class_id, subject }) => ({ class_id, subject: subject.trim() }))
        .sort((first, second) => first.subject.localeCompare(second.subject, 'vi'));
      return { rows };
    }
    if (query.startsWith('UPDATE class_timetable_events')  && query.includes('source_exam_room_id = NULL')) {
      const [roomId, teacherUserId, schoolId] = values;
      for (const [key, event] of fixture.classTimetableEvents) {
        if (event.source_exam_room_id === roomId  && event.teacher_user_id === teacherUserId
           && event.school_id === schoolId  && !event.source_exam_room_created_event) {
          Object.assign(event, {
            has_exam: false,
            exam_title: '',
            exam_starts_at: null,
            source_exam_room_id: null,
            source_exam_room_created_event: false,
          });
          fixture.classTimetableEvents.set(key, event);
        }
      }
      return { rows: [] };
    }
    if (query.startsWith('UPDATE class_timetable_events')  && query.includes('SET has_exam = true')) {
      const [classId, eventDate, period, title, startsAt, sourceRoomId] = values;
      const event = fixture.classTimetableEvents.get(`${classId}:${eventDate}:${period}`);
      if (event) {
        Object.assign(event, {
          has_exam: true,
          exam_title: title,
          exam_starts_at: startsAt,
          source_exam_room_id: sourceRoomId,
          source_exam_room_created_event: false,
        });
      }
      return { rows: [] };
    }
    if (query.startsWith('DELETE FROM class_timetable_events')) {
      const [roomId, teacherUserId, schoolId] = values;
      for (const [key, event] of fixture.classTimetableEvents) {
        if (event.source_exam_room_id === roomId  && event.teacher_user_id === teacherUserId
           && event.school_id === schoolId  && event.source_exam_room_created_event) {
          fixture.classTimetableEvents.delete(key);
        }
      }
      return { rows: [] };
    }
    if (query.startsWith('INSERT INTO class_timetable_events')) {
      const [
        id, classId, schoolId, teacherUserId, academicYear, semester, eventDate,
        period, subject, title, startsAt, sourceRoomId,
      ] = values;
      fixture.classTimetableEvents.set(`${classId}:${eventDate}:${period}`, {
        id,
        class_id: classId,
        school_id: schoolId,
        teacher_user_id: teacherUserId,
        academic_year: academicYear,
        semester,
        event_date: eventDate,
        period_number: period,
        operation: 'override',
        subject,
        title,
        has_exam: true,
        exam_title: title,
        exam_starts_at: startsAt,
        source_exam_room_id: sourceRoomId,
        source_exam_room_created_event: true,
      });
      return { rows: [] };
    }
    if (query.includes('DELETE FROM teacher_exam_rooms')) {
      const [roomId, teacherUserId, schoolId] = values;
      const room = fixture.examRooms.get(roomId);
      if (!room || room.teacher_user_id !== teacherUserId || room.school_id !== schoolId) return { rowCount: 0 };
      fixture.examRooms.delete(roomId);
      return { rowCount: 1 };
    }
    if (query.includes('FROM teacher_exam_rooms')  && query.includes('id = $3')) {
      const [teacherUserId, schoolId, roomId] = values;
      const room = fixture.examRooms.get(roomId);
      return room  && room.teacher_user_id === teacherUserId  && room.school_id === schoolId
        ? { rows: [{ payload: room.payload }] }
        : { rows: [] };
    }
    if (query.includes('FROM teacher_exam_rooms')) {
      const [teacherUserId, schoolId] = values;
      return {
        rows: [...fixture.examRooms.values()]
          .filter((room) => room.teacher_user_id === teacherUserId  && room.school_id === schoolId)
          .map(({ payload }) => ({ payload })),
      };
    }
    if (query.startsWith('SELECT subject, academic_year, description FROM class_assignments')) {
      const [assignmentId, classId, teacherId] = values;
      const assignment = fixture.classAssignments.find((item) => item.id === assignmentId
         && item.class_id === classId  && item.teacher_user_id === teacherId);
      return { rowCount: assignment ? 1 : 0, rows: assignment ? [{
        subject: assignment.subject,
        academic_year: assignment.academic_year,
        description: assignment.description,
      }] : [] };
    }
    if (query.includes('AS graded_count')) {
      const [classId, teacherId, academicYear, semester, subject] = values;
      const assignments = fixture.classAssignments
        .filter((assignment) => assignment.class_id === classId
           && assignment.teacher_user_id === teacherId
           && assignment.academic_year === academicYear
           && assignment.semester === semester
           && assignment.subject === subject);
      return {
        rows: assignments.map((assignment) => {
          const students = fixture.classMemberships
            .filter((membership) => membership.class_id === classId  && membership.status === 'active')
            .filter((membership) => {
              const user = fixture.users.get(membership.student_user_id);
              return user  && user.status === 'active'  && user.role === 'student';
            });
          const studentIds = new Set(students.map((student) => student.student_user_id));
          const submissions = fixture.classAssignmentSubmissions
            .filter((submission) => submission.assignment_id === assignment.id
               && studentIds.has(submission.student_user_id));
          const ungraded = submissions.filter((submission) => submission.submitted_at  && !submission.graded_at);
          return {
            ...assignment,
            description_preview: (assignment.description ?? '').slice(0, 160),
            student_count: students.length,
            submitted_count: submissions.filter((submission) => submission.submitted_at).length,
            graded_count: submissions.filter((submission) => submission.graded_at).length,
            ungraded_count: ungraded.length,
            latest_ungraded_submission_at: ungraded
              .map((submission) => submission.submitted_at)
              .sort((first, second) => second - first)[0] ?? null,
            latest_graded_at: submissions
              .map((submission) => submission.graded_at)
              .filter(Boolean)
              .sort((first, second) => second - first)[0] ?? null,
          };
        }),
      };
    }
    if (query.includes('FROM class_assignments a')  && query.includes('cm.student_user_id = $6')) {
      const [classId, teacherId, academicYear, semester, subject, studentId] = values;
      const classroom = fixture.classes.find((item) => item.id === classId);
      const membership = fixture.classMemberships.find((item) => (
        item.class_id === classId  && item.student_user_id === studentId  && item.status === 'active'
      ));
      const user = fixture.users.get(studentId);
      const activeSchoolIds = getActiveSchoolIds(studentId);
      const authorizedStudent = classroom  && membership  && user?.role === 'student'  && user.status === 'active'
         && activeSchoolIds.length === 1  && activeSchoolIds[0] === classroom.school_id;
      return {
        rows: authorizedStudent
          ? fixture.classAssignments
            .filter((assignment) => assignment.class_id === classId
               && assignment.teacher_user_id === teacherId
               && assignment.academic_year === academicYear
               && assignment.semester === semester
               && assignment.subject === subject)
            .map((assignment) => {
              const submission = fixture.classAssignmentSubmissions.find((item) => (
                item.assignment_id === assignment.id  && item.student_user_id === studentId
              ));
              return {
                id: assignment.id,
                title: assignment.title,
                subject: assignment.subject,
                due_at: assignment.due_at,
                submitted_at: submission?.submitted_at ?? null,
                score: submission?.score ?? null,
                graded_at: submission?.graded_at ?? null,
              };
            })
          : [],
      };
    }
    if (query.includes('active_school_count')
       && query.includes('FROM class_memberships cm')
       && query.includes('class_assignment_submissions s')) {
      const [classId, assignmentId] = values;
      const rows = fixture.classMemberships
        .filter((membership) => membership.class_id === classId  && membership.status === 'active')
        .map((membership) => {
          const user = fixture.users.get(membership.student_user_id);
          if (!user || user.status !== 'active' || user.role !== 'student') return null;
          const activeSchoolIds = getActiveSchoolIds(membership.student_user_id);
          const submission = fixture.classAssignmentSubmissions.find((item) => (
            item.assignment_id === assignmentId  && item.student_user_id === membership.student_user_id
          ));
          return {
            id: membership.student_user_id,
            full_name: user.full_name,
            submitted_at: submission?.submitted_at ?? null,
            score: submission?.score ?? null,
            graded_at: submission?.graded_at ?? null,
            active_school_count: activeSchoolIds.length,
            active_school_id: activeSchoolIds[0] ?? null,
          };
        })
        .filter(Boolean);
      return { rows };
    }
    if (query.includes('JOIN class_assignment_submissions s')
       && query.includes('s.response_text')
       && query.includes('cm.student_user_id = $3')) {
      const [classId, assignmentId, studentId] = values;
      const membership = fixture.classMemberships.find((item) => (
        item.class_id === classId  && item.student_user_id === studentId  && item.status === 'active'
      ));
      const user = fixture.users.get(studentId);
      const submission = fixture.classAssignmentSubmissions.find((item) => (
        item.assignment_id === assignmentId  && item.student_user_id === studentId
      ));
      if (!membership || !user || user.status !== 'active' || user.role !== 'student' || !submission) {
        return { rowCount: 0, rows: [] };
      }
      return {
        rowCount: 1,
        rows: [{
          id: studentId,
          full_name: user.full_name,
          response_text: submission.response_text ?? null,
          submitted_at: submission.submitted_at ?? null,
          score: submission.score ?? null,
          teacher_feedback: submission.teacher_feedback ?? '',
          question_scores: submission.question_scores ?? {},
          question_feedback: submission.question_feedback ?? {},
          graded_at: submission.graded_at ?? null,
          files: [],
        }],
      };
    }
    if (query.includes('active_school_count')  && query.includes('FROM class_memberships cm')) {
      const [classId] = values;
      const rows = fixture.classMemberships
        .filter((membership) => membership.class_id === classId  && membership.status === 'active')
        .map((membership) => {
          const user = fixture.users.get(membership.student_user_id);
          if (!user || user.status !== 'active') return null;
          const activeSchoolIds = getActiveSchoolIds(membership.student_user_id);
          const profileMembership = fixture.memberships.find((item) => (
            item.user_id === membership.student_user_id  && item.status === 'active'
          ));
          return {
            id: membership.student_user_id,
            full_name: user.full_name,
            email: user.email,
            grade: '10',
            student_number: null,
            active_school_count: activeSchoolIds.length,
            active_school_id: activeSchoolIds[0] ?? null,
            profile_school_id: profileMembership?.school_id ?? null,
          };
        })
        .filter(Boolean);
      return { rows };
    }
    if (query.includes('FROM classes c')
       && query.includes('WHERE c.id = $1')
       && query.includes('($2::boolean OR c.school_id = ANY($3::uuid[]))')) {
      const [classId, systemAdmin, schoolIds] = values;
      const classroom = fixture.classes.find((item) => item.id === classId
         && item.status === 'active'
         && fixture.schools.get(item.school_id)?.status === 'active'
         && (systemAdmin || schoolIds.includes(item.school_id)));
      return { rows: classroom ? [classRow(classroom)] : [] };
    }
    if (query.includes('FROM classes c')
       && query.includes('WHERE c.id = $1')
       && query.includes('EXISTS ( SELECT 1 FROM teacher_class_assignments tca')) {
      const [classId, teacherId, schoolId] = values;
      const assigned = fixture.teacherAssignments.some((item) => (
        item.class_id === classId  && item.teacher_user_id === teacherId  && item.revoked_at === null
      ));
      const homeroomAssigned = fixture.homeroomAssignments?.some((item) => (
        item.class_id === classId  && item.teacher_user_id === teacherId  && item.ended_at === null
      ));
      const classroom = fixture.classes.find((item) => item.id === classId
         && item.school_id === schoolId  && item.status === 'active'
         && fixture.schools.get(item.school_id)?.status === 'active');
      return { rows: (assigned || homeroomAssigned)  && classroom ? [classRow(classroom)] : [] };
    }
    if (query.includes('FROM class_memberships cm')  && query.includes('WHERE c.id = $1')) {
      const [classId, studentId, schoolId] = values;
      const member = fixture.classMemberships.some((item) => (
        item.class_id === classId  && item.student_user_id === studentId  && item.status === 'active'
      ));
      const classroom = fixture.classes.find((item) => item.id === classId
         && item.school_id === schoolId  && item.status === 'active'
         && fixture.schools.get(item.school_id)?.status === 'active');
      return { rows: member  && classroom ? [classRow(classroom)] : [] };
    }
    if (query.includes('FROM classes c')  && query.includes('ANY($2::uuid[])')) {
      const [systemAdmin, schoolIds, requestedSchoolId] = values;
      const rows = fixture.classes
        .filter((item) => item.status === 'active'
           && fixture.schools.get(item.school_id)?.status === 'active'
           && (systemAdmin || schoolIds.includes(item.school_id))
           && (!requestedSchoolId || item.school_id === requestedSchoolId))
        .map(classRow);
      return { rows };
    }
    if (query.includes('SELECT c.id, c.school_id, c.code, c.name')
       && query.includes('FROM class_memberships cm')
       && query.includes('WHERE cm.student_user_id = $1 AND cm.status = \'active\'')) {
      const [studentId, schoolId] = values;
      const rows = fixture.classMemberships
        .filter((membership) => membership.student_user_id === studentId  && membership.status === 'active')
        .map((membership) => fixture.classes.find((item) => item.id === membership.class_id))
        .filter((classroom) => classroom  && classroom.school_id === schoolId  && classroom.status === 'active'
           && fixture.schools.get(classroom.school_id)?.status === 'active')
        .map(classRow);
      return { rows };
    }
    if (query.includes('FROM teacher_class_assignments tca')
       && query.includes('FROM classes c')  && query.includes('AS student_count')) {
      const [teacherId, schoolId] = values;
      const rows = fixture.teacherAssignments
        .filter((assignment) => assignment.teacher_user_id === teacherId  && assignment.revoked_at === null)
        .map((assignment) => fixture.classes.find((item) => item.id === assignment.class_id))
        .filter((classroom) => classroom  && classroom.school_id === schoolId  && classroom.status === 'active'
           && fixture.schools.get(classroom.school_id)?.status === 'active')
        .map((classroom) => {
          const row = classRow(classroom);
          if (query.includes('AS student_count')) {
            const activeUserFilter = query.includes("active_student.status = 'active'")
               && query.includes("active_student.role = 'student'");
            row.student_count = fixture.classMemberships
              .filter((membership) => membership.class_id === classroom.id  && membership.status === 'active')
              .filter((membership) => {
                const user = fixture.users.get(membership.student_user_id);
                return user  && (!activeUserFilter || (user.status === 'active'  && user.role === 'student'));
              }).length;
          }
          if (query.includes('AS class_average')) {
            const activeUserFilter = query.includes('ON active_student.id = grade.student_user_id')
               && query.includes("active_student.status = 'active'")
               && query.includes("active_student.role = 'student'");
            const grades = fixture.studentTermGrades
              .filter((grade) => grade.class_id === classroom.id
                && grade.academic_year === classroom.academic_year
                && fixture.classMemberships.some((membership) => (
                 membership.class_id === classroom.id
                    && membership.student_user_id === grade.student_user_id
                    && membership.status === 'active'
               ))
                && fixture.teacherAssignments.some((assignment) => (
                 assignment.class_id === classroom.id
                    && assignment.teacher_user_id === teacherId
                    && assignment.revoked_at === null
                    && assignment.subject.trim().toLowerCase() === grade.subject.trim().toLowerCase()
               )))
              .filter((grade) => {
               const user = fixture.users.get(grade.student_user_id);
               return user  && (!activeUserFilter || (user.status === 'active'  && user.role === 'student'));
              });
            row.class_average = grades.length
              ? grades.reduce((total, grade) => total + grade.confirmed_average, 0) / grades.length
              : null;
          }
          if (query.includes('AS pending_assignment_count')) {
            row.pending_assignment_count = fixture.classAssignments.filter((assignment) => (
              assignment.class_id === classroom.id
               && assignment.school_id === classroom.school_id
               && assignment.teacher_user_id === teacherId
               && assignment.academic_year === classroom.academic_year
               && fixture.teacherAssignments.some((teacherAssignment) => (
                teacherAssignment.class_id === classroom.id
                 && teacherAssignment.teacher_user_id === teacherId
                 && teacherAssignment.school_id === classroom.school_id
                 && teacherAssignment.revoked_at === null
                 && teacherAssignment.subject.trim().toLowerCase() === assignment.subject.trim().toLowerCase()
              ))
               && fixture.classMemberships.some((membership) => {
                if (membership.class_id !== classroom.id || membership.status !== 'active') return false;
                const user = fixture.users.get(membership.student_user_id);
                if (!user || user.status !== 'active' || user.role !== 'student') return false;
                const submission = fixture.classAssignmentSubmissions.find((item) => (
                  item.assignment_id === assignment.id  && item.student_user_id === membership.student_user_id
                ));
                return !submission || !submission.submitted_at;
              })
            )).length;
          }
          return row;
        });
      return { rows };
    }
    if (query.startsWith('SELECT 1 FROM teacher_class_assignments')) {
      const [classId, teacherId, schoolId, subject] = values;
      const assigned = fixture.teacherAssignments.some((item) => (
        item.class_id === classId  && item.teacher_user_id === teacherId  && item.school_id === schoolId
           && item.revoked_at === null  && item.subject.toLowerCase() === subject.trim().toLowerCase()
      ));
      return { rowCount: assigned ? 1 : 0, rows: assigned ? [{ '?column?': 1 }] : [] };
    }
    if (query.includes('c.code AS class_code')
       && query.includes('FROM class_memberships cm')
       && query.includes('JOIN class_assignments a')
       && !query.includes('teacher.full_name AS teacher_name')) {
      const [studentId, schoolId] = values;
      const rows = fixture.classMemberships
        .filter((membership) => membership.student_user_id === studentId  && membership.status === 'active')
        .flatMap((membership) => {
          const classroom = fixture.classes.find((item) => item.id === membership.class_id);
          if (!classroom || classroom.school_id !== schoolId || classroom.status !== 'active'
            || fixture.schools.get(classroom.school_id)?.status !== 'active') return [];
          return fixture.classAssignments
            .filter((assignment) => assignment.class_id === classroom.id)
            .map((assignment) => ({
              id: assignment.id,
              title: assignment.title,
              subject: assignment.subject,
              created_at: assignment.created_at,
              due_at: assignment.due_at,
              class_code: classroom.code,
              submitted_at: fixture.classAssignmentSubmissions.find((submission) => (
                submission.assignment_id === assignment.id  && submission.student_user_id === studentId
              ))?.submitted_at ?? null,
            }));
        });
      return { rows };
    }
    if (query.startsWith('SELECT r.access_scope, r.source_type,')) {
      const [resourceId, classId, schoolId, teacherId] = values;
      const resource = fixture.classLearningResources.find((item) => (
        item.id === resourceId  && item.class_id === classId  && item.school_id === schoolId
           && item.teacher_user_id === teacherId
      ));
      return resource
        ? {
          rowCount: 1,
          rows: [{
            access_scope: resource.access_scope,
            source_type: resource.source_type,
            author: resource.author,
            source_url: resource.source_url,
            license_type: resource.license_type,
            copyright_status: resource.copyright_status,
            ai_processing_allowed: resource.ai_processing_allowed,
            rights_notes: resource.rights_notes,
            has_file: [...fixture.classLearningResourceFiles.values()].some((file) => (
              file.resourceId === resourceId  && file.is_current
            )),
            has_editor_document: Boolean(resource.editor_document),
          }],
        }
        : { rowCount: 0, rows: [] };
    }
    if (query.startsWith('WITH RECURSIVE affected_revisions')) {
      return { rowCount: 0, rows: [] };
    }
    if (query.startsWith('UPDATE class_learning_resources SET title = $3, content = $4, editor_document = $5')) {
      const [resourceId, classId, title, content, editorDocument] = values;
      const resource = fixture.classLearningResources.find((item) => (
        item.id === resourceId  && item.class_id === classId
      ));
      if (!resource) return { rowCount: 0, rows: [] };
      Object.assign(resource, { title, content, editor_document: editorDocument });
      return { rowCount: 1, rows: [] };
    }
    if (query.startsWith('UPDATE class_learning_resources r SET')) {
      const [
        resourceId, classId, schoolId, teacherId, subject, academicYear, semester,
        chapter, lesson, period, title, content, note, editorDocument,
        _resourceType, _resourceTypeCustom, _linkUrl, sourceType, author, sourceUrl,
        licenseType, copyrightStatus, accessScope, aiProcessingAllowed, rightsNotes,
      ] = values;
      const resource = fixture.classLearningResources.find((item) => (
        item.id === resourceId  && item.class_id === classId  && item.school_id === schoolId
           && item.teacher_user_id === teacherId  && item.subject === subject
      ));
      if (!resource) return { rowCount: 0, rows: [] };
      Object.assign(resource, {
        subject,
        academic_year: academicYear,
        semester,
        chapter,
        lesson,
        period,
        title,
        content,
        note,
        editor_document: editorDocument,
        source_type: sourceType,
        author,
        source_url: sourceUrl,
        license_type: licenseType,
        copyright_status: copyrightStatus,
        access_scope: accessScope,
        ai_processing_allowed: aiProcessingAllowed,
        rights_notes: rightsNotes,
      });
      return { rowCount: 1, rows: [{ id: resourceId }] };
    }
    if (query.startsWith('INSERT INTO class_learning_resources')  && values.length === 24) {
      const [
        resourceId, classId, schoolId, teacherId, subject, academicYear, semester,
        chapter, lesson, period, title, resourceType, resourceTypeCustom, linkUrl,
        content, note, sourceType, author, sourceUrl, licenseType, copyrightStatus,
        accessScope, aiProcessingAllowed, rightsNotes,
      ] = values;
      fixture.classLearningResources.push({
        id: resourceId,
        class_id: classId,
        school_id: schoolId,
        teacher_user_id: teacherId,
        subject,
        academic_year: academicYear,
        semester,
        chapter,
        lesson,
        period,
        title,
        resource_type: resourceType,
        resource_type_custom: resourceTypeCustom,
        link_url: linkUrl,
        content,
        note,
        source_type: sourceType,
        author,
        source_url: sourceUrl,
        license_type: licenseType,
        copyright_status: copyrightStatus,
        access_scope: accessScope,
        ai_processing_allowed: aiProcessingAllowed,
        rights_notes: rightsNotes,
        editor_document: null,
        created_at: new Date(),
      });
      return { rowCount: 1, rows: [{ id: resourceId }] };
    }
    if (query.startsWith('INSERT INTO class_learning_resources')  && values.length === 23) {
      const [
        resourceId, classId, schoolId, teacherId, subject, academicYear, semester,
        chapter, lesson, period, title, resourceType, resourceTypeCustom, linkUrl,
        note, sourceType, author, sourceUrl, licenseType, copyrightStatus,
        accessScope, aiProcessingAllowed, rightsNotes,
      ] = values;
      fixture.classLearningResources.push({
        id: resourceId,
        class_id: classId,
        school_id: schoolId,
        teacher_user_id: teacherId,
        subject,
        academic_year: academicYear,
        semester,
        chapter,
        lesson,
        period,
        title,
        resource_type: resourceType,
        resource_type_custom: resourceTypeCustom,
        link_url: linkUrl,
        content: '',
        note,
        source_type: sourceType,
        author,
        source_url: sourceUrl,
        license_type: licenseType,
        copyright_status: copyrightStatus,
        access_scope: accessScope,
        ai_processing_allowed: aiProcessingAllowed,
        rights_notes: rightsNotes,
        editor_document: null,
        created_at: new Date(),
      });
      return { rowCount: 1, rows: [{ id: resourceId }] };
    }
    if (query.includes('r.ai_processing_allowed')
       && query.includes('WHERE r.id = $1 AND r.school_id = $2')
       && query.includes("($3 = 'lecturer'")) {
      const [resourceId, schoolId, role, userId] = values;
      const resource = fixture.classLearningResources.find((item) => item.id === resourceId);
      const classroom = resource  && fixture.classes.find((item) => item.id === resource.class_id);
      const teacherAuthorized = role === 'lecturer'
         && resource?.teacher_user_id === userId
         && fixture.teacherAssignments.some((assignment) => (
          assignment.class_id === resource.class_id  && assignment.teacher_user_id === userId
             && assignment.school_id === schoolId  && assignment.subject === resource.subject
             && assignment.revoked_at === null
        ));
      const studentAuthorized = role === 'student'  && resource?.access_scope === 'class'
         && fixture.classMemberships.some((membership) => (
          membership.class_id === resource.class_id  && membership.student_user_id === userId
             && membership.status === 'active'
        ));
      const authorized = classroom?.school_id === schoolId  && classroom.status === 'active'
         && fixture.schools.get(schoolId)?.status === 'active'
         && (teacherAuthorized || studentAuthorized);
      return authorized
        ? { rowCount: 1, rows: [{ ...resource }] }
        : { rowCount: 0, rows: [] };
    }
    if (query.includes('class_learning_resources r')) {
      if (query.includes('cm.student_user_id = $1')) {
        const [studentId, schoolId, resourceId] = values;
        const rows = fixture.classLearningResources
          .filter((resource) => !resourceId || resource.id === resourceId)
          .filter((resource) => {
            const classroom = fixture.classes.find((item) => item.id === resource.class_id);
            return resource.access_scope === 'class'
               && classroom  && classroom.school_id === schoolId  && classroom.status === 'active'
               && fixture.schools.get(classroom.school_id)?.status === 'active'
               && fixture.classMemberships.some((membership) => (
                membership.class_id === classroom.id
                 && membership.student_user_id === studentId
                 && membership.status === 'active'
              ));
          })
          .map((resource) => {
            const classroom = fixture.classes.find((item) => item.id === resource.class_id);
            const teacher = fixture.users.get(resource.teacher_user_id);
            return {
              ...resource,
              class_name: classroom.name,
              class_code: classroom.code,
              teacher_name: teacher.full_name,
            };
          });
        return { rowCount: rows.length, rows };
      }
      if (query.includes('r.id = $1')) {
        const [resourceId, classId, teacherId] = values;
        const resource = fixture.classLearningResources.find((item) => (
          item.id === resourceId  && item.class_id === classId  && item.teacher_user_id === teacherId
        ));
        if (!resource) return { rowCount: 0, rows: [] };
        if (query.includes('textbook_metadata')) {
          const currentFiles = [...fixture.classLearningResourceFiles.values()]
            .filter((file) => file.resourceId === resourceId  && file.is_current);
          const metadata = currentFiles
            .map((file) => fixture.classLearningResourceTextbookMetadata.get(file.id))
            .find(Boolean);
          return {
            rowCount: 1,
            rows: [{
              ...resource,
              files: currentFiles.map((file) => ({
                id: file.id,
                name: file.originalName,
                mediaType: file.mediaType,
                sizeBytes: file.sizeBytes,
              })),
              textbook_metadata: metadata
                ? { fileId: metadata.file_id, metadata: metadata.metadata }
                : null,
            }],
          };
        }
        if (query.includes('version.id AS version_id')) {
          const version = fixture.classLearningResourceVersions
            .filter((item) => item.resource_id === resourceId)
            .sort((left, right) => right.version_no - left.version_no)[0];
          return {
            rowCount: 1,
            rows: [{
              ...resource,
              version_id: version?.id ?? null,
              version_no: version?.version_no ?? null,
              version_title: version?.title ?? null,
              version_content: version?.content ?? null,
              version_editor_document: version?.editor_document ?? null,
              version_source_type: version?.source_type ?? null,
              version_author: version?.author ?? null,
              version_source_url: version?.source_url ?? null,
              version_license_type: version?.license_type ?? null,
              version_copyright_status: version?.copyright_status ?? null,
              version_access_scope: version?.access_scope ?? null,
              version_ai_processing_allowed: version?.ai_processing_allowed ?? null,
              version_rights_notes: version?.rights_notes ?? null,
            }],
          };
        }
        return { rowCount: 1, rows: [resource] };
      }
      const [classId, teacherId, limit = 20] = values;
      return {
        rows: fixture.classLearningResources
          .filter((resource) => resource.class_id === classId  && resource.teacher_user_id === teacherId)
          .sort((first, second) => second.created_at - first.created_at)
          .slice(0, limit)
          .map(({ content, editor_document, ...resource }) => resource),
      };
    }
    if (query.includes('FROM class_assignments a')  && query.includes('jsonb_agg')) {
      const [classId, teacherId, academicYear, semester, subject] = values;
      const activeUserFilter = query.includes("u.status = 'active'")  && query.includes("u.role = 'student'");
      const assignments = fixture.classAssignments
        .filter((assignment) => assignment.class_id === classId
           && assignment.teacher_user_id === teacherId
           && assignment.academic_year === academicYear
           && assignment.semester === semester
           && assignment.subject === subject);
      return {
        rows: assignments.map((assignment) => {
          const students = fixture.classMemberships
            .filter((membership) => membership.class_id === classId  && membership.status === 'active')
            .flatMap((membership) => {
              const user = fixture.users.get(membership.student_user_id);
              if (!user || (activeUserFilter  && (user.status !== 'active' || user.role !== 'student'))) return [];
              const submission = fixture.classAssignmentSubmissions.find((item) => (
                item.assignment_id === assignment.id  && item.student_user_id === membership.student_user_id
              ));
              return [{
                id: membership.student_user_id,
                fullName: user.full_name,
                submittedAt: submission?.submitted_at ?? null,
                score: submission?.score ?? null,
                gradedAt: submission?.graded_at ?? null,
              }];
            });
          return {
            ...assignment,
            student_count: students.length,
            submitted_count: students.filter((student) => student.submittedAt).length,
            students,
          };
        }),
      };
    }
    if (query.includes('class_assignments a')
       && query.includes('teacher.full_name AS teacher_name')
       && query.includes('cm.student_user_id = $1')) {
      const [studentId, schoolId, requestedAssignmentId] = values;
      const assignments = fixture.classAssignments
        .filter((assignment) => !requestedAssignmentId || assignment.id === requestedAssignmentId)
        .flatMap((assignment) => {
          const classroom = fixture.classes.find((item) => item.id === assignment.class_id);
          const membership = fixture.classMemberships.find((item) => (
            item.class_id === assignment.class_id  && item.student_user_id === studentId
               && item.status === 'active'
          ));
          const teacher = fixture.users.get(assignment.teacher_user_id);
          if (!classroom || classroom.school_id !== schoolId || classroom.status !== 'active'
            || !membership || !teacher) return [];
          const submission = fixture.classAssignmentSubmissions.find((item) => (
            item.assignment_id === assignment.id  && item.student_user_id === studentId
          ));
          return [{
            id: assignment.id,
            title: assignment.title,
            description: assignment.description,
            subject: assignment.subject,
            academic_year: assignment.academic_year,
            semester: assignment.semester,
            chapter: assignment.chapter ?? null,
            lesson: assignment.lesson ?? null,
            period: assignment.period ?? null,
            due_at: assignment.due_at,
            created_at: assignment.created_at,
            class_id: classroom.id,
            class_name: classroom.name,
            class_code: classroom.code,
            teacher_name: teacher.full_name,
            response_text: submission?.response_text ?? null,
            submitted_at: submission?.submitted_at ?? null,
            score: submission?.score ?? null,
            teacher_feedback: submission?.teacher_feedback ?? '',
            question_scores: submission?.question_scores ?? {},
            question_feedback: submission?.question_feedback ?? {},
            graded_at: submission?.graded_at ?? null,
            files: [],
          }];
        });
      return { rows: assignments };
    }
    if (query.startsWith('WITH student_averages AS')) {
      const [classId, subject, academicYear, semester] = values;
      const graded = fixture.studentTermGrades.filter((grade) => (
        grade.class_id === classId  && grade.subject === subject
           && grade.academic_year === academicYear  && grade.semester === semester
           && fixture.classMemberships.some((membership) => (
            membership.class_id === classId  && membership.student_user_id === grade.student_user_id
               && membership.status === 'active'
          ))
           && fixture.users.get(grade.student_user_id)?.status === 'active'
      ));
      return {
        rows: [{
          average: graded.length
            ? graded.reduce((sum, grade) => sum + grade.confirmed_average, 0) / graded.length
            : null,
          graded_students: graded.length,
          concerns: [],
        }],
      };
    }
    if (query.includes('FROM class_memberships cm')) {
      const [studentId, schoolId] = values;
      const rows = fixture.classMemberships
        .filter((membership) => membership.student_user_id === studentId  && membership.status === 'active')
        .map((membership) => fixture.classes.find((item) => item.id === membership.class_id))
        .filter((classroom) => classroom  && classroom.school_id === schoolId  && classroom.status === 'active'
           && fixture.schools.get(classroom.school_id)?.status === 'active')
        .map(classRow);
      return { rows };
    }
    throw new Error(`Unexpected school API test query: ${query}`);
  },
};

const { signAccessToken } = require('../auth/tokens');
const router = require('./school.routes');

function authHeader(userId) {
  const scheme = ['Bear', 'er '].join('');
  return `${scheme}${signAccessToken(userId, `session-${userId}`)}`;
}

async function request(path, userId, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.headers ?? {}),
      ...(userId ? { Authorization: authHeader(userId) } : {}),
    },
  });
  const body = response.status === 304
    ? null
    : response.headers.get('content-type')?.includes('application/json')
      ? await response.json()
      : Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    headers: response.headers,
    body,
  };
}

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ success: false, message: 'Internal server error.' });
  });
  await new Promise((resolve) => {
    activeServer = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${activeServer.address().port}/api`;
});

after(async () => {
  await new Promise((resolve, reject) => activeServer.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => {
  fixture = makeFixture();
});

test('student progress endpoints reject non-student accounts', async () => {
  const getResponse = await request('/student/progress', ids.teacherA);
  assert.equal(getResponse.status, 403);

  const analysisResponse = await request('/student/progress/analysis', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(analysisResponse.status, 403);
});

test('lesson draft routes require a lecturer and validate draft IDs', async () => {
  const studentResponse = await request('/teacher/lesson-drafts', ids.studentA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(studentResponse.status, 403);

  const invalidDraftResponse = await request('/teacher/lesson-drafts/not-a-uuid', ids.teacherA);
  assert.equal(invalidDraftResponse.status, 400);
  assert.equal(invalidDraftResponse.body.code, 'SCHOOL_INVALID_ID');
});

test('provenance read routes preserve their response contracts and reject non-owner access', async () => {
  const draftId = ids.lessonDraft;
  const draftProvenance = {
    artifact: { status: 'active', updatedAt: '2026-12-12T08:00:00.000Z' },
    currentRevision: {
      id: '60000000-0000-4000-8000-000000000001',
      revisionNo: 2,
      createdAt: '2026-12-12T08:00:00.000Z',
      createdBy: ids.teacherA,
      changeKind: 'user_edited',
      provenanceStatus: 'unverified',
      contentHash: 'a'.repeat(64),
      metadata: { format: 'lesson-editor-document-v1' },
      parentRevisionId: '60000000-0000-4000-8000-000000000002',
      relations: [],
      generation: null,
      sources: [],
      reviewRequired: false,
    },
    generation: null,
    sources: [],
    rights: { reviewRequired: false },
  };
  const revisionHistory = {
    currentRevisionId: draftProvenance.currentRevision.id,
    revisions: [{
      id: draftProvenance.currentRevision.id,
      revisionNo: 2,
      createdAt: '2026-12-12T08:00:00.000Z',
      createdBy: ids.teacherA,
      changeKind: 'user_edited',
      provenanceStatus: 'unverified',
      contentHash: 'a'.repeat(64),
      contentSnapshot: { format: 'lesson-editor-document-v1' },
      parentRevisionId: draftProvenance.currentRevision.parentRevisionId,
      relations: [],
      generation: null,
      sources: [],
      reviewRequired: false,
    }],
    nextBeforeRevisionNo: null,
  };
  fixture.provenanceReads.set(`draft:${ids.teacherA}:${draftId}`, draftProvenance);
  fixture.provenanceReads.set(`draft-revisions:${ids.teacherA}:${draftId}`, revisionHistory);

  const draftResponse = await request(`/teacher/lesson-drafts/${draftId}/provenance`, ids.teacherA);
  assert.equal(draftResponse.status, 200);
  assert.deepEqual(Object.keys(draftResponse.body), [
    'success', 'artifact', 'currentRevision', 'generation', 'sources', 'rights',
  ]);
  assert.equal(draftResponse.body.generation, null);
  assert.deepEqual(draftResponse.body.sources, []);
  assert.deepEqual(draftResponse.body.currentRevision.metadata, {
    format: 'lesson-editor-document-v1',
  });

  const historyResponse = await request(
    `/teacher/lesson-drafts/${draftId}/provenance/revisions`,
    ids.teacherA,
  );
  assert.equal(historyResponse.status, 200);
  assert.deepEqual(Object.keys(historyResponse.body), [
    'success', 'currentRevisionId', 'revisions', 'nextBeforeRevisionNo',
  ]);
  assert.deepEqual(historyResponse.body.revisions[0].contentSnapshot, {
    format: 'lesson-editor-document-v1',
  });

  const assessmentId = 'assessment-provenance-fixture';
  const assessmentProvenance = {
    artifact: { status: 'unknown_legacy', updatedAt: '2026-12-12T08:00:00.000Z' },
    assessment: {
      itemId: '60000000-0000-4000-8000-000000000003',
      currentRevisionId: '60000000-0000-4000-8000-000000000004',
      revisionNo: 1,
      provenanceStatus: 'unknown_legacy',
      metadata: { format: 'teacher-assessment-v1' },
    },
    membership: {
      total: 1,
      questions: [{
        position: 1,
        itemId: '60000000-0000-4000-8000-000000000005',
        revisionId: '60000000-0000-4000-8000-000000000006',
        revisionNo: 2,
        changeKind: 'copied',
        provenanceStatus: 'unverified',
        relations: [],
        generation: null,
        sources: [],
      }],
      nextAfterPosition: null,
    },
  };
  fixture.provenanceReads.set(
    `assessment:${ids.teacherA}:${ids.schoolA}:exam:${assessmentId}`,
    assessmentProvenance,
  );
  const assessmentResponse = await request(
    `/teacher/assessments/exam/${assessmentId}/provenance`,
    ids.teacherA,
  );
  assert.equal(assessmentResponse.status, 200);
  assert.deepEqual(Object.keys(assessmentResponse.body), [
    'success', 'artifact', 'assessment', 'membership',
  ]);
  assert.equal(
    assessmentResponse.body.membership.questions[0].revisionId,
    assessmentProvenance.membership.questions[0].revisionId,
  );

  const otherTeacher = await request(`/teacher/lesson-drafts/${draftId}/provenance`, ids.teacherB);
  const student = await request(`/teacher/lesson-drafts/${draftId}/provenance`, ids.studentA);
  const admin = await request(`/teacher/assessments/exam/${assessmentId}/provenance`, ids.schoolAdmin);
  const incomplete = await request(`/teacher/assessments/exam/${assessmentId}/provenance`, ids.incompleteTeacher);
  assert.equal(otherTeacher.status, 404);
  assert.equal(student.status, 403);
  assert.equal(admin.status, 403);
  assert.equal(incomplete.status, 403);
});

test('lesson image ETags revalidate only after current access is checked', async () => {
  const imageBytes = Buffer.from('lesson-image-bytes');
  fixture.classLearningResources.push({
    id: ids.lessonResource,
    class_id: ids.classA,
    school_id: ids.schoolA,
    teacher_user_id: ids.teacherA,
    subject: 'Ngữ văn',
    access_scope: 'class',
  });
  fixture.classLearningResourceAssets.set(ids.lessonAsset, {
    resourceId: ids.lessonResource,
    originalName: 'lesson.png',
    mediaType: 'image/png',
    sizeBytes: imageBytes.length,
    content: imageBytes,
  });
  fixture.teacherLessonDraftAssets.set(ids.lessonDraftAsset, {
    draftId: ids.lessonDraft,
    teacherUserId: ids.teacherA,
    originalName: 'draft.png',
    mediaType: 'image/png',
    sizeBytes: imageBytes.length,
    content: imageBytes,
  });

  const resourceAssetPath = `/resources/${ids.lessonResource}/assets/${ids.lessonAsset}`;
  const initialStudentRead = await request(resourceAssetPath, ids.studentA);
  assert.equal(initialStudentRead.status, 200);
  assert.equal(initialStudentRead.headers.get('cache-control'), 'private, no-cache');
  assert.equal(initialStudentRead.headers.get('etag'), `"${ids.lessonAsset}"`);
  assert.deepEqual(Buffer.from(initialStudentRead.body), imageBytes);

  let queryStart = fixture.assetQueries.length;
  const cachedStudentRead = await request(resourceAssetPath, ids.studentA, {
    headers: { 'If-None-Match': `W/"${ids.lessonAsset}"` },
  });
  assert.equal(cachedStudentRead.status, 304);
  assert.equal(cachedStudentRead.body, null);
  assert.ok(fixture.assetQueries.slice(queryStart).length > 0);
  assert.ok(fixture.assetQueries.slice(queryStart).every((query) => !query.includes('a.content')));

  fixture.classMemberships.find((membership) => (
    membership.class_id === ids.classA  && membership.student_user_id === ids.studentA
  )).status = 'ended';
  queryStart = fixture.assetQueries.length;
  const revokedStudentRead = await request(resourceAssetPath, ids.studentA, {
    headers: { 'If-None-Match': `"${ids.lessonAsset}"` },
  });
  assert.equal(revokedStudentRead.status, 404);
  assert.equal(revokedStudentRead.body.code, 'SCHOOL_LESSON_IMAGE_NOT_FOUND');
  assert.ok(fixture.assetQueries.slice(queryStart).every((query) => !query.includes('a.content')));

  const authorizedTeacherRead = await request(resourceAssetPath, ids.teacherA, {
    headers: { 'If-None-Match': `"${ids.lessonAsset}"` },
  });
  assert.equal(authorizedTeacherRead.status, 304);
  fixture.teacherAssignments.find((assignment) => (
    assignment.class_id === ids.classA  && assignment.teacher_user_id === ids.teacherA
  )).revoked_at = new Date();
  const revokedTeacherRead = await request(resourceAssetPath, ids.teacherA, {
    headers: { 'If-None-Match': `"${ids.lessonAsset}"` },
  });
  assert.equal(revokedTeacherRead.status, 404);

  const draftAssetPath = `/teacher/lesson-drafts/${ids.lessonDraft}/assets/${ids.lessonDraftAsset}`;
  const draftRead = await request(draftAssetPath, ids.teacherA);
  assert.equal(draftRead.status, 200);
  const draftQueryStart = fixture.assetQueries.length;
  const cachedDraftRead = await request(draftAssetPath, ids.teacherA, {
    headers: { 'If-None-Match': `"${ids.lessonDraftAsset}"` },
  });
  assert.equal(cachedDraftRead.status, 304);
  assert.ok(fixture.assetQueries.slice(draftQueryStart).length > 0);
  assert.ok(fixture.assetQueries.slice(draftQueryStart).every((query) => !query.includes('a.content')));
});

test('student timetable endpoint enforces student access and a valid semester', async () => {
  const teacherResponse = await request('/student/timetable?semester=Kỳ%201', ids.teacherA);
  assert.equal(teacherResponse.status, 403);

  const invalidSemesterResponse = await request('/student/timetable?semester=unknown', ids.studentA);
  assert.equal(invalidSemesterResponse.status, 400);
  assert.equal(invalidSemesterResponse.body.code, 'SCHOOL_INVALID_SEMESTER');
});

test('system admin lists only active classes in active schools', async () => {
  const response = await request('/classes', ids.systemAdmin);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.deepEqual(response.body.classes.map((item) => item.id).sort(), [ids.classA, ids.classB].sort());
});

test('school admin is restricted to school scope and cannot target another school', async () => {
  const response = await request('/classes', ids.schoolAdmin);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.classes.map((item) => item.id), [ids.classA]);

  const crossSchool = await request(`/classes?schoolId=${ids.schoolB}`, ids.schoolAdmin);
  assert.equal(crossSchool.status, 404);
  assert.equal(crossSchool.body.code, 'SCHOOL_NOT_FOUND');
  const crossClass = await request(`/classes/${ids.classB}`, ids.schoolAdmin);
  assert.equal(crossClass.status, 404);
});

test('teacher sees only assigned classes and cannot read a class after assignment revocation', async () => {
  const list = await request('/classes', ids.teacherA);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.classes.map((item) => item.id), [ids.classA]);
  assert.equal(list.body.classes[0].student_count, 2);
  assert.equal(list.body.classes[0].class_average, 8);

  const crossClass = await request(`/classes/${ids.classB}`, ids.teacherA);
  assert.equal(crossClass.status, 404);
  fixture.teacherAssignments[0].revoked_at = new Date();
  const revoked = await request(`/classes/${ids.classA}`, ids.teacherA);
  assert.equal(revoked.status, 404);
});

test('class pending assignment count only includes current-year assignments visible to the teacher', async () => {
  fixture.classAssignments.push(
    {
      id: '40000000-0000-4000-8000-000000000101',
      class_id: ids.classA,
      school_id: ids.schoolA,
      teacher_user_id: ids.teacherA,
      subject: 'Ngữ văn',
      academic_year: '2026-2027',
    },
    {
      id: '40000000-0000-4000-8000-000000000102',
      class_id: ids.classA,
      school_id: ids.schoolA,
      teacher_user_id: ids.teacherA,
      subject: 'Ngữ văn',
      academic_year: '2025-2026',
    },
    {
      id: '40000000-0000-4000-8000-000000000103',
      class_id: ids.classA,
      school_id: ids.schoolA,
      teacher_user_id: ids.teacherB,
      subject: 'Ngữ văn',
      academic_year: '2026-2027',
    },
  );

  const response = await request('/classes', ids.teacherA);
  assert.equal(response.status, 200);
  assert.equal(response.body.classes[0].pending_assignment_count, 1);
});

test('a former homeroom teacher loses current class access after the assignment ends', async () => {
  const originalAssignments = fixture.teacherAssignments;
  const originalHomeroomAssignments = fixture.homeroomAssignments;
  fixture.teacherAssignments = originalAssignments.filter((item) => item.class_id !== ids.classA);
  fixture.homeroomAssignments = [{
    class_id: ids.classA,
    teacher_user_id: ids.teacherA,
    ended_at: null,
  }];

  try {
    const current = await request(`/classes/${ids.classA}`, ids.teacherA);
    assert.equal(current.status, 200);

    fixture.homeroomAssignments[0].ended_at = new Date();
    const ended = await request(`/classes/${ids.classA}`, ids.teacherA);
    assert.equal(ended.status, 404);
  } finally {
    fixture.teacherAssignments = originalAssignments;
    fixture.homeroomAssignments = originalHomeroomAssignments;
  }
});

test('student sees only active memberships and cannot read ended or unrelated classes', async () => {
  const list = await request('/classes', ids.studentA);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.classes.map((item) => item.id), [ids.classA]);

  const unrelated = await request(`/classes/${ids.classB}`, ids.studentA);
  assert.equal(unrelated.status, 404);
  fixture.classMemberships.find((item) => item.student_user_id === ids.studentA).status = 'ended';
  const ended = await request(`/classes/${ids.classA}`, ids.studentA);
  assert.equal(ended.status, 404);
});

test('student and teacher with no active school receive an explicit invariant error', async () => {
  for (const userId of [ids.noSchoolTeacher]) {
    const response = await request('/classes', userId);
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'SCHOOL_MEMBERSHIP_INVARIANT_VIOLATION');
  }
  fixture.memberships = fixture.memberships.filter((item) => item.user_id !== ids.studentA);
  const student = await request('/classes', ids.studentA);
  assert.equal(student.status, 409);
  assert.equal(student.body.code, 'SCHOOL_MEMBERSHIP_INVARIANT_VIOLATION');
});

test('student or teacher with multiple active schools fails closed without selecting one', async () => {
  for (const userId of [ids.multiSchoolStudent, ids.multiSchoolTeacher]) {
    const response = await request('/classes', userId);
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'SCHOOL_MEMBERSHIP_INVARIANT_VIOLATION');
  }
  const detail = await request(`/classes/${ids.classA}`, ids.multiSchoolStudent);
  assert.equal(detail.status, 409);
  assert.equal(detail.body.code, 'SCHOOL_MEMBERSHIP_INVARIANT_VIOLATION');
});

test('disabled account, archived class, and suspended school are inaccessible', async () => {
  const disabled = await request('/classes', ids.disabledTeacher);
  assert.equal(disabled.status, 401);

  const archived = await request(`/classes/${ids.archivedClass}`, ids.systemAdmin);
  assert.equal(archived.status, 404);
  const suspendedSchool = await request(`/classes/${ids.suspendedSchoolClass}`, ids.systemAdmin);
  assert.equal(suspendedSchool.status, 404);
});

test('authorized teacher can read active students, but student cannot read a roster', async () => {
  const response = await request(`/classes/${ids.classA}/students`, ids.teacherA);
  assert.equal(response.status, 409);
  assert.equal(response.body.code, 'SCHOOL_MEMBERSHIP_INVARIANT_VIOLATION');

  fixture.classMemberships = fixture.classMemberships.filter(
    (item) => item.student_user_id !== ids.inconsistentRosterStudent,
  );
  const roster = await request(`/classes/${ids.classA}/students`, ids.teacherA);
  assert.equal(roster.status, 200);
  assert.deepEqual(roster.body.students.map((item) => item.id), [ids.studentA]);
  assert.ok(!roster.body.students.some((item) => item.id === ids.disabledStudent));

  const forbidden = await request(`/classes/${ids.classA}/students`, ids.studentA);
  assert.equal(forbidden.status, 403);
});

test('teacher dashboard gradebook summary returns aggregates without a roster', async () => {
  const response = await request(
    `/classes/${ids.classA}/gradebook-summary?academicYear=2026-2027 &semester=Kỳ%201 &subject=Ngữ%20văn`,
    ids.teacherA,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.deepEqual(response.body.summary, {
    average: 8,
    gradedStudents: 1,
    concerns: [],
  });
  assert.equal('students' in response.body, false);

  const forbidden = await request(
    `/classes/${ids.classA}/gradebook-summary?academicYear=2026-2027 &semester=Kỳ%201 &subject=Ngữ%20văn`,
    ids.studentA,
  );
  assert.equal(forbidden.status, 403);
});

test('teacher assignment lists hide disabled students and their submissions', async () => {
  const assignmentId = '40000000-0000-4000-8000-000000000002';
  fixture.classAssignments.push({
    id: assignmentId,
    class_id: ids.classA,
    teacher_user_id: ids.teacherA,
    title: 'Bài tập thử',
    description: '',
    subject: 'Ngữ văn',
    academic_year: '2026-2027',
    semester: 'Kỳ 1',
    chapter: null,
    lesson: null,
    period: null,
    due_at: new Date('2026-11-07T10:00:00.000Z'),
    created_at: new Date('2026-11-01T10:00:00.000Z'),
  });
  fixture.classAssignmentSubmissions.push({
    assignment_id: assignmentId,
    student_user_id: ids.disabledStudent,
    submitted_at: new Date('2026-11-06T10:00:00.000Z'),
    score: 9,
    graded_at: new Date('2026-11-06T11:00:00.000Z'),
  });

  const response = await request(
    `/classes/${ids.classA}/assignments?academicYear=2026-2027 &semester=Kỳ%201 &subject=Ngữ%20văn`,
    ids.teacherA,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.assignments.length, 1);
  assert.equal(response.body.assignments[0].studentCount, 2);
  assert.equal(response.body.assignments[0].submittedCount, 0);
  assert.ok(!response.body.assignments[0].students.some((student) => student.id === ids.disabledStudent));

  const summaries = await request(
    `/classes/${ids.classA}/assignment-summaries?academicYear=2026-2027 &semester=Kỳ%201 &subject=Ngữ%20văn`,
    ids.teacherA,
  );
  assert.equal(summaries.status, 200, JSON.stringify(summaries.body));
  assert.deepEqual(summaries.body.assignments[0], {
    id: assignmentId,
    title: 'Bài tập thử',
    descriptionPreview: '',
    subject: 'Ngữ văn',
    academicYear: '2026-2027',
    semester: 'Kỳ 1',
    chapter: null,
    lesson: null,
    period: null,
    dueAt: new Date('2026-11-07T10:00:00.000Z').toISOString(),
    createdAt: new Date('2026-11-01T10:00:00.000Z').toISOString(),
    studentCount: 2,
    submittedCount: 0,
    gradedCount: 0,
    ungradedCount: 0,
    latestUngradedSubmissionAt: null,
    latestGradedAt: null,
  });

  const studentAssignmentSummaries = await request(
    `/classes/${ids.classA}/students/${ids.studentA}/assignment-summaries?academicYear=2026-2027 &semester=Kỳ%201 &subject=Ngữ%20văn`,
    ids.teacherA,
  );
  assert.equal(studentAssignmentSummaries.status, 200, JSON.stringify(studentAssignmentSummaries.body));
  assert.deepEqual(studentAssignmentSummaries.body.assignments, [{
    id: assignmentId,
    title: 'Bài tập thử',
    subject: 'Ngữ văn',
    dueAt: new Date('2026-11-07T10:00:00.000Z').toISOString(),
    submittedAt: null,
    score: null,
    gradedAt: null,
  }]);

  const studentAssignmentNotifications = await request('/assignments/notification-summaries', ids.studentA);
  assert.equal(studentAssignmentNotifications.status, 200, JSON.stringify(studentAssignmentNotifications.body));
  assert.deepEqual(studentAssignmentNotifications.body.assignments, [{
    id: assignmentId,
    title: 'Bài tập thử',
    subject: 'Ngữ văn',
    classCode: '10A1',
    createdAt: new Date('2026-11-01T10:00:00.000Z').toISOString(),
    dueAt: new Date('2026-11-07T10:00:00.000Z').toISOString(),
    submittedAt: null,
  }]);

  const studentAssignmentSummary = await request('/assignments/summary', ids.studentA);
  assert.equal(studentAssignmentSummary.status, 200, JSON.stringify(studentAssignmentSummary.body));
  assert.deepEqual(studentAssignmentSummary.body.assignments[0], {
    id: assignmentId,
    title: 'Bài tập thử',
    subject: 'Ngữ văn',
    academicYear: '2026-2027',
    semester: 'Kỳ 1',
    chapter: '',
    lesson: '',
    period: null,
    dueAt: new Date('2026-11-07T10:00:00.000Z').toISOString(),
    createdAt: new Date('2026-11-01T10:00:00.000Z').toISOString(),
    classId: ids.classA,
    className: 'Lớp 10A1',
    classCode: '10A1',
    teacherName: 'Teacher A',
    submittedAt: null,
    score: null,
    gradedAt: null,
  });
  assert.equal('description' in studentAssignmentSummary.body.assignments[0], false);
  assert.equal('responseText' in studentAssignmentSummary.body.assignments[0], false);

  fixture.classMemberships = fixture.classMemberships.filter(
    (item) => item.student_user_id !== ids.inconsistentRosterStudent,
  );
  fixture.classAssignmentSubmissions.push({
    assignment_id: assignmentId,
    student_user_id: ids.studentA,
    response_text: 'Nội dung bài làm',
    submitted_at: new Date('2026-11-06T10:00:00.000Z'),
    score: null,
    teacher_feedback: '',
    question_scores: {},
    question_feedback: {},
    graded_at: null,
  });
  const studentAssignmentDetail = await request(`/assignments/${assignmentId}`, ids.studentA);
  assert.equal(studentAssignmentDetail.status, 200, JSON.stringify(studentAssignmentDetail.body));
  assert.equal(studentAssignmentDetail.body.assignment.responseText, 'Nội dung bài làm');
  assert.deepEqual(studentAssignmentDetail.body.assignment.files, []);
  const inaccessibleAssignmentDetail = await request(`/assignments/${assignmentId}`, ids.studentB);
  assert.equal(inaccessibleAssignmentDetail.status, 404);

  const submissionSummaries = await request(
    `/classes/${ids.classA}/assignments/${assignmentId}/submission-summaries`,
    ids.teacherA,
  );
  assert.equal(submissionSummaries.status, 200, JSON.stringify(submissionSummaries.body));
  assert.deepEqual(submissionSummaries.body.submissions, [{
    studentId: ids.studentA,
    studentName: 'Student A',
    submittedAt: new Date('2026-11-06T10:00:00.000Z').toISOString(),
    score: null,
    gradedAt: null,
  }]);

  const submission = await request(
    `/classes/${ids.classA}/assignments/${assignmentId}/submissions/${ids.studentA}`,
    ids.teacherA,
  );
  assert.equal(submission.status, 200, JSON.stringify(submission.body));
  assert.equal(submission.body.submission.responseText, 'Nội dung bài làm');
});

test('teacher A resource IDs and file URLs do not expose private resources to teacher B', async () => {
  const fileBytes = Buffer.from('private-resource-file');
  fixture.classLearningResources.push({
    id: ids.lessonResource,
    class_id: ids.classA,
    school_id: ids.schoolA,
    teacher_user_id: ids.teacherA,
    subject: 'Ngữ văn',
    access_scope: 'personal',
    source_type: 'self_authored',
    copyright_status: 'teacher_declared',
    ai_processing_allowed: false,
    content: 'Private lesson',
    editor_document: null,
  });
  fixture.classLearningResourceFiles.set(ids.lessonFile, {
    resourceId: ids.lessonResource,
    originalName: 'private.pdf',
    mediaType: 'application/pdf',
    sizeBytes: fileBytes.length,
    content: fileBytes,
  });
  fixture.classLearningResourceAssets.set(ids.lessonAsset, {
    resourceId: ids.lessonResource,
    originalName: 'private-preview.png',
    mediaType: 'image/png',
    sizeBytes: fileBytes.length,
    content: fileBytes,
  });

  const ownDetail = await request(`/classes/${ids.classA}/resources/${ids.lessonResource}`, ids.teacherA);
  assert.equal(ownDetail.status, 200);
  const ownFile = await request(`/resources/${ids.lessonResource}/files/${ids.lessonFile}`, ids.teacherA);
  assert.equal(ownFile.status, 200);
  assert.deepEqual(Buffer.from(ownFile.body), fileBytes);

  const changedClassAndResourceId = await request(
    `/classes/${ids.classA}/resources/${ids.lessonResource}`,
    ids.teacherB,
  );
  assert.equal(changedClassAndResourceId.status, 404);
  const changedResourceAndFileId = await request(
    `/resources/${ids.lessonResource}/files/${ids.lessonFile}`,
    ids.teacherB,
  );
  assert.equal(changedResourceAndFileId.status, 404);
  const privateAssetUrl = await request(
    `/resources/${ids.lessonResource}/assets/${ids.lessonAsset}`,
    ids.teacherB,
  );
  assert.equal(privateAssetUrl.status, 404);
  const studentPrivateFile = await request(
    `/resources/${ids.lessonResource}/files/${ids.lessonFile}`,
    ids.studentA,
  );
  assert.equal(studentPrivateFile.status, 404);
  const studentPrivateAsset = await request(
    `/resources/${ids.lessonResource}/assets/${ids.lessonAsset}`,
    ids.studentA,
  );
  assert.equal(studentPrivateAsset.status, 404);
  const studentPrivateDetail = await request(
    `/student/resources/${ids.lessonResource}`,
    ids.studentA,
  );
  assert.equal(studentPrivateDetail.status, 404);
});

test('AI resource lookup rechecks owner, class membership, scope, and current rights', async () => {
  fixture.classLearningResources.push({
    id: ids.lessonResource,
    class_id: ids.classA,
    school_id: ids.schoolA,
    teacher_user_id: ids.teacherA,
    subject: 'Ngữ văn',
    access_scope: 'personal',
    source_type: 'self_authored',
    author: '',
    source_url: '',
    license_type: '',
    copyright_status: 'teacher_declared',
    ai_processing_allowed: true,
    rights_notes: '',
    content: 'Authorized private content',
    editor_document: null,
    title: 'Private lesson',
  });
  fixture.classLearningResourceVersions.push({
    id: '60000000-0000-4000-8000-000000000001',
    resource_id: ids.lessonResource,
    version_no: 1,
    title: 'Private lesson',
    content: 'Authorized private content',
    editor_document: null,
    source_type: 'self_authored',
    author: '',
    source_url: '',
    license_type: '',
    copyright_status: 'teacher_declared',
    access_scope: 'personal',
    ai_processing_allowed: true,
    rights_notes: '',
  });

  const ownerContent = await schoolService.getClassLearningResourceAiContent(
    { role: 'lecturer', userId: ids.teacherA },
    ids.lessonResource,
  );
  assert.equal(ownerContent.content, 'Authorized private content');

  await assert.rejects(
    schoolService.getClassLearningResourceAiContent(
      { role: 'lecturer', userId: ids.teacherB },
      ids.lessonResource,
    ),
    (error) => error.status === 404  && error.code === 'SCHOOL_LEARNING_RESOURCE_NOT_FOUND',
  );
  await assert.rejects(
    schoolService.getClassLearningResourceAiContent(
      { role: 'student', userId: ids.studentA },
      ids.lessonResource,
    ),
    (error) => error.status === 404  && error.code === 'SCHOOL_LEARNING_RESOURCE_NOT_FOUND',
  );

  fixture.classLearningResources[0].ai_processing_allowed = false;
  await assert.rejects(
    schoolService.getClassLearningResourceAiContent(
      { role: 'lecturer', userId: ids.teacherA },
      ids.lessonResource,
    ),
    (error) => error.status === 403  && error.code === 'SCHOOL_RESOURCE_AI_FORBIDDEN',
  );
});

test('resource creation defaults to class access and updates preserve omitted accessScope', async () => {
  const resourcePayload = (overrides = {}) => ({
    academicYear: '2026-2027',
    semester: 'Kỳ 1',
    subject: 'Ngữ văn',
    chapter: 'Chương 1',
    lesson: 'Bài 1',
    period: '1',
    title: 'Tài liệu quyền truy cập',
    content: 'Nội dung bài học',
    note: '',
    ...overrides,
  });
  const created = await request(`/classes/${ids.classA}/resources`, ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(resourcePayload()),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(fixture.classLearningResources[0].access_scope, 'class');
  assert.equal(fixture.classLearningResources[0].ai_processing_allowed, false);

  const personalResource = {
    ...fixture.classLearningResources[0],
    id: ids.lessonResource,
    title: 'Tài liệu riêng',
    access_scope: 'personal',
  };
  fixture.classLearningResources.push(personalResource);

  const omittedScopeUpdate = await request(
    `/classes/${ids.classA}/resources/${ids.lessonResource}`,
    ids.teacherA,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(resourcePayload({ title: 'Tài liệu riêng đã sửa' })),
    },
  );
  assert.equal(omittedScopeUpdate.status, 200, JSON.stringify(omittedScopeUpdate.body));
  assert.equal(personalResource.access_scope, 'personal');

  const explicitScopeUpdate = await request(
    `/classes/${ids.classA}/resources/${ids.lessonResource}`,
    ids.teacherA,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(resourcePayload({
        title: 'Tài liệu được chia sẻ với lớp',
        accessScope: 'class',
      })),
    },
  );
  assert.equal(explicitScopeUpdate.status, 200, JSON.stringify(explicitScopeUpdate.body));
  assert.equal(personalResource.access_scope, 'class');

  const restorePersonalScope = await request(
    `/classes/${ids.classA}/resources/${ids.lessonResource}`,
    ids.teacherA,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(resourcePayload({ accessScope: 'personal' })),
    },
  );
  assert.equal(restorePersonalScope.status, 200, JSON.stringify(restorePersonalScope.body));
  assert.equal(personalResource.access_scope, 'personal');

  const invalidScopeUpdate = await request(
    `/classes/${ids.classA}/resources/${ids.lessonResource}`,
    ids.teacherA,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(resourcePayload({ accessScope: null })),
    },
  );
  assert.equal(invalidScopeUpdate.status, 400);
  assert.equal(personalResource.access_scope, 'personal');
});

test('resource file uploads preserve prior bytes and version metadata-only edits without copying files', async () => {
  const makeForm = (fileBytes, filename, title = 'Tài liệu phiên bản') => {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      academicYear: '2026-2027',
      semester: 'Kỳ 1',
      subject: 'Ngữ văn',
      chapter: 'Chương 1',
      lesson: 'Bài 1',
      period: '1',
      title,
      content: '',
      note: '',
    })) {
      form.append(key, value);
    }
    form.append('file', new Blob([fileBytes], { type: 'application/pdf' }), filename);
    return form;
  };

  const firstBytes = Buffer.from('original file bytes');
  const created = await request(`/classes/${ids.classA}/resources/upload`, ids.teacherA, {
    method: 'POST',
    body: makeForm(firstBytes, 'original.pdf'),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const resourceId = created.body.resource.id;
  const firstFileId = created.body.resource.file.id;
  const firstFile = fixture.classLearningResourceFiles.get(firstFileId);
  assert.equal(firstFile.content, null);
  assert.deepEqual(fixture.learningResourceBlobs.get(firstFile.content_sha256).content, firstBytes);
  assert.equal(fixture.classLearningResourceFiles.get(firstFileId).is_current, true);
  assert.deepEqual(
    fixture.classLearningResourceVersions.map(({ version_no, file_id }) => ({ version_no, file_id })),
    [{ version_no: 1, file_id: firstFileId }],
  );

  const secondBytes = Buffer.from('replacement file bytes');
  const replaced = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA, {
    method: 'PUT',
    body: makeForm(secondBytes, 'replacement.pdf'),
  });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  const files = [...fixture.classLearningResourceFiles.values()]
    .filter((file) => file.resourceId === resourceId);
  assert.equal(files.length, 2);
  assert.deepEqual(fixture.learningResourceBlobs.get(firstFile.content_sha256).content, firstBytes);
  assert.equal(fixture.classLearningResourceFiles.get(firstFileId).is_current, false);
  const currentFile = files.find((file) => file.is_current);
  assert.equal(currentFile.content, null);
  assert.deepEqual(fixture.learningResourceBlobs.get(currentFile.content_sha256).content, secondBytes);
  assert.equal(currentFile.replaces_file_id, firstFileId);

  const oldFileResponse = await request(`/resources/${resourceId}/files/${firstFileId}`, ids.teacherA);
  const currentFileResponse = await request(`/resources/${resourceId}/files/${currentFile.id}`, ids.teacherA);
  assert.equal(oldFileResponse.status, 200, JSON.stringify(oldFileResponse.body));
  assert.deepEqual(oldFileResponse.body, firstBytes);
  assert.equal(currentFileResponse.status, 200);
  assert.deepEqual(currentFileResponse.body, secondBytes);
  const anotherTeacherFileResponse = await request(
    `/resources/${resourceId}/files/${firstFileId}`,
    ids.teacherB,
  );
  assert.equal(anotherTeacherFileResponse.status, 404);

  const metadataUpdate = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      academicYear: '2026-2027',
      semester: 'Kỳ 1',
      subject: 'Ngữ văn',
      chapter: 'Chương 1',
      lesson: 'Bài 1',
      period: '1',
      title: 'Tài liệu đã đổi tên',
      content: '',
      note: '',
    }),
  });
  assert.equal(metadataUpdate.status, 200, JSON.stringify(metadataUpdate.body));
  assert.equal(files.length, 2);
  assert.deepEqual(fixture.learningResourceBlobs.get(firstFile.content_sha256).content, firstBytes);
  assert.deepEqual(fixture.classLearningResourceVersions.map((row) => row.version_no), [1, 2, 3]);

  const rightsMetadata = new FormData();
  for (const [key, value] of Object.entries({
    academicYear: '2026-2027',
    semester: 'Kỳ 1',
    subject: 'Ngữ văn',
    chapter: 'Chương 1',
    lesson: 'Bài 1',
    period: '1',
    title: 'Tài liệu metadata đã cập nhật',
    resourceType: 'lesson',
    resourceTypeCustom: '',
    linkUrl: '',
    content: '',
    note: '',
    sourceType: 'unknown',
    author: '',
    sourceUrl: '',
    licenseType: '',
    copyrightStatus: 'unknown',
    accessScope: 'class',
    aiProcessingAllowed: 'false',
    rightsNotes: '',
  })) {
    rightsMetadata.append(key, value);
  }
  const multipartMetadataUpdate = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA, {
    method: 'PUT',
    body: rightsMetadata,
  });
  assert.equal(multipartMetadataUpdate.status, 200, JSON.stringify(multipartMetadataUpdate.body));
  assert.equal(fixture.classLearningResources.find((item) => item.id === resourceId).title, 'Tài liệu metadata đã cập nhật');
  assert.equal(fixture.classLearningResources.find((item) => item.id === resourceId).author, '');
  assert.equal(fixture.classLearningResources.find((item) => item.id === resourceId).ai_processing_allowed, false);
  assert.equal(fixture.classLearningResourceFiles.get(firstFileId).content, null);
  assert.deepEqual(findLearningResourceBlobById(firstFile.blob_id).content, firstBytes);
  assert.deepEqual(fixture.classLearningResourceVersions.map((row) => row.version_no), [1, 2, 3, 4]);

  const sameBytesDifferentName = await request(`/classes/${ids.classA}/resources/upload`, ids.teacherA, {
    method: 'POST',
    body: makeForm(firstBytes, 'renamed-copy.pdf', 'Bản sao cùng nội dung'),
  });
  assert.equal(sameBytesDifferentName.status, 201, JSON.stringify(sameBytesDifferentName.body));
  const renamedFile = sameBytesDifferentName.body.resource.file;
  const storedRenamedFile = fixture.classLearningResourceFiles.get(renamedFile.id);
  assert.notEqual(renamedFile.id, firstFileId);
  assert.equal(storedRenamedFile.blob_id, firstFile.blob_id);
  assert.equal(fixture.learningResourceBlobs.size, 2);

  const deleted = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ academicYear: '2026-2027', semester: 'Kỳ 1', subject: 'Ngữ văn' }),
  });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(files.length, 2);
  const tombstonedFile = await request(`/resources/${resourceId}/files/${firstFileId}`, ids.teacherA);
  assert.equal(tombstonedFile.status, 404);
});

test('lesson content history merges legacy baseline versions and restores the first version', async () => {
  const resourceId = crypto.randomUUID();
  const versionIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const fileIds = [crypto.randomUUID(), crypto.randomUUID()];
  fixture.classLearningResources.push({
    id: resourceId,
    class_id: ids.classA,
    school_id: ids.schoolA,
    teacher_user_id: ids.teacherA,
    subject: 'Ngữ văn',
    deleted_at: null,
    title: 'Phiên bản mới nhất',
    content: 'Nội dung hiện tại',
    editor_document: null,
    access_scope: 'class',
  });
  fixture.classLearningResourceVersions.push(
    {
      id: versionIds[0], resource_id: resourceId, version_no: 1,
      title: 'Bản ghi nhận ban đầu', content: 'Nội dung bản đầu',
      editor_document: null, file_id: null, change_kind: 'created',
      captured_at: new Date('2026-12-19T05:00:00Z'),
    },
    {
      id: versionIds[1], resource_id: resourceId, version_no: 2,
      title: 'Phiên bản 2', content: 'Nội dung phiên bản 2',
      editor_document: null, file_id: fileIds[0], file_name: 'tai-lieu-2.pdf',
      change_kind: 'updated', captured_at: new Date('2026-12-19T06:00:00Z'),
    },
    {
      id: versionIds[2], resource_id: resourceId, version_no: 3,
      title: 'Phiên bản 3', content: 'Nội dung phiên bản 3',
      editor_document: null, file_id: fileIds[1], file_name: 'tai-lieu-3.pdf',
      change_kind: 'updated', captured_at: new Date('2026-12-19T07:00:00Z'),
    },
  );
  fixture.classLearningResourceFiles.set(fileIds[0], {
    id: fileIds[0], resourceId, originalName: 'tai-lieu-2.pdf', mediaType: 'application/pdf',
    sizeBytes: 10, is_current: false, content: Buffer.from('file-v2'),
  });
  fixture.classLearningResourceFiles.set(fileIds[1], {
    id: fileIds[1], resourceId, originalName: 'tai-lieu-3.pdf', mediaType: 'application/pdf',
    sizeBytes: 10, is_current: true, content: Buffer.from('file-v3'),
  });
  fixture.classLearningResourceContentSnapshots.set(versionIds[1], {
    id: crypto.randomUUID(),
    resource_id: resourceId,
    version_id: versionIds[1],
    version_no: 2,
    content: 'Nội dung phiên bản 2',
    editor_document: null,
    file_id: fileIds[0],
    is_restorable: true,
  });
  fixture.classLearningResourceContentSnapshots.set(versionIds[2], {
    id: crypto.randomUUID(),
    resource_id: resourceId,
    version_id: versionIds[2],
    version_no: 3,
    content: 'Nội dung phiên bản 3',
    editor_document: null,
    file_id: fileIds[1],
    is_restorable: true,
  });

  const history = await request(
    `/classes/${ids.classA}/resources/${resourceId}/content-versions`,
    ids.teacherA,
  );
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.deepEqual(history.body.versions.map(({ versionNo }) => versionNo), [3, 2, 1]);
  const initialVersion = history.body.versions.find(({ versionNo }) => versionNo === 1);
  assert.equal(initialVersion.id, versionIds[0]);
  assert.equal(initialVersion.fileName, null);
  assert.equal(history.body.versions.find(({ versionNo }) => versionNo === 2).fileName, 'tai-lieu-2.pdf');

  const restored = await request(
    `/classes/${ids.classA}/resources/${resourceId}/content-versions/${initialVersion.id}/restore`,
    ids.teacherA,
    { method: 'POST' },
  );
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.equal(
    fixture.classLearningResources.find((resource) => resource.id === resourceId).content,
    'Nội dung bản đầu',
  );
  assert.equal(restored.body.versionNo, 4);
});

test('learning resource summaries omit lesson content until the detail endpoint is requested', async () => {
  const resourceId = '50000000-0000-4000-8000-000000000001';
  fixture.classLearningResources.push({
    id: resourceId,
    class_id: ids.classA,
    teacher_user_id: ids.teacherA,
    subject: 'Ngữ văn',
    academic_year: '2026-2027',
    semester: 'Kỳ 1',
    chapter: 'Chương 1',
    lesson: 'Bài 1',
    period: null,
    title: 'Tài liệu thử',
    content: 'Nội dung bài giảng dài',
    editor_document: null,
    access_scope: 'class',
    note: '',
    created_at: new Date('2026-11-01T10:00:00.000Z'),
    files: [],
  });

  const teacherSummaries = await request(`/classes/${ids.classA}/resource-summaries`, ids.teacherA);
  assert.equal(teacherSummaries.status, 200, JSON.stringify(teacherSummaries.body));
  assert.equal(teacherSummaries.body.resources.length, 1);
  assert.ok(!('content' in teacherSummaries.body.resources[0]));
  assert.ok(!('editor_document' in teacherSummaries.body.resources[0]));

  fixture.classLearningResources.push({
    ...fixture.classLearningResources[0],
    id: '50000000-0000-4000-8000-000000000002',
    title: 'Tài liệu mới hơn',
    created_at: new Date('2026-11-02T10:00:00.000Z'),
  });
  const limitedTeacherSummaries = await request(`/classes/${ids.classA}/resource-summaries?limit=1`, ids.teacherA);
  assert.equal(limitedTeacherSummaries.status, 200, JSON.stringify(limitedTeacherSummaries.body));
  assert.deepEqual(limitedTeacherSummaries.body.resources.map((resource) => resource.id), [
    '50000000-0000-4000-8000-000000000002',
  ]);
  const invalidResourceLimit = await request(`/classes/${ids.classA}/resource-summaries?limit=21`, ids.teacherA);
  assert.equal(invalidResourceLimit.status, 400);
  assert.equal(invalidResourceLimit.body.code, 'SCHOOL_INVALID_RESOURCE_LIMIT');

  const teacherDetail = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA);
  assert.equal(teacherDetail.status, 200, JSON.stringify(teacherDetail.body));
  assert.equal(teacherDetail.body.resource.content, 'Nội dung bài giảng dài');

  const studentSummaries = await request('/student/resources/summary', ids.studentA);
  assert.equal(studentSummaries.status, 200, JSON.stringify(studentSummaries.body));
  assert.equal(studentSummaries.body.resources.length, 2);
  assert.ok(!('content' in studentSummaries.body.resources[0]));
  assert.ok(!('editorDocument' in studentSummaries.body.resources[0]));

  const studentDetail = await request(`/student/resources/${resourceId}`, ids.studentA);
  assert.equal(studentDetail.status, 200, JSON.stringify(studentDetail.body));
  assert.equal(studentDetail.body.resource.content, 'Nội dung bài giảng dài');
});

test('textbook metadata preview works without class assignment and persists evidence on the current file only', async () => {
  const document = await PDFDocument.create();
  document.setTitle('Book title');
  document.setAuthor('Book author');
  document.addPage().drawText('Copyright and publisher information');
  const pdfBytes = Buffer.from(await document.save());
  const makeForm = (
    includeMetadata = false,
    filename = 'textbook.pdf',
    bytes = pdfBytes,
    aiProcessingAllowed = 'false',
  ) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      academicYear: '2026-2027',
      semester: 'Kỳ 1',
      subject: 'Ngữ văn',
      chapter: 'Sách giáo khoa',
      lesson: 'Bài học theo sách',
      period: '',
      title: 'Sách Ngữ văn lớp 10',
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
    if (includeMetadata) {
      form.append('textbookMetadata', JSON.stringify({
        series: 'Kết nối tri thức với cuộc sống',
        subject: 'Ngữ văn',
        grade: '10',
        volume: '',
        title: 'Sách Ngữ văn lớp 10',
        author: 'Tác giả đã xác nhận',
        publisher: 'Nhà xuất bản đã xác nhận',
        confirmedFields: {
          author: true,
          publisher: true,
        },
      }));
    }
    form.append('file', new Blob([bytes], { type: 'application/pdf' }), filename);
    return form;
  };

  const preview = await request(`/classes/${ids.classA}/resources/textbook-metadata-preview`, ids.teacherA, {
    method: 'POST',
    body: makeForm(),
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.metadata.pageCount, 1);
  assert.equal(preview.body.metadata.fields.title.extractedValue, 'Book title');

  const originalTeacherAssignments = fixture.teacherAssignments;
  fixture.teacherAssignments = originalTeacherAssignments.filter((assignment) => assignment.teacher_user_id !== ids.teacherB);
  try {
    const unassignedTeacherPreviewWithoutClass = await request(
      '/resources/textbook-metadata-preview',
      ids.teacherB,
      { method: 'POST', body: makeForm() },
    );
    assert.equal(unassignedTeacherPreviewWithoutClass.status, 200, JSON.stringify(unassignedTeacherPreviewWithoutClass.body));
    assert.equal(unassignedTeacherPreviewWithoutClass.body.metadata.fields.title.extractedValue, 'Book title');
  } finally {
    fixture.teacherAssignments = originalTeacherAssignments;
  }

  const studentPreviewWithoutClass = await request(
    '/resources/textbook-metadata-preview',
    ids.studentA,
    { method: 'POST', body: makeForm() },
  );
  assert.equal(studentPreviewWithoutClass.status, 403);

  const studentPreview = await request(`/classes/${ids.classA}/resources/textbook-metadata-preview`, ids.studentA, {
    method: 'POST',
    body: makeForm(),
  });
  assert.equal(studentPreview.status, 403);
  const unassignedTeacherPreview = await request(
    `/classes/${ids.classA}/resources/textbook-metadata-preview`,
    ids.teacherB,
    { method: 'POST', body: makeForm() },
  );
  assert.equal(unassignedTeacherPreview.status, 404);

  const aiEnabledUpload = await request(`/classes/${ids.classA}/resources/upload`, ids.teacherA, {
    method: 'POST',
    body: makeForm(true, 'textbook.pdf', pdfBytes, 'true'),
  });
  assert.equal(aiEnabledUpload.status, 400);
  assert.equal(fixture.classLearningResources.length, 0);

  const created = await request(`/classes/${ids.classA}/resources/upload`, ids.teacherA, {
    method: 'POST',
    body: makeForm(true),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id: resourceId, textbookMetadata } = created.body.resource;
  const firstFileId = created.body.resource.file.id;
  assert.equal(textbookMetadata.fileId, firstFileId);
  assert.equal(
    textbookMetadata.metadata.fields.author.finalValue,
    'Tác giả đã xác nhận',
  );
  assert.equal(textbookMetadata.metadata.fields.series.confirmed, false);
  assert.equal(
    fixture.classLearningResourceTextbookMetadata.get(firstFileId).metadata.fields.author.finalValue,
    'Tác giả đã xác nhận',
  );
  assert.equal(fixture.classLearningResources.find((resource) => resource.id === resourceId).ai_processing_allowed, false);
  await assert.rejects(
    schoolService.getClassLearningResourceAiContent(
      { role: 'lecturer', userId: ids.teacherA },
      resourceId,
    ),
    (error) => error.status === 403  && error.code === 'SCHOOL_RESOURCE_AI_FORBIDDEN',
  );

  const detail = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.resource.textbook_metadata.fileId, firstFileId);
  assert.equal(detail.body.resource.textbook_metadata.metadata.fields.publisher.finalValue, 'Nhà xuất bản đã xác nhận');

  const replacement = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA, {
    method: 'PUT',
    body: makeForm(false, 'replacement.pdf', Buffer.from('new PDF version')),
  });
  assert.equal(replacement.status, 200, JSON.stringify(replacement.body));
  assert.ok(fixture.classLearningResourceTextbookMetadata.has(firstFileId));
  const updatedDetail = await request(`/classes/${ids.classA}/resources/${resourceId}`, ids.teacherA);
  assert.equal(updatedDetail.status, 200, JSON.stringify(updatedDetail.body));
  assert.equal(updatedDetail.body.resource.textbook_metadata, null);
});

test('unauthenticated and malformed class requests are rejected', async () => {
  const unauthenticated = await request('/classes');
  assert.equal(unauthenticated.status, 401);

  const malformed = await request('/classes/not-a-uuid', ids.systemAdmin);
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.code, 'SCHOOL_INVALID_ID');
});

test('teacher assessments are persisted and scoped to their owner and assessment kind', async () => {
  const assessment = {
    id: 'assignment-local-1',
    title: 'Ôn tập chương 1',
    subject: '',
    grade: 'Khối 10',
    topic: 'Hàm số',
    questions: [{ id: 'question-1', question: 'Tính 1 + 1', options: ['2'] }],
    status: 'draft',
  };
  const saved = await request('/teacher/assessments/assignment', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(assessment),
  });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.assessment, {
    ...assessment,
    questions: [{ ...assessment.questions[0], type: 'multiple-choice' }],
    sections: [{
      id: 'section-multiple-choice',
      title: 'Phần I: Trắc nghiệm nhiều phương án lựa chọn',
      description: 'Thí sinh trả lời từ câu 1 đến câu 1. Mỗi câu hỏi, thí sinh chỉ chọn 1 phương án',
      questionIds: ['question-1'],
      questionType: 'multiple-choice',
      questions: [{ ...assessment.questions[0], type: 'multiple-choice' }],
    }],
  });

  const listed = await request('/teacher/assessments/assignment', ids.teacherA);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.assessments, [saved.body.assessment]);
  const otherTeacher = await request('/teacher/assessments/assignment', ids.teacherB);
  assert.equal(otherTeacher.status, 200);
  assert.deepEqual(otherTeacher.body.assessments, []);

  const wrongKind = await request('/teacher/assessments/exam', ids.teacherA);
  assert.equal(wrongKind.status, 200);
  assert.deepEqual(wrongKind.body.assessments, []);

  const scoredExam = {
    id: 'exam-points-1',
    title: 'Đề chia điểm theo phần',
    subject: 'Toán học',
    grade: 'Khối 10',
    topic: 'Ôn tập',
    status: 'draft',
    sectionPoints: {
      'multiple-choice': 3,
      'true-false': 2,
      'short-answer': 2,
      essay: 3,
    },
    sections: [
      {
        id: 'section-multiple-choice',
        title: 'Phần I: Trắc nghiệm nhiều phương án lựa chọn',
        description: 'Thí sinh trả lời từ câu 1 đến câu 12. Mỗi câu hỏi, thí sinh chỉ chọn 1 phương án',
        questionIds: ['question-1', 'question-2'],
        questionType: 'multiple-choice',
      },
      {
        id: 'section-true-false',
        title: 'Phần II: Trắc nghiệm lựa chọn đúng sai',
        description: 'Thí sinh trả lời từ câu 1 đến câu 2. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.',
        questionIds: ['question-3', 'question-4', 'question-5'],
        questionType: 'true-false',
      },
      {
        id: 'section-short-answer',
        title: 'Phần III: Câu hỏi trắc nghiệm trả ngắn',
        description: 'Thí sinh trả lời từ câu 1 đến câu 4.',
        questionIds: ['question-6', 'question-7'],
        questionType: 'short-answer',
      },
      {
        id: 'section-essay',
        title: 'Phần IV: Câu hỏi tự luận',
        description: '',
        questionIds: ['question-8'],
        questionType: 'essay',
      },
    ],
    questions: [
      { type: 'multiple-choice', question: 'MC 1', points: 1.5 },
      { type: 'multiple-choice', question: 'MC 2', points: 1.5 },
      { type: 'true-false', question: 'Đúng sai 1', points: 0.67 },
      { type: 'true-false', question: 'Đúng sai 2', points: 0.67 },
      { type: 'true-false', question: 'Đúng sai 3', points: 0.66 },
      { type: 'short-answer', question: 'Trả lời ngắn 1', points: 1 },
      { type: 'short-answer', question: 'Trả lời ngắn 2', points: 1 },
      { type: 'essay', question: 'Câu hỏi tự luận', points: 3 },
    ],
  };
  const savedScoredExam = await request('/teacher/assessments/exam', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scoredExam),
  });
  assert.equal(savedScoredExam.status, 201);
  assert.deepEqual(savedScoredExam.body.assessment.sectionPoints, scoredExam.sectionPoints);
  assert.deepEqual(
    savedScoredExam.body.assessment.questions.map((question) => question.points),
    [1.5, 1.5, 0.67, 0.67, 0.66, 1, 1, 3],
  );
  assert.deepEqual(
    savedScoredExam.body.assessment.sections.map((section) => section.description),
    [
      'Thí sinh trả lời từ câu 1 đến câu 2. Mỗi câu hỏi, thí sinh chỉ chọn 1 phương án',
      'Thí sinh trả lời từ câu 1 đến câu 3. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.',
      'Thí sinh trả lời từ câu 1 đến câu 2.',
      'Thí sinh trả lời từ câu 1 đến câu 1.',
    ],
  );
  const savedScoredExamList = await request('/teacher/assessments/exam', ids.teacherA);
  assert.equal(savedScoredExamList.body.assessments.length, 1);
  assert.deepEqual(savedScoredExamList.body.assessments[0].questions.map((question) => question.id), [
    'question-1', 'question-2', 'question-3', 'question-4',
    'question-5', 'question-6', 'question-7', 'question-8',
  ]);
  assert.deepEqual(savedScoredExamList.body.assessments[0].sections.map((section) => section.title), [
    'Phần I: Trắc nghiệm nhiều phương án lựa chọn',
    'Phần II: Trắc nghiệm lựa chọn đúng sai',
    'Phần III: Câu hỏi trắc nghiệm trả ngắn',
    'Phần IV: Câu hỏi tự luận',
  ]);
});

test('teacher assessments reject invalid data and require a lecturer account', async () => {
  const invalid = await request('/teacher/assessments/exam', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'exam-1', title: '', subject: '', grade: '', topic: '', questions: [] }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, 'SCHOOL_INVALID_ASSESSMENT');

  const invalidScoring = await request('/teacher/assessments/exam', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'exam-points-invalid',
      title: 'Đề sai tổng điểm',
      subject: 'Toán học',
      grade: 'Khối 10',
      topic: 'Ôn tập',
      sectionPoints: { 'multiple-choice': 3, 'true-false': 2, 'short-answer': 2, essay: 2 },
      questions: [{ type: 'multiple-choice', question: 'MC', points: 9 }],
    }),
  });
  assert.equal(invalidScoring.status, 400);
  assert.equal(invalidScoring.body.code, 'SCHOOL_INVALID_ASSESSMENT');

  const student = await request('/teacher/assessments/exam', ids.studentA);
  assert.equal(student.status, 403);
  const unauthenticated = await request('/teacher/assessments/exam');
  assert.equal(unauthenticated.status, 401);
});

test('teacher can delete only their own saved assessment', async () => {
  const assessment = {
    id: 'exam-local-1',
    title: 'Kiểm tra chương 1',
    subject: 'Toán học',
    grade: 'Khối 10',
    topic: 'Hàm số',
    questions: [],
  };
  await request('/teacher/assessments/exam', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(assessment),
  });
  const forbiddenDelete = await request('/teacher/assessments/exam/exam-local-1', ids.teacherB, { method: 'DELETE' });
  assert.equal(forbiddenDelete.status, 404);
  const deleted = await request('/teacher/assessments/exam/exam-local-1', ids.teacherA, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  const listed = await request('/teacher/assessments/exam', ids.teacherA);
  assert.deepEqual(listed.body.assessments, []);
});

test('assessment sections retain custom names and embed their question list', async () => {
  const assessment = {
    id: 'custom-sections-1',
    title: 'Ngữ văn',
    subject: 'Ngữ văn',
    grade: 'Khối 11',
    topic: 'Đọc hiểu và làm văn',
    questions: [
      { id: 'reading-1', type: 'essay', question: 'Đọc đoạn trích.', options: [] },
      { id: 'writing-1', type: 'essay', question: 'Viết bài văn.', options: [] },
    ],
    sections: [
      { id: 'reading', title: 'Phần I: Đọc hiểu', description: 'Đọc văn bản và trả lời.', questionIds: ['reading-1'], questionTypeMode: 'other' },
      { id: 'writing', title: 'Phần II: Làm văn', description: 'Trình bày bài viết.', questionIds: ['writing-1'] },
    ],
    status: 'draft',
  };
  const saved = await request('/teacher/assessments/assignment', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(assessment),
  });
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.assessment.sections.map(({ id, title, description, questionIds, questions }) => ({
    id, title, description, questionIds, questions: questions.map(({ id: questionId }) => questionId),
  })), [
    { id: 'reading', title: 'Phần I: Đọc hiểu', description: 'Đọc văn bản và trả lời.', questionIds: ['reading-1'], questions: ['reading-1'] },
    { id: 'writing', title: 'Phần II: Làm văn', description: 'Trình bày bài viết.', questionIds: ['writing-1'], questions: ['writing-1'] },
  ]);
  assert.equal(saved.body.assessment.sections[0].questionTypeMode, 'other');
  const invalid = await request('/teacher/assessments/assignment', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...assessment, id: 'custom-sections-invalid', sections: [assessment.sections[0]] }),
  });
  assert.equal(invalid.status, 400);
});

test('essay-only legacy assessment starts at section I', async () => {
  const response = await request('/teacher/assessments/exam', ids.teacherA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'essay-only',
      title: 'Câu hỏi tự luận',
      subject: 'Ngữ văn',
      grade: 'Khối 11',
      topic: 'Viết',
      questions: [{ id: 'essay-1', type: 'essay', question: 'Viết đoạn văn.', options: [] }],
    }),
  });
  assert.equal(response.status, 201);
  assert.equal(response.body.assessment.sections.length, 1);
  assert.equal(response.body.assessment.sections[0].title, 'Phần I: Câu hỏi tự luận');
  assert.deepEqual(response.body.assessment.sections[0].questions.map(({ id }) => id), ['essay-1']);
});

test('teacher exam rooms are saved, isolated by owner, and only accept ready exams', async () => {
  const exam = {
    id: 'ready-exam-1',
    title: 'Kiểm tra chương 1',
    subject: 'Toán học',
    grade: '10',
    topic: 'Hàm số',
    createdAt: '2026-10-28',
    durationMinutes: 45,
    questions: [
      {
        id: 'q1',
        type: 'multiple-choice',
        question: 'Tính 1 + 1',
        options: ['2', '3', '4', '5'],
        correctIndex: 0,
        correctAnswer: '2',
        explanation: 'Cộng hai số hạng để được 2.',
        points: 1,
      },
      {
        id: 'q2',
        type: 'true-false',
        question: 'Chọn đúng hoặc sai cho từng ý.',
        options: ['Ý a', 'Ý b', 'Ý c', 'Ý d'],
        correctAnswers: [true, false, true, false],
        points: 1,
      },
      {
        id: 'q3',
        type: 'short-answer',
        question: 'Nhập một nửa.',
        options: [],
        correctAnswer: '0.5 || 1/2',
        points: 1,
      },
      {
        id: 'q4',
        type: 'essay',
        question: 'Trình bày lời giải.',
        options: [],
        correctAnswer: 'Có lập luận phù hợp.',
        points: 2,
      },
    ],
    sections: [
      {
        id: 'reading',
        title: 'Phần I: Đọc hiểu',
        description: 'Đọc dữ liệu và chọn câu trả lời.',
        questionIds: ['q1'],
      },
      {
        id: 'judgement',
        title: 'Phần II: Nhận định',
        description: 'Đánh giá các nhận định.',
        questionIds: ['q2'],
      },
      {
        id: 'short',
        title: 'Phần III: Trả lời ngắn',
        description: 'Ghi câu trả lời.',
        questionIds: ['q3'],
      },
      {
        id: 'writing',
        title: 'Phần IV: Trình bày',
        description: 'Trình bày lời giải.',
        questionIds: ['q4'],
      },
    ],
    status: 'ready',
  };
  const savedExam = await request('/teacher/assessments/exam', ids.teacherB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(exam),
  });
  assert.equal(savedExam.status, 201);

  const localDateParts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date()).map(({ type, value }) => [type, value]),
  );
  const localDateUtc = Date.UTC(
    Number(localDateParts.year),
    Number(localDateParts.month) - 1,
    Number(localDateParts.day),
  );
  const localWeekday = new Date(localDateUtc).getUTCDay();
  const daysUntilMonday = (8 - localWeekday) % 7 || 7;
  const startsAt = new Date(localDateUtc + daysUntilMonday * 24 * 60 * 60_000 + 15 * 60_000).toISOString();
  const room = {
    id: '40000000-0000-4000-8000-000000000001',
    code: 'A1B2C3',
    title: 'Kiểm tra chương 1 - 10A1',
    instructions: 'Đọc kỹ câu hỏi.',
    classIds: [ids.classB],
    classNames: ['Giá trị không tin cậy'],
    studentCount: 38,
    startsAt,
    durationMinutes: 45,
    status: 'scheduled',
    examId: exam.id,
    examSnapshot: { ...exam, subject: 'Sinh học' },
    settings: {
      shuffleQuestions: false,
      allowBackNavigation: true,
      allowEarlySubmit: true,
      requireCamera: true,
      requireMicrophone: false,
      monitorTabSwitch: true,
      monitorConnection: true,
      warningThreshold: 1,
    },
    sessions: [],
    createdAt: '2026-10-28T00:00:00.000Z',
    isDemo: false,
  };
  const savedRoom = await request('/teacher/exam-rooms', ids.teacherB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(room),
  });
  assert.equal(savedRoom.status, 201, JSON.stringify(savedRoom.body));
  assert.equal(savedRoom.body.room.classNames[0], 'Lớp 10B1');
  assert.equal(savedRoom.body.room.examSnapshot.id, exam.id);
  assert.equal(savedRoom.body.room.examSnapshot.subject, 'Toán học');
  assert.equal(savedRoom.body.room.isDemo, false);
  assert.match(savedRoom.body.room.code, /^[A-HJ-NP-Z2-9]{8}$/);
  const roomEvent = [...fixture.classTimetableEvents.values()]
    .find((event) => event.source_exam_room_id === room.id);
  assert.ok(roomEvent);
  assert.equal(roomEvent.class_id, ids.classB);
  assert.equal(roomEvent.has_exam, true);
  assert.equal(roomEvent.subject, 'Toán học');
  assert.equal(roomEvent.exam_title, room.title);
  assert.equal(getExamPeriodSlot(room.startsAt).period, 1);

  await request('/teacher/assessments/exam', ids.teacherB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...exam, title: 'Đề đã chỉnh sửa sau khi lập phòng' }),
  });
  const updatedRoom = await request(`/teacher/exam-rooms/${room.id}`, ids.teacherB, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(savedRoom.body.room),
  });
  assert.equal(updatedRoom.status, 200);
  assert.equal(updatedRoom.body.room.examSnapshot.title, exam.title);
  assert.equal(updatedRoom.body.room.code, savedRoom.body.room.code);
  assert.equal(
    [...fixture.classTimetableEvents.values()].filter((event) => event.source_exam_room_id === room.id).length,
    1,
  );
  const outsidePeriodRoom = await request(`/teacher/exam-rooms/${room.id}`, ids.teacherB, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...updatedRoom.body.room,
      startsAt: new Date(Date.parse(startsAt) + 5 * 60 * 60_000).toISOString(),
    }),
  });
  assert.equal(outsidePeriodRoom.status, 200);
  assert.equal(
    [...fixture.classTimetableEvents.values()].some((event) => event.source_exam_room_id === room.id),
    false,
  );
  await request(`/teacher/exam-rooms/${room.id}`, ids.teacherB, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updatedRoom.body.room),
  });

  const disabledSessionId = '50000000-0000-4000-8000-000000000001';
  fixture.examSessions.set(disabledSessionId, {
    id: disabledSessionId,
    room_id: room.id,
    student_user_id: ids.disabledStudent,
    class_id: ids.classB,
    status: 'submitted',
    started_at: new Date(),
    submitted_at: new Date(),
    last_activity_at: new Date(),
  });
  const listed = await request('/teacher/exam-rooms', ids.teacherB);
  fixture.examSessions.delete(disabledSessionId);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.rooms.length, 1);
  assert.equal(listed.body.rooms[0].code, updatedRoom.body.room.code);
  assert.deepEqual(
    listed.body.rooms[0].sessions.map(({ studentId, status }) => ({ studentId, status })),
    [
      { studentId: ids.studentB, status: 'not-started' },
      { studentId: ids.rosterStudent, status: 'not-started' },
    ],
  );
  const listedRoomIds = await request('/teacher/exam-rooms?idsOnly=true', ids.teacherB);
  assert.equal(listedRoomIds.status, 200);
  assert.deepEqual(listedRoomIds.body.rooms, [{ id: room.id }]);
  const otherTeacher = await request('/teacher/exam-rooms', ids.teacherA);
  assert.equal(otherTeacher.status, 200);
  assert.deepEqual(otherTeacher.body.rooms, []);
  const otherTeacherRoomIds = await request('/teacher/exam-rooms?idsOnly=true', ids.teacherA);
  assert.equal(otherTeacherRoomIds.status, 200);
  assert.deepEqual(otherTeacherRoomIds.body.rooms, []);
  const otherTeacherGrading = await request(`/teacher/exam-rooms/${room.id}/grading`, ids.teacherA);
  assert.equal(otherTeacherGrading.status, 404);
  const teacherExamResults = await request('/student/exam-results', ids.teacherB);
  assert.equal(teacherExamResults.status, 403);

  const studentRooms = await request('/student/exam-rooms', ids.studentB);
  assert.equal(studentRooms.status, 200);
  assert.equal(studentRooms.body.rooms.length, 1);
  assert.equal(studentRooms.body.rooms[0].code, savedRoom.body.room.code);
  assert.equal(studentRooms.body.rooms[0].startsAt, savedRoom.body.room.startsAt);
  assert.equal(studentRooms.body.rooms[0].hasSubmitted, false);
  assert.equal(studentRooms.body.rooms[0].settings.requireCamera, true);
  assert.equal(studentRooms.body.rooms[0].settings.monitorFace, false);
  assert.equal(studentRooms.body.rooms[0].settings.monitorSpeech, false);
  assert.equal(studentRooms.body.rooms[0].examSnapshot.questions[0].question, 'Tính 1 + 1');
  assert.equal(studentRooms.body.rooms[0].examSnapshot.questions[0].sectionTitle, 'Phần I: Đọc hiểu');
  assert.equal(studentRooms.body.rooms[0].examSnapshot.sections[0].title, 'Phần I: Đọc hiểu');
  assert.equal(studentRooms.body.rooms[0].examSnapshot.questions[0].sectionDescription, 'Đọc dữ liệu và chọn câu trả lời.');
  assert.equal('questions' in studentRooms.body.rooms[0].examSnapshot.sections[0], false);
  assert.equal('correctIndex' in studentRooms.body.rooms[0].examSnapshot.questions[0], false);
  assert.equal('correctAnswer' in studentRooms.body.rooms[0].examSnapshot.questions[0], false);
  fixture.examRooms.get(room.id).status = 'closed';
  assert.equal((await request('/student/exam-rooms', ids.studentB)).body.rooms[0].status, 'closed');
  fixture.examRooms.get(room.id).status = 'scheduled';
  const unrelatedStudentRooms = await request('/student/exam-rooms', ids.studentA);
  assert.deepEqual(unrelatedStudentRooms.body.rooms, []);

  const closedStart = await request(`/student/exam-rooms/${room.id}/start`, ids.studentB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(closedStart.status, 409);

  let roomFixture = fixture.examRooms.get(room.id);
  roomFixture.payload.settings.monitorFace = true;
  roomFixture.payload.startsAt = new Date(Date.now() - 5 * 60_000).toISOString();
  roomFixture.starts_at = new Date(roomFixture.payload.startsAt);
  const scheduledStart = await request(`/student/exam-rooms/${room.id}/start`, ids.studentB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(scheduledStart.status, 201);

  const openRoom = await request(`/teacher/exam-rooms/${room.id}`, ids.teacherB, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...updatedRoom.body.room, status: 'open' }),
  });
  assert.equal(openRoom.status, 200);
  roomFixture = fixture.examRooms.get(room.id);
  roomFixture.payload.settings.monitorFace = true;
  roomFixture.payload.startsAt = new Date(Date.now() - 60 * 60_000).toISOString();
  roomFixture.starts_at = new Date(roomFixture.payload.startsAt);
  const expiredStart = await request(`/student/exam-rooms/${room.id}/start`, ids.studentB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(expiredStart.status, 409);
  roomFixture.payload.startsAt = new Date(Date.now() - 5 * 60_000).toISOString();
  roomFixture.starts_at = new Date(roomFixture.payload.startsAt);
  const started = await request(`/student/exam-rooms/${room.id}/start`, ids.studentB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(started.status, 201);
  const behaviorLogData = {
    event_type: 'face_missing',
    timestamp: new Date().toISOString(),
    duration_seconds: 3.2,
  };
  const behaviorLog = await request(
    `/student/exam-sessions/${started.body.session.id}/behavior-logs`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(behaviorLogData),
    },
  );
  assert.equal(behaviorLog.status, 201);
  assert.deepEqual(behaviorLog.body, { success: true, saved: true, duplicate: false });
  assert.equal(fixture.examLogs.length, 1);
  assert.equal(fixture.examSessions.get(`${room.id}:${ids.studentB}`).status, 'in-progress');
  fixture.examObjectChecks.push({
    session_id: started.body.session.id,
    processing_status: 'complete',
    classification: 'PHONE',
    review_status: 'PENDING_REVIEW',
  });
  const teacherExamRooms = await request('/teacher/exam-rooms', ids.teacherB);
  assert.equal(teacherExamRooms.status, 200);
  const teacherRoom = teacherExamRooms.body.rooms.find((item) => item.id === room.id);
  const teacherSession = teacherRoom.sessions.find((item) => item.id === started.body.session.id);
  assert.equal(teacherSession.behaviorLogCount, 1);
  assert.equal(teacherSession.behaviorLogs[0].eventType, 'face_missing');
  assert.equal(teacherSession.behaviorLogs[0].durationSeconds, 3.2);
  assert.equal(teacherSession.hasPendingPhoneDetection, true);
  const duplicateBehaviorLog = await request(
    `/student/exam-sessions/${started.body.session.id}/behavior-logs`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...behaviorLogData, timestamp: new Date().toISOString() }),
    },
  );
  assert.equal(duplicateBehaviorLog.status, 200);
  assert.deepEqual(duplicateBehaviorLog.body, { success: true, saved: false, duplicate: true });
  assert.equal(fixture.examLogs.length, 1);
  const unauthorizedBehaviorLog = await request(
    `/student/exam-sessions/${started.body.session.id}/behavior-logs`,
    ids.studentA,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(behaviorLogData),
    },
  );
  assert.equal(unauthorizedBehaviorLog.status, 404);
  const invalidBehaviorLog = await request(
    `/student/exam-sessions/${started.body.session.id}/behavior-logs`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...behaviorLogData, duration_seconds: 1 }),
    },
  );
  assert.equal(invalidBehaviorLog.status, 400);
  const disabledBehaviorLog = await request(
    `/student/exam-sessions/${started.body.session.id}/behavior-logs`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_type: 'speech_activity',
        timestamp: new Date().toISOString(),
        duration_seconds: 1.5,
      }),
    },
  );
  assert.equal(disabledBehaviorLog.status, 403);
  fixture.mobileUploadSchemaAvailable = false;
  const missingMobileUploadMigration = await request(
    `/student/exam-sessions/${started.body.session.id}/mobile-upload-sessions`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionNumber: 4 }),
    },
  );
  assert.equal(missingMobileUploadMigration.status, 503);
  assert.match(missingMobileUploadMigration.body.message, /migration 020_student_exam_mobile_uploads/i);
  fixture.mobileUploadSchemaAvailable = true;
  const event = await request(`/student/exam-sessions/${started.body.session.id}/events`, ids.studentB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventType: 'tab-hidden' }),
  });
  assert.equal(event.status, 201);
  assert.equal(event.body.eventCount, 1);
  assert.equal(event.body.needsReview, true);
  const gradeBeforeSubmission = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherB,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questionScores: { q1: 1, q2: 0.1, q3: 1, q4: 1 },
        teacherFeedback: '',
      }),
    },
  );
  assert.equal(gradeBeforeSubmission.status, 409);
  const invalidEvent = await request(`/student/exam-sessions/${started.body.session.id}/events`, ids.studentB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventType: 'camera-recording' }),
  });
  assert.equal(invalidEvent.status, 400);

  const teacherMonitor = await request('/teacher/exam-rooms', ids.teacherB);
  assert.equal(teacherMonitor.status, 200);
  const flaggedSession = teacherMonitor.body.rooms[0].sessions.find((session) => session.studentId === ids.studentB);
  assert.equal(flaggedSession.status, 'review');
  assert.equal(flaggedSession.eventCount, 1);
  assert.equal(teacherMonitor.body.rooms[0].sessions.length, 2);
  const submissionAnswers = {
    1: '0',
    2: JSON.stringify({ 0: 'Đúng' }),
    3: '1/2',
    4: 'Bài giải Câu hỏi tự luận',
  };
  roomFixture.payload.examSnapshot.questions[1].correctAnswers = [true];
  const invalidAnswerKeySubmission = await request(
    `/student/exam-sessions/${started.body.session.id}/submit`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: submissionAnswers }),
    },
  );
  assert.equal(invalidAnswerKeySubmission.status, 409);
  const pendingSession = fixture.examSessions.get(`${room.id}:${ids.studentB}`);
  assert.equal(pendingSession.status, 'review');
  assert.deepEqual(pendingSession.answers, {});
  roomFixture.payload.examSnapshot.questions[1].correctAnswers = [true, false, true, false];
  const mobileUploadSession = await request(
    `/student/exam-sessions/${started.body.session.id}/mobile-upload-sessions`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionNumber: 4 }),
    },
  );
  assert.equal(mobileUploadSession.status, 201);
  const mobileToken = mobileUploadSession.body.uploadSession.token;
  assert.match(mobileToken, /^[A-Za-z0-9_-]{43}$/);
  const pendingMobileUpload = await request(
    `/check-session?session=${encodeURIComponent(mobileToken)}`,
  );
  assert.equal(pendingMobileUpload.status, 200);
  assert.equal(pendingMobileUpload.body.status, 'pending');
  const invalidMobileUploadForm = new FormData();
  invalidMobileUploadForm.append('session', mobileToken);
  invalidMobileUploadForm.append('file', new Blob(['not a png']), 'invalid.png');
  const invalidMobileUpload = await request('/upload-temporary', undefined, {
    method: 'POST',
    body: invalidMobileUploadForm,
  });
  assert.equal(invalidMobileUpload.status, 400);
  const mobileUploadForm = new FormData();
  mobileUploadForm.append('session', mobileToken);
  mobileUploadForm.append(
    'file',
    new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]),
    'phone-work.png',
  );
  const mobileUpload = await request('/upload-temporary', undefined, {
    method: 'POST',
    body: mobileUploadForm,
  });
  assert.equal(mobileUpload.status, 200);
  const completeMobileUpload = await request(
    `/check-session?session=${encodeURIComponent(mobileToken)}`,
  );
  assert.equal(completeMobileUpload.status, 200);
  assert.equal(completeMobileUpload.body.status, 'success');
  assert.match(completeMobileUpload.body.imageUrl, /^\/api\/check-session\/image\?/);
  const temporaryImage = await fetch(`${baseUrl.replace(/\/api$/, '')}${completeMobileUpload.body.imageUrl}`);
  assert.equal(temporaryImage.status, 200);
  assert.equal(temporaryImage.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(
    Buffer.from(await temporaryImage.arrayBuffer()),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  const invalidMobileUploadSession = await request(
    `/student/exam-sessions/${started.body.session.id}/mobile-upload-sessions`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionNumber: 1 }),
    },
  );
  assert.equal(invalidMobileUploadSession.status, 400);
  const disposableMobileSession = await request(
    `/student/exam-sessions/${started.body.session.id}/mobile-upload-sessions`,
    ids.studentB,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionNumber: 4 }),
    },
  );
  assert.equal(disposableMobileSession.status, 201);
  const disposableToken = disposableMobileSession.body.uploadSession.token;
  const unauthorizedDeleteTemporary = await request('/delete-temporary', ids.studentA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: started.body.session.id, session: disposableToken }),
  });
  assert.equal(unauthorizedDeleteTemporary.status, 200);
  assert.equal(unauthorizedDeleteTemporary.body.deleted, false);
  const deletedTemporary = await request('/delete-temporary', ids.studentB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: started.body.session.id, session: disposableToken }),
  });
  assert.equal(deletedTemporary.status, 200);
  assert.equal(deletedTemporary.body.deleted, true);
  const deletedMobileStatus = await request(
    `/check-session?session=${encodeURIComponent(disposableToken)}`,
  );
  assert.equal(deletedMobileStatus.status, 410);
  const examSubmission = new FormData();
  examSubmission.append('answers', JSON.stringify(submissionAnswers));
  examSubmission.append(
    'files',
    new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]),
    'work.png',
  );
  examSubmission.append('fileQuestionNumbers', '4');
  examSubmission.append('mobileUploadTokens', mobileToken);
  const submitted = await request(`/student/exam-sessions/${started.body.session.id}/submit`, ids.studentB, {
    method: 'POST',
    body: examSubmission,
  });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.body.result.answered, 4);
  assert.equal(submitted.body.result.total, 4);
  assert.deepEqual(submitted.body.result.automaticScores, { q1: 1, q2: 0.1, q3: 1 });
  assert.equal(submitted.body.result.automaticTotal, 2.1);
  assert.deepEqual(submitted.body.result.manualQuestionIds, ['q4']);
  assert.ok(submitted.body.result.submittedAt);
  roomFixture.payload.startsAt = new Date(Date.now() - 60 * 60_000).toISOString();
  roomFixture.starts_at = new Date(roomFixture.payload.startsAt);
  const submittedRooms = await request('/student/exam-rooms', ids.studentB);
  assert.equal(submittedRooms.body.rooms[0].hasSubmitted, true);
  assert.equal(submittedRooms.body.rooms[0].status, 'completed');
  const endedTeacherRooms = await request('/teacher/exam-rooms', ids.teacherB);
  assert.equal(endedTeacherRooms.body.rooms[0].status, 'completed');

  const gradingDetail = await request(`/teacher/exam-rooms/${room.id}/grading`, ids.teacherB);
  assert.equal(gradingDetail.status, 200);
  assert.equal(gradingDetail.body.students.length, 2);
  const submittedStudent = gradingDetail.body.students.find((student) => student.studentId === ids.studentB);
  assert.ok(submittedStudent);
  assert.equal(submittedStudent.status, 'submitted');
  assert.deepEqual(submittedStudent.answers, submissionAnswers);
  assert.equal(submittedStudent.files.length, 2);
  const publishBeforeGrading = await request(
    `/teacher/exam-rooms/${room.id}/publish-grades`,
    ids.teacherB,
    { method: 'POST' },
  );
  assert.equal(publishBeforeGrading.status, 409);
  const [submittedFile] = submittedStudent.files;
  assert.equal(submittedFile.questionNumber, 4);
  assert.equal(submittedFile.name, 'work.png');
  const fileResponse = await fetch(
    `${baseUrl}/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/files/${submittedFile.id}`,
    { headers: { Authorization: authHeader(ids.teacherB) } },
  );
  assert.equal(fileResponse.status, 200);
  assert.equal(fileResponse.headers.get('content-type'), 'image/png');
  assert.deepEqual(
    Buffer.from(await fileResponse.arrayBuffer()),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  const studentFileResponse = await fetch(
    `${baseUrl}/student/exam-results/${started.body.session.id}/files/${submittedFile.id}`,
    { headers: { Authorization: authHeader(ids.studentB) } },
  );
  assert.equal(studentFileResponse.status, 404);
  const otherStudentFileResponse = await request(
    `/student/exam-results/${started.body.session.id}/files/${submittedFile.id}`,
    ids.studentA,
  );
  assert.equal(otherStudentFileResponse.status, 404);
  const phoneSubmissionFile = submittedStudent.files.find((file) => file.name === 'phone-work.png');
  assert.ok(phoneSubmissionFile);
  assert.equal(phoneSubmissionFile.questionNumber, 4);
  const phoneSubmissionResponse = await fetch(
    `${baseUrl}/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/files/${phoneSubmissionFile.id}`,
    { headers: { Authorization: authHeader(ids.teacherB) } },
  );
  assert.equal(phoneSubmissionResponse.status, 200);
  assert.equal(fixture.mobileExamUploads.size, 0);
  const otherTeacherFileResponse = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/files/${submittedFile.id}`,
    ids.teacherA,
  );
  assert.equal(otherTeacherFileResponse.status, 404);
  assert.deepEqual(submittedStudent.automaticScores, { q1: 1, q2: 0.1, q3: 1 });
  assert.equal(submittedStudent.grade, null);
  const unpublishedExamResults = await request('/student/exam-results', ids.studentB);
  assert.deepEqual(unpublishedExamResults.body.results, []);
  const savedGrade = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherB,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questionScores: { q1: 1, q2: 0.1, q3: 1, q4: 1 },
        teacherFeedback: 'Tốt.',
      }),
    },
  );
  assert.equal(savedGrade.status, 200);
  assert.equal(savedGrade.body.grade.totalScore, 3.1);
  assert.deepEqual(savedGrade.body.grade.questionScores, { q1: 1, q2: 0.1, q3: 1, q4: 1 });
  assert.equal((await request('/student/exam-results', ids.studentB)).body.results.length, 0);
  const unauthorizedPublication = await request(
    `/teacher/exam-rooms/${room.id}/publish-grades`,
    ids.teacherA,
    { method: 'POST' },
  );
  assert.equal(unauthorizedPublication.status, 404);
  const studentPublication = await request(
    `/teacher/exam-rooms/${room.id}/publish-grades`,
    ids.studentB,
    { method: 'POST' },
  );
  assert.equal(studentPublication.status, 403);
  const publication = await request(
    `/teacher/exam-rooms/${room.id}/publish-grades`,
    ids.teacherB,
    { method: 'POST' },
  );
  assert.equal(publication.status, 200);
  assert.equal(publication.body.publication.publishedCount, 1);
  assert.equal(publication.body.publication.totalPublishedCount, 1);
  const publishedStudentFile = await fetch(
    `${baseUrl}/student/exam-results/${started.body.session.id}/files/${submittedFile.id}`,
    { headers: { Authorization: authHeader(ids.studentB) } },
  );
  assert.equal(publishedStudentFile.status, 200);
  assert.equal(publishedStudentFile.headers.get('cache-control'), 'private, no-store');
  const ownExamResults = await request('/student/exam-results', ids.studentB);
  assert.equal(ownExamResults.status, 200);
  assert.equal(ownExamResults.body.results.length, 1);
  assert.equal(ownExamResults.body.results[0].sessionId, started.body.session.id);
  assert.equal(ownExamResults.body.results[0].grade.teacherFeedback, 'Tốt.');
  assert.equal(ownExamResults.body.results[0].grade.isRead, false);
  assert.equal(ownExamResults.body.results[0].questions[0].explanation, 'Cộng hai số hạng để được 2.');
  assert.equal(ownExamResults.body.results[0].questions[0].correctAnswer, '2');
  assert.equal(ownExamResults.body.results[0].files.length, 2);
  const otherStudentRead = await request(
    `/student/exam-results/${started.body.session.id}/read`,
    ids.studentA,
    { method: 'POST' },
  );
  assert.equal(otherStudentRead.status, 404);
  const teacherRead = await request(
    `/student/exam-results/${started.body.session.id}/read`,
    ids.teacherB,
    { method: 'POST' },
  );
  assert.equal(teacherRead.status, 403);
  const markRead = await request(
    `/student/exam-results/${started.body.session.id}/read`,
    ids.studentB,
    { method: 'POST' },
  );
  assert.equal(markRead.status, 200);
  assert.ok(markRead.body.readState.readAt);
  const readExamResults = await request('/student/exam-results', ids.studentB);
  assert.equal(readExamResults.body.results[0].grade.isRead, true);
  const unrelatedExamResults = await request('/student/exam-results', ids.studentA);
  assert.deepEqual(unrelatedExamResults.body.results, []);
  const refreshedGradingDetail = await request(`/teacher/exam-rooms/${room.id}/grading`, ids.teacherB);
  const refreshedStudent = refreshedGradingDetail.body.students.find((student) => student.studentId === ids.studentB);
  assert.equal(refreshedStudent.grade.teacherFeedback, 'Tốt.');
  assert.deepEqual(refreshedStudent.grade.questionFeedback, {});
  const gradeUpdate = new FormData();
  gradeUpdate.append('questionScores', JSON.stringify({ q1: 1, q2: 0.1, q3: 1, q4: 1 }));
  gradeUpdate.append('questionFeedback', JSON.stringify({ q4: 'Trình bày rõ ràng.' }));
  gradeUpdate.append('teacherFeedback', 'Tốt.');
  gradeUpdate.append('deletedEvidenceIds', JSON.stringify([]));
  gradeUpdate.append('evidenceQuestionIds', 'q4');
  gradeUpdate.append(
    'evidenceFiles',
    new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]),
    'proof.png',
  );
  const updatedGrade = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherB,
    { method: 'PUT', body: gradeUpdate },
  );
  assert.equal(updatedGrade.status, 200);
  assert.equal(updatedGrade.body.grade.publishedAt, publication.body.publication.publishedAt);
  assert.deepEqual(updatedGrade.body.grade.questionFeedback, { q4: 'Trình bày rõ ràng.' });
  assert.equal(updatedGrade.body.grade.evidenceFiles.length, 1);
  const refreshedPublication = await request(
    `/teacher/exam-rooms/${room.id}/publish-grades`,
    ids.teacherB,
    { method: 'POST' },
  );
  assert.equal(refreshedPublication.status, 200);
  assert.equal(refreshedPublication.body.publication.publishedCount, 1);
  const [gradeEvidence] = updatedGrade.body.grade.evidenceFiles;
  assert.equal(gradeEvidence.questionId, 'q4');
  assert.equal(gradeEvidence.name, 'proof.png');
  const reviewedExamResults = await request('/student/exam-results', ids.studentB);
  assert.equal(reviewedExamResults.body.results[0].grade.evidenceFiles.length, 1);
  assert.equal(reviewedExamResults.body.results[0].grade.isRead, false);
  const studentGradeEvidence = await fetch(
    `${baseUrl}/student/exam-results/${started.body.session.id}/grade-files/${gradeEvidence.id}`,
    { headers: { Authorization: authHeader(ids.studentB) } },
  );
  assert.equal(studentGradeEvidence.status, 200);
  const otherStudentGradeEvidence = await request(
    `/student/exam-results/${started.body.session.id}/grade-files/${gradeEvidence.id}`,
    ids.studentA,
  );
  assert.equal(otherStudentGradeEvidence.status, 404);
  const gradeEvidenceResponse = await fetch(
    `${baseUrl}/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade-files/${gradeEvidence.id}`,
    { headers: { Authorization: authHeader(ids.teacherB) } },
  );
  assert.equal(gradeEvidenceResponse.status, 200);
  assert.equal(gradeEvidenceResponse.headers.get('content-type'), 'image/png');
  assert.deepEqual(
    Buffer.from(await gradeEvidenceResponse.arrayBuffer()),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  const otherTeacherEvidenceResponse = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade-files/${gradeEvidence.id}`,
    ids.teacherA,
  );
  assert.equal(otherTeacherEvidenceResponse.status, 404);
  const reloadedGrade = await request(`/teacher/exam-rooms/${room.id}/grading`, ids.teacherB);
  const reloadedStudent = reloadedGrade.body.students.find((student) => student.studentId === ids.studentB);
  assert.deepEqual(reloadedStudent.grade.questionFeedback, { q4: 'Trình bày rõ ràng.' });
  assert.equal(reloadedStudent.grade.evidenceFiles[0].id, gradeEvidence.id);
  const nonEssayEvidence = new FormData();
  nonEssayEvidence.append('questionScores', JSON.stringify({ q1: 1, q2: 0.1, q3: 1, q4: 1 }));
  nonEssayEvidence.append('questionFeedback', JSON.stringify({}));
  nonEssayEvidence.append('teacherFeedback', 'Tốt.');
  nonEssayEvidence.append('deletedEvidenceIds', JSON.stringify([]));
  nonEssayEvidence.append('evidenceQuestionIds', 'q1');
  nonEssayEvidence.append(
    'evidenceFiles',
    new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]),
    'not-essay.png',
  );
  const rejectedNonEssayEvidence = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherB,
    { method: 'PUT', body: nonEssayEvidence },
  );
  assert.equal(rejectedNonEssayEvidence.status, 400);
  const invalidQuestionFeedback = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherB,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questionScores: { q1: 1, q2: 0.1, q3: 1, q4: 1 },
        questionFeedback: { q1: 'Không thể ghi lời phê cho câu trắc nghiệm.' },
        teacherFeedback: '',
      }),
    },
  );
  assert.equal(invalidQuestionFeedback.status, 400);
  const removeGradeEvidence = new FormData();
  removeGradeEvidence.append('questionScores', JSON.stringify({ q1: 1, q2: 0.1, q3: 1, q4: 1 }));
  removeGradeEvidence.append('questionFeedback', JSON.stringify({ q4: 'Trình bày rõ ràng.' }));
  removeGradeEvidence.append('teacherFeedback', 'Tốt.');
  removeGradeEvidence.append('deletedEvidenceIds', JSON.stringify([gradeEvidence.id]));
  const gradeWithoutEvidence = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherB,
    { method: 'PUT', body: removeGradeEvidence },
  );
  assert.equal(gradeWithoutEvidence.status, 200);
  assert.deepEqual(gradeWithoutEvidence.body.grade.evidenceFiles, []);
  const invalidGrade = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherB,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questionScores: { q1: 2, q2: 0.1, q3: 1, q4: 1 },
        teacherFeedback: '',
      }),
    },
  );
  assert.equal(invalidGrade.status, 400);
  const otherTeacherGrade = await request(
    `/teacher/exam-rooms/${room.id}/sessions/${started.body.session.id}/grade`,
    ids.teacherA,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionScores: { q1: 1 }, teacherFeedback: '' }),
    },
  );
  assert.equal(otherTeacherGrade.status, 404);

  const forbiddenDelete = await request(`/teacher/exam-rooms/${room.id}`, ids.teacherA, { method: 'DELETE' });
  assert.equal(forbiddenDelete.status, 404);
  const deleted = await request(`/teacher/exam-rooms/${room.id}`, ids.teacherB, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal([...fixture.classTimetableEvents.values()].some((event) => event.source_exam_room_id === room.id), false);

  const secondRoomId = '40000000-0000-4000-8000-000000000002';
  const secondStartsAt = new Date(Date.parse(startsAt) + 25 * 60 * 60_000).toISOString();
  const secondSlot = getExamPeriodSlot(secondStartsAt);
  const existingTimetableEvent = {
    class_id: ids.classB,
    school_id: ids.schoolB,
    teacher_user_id: ids.teacherB,
    operation: 'override',
    has_exam: false,
    source_exam_room_id: null,
    source_exam_room_created_event: false,
    has_homework: true,
    homework_title: 'Bài tập đã có',
  };
  fixture.classTimetableEvents.set(
    `${ids.classB}:${secondSlot.eventDate}:${secondSlot.period}`,
    existingTimetableEvent,
  );
  const mergedRoom = await request('/teacher/exam-rooms', ids.teacherB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...room, id: secondRoomId, startsAt: secondStartsAt }),
  });
  assert.equal(mergedRoom.status, 201);
  const mergedEvent = fixture.classTimetableEvents.get(
    `${ids.classB}:${secondSlot.eventDate}:${secondSlot.period}`,
  );
  assert.equal(mergedEvent.source_exam_room_id, secondRoomId);
  assert.equal(mergedEvent.source_exam_room_created_event, false);
  assert.equal(mergedEvent.homework_title, 'Bài tập đã có');
  const deletedMergedRoom = await request(`/teacher/exam-rooms/${secondRoomId}`, ids.teacherB, { method: 'DELETE' });
  assert.equal(deletedMergedRoom.status, 200);
  assert.equal(mergedEvent.has_exam, false);
  assert.equal(mergedEvent.source_exam_room_id, null);
  assert.equal(mergedEvent.homework_title, 'Bài tập đã có');

  await request('/teacher/assessments/exam', ids.teacherB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...exam, id: 'draft-exam-1', status: 'draft' }),
  });
  const draftRoom = await request('/teacher/exam-rooms', ids.teacherB, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...room, examId: 'draft-exam-1' }),
  });
  assert.equal(draftRoom.status, 400);
  assert.equal(draftRoom.body.code, 'SCHOOL_EXAM_NOT_READY');
});
