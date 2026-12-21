const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const {
  assertMigrationStatements,
  crlfMigrationChecksum,
  migrationChecksum,
  migrationNames,
  preflightGenerationArtifactMapping,
  preflightSchoolManagement,
} = require('./migrate');

const migrationsDirectory = path.join(__dirname, '..', 'db', 'migrations');
const migrationFiles = fs.readdirSync(migrationsDirectory)
  .filter((file) => /^\d+_[a-z0-9_]+\.sql$/i.test(file))
  .sort();

test('all versioned migrations use only reviewed schema operations', () => {
  assert.ok(migrationFiles.length >= 4);
  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(migrationsDirectory, file), 'utf8');
    assert.doesNotThrow(() => assertMigrationStatements(sql, file));
    assert.match(migrationChecksum(sql), /^[a-f0-9]{64}$/);
  }
});

test('all versioned migrations are registered in application order', () => {
  assert.deepEqual(
    migrationNames,
    migrationFiles.map((file) => file.replace(/\.sql$/i, '')),
  );
});

test('migration allowlist rejects destructive table operations', () => {
  assert.throws(
    () => assertMigrationStatements('DROP TABLE users;', 'unsafe_test'),
    /outside the reviewed schema allowlist/,
  );
});

test('migration checksums are stable across Windows and Unix line endings', () => {
  const sql = 'ALTER TABLE users\n  ADD COLUMN avatar_url text;\n';
  const windowsSql = sql.replace(/\n/g, '\r\n');

  assert.equal(migrationChecksum(sql), migrationChecksum(windowsSql));
  assert.equal(crlfMigrationChecksum(sql), crlfMigrationChecksum(windowsSql));
  assert.notEqual(migrationChecksum(sql), crlfMigrationChecksum(sql));
});

test('migration 031 allows nonempty appeal reasons under the UI limit', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '031_exam_appeal_reason_length.sql'),
    'utf8',
  );
  assert.match(sql, /DROP CONSTRAINT exam_appeals_reason_check/i);
  assert.match(sql, /CHECK\s*\(length\(trim\(reason\)\)\s+BETWEEN\s+1\s+AND\s+2000\)/i);
});

test('migration 044 defaults existing and new resources to lesson and allows new resource kinds', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '044_learning_resource_types.sql'),
    'utf8',
  );
  assert.match(sql, /resource_type text NOT NULL DEFAULT 'lesson'/i);
  assert.match(sql, /ADD COLUMN resource_type text NOT NULL DEFAULT 'lesson'/i);
  assert.match(sql, /resource_type IN \('lesson', 'video', 'image', 'document', 'link', 'custom'\)/i);
});

test('migration 050 preserves existing class access while disabling AI for unverified resources', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '050_learning_resource_rights.sql'),
    'utf8',
  );
  assert.match(sql, /source_type text NOT NULL DEFAULT 'unknown'/i);
  assert.match(sql, /copyright_status text NOT NULL DEFAULT 'unknown'/i);
  assert.match(sql, /access_scope text NOT NULL DEFAULT 'class'/i);
  assert.match(sql, /ai_processing_allowed boolean NOT NULL DEFAULT false/i);
  assert.doesNotMatch(sql, /DROP\s+COLUMN|DELETE\s+FROM/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '050_learning_resource_rights'));
});

test('migration 051 assigns school-scoped student numbers and starts the 11A2 roster with Lê Văn An', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '051_student_numbers.sql'),
    'utf8',
  );
  assert.match(sql, /student_number_counter integer NOT NULL DEFAULT 0/i);
  assert.match(sql, /student_profiles_school_student_number_unique/i);
  assert.match(sql, /lower\(trim\(full_name\)\) = lower\('Lê Văn An'\)/i);
  assert.match(sql, /student_number = '91' \|\| lpad\(roster\.roster_order::text, 4, '0'\)/i);
  assert.match(sql, /SELECT school_id, student_user_id, roster_order\s+FROM ranked_students/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '051_student_numbers'));
});

test('migration 052 versions existing resources and files without deleting source data', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '052_learning_resource_versions.sql'),
    'utf8',
  );
  assert.match(sql, /class_learning_resource_versions_resource_version_key/i);
  assert.match(sql, /class_learning_resource_files_one_current_idx/i);
  assert.match(sql, /replaces_file_id uuid/i);
  assert.match(sql, /history_origin text NOT NULL DEFAULT 'migration_baseline'/i);
  assert.match(sql, /ON CONFLICT \(resource_id, version_no\) DO NOTHING/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b|\bDROP\s+TABLE\b/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '052_learning_resource_versions'));
});

test('migration 059 stores textbook metadata against an exact resource file version', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '059_learning_resource_textbook_metadata.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE class_learning_resource_textbook_metadata/i);
  assert.match(sql, /PRIMARY KEY \(resource_id, file_id\)/i);
  assert.match(sql, /FOREIGN KEY \(resource_id, file_id\)\s+REFERENCES class_learning_resource_files \(resource_id, id\)/i);
  assert.match(sql, /metadata jsonb NOT NULL/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b|\bDROP\s+TABLE\b/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '059_learning_resource_textbook_metadata'));
});

test('migration 060 stores bounded ready-state question revision snapshots', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '060_question_revision_history.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE content_question_revision_snapshots/i);
  assert.match(sql, /ready_version_no integer NOT NULL CHECK \(ready_version_no > 0\)/i);
  assert.match(sql, /UNIQUE \(item_id, ready_version_no\)/i);
  assert.match(sql, /question_payload jsonb NOT NULL/i);
  assert.match(sql, /REFERENCES content_revisions \(id, item_id, artifact_id, item_type\)/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b|\bDROP\s+TABLE\b/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '060_question_revision_history'));
});

test('migration 053 creates constrained provenance lineage and marks legacy data unknown', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '053_content_provenance.sql'),
    'utf8',
  );
  for (const table of [
    'content_provenance_artifacts',
    'content_items',
    'content_revisions',
    'content_revision_members',
    'content_revision_relations',
    'content_revision_sources',
    'content_generation_runs',
    'content_generation_attempts',
    'content_generation_outputs',
    'provenance_source_claims',
    'generation_source_resolutions',
    'generation_attempt_inputs',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE ${table}\\b`, 'i'));
  }
  assert.match(sql, /content_revisions_parent_same_item_fkey/i);
  assert.match(sql, /content_revision_members_question_revision_fkey/i);
  assert.match(sql, /generation_source_resolutions_attempt_run_fkey/i);
  assert.match(sql, /generation_attempt_inputs_resolution_attempt_fkey/i);
  assert.match(sql, /content_provenance_guard_lineage_relation/i);
  assert.match(sql, /content_provenance_guard_generation_output/i);
  assert.match(sql, /provider_request_started_at IS NULL OR manifest_hash IS NOT NULL/i);
  assert.match(sql, /parent revision number must remain lower than its children/i);
  assert.match(sql, /'unknown_legacy'/i);
  assert.match(sql, /content_provenance_remap_assessment_payload/i);
  assert.doesNotMatch(sql, /'content',\s*message\.content/i);
  assert.doesNotMatch(sql, /INSERT INTO content_generation_(runs|attempts|outputs)/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b|\bDROP\s+TABLE\b|ON DELETE CASCADE/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '053_content_provenance'));
});

test('migration 054 protects only content revisions from direct update and delete', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '054_content_revision_immutability.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE OR REPLACE FUNCTION content_provenance_reject_revision_mutation/i);
  assert.match(sql, /ERRCODE\s*=\s*'55000'/i);
  assert.match(sql, /DROP TRIGGER IF EXISTS content_revisions_immutable_guard ON content_revisions/i);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON content_revisions/i);
  assert.doesNotMatch(sql, /BEFORE INSERT|ON content_provenance_artifacts/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b|\bDROP\s+TABLE\b/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '054_content_revision_immutability'));
});

test('migration 055 binds generation outputs to run-owned artifacts without backfilling history', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '055_generation_run_artifacts.sql'),
    'utf8',
  );
  assert.match(sql, /ADD COLUMN provenance_artifact_id uuid/i);
  assert.match(sql, /FOREIGN KEY \(provenance_artifact_id, actor_user_id\)\s+REFERENCES content_provenance_artifacts \(id, owner_user_id\)/i);
  assert.match(sql, /UNIQUE INDEX content_generation_runs_provenance_artifact_idx/i);
  assert.match(sql, /FOREIGN KEY \(run_id, artifact_id\)\s+REFERENCES content_generation_runs \(id, provenance_artifact_id\)[\s\S]*NOT VALID/i);
  assert.match(sql, /content_generation_runs_provenance_target_guard/i);
  assert.match(sql, /content_generation_outputs_mapping_guard/i);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/i);
  assert.doesNotMatch(sql, /INSERT INTO content_generation_runs|UPDATE content_generation_runs\s+SET provenance_artifact_id/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '055_generation_run_artifacts'));
});

test('migration 056 stores replayable question payloads without changing legacy rows or adding TTL cleanup', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '056_question_generation_output_payload.sql'),
    'utf8',
  );
  assert.match(sql, /ADD COLUMN output_payload jsonb/i);
  assert.match(sql, /output_payload IS NULL\s+OR[\s\S]*jsonb_typeof\(output_payload\) = 'object'/i);
  assert.match(sql, /ADD COLUMN response_metadata jsonb/i);
  assert.match(sql, /ADD COLUMN request_hash text/i);
  assert.doesNotMatch(sql, /UPDATE content_generation_outputs|DELETE FROM|DROP TABLE|expires_at|interval/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '056_question_generation_output_payload'));
});

test('migration 055 preflight stops on inconsistent historical generation outputs', async () => {
  const client = {
    query: async () => ({ rows: [{ id: 'legacy-output-id' }] }),
  };
  await assert.rejects(
    preflightGenerationArtifactMapping(client),
    /existing generation outputs violate provenance ownership or lineage constraints/,
  );
});

test('migration 046 allows all detector labels and prevents persistent OTHER crops', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '046_all_object_detections.sql'),
    'utf8',
  );
  assert.match(sql, /classification IN \('PHONE', 'CALCULATOR', 'OTHER', 'UNCERTAIN'\)/i);
  assert.match(sql, /classification NOT IN \('CALCULATOR', 'OTHER'\)/i);
  assert.match(sql, /DROP COLUMN request_image/i);
  assert.match(sql, /coordinateSpace/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '046_all_object_detections'));
});

test('migration 047 records processing deadlines and indexes only active work', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '047_exam_object_check_processing_deadlines.sql'),
    'utf8',
  );
  assert.match(sql, /ADD COLUMN processing_started_at timestamptz/i);
  assert.match(sql, /ADD COLUMN processing_deadline_at timestamptz/i);
  assert.match(sql, /processing_deadline_at = created_at \+ interval '90 seconds'/i);
  assert.match(sql, /processing_status <> 'processing'\s+OR/i);
  assert.match(sql, /WHERE processing_status = 'processing'/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '047_exam_object_check_processing_deadlines'));
});

test('migration 048 adds an audited terminal state for teacher-ended exam sessions', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '048_teacher_exam_session_termination.sql'),
    'utf8',
  );
  assert.match(sql, /'submitted', 'terminated'/i);
  assert.match(sql, /terminated_at timestamptz/i);
  assert.match(sql, /terminated_by uuid REFERENCES users\(id\)/i);
  assert.match(sql, /termination_reason = 'PHONE_REVIEW_REJECTED'/i);
  assert.match(sql, /status = 'terminated' AND terminated_at IS NOT NULL/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '048_teacher_exam_session_termination'));
});

test('migration 032 creates and seeds TBM history snapshots', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '032_student_term_grade_history.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE student_term_grade_history/i);
  assert.match(sql, /average numeric\(4, 2\) NOT NULL CHECK \(average BETWEEN 0 AND 10\)/i);
  assert.match(sql, /FROM student_term_grades\s+WHERE confirmed_average IS NOT NULL/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '032_student_term_grade_history'));
});

test('migration 033 stores metadata-only exam behavior logs', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '033_exam_logs.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE exam_logs/i);
  assert.match(sql, /event_type IN \('tab_hidden', 'face_missing', 'multiple_faces', 'speech_activity'\)/i);
  assert.match(sql, /duration_seconds numeric\(8, 3\) NOT NULL CHECK \(duration_seconds BETWEEN 0 AND 36000\)/i);
  assert.match(sql, /CREATE INDEX exam_logs_session_event_received_idx/i);
  assert.doesNotMatch(sql, /bytea|media|audio|video|image/i);
});

test('migration 041 preserves legacy snapshots and adds school-scoped year and subject relations', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '041_school_management.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE academic_years/i);
  assert.match(sql, /CREATE TABLE school_subjects/i);
  assert.match(sql, /UPDATE classes c\s+SET academic_year_id = ay\.id/i);
  assert.match(sql, /UPDATE class_memberships cm\s+SET academic_year_id = c\.academic_year_id/i);
  assert.match(sql, /DROP CONSTRAINT class_homeroom_assignments_pkey/i);
  assert.match(sql, /class_homeroom_assignments_one_active_per_class/i);
  assert.doesNotMatch(sql, /DROP TABLE|DROP COLUMN/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '041_school_management'));
});

test('migration 042 stores class learning resource chapter options', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '042_class_learning_resource_chapters.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE class_learning_resource_chapters/i);
  assert.match(sql, /class_id, school_id, academic_year, semester, subject, chapter/i);
  assert.match(sql, /lower\(trim\(chapter\)\)/i);
});

test('migration 043 stores editable lesson drafts and published editor content', () => {
  const sql = fs.readFileSync(
    path.join(migrationsDirectory, '043_teacher_lesson_editor.sql'),
    'utf8',
  );
  assert.match(sql, /ADD COLUMN editor_document jsonb/i);
  assert.match(sql, /CREATE TABLE teacher_lesson_drafts/i);
  assert.match(sql, /CREATE TABLE teacher_lesson_draft_assets/i);
  assert.match(sql, /CREATE TABLE class_learning_resource_assets/i);
  assert.doesNotThrow(() => assertMigrationStatements(sql, '043_teacher_lesson_editor'));
});

test('migration 041 preflight accepts complete legacy data without writing', async () => {
  const queries = [];
  const conflicts = await preflightSchoolManagement({
    async query(sql) {
      queries.push(sql);
      return { rows: [{ count: 0 }] };
    },
  });

  assert.deepEqual(conflicts, {
    classesWithBlankAcademicYear: 0,
    academicYearLabelsNeedingManualReview: 0,
    academicYearLabelsTooLong: 0,
    subjectRowsWithBlankName: 0,
    subjectLabelsTooLong: 0,
    subjectLabelsNeedingManualReview: 0,
    duplicateClassNamesByYear: 0,
    studentsInMultipleActiveClassesPerYear: 0,
    duplicateActiveSubjectAssignments: 0,
  });
  assert.equal(queries.length, 9);
  assert.ok(queries.every((sql) => /^\s*SELECT\b/i.test(sql)));
});

test('migration 041 preflight rejects incomplete or ambiguous legacy labels before DDL', async (t) => {
  const cases = [
    ['blank academic year', 'classesWithBlankAcademicYear', /FROM classes\s+WHERE academic_year IS NULL/i],
    [
      'ambiguous academic-year labels',
      'academicYearLabelsNeedingManualReview',
      /count\(DISTINCT regexp_replace\(academic_year/i,
    ],
    [
      'academic-year label too long',
      'academicYearLabelsTooLong',
      /length\(regexp_replace\(academic_year/i,
    ],
    ['blank subject', 'subjectRowsWithBlankName', /subject IS NULL OR subject !~ '\[\^\[:space:\]\]'/i],
    [
      'subject label too long',
      'subjectLabelsTooLong',
      /length\(regexp_replace\(subject/i,
    ],
    [
      'ambiguous subject labels',
      'subjectLabelsNeedingManualReview',
      /count\(DISTINCT regexp_replace\(subject/i,
    ],
    ['duplicate normalized class code', 'duplicateClassNamesByYear', /upper\(regexp_replace\(trim\(code\)/i],
    ['multiple active classes per student and year', 'studentsInMultipleActiveClassesPerYear', /FROM class_memberships cm/i],
    [
      'duplicate active subject assignments',
      'duplicateActiveSubjectAssignments',
      /GROUP BY class_id,?\s*school_id,\s*lower\(regexp_replace\(subject/i,
    ],
  ];

  for (const [label, conflictKey, queryPattern] of cases) {
    await t.test(label, async () => {
      const queries = [];
      await assert.rejects(
        preflightSchoolManagement({
          async query(sql) {
            queries.push(sql);
            return { rows: [{ count: queryPattern.test(sql) ? 1 : 0 }] };
          },
        }),
        (error) => error.message.includes(`"${conflictKey}":1`),
      );
      assert.equal(queries.length, 9);
      assert.ok(queries.every((sql) => /^\s*SELECT\b/i.test(sql)));
    });
  }
});
