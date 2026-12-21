const argon2 = require('argon2');

const FIXTURE = Object.freeze({
  school: 'e4000000-0000-4000-8000-000000000001',
  academicYear: 'e4000000-0000-4000-8000-000000000002',
  teacher: 'e4000000-0000-4000-8000-000000000011',
  student: 'e4000000-0000-4000-8000-000000000012',
  admin: 'e4000000-0000-4000-8000-000000000013',
  teacherMembership: 'e4000000-0000-4000-8000-000000000021',
  studentMembership: 'e4000000-0000-4000-8000-000000000022',
  adminMembership: 'e4000000-0000-4000-8000-000000000023',
  class: 'e4000000-0000-4000-8000-000000000031',
  subject: 'e4000000-0000-4000-8000-000000000041',
  assignment: 'e4000000-0000-4000-8000-000000000051',
  resource: 'e4000000-0000-4000-8000-000000000061',
  lessonDraft: 'e4000000-0000-4000-8000-000000000062',
  assessment: 'e4000000-0000-4000-8000-000000000063',
  conversation: 'e4000000-0000-4000-8000-000000000064',
  chatMessage: 'e4000000-0000-4000-8000-000000000065',
});

async function seedSyntheticLegacyFixture(client) {
  const password = process.env.EDUFLOW_E2E_PASSWORD;
  if (typeof password !== 'string' || password.length < 24) {
    throw new Error('EDUFLOW_E2E_PASSWORD must be a temporary test-only password of at least 24 characters.');
  }
  const existing = await client.query(`
    SELECT
      (SELECT count(*) FROM users)::int AS users,
      (SELECT count(*) FROM class_learning_resources)::int AS resources,
      (SELECT count(*) FROM teacher_lesson_drafts)::int AS drafts,
      (SELECT count(*) FROM teacher_assessments)::int AS assessments,
      (SELECT count(*) FROM ai_chat_conversations)::int AS conversations
  `);
  if (Object.values(existing.rows[0]).some((count) => count !== 0)) {
    throw new Error('Synthetic legacy fixture requires an empty application schema.');
  }

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  await client.query('BEGIN');
  try {
    await client.query(
      'INSERT INTO schools (id, name) VALUES ($1, $2)',
      [FIXTURE.school, 'Stage 4E Synthetic Test School'],
    );
    await client.query(
      `INSERT INTO users (id, email, full_name, password_hash, role, admin_scope, profile_completed_at)
       VALUES
         ($1, 'stage4e-teacher@eduflow.invalid', 'Synthetic Teacher', $4, 'lecturer', NULL, now()),
         ($2, 'stage4e-student@eduflow.invalid', 'Synthetic Student', $4, 'student', NULL, now()),
         ($3, 'stage4e-admin@eduflow.invalid', 'Synthetic Admin', $4, 'admin', 'school', now())`,
      [FIXTURE.teacher, FIXTURE.student, FIXTURE.admin, passwordHash],
    );
    await client.query(
      `INSERT INTO school_memberships (id, user_id, school_id, role)
       VALUES
         ($1, $4, $7, 'lecturer'),
         ($2, $5, $7, 'student'),
         ($3, $6, $7, 'admin')`,
      [
        FIXTURE.teacherMembership,
        FIXTURE.studentMembership,
        FIXTURE.adminMembership,
        FIXTURE.teacher,
        FIXTURE.student,
        FIXTURE.admin,
        FIXTURE.school,
      ],
    );
    await client.query(
      `INSERT INTO teacher_profiles (user_id, membership_id, school_id)
       VALUES ($1, $2, $3)`,
      [FIXTURE.teacher, FIXTURE.teacherMembership, FIXTURE.school],
    );
    await client.query(
      `INSERT INTO student_profiles (user_id, membership_id, school_id, student_number)
       VALUES ($1, $2, $3, $4)`,
      [FIXTURE.student, FIXTURE.studentMembership, FIXTURE.school, 'E2E-001'],
    );
    await client.query(
      `INSERT INTO academic_years (id, school_id, name, status, is_current)
       VALUES ($1, $2, '2025-2026', 'active', true)`,
      [FIXTURE.academicYear, FIXTURE.school],
    );
    await client.query(
      `INSERT INTO school_subjects (id, school_id, name, code)
       VALUES ($1, $2, 'Science', 'SCI')`,
      [FIXTURE.subject, FIXTURE.school],
    );
    await client.query(
      `INSERT INTO classes (id, school_id, code, name, grade, academic_year, academic_year_id)
       VALUES ($1, $2, 'E2E-01', 'Synthetic Class', '6', '2025-2026', $3)`,
      [FIXTURE.class, FIXTURE.school, FIXTURE.academicYear],
    );
    await client.query(
      `INSERT INTO class_subjects (class_id, school_id, subject, school_subject_id)
       VALUES ($1, $2, 'Science', $3)`,
      [FIXTURE.class, FIXTURE.school, FIXTURE.subject],
    );
    await client.query(
      `INSERT INTO class_memberships (id, class_id, student_user_id, school_id, academic_year_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        'e4000000-0000-4000-8000-000000000024',
        FIXTURE.class,
        FIXTURE.student,
        FIXTURE.school,
        FIXTURE.academicYear,
      ],
    );
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, assigned_by, school_subject_id)
       VALUES ($1, $2, $3, $4, 'Science', $5, $6)`,
      [
        FIXTURE.assignment,
        FIXTURE.class,
        FIXTURE.teacher,
        FIXTURE.school,
        FIXTURE.admin,
        FIXTURE.subject,
      ],
    );
    await client.query(
      `INSERT INTO class_learning_resources
         (id, class_id, school_id, teacher_user_id, subject, academic_year, semester,
          chapter, lesson, title, content)
       VALUES ($1, $2, $3, $4, 'Science', '2025-2026', 'Kỳ 1',
               'Synthetic Chapter', 'Synthetic Lesson', 'Synthetic legacy resource',
               'Synthetic legacy learning text only.')`,
      [FIXTURE.resource, FIXTURE.class, FIXTURE.school, FIXTURE.teacher],
    );
    await client.query(
      `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
       VALUES ($1, $2, 'Synthetic legacy lesson draft', '{"type":"doc","content":[]}')`,
      [FIXTURE.lessonDraft, FIXTURE.teacher],
    );
    await client.query(
      `INSERT INTO teacher_assessments (id, teacher_user_id, school_id, kind, client_id, title, payload)
       VALUES ($1, $2, $3, 'assignment', 'stage4e-legacy-assessment',
               'Synthetic legacy assessment',
               '{"questions":[{"id":"legacy-question-1","type":"short_answer","prompt":"Synthetic question"}]}')`,
      [FIXTURE.assessment, FIXTURE.teacher, FIXTURE.school],
    );
    await client.query(
      `INSERT INTO ai_chat_conversations (id, user_id, user_role, title, subject)
       VALUES ($1, $2, 'lecturer', 'Synthetic legacy conversation', 'Science')`,
      [FIXTURE.conversation, FIXTURE.teacher],
    );
    await client.query(
      `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content, subject)
       VALUES ($1, $2, 'user', 'Synthetic legacy message.', 'Science')`,
      [FIXTURE.chatMessage, FIXTURE.conversation],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return {
    syntheticUsers: 3,
    legacyTargets: 5,
    ids: FIXTURE,
  };
}

module.exports = { FIXTURE, seedSyntheticLegacyFixture };
