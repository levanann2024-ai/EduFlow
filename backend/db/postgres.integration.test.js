const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { after, before, test } = require('node:test');
const Module = require('node:module');
const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const { applyMigrations, migrationNames } = require('../scripts/migrate');
const { createAdminSchoolService } = require('../services/admin-school.service');
const {
  createContentProvenanceService,
  hashContent,
  stableUuid,
} = require('../services/contentProvenance.service');

const rawTestDatabaseUrl = process.env.EDUFLOW_TEST_DATABASE_URL;
const databaseUrl = validateTestDatabaseUrl(rawTestDatabaseUrl);
const schemaName = `eduflow_test_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
let pool;
let schemaCreated = false;
let authService;
let previousJwtSecret;

function validateTestDatabaseUrl(value) {
  if (!value) return null;

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('EDUFLOW_TEST_DATABASE_URL must be a valid PostgreSQL URL.');
  }

  const databaseName = decodeURIComponent(parsed.pathname.slice(1));
  const explicitLocalProvenanceDatabase = databaseName === 'neondb'
     && process.env.EDUFLOW_ALLOW_LOCAL_PROVENANCE_TEST_DATABASE === '1';
  if (
    !['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)
    || (!/^eduflow_test(?:_[a-z0-9_]+)?$/i.test(databaseName)  && !explicitLocalProvenanceDatabase)
  ) {
    throw new Error('PostgreSQL integration tests require an allowlisted loopback test database.');
  }
  return value;
}

async function connectToSchema() {
  const client = await pool.connect();
  try {
    await client.query(`SET search_path TO "${schemaName}"`);
    return client;
  } catch (error) {
    client.release();
    throw error;
  }
}

async function insertSchool(client, status = 'active') {
  const id = randomUUID();
  await client.query(
    'INSERT INTO schools (id, name, status) VALUES ($1, $2, $3)',
    [id, `Test school ${id}`, status],
  );
  return id;
}

async function insertUser(client, role, adminScope = null, fullName = 'Integration Test') {
  const id = randomUUID();
  await client.query(
    `INSERT INTO users (id, email, full_name, password_hash, role, admin_scope, profile_completed_at)
     VALUES ($1, $2, $3, 'not-a-real-password-hash', $4, $5, now())`,
    [id, `${id}@example.invalid`, fullName, role, adminScope],
  );
  return id;
}

async function insertSchoolMembership(client, userId, schoolId, role, status = 'active') {
  const id = randomUUID();
  await client.query(
    `INSERT INTO school_memberships (id, user_id, school_id, role, status)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, userId, schoolId, role, status],
  );
  return id;
}

async function insertAcademicYear(client, schoolId, name = '2026-2027') {
  const existing = await client.query(
    `SELECT id FROM academic_years
      WHERE school_id = $1 AND lower(trim(name)) = lower(trim($2))`,
    [schoolId, name],
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const id = randomUUID();
  await client.query(
    `INSERT INTO academic_years (id, school_id, name, status)
     VALUES ($1, $2, $3, 'legacy')`,
    [id, schoolId, name],
  );
  return id;
}

async function insertSchoolSubject(client, schoolId, name) {
  const existing = await client.query(
    `SELECT id FROM school_subjects
      WHERE school_id = $1 AND lower(trim(name)) = lower(trim($2))`,
    [schoolId, name],
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const id = randomUUID();
  await client.query(
    'INSERT INTO school_subjects (id, school_id, name) VALUES ($1, $2, $3)',
    [id, schoolId, name],
  );
  return id;
}

async function insertClass(client, schoolId, { code, name, grade = '10', academicYear = '2026-2027' }) {
  const academicYearId = await insertAcademicYear(client, schoolId, academicYear);
  const classId = randomUUID();
  await client.query(
    `INSERT INTO classes
       (id, school_id, code, name, grade, academic_year, academic_year_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [classId, schoolId, code, name, grade, academicYear, academicYearId],
  );
  return { classId, academicYearId };
}

async function makeClassAndStudent(client) {
  const schoolId = await insertSchool(client);
  const studentId = await insertUser(client, 'student');
  const membershipId = await insertSchoolMembership(client, studentId, schoolId, 'student');
  await client.query(
    'INSERT INTO student_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
    [studentId, membershipId, schoolId],
  );
  const { classId, academicYearId } = await insertClass(client, schoolId, {
    code: 'TEST',
    name: 'Integration class',
  });
  return { schoolId, studentId, classId, academicYearId };
}

async function runConcurrentInserts(insertStatement, valuesA, valuesB) {
  const clients = await Promise.all([connectToSchema(), connectToSchema()]);
  try {
    await Promise.all(clients.map((client) => client.query('BEGIN')));
    const insert = async (client, values) => {
      try {
        await client.query(insertStatement, values);
        await client.query('COMMIT');
        return null;
      } catch (error) {
        await client.query('ROLLBACK');
        return error;
      }
    };
    return await Promise.all([
      insert(clients[0], valuesA),
      insert(clients[1], valuesB),
    ]);
  } finally {
    for (const client of clients) client.release();
  }
}

before(async () => {
  if (!databaseUrl) return;
  pool = new Pool({ connectionString: databaseUrl, max: 5, connectionTimeoutMillis: 3000 });
  const client = await pool.connect();
  try {
    await client.query(`CREATE SCHEMA "${schemaName}"`);
    schemaCreated = true;
    await applyMigrations(client, { schemaName, through: '001_auth_accounts' });
    await applyMigrations(client, { schemaName });
    assert.deepEqual(await applyMigrations(client, { schemaName }), []);
  } finally {
    client.release();
  }

  previousJwtSecret = process.env.AUTH_JWT_SECRET;
  process.env.AUTH_JWT_SECRET = crypto.randomBytes(32).toString('base64url');
  const poolModulePath = require.resolve('./pool');
  const poolModule = new Module(poolModulePath);
  poolModule.filename = poolModulePath;
  poolModule.loaded = true;
  poolModule.exports = {
    getPool: () => ({
      connect: async () => connectToSchema(),
      query: async (sql, values) => {
        const scopedClient = await connectToSchema();
        try {
          return await scopedClient.query(sql, values);
        } finally {
          scopedClient.release();
        }
      },
    }),
  };
  require.cache[poolModulePath] = poolModule;
  authService = require('../auth/service');
});

after(async () => {
  if (!databaseUrl || !pool) return;
  if (schemaCreated) {
    const client = await pool.connect();
    try {
      await client.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    } finally {
      client.release();
    }
  }
  await pool.end();
  if (previousJwtSecret === undefined) delete process.env.AUTH_JWT_SECRET;
  else process.env.AUTH_JWT_SECRET = previousJwtSecret;
});

test('PostgreSQL integration tests use an isolated schema and apply the repository migrations', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const tables = await client.query(
      `SELECT table_name
         FROM information_schema.tables
        WHERE table_schema = $1 AND table_type = 'BASE TABLE'`,
      [schemaName],
    );
    assert.ok(tables.rows.some(({ table_name }) => table_name === 'saved_items'));
    const migrationRows = await client.query(
      'SELECT count(*)::int AS count FROM eduflow_schema_migrations',
    );
    assert.equal(migrationRows.rows[0].count, migrationNames.length);
  } finally {
    client.release();
  }
});

test('migration 041 links legacy school data and preserves its snapshots', {
  skip: !databaseUrl,
}, async () => {
  const legacySchema = `eduflow_legacy_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
  const client = await pool.connect();
  let schemaCreated = false;
  try {
    await client.query(`CREATE SCHEMA "${legacySchema}"`);
    schemaCreated = true;
    await applyMigrations(client, { schemaName: legacySchema, through: '038_saved_items' });
    await client.query(`SET search_path TO "${legacySchema}"`);

    const schoolId = await insertSchool(client);
    const adminId = await insertUser(client, 'admin', 'system');
    const teacherId = await insertUser(client, 'lecturer');
    const studentId = await insertUser(client, 'student');
    const teacherMembershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    const studentMembershipId = await insertSchoolMembership(client, studentId, schoolId, 'student');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, teacherMembershipId, schoolId],
    );
    await client.query(
      'INSERT INTO student_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [studentId, studentMembershipId, schoolId],
    );

    const classId = randomUUID();
    const membershipId = randomUUID();
    const assignmentId = randomUUID();
    await client.query(
      `INSERT INTO classes (id, school_id, code, name, grade, academic_year)
       VALUES ($1, $2, 'LEGACY', 'Legacy class', '10', '2025-2026')`,
      [classId, schoolId],
    );
    await client.query(
      `INSERT INTO class_memberships (id, class_id, student_user_id, school_id)
       VALUES ($1, $2, $3, $4)`,
      [membershipId, classId, studentId, schoolId],
    );
    await client.query(
      'INSERT INTO class_subjects (class_id, school_id, subject) VALUES ($1, $2, $3)',
      [classId, schoolId, 'Hóa học'],
    );
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, assigned_by)
       VALUES ($1, $2, $3, $4, 'Hóa học', $5)`,
      [assignmentId, classId, teacherId, schoolId, adminId],
    );
    await client.query(
      `INSERT INTO class_homeroom_assignments
         (class_id, school_id, teacher_user_id, subject, assigned_by)
       VALUES ($1, $2, $3, 'Hóa học', $4)`,
      [classId, schoolId, teacherId, adminId],
    );

    await applyMigrations(client, { schemaName: legacySchema });

    const classroom = await client.query(
      `SELECT c.academic_year, ay.name AS linked_year, ay.status AS linked_year_status
         FROM classes c
         JOIN academic_years ay ON ay.id = c.academic_year_id AND ay.school_id = c.school_id
        WHERE c.id = $1`,
      [classId],
    );
    assert.deepEqual(classroom.rows[0], {
      academic_year: '2025-2026',
      linked_year: '2025-2026',
      linked_year_status: 'legacy',
    });

    const membership = await client.query(
      `SELECT cm.academic_year_id, c.academic_year_id AS class_year_id
         FROM class_memberships cm
         JOIN classes c ON c.id = cm.class_id AND c.school_id = cm.school_id
        WHERE cm.id = $1`,
      [membershipId],
    );
    assert.equal(membership.rows[0].academic_year_id, membership.rows[0].class_year_id);

    const subjectLink = await client.query(
      `SELECT cs.subject, ss.name, cs.school_subject_id
         FROM class_subjects cs
         JOIN school_subjects ss ON ss.id = cs.school_subject_id AND ss.school_id = cs.school_id
        WHERE cs.class_id = $1`,
      [classId],
    );
    assert.equal(subjectLink.rows[0].subject, 'Hóa học');
    assert.equal(subjectLink.rows[0].name, 'Hóa học');

    const assignmentLink = await client.query(
      `SELECT id, subject, school_subject_id
         FROM teacher_class_assignments
        WHERE id = $1`,
      [assignmentId],
    );
    assert.equal(assignmentLink.rows[0].subject, 'Hóa học');
    assert.equal(assignmentLink.rows[0].school_subject_id, subjectLink.rows[0].school_subject_id);

    await assert.rejects(
      client.query(
        `INSERT INTO classes (id, school_id, code, name, grade, academic_year)
         VALUES ($1, $2, 'NOYEAR', 'Unlinked class', '10', '2025-2026')`,
        [randomUUID(), schoolId],
      ),
      (error) => error.code === '23502',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO class_memberships (id, class_id, student_user_id, school_id)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), classId, studentId, schoolId],
      ),
      (error) => error.code === '23502',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO class_subjects (class_id, school_id, subject)
         VALUES ($1, $2, 'Unlinked subject')`,
        [classId, schoolId],
      ),
      (error) => error.code === '23502',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO teacher_class_assignments
           (id, class_id, teacher_user_id, school_id, subject, assigned_by)
         VALUES ($1, $2, $3, $4, 'Unlinked subject', $5)`,
        [randomUUID(), classId, teacherId, schoolId, adminId],
      ),
      (error) => error.code === '23502',
    );

    const homeroom = await client.query(
      `SELECT id, subject, ended_at
         FROM class_homeroom_assignments
        WHERE class_id = $1`,
      [classId],
    );
    assert.ok(homeroom.rows[0].id);
    assert.equal(homeroom.rows[0].subject, 'Hóa học');
    assert.equal(homeroom.rows[0].ended_at, null);

    const newHomeroomTeacherId = await insertUser(client, 'lecturer');
    const newHomeroomMembershipId = await insertSchoolMembership(
      client,
      newHomeroomTeacherId,
      schoolId,
      'lecturer',
    );
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [newHomeroomTeacherId, newHomeroomMembershipId, schoolId],
    );
    const { createAdminSchoolService } = require('../services/admin-school.service');
    const adminAuth = { userId: adminId, role: 'admin', adminScope: 'system', schoolIds: [] };
    const scopedPool = {
      async connect() {
        const scopedClient = await pool.connect();
        await scopedClient.query(`SET search_path TO "${legacySchema}"`);
        return scopedClient;
      },
    };
    const service = createAdminSchoolService(() => scopedPool);
    await service.setHomeroomTeacher(adminAuth, schoolId, classId, newHomeroomTeacherId);
    const homeroomHistory = await client.query(
      `SELECT teacher_user_id, subject, ended_at
         FROM class_homeroom_assignments
        WHERE class_id = $1
        ORDER BY created_at`,
      [classId],
    );
    assert.equal(homeroomHistory.rows.length, 2);
    assert.equal(homeroomHistory.rows[0].teacher_user_id, teacherId);
    assert.equal(homeroomHistory.rows[0].subject, 'Hóa học');
    assert.ok(homeroomHistory.rows[0].ended_at);
    assert.equal(homeroomHistory.rows[1].teacher_user_id, newHomeroomTeacherId);
    assert.equal(homeroomHistory.rows[1].subject, 'Sinh hoạt');
    assert.equal(homeroomHistory.rows[1].ended_at, null);

    const linkedYearId = membership.rows[0].class_year_id;
    const secondClassId = randomUUID();
    await client.query(
      `INSERT INTO classes
         (id, school_id, code, name, grade, academic_year, academic_year_id)
       VALUES ($1, $2, 'NEXT', 'Next class', '10', '2025-2026', $3)`,
      [secondClassId, schoolId, linkedYearId],
    );
    await client.query(
      `INSERT INTO student_term_grades
         (id, class_id, school_id, student_user_id, subject, academic_year, semester,
          regular_1, midterm, final, created_by, updated_by)
       VALUES ($1, $2, $3, $4, 'Hóa học', '2025-2026', 'Kỳ 1', 8, 9, 10, $5, $5)`,
      [randomUUID(), classId, schoolId, studentId, teacherId],
    );
    await service.changeStudentMembership(
      adminAuth,
      schoolId,
      secondClassId,
      studentId,
    );
    const movedMemberships = await client.query(
      `SELECT class_id, academic_year_id, status
         FROM class_memberships
        WHERE student_user_id = $1
        ORDER BY joined_at`,
      [studentId],
    );
    assert.equal(movedMemberships.rows.length, 2);
    assert.equal(movedMemberships.rows[0].class_id, classId);
    assert.equal(movedMemberships.rows[0].academic_year_id, linkedYearId);
    assert.equal(movedMemberships.rows[0].status, 'ended');
    assert.equal(movedMemberships.rows[1].class_id, secondClassId);
    assert.equal(movedMemberships.rows[1].academic_year_id, linkedYearId);
    assert.equal(movedMemberships.rows[1].status, 'active');
    const preservedGrade = await client.query(
      `SELECT count(*)::int AS count
         FROM student_term_grades
        WHERE class_id = $1 AND student_user_id = $2 AND subject = 'Hóa học'`,
      [classId, studentId],
    );
    assert.equal(preservedGrade.rows[0].count, 1);
  } finally {
    if (schemaCreated) {
      await client.query('SET search_path TO public');
      await client.query(`DROP SCHEMA "${legacySchema}" CASCADE`);
    }
    client.release();
  }
});

test('saved items persist per owner and import rolls back on PostgreSQL errors', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const a = { userId: await insertUser(client, 'student'), role: 'student' };
    const b = { userId: await insertUser(client, 'student'), role: 'student' };
    const service = require('../services/savedItems.service');
    const make = (id, title = 'Saved') => ({
      id, type: 'quiz', title, subject: 'Math', savedAt: '2026-01-02T03:04:05.000Z',
      topic: '', questionCount: 1, mode: 'practice', questions: [{
        id: 'q1', question: 'Question', options: ['a', 'b'], correctIndex: 0,
        explanation: '', difficulty: 'easy',
      }],
      data: { private: ['content'] },
    });
    await service.upsert(a, 'quiz', 'same', make('same', 'Current'));
    await service.upsert(b, 'quiz', 'same', make('same', 'Other'));
    await service.importItems(a, { items: [make('same', 'Legacy'), make('new')] });
    await service.importItems(a, { items: [make('same', 'Legacy'), make('new')] });
    assert.deepEqual((await service.list(a)).map((item) => item.title).sort(), ['Current', 'Saved']);
    assert.deepEqual((await service.list(b)).map((item) => item.title), ['Other']);
    await assert.rejects(service.remove(b, 'quiz', 'new'), { status: 404 });

    await client.query("ALTER TABLE saved_items ADD CONSTRAINT saved_items_test_failure CHECK (item_id <> 'fail')");
    try {
      await assert.rejects(service.importItems(a, { items: [make('rollback'), make('fail')] }));
      assert.equal((await service.list(a)).some((item) => item.id === 'rollback'), false);
    } finally {
      await client.query('ALTER TABLE saved_items DROP CONSTRAINT saved_items_test_failure');
    }
    await client.query('DELETE FROM users WHERE id = $1', [a.userId]);
    assert.equal((await client.query('SELECT count(*)::int AS count FROM saved_items WHERE user_id = $1', [a.userId])).rows[0].count, 0);
  } finally {
    client.release();
  }
});

test('teacher profiles store a validated gender value', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id, gender) VALUES ($1, $2, $3, $4)',
      [teacherId, membershipId, schoolId, 'female'],
    );
    const profile = await client.query(
      'SELECT gender FROM teacher_profiles WHERE user_id = $1',
      [teacherId],
    );
    assert.equal(profile.rows[0].gender, 'female');
    await assert.rejects(
      client.query("UPDATE teacher_profiles SET gender = 'invalid' WHERE user_id = $1", [teacherId]),
      { code: '23514' },
    );
  } finally {
    client.release();
  }
});

test('class membership rows preserve ended periods and allow one active rejoin', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const { classId, studentId, schoolId, academicYearId } = await makeClassAndStudent(client);
    await client.query(
      `INSERT INTO class_memberships
         (id, class_id, student_user_id, school_id, academic_year_id, status, ended_at)
       VALUES ($1, $2, $3, $4, $5, 'ended', now())`,
      [randomUUID(), classId, studentId, schoolId, academicYearId],
    );
    await client.query(
      `INSERT INTO class_memberships
         (id, class_id, student_user_id, school_id, academic_year_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), classId, studentId, schoolId, academicYearId],
    );
    const history = await client.query(
      `SELECT count(*)::int AS count
         FROM class_memberships
        WHERE class_id = $1 AND student_user_id = $2`,
      [classId, studentId],
    );
    assert.equal(history.rows[0].count, 2);
    await assert.rejects(
      client.query(
        `INSERT INTO class_memberships
           (id, class_id, student_user_id, school_id, academic_year_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), classId, studentId, schoolId, academicYearId],
      ),
      (error) => error.code === '23505',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO class_memberships
           (id, class_id, student_user_id, school_id, academic_year_id, status, ended_at)
           VALUES ($1, $2, $3, $4, $5, 'active', now())`,
        [randomUUID(), classId, studentId, schoolId, academicYearId],
      ),
      (error) => error.code === '23514',
    );
  } finally {
    client.release();
  }
});

test('concurrent class rejoin requests create at most one active period', {
  skip: !databaseUrl,
}, async () => {
  const setup = await connectToSchema();
  let ids;
  try {
    ids = await makeClassAndStudent(setup);
  } finally {
    setup.release();
  }
  const outcomes = await runConcurrentInserts(
    `INSERT INTO class_memberships
       (id, class_id, student_user_id, school_id, academic_year_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [randomUUID(), ids.classId, ids.studentId, ids.schoolId, ids.academicYearId],
    [randomUUID(), ids.classId, ids.studentId, ids.schoolId, ids.academicYearId],
  );
  assert.equal(outcomes.filter((error) => error === null).length, 1);
  assert.equal(outcomes.filter((error) => error?.code === '23505').length, 1);
});

test('teacher assignment history allows regrant and normalizes active subject uniqueness', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, membershipId, schoolId],
    );
    const assignedBy = await insertUser(client, 'admin', 'system');
    const { classId } = await insertClass(client, schoolId, {
      code: 'TCH',
      name: 'Teacher class',
    });
    const mathSubjectId = await insertSchoolSubject(client, schoolId, 'Math');
    await client.query(
      `INSERT INTO class_subjects (class_id, school_id, subject, school_subject_id)
       VALUES ($1, $2, 'Math', $3)`,
      [classId, schoolId, mathSubjectId],
    );
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by, revoked_at)
       VALUES ($1, $2, $3, $4, '  Math  ', $5, $6, now())`,
      [randomUUID(), classId, teacherId, schoolId, mathSubjectId, assignedBy],
    );
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by)
       VALUES ($1, $2, $3, $4, 'Math', $5, $6)`,
      [randomUUID(), classId, teacherId, schoolId, mathSubjectId, assignedBy],
    );
    await assert.rejects(
      client.query(
        `INSERT INTO teacher_class_assignments
           (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by)
         VALUES ($1, $2, $3, $4, ' math ', $5, $6)`,
        [randomUUID(), classId, teacherId, schoolId, mathSubjectId, assignedBy],
      ),
      (error) => error.code === '23505',
    );
    const history = await client.query(
      `SELECT count(*)::int AS count,
              count(*) FILTER (WHERE revoked_at IS NULL)::int AS active_count,
              count(*) FILTER (WHERE revoked_at IS NOT NULL)::int AS ended_count
         FROM teacher_class_assignments
        WHERE class_id = $1 AND teacher_user_id = $2`,
      [classId, teacherId],
    );
    assert.deepEqual(history.rows[0], { count: 2, active_count: 1, ended_count: 1 });
  } finally {
    client.release();
  }
});

test('gradebook and assignment submissions persist for the assigned chemistry teacher and five students', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer', null, 'Đức');
    const teacherMembershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, teacherMembershipId, schoolId],
    );
    const assignedBy = await insertUser(client, 'admin', 'system');
    const { classId, academicYearId } = await insertClass(client, schoolId, {
      code: '11A2',
      name: '11A2',
      grade: '11',
    });
    const chemistrySubjectId = await insertSchoolSubject(client, schoolId, 'Hóa học');
    const mathSubjectId = await insertSchoolSubject(client, schoolId, 'Toán học');
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by)
       VALUES ($1, $2, $3, $4, 'Hóa học', $5, $6)`,
      [randomUUID(), classId, teacherId, schoolId, chemistrySubjectId, assignedBy],
    );
    await client.query(
      `INSERT INTO class_subjects (class_id, school_id, subject, school_subject_id)
       VALUES ($1, $2, 'Hóa học', $3), ($1, $2, 'Toán học', $4)`,
      [classId, schoolId, chemistrySubjectId, mathSubjectId],
    );
    await client.query(
      `INSERT INTO class_homeroom_assignments
         (class_id, school_id, teacher_user_id, subject, assigned_by)
       VALUES ($1, $2, $3, 'Hóa học', $4)`,
      [classId, schoolId, teacherId, assignedBy],
    );

    const studentNames = ['Văn An', 'Chí Bằng', 'Tuấn Minh', 'Duy Phan', 'Trần Anh'];
    const studentIds = [];
    for (const fullName of studentNames) {
      const studentId = await insertUser(client, 'student', null, fullName);
      const membershipId = await insertSchoolMembership(client, studentId, schoolId, 'student');
      await client.query(
        'INSERT INTO student_profiles (user_id, membership_id, school_id, grade) VALUES ($1, $2, $3, $4)',
        [studentId, membershipId, schoolId, '11'],
      );
      await client.query(
        `INSERT INTO class_memberships
           (id, class_id, student_user_id, school_id, academic_year_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), classId, studentId, schoolId, academicYearId],
      );
      studentIds.push(studentId);
    }

    const classroomService = require('../services/school.service');
    const teacherAuth = { userId: teacherId, role: 'lecturer', schoolIds: [schoolId] };
    const input = {
      academicYear: '2026-2027',
      semester: 'Kỳ 1',
      subject: 'Hóa học',
    };
    const savedChapter = await classroomService.createClassLearningResourceChapter(
      teacherAuth,
      classId,
      { ...input, chapter: 'Chương đã lưu riêng' },
    );
    assert.equal(savedChapter.chapter, 'Chương đã lưu riêng');
    assert.deepEqual(
      await classroomService.listClassLearningResourceChapters(teacherAuth, classId, input),
      ['Chương đã lưu riêng'],
    );
    assert.deepEqual(
      await classroomService.createClassLearningResourceChapter(
        teacherAuth,
        classId,
        { ...input, chapter: '  Chương đã lưu riêng  ' },
      ),
      savedChapter,
    );
    await assert.rejects(
      classroomService.createClassLearningResourceChapter(
        { ...teacherAuth, role: 'student' },
        classId,
        { ...input, chapter: 'Không được phép' },
      ),
      (error) => error.status === 403,
    );
    const firstSavedAverage = await classroomService.saveStudentGrades(teacherAuth, classId, studentIds[0], {
      ...input,
      regular: [8, 9, null, null],
      midterm: 8.5,
      final: null,
    });
    assert.equal(firstSavedAverage, 8.5);
    const firstGradebook = await classroomService.getClassGradebook(teacherAuth, classId, input);
    assert.deepEqual(
      firstGradebook.find((student) => student.id === studentIds[0]).averageHistory.map((item) => item.average),
      [8.5],
    );
    await client.query(
      `INSERT INTO student_term_grades
         (id, class_id, school_id, student_user_id, subject, academic_year, semester,
          regular_1, midterm, final, created_by, updated_by)
       VALUES ($1, $2, $3, $4, 'Toán học', $5, $6, 10, 10, 10, $7, $7)`,
      [randomUUID(), classId, schoolId, studentIds[0], input.academicYear, input.semester, teacherId],
    );
    const homeroomSummary = await classroomService.getHomeroomClassGradeSummary(
      teacherAuth,
      classId,
      { academicYear: input.academicYear, semester: input.semester },
    );
    assert.equal(homeroomSummary.homeroomSubject, 'Hóa học');
    assert.deepEqual(homeroomSummary.subjects, ['Hóa học', 'Toán học']);
    const firstStudentSummary = homeroomSummary.students.find((student) => student.id === studentIds[0]);
    const secondStudentSummary = homeroomSummary.students.find((student) => student.id === studentIds[1]);
    assert.equal(firstStudentSummary.averages['Hóa học'], 8.5);
    assert.equal(firstStudentSummary.averages['Toán học'], 10);
    assert.equal(secondStudentSummary.averages['Toán học'], null);
    const batchResult = await classroomService.saveClassGradebook(teacherAuth, classId, {
      ...input,
      entries: [{
        studentId: studentIds[0],
        regular: [10, 9, 8, 1],
        midterm: 9,
        final: 10,
      }],
    });
    const updatedAverage = batchResult[0].average;
    assert.equal(updatedAverage, 8.44);
    const gradebookWithUpdatedAverage = await classroomService.getClassGradebook(teacherAuth, classId, input);
    assert.equal(
      gradebookWithUpdatedAverage.find((student) => student.id === studentIds[0]).confirmedAverage,
      8.44,
    );
    assert.equal(
      gradebookWithUpdatedAverage.find((student) => student.id === studentIds[0]).previousConfirmedAverage,
      8.5,
    );
    assert.deepEqual(
      gradebookWithUpdatedAverage.find((student) => student.id === studentIds[0]).averageHistory.map((item) => item.average),
      [8.5, 8.44],
    );
    const summaryWithUpdatedAverage = await classroomService.getHomeroomClassGradeSummary(
      teacherAuth,
      classId,
      { academicYear: input.academicYear, semester: input.semester },
    );
    assert.equal(
      summaryWithUpdatedAverage.students.find((student) => student.id === studentIds[0]).averages['Hóa học'],
      8.44,
    );
    await classroomService.saveStudentGrades(teacherAuth, classId, studentIds[0], {
      ...input,
      regular: [10, 9, 8, 1],
      midterm: 9,
      final: 10,
    });
    const gradebookAfterUnchangedSave = await classroomService.getClassGradebook(teacherAuth, classId, input);
    assert.deepEqual(
      gradebookAfterUnchangedSave.find((student) => student.id === studentIds[0]).averageHistory.map((item) => item.average),
      [8.5, 8.44],
    );
    await assert.rejects(
      classroomService.saveClassGradebook(teacherAuth, classId, {
        ...input,
        entries: [
          { studentId: studentIds[0], regular: [7, 7, null, null], midterm: null, final: null },
          { studentId: randomUUID(), regular: [6, 6, null, null], midterm: null, final: null },
        ],
      }),
      (error) => error.code === 'SCHOOL_STUDENT_NOT_FOUND',
    );
    const gradebookAfterRejectedBatch = await classroomService.getClassGradebook(teacherAuth, classId, input);
    const unchangedAfterRejectedBatch = gradebookAfterRejectedBatch.find((student) => student.id === studentIds[0]);
    assert.equal(unchangedAfterRejectedBatch.confirmedAverage, 8.44);
    assert.equal(unchangedAfterRejectedBatch.previousConfirmedAverage, 8.44);
    assert.ok((await classroomService.listClasses(teacherAuth)).some((item) => item.id === classId  && item.is_homeroom));
    const otherTeacherId = await insertUser(client, 'lecturer');
    const otherTeacherMembershipId = await insertSchoolMembership(client, otherTeacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [otherTeacherId, otherTeacherMembershipId, schoolId],
    );
    const otherTeacherAuth = { userId: otherTeacherId, role: 'lecturer', schoolIds: [schoolId] };
    await assert.rejects(
      classroomService.getHomeroomClassGradeSummary(
        otherTeacherAuth,
        classId,
        { academicYear: input.academicYear, semester: input.semester },
      ),
      (error) => error.code === 'SCHOOL_HOMEROOM_CLASS_NOT_FOUND',
    );
    const assignment = await classroomService.createClassAssignment(teacherAuth, classId, {
      ...input,
      chapter: 'Chương 1',
      lesson: 'Bài 1',
      title: 'Bài tập cấu tạo nguyên tử',
      description: Array.from({ length: 10 }, (_, index) => (
        `Câu ${index + 1} - Câu hỏi tự luận (3 điểm)\nNội dung câu hỏi ${index + 1}.`
      )).join('\n\n') + '\n\nLời nhắn của giáo viên:\nCâu 11 không phải câu hỏi.',
      dueAt: '2030-10-25T23:59:00.000Z',
    });
    const resource = await classroomService.createClassLearningResource(teacherAuth, classId, {
      ...input,
      chapter: 'Chương 1',
      lesson: 'Bài 1',
      period: 'Tiết 1',
      title: 'Cấu tạo nguyên tử - ghi chú bổ trợ\n',
      resourceType: 'video',
      content: 'Nội dung ôn tập do giáo viên biên soạn.',
      note: '',
    });
    assert.equal(resource.resource_type, 'video');
    assert.equal((await classroomService.listClassLearningResources(teacherAuth, classId))[0].id, resource.id);
    const linkedResource = await classroomService.createClassLearningResource(teacherAuth, classId, {
      ...input,
      chapter: 'Chương 1',
      lesson: 'Bài 3',
      title: 'Video tham khảo',
      resourceType: 'link',
      linkUrl: 'https://example.com/lesson',
      content: '',
      note: '',
    });
    assert.equal(linkedResource.resource_type, 'link');
    assert.equal(linkedResource.link_url, 'https://example.com/lesson');
    const chapterLevelResource = await classroomService.createClassLearningResource(teacherAuth, classId, {
      ...input,
      chapter: 'Chương 1',
      lesson: '__eduflow_chapter_level__',
      period: null,
      title: 'Mục lục và kiến thức trọng tâm',
      content: 'Các nội dung chính của chương.',
      note: '',
    });
    const listedChapterLevelResource = (await classroomService.listClassLearningResources(teacherAuth, classId))
      .find((item) => item.id === chapterLevelResource.id);
    assert.equal(listedChapterLevelResource.lesson, '__eduflow_chapter_level__');
    const uploadedResource = await classroomService.createClassLearningResourceFile(teacherAuth, classId, {
      ...input,
      chapter: 'Chương 1',
      lesson: 'Bài 1',
      title: 'Ảnh minh họa phản ứng',
      note: '',
    }, {
      originalname: 'minh-hoa.png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xZ8AAAAASUVORK5CYII=', 'base64'),
    });
    const replacementFile = Buffer.from('%PDF-1.4 updated lesson');
    await classroomService.updateClassLearningResource(teacherAuth, classId, uploadedResource.id, {
      ...input,
      chapter: 'Chương 1',
      lesson: 'Bài 1',
      title: 'Ảnh minh họa phản ứng đã chỉnh sửa',
      content: '',
      note: 'Đã cập nhật bài giảng.',
      fileName: 'updated-minh-hoa.pdf',
    }, {
      originalname: 'replacement.pdf',
      buffer: replacementFile,
    });
    const updatedUploadedResource = (await classroomService.listClassLearningResources(teacherAuth, classId))
      .find((item) => item.id === uploadedResource.id);
    assert.ok(updatedUploadedResource);
    const currentFile = updatedUploadedResource.files[0];
    assert.ok(currentFile);
    assert.notEqual(currentFile.id, uploadedResource.file.id);
    const uploadedFile = await classroomService.getClassLearningResourceFile(
      teacherAuth,
      uploadedResource.id,
      currentFile.id,
    );
    assert.equal(uploadedFile.name, 'updated-minh-hoa.pdf');
    assert.equal(uploadedFile.mediaType, 'application/pdf');
    assert.deepEqual(uploadedFile.content, replacementFile);
    const gradebook = await classroomService.getClassGradebook(teacherAuth, classId, input);
    assert.deepEqual(
      gradebook.map((student) => student.fullName).sort(),
      [...studentNames].sort(),
    );
    const firstGradebookStudent = gradebook.find((student) => student.id === studentIds[0]);
    assert.ok(firstGradebookStudent);
    assert.deepEqual(firstGradebookStudent.grades.regular, [10, 9, 8, 1]);
    assert.equal(firstGradebookStudent.assignments.total, 1);
    assert.equal(firstGradebookStudent.assignments.submitted, 0);
    assert.equal(firstGradebookStudent.assignments.overdueMissing, 0);

    const firstStudentAuth = { userId: studentIds[0], role: 'student', schoolIds: [schoolId] };
    const studentClasses = await classroomService.listClasses(firstStudentAuth);
    assert.deepEqual(
      studentClasses[0].subjects.map(({ subject }) => subject).sort(),
      ['Hóa học', 'Toán học'],
    );
    assert.equal(
      studentClasses[0].subjects.find(({ subject }) => subject === 'Hóa học').teacherName,
      'Đức',
    );
    const lessonDraft = await classroomService.createTeacherLessonDraft(teacherAuth, {
      title: 'Bài giảng có định dạng',
      editorDocument: {
        type: 'doc',
        content: [{
          type: 'paragraph',
          content: [{
            type: 'text',
            text: 'Nội dung gốc',
            marks: [{
              type: 'textStyle',
              attrs: {
                color: 'rgb(38, 99, 235)',
                backgroundColor: 'rgba(219, 234, 254, 0.5)',
                fontSize: null,
                fontFamily: null,
              },
            }],
          }],
        }],
      },
    });
    const draftImage = await classroomService.createTeacherLessonDraftAsset(teacherAuth, lessonDraft.id, {
      originalname: 'minh-hoa-editor.png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xZ8AAAAASUVORK5CYII=',
        'base64',
      ),
    });
    const richDocument = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{
            type: 'text',
            text: 'I. Khái niệm',
            marks: [{ type: 'textStyle', attrs: { fontSize: '28px' } }],
          }],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Công thức: ',
              marks: [{ type: 'textStyle', attrs: { fontSize: '16px' } }],
            },
            { type: 'inlineMath', attrs: { latex: 'x^2 + 1' } },
            {
              type: 'text',
              text: ' và ',
              marks: [{ type: 'textStyle', attrs: { fontSize: '1.25rem' } }],
            },
            { type: 'inlineMath', attrs: { latex: '\\frac{a}{b}' } },
          ],
        },
        {
          type: 'table',
          content: [{
            type: 'tableRow',
            content: [
              {
                type: 'tableHeader',
                content: [{
                  type: 'paragraph',
                  content: [{
                    type: 'text',
                    text: 'Đại lượng',
                    marks: [{ type: 'textStyle', attrs: { fontSize: '14px' } }],
                  }],
                }],
              },
              {
                type: 'tableCell',
                content: [{
                  type: 'paragraph',
                  content: [{
                    type: 'text',
                    text: 'Giá trị',
                    marks: [{ type: 'textStyle', attrs: { fontSize: '32px' } }],
                  }],
                }],
              },
            ],
          }],
        },
        {
          type: 'image',
          attrs: {
            src: `/api/teacher/lesson-drafts/${lessonDraft.id}/assets/${draftImage.id}`,
            alt: 'Hình minh họa',
            width: 640,
            align: 'center',
            caption: 'Hình 1',
          },
        },
      ],
    };
    await classroomService.updateTeacherLessonDraft(teacherAuth, lessonDraft.id, {
      title: lessonDraft.title,
      editorDocument: richDocument,
    });
    assert.deepEqual(
      (await classroomService.getTeacherLessonDraft(teacherAuth, lessonDraft.id)).editor_document,
      richDocument,
    );
    const richResource = await classroomService.createClassLearningResource(teacherAuth, classId, {
      ...input,
      chapter: 'Chương 1',
      lesson: 'Bài 2',
      period: null,
      title: 'Bài giảng có định dạng',
      content: '',
      note: '',
      editorDraftId: lessonDraft.id,
    });
    assert.equal(richResource.editor_document.content[0].type, 'heading');
    const publishedImageSource = richResource.editor_document.content[3].attrs.src;
    assert.match(publishedImageSource, new RegExp(`^/api/resources/${richResource.id}/assets/`));
    const studentRichResource = (await classroomService.listStudentLearningResources(firstStudentAuth))
      .find((resource) => resource.id === richResource.id);
    assert.deepEqual(studentRichResource.editorDocument, richResource.editor_document);
    assert.deepEqual(
      studentRichResource.editorDocument.content[1].content
        .filter((node) => node.type === 'inlineMath')
        .map((node) => node.attrs.latex),
      ['x^2 + 1', '\\frac{a}{b}'],
    );
    assert.deepEqual(
      studentRichResource.editorDocument.content[1].content
        .filter((node) => node.type === 'text')
        .map((node) => node.marks?.find((mark) => mark.type === 'textStyle')?.attrs.fontSize),
      ['16px', '1.25rem'],
    );
    const publishedImageId = publishedImageSource.split('/').pop();
    const studentImage = await classroomService.getClassLearningResourceAsset(
      firstStudentAuth,
      richResource.id,
      publishedImageId,
    );
    assert.equal(studentImage.media_type, 'image/png');
    assert.deepEqual(studentImage.content, Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xZ8AAAAASUVORK5CYII=',
      'base64',
    ));
    const editedAsset = await classroomService.createClassLearningResourceAsset(
      teacherAuth,
      classId,
      richResource.id,
      {
        originalname: 'hinh-bo-sung.png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xZ8AAAAASUVORK5CYII=',
          'base64',
        ),
      },
    );
    const editedDocument = JSON.parse(JSON.stringify(richResource.editor_document));
    editedDocument.content[0].content[0].text = 'I. Khái niệm đã chỉnh sửa';
    editedDocument.content.push({
      type: 'image',
      attrs: {
        src: `/api/resources/${richResource.id}/assets/${editedAsset.id}`,
        alt: 'Hình bổ sung',
        width: null,
        align: 'center',
        caption: '',
      },
    });
    const updatedRichResource = await classroomService.updateClassLearningResource(
      teacherAuth,
      classId,
      richResource.id,
      {
        ...input,
        chapter: 'Chương 1',
        lesson: 'Bài 2',
        period: null,
        title: richResource.title,
        content: '',
        note: '',
        editorDocument: editedDocument,
      },
    );
    assert.deepEqual(updatedRichResource.editor_document, editedDocument);
    const updatedStudentResource = (await classroomService.listStudentLearningResources(firstStudentAuth))
      .find((resource) => resource.id === richResource.id);
    assert.deepEqual(updatedStudentResource.editorDocument, editedDocument);
    const studentEditedImage = await classroomService.getClassLearningResourceAsset(
      firstStudentAuth,
      richResource.id,
      editedAsset.id,
    );
    assert.deepEqual(studentEditedImage.content, Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xZ8AAAAASUVORK5CYII=',
      'base64',
    ));
    await assert.rejects(
      classroomService.listClassAssignmentSubmissions(firstStudentAuth, classId, assignment.id),
      (error) => error.status === 404,
    );
    await assert.rejects(
      classroomService.saveClassAssignmentGrade(firstStudentAuth, classId, assignment.id, studentIds[0], {
        score: 8,
        teacherFeedback: 'Không được phép chấm.',
      }),
      (error) => error.status === 404,
    );
    await assert.rejects(
      classroomService.updateClassLearningResource(firstStudentAuth, classId, uploadedResource.id, {
        ...input,
        chapter: 'Chương 1',
        lesson: 'Bài 1',
        title: 'Không được phép sửa',
        content: '',
        note: '',
      }),
      (error) => error.status === 403,
    );
    const listedAssignments = await classroomService.listStudentAssignments(firstStudentAuth);
    assert.equal(listedAssignments.length, 1);
    assert.equal(listedAssignments[0].id, assignment.id);
    const studentResources = await classroomService.listStudentLearningResources(firstStudentAuth);
    assert.equal(studentResources.length, 5);
    assert.ok(studentResources.some((item) => item.id === resource.id  && item.teacherName === 'Đức'));
    assert.ok(studentResources.some((item) => item.id === uploadedResource.id
       && item.title === 'Ảnh minh họa phản ứng đã chỉnh sửa'
       && item.files[0].name === 'updated-minh-hoa.pdf'));
    const studentFile = await classroomService.getClassLearningResourceFile(
      firstStudentAuth,
      uploadedResource.id,
      currentFile.id,
    );
    assert.equal(studentFile.mediaType, 'application/pdf');
    const submissionImage = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xZ8AAAAASUVORK5CYII=',
      'base64',
    );
    await classroomService.submitClassAssignment(firstStudentAuth, assignment.id, 'Bài làm của Văn An.', [{
      originalname: 'bai-lam.png',
      buffer: submissionImage,
    }]);
    const assignmentSubmissions = await classroomService.listClassAssignmentSubmissions(
      teacherAuth,
      classId,
      assignment.id,
    );
    assert.equal(assignmentSubmissions.submissions.length, studentNames.length);
    assert.equal(assignmentSubmissions.submissions.find((submission) => submission.studentId === studentIds[0]).responseText, 'Bài làm của Văn An.');
    const submittedFiles = assignmentSubmissions.submissions.find((submission) => submission.studentId === studentIds[0]).files;
    assert.equal(submittedFiles.length, 1);
    assert.equal(submittedFiles[0].name, 'bai-lam.png');
    const studentSubmissionFile = await classroomService.getClassAssignmentSubmissionFile(
      firstStudentAuth,
      assignment.id,
      studentIds[0],
      submittedFiles[0].id,
    );
    assert.equal(studentSubmissionFile.mediaType, 'image/png');
    assert.deepEqual(studentSubmissionFile.content, submissionImage);
    const submittedAssignmentForStudent = (await classroomService.listStudentAssignments(firstStudentAuth))[0];
    assert.equal(submittedAssignmentForStudent.files.length, 1);
    assert.equal(submittedAssignmentForStudent.files[0].id, submittedFiles[0].id);
    const teacherSubmissionFile = await classroomService.getClassAssignmentSubmissionFile(
      teacherAuth,
      assignment.id,
      studentIds[0],
      submittedFiles[0].id,
    );
    assert.deepEqual(teacherSubmissionFile.content, submissionImage);
    await assert.rejects(
      classroomService.getClassAssignmentSubmissionFile(
        otherTeacherAuth,
        assignment.id,
        studentIds[0],
        submittedFiles[0].id,
      ),
      (error) => error.status === 404,
    );
    assert.ok(assignmentSubmissions.submissions
      .filter((submission) => submission.responseText === null)
      .every((submission) => submission.teacherFeedback === ''));
    await assert.rejects(
      classroomService.saveClassAssignmentGrade(teacherAuth, classId, assignment.id, studentIds[0], {
        score: 8.48,
        teacherFeedback: 'Lập luận tốt, cần trình bày rõ hơn.',
        questionScores: Object.fromEntries(Array.from({ length: 10 }, (_, index) => [
          String(index),
          index === 0 ? 1.01 : 0.83,
        ])),
      }),
      (error) => error.code === 'SCHOOL_INVALID_ASSIGNMENT_QUESTION_GRADE',
    );
    const assignmentQuestionScores = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [
      String(index),
      0.85,
    ]));
    await classroomService.saveClassAssignmentGrade(teacherAuth, classId, assignment.id, studentIds[0], {
      score: 8.5,
      teacherFeedback: 'Lập luận tốt, cần trình bày rõ hơn.',
      questionScores: assignmentQuestionScores,
      questionFeedback: { '0': 'Nêu đúng khái niệm.', '1': 'Cần giải thích rõ hơn.' },
    });
    const gradedSubmissions = await classroomService.listClassAssignmentSubmissions(
      teacherAuth,
      classId,
      assignment.id,
    );
    const gradedSubmission = gradedSubmissions.submissions.find((submission) => submission.studentId === studentIds[0]);
    assert.equal(gradedSubmission.score, 8.5);
    assert.equal(gradedSubmission.teacherFeedback, 'Lập luận tốt, cần trình bày rõ hơn.');
    assert.deepEqual(gradedSubmission.questionScores, assignmentQuestionScores);
    assert.deepEqual(gradedSubmission.questionFeedback, { '0': 'Nêu đúng khái niệm.', '1': 'Cần giải thích rõ hơn.' });
    assert.ok(gradedSubmission.gradedAt);
    const assignmentsAfterGrading = await classroomService.listClassAssignments(teacherAuth, classId, input);
    assert.equal(
      assignmentsAfterGrading[0].students.find((student) => student.id === studentIds[0]).score,
      8.5,
    );
    const studentAssignmentsAfterGrading = await classroomService.listStudentAssignments(firstStudentAuth);
    assert.equal(studentAssignmentsAfterGrading[0].score, 8.5);
    assert.equal(studentAssignmentsAfterGrading[0].teacherFeedback, 'Lập luận tốt, cần trình bày rõ hơn.');
    assert.deepEqual(studentAssignmentsAfterGrading[0].questionScores, assignmentQuestionScores);
    assert.deepEqual(studentAssignmentsAfterGrading[0].questionFeedback, { '0': 'Nêu đúng khái niệm.', '1': 'Cần giải thích rõ hơn.' });
    await classroomService.submitClassAssignment(firstStudentAuth, assignment.id, 'Bài làm đã cập nhật.', [{
      originalname: 'bai-lam-cap-nhat.png',
      buffer: submissionImage,
    }]);
    const resubmitted = await classroomService.listClassAssignmentSubmissions(teacherAuth, classId, assignment.id);
    const resubmittedWork = resubmitted.submissions.find((submission) => submission.studentId === studentIds[0]);
    assert.equal(resubmittedWork.score, null);
    assert.equal(resubmittedWork.teacherFeedback, '');
    assert.deepEqual(resubmittedWork.questionScores, {});
    assert.deepEqual(resubmittedWork.questionFeedback, {});
    assert.equal(resubmittedWork.files.length, 2);
    await assert.rejects(
      classroomService.submitClassAssignment(
        firstStudentAuth,
        assignment.id,
        'Vượt quá số tệp.',
        Array.from({ length: 4 }, (_, index) => ({
          originalname: `file-${index}.png`,
          buffer: submissionImage,
        })),
      ),
      (error) => error.code === 'SCHOOL_INVALID_SUBMISSION_FILES',
    );
    const filesAfterRejectedUpload = await classroomService.listClassAssignmentSubmissions(
      teacherAuth,
      classId,
      assignment.id,
    );
    assert.equal(filesAfterRejectedUpload.submissions.find((submission) => submission.studentId === studentIds[0]).files.length, 2);

    const updatedGradebook = await classroomService.getClassGradebook(teacherAuth, classId, input);
    assert.equal(
      updatedGradebook.find((student) => student.id === studentIds[0]).assignments.submitted,
      1,
    );
    assert.equal(
      updatedGradebook.find((student) => student.id === studentIds[1]).assignments.submitted,
      0,
    );
    const teacherAssignments = await classroomService.listClassAssignments(teacherAuth, classId, input);
    assert.equal(teacherAssignments[0].students.length, studentNames.length);
    assert.equal(teacherAssignments[0].students.filter((student) => student.submittedAt).length, 1);
    assert.equal(teacherAssignments[0].students.find((student) => student.id === studentIds[0]).fullName, studentNames[0]);
    assert.equal(teacherAssignments[0].students.find((student) => student.id === studentIds[0]).score, null);
    assert.equal(teacherAssignments[0].students.find((student) => student.id === studentIds[1]).submittedAt, null);

    const renamedChapter = await classroomService.renameClassLearningResourceChapter(
      teacherAuth,
      classId,
      'Chương 1',
      { ...input, newChapter: 'Chương đã đổi tên' },
    );
    assert.equal(renamedChapter.updatedCount, 5);
    const renamedResources = await classroomService.listClassLearningResources(teacherAuth, classId);
    assert.ok(renamedResources.every((item) => item.chapter === 'Chương đã đổi tên'));

    await assert.rejects(
      classroomService.deleteClassLearningResourceChapter(
        firstStudentAuth,
        classId,
        'Chương đã đổi tên',
        input,
      ),
      (error) => error.status === 403,
    );
    const deletedChapter = await classroomService.deleteClassLearningResourceChapter(
      teacherAuth,
      classId,
      'Chương đã đổi tên',
      input,
    );
    assert.equal(deletedChapter.deletedCount, 5);
    assert.equal((await classroomService.listClassLearningResources(teacherAuth, classId)).length, 0);
    await assert.rejects(
      classroomService.getClassLearningResourceFile(firstStudentAuth, uploadedResource.id, currentFile.id),
      (error) => error.status === 404,
    );
    const removableResource = await classroomService.createClassLearningResource(teacherAuth, classId, {
      ...input,
      chapter: 'Chương thao tác',
      lesson: 'Bài cần xóa tài liệu',
      period: 'Tiết 2',
      title: 'Tài liệu cần xóa',
      content: 'Nội dung kiểm tra xóa tài liệu.',
      note: '',
    });
    await assert.rejects(
      classroomService.deleteClassLearningResource(firstStudentAuth, classId, removableResource.id, input),
      (error) => error.status === 403,
    );
    assert.deepEqual(
      await classroomService.deleteClassLearningResource(teacherAuth, classId, removableResource.id, input),
      { deleted: true },
    );
    await assert.rejects(
      classroomService.deleteClassLearningResource(teacherAuth, classId, removableResource.id, input),
      (error) => error.status === 404,
    );
    const lessonResourceOne = await classroomService.createClassLearningResourceFile(teacherAuth, classId, {
      ...input,
      chapter: 'Chương thao tác',
      lesson: 'Bài cũ',
      period: null,
      title: 'Tài liệu bài cũ 1',
      note: '',
    }, {
      originalname: 'bai-cu.png',
      buffer: submissionImage,
    });
    await classroomService.createClassLearningResource(teacherAuth, classId, {
      ...input,
      chapter: 'Chương thao tác',
      lesson: 'Bài cũ',
      period: null,
      title: 'Tài liệu bài cũ 2',
      content: 'Nội dung 2.',
      note: '',
    });
    const renamedLesson = await classroomService.renameClassLearningResourceLesson(
      teacherAuth,
      classId,
      'Chương thao tác',
      'Bài cũ',
      { ...input, newLesson: 'Bài mới' },
    );
    assert.equal(renamedLesson.updatedCount, 2);
    assert.equal(renamedLesson.lesson, 'Bài mới');
    await assert.rejects(
      classroomService.deleteClassLearningResourceLesson(
        firstStudentAuth,
        classId,
        'Chương thao tác',
        'Bài mới',
        input,
      ),
      (error) => error.status === 403,
    );
    const deletedLesson = await classroomService.deleteClassLearningResourceLesson(
      teacherAuth,
      classId,
      'Chương thao tác',
      'Bài mới',
      input,
    );
    assert.equal(deletedLesson.deletedCount, 2);
    await assert.rejects(
      classroomService.getClassLearningResourceFile(
        teacherAuth,
        lessonResourceOne.id,
        lessonResourceOne.file.id,
      ),
      (error) => error.status === 404,
    );
    const groupedAssignmentOne = await classroomService.createClassAssignment(teacherAuth, classId, {
      ...input,
      chapter: 'Chương bài tập cần sửa',
      lesson: 'Bài cũ',
      title: 'Bài tập cần đổi tên',
      description: 'Nội dung bài tập ban đầu.',
      dueAt: '2030-10-25T23:59:00.000Z',
    });
    const groupedAssignmentTwo = await classroomService.createClassAssignment(teacherAuth, classId, {
      ...input,
      chapter: 'Chương bài tập cần sửa',
      lesson: 'Bài cũ',
      title: 'Bài tập thứ hai',
      description: 'Nội dung bài tập thứ hai.',
      dueAt: '2030-10-25T23:59:00.000Z',
    });
    const updatedAssignment = await classroomService.updateClassAssignment(
      teacherAuth,
      classId,
      groupedAssignmentOne.id,
      {
        title: 'Bài tập đã chỉnh sửa',
        description: 'Nội dung mới học sinh sẽ nhìn thấy.',
        chapter: 'Chương bài tập cần sửa',
        lesson: 'Bài cũ',
        period: 'Tiết 3',
        dueAt: '2030-10-26T23:59:00.000Z',
      },
    );
    assert.equal(updatedAssignment.title, 'Bài tập đã chỉnh sửa');
    assert.equal(updatedAssignment.description, 'Nội dung mới học sinh sẽ nhìn thấy.');
    assert.equal(updatedAssignment.period, 'Tiết 3');
    const renamedAssignmentChapter = await classroomService.renameClassAssignmentChapter(
      teacherAuth,
      classId,
      'Chương bài tập cần sửa',
      { ...input, newChapter: 'Chương bài tập đã sửa' },
    );
    assert.equal(renamedAssignmentChapter.updatedCount, 2);
    const renamedAssignmentLesson = await classroomService.renameClassAssignmentLesson(
      teacherAuth,
      classId,
      'Chương bài tập đã sửa',
      'Bài cũ',
      { ...input, newLesson: 'Bài đã sửa' },
    );
    assert.equal(renamedAssignmentLesson.updatedCount, 2);
    assert.equal(renamedAssignmentLesson.lesson, 'Bài đã sửa');
    await classroomService.submitClassAssignment(firstStudentAuth, groupedAssignmentOne.id, 'Bài làm cần xóa.');
    await assert.rejects(
      classroomService.deleteClassAssignment(
        firstStudentAuth,
        classId,
        groupedAssignmentOne.id,
        input,
      ),
      (error) => error.status === 403,
    );
    const deletedAssignmentLesson = await classroomService.deleteClassAssignmentLesson(
      teacherAuth,
      classId,
      'Chương bài tập đã sửa',
      'Bài đã sửa',
      input,
    );
    assert.equal(deletedAssignmentLesson.deletedCount, 2);
    assert.ok(!(await classroomService.listClassAssignments(teacherAuth, classId, input))
      .some((assignment) => assignment.id === groupedAssignmentOne.id
        || assignment.id === groupedAssignmentTwo.id));

    const standaloneAssignment = await classroomService.createClassAssignment(teacherAuth, classId, {
      ...input,
      chapter: 'Bài tập tự do',
      lesson: '',
      title: 'Bài tập cần xóa riêng',
      description: 'Bài tập có bài nộp sẽ xóa.',
      dueAt: '2030-10-25T23:59:00.000Z',
    });
    await classroomService.submitClassAssignment(firstStudentAuth, standaloneAssignment.id, 'Bài làm riêng cần xóa.');
    const deletedStandaloneAssignment = await classroomService.deleteClassAssignment(
      teacherAuth,
      classId,
      standaloneAssignment.id,
      input,
    );
    assert.deepEqual(deletedStandaloneAssignment, { deleted: true, deletedCount: 1 });
    assert.equal((await classroomService.listStudentAssignments(firstStudentAuth)).length, 1);
  } finally {
    client.release();
  }
});

test('concurrent teacher assignments cannot duplicate a normalized active subject', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  let ids;
  try {
    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, membershipId, schoolId],
    );
    const secondTeacherId = await insertUser(client, 'lecturer');
    const secondTeacherMembershipId = await insertSchoolMembership(client, secondTeacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [secondTeacherId, secondTeacherMembershipId, schoolId],
    );
    const assignedBy = await insertUser(client, 'admin', 'system');
    const { classId } = await insertClass(client, schoolId, {
      code: 'RACE',
      name: 'Race test class',
    });
    const mathSubjectId = await insertSchoolSubject(client, schoolId, 'Math');
    await client.query(
      `INSERT INTO class_subjects (class_id, school_id, subject, school_subject_id)
       VALUES ($1, $2, 'Math', $3)`,
      [classId, schoolId, mathSubjectId],
    );
    ids = { schoolId, teacherId, secondTeacherId, assignedBy, classId, mathSubjectId };
  } finally {
    client.release();
  }
  const outcomes = await runConcurrentInserts(
    `INSERT INTO teacher_class_assignments
       (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [randomUUID(), ids.classId, ids.teacherId, ids.schoolId, 'Math', ids.mathSubjectId, ids.assignedBy],
    [randomUUID(), ids.classId, ids.secondTeacherId, ids.schoolId, 'Math', ids.mathSubjectId, ids.assignedBy],
  );
  assert.equal(outcomes.filter((error) => error === null).length, 1);
  assert.equal(outcomes.filter((error) => error?.code === '23505').length, 1);

  const verifyClient = await connectToSchema();
  try {
    const activeAssignment = await verifyClient.query(
      `SELECT teacher_user_id FROM teacher_class_assignments
        WHERE class_id = $1 AND school_subject_id = $2 AND revoked_at IS NULL`,
      [ids.classId, ids.mathSubjectId],
    );
    const assignedTeacherId = activeAssignment.rows[0].teacher_user_id;
    const { classId: secondClassId } = await insertClass(verifyClient, ids.schoolId, {
      code: 'RACE2',
      name: 'Second race test class',
    });
    const scienceSubjectId = await insertSchoolSubject(verifyClient, ids.schoolId, 'Science');
    await verifyClient.query(
      `INSERT INTO class_subjects (class_id, school_id, subject, school_subject_id)
       VALUES ($1, $2, 'Science', $3), ($4, $5, 'Math', $6)`,
      [ids.classId, ids.schoolId, scienceSubjectId, secondClassId, ids.schoolId, ids.mathSubjectId],
    );
    await verifyClient.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by)
       VALUES ($1, $2, $3, $4, 'Science', $5, $6),
              ($7, $8, $3, $4, 'Math', $9, $6)`,
      [
        randomUUID(),
        ids.classId,
        assignedTeacherId,
        ids.schoolId,
        scienceSubjectId,
        ids.assignedBy,
        randomUUID(),
        secondClassId,
        ids.mathSubjectId,
      ],
    );
    const teacherAssignments = await verifyClient.query(
      `SELECT count(*)::int AS count
         FROM teacher_class_assignments
        WHERE teacher_user_id = $1 AND revoked_at IS NULL`,
      [assignedTeacherId],
    );
    assert.equal(teacherAssignments.rows[0].count, 3);
  } finally {
    verifyClient.release();
  }
});

test('student and lecturer active-school constraint is role-aware and concurrency-safe', {
  skip: !databaseUrl,
}, async () => {
  const setup = await connectToSchema();
  let studentId;
  let schoolA;
  let schoolB;
  try {
    studentId = await insertUser(setup, 'student');
    schoolA = await insertSchool(setup);
    schoolB = await insertSchool(setup);
  } finally {
    setup.release();
  }
  const outcomes = await runConcurrentInserts(
    `INSERT INTO school_memberships (id, user_id, school_id, role)
     VALUES ($1, $2, $3, 'student')`,
    [randomUUID(), studentId, schoolA],
    [randomUUID(), studentId, schoolB],
  );
  assert.equal(outcomes.filter((error) => error === null).length, 1);
  assert.equal(outcomes.filter((error) => error?.code === '23505').length, 1);

  const adminSetup = await connectToSchema();
  try {
    const activeMembership = await adminSetup.query(
      `SELECT school_id
         FROM school_memberships
        WHERE user_id = $1 AND status = 'active'`,
      [studentId],
    );
    assert.equal(activeMembership.rowCount, 1);
    const secondSchool = activeMembership.rows[0].school_id === schoolA ? schoolB : schoolA;
    await adminSetup.query(
      `UPDATE school_memberships SET status = 'inactive'
        WHERE user_id = $1 AND status = 'active'`,
      [studentId],
    );
    await insertSchoolMembership(adminSetup, studentId, secondSchool, 'student');
    await adminSetup.query(
      `UPDATE schools SET status = 'suspended' WHERE id = $1`,
      [secondSchool],
    );
    const thirdSchool = await insertSchool(adminSetup);
    await assert.rejects(
      insertSchoolMembership(adminSetup, studentId, thirdSchool, 'student'),
      (error) => error.code === '23505',
    );

    const adminId = await insertUser(adminSetup, 'admin', 'school');
    await insertSchoolMembership(adminSetup, adminId, schoolA, 'admin');
    await insertSchoolMembership(adminSetup, adminId, schoolB, 'admin');
  } finally {
    adminSetup.release();
  }
});

test('concurrent refresh rotation is serialized and replay revokes the session', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  let refreshToken;
  let sessionId;
  try {
    const schoolId = await insertSchool(client);
    const userId = await insertUser(client, 'student');
    await insertSchoolMembership(client, userId, schoolId, 'student');
    sessionId = randomUUID();
    refreshToken = crypto.randomBytes(32).toString('base64url');
    const { hashRefreshToken } = require('../auth/tokens');
    await client.query(
      'INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, now() + interval \'1 day\')',
      [sessionId, userId],
    );
    await client.query(
      `INSERT INTO auth_refresh_tokens (id, session_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 day')`,
      [randomUUID(), sessionId, hashRefreshToken(refreshToken)],
    );
  } finally {
    client.release();
  }

  const rotations = await Promise.allSettled([
    authService.rotateRefreshToken(refreshToken),
    authService.rotateRefreshToken(refreshToken),
  ]);
  const successful = rotations.filter((result) => result.status === 'fulfilled');
  const rejected = rotations.filter((result) => result.status === 'rejected');
  assert.equal(successful.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.status, 401);

  await assert.rejects(
    authService.rotateRefreshToken(successful[0].value.refreshToken),
    (error) => error.status === 401,
  );
  const check = await connectToSchema();
  try {
    const session = await check.query('SELECT revoked_at FROM auth_sessions WHERE id = $1', [sessionId]);
    assert.ok(session.rows[0].revoked_at);
  } finally {
    check.release();
  }
});

test('concurrent invitation requests produce one pending invitation', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const schoolId = await insertSchool(client);
    const adminId = await insertUser(client, 'admin', 'system');
    const invitations = await Promise.allSettled([
      authService.createInvitation({
        email: 'race@example.invalid',
        role: 'student',
        schoolId,
        invitedBy: adminId,
        adminScope: 'system',
        allowedSchoolIds: [],
      }),
      authService.createInvitation({
        email: 'race@example.invalid',
        role: 'student',
        schoolId,
        invitedBy: adminId,
        adminScope: 'system',
        allowedSchoolIds: [],
      }),
    ]);
    assert.equal(invitations.filter(({ status }) => status === 'fulfilled').length, 1);
    assert.equal(invitations.filter(({ status, reason }) => status === 'rejected'  && reason.status === 409).length, 1);
  } finally {
    client.release();
  }
});

test('expired invitations release the pending unique slot without losing history', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const schoolId = await insertSchool(client);
    const adminId = await insertUser(client, 'admin', 'system');
    const email = `${randomUUID()}@example.invalid`;
    const firstInvitation = await authService.createInvitation({
      email,
      role: 'student',
      schoolId,
      invitedBy: adminId,
      adminScope: 'system',
      allowedSchoolIds: [],
    });
    await client.query(
      `UPDATE account_invitations SET expires_at = now() - interval '1 day'
        WHERE lower(email) = lower($1)`,
      [email],
    );
    const secondInvitation = await authService.createInvitation({
      email,
      role: 'student',
      schoolId,
      invitedBy: adminId,
      adminScope: 'system',
      allowedSchoolIds: [],
    });
    const inviteRows = await client.query(
      `SELECT closed_at, closed_reason
         FROM account_invitations
        WHERE lower(email) = lower($1)
        ORDER BY created_at`,
      [email],
    );
    assert.equal(inviteRows.rowCount, 2);
    assert.ok(inviteRows.rows[0].closed_at);
    assert.equal(inviteRows.rows[0].closed_reason, 'expired');
    assert.equal(inviteRows.rows[1].closed_at, null);

    await assert.rejects(
      authService.acceptInvitation({
        token: firstInvitation.token,
        fullName: 'Expired Invite',
        password: 'integration-password-1',
      }),
      (error) => error.status === 400,
    );
    const accepted = await authService.acceptInvitation({
      token: secondInvitation.token,
      fullName: 'Accepted Invite',
      password: 'integration-password-2',
    });
    assert.equal(accepted.user.role, 'student');
    const loggedIn = await authService.login(email, 'integration-password-2');
    assert.deepEqual(loggedIn.user.schoolIds, [schoolId]);
    const acceptedRow = await client.query(
      `SELECT consumed_at, closed_at
         FROM account_invitations
        WHERE lower(email) = lower($1) AND consumed_at IS NOT NULL`,
      [email],
    );
    assert.equal(acceptedRow.rowCount, 1);
    assert.equal(acceptedRow.rows[0].closed_at, null);
  } finally {
    client.release();
  }
});

test('invitation acceptance refuses a school suspended after invitation creation', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  try {
    const schoolId = await insertSchool(client);
    const adminId = await insertUser(client, 'admin', 'system');
    const email = `${randomUUID()}@example.invalid`;
    const invitation = await authService.createInvitation({
      email,
      role: 'lecturer',
      schoolId,
      invitedBy: adminId,
      adminScope: 'system',
      allowedSchoolIds: [],
    });
    await client.query("UPDATE schools SET status = 'suspended' WHERE id = $1", [schoolId]);
    await assert.rejects(
      authService.acceptInvitation({
        token: invitation.token,
        fullName: 'Suspended School Invite',
        password: 'integration-password-3',
      }),
      (error) => error.status === 400,
    );
    const users = await client.query('SELECT count(*)::int AS count FROM users WHERE lower(email) = lower($1)', [email]);
    assert.equal(users.rows[0].count, 0);
  } finally {
    client.release();
  }
});

test('provenance service appends revisions and enforces lineage, rights, manifests, and rollback', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  const servicePool = () => ({
    connect: connectToSchema,
    query: async (sql, values) => {
      const scopedClient = await connectToSchema();
      try {
        return await scopedClient.query(sql, values);
      } finally {
        scopedClient.release();
      }
    },
  });
  const service = createContentProvenanceService(servicePool);

  try {
    const immutabilityMigration = fs.readFileSync(
      path.join(__dirname, 'migrations', '054_content_revision_immutability.sql'),
      'utf8',
    );
    await client.query(immutabilityMigration);
    const triggerCount = await client.query(
      `SELECT count(*)::int AS count
         FROM pg_trigger
        WHERE tgrelid = 'content_revisions'::regclass
          AND tgname = 'content_revisions_immutable_guard'
          AND NOT tgisinternal`,
    );
    const functionCount = await client.query(
      `SELECT count(*)::int AS count
         FROM pg_proc procedure
         JOIN pg_namespace namespace ON namespace.oid = procedure.pronamespace
        WHERE namespace.nspname = current_schema()
          AND procedure.proname = 'content_provenance_reject_revision_mutation'`,
    );
    assert.equal(triggerCount.rows[0].count, 1);
    assert.equal(functionCount.rows[0].count, 1);

    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, membershipId, schoolId],
    );

    const draftId = randomUUID();
    const copyDraftId = randomUUID();
    const rollbackDraftId = randomUUID();
    for (const [id, title] of [
      [draftId, 'Provenance draft'],
      [copyDraftId, 'Copied provenance draft'],
      [rollbackDraftId, 'Rollback draft'],
    ]) {
      await client.query(
        `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
         VALUES ($1, $2, $3, '{}'::jsonb)`,
        [id, teacherId, title],
      );
    }

    const firstArtifact = await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'teacher_lesson_drafts',
      targetId: draftId,
      contentHash: hashContent('draft-v1'),
      contentSnapshot: { title: 'Provenance draft' },
    });
    const assessmentTargetId = randomUUID();
    await client.query(
      `INSERT INTO teacher_assessments
         (id, teacher_user_id, school_id, kind, client_id, title, payload)
       VALUES ($1, $2, $3, 'exam', $4, 'Provenance assessment', '{}'::jsonb)`,
      [assessmentTargetId, teacherId, schoolId, randomUUID()],
    );
    const assessmentArtifact = await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'teacher_assessments',
      targetId: assessmentTargetId,
      contentHash: hashContent('assessment target baseline'),
      contentSnapshot: { title: 'Provenance assessment' },
    });
    const chatConversationId = randomUUID();
    const chatMessageId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_conversations (id, user_id, user_role, title)
       VALUES ($1, $2, 'lecturer', 'Provenance chat')`,
      [chatConversationId, teacherId],
    );
    await client.query(
      `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content)
       VALUES ($1, $2, 'assistant', 'Provenance chat message')`,
      [chatMessageId, chatConversationId],
    );
    const chatArtifact = await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'ai_chat_messages',
      targetId: chatMessageId,
      contentHash: hashContent('Provenance chat message'),
      contentSnapshot: { format: 'chat-message' },
    });
    assert.equal(assessmentArtifact.artifact.target_kind, 'teacher_assessments');
    assert.equal(chatArtifact.artifact.target_kind, 'ai_chat_messages');
    const immutableItem = await service.createItem({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemType: 'document',
      itemKey: 'immutable-sql-revisions',
    });
    const immutableRevisionOneId = randomUUID();
    const immutableRevisionTwoId = randomUUID();
    const immutableRevisionOneHash = hashContent('direct SQL revision one');
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, change_kind,
          provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'document', 1, 'user_edited',
               'unverified', $4, '{}'::jsonb, $5)`,
      [immutableRevisionOneId, firstArtifact.artifact.id, immutableItem.id, immutableRevisionOneHash, teacherId],
    );
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
          change_kind, provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'document', 2, $4, 'user_edited',
               'unverified', $5, '{}'::jsonb, $6)`,
      [
        immutableRevisionTwoId,
        firstArtifact.artifact.id,
        immutableItem.id,
        immutableRevisionOneId,
        hashContent('direct SQL revision two'),
        teacherId,
      ],
    );

    const assertImmutableRejection = (error) => error.code === '55000'
       && error.message.includes('content_revisions are append-only');
    await assert.rejects(
      client.query(
        'UPDATE content_revisions SET content_hash = $2 WHERE id = $1',
        [immutableRevisionOneId, hashContent('tampered content')],
      ),
      assertImmutableRejection,
    );
    await assert.rejects(
      client.query(
        'UPDATE content_revisions SET revision_no = 3 WHERE id = $1',
        [immutableRevisionTwoId],
      ),
      assertImmutableRejection,
    );
    await assert.rejects(
      client.query(
        'UPDATE content_revisions SET parent_revision_id = NULL WHERE id = $1',
        [immutableRevisionTwoId],
      ),
      assertImmutableRejection,
    );
    await assert.rejects(
      client.query('DELETE FROM content_revisions WHERE id = $1', [immutableRevisionOneId]),
      assertImmutableRejection,
    );

    await client.query('BEGIN');
    try {
      await assert.rejects(
        client.query(
          'UPDATE content_revisions SET content_hash = $2 WHERE id = $1',
          [immutableRevisionOneId, hashContent('transaction tamper')],
        ),
        assertImmutableRejection,
      );
    } finally {
      await client.query('ROLLBACK');
    }

    const immutableState = await client.query(
      `SELECT revision_no, parent_revision_id, content_hash
         FROM content_revisions
        WHERE id = $1`,
      [immutableRevisionOneId],
    );
    assert.deepEqual(immutableState.rows[0], {
      revision_no: 1,
      parent_revision_id: null,
      content_hash: immutableRevisionOneHash,
    });
    const serviceChildRevision = await service.createRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemId: immutableItem.id,
      operationKey: 'service-child-after-direct-sql-rejections',
      contentHash: hashContent('service-created child'),
      contentSnapshot: { format: 'service-child' },
      changeKind: 'user_edited',
    });
    assert.equal(serviceChildRevision.revision_no, 3);
    assert.equal(serviceChildRevision.parent_revision_id, immutableRevisionTwoId);

    const retriedArtifact = await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'teacher_lesson_drafts',
      targetId: draftId,
      contentHash: hashContent('draft-v1'),
      contentSnapshot: { title: 'Provenance draft' },
    });
    assert.equal(retriedArtifact.artifact.id, firstArtifact.artifact.id);
    assert.equal(retriedArtifact.revision.id, firstArtifact.revision.id);
    const otherTeacherId = await insertUser(client, 'lecturer');
    await assert.rejects(
      service.getArtifact(otherTeacherId, firstArtifact.artifact.id),
      (error) => error.status === 404,
    );
    const legacyItem = await service.createItem({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemType: 'document',
      itemKey: 'legacy-document',
    });
    const legacyRevisionId = randomUUID();
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, change_kind,
          provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'document', 1, 'unknown_legacy',
               'unknown_legacy', $4, '{}'::jsonb, $5)`,
      [
        legacyRevisionId,
        firstArtifact.artifact.id,
        legacyItem.id,
        hashContent('unknown legacy source'),
        teacherId,
      ],
    );
    const legacyEdit = await service.createRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemId: legacyItem.id,
      operationKey: 'legacy-user-edit',
      parentRevisionId: legacyRevisionId,
      contentHash: hashContent('edited legacy content'),
      contentSnapshot: { format: 'edited-legacy' },
      changeKind: 'user_edited',
    });
    assert.equal(legacyEdit.provenance_status, 'unknown_legacy');

    const secondArtifact = await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'teacher_lesson_drafts',
      targetId: copyDraftId,
      contentHash: hashContent('copy-draft'),
      contentSnapshot: { title: 'Copied provenance draft' },
    });
    const questionOne = await service.createItem({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemType: 'question',
      itemKey: 'question-one',
    });
    const questionTwo = await service.createItem({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemType: 'question',
      itemKey: 'question-two',
    });
    const questionOneRevision = await service.createRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemId: questionOne.id,
      operationKey: 'question-one-v1',
      contentHash: hashContent('question one'),
      contentSnapshot: { stableKey: 'question-one' },
      changeKind: 'user_edited',
    });
    const questionTwoRevision = await service.createRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemId: questionTwo.id,
      operationKey: 'question-two-v1',
      contentHash: hashContent('question two'),
      contentSnapshot: { stableKey: 'question-two' },
      changeKind: 'user_edited',
    });
    const questionRetry = await service.createRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemId: questionOne.id,
      operationKey: 'question-one-v1',
      contentHash: hashContent('question one'),
      contentSnapshot: { stableKey: 'question-one' },
      changeKind: 'user_edited',
    });
    assert.equal(questionRetry.id, questionOneRevision.id);
    await assert.rejects(
      service.createRevision({
        ownerUserId: teacherId,
        artifactId: firstArtifact.artifact.id,
        itemId: questionTwo.id,
        operationKey: 'wrong-parent',
        parentRevisionId: questionOneRevision.id,
        contentHash: hashContent('wrong parent'),
        contentSnapshot: {},
        changeKind: 'user_edited',
      }),
      (error) => error.code === 'PROVENANCE_PARENT_MISMATCH',
    );

    const assessmentItem = await service.createItem({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemType: 'assessment',
      itemKey: 'assessment-one',
    });
    const assessmentV1 = await service.createAssessmentRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      assessmentItemId: assessmentItem.id,
      orderedQuestionItemIds: [questionOne.id, questionTwo.id],
      operationKey: 'assessment-v1',
      contentHash: hashContent('assessment-v1'),
      contentSnapshot: { title: 'Assessment' },
    });
    const assessmentV2 = await service.createAssessmentRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      assessmentItemId: assessmentItem.id,
      orderedQuestionItemIds: [questionTwo.id, questionOne.id],
      operationKey: 'assessment-v2',
      contentHash: hashContent('assessment-v2'),
      contentSnapshot: { title: 'Assessment' },
    });
    const reordered = await client.query(
      `SELECT question_item_id, position
         FROM content_revision_members
        WHERE assessment_revision_id = $1
        ORDER BY position`,
      [assessmentV2.revision.id],
    );
    assert.deepEqual(reordered.rows, [
      { question_item_id: questionTwo.id, position: 1 },
      { question_item_id: questionOne.id, position: 2 },
    ]);
    assert.notEqual(assessmentV1.revision.id, assessmentV2.revision.id);
    await assert.rejects(
      service.createAssessmentRevision({
        ownerUserId: teacherId,
        artifactId: secondArtifact.artifact.id,
        assessmentItemId: (await service.createItem({
          ownerUserId: teacherId,
          artifactId: secondArtifact.artifact.id,
          itemType: 'assessment',
          itemKey: 'copied-assessment',
        })).id,
        orderedQuestionItemIds: [questionOne.id],
        operationKey: 'cross-artifact-membership',
        contentHash: hashContent('cross-artifact'),
      }),
      (error) => error.code === 'PROVENANCE_QUESTION_NOT_FOUND',
    );

    const duplicate = await service.duplicateQuestion({
      ownerUserId: teacherId,
      sourceRevisionId: questionOneRevision.id,
      destinationArtifactId: secondArtifact.artifact.id,
      operationKey: 'question-one-copy',
      contentSnapshot: { format: 'question-copy' },
    });
    assert.notEqual(duplicate.item.id, questionOne.id);
    const copyRelation = await client.query(
      `SELECT source_revision_id, relation_type
         FROM content_revision_relations
        WHERE derived_revision_id = $1`,
      [duplicate.revision.id],
    );
    assert.deepEqual(copyRelation.rows, [{
      source_revision_id: questionOneRevision.id,
      relation_type: 'copied_from',
    }]);

    const appendedQuestionRevision = await service.createRevision({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemId: questionOne.id,
      operationKey: 'question-one-user-edit',
      contentHash: hashContent('question one edited'),
      contentSnapshot: { stableKey: 'question-one' },
      changeKind: 'user_edited',
      sourceRevisionId: questionOneRevision.id,
      relationType: 'user_edited_from',
    });
    const preservedQuestion = await service.getRevision(
      teacherId,
      firstArtifact.artifact.id,
      questionOne.id,
      questionOneRevision.id,
    );
    assert.equal(preservedQuestion.content_hash, hashContent('question one'));
    await assert.rejects(
      client.query(
        `INSERT INTO content_revision_relations
           (id, derived_revision_id, source_revision_id, relation_type)
         VALUES ($1, $2, $3, 'copied_from')`,
        [randomUUID(), questionOneRevision.id, appendedQuestionRevision.id],
      ),
      (error) => error.code === '23514',
    );

    const claim = await service.createSourceClaim({
      ownerUserId: teacherId,
      idempotencyKey: 'question-claim',
      claim: { sourceKind: 'external_url_claim', sourceUrl: 'https://example.invalid/source' },
    });
    const claimRetry = await service.createSourceClaim({
      ownerUserId: teacherId,
      idempotencyKey: 'question-claim',
      claim: { sourceKind: 'external_url_claim', sourceUrl: 'https://example.invalid/source' },
    });
    assert.equal(claim.id, claimRetry.id);
    assert.equal(claim.verification_status, 'unverified');
    await service.attachSourceClaim({
      ownerUserId: teacherId,
      artifactId: firstArtifact.artifact.id,
      itemId: questionOne.id,
      revisionId: questionOneRevision.id,
      sourceClaimId: claim.id,
    });
    const claimRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'chat',
      policyVersion: 'integration-v1',
      idempotencyKey: 'claim-run',
    });
    const claimAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: claimRun.id,
      idempotencyKey: 'claim-attempt',
    });
    const claimResolution = await service.resolveSourceClaim({
      actorUserId: teacherId,
      runId: claimRun.id,
      attemptId: claimAttempt.id,
      sourceClaimId: claim.id,
      resolutionKey: 'claim-resolution',
    });
    await assert.rejects(
      service.startProviderAttempt({
        actor: { userId: teacherId, role: 'lecturer' },
        runId: claimRun.id,
        attemptId: claimAttempt.id,
        inputs: [{
          resolutionId: claimResolution.id,
          inputKind: 'claim_text',
          includedContentHash: hashContent('claimed source'),
          contentLengthBytes: 14,
        }],
      }),
      (error) => error.code === 'PROVENANCE_SOURCE_NOT_AUTHORIZED',
    );

    const resourceClass = await insertClass(client, schoolId, {
      code: 'PROV-RESOURCE',
      name: 'Provenance resource class',
    });
    const chemistrySubjectId = await insertSchoolSubject(client, schoolId, 'Chemistry');
    await client.query(
      `INSERT INTO class_subjects (class_id, school_id, subject, school_subject_id)
       VALUES ($1, $2, 'Chemistry', $3)`,
      [resourceClass.classId, schoolId, chemistrySubjectId],
    );
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by)
       VALUES ($1, $2, $3, $4, 'Chemistry', $5, $3)`,
      [randomUUID(), resourceClass.classId, teacherId, schoolId, chemistrySubjectId],
    );
    const resourceId = randomUUID();
    const resourceVersionId = randomUUID();
    await client.query(
      `INSERT INTO class_learning_resources
         (id, class_id, school_id, teacher_user_id, subject, academic_year, semester,
          chapter, lesson, title, content, source_type, copyright_status, access_scope,
          ai_processing_allowed)
       VALUES ($1, $2, $3, $4, 'Chemistry', '2026-2027', 'Kỳ 1',
               'Chapter 1', 'Lesson 1', 'Rights test resource', 'test content',
               'self_authored', 'teacher_declared', 'class', false)`,
      [resourceId, resourceClass.classId, schoolId, teacherId],
    );
    await client.query(
      `INSERT INTO class_learning_resource_versions
         (id, resource_id, version_no, created_by, change_kind, history_origin,
          subject, academic_year, semester, chapter, lesson, title, resource_type,
          content, source_type, copyright_status, access_scope, ai_processing_allowed)
       SELECT $1, resource.id, 1, $2, 'created', 'application',
              resource.subject, resource.academic_year, resource.semester,
              resource.chapter, resource.lesson, resource.title, resource.resource_type,
              resource.content, resource.source_type, resource.copyright_status,
              resource.access_scope, resource.ai_processing_allowed
         FROM class_learning_resources resource
        WHERE resource.id = $3`,
      [resourceVersionId, teacherId, resourceId],
    );
    const libraryResourceArtifact = await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'class_learning_resources',
      targetId: resourceId,
      contentHash: hashContent('resource target baseline'),
      contentSnapshot: { title: 'Rights test resource' },
    });
    assert.equal(libraryResourceArtifact.artifact.target_kind, 'class_learning_resources');
    const deniedRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'chat',
      policyVersion: 'integration-v1',
      idempotencyKey: 'denied-resource-run',
    });
    const deniedAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: deniedRun.id,
      idempotencyKey: 'denied-resource-attempt',
    });
    const deniedResolution = await service.resolveLibrarySource({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: deniedRun.id,
      attemptId: deniedAttempt.id,
      resourceId,
      resolutionKey: 'denied-resource-resolution',
    });
    assert.equal(deniedResolution.resolution_status, 'denied');
    await assert.rejects(
      service.startProviderAttempt({
        actor: { userId: teacherId, role: 'lecturer' },
        runId: deniedRun.id,
        attemptId: deniedAttempt.id,
        inputs: [{
          resolutionId: deniedResolution.id,
          inputKind: 'resource_segment',
          segmentId: 'segment-1',
          includedContentHash: hashContent('resource segment'),
          contentLengthBytes: 16,
        }],
      }),
      (error) => error.code === 'PROVENANCE_SOURCE_RIGHTS_REVOKED',
    );
    await service.failGenerationAttempt({
      actorUserId: teacherId,
      runId: deniedRun.id,
      attemptId: deniedAttempt.id,
      errorCode: 'TEST_SOURCE_DENIED',
    });

    await client.query(
      `UPDATE class_learning_resources
          SET ai_processing_allowed = true
        WHERE id = $1`,
      [resourceId],
    );
    await client.query(
      `UPDATE class_learning_resource_versions
          SET ai_processing_allowed = true
        WHERE id = $1`,
      [resourceVersionId],
    );
    const studentId = await insertUser(client, 'student');
    const studentMembershipId = await insertSchoolMembership(client, studentId, schoolId, 'student');
    await client.query(
      'INSERT INTO student_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [studentId, studentMembershipId, schoolId],
    );
    await client.query(
      `INSERT INTO class_memberships
         (id, class_id, student_user_id, school_id, academic_year_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), resourceClass.classId, studentId, schoolId, resourceClass.academicYearId],
    );
    const studentRun = await service.createGenerationRun({
      actorUserId: studentId,
      endpoint: 'chat',
      policyVersion: 'integration-v1',
      idempotencyKey: 'student-resource-run',
    });
    const studentAttempt = await service.createGenerationAttempt({
      actorUserId: studentId,
      runId: studentRun.id,
      idempotencyKey: 'student-resource-attempt',
    });
    const studentResolution = await service.resolveLibrarySource({
      actor: { userId: studentId, role: 'lecturer' },
      runId: studentRun.id,
      attemptId: studentAttempt.id,
      resourceId,
      resolutionKey: 'student-resource-resolution',
    });
    assert.equal(studentResolution.resolution_status, 'authorized');
    const studentChatConversationId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_conversations (id, user_id, user_role, title)
       VALUES ($1, $2, 'student', 'Student resource chat')`,
      [studentChatConversationId, studentId],
    );
    const studentChatArtifact = await service.createGenerationRunArtifact({
      actorUserId: studentId,
      runId: studentRun.id,
    });
    const studentChatPrompt = 'Explain this class resource.';
    const studentChatPromptResolution = await service.recordUserPrompt({
      actorUserId: studentId,
      runId: studentRun.id,
      attemptId: studentAttempt.id,
      resolutionKey: 'student-resource-chat-prompt',
    });
    await service.startProviderAttempt({
      actor: { userId: studentId, role: 'student' },
      runId: studentRun.id,
      attemptId: studentAttempt.id,
      inputs: [
        {
          resolutionId: studentChatPromptResolution.id,
          inputKind: 'user_prompt',
          includedContentHash: hashContent(studentChatPrompt),
          contentLengthBytes: Buffer.byteLength(studentChatPrompt, 'utf8'),
        },
        {
          resolutionId: studentResolution.id,
          inputKind: 'resource_segment',
          segmentId: `${resourceVersionId}:student-chat`,
          includedContentHash: hashContent('authorized resource segment for student chat'),
          contentLengthBytes: Buffer.byteLength('authorized resource segment for student chat', 'utf8'),
        },
      ],
    });
    const studentChatPayload = { reply: 'A resource-based answer.', subject: '' };
    const studentChatOutput = await service.completeGenerationAttempt({
      actorUserId: studentId,
      runId: studentRun.id,
      attemptId: studentAttempt.id,
      outputs: [{
        outputKey: 'chat-reply',
        artifactId: studentChatArtifact.artifact.id,
        itemId: randomUUID(),
        itemType: 'chat_message',
        itemKey: 'student-resource-chat-reply',
        operationKey: 'student-resource-chat-output',
        contentHash: hashContent(studentChatPayload),
        contentSnapshot: { format: 'chat-reply-v1' },
        outputPayload: studentChatPayload,
      }],
    });
    const studentChatUserMessageId = randomUUID();
    const studentChatAssistantMessageId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content)
       VALUES ($1, $2, 'user', $3), ($4, $2, 'assistant', $5)`,
      [
        studentChatUserMessageId,
        studentChatConversationId,
        studentChatPrompt,
        studentChatAssistantMessageId,
        studentChatPayload.reply,
      ],
    );
    await client.query('BEGIN');
    try {
      await service.persistChatTurnLineage({
        actor: { userId: studentId, role: 'student' },
        conversationId: studentChatConversationId,
        runId: studentRun.id,
        attemptId: studentAttempt.id,
        outputId: studentChatOutput.outputs[0].id,
        userMessageId: studentChatUserMessageId,
        assistantMessageId: studentChatAssistantMessageId,
        client,
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }

    const systemAdminId = await insertUser(client, 'admin', 'system');
    const adminSchoolService = createAdminSchoolService(servicePool);
    await adminSchoolService.changeStudentMembership(
      { userId: systemAdminId, role: 'admin', adminScope: 'system', schoolIds: [] },
      schoolId,
      resourceClass.classId,
      studentId,
      { end: true },
    );
    const membershipRevocation = await client.query(
      `SELECT runArtifact.status AS run_status, messageArtifact.status AS message_status
         FROM content_generation_runs run
         JOIN content_provenance_artifacts runArtifact ON runArtifact.id = run.provenance_artifact_id
         JOIN ai_chat_messages message ON message.generation_run_id = run.id
                                    AND message.sender_role = 'assistant'
         JOIN content_provenance_artifacts messageArtifact
           ON messageArtifact.id = message.provenance_artifact_id
        WHERE run.id = $1 AND message.id = $2`,
      [studentRun.id, studentChatAssistantMessageId],
    );
    assert.deepEqual(membershipRevocation.rows[0], {
      run_status: 'review_required',
      message_status: 'review_required',
    });
    await assert.rejects(
      service.getGenerationRunOutputs({
        actorUserId: studentId,
        runId: studentRun.id,
        endpoint: 'chat',
      }),
      (error) => error.code === 'PROVENANCE_REUSE_REVIEW_REQUIRED',
    );

    const preStartRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'chat',
      policyVersion: 'integration-v1',
      idempotencyKey: 'pre-start-revocation-run',
    });
    const preStartAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: preStartRun.id,
      idempotencyKey: 'pre-start-revocation-attempt',
    });
    const preStartResolution = await service.resolveLibrarySource({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: preStartRun.id,
      attemptId: preStartAttempt.id,
      resourceId,
      resolutionKey: 'pre-start-revocation-resolution',
    });
    await client.query(
      `UPDATE class_learning_resources
          SET ai_processing_allowed = false
        WHERE id = $1`,
      [resourceId],
    );
    await assert.rejects(
      service.startProviderAttempt({
        actor: { userId: teacherId, role: 'lecturer' },
        runId: preStartRun.id,
        attemptId: preStartAttempt.id,
        inputs: [{
          resolutionId: preStartResolution.id,
          inputKind: 'resource_segment',
          segmentId: 'segment-prestart',
          includedContentHash: hashContent('resource segment'),
          contentLengthBytes: 16,
        }],
      }),
      (error) => error.code === 'PROVENANCE_SOURCE_RIGHTS_REVOKED',
    );
    await client.query(
      `UPDATE class_learning_resources
          SET ai_processing_allowed = true
        WHERE id = $1`,
      [resourceId],
    );
    const resourceRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'chat',
      policyVersion: 'integration-v1',
      idempotencyKey: 'authorized-resource-run',
    });
    const resourceAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: resourceRun.id,
      idempotencyKey: 'authorized-resource-attempt',
    });
    const resourceResolution = await service.resolveLibrarySource({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: resourceRun.id,
      attemptId: resourceAttempt.id,
      resourceId,
      resolutionKey: 'authorized-resource-resolution',
    });
    assert.equal(resourceResolution.resolution_status, 'authorized');
    const resourcePrompt = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: resourceRun.id,
      attemptId: resourceAttempt.id,
      resolutionKey: 'authorized-resource-prompt',
    });
    const manifest = await service.startProviderAttempt({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: resourceRun.id,
      attemptId: resourceAttempt.id,
      inputs: [
        {
          resolutionId: resourcePrompt.id,
          inputKind: 'user_prompt',
          includedContentHash: hashContent('resource prompt'),
          contentLengthBytes: 15,
        },
        {
          resolutionId: resourceResolution.id,
          inputKind: 'resource_segment',
          segmentId: 'segment-1',
          includedContentHash: hashContent('resource segment'),
          contentLengthBytes: 16,
        },
      ],
    });
    const savedInputs = await client.query(
      `SELECT input.ordinal, input.resolution_id, resolution.source_kind,
              input.segment_id, input.included_content_hash
         FROM generation_attempt_inputs input
         JOIN generation_source_resolutions resolution
           ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id
        WHERE input.attempt_id = $1
        ORDER BY input.ordinal`,
      [resourceAttempt.id],
    );
    assert.deepEqual(savedInputs.rows, [
      {
        ordinal: 1,
        resolution_id: resourcePrompt.id,
        source_kind: 'user_text',
        segment_id: null,
        included_content_hash: hashContent('resource prompt'),
      },
      {
        ordinal: 2,
        resolution_id: resourceResolution.id,
        source_kind: 'library_resource',
        segment_id: 'segment-1',
        included_content_hash: hashContent('resource segment'),
      },
    ]);
    assert.equal(manifest.status, 'provider_started');

    const resourceRunArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: resourceRun.id,
    });
    const outlineItem = await service.createItem({
      ownerUserId: teacherId,
      artifactId: resourceRunArtifact.artifact.id,
      itemType: 'document',
      itemKey: 'lesson-outline',
    });
    const summaryItem = await service.createItem({
      ownerUserId: teacherId,
      artifactId: resourceRunArtifact.artifact.id,
      itemType: 'document',
      itemKey: 'lesson-summary',
    });
    const outputs = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: resourceRun.id,
      attemptId: resourceAttempt.id,
      outputs: [
        {
          outputKey: 'lesson-outline',
          artifactId: resourceRunArtifact.artifact.id,
          itemId: outlineItem.id,
          itemType: 'document',
          operationKey: 'resource-output-one',
          contentHash: hashContent('generated outline'),
          contentSnapshot: { format: 'outline' },
        },
        {
          outputKey: 'lesson-summary',
          artifactId: resourceRunArtifact.artifact.id,
          itemId: summaryItem.id,
          itemType: 'document',
          operationKey: 'resource-output-two',
          contentHash: hashContent('generated summary'),
          contentSnapshot: { format: 'summary' },
        },
      ],
    });
    assert.equal(outputs.outputs.length, 2);
    assert.ok(outputs.outputs.every((output) => output.revision.provenance_status === 'traced'));
    const completedRetry = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: resourceRun.id,
      attemptId: resourceAttempt.id,
      outputs: [
        {
          outputKey: 'lesson-outline',
          artifactId: resourceRunArtifact.artifact.id,
          itemId: outlineItem.id,
          itemType: 'document',
          operationKey: 'resource-output-one',
          contentHash: hashContent('generated outline'),
          contentSnapshot: { format: 'outline' },
        },
        {
          outputKey: 'lesson-summary',
          artifactId: resourceRunArtifact.artifact.id,
          itemId: summaryItem.id,
          itemType: 'document',
          operationKey: 'resource-output-two',
          contentHash: hashContent('generated summary'),
          contentSnapshot: { format: 'summary' },
        },
      ],
    });
    assert.equal(completedRetry.outputs.length, 2);
    await assert.rejects(
      service.completeGenerationAttempt({
        actorUserId: teacherId,
        runId: resourceRun.id,
        attemptId: resourceAttempt.id,
        outputs: [
          {
            outputKey: 'lesson-outline',
            artifactId: resourceRunArtifact.artifact.id,
            itemId: outlineItem.id,
            itemType: 'document',
            operationKey: 'resource-output-one',
            contentHash: hashContent('generated outline'),
            contentSnapshot: { format: 'changed-outline' },
          },
          {
            outputKey: 'lesson-summary',
            artifactId: resourceRunArtifact.artifact.id,
            itemId: summaryItem.id,
            itemType: 'document',
            operationKey: 'resource-output-two',
            contentHash: hashContent('generated summary'),
            contentSnapshot: { format: 'summary' },
          },
        ],
      }),
      (error) => error.code === 'PROVENANCE_IDEMPOTENCY_CONFLICT',
    );
    const linkedOutputs = await client.query(
      `SELECT count(*)::int AS count
         FROM content_generation_outputs
        WHERE run_id = $1 AND attempt_id = $2`,
      [resourceRun.id, resourceAttempt.id],
    );
    assert.equal(linkedOutputs.rows[0].count, 2);

    const derivedRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'lesson_plan',
      policyVersion: 'integration-v1',
      idempotencyKey: 'derived-output-run',
    });
    const derivedAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: derivedRun.id,
      idempotencyKey: 'derived-output-attempt',
    });
    const derivedResolution = await service.resolveDerivedRevision({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: derivedRun.id,
      attemptId: derivedAttempt.id,
      sourceRevisionId: outputs.outputs[0].revision.id,
      resolutionKey: 'derived-output-resolution',
    });
    assert.equal(derivedResolution.resolution_status, 'authorized');
    await service.startProviderAttempt({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: derivedRun.id,
      attemptId: derivedAttempt.id,
      inputs: [{
        resolutionId: derivedResolution.id,
        inputKind: 'revision_content',
        includedContentHash: outputs.outputs[0].revision.content_hash,
        contentLengthBytes: 18,
      }],
    });
    const derivedRunArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: derivedRun.id,
    });
    const derivedOutputItem = await service.createItem({
      ownerUserId: teacherId,
      artifactId: derivedRunArtifact.artifact.id,
      itemType: 'document',
      itemKey: 'copied-derived-outline',
    });
    await client.query(
      `UPDATE class_learning_resources
          SET ai_processing_allowed = false
        WHERE id = $1`,
      [resourceId],
    );
    const derivedOutput = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: derivedRun.id,
      attemptId: derivedAttempt.id,
      outputs: [{
        outputKey: 'copied-derived-outline',
        artifactId: derivedRunArtifact.artifact.id,
        itemId: derivedOutputItem.id,
        itemType: 'document',
        operationKey: 'derived-output-revision',
        contentHash: hashContent('derived outline'),
        contentSnapshot: { format: 'derived-outline' },
      }],
    });
    assert.equal(derivedOutput.outputs[0].revision.provenance_status, 'traced');
    const reviewStatusUpdate = await client.query(
      `UPDATE content_provenance_artifacts
          SET status = 'review_required'
        WHERE id = $1
        RETURNING status`,
      [derivedRunArtifact.artifact.id],
    );
    assert.equal(reviewStatusUpdate.rows[0].status, 'review_required');

    const failedRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'chat',
      policyVersion: 'integration-v1',
      idempotencyKey: 'started-failure-run',
    });
    const startedFailureAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: failedRun.id,
      idempotencyKey: 'started-failure-attempt',
    });
    const promptResolution = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: failedRun.id,
      attemptId: startedFailureAttempt.id,
      resolutionKey: 'started-failure-prompt',
    });
    const failedManifest = await service.startProviderAttempt({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: failedRun.id,
      attemptId: startedFailureAttempt.id,
      inputs: [{
        resolutionId: promptResolution.id,
        inputKind: 'user_prompt',
        includedContentHash: hashContent('test prompt'),
        contentLengthBytes: 11,
      }],
    });
    await service.failGenerationAttempt({
      actorUserId: teacherId,
      runId: failedRun.id,
      attemptId: startedFailureAttempt.id,
      errorCode: 'TEST_PROVIDER_FAILURE',
    });
    const failedAttempt = await client.query(
      `SELECT status, manifest_hash, provider_request_started_at
         FROM content_generation_attempts
        WHERE id = $1`,
      [startedFailureAttempt.id],
    );
    assert.equal(failedAttempt.rows[0].status, 'failed');
    assert.equal(failedAttempt.rows[0].manifest_hash, failedManifest.manifestHash);
    assert.ok(failedAttempt.rows[0].provider_request_started_at);

    const queuedAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: deniedRun.id,
      idempotencyKey: 'never-started-attempt',
    });
    await service.failGenerationAttempt({
      actorUserId: teacherId,
      runId: deniedRun.id,
      attemptId: queuedAttempt.id,
      errorCode: 'TEST_NOT_STARTED',
    });
    const noManifest = await client.query(
      `SELECT manifest_hash, provider_request_started_at
         FROM content_generation_attempts
        WHERE id = $1`,
      [queuedAttempt.id],
    );
    assert.equal(noManifest.rows[0].manifest_hash, null);
    assert.equal(noManifest.rows[0].provider_request_started_at, null);
    const queuedInputs = await client.query(
      'SELECT count(*)::int AS count FROM generation_attempt_inputs WHERE attempt_id = $1',
      [queuedAttempt.id],
    );
    assert.equal(queuedInputs.rows[0].count, 0);

    await client.query(
      `UPDATE class_learning_resources SET ai_processing_allowed = true WHERE id = $1`,
      [resourceId],
    );
    await client.query(
      `UPDATE class_learning_resource_versions SET ai_processing_allowed = true WHERE id = $1`,
      [resourceVersionId],
    );
    const questionRightsRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'questions',
      policyVersion: 'integration-v1',
      idempotencyKey: 'resource-question-save-run',
    });
    const questionRightsArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: questionRightsRun.id,
    });
    const questionRightsAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: questionRightsRun.id,
      idempotencyKey: 'resource-question-save-attempt',
    });
    const questionRightsResolution = await service.resolveLibrarySource({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: questionRightsRun.id,
      attemptId: questionRightsAttempt.id,
      resourceId,
      resolutionKey: 'resource-question-save-source',
    });
    const questionRightsPrompt = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: questionRightsRun.id,
      attemptId: questionRightsAttempt.id,
      resolutionKey: 'resource-question-save-prompt',
    });
    await service.startProviderAttempt({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: questionRightsRun.id,
      attemptId: questionRightsAttempt.id,
      inputs: [
        {
          resolutionId: questionRightsPrompt.id,
          inputKind: 'user_prompt',
          includedContentHash: hashContent('Generate a resource-based question.'),
          contentLengthBytes: Buffer.byteLength('Generate a resource-based question.', 'utf8'),
        },
        {
          resolutionId: questionRightsResolution.id,
          inputKind: 'resource_segment',
          segmentId: `${resourceVersionId}:question`,
          includedContentHash: hashContent('authorized resource segment'),
          contentLengthBytes: Buffer.byteLength('authorized resource segment', 'utf8'),
        },
      ],
    });
    const resourceQuestion = {
      id: stableUuid('question-output-item', `${questionRightsAttempt.id}:question-1`),
      type: 'multiple-choice',
      question: 'Resource-derived question?',
      options: ['A', 'B', 'C', 'D'],
      correctIndex: 0,
      correctAnswer: 'A',
      explanation: 'A is correct.',
      difficulty: 'medium',
      points: 1,
    };
    const questionRightsOutput = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: questionRightsRun.id,
      attemptId: questionRightsAttempt.id,
      outputs: [{
        outputKey: 'question-1',
        artifactId: questionRightsArtifact.artifact.id,
        itemId: resourceQuestion.id,
        itemType: 'question',
        itemKey: 'question-1',
        operationKey: `${questionRightsAttempt.id}:question-1`,
        contentHash: hashContent(resourceQuestion),
        contentSnapshot: {
          format: 'question-v1',
          questionId: resourceQuestion.id,
          contentHash: hashContent(resourceQuestion),
        },
        outputPayload: resourceQuestion,
      }],
    });
    const schoolService = require('../services/school.service');
    const savedResourceAssessment = await schoolService.saveTeacherAssessment(
      { userId: teacherId, role: 'lecturer', schoolIds: [schoolId] },
      'exam',
      {
        id: 'resource-derived-question-assessment',
        title: 'Resource-derived question assessment',
        topic: 'Rights retention',
        subject: 'Mathematics',
        grade: '8',
        questions: [resourceQuestion],
        generation: {
          runId: questionRightsRun.id,
          attemptId: questionRightsAttempt.id,
          outputs: [{
            outputId: questionRightsOutput.outputs[0].id,
            questionId: resourceQuestion.id,
          }],
        },
      },
    );
    assert.equal(savedResourceAssessment.questions.length, 1);

    const resourceChatConversationId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_conversations (id, user_id, user_role, title)
       VALUES ($1, $2, 'lecturer', 'Resource-derived chat')`,
      [resourceChatConversationId, teacherId],
    );
    const resourceChatRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'chat',
      policyVersion: 'chat-v1',
      idempotencyKey: 'resource-derived-chat-run',
      chatConversationId: resourceChatConversationId,
    });
    const resourceChatArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: resourceChatRun.id,
    });
    const resourceChatAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: resourceChatRun.id,
      idempotencyKey: 'resource-derived-chat-attempt',
    });
    const resourceChatPrompt = 'Explain this learning resource.';
    const resourceChatPromptResolution = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: resourceChatRun.id,
      attemptId: resourceChatAttempt.id,
      resolutionKey: 'resource-derived-chat-prompt',
    });
    const resourceChatSource = await service.resolveLibrarySource({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: resourceChatRun.id,
      attemptId: resourceChatAttempt.id,
      resourceId,
      resolutionKey: 'resource-derived-chat-source',
    });
    await service.startProviderAttempt({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: resourceChatRun.id,
      attemptId: resourceChatAttempt.id,
      inputs: [
        {
          resolutionId: resourceChatPromptResolution.id,
          inputKind: 'user_prompt',
          includedContentHash: hashContent(resourceChatPrompt),
          contentLengthBytes: Buffer.byteLength(resourceChatPrompt, 'utf8'),
        },
        {
          resolutionId: resourceChatSource.id,
          inputKind: 'resource_segment',
          segmentId: `${resourceVersionId}:chat`,
          includedContentHash: hashContent('authorized resource segment for chat'),
          contentLengthBytes: Buffer.byteLength('authorized resource segment for chat', 'utf8'),
        },
      ],
    });
    const resourceChatReply = 'A summary based on the learning resource.';
    const resourceChatPayload = { reply: resourceChatReply };
    const resourceChatOutput = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: resourceChatRun.id,
      attemptId: resourceChatAttempt.id,
      outputs: [{
        outputKey: 'chat-reply',
        artifactId: resourceChatArtifact.artifact.id,
        itemId: randomUUID(),
        itemType: 'chat_message',
        itemKey: 'resource-chat-reply',
        operationKey: 'resource-derived-chat-output',
        contentHash: hashContent(resourceChatPayload),
        contentSnapshot: { format: 'chat-reply-v1' },
        outputPayload: resourceChatPayload,
      }],
    });
    const resourceChatUserMessageId = randomUUID();
    const resourceChatAssistantMessageId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content)
       VALUES ($1, $2, 'user', $3), ($4, $2, 'assistant', $5)`,
      [
        resourceChatUserMessageId,
        resourceChatConversationId,
        resourceChatPrompt,
        resourceChatAssistantMessageId,
        resourceChatReply,
      ],
    );
    await client.query('BEGIN');
    try {
      await service.persistChatTurnLineage({
        actor: { userId: teacherId, role: 'lecturer' },
        conversationId: resourceChatConversationId,
        runId: resourceChatRun.id,
        attemptId: resourceChatAttempt.id,
        outputId: resourceChatOutput.outputs[0].id,
        userMessageId: resourceChatUserMessageId,
        assistantMessageId: resourceChatAssistantMessageId,
        client,
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }

    await client.query(
      `UPDATE class_learning_resources SET ai_processing_allowed = false WHERE id = $1`,
      [resourceId],
    );
    await client.query(
      `UPDATE class_learning_resource_versions SET ai_processing_allowed = false WHERE id = $1`,
      [resourceVersionId],
    );
    const revokedCount = await service.markResourceDerivativesReviewRequired(resourceId);
    assert.ok(revokedCount.updatedArtifacts >= 1);
    const reviewArtifact = await service.getArtifact(teacherId, resourceRunArtifact.artifact.id);
    assert.equal(reviewArtifact.status, 'review_required');
    const downstreamArtifact = await service.getArtifact(teacherId, derivedRunArtifact.artifact.id);
    assert.equal(downstreamArtifact.status, 'review_required');
    const resourceChatRunStatus = await service.getArtifact(teacherId, resourceChatArtifact.artifact.id);
    assert.equal(resourceChatRunStatus.status, 'review_required');
    const resourceChatMessageStatus = await client.query(
      `SELECT artifact.status
         FROM ai_chat_messages message
         JOIN content_provenance_artifacts artifact ON artifact.id = message.provenance_artifact_id
        WHERE message.id = $1`,
      [resourceChatAssistantMessageId],
    );
    assert.equal(resourceChatMessageStatus.rows[0].status, 'review_required');
    await assert.rejects(
      service.getGenerationRunOutputs({
        actorUserId: teacherId,
        runId: resourceChatRun.id,
        endpoint: 'chat',
      }),
      (error) => error.code === 'PROVENANCE_REUSE_REVIEW_REQUIRED',
    );
    const savedAssessmentStatus = await client.query(
      `SELECT artifact.status, count(revision.id)::int AS revision_count
         FROM teacher_assessments assessment
         JOIN content_provenance_artifacts artifact ON artifact.id = assessment.provenance_artifact_id
         JOIN content_items item ON item.artifact_id = artifact.id AND item.item_type = 'question'
         JOIN content_revisions revision ON revision.item_id = item.id
        WHERE assessment.teacher_user_id = $1 AND assessment.client_id = $2
        GROUP BY artifact.status`,
      [teacherId, 'resource-derived-question-assessment'],
    );
    assert.equal(savedAssessmentStatus.rows[0].status, 'review_required');
    assert.equal(savedAssessmentStatus.rows[0].revision_count, 1);
    await assert.rejects(
      schoolService.saveTeacherAssessment(
        { userId: teacherId, role: 'lecturer', schoolIds: [schoolId] },
        'exam',
        {
          id: 'resource-revoked-question-assessment',
          title: 'Resource-revoked question assessment',
          topic: 'Rights revocation',
          subject: 'Mathematics',
          grade: '8',
          questions: [resourceQuestion],
          generation: {
            runId: questionRightsRun.id,
            attemptId: questionRightsAttempt.id,
            outputs: [{
              outputId: questionRightsOutput.outputs[0].id,
              questionId: resourceQuestion.id,
            }],
          },
        },
      ),
      (error) => error.code === 'PROVENANCE_REUSE_REVIEW_REQUIRED',
    );
    const retainedRevokedOutput = await client.query(
      `SELECT count(*)::int AS count
         FROM content_generation_outputs
        WHERE id = $1 AND revision_id = $2`,
      [questionRightsOutput.outputs[0].id, questionRightsOutput.outputs[0].revision.id],
    );
    assert.equal(retainedRevokedOutput.rows[0].count, 1);
    const reviewAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: deniedRun.id,
      idempotencyKey: 'review-required-derived-attempt',
    });
    const reviewResolution = await service.resolveDerivedRevision({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: deniedRun.id,
      attemptId: reviewAttempt.id,
      sourceRevisionId: outputs.outputs[0].revision.id,
      resolutionKey: 'review-required-derived-source',
    });
    assert.equal(reviewResolution.resolution_status, 'denied');

    await assert.rejects(
      client.query('DELETE FROM content_revisions WHERE id = $1', [outputs.outputs[0].revision.id]),
      assertImmutableRejection,
    );
    await assert.rejects(
      client.query('DELETE FROM class_learning_resource_versions WHERE id = $1', [resourceVersionId]),
      (error) => error.code === '23503',
    );

    await client.query(
      `CREATE FUNCTION provenance_test_fail_revision_insert()
       RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         RAISE EXCEPTION 'forced provenance rollback' USING ERRCODE = '23514';
       END;
       $$`,
    );
    await client.query(
      `CREATE TRIGGER provenance_test_fail_revision_insert
       BEFORE INSERT ON content_revisions
       FOR EACH ROW EXECUTE FUNCTION provenance_test_fail_revision_insert()`,
    );
    await assert.rejects(
      service.createArtifactForTarget({
        ownerUserId: teacherId,
        targetKind: 'teacher_lesson_drafts',
        targetId: rollbackDraftId,
        contentHash: hashContent('rollback'),
      }),
      (error) => error.code === 'PROVENANCE_INTEGRITY_VIOLATION',
    );
    const rolledBackTarget = await client.query(
      `SELECT provenance_artifact_id FROM teacher_lesson_drafts WHERE id = $1`,
      [rollbackDraftId],
    );
    assert.equal(rolledBackTarget.rows[0].provenance_artifact_id, null);
    await client.query('DROP TRIGGER provenance_test_fail_revision_insert ON content_revisions');
    await client.query('DROP FUNCTION provenance_test_fail_revision_insert()');
  } finally {
    await client.query('DROP TRIGGER IF EXISTS provenance_test_fail_revision_insert ON content_revisions');
    await client.query('DROP FUNCTION IF EXISTS provenance_test_fail_revision_insert()');
    client.release();
  }
});

test('teacher assignment revocation marks dependent generation artifacts for review and blocks replay', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  const servicePool = () => ({
    connect: connectToSchema,
    query: async (sql, values) => {
      const scopedClient = await connectToSchema();
      try {
        return await scopedClient.query(sql, values);
      } finally {
        scopedClient.release();
      }
    },
  });
  const provenance = createContentProvenanceService(servicePool);
  const adminSchoolService = createAdminSchoolService(servicePool, provenance);

  try {
    const schoolId = await insertSchool(client);
    const adminId = await insertUser(client, 'admin', 'system');
    const teacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, membershipId, schoolId],
    );
    const { classId } = await insertClass(client, schoolId, {
      code: 'ASSIGNMENT-REVOCATION',
      name: 'Assignment revocation integration',
    });
    const subjectId = await insertSchoolSubject(client, schoolId, 'Science');
    await client.query(
      `INSERT INTO class_subjects (class_id, school_id, subject, school_subject_id)
       VALUES ($1, $2, 'Science', $3)`,
      [classId, schoolId, subjectId],
    );
    const assignmentId = randomUUID();
    await client.query(
      `INSERT INTO teacher_class_assignments
         (id, class_id, teacher_user_id, school_id, subject, school_subject_id, assigned_by)
       VALUES ($1, $2, $3, $4, 'Science', $5, $6)`,
      [assignmentId, classId, teacherId, schoolId, subjectId, adminId],
    );

    const resourceId = randomUUID();
    const resourceVersionId = randomUUID();
    await client.query(
      `INSERT INTO class_learning_resources
         (id, class_id, school_id, teacher_user_id, subject, academic_year, semester,
          chapter, lesson, title, content, source_type, copyright_status, access_scope,
          ai_processing_allowed)
       VALUES ($1, $2, $3, $4, 'Science', '2026-2027', 'Kỳ 1',
               'Chapter 1', 'Lesson 1', 'Assignment rights resource', 'test content',
               'self_authored', 'teacher_declared', 'class', true)`,
      [resourceId, classId, schoolId, teacherId],
    );
    await client.query(
      `INSERT INTO class_learning_resource_versions
         (id, resource_id, version_no, created_by, change_kind, history_origin,
          subject, academic_year, semester, chapter, lesson, title, resource_type,
          content, source_type, copyright_status, access_scope, ai_processing_allowed)
       SELECT $1, resource.id, 1, $2, 'created', 'application',
              resource.subject, resource.academic_year, resource.semester,
              resource.chapter, resource.lesson, resource.title, resource.resource_type,
              resource.content, resource.source_type, resource.copyright_status,
              resource.access_scope, resource.ai_processing_allowed
         FROM class_learning_resources resource
        WHERE resource.id = $3`,
      [resourceVersionId, teacherId, resourceId],
    );

    const run = await provenance.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'chat',
      policyVersion: 'assignment-revocation-integration-v1',
      idempotencyKey: 'assignment-revocation-run',
      requestHash: hashContent('assignment revocation request'),
    });
    const runArtifact = await provenance.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: run.id,
    });
    const attempt = await provenance.createGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      idempotencyKey: 'assignment-revocation-attempt',
    });
    const prompt = await provenance.recordUserPrompt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      resolutionKey: 'assignment-revocation-prompt',
    });
    const resolution = await provenance.resolveLibrarySource({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: run.id,
      attemptId: attempt.id,
      resourceId,
      resolutionKey: 'assignment-revocation-resource',
      expectedVersionId: resourceVersionId,
    });
    assert.equal(resolution.resolution_status, 'authorized');
    await provenance.startProviderAttempt({
      actor: { userId: teacherId, role: 'lecturer' },
      runId: run.id,
      attemptId: attempt.id,
      inputs: [
        {
          resolutionId: prompt.id,
          inputKind: 'user_prompt',
          includedContentHash: hashContent('Summarize the science resource.'),
          contentLengthBytes: Buffer.byteLength('Summarize the science resource.'),
        },
        {
          resolutionId: resolution.id,
          inputKind: 'resource_segment',
          segmentId: `${resourceVersionId}:summary`,
          includedContentHash: hashContent('authorized science resource segment'),
          contentLengthBytes: Buffer.byteLength('authorized science resource segment'),
        },
      ],
    });
    const item = await provenance.createItem({
      ownerUserId: teacherId,
      artifactId: runArtifact.artifact.id,
      itemType: 'document',
      itemKey: 'science-summary',
    });
    const completed = await provenance.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      outputs: [{
        outputKey: 'science-summary',
        artifactId: runArtifact.artifact.id,
        itemId: item.id,
        itemType: 'document',
        itemKey: 'science-summary',
        operationKey: 'assignment-revocation-output',
        contentHash: hashContent({ text: 'Generated science summary.' }),
        contentSnapshot: { format: 'text-v1' },
        outputPayload: { text: 'Generated science summary.' },
      }],
    });

    const schoolService = require('../services/school.service');
    const assessment = await schoolService.saveTeacherAssessment(
      { userId: teacherId, role: 'lecturer', schoolIds: [schoolId] },
      'assignment',
      {
        id: `rights-read-${randomUUID()}`,
        title: 'Rights read assessment',
        subject: 'Science',
        grade: 'Khối 8',
        topic: 'Rights review',
        questions: [{ id: 'rights-question', question: 'Derived question?', options: ['A'] }],
      },
    );
    const assessmentRow = await client.query(
      `SELECT id, provenance_artifact_id
         FROM teacher_assessments
        WHERE teacher_user_id = $1 AND kind = 'assignment' AND client_id = $2`,
      [teacherId, assessment.id],
    );
    const assessmentItems = await client.query(
      `SELECT id, item_type
         FROM content_items
        WHERE artifact_id = $1 AND item_type IN ('assessment', 'question')
        ORDER BY item_type`,
      [assessmentRow.rows[0].provenance_artifact_id],
    );
    const assessmentItem = assessmentItems.rows.find((item) => item.item_type === 'assessment');
    const questionItem = assessmentItems.rows.find((item) => item.item_type === 'question');
    const sourceQuestionRevision = await client.query(
      `SELECT id
         FROM content_revisions
        WHERE item_id = $1
        ORDER BY revision_no DESC
        LIMIT 1`,
      [questionItem.id],
    );
    const copiedQuestion = await provenance.createRevision({
      ownerUserId: teacherId,
      artifactId: assessmentRow.rows[0].provenance_artifact_id,
      itemId: questionItem.id,
      operationKey: `rights-read-question:${randomUUID()}`,
      contentHash: hashContent('derived question metadata'),
      contentSnapshot: { format: 'question-v1' },
      changeKind: 'copied',
      parentRevisionId: sourceQuestionRevision.rows[0].id,
      sourceRevisionId: completed.outputs[0].revision.id,
      relationType: 'copied_from',
    });
    const assessmentRevision = await client.query(
      `SELECT id
         FROM content_revisions
        WHERE item_id = $1
        ORDER BY revision_no DESC
        LIMIT 1`,
      [assessmentItem.id],
    );
    await provenance.createAssessmentRevision({
      ownerUserId: teacherId,
      artifactId: assessmentRow.rows[0].provenance_artifact_id,
      assessmentItemId: assessmentItem.id,
      orderedQuestionItemIds: [questionItem.id],
      operationKey: `rights-read-membership:${randomUUID()}`,
      contentHash: hashContent('rights assessment revision'),
      contentSnapshot: { format: 'teacher-assessment-v1' },
      parentRevisionId: assessmentRevision.rows[0].id,
    });
    assert.ok(copiedQuestion.id);
    const authorizedSourceRead = await provenance.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'assignment',
      clientId: assessment.id,
    });
    const authorizedSource = authorizedSourceRead.membership.questions[0].sources.find(
      (source) => source.sourceKind === 'library_resource',
    );
    assert.equal(authorizedSource.currentRights.status, 'allowed');
    assert.equal(authorizedSource.resource.id, resourceId);
    assert.equal(authorizedSource.capturedRights.versionId, resourceVersionId);

    const assignment = await adminSchoolService.revokeAssignment(
      { userId: adminId, role: 'admin', adminScope: 'system', schoolIds: [] },
      schoolId,
      assignmentId,
    );
    assert.ok(assignment.revoked_at);
    const artifact = await provenance.getArtifact(teacherId, runArtifact.artifact.id);
    assert.equal(artifact.status, 'review_required');
    const assessmentRead = await provenance.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'assignment',
      clientId: assessment.id,
    });
    assert.equal(assessmentRead.artifact.rights.reviewRequired, true);
    const restrictedSource = assessmentRead.membership.questions[0].sources.find(
      (source) => source.sourceKind === 'library_resource',
    );
    assert.deepEqual(restrictedSource.currentRights, { status: 'unavailable' });
    assert.equal('resource' in restrictedSource, false);
    assert.equal('capturedRights' in restrictedSource, false);
    assert.equal(JSON.stringify(restrictedSource).includes(resourceId), false);
    await assert.rejects(
      provenance.getGenerationRunOutputs({
        actorUserId: teacherId,
        runId: run.id,
        endpoint: 'chat',
      }),
      (error) => error.code === 'PROVENANCE_REUSE_REVIEW_REQUIRED',
    );
    const retainedOutput = await client.query(
      `SELECT count(*)::int AS count
         FROM content_generation_outputs
        WHERE id = $1 AND run_id = $2 AND revision_id = $3`,
      [completed.outputs[0].id, run.id, completed.outputs[0].revision.id],
    );
    assert.equal(retainedOutput.rows[0].count, 1);
  } finally {
    client.release();
  }
});

test('provenance read APIs scope drafts, paginate revisions, and use assessment membership', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  const servicePool = () => ({
    connect: connectToSchema,
    query: async (sql, values) => {
      const scopedClient = await connectToSchema();
      try {
        return await scopedClient.query(sql, values);
      } finally {
        scopedClient.release();
      }
    },
  });
  const service = createContentProvenanceService(servicePool);

  try {
    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer');
    const otherTeacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, membershipId, schoolId],
    );
    const teacherAuth = { userId: teacherId, role: 'lecturer', schoolIds: [schoolId] };
    const draftId = randomUUID();
    await client.query(
      `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
       VALUES ($1, $2, 'Read API draft', '{}'::jsonb)`,
      [draftId, teacherId],
    );
    const firstDraftRevision = await service.persistTeacherLessonDraftRevision({
      ownerUserId: teacherId,
      targetId: draftId,
      contentHash: hashContent('draft read revision one'),
      targetIsNew: true,
    });
    const secondDraftRevision = await service.persistTeacherLessonDraftRevision({
      ownerUserId: teacherId,
      targetId: draftId,
      contentHash: hashContent('draft read revision two'),
    });
    const draftProvenance = await service.getTeacherLessonDraftProvenance({
      ownerUserId: teacherId,
      targetId: draftId,
    });
    assert.equal(draftProvenance.currentRevision.id, secondDraftRevision.revision.id);
    assert.equal(draftProvenance.generation, null);
    assert.deepEqual(draftProvenance.sources, []);
    assert.deepEqual(Object.keys(draftProvenance.currentRevision.metadata), ['format', 'contentHash']);
    assert.equal(draftProvenance.rights.reviewRequired, false);
    await assert.rejects(
      service.getTeacherLessonDraftProvenance({ ownerUserId: otherTeacherId, targetId: draftId }),
      (error) => error.status === 404,
    );

    const firstPage = await service.listTeacherLessonDraftRevisions({
      ownerUserId: teacherId,
      targetId: draftId,
      limit: 1,
    });
    assert.deepEqual(firstPage.revisions.map((revision) => revision.revisionNo), [2]);
    assert.equal(firstPage.currentRevisionId, secondDraftRevision.revision.id);
    assert.equal(firstPage.nextBeforeRevisionNo, 2);
    const secondPage = await service.listTeacherLessonDraftRevisions({
      ownerUserId: teacherId,
      targetId: draftId,
      beforeRevisionNo: firstPage.nextBeforeRevisionNo,
      limit: 1,
    });
    assert.deepEqual(secondPage.revisions.map((revision) => revision.revisionNo), [1]);
    assert.equal(secondPage.nextBeforeRevisionNo, null);
    assert.equal(secondPage.revisions[0].id, firstDraftRevision.revision.id);
    assert.equal(
      JSON.stringify([...firstPage.revisions, ...secondPage.revisions]).includes('draft read revision'),
      false,
    );

    const emptyDraftId = randomUUID();
    const emptyArtifactId = randomUUID();
    await client.query(
      `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
       VALUES ($1, $2, 'Empty history draft', '{}'::jsonb)`,
      [emptyDraftId, teacherId],
    );
    await client.query(
      `INSERT INTO content_provenance_artifacts (id, target_kind, target_id, owner_user_id)
       VALUES ($1, 'teacher_lesson_drafts', $2, $3)`,
      [emptyArtifactId, emptyDraftId, teacherId],
    );
    await client.query(
      `UPDATE teacher_lesson_drafts SET provenance_artifact_id = $2 WHERE id = $1`,
      [emptyDraftId, emptyArtifactId],
    );
    await client.query(
      `INSERT INTO content_items (id, artifact_id, item_type, item_key)
       VALUES ($1, $2, 'document', 'root')`,
      [randomUUID(), emptyArtifactId],
    );
    const emptyHistory = await service.listTeacherLessonDraftRevisions({
      ownerUserId: teacherId,
      targetId: emptyDraftId,
    });
    assert.equal(emptyHistory.currentRevisionId, null);
    assert.deepEqual(emptyHistory.revisions, []);
    assert.equal(emptyHistory.nextBeforeRevisionNo, null);
    const emptyProvenance = await service.getTeacherLessonDraftProvenance({
      ownerUserId: teacherId,
      targetId: emptyDraftId,
    });
    assert.equal(emptyProvenance.currentRevision, null);
    assert.equal(emptyProvenance.generation, null);

    const unsafeSnapshotDraftId = randomUUID();
    const unsafeSnapshotArtifactId = randomUUID();
    const unsafeSnapshotItemId = randomUUID();
    const unsafeSnapshotRevisionId = randomUUID();
    await client.query(
      `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
       VALUES ($1, $2, 'Legacy snapshot draft', '{}'::jsonb)`,
      [unsafeSnapshotDraftId, teacherId],
    );
    await client.query(
      `INSERT INTO content_provenance_artifacts
         (id, target_kind, target_id, owner_user_id, status)
       VALUES ($1, 'teacher_lesson_drafts', $2, $3, 'unknown_legacy')`,
      [unsafeSnapshotArtifactId, unsafeSnapshotDraftId, teacherId],
    );
    await client.query(
      `UPDATE teacher_lesson_drafts SET provenance_artifact_id = $2 WHERE id = $1`,
      [unsafeSnapshotDraftId, unsafeSnapshotArtifactId],
    );
    await client.query(
      `INSERT INTO content_items (id, artifact_id, item_type, item_key)
       VALUES ($1, $2, 'document', 'root')`,
      [unsafeSnapshotItemId, unsafeSnapshotArtifactId],
    );
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, change_kind,
          provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'document', 1, 'unknown_legacy',
               'unknown_legacy', $4, $5::jsonb, $6)`,
      [
        unsafeSnapshotRevisionId,
        unsafeSnapshotArtifactId,
        unsafeSnapshotItemId,
        hashContent('private legacy snapshot'),
        JSON.stringify('private legacy snapshot'),
        teacherId,
      ],
    );
    const unsafeSnapshotRead = await service.getTeacherLessonDraftProvenance({
      ownerUserId: teacherId,
      targetId: unsafeSnapshotDraftId,
    });
    assert.deepEqual(unsafeSnapshotRead.currentRevision.metadata, {});
    assert.equal(JSON.stringify(unsafeSnapshotRead).includes('private legacy snapshot'), false);
    const unsafeSnapshotHistory = await service.listTeacherLessonDraftRevisions({
      ownerUserId: teacherId,
      targetId: unsafeSnapshotDraftId,
      limit: 1,
    });
    assert.deepEqual(unsafeSnapshotHistory.revisions[0].contentSnapshot, {});

    const legacyDraftId = randomUUID();
    await client.query(
      `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
       VALUES ($1, $2, 'Legacy draft', '{}'::jsonb)`,
      [legacyDraftId, teacherId],
    );
    await service.persistTeacherLessonDraftRevision({
      ownerUserId: teacherId,
      targetId: legacyDraftId,
      contentHash: hashContent('legacy draft content hash'),
    });
    const legacyDraftRead = await service.getTeacherLessonDraftProvenance({
      ownerUserId: teacherId,
      targetId: legacyDraftId,
    });
    assert.equal(legacyDraftRead.artifact.status, 'active');
    assert.equal(legacyDraftRead.currentRevision.provenanceStatus, 'unknown_legacy');

    const schoolService = require('../services/school.service');
    const savedAssessment = await schoolService.saveTeacherAssessment(teacherAuth, 'assignment', {
      id: `read-api-${randomUUID()}`,
      title: 'Read API assessment',
      subject: '',
      grade: 'Khối 8',
      topic: 'Provenance',
      status: 'draft',
      questions: [
        { id: 'read-question-1', question: 'Question one?', options: ['A'] },
        { id: 'read-question-2', question: 'Question two?', options: ['B'] },
      ],
    });
    const assessmentRow = await client.query(
      `SELECT id, provenance_artifact_id
         FROM teacher_assessments
        WHERE teacher_user_id = $1 AND kind = 'assignment' AND client_id = $2`,
      [teacherId, savedAssessment.id],
    );
    assert.equal(assessmentRow.rowCount, 1);
    const assessmentProvenance = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'assignment',
      clientId: savedAssessment.id,
      questionsLimit: 1,
    });
    assert.equal(assessmentProvenance.membership.total, 2);
    assert.equal(assessmentProvenance.membership.questions.length, 1);
    const firstQuestion = assessmentProvenance.membership.questions[0];
    assert.equal(firstQuestion.position, 1);
    assert.equal(firstQuestion.changeKind, 'user_edited');

    const sourceClaim = await service.createSourceClaim({
      ownerUserId: teacherId,
      idempotencyKey: `read-api-claim:${randomUUID()}`,
      claim: {
        sourceKind: 'external_url_claim',
        title: 'Teacher-declared source',
        author: 'Declared author',
        sourceUrl: 'https://example.invalid/source',
        licenseType: 'Declared license',
      },
    });
    await service.attachSourceClaim({
      ownerUserId: teacherId,
      artifactId: assessmentRow.rows[0].provenance_artifact_id,
      itemId: firstQuestion.itemId,
      revisionId: firstQuestion.revisionId,
      sourceClaimId: sourceClaim.id,
    });
    const assessmentSecondPage = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'assignment',
      clientId: savedAssessment.id,
      questionsAfterPosition: firstQuestion.position,
      questionsLimit: 1,
    });
    assert.equal(assessmentSecondPage.membership.questions[0].position, 2);
    assert.notEqual(assessmentSecondPage.membership.questions[0].revisionId, firstQuestion.revisionId);
    const firstQuestionWithSource = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'assignment',
      clientId: savedAssessment.id,
      questionsLimit: 1,
    });
    assert.equal(firstQuestionWithSource.membership.questions[0].sources[0].verificationStatus, 'unverified');
    assert.equal(firstQuestionWithSource.membership.questions[0].sources[0].sourceClaimId, sourceClaim.id);
    await client.query(
      `UPDATE content_provenance_artifacts
          SET status = 'review_required'
        WHERE id = $1`,
      [assessmentRow.rows[0].provenance_artifact_id],
    );
    const reviewRequired = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'assignment',
      clientId: savedAssessment.id,
      questionsLimit: 1,
    });
    assert.equal(reviewRequired.artifact.rights.reviewRequired, true);
    await assert.rejects(
      service.getTeacherAssessmentProvenance({
        ownerUserId: otherTeacherId,
        schoolId,
        kind: 'assignment',
        clientId: savedAssessment.id,
      }),
      (error) => error.status === 404,
    );
    await assert.rejects(
      service.listTeacherLessonDraftRevisions({
        ownerUserId: teacherId,
        targetId: draftId,
        beforeRevisionNo: 'not-a-number',
      }),
      (error) => error.status === 400,
    );
  } finally {
    client.release();
  }
});

test('question generation outputs save atomically with stable question identity, revisions, and lineage', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  const servicePool = () => ({
    connect: connectToSchema,
    query: async (sql, values) => {
      const scopedClient = await connectToSchema();
      try {
        return await scopedClient.query(sql, values);
      } finally {
        scopedClient.release();
      }
    },
  });
  const service = createContentProvenanceService(servicePool);

  try {
    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, membershipId, schoolId],
    );
    const teacherAuth = { userId: teacherId, role: 'lecturer', schoolIds: [schoolId] };
    const run = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'questions',
      policyVersion: 'question-save-integration-v1',
      idempotencyKey: 'question-save-run',
      requestHash: hashContent('question-save-request'),
    });
    const runArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: run.id,
    });
    const attempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      idempotencyKey: 'question-save-attempt',
    });
    const prompt = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      resolutionKey: 'question-save-prompt',
    });
    await service.startProviderAttempt({
      actor: teacherAuth,
      runId: run.id,
      attemptId: attempt.id,
      inputs: [{
        resolutionId: prompt.id,
        inputKind: 'user_prompt',
        includedContentHash: hashContent('Create two questions.'),
        contentLengthBytes: Buffer.byteLength('Create two questions.', 'utf8'),
      }],
    });
    const questions = [1, 2].map((number) => ({
      id: stableUuid('question-output-item', `${attempt.id}:question-${number}`),
      type: 'multiple-choice',
      question: `Generated question ${number}?`,
      options: ['A', 'B', 'C', 'D'],
      correctIndex: 0,
      correctAnswer: 'A',
      explanation: 'Because A is correct.',
      difficulty: 'medium',
      points: 1,
    }));
    const questionOutputInputs = questions.map((question, index) => ({
        outputKey: `question-${index + 1}`,
        artifactId: runArtifact.artifact.id,
        itemId: question.id,
        itemType: 'question',
        itemKey: `question-${index + 1}`,
        operationKey: `${attempt.id}:question-${index + 1}`,
        contentHash: hashContent(question),
        contentSnapshot: {
          format: 'question-v1',
          questionId: question.id,
          contentHash: hashContent(question),
        },
        outputPayload: question,
      }));
    const generated = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      outputs: questionOutputInputs,
    });
    assert.equal(generated.outputs.length, 2);
    const generatedRetry = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      outputs: questionOutputInputs,
    });
    assert.deepEqual(
      generatedRetry.outputs.map((output) => output.id),
      generated.outputs.map((output) => output.id),
    );

    const imageRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'generic',
      policyVersion: 'question-image-v1',
      idempotencyKey: `question-image:${generated.outputs[0].id}`,
      requestHash: hashContent('question image prompt'),
    });
    const imageArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: imageRun.id,
    });
    const imageAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: imageRun.id,
      idempotencyKey: `${generated.outputs[0].id}:image-attempt`,
    });
    const imageSource = await service.resolveDerivedRevision({
      actor: teacherAuth,
      runId: imageRun.id,
      attemptId: imageAttempt.id,
      sourceRevisionId: generated.outputs[0].revision.id,
      resolutionKey: `question-image-source:${generated.outputs[0].id}`,
    });
    assert.equal(imageSource.resolution_status, 'authorized');
    const imageManifest = await service.startProviderAttempt({
      actor: teacherAuth,
      runId: imageRun.id,
      attemptId: imageAttempt.id,
      inputs: [{
        resolutionId: imageSource.id,
        inputKind: 'revision_content',
        segmentId: `question-output:${generated.outputs[0].id}`,
        includedContentHash: hashContent('question image prompt'),
        contentLengthBytes: Buffer.byteLength('question image prompt', 'utf8'),
      }],
    });
    const imagePayload = { mimeType: 'image/png', data: 'aW1hZ2U=', alt: 'Illustration' };
    const imageItemId = stableUuid('question-image-output-item', generated.outputs[0].id);
    const imageCompletionInput = {
      actorUserId: teacherId,
      runId: imageRun.id,
      attemptId: imageAttempt.id,
      responseMetadata: {
        questionOutputId: generated.outputs[0].id,
        questionRevisionId: generated.outputs[0].revision.id,
      },
      outputs: [{
        outputKey: `question-illustration:${generated.outputs[0].id}`,
        artifactId: imageArtifact.artifact.id,
        itemId: imageItemId,
        itemType: 'document',
        itemKey: `illustration-${generated.outputs[0].id}`,
        operationKey: `${imageAttempt.id}:illustration`,
        contentHash: hashContent(imagePayload),
        contentSnapshot: {
          format: 'question-illustration-v1',
          questionId: questions[0].id,
          outputKey: `question-illustration:${generated.outputs[0].id}`,
          contentHash: hashContent(imagePayload),
        },
        outputPayload: imagePayload,
      }],
    };
    await client.query(
      `CREATE FUNCTION provenance_test_fail_image_output()
       RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         IF NEW.run_id = '${imageRun.id}'::uuid THEN
           RAISE EXCEPTION 'forced image output persistence failure' USING ERRCODE = '23514';
         END IF;
         RETURN NEW;
       END;
       $$`,
    );
    try {
      await client.query(
        `CREATE TRIGGER provenance_test_fail_image_output
         BEFORE INSERT ON content_generation_outputs
         FOR EACH ROW EXECUTE FUNCTION provenance_test_fail_image_output()`,
      );
      await assert.rejects(
        service.completeGenerationAttempt(imageCompletionInput),
        (error) => error.code === 'PROVENANCE_INTEGRITY_VIOLATION',
      );
    } finally {
      await client.query('DROP TRIGGER IF EXISTS provenance_test_fail_image_output ON content_generation_outputs');
      await client.query('DROP FUNCTION IF EXISTS provenance_test_fail_image_output()');
    }
    const afterImageWriteFailure = await client.query(
      `SELECT image_attempt.status AS image_attempt_status,
              (SELECT count(*)::int FROM content_generation_outputs WHERE run_id = $1) AS image_output_count,
              (SELECT count(*)::int FROM content_generation_outputs WHERE run_id = $2) AS question_output_count
         FROM content_generation_attempts image_attempt
        WHERE image_attempt.id = $3`,
      [imageRun.id, run.id, imageAttempt.id],
    );
    assert.deepEqual(afterImageWriteFailure.rows[0], {
      image_attempt_status: 'provider_started',
      image_output_count: 0,
      question_output_count: 2,
    });
    const generatedImage = await service.completeGenerationAttempt(imageCompletionInput);
    const storedImage = await client.query(
      `SELECT image.output_key, image.output_payload, image_run.id AS image_run_id,
              image_run.endpoint,
              image_run.status AS run_status, image_run.response_metadata,
              image_attempt.id AS image_attempt_id, image_attempt.status AS attempt_status,
              image_attempt.manifest_hash, question_output.run_id AS question_run_id,
              question_output.revision_id AS question_revision_id,
              resolution.source_kind, resolution.source_revision_id,
              resolution.resolution_status, input.input_kind,
              input.included_content_hash, input.content_length_bytes
         FROM content_generation_outputs image
         JOIN content_generation_runs image_run ON image_run.id = image.run_id
         JOIN content_generation_attempts image_attempt
           ON image_attempt.id = image.attempt_id AND image_attempt.run_id = image.run_id
         JOIN generation_attempt_inputs input ON input.attempt_id = image.attempt_id
         JOIN generation_source_resolutions resolution
           ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id
         JOIN content_generation_outputs question_output
           ON question_output.id::text = image_run.response_metadata->>'questionOutputId'
        WHERE image.id = $1`,
      [generatedImage.outputs[0].id],
    );
    assert.deepEqual(storedImage.rows[0], {
      output_key: `question-illustration:${generated.outputs[0].id}`,
      output_payload: imagePayload,
      image_run_id: imageRun.id,
      endpoint: 'generic',
      run_status: 'completed',
      response_metadata: {
        questionOutputId: generated.outputs[0].id,
        questionRevisionId: generated.outputs[0].revision.id,
      },
      image_attempt_id: imageAttempt.id,
      attempt_status: 'succeeded',
      manifest_hash: imageManifest.manifestHash,
      question_run_id: run.id,
      question_revision_id: generated.outputs[0].revision.id,
      source_kind: 'derived_revision',
      source_revision_id: generated.outputs[0].revision.id,
      resolution_status: 'authorized',
      input_kind: 'revision_content',
      included_content_hash: hashContent('question image prompt'),
      content_length_bytes: Buffer.byteLength('question image prompt', 'utf8'),
    });
    assert.notEqual(storedImage.rows[0].image_run_id, storedImage.rows[0].question_run_id);
    assert.notEqual(storedImage.rows[0].image_attempt_id, attempt.id);
    await assert.rejects(
      service.attachQuestionIllustration({
        actorUserId: teacherId,
        runId: run.id,
        attemptId: attempt.id,
        questionOutputId: generated.outputs[1].id,
        imageOutputId: generatedImage.outputs[0].id,
      }),
      (error) => error.code === 'PROVENANCE_IMAGE_OUTPUT_NOT_FOUND',
    );
    const attachedImage = await service.attachQuestionIllustration({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      questionOutputId: generated.outputs[0].id,
      imageOutputId: generatedImage.outputs[0].id,
    });
    assert.equal(attachedImage.outputPayload.illustration.provenanceOutputId, generatedImage.outputs[0].id);
    const attachedImageReplay = await service.attachQuestionIllustration({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      questionOutputId: generated.outputs[0].id,
      imageOutputId: generatedImage.outputs[0].id,
    });
    assert.equal(attachedImageReplay.revisionId, attachedImage.revisionId);
    const imageRevision = await client.query(
      `SELECT revision.change_kind, revision.parent_revision_id,
              relation.source_revision_id, relation.relation_type
         FROM content_revisions revision
         JOIN content_revision_relations relation ON relation.derived_revision_id = revision.id
        WHERE revision.id = $1`,
      [attachedImage.revisionId],
    );
    assert.equal(imageRevision.rows[0].change_kind, 'ai_edited');
    assert.equal(imageRevision.rows[0].parent_revision_id, generated.outputs[0].revision.id);
    assert.equal(imageRevision.rows[0].source_revision_id, generated.outputs[0].revision.id);
    assert.equal(imageRevision.rows[0].relation_type, 'ai_edited_from');
    const imageAttackerId = await insertUser(client, 'lecturer');
    await assert.rejects(
      service.attachQuestionIllustration({
        actorUserId: imageAttackerId,
        runId: run.id,
        attemptId: attempt.id,
        questionOutputId: generated.outputs[0].id,
        imageOutputId: generatedImage.outputs[0].id,
      }),
      (error) => error.code === 'PROVENANCE_OUTPUT_NOT_FOUND',
    );
    const questionSourceRevisionIds = generated.outputs.map((output) => output.revision.id);
    questionSourceRevisionIds[0] = attachedImage.revisionId;

    const schoolService = require('../services/school.service');
    const firstRequest = {
      id: 'question-assessment-generated',
      title: 'Generated assessment',
      topic: 'Question provenance',
      subject: 'Mathematics',
      grade: '8',
      questions: [
        {
          ...questions[0],
          question: 'Teacher-edited question 1?',
          illustration: {
            ...attachedImage.outputPayload.illustration,
            dataUrl: 'data:image/jpeg;base64,aW1hZ2U=',
          },
        },
        questions[1],
      ],
      generation: {
        runId: run.id,
        attemptId: attempt.id,
        outputs: generated.outputs.map((output, index) => ({
          outputId: output.id,
          questionId: questions[index].id,
        })),
      },
    };
    const firstSave = await schoolService.saveTeacherAssessment(teacherAuth, 'exam', firstRequest);
    const assessmentRow = await client.query(
      `SELECT id, provenance_artifact_id
         FROM teacher_assessments
        WHERE teacher_user_id = $1 AND kind = 'exam' AND client_id = $2`,
      [teacherId, firstRequest.id],
    );
    assert.equal(assessmentRow.rowCount, 1);
    assert.ok(assessmentRow.rows[0].provenance_artifact_id);
    const firstQuestionItems = await client.query(
      `SELECT item.id, item.legacy_key, revision.id AS revision_id, revision.change_kind,
              relation.source_revision_id, relation.relation_type
         FROM content_items item
         JOIN LATERAL (
           SELECT id, change_kind
             FROM content_revisions
            WHERE item_id = item.id
            ORDER BY revision_no DESC
            LIMIT 1
         ) revision ON true
         LEFT JOIN content_revision_relations relation
           ON relation.derived_revision_id = revision.id
         LEFT JOIN content_generation_outputs output
           ON output.revision_id = relation.source_revision_id
        WHERE item.artifact_id = $1 AND item.item_type = 'question'
        ORDER BY output.output_key`,
      [assessmentRow.rows[0].provenance_artifact_id],
    );
    assert.equal(firstQuestionItems.rowCount, 2);
    assert.deepEqual(firstQuestionItems.rows.map((row) => row.relation_type), [
      'user_edited_from',
      'copied_from',
    ]);
    assert.deepEqual(firstQuestionItems.rows.map((row) => row.change_kind), [
      'user_edited',
      'copied',
    ]);
    assert.deepEqual(
      firstQuestionItems.rows.map((row) => row.source_revision_id),
      questionSourceRevisionIds,
    );
    const readAssessment = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'exam',
      clientId: firstRequest.id,
    });
    assert.equal(readAssessment.membership.total, 2);
    assert.deepEqual(
      readAssessment.membership.questions.map((question) => question.revisionId),
      firstQuestionItems.rows.map((question) => question.revision_id),
    );
    assert.equal(readAssessment.membership.questions[0].generation.runId, run.id);
    assert.equal(readAssessment.membership.questions[0].generation.attemptId, attempt.id);
    assert.ok(readAssessment.membership.questions[0].relations.some((relation) => (
      relation.type === 'user_edited_from'
    )));
    assert.equal(readAssessment.membership.questions[0].readyVersions.length, 0);
    assert.equal(readAssessment.membership.questions[0].pendingReady, true);
    assert.equal(JSON.stringify(readAssessment).includes('outputPayload'), false);
    assert.equal(JSON.stringify(readAssessment).includes('Create two questions.'), false);
    const readyRequest = { ...firstRequest, status: 'ready' };
    await schoolService.saveTeacherAssessment(teacherAuth, 'exam', readyRequest);
    const firstReadyHistory = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'exam',
      clientId: firstRequest.id,
    });
    assert.equal(firstReadyHistory.membership.questions[0].readyVersions.length, 1);
    assert.equal(firstReadyHistory.membership.questions[0].readyVersions[0].content.question, 'Teacher-edited question 1?');
    assert.equal(firstReadyHistory.membership.questions[0].pendingReady, false);
    const readAssessmentFirstPage = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'exam',
      clientId: firstRequest.id,
      questionsLimit: 1,
    });
    assert.equal(readAssessmentFirstPage.membership.questions[0].position, 1);
    assert.equal(readAssessmentFirstPage.membership.nextAfterPosition, 1);
    const readAssessmentSecondPage = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'exam',
      clientId: firstRequest.id,
      questionsAfterPosition: readAssessmentFirstPage.membership.nextAfterPosition,
      questionsLimit: 1,
    });
    assert.equal(readAssessmentSecondPage.membership.questions[0].position, 2);
    assert.equal(readAssessmentSecondPage.membership.nextAfterPosition, null);
    assert.ok(firstSave.questions.every((question) => (
      !questions.some((generatedQuestion) => generatedQuestion.id === question.id)
    )));

    const revisionCountsBeforeReplay = await client.query(
      `SELECT count(*)::int AS count
         FROM content_revisions
        WHERE artifact_id = $1`,
      [assessmentRow.rows[0].provenance_artifact_id],
    );
    await schoolService.saveTeacherAssessment(teacherAuth, 'exam', firstRequest);
    const revisionCountsAfterReplay = await client.query(
      `SELECT count(*)::int AS count
         FROM content_revisions
        WHERE artifact_id = $1`,
      [assessmentRow.rows[0].provenance_artifact_id],
    );
    assert.equal(revisionCountsAfterReplay.rows[0].count, revisionCountsBeforeReplay.rows[0].count);

    const revisedRequest = {
      ...readyRequest,
      questions: [
        { ...firstRequest.questions[0], question: 'Edited again after saving?' },
        firstRequest.questions[1],
      ],
    };
    await schoolService.saveTeacherAssessment(teacherAuth, 'exam', revisedRequest);
    const editedQuestionRevisions = await client.query(
      `SELECT revision.id, revision.parent_revision_id, revision.change_kind,
              relation.source_revision_id, relation.relation_type
         FROM content_items item
         JOIN content_revisions revision ON revision.item_id = item.id
         LEFT JOIN content_revision_relations relation ON relation.derived_revision_id = revision.id
        WHERE item.artifact_id = $1 AND item.id = $2
        ORDER BY revision.revision_no`,
      [assessmentRow.rows[0].provenance_artifact_id, firstQuestionItems.rows[0].id],
    );
    assert.equal(editedQuestionRevisions.rowCount, 2);
    assert.equal(editedQuestionRevisions.rows[1].parent_revision_id, editedQuestionRevisions.rows[0].id);
    assert.equal(editedQuestionRevisions.rows[1].change_kind, 'user_edited');
    assert.equal(editedQuestionRevisions.rows[1].source_revision_id, questionSourceRevisionIds[0]);
    assert.equal(editedQuestionRevisions.rows[1].relation_type, 'user_edited_from');

    const reorderedRequest = {
      ...revisedRequest,
      questions: [...revisedRequest.questions].reverse(),
    };
    await schoolService.saveTeacherAssessment(teacherAuth, 'exam', reorderedRequest);
    const latestAssessmentRevision = await client.query(
      `SELECT revision.id, member.question_item_id, member.position
         FROM content_revisions revision
         JOIN content_items assessment_item ON assessment_item.id = revision.item_id
         JOIN content_revision_members member ON member.assessment_revision_id = revision.id
        WHERE assessment_item.artifact_id = $1
          AND assessment_item.item_type = 'assessment'
          AND revision.id = (
            SELECT current_revision.id
              FROM content_revisions current_revision
             WHERE current_revision.item_id = assessment_item.id
             ORDER BY current_revision.revision_no DESC
             LIMIT 1
          )
        ORDER BY revision.revision_no DESC, member.position`,
      [assessmentRow.rows[0].provenance_artifact_id],
    );
    assert.deepEqual(latestAssessmentRevision.rows.map((row) => row.position), [1, 2]);
    assert.deepEqual(
      latestAssessmentRevision.rows.map((row) => row.question_item_id),
      [firstQuestionItems.rows[1].id, firstQuestionItems.rows[0].id],
    );
    const questionRevisionCountAfterReorder = await client.query(
      `SELECT count(*)::int AS count
          FROM content_revisions revision
          JOIN content_items item ON item.id = revision.item_id
         WHERE item.artifact_id = $1 AND item.item_type = 'question'`,
      [assessmentRow.rows[0].provenance_artifact_id],
    );
    assert.equal(
      questionRevisionCountAfterReorder.rows[0].count,
      firstQuestionItems.rowCount + 1,
    );
    let versionedRequest = reorderedRequest;
    for (let version = 0; version < 10; version += 1) {
      versionedRequest = {
        ...versionedRequest,
        questions: [
          { ...versionedRequest.questions[0], question: `Ready edit ${version + 1}?` },
          versionedRequest.questions[1],
        ],
      };
      await schoolService.saveTeacherAssessment(teacherAuth, 'exam', versionedRequest);
    }
    const retainedHistory = await service.getTeacherAssessmentProvenance({
      ownerUserId: teacherId,
      schoolId,
      kind: 'exam',
      clientId: firstRequest.id,
    });
    const retainedVersions = retainedHistory.membership.questions.find((question) => (
      question.itemId === firstQuestionItems.rows[0].id
    )).readyVersions;
    assert.equal(retainedVersions.length, 10);
    assert.equal(retainedVersions[0].readyVersionNo, 4);
    assert.equal(retainedVersions[retainedVersions.length - 1].readyVersionNo, 13);

    const copyRequest = {
      ...firstRequest,
      id: 'question-assessment-copy',
      title: 'Copied generated assessment',
    };
    await schoolService.saveTeacherAssessment(teacherAuth, 'exam', copyRequest);
    const copiedItems = await client.query(
      `SELECT item.id, item.legacy_key
         FROM teacher_assessments assessment
         JOIN content_items item ON item.artifact_id = assessment.provenance_artifact_id
         JOIN content_generation_outputs output ON output.item_id::text = item.legacy_key
        WHERE assessment.teacher_user_id = $1 AND assessment.client_id = $2
          AND item.item_type = 'question'
        ORDER BY output.output_key`,
      [teacherId, copyRequest.id],
    );
    assert.equal(copiedItems.rowCount, 2);
    assert.ok(copiedItems.rows.every((row, index) => row.id !== firstQuestionItems.rows[index].id));

    const manualCopyRequest = {
      ...firstSave,
      id: 'question-assessment-manual-copy',
      title: 'Manually copied assessment',
    };
    delete manualCopyRequest.generation;
    const manualCopy = await schoolService.saveTeacherAssessment(
      teacherAuth,
      'exam',
      manualCopyRequest,
    );
    const manualCopyLineage = await client.query(
      `SELECT item.id, revision.id AS revision_id, revision.change_kind,
              relation.source_revision_id, relation.relation_type
         FROM teacher_assessments assessment
         JOIN content_items item
           ON item.artifact_id = assessment.provenance_artifact_id
          AND item.item_type = 'question'
         JOIN content_revisions revision ON revision.item_id = item.id
         LEFT JOIN content_revision_relations relation
           ON relation.derived_revision_id = revision.id
        WHERE assessment.teacher_user_id = $1 AND assessment.client_id = $2
          AND revision.revision_no = 1
        ORDER BY item.legacy_key`,
      [teacherId, manualCopyRequest.id],
    );
    assert.equal(manualCopyLineage.rowCount, 2);
    assert.ok(manualCopyLineage.rows.every((row) => row.change_kind === 'copied'));
    assert.ok(manualCopyLineage.rows.every((row) => row.relation_type === 'copied_from'));
    assert.ok(manualCopyLineage.rows.every((row) => row.source_revision_id));

    const editedManualCopy = {
      ...manualCopy,
      questions: manualCopy.questions.map((question, index) => (
        index === 0 ? { ...question, question: `${question.question} Edited` } : question
      )),
    };
    const savedManualEdit = await schoolService.saveTeacherAssessment(
      teacherAuth,
      'exam',
      editedManualCopy,
    );
    const manualEditRevision = await client.query(
      `SELECT revision.change_kind, revision.parent_revision_id,
              relation.source_revision_id, relation.relation_type
         FROM teacher_assessments assessment
         JOIN content_items item
           ON item.artifact_id = assessment.provenance_artifact_id
          AND item.item_type = 'question'
         JOIN content_revisions revision ON revision.item_id = item.id
         LEFT JOIN content_revision_relations relation
           ON relation.derived_revision_id = revision.id
        WHERE assessment.teacher_user_id = $1 AND assessment.client_id = $2
          AND item.id = $3
        ORDER BY revision.revision_no DESC
        LIMIT 1`,
      [teacherId, manualCopyRequest.id, manualCopy.questions[0].id],
    );
    assert.equal(manualEditRevision.rows[0].change_kind, 'user_edited');
    assert.ok(manualEditRevision.rows[0].parent_revision_id);
    assert.equal(manualEditRevision.rows[0].source_revision_id, null);
    assert.equal(manualEditRevision.rows[0].relation_type, null);

    const reorderedManualCopy = {
      ...savedManualEdit,
      questions: [...savedManualEdit.questions].reverse(),
    };
    const savedReorder = await schoolService.saveTeacherAssessment(
      teacherAuth,
      'exam',
      reorderedManualCopy,
    );
    const manualCopyArtifact = await client.query(
      `SELECT provenance_artifact_id
         FROM teacher_assessments
        WHERE teacher_user_id = $1 AND client_id = $2`,
      [teacherId, manualCopyRequest.id],
    );
    const manualMembership = await client.query(
      `SELECT member.question_item_id, member.position
         FROM content_items assessment_item
         JOIN content_revisions revision ON revision.item_id = assessment_item.id
         JOIN content_revision_members member ON member.assessment_revision_id = revision.id
        WHERE assessment_item.artifact_id = $1
          AND assessment_item.item_type = 'assessment'
          AND revision.id = (
            SELECT current_revision.id
              FROM content_revisions current_revision
             WHERE current_revision.item_id = assessment_item.id
             ORDER BY current_revision.revision_no DESC
             LIMIT 1
          )
        ORDER BY member.position`,
      [manualCopyArtifact.rows[0].provenance_artifact_id],
    );
    assert.deepEqual(manualMembership.rows.map((row) => row.position), [1, 2]);
    assert.deepEqual(
      manualMembership.rows.map((row) => row.question_item_id),
      savedReorder.questions.map((question) => question.id),
    );
    const manualCopyRevisionCount = await client.query(
      `SELECT count(*)::int AS count
         FROM content_revisions
        WHERE artifact_id = $1`,
      [manualCopyArtifact.rows[0].provenance_artifact_id],
    );
    await schoolService.saveTeacherAssessment(teacherAuth, 'exam', savedReorder);
    const manualCopyRevisionCountAfterReplay = await client.query(
      `SELECT count(*)::int AS count
         FROM content_revisions
        WHERE artifact_id = $1`,
      [manualCopyArtifact.rows[0].provenance_artifact_id],
    );
    assert.equal(
      manualCopyRevisionCountAfterReplay.rows[0].count,
      manualCopyRevisionCount.rows[0].count,
    );

    const manualAssessmentInput = {
      id: 'question-assessment-authored',
      title: 'Manually authored assessment',
      subject: 'Mathematics',
      grade: '8',
      topic: 'Manual topic',
      questions: [{
        id: 'manual-question-1',
        type: 'multiple-choice',
        question: 'Manual question text',
        options: ['A', 'B', 'C', 'D'],
        correctIndex: 0,
        correctAnswer: 'A',
      }],
    };
    const savedManualAssessment = await schoolService.saveTeacherAssessment(
      teacherAuth,
      'assignment',
      manualAssessmentInput,
    );
    const editedManualAssessment = await schoolService.saveTeacherAssessment(
      teacherAuth,
      'assignment',
      {
        ...savedManualAssessment,
        questions: savedManualAssessment.questions.map((question) => ({
          ...question,
          question: 'Edited manual question text',
        })),
      },
    );
    const authoredQuestionHistory = await client.query(
      `SELECT revision.change_kind, revision.provenance_status,
              revision.parent_revision_id,
              relation.source_revision_id, relation.relation_type
         FROM teacher_assessments assessment
         JOIN content_items item
           ON item.artifact_id = assessment.provenance_artifact_id
          AND item.item_type = 'question'
         JOIN content_revisions revision ON revision.item_id = item.id
         LEFT JOIN content_revision_relations relation
           ON relation.derived_revision_id = revision.id
        WHERE assessment.teacher_user_id = $1 AND assessment.client_id = $2
        ORDER BY revision.revision_no`,
      [teacherId, manualAssessmentInput.id],
    );
    assert.equal(authoredQuestionHistory.rowCount, 2);
    assert.deepEqual(
      authoredQuestionHistory.rows.map((row) => row.change_kind),
      ['user_edited', 'user_edited'],
    );
    assert.deepEqual(
      authoredQuestionHistory.rows.map((row) => row.provenance_status),
      ['unverified', 'unverified'],
    );
    assert.ok(authoredQuestionHistory.rows[1].parent_revision_id);
    assert.ok(authoredQuestionHistory.rows.every((row) => (
      row.source_revision_id === null  && row.relation_type === null
    )));
    assert.equal(editedManualAssessment.questions[0].question, 'Edited manual question text');

    await client.query(
      `UPDATE content_provenance_artifacts
          SET status = 'tombstoned'
        WHERE id = $1`,
      [manualCopyArtifact.rows[0].provenance_artifact_id],
    );
    await assert.rejects(
      schoolService.saveTeacherAssessment(teacherAuth, 'exam', {
        ...savedReorder,
        title: 'Should roll back',
      }),
      (error) => error.code === 'PROVENANCE_ARTIFACT_TOMBSTONED',
    );
    const unchangedManualCopy = await client.query(
      `SELECT title
         FROM teacher_assessments
        WHERE teacher_user_id = $1 AND client_id = $2`,
      [teacherId, manualCopyRequest.id],
    );
    assert.equal(unchangedManualCopy.rows[0].title, savedReorder.title);

    const legacyAssessmentId = randomUUID();
    const legacyAssessmentClientId = `legacy-assessment-${legacyAssessmentId}`;
    const legacyQuestionId = 'legacy-question-1';
    const legacyQuestion = {
      id: legacyQuestionId,
      type: 'multiple-choice',
      question: 'Legacy question text',
      options: ['A', 'B', 'C', 'D'],
      correctIndex: 0,
      correctAnswer: 'A',
    };
    const legacyAssessment = {
      id: legacyAssessmentClientId,
      title: 'Legacy assessment',
      subject: 'Mathematics',
      grade: '8',
      topic: 'Legacy topic',
      questions: [legacyQuestion],
      sections: [{
        id: 'legacy-section',
        title: 'Legacy section',
        description: '',
        questionIds: [legacyQuestionId],
        questionType: 'multiple-choice',
      }],
    };
    await client.query(
      `INSERT INTO teacher_assessments
         (id, teacher_user_id, school_id, kind, client_id, title, payload, sections)
       VALUES ($1, $2, $3, 'assignment', $4, $5, $6::jsonb, $7::jsonb)`,
      [
        legacyAssessmentId,
        teacherId,
        schoolId,
        legacyAssessmentClientId,
        legacyAssessment.title,
        JSON.stringify(legacyAssessment),
        JSON.stringify(legacyAssessment.sections),
      ],
    );
    const legacyArtifact = await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'teacher_assessments',
      targetId: legacyAssessmentId,
      contentHash: hashContent('legacy assessment baseline'),
      contentSnapshot: { format: 'legacy-assessment-baseline' },
      initialChangeKind: 'unknown_legacy',
      initialProvenanceStatus: 'unknown_legacy',
    });
    const legacyQuestionItemId = randomUUID();
    await client.query(
      `INSERT INTO content_items (id, artifact_id, item_type, item_key, legacy_key)
       VALUES ($1, $2, 'question', $3, $3)`,
      [legacyQuestionItemId, legacyArtifact.artifact.id, legacyQuestionId],
    );
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, parent_revision_id,
          change_kind, provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'question', 1, NULL,
               'unknown_legacy', 'unknown_legacy', $4, $5::jsonb, $6)`,
      [
        randomUUID(),
        legacyArtifact.artifact.id,
        legacyQuestionItemId,
        hashContent('legacy question baseline'),
        JSON.stringify({ format: 'legacy-question-baseline' }),
        teacherId,
      ],
    );
    await schoolService.saveTeacherAssessment(teacherAuth, 'assignment', {
      ...legacyAssessment,
      questions: [{ ...legacyQuestion, question: 'Edited legacy question text' }],
    });
    const legacyRevisionStatuses = await client.query(
      `SELECT item.item_type, revision.change_kind, revision.provenance_status
         FROM content_items item
         JOIN content_revisions revision ON revision.item_id = item.id
        WHERE item.artifact_id = $1
        ORDER BY item.item_type, revision.revision_no DESC`,
      [legacyArtifact.artifact.id],
    );
    assert.ok(legacyRevisionStatuses.rows.some((row) => (
      row.item_type === 'question'
         && row.change_kind === 'user_edited'
         && row.provenance_status === 'unknown_legacy'
    )));
    assert.ok(legacyRevisionStatuses.rows.some((row) => (
      row.item_type === 'assessment'
         && row.change_kind === 'user_edited'
         && row.provenance_status === 'unknown_legacy'
    )));

    const unmappedRequest = { ...firstRequest, id: 'question-assessment-unmapped' };
    delete unmappedRequest.generation;
    await assert.rejects(
      schoolService.saveTeacherAssessment(teacherAuth, 'exam', unmappedRequest),
      (error) => error.code === 'SCHOOL_PROVENANCE_REQUIRED',
    );
    const otherTeacherId = await insertUser(client, 'lecturer');
    const otherMembershipId = await insertSchoolMembership(client, otherTeacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [otherTeacherId, otherMembershipId, schoolId],
    );
    await assert.rejects(
      schoolService.saveTeacherAssessment(
        { userId: otherTeacherId, role: 'lecturer', schoolIds: [schoolId] },
        'exam',
        { ...firstRequest, id: 'question-assessment-wrong-owner' },
      ),
      (error) => error.code === 'PROVENANCE_OUTPUT_NOT_FOUND',
    );
    const wrongOwnerUnmappedRequest = { ...firstRequest, id: 'question-assessment-wrong-owner-unmapped' };
    delete wrongOwnerUnmappedRequest.generation;
    await assert.rejects(
      schoolService.saveTeacherAssessment(
        { userId: otherTeacherId, role: 'lecturer', schoolIds: [schoolId] },
        'exam',
        wrongOwnerUnmappedRequest,
      ),
      (error) => error.code === 'SCHOOL_PROVENANCE_REQUIRED',
    );
    const failedSaveCount = await client.query(
      `SELECT count(*)::int AS count
         FROM teacher_assessments
        WHERE client_id IN ($1, $2, $3)`,
      [unmappedRequest.id, 'question-assessment-wrong-owner', wrongOwnerUnmappedRequest.id],
    );
    assert.equal(failedSaveCount.rows[0].count, 0);
  } finally {
    client.release();
  }
});

test('lesson-plan, lesson-material, and slide outputs replay with verified draft lineage', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  const servicePool = () => ({
    connect: connectToSchema,
    query: async (sql, values) => {
      const scopedClient = await connectToSchema();
      try {
        return await scopedClient.query(sql, values);
      } finally {
        scopedClient.release();
      }
    },
  });
  const service = createContentProvenanceService(servicePool);

  try {
    const schoolId = await insertSchool(client);
    const teacherId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, teacherId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [teacherId, membershipId, schoolId],
    );
    const teacherAuth = { userId: teacherId, role: 'lecturer', schoolIds: [schoolId] };
    const run = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'lesson_plan',
      policyVersion: 'lesson-plan-integration-v1',
      idempotencyKey: 'lesson-plan-run',
      provider: 'gemini-mock',
      model: 'mock-model',
      requestHash: hashContent('lesson-plan integration request'),
    });
    const runArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: run.id,
    });
    const failedAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      idempotencyKey: 'lesson-plan-provider-attempt-1',
    });
    const failedPrompt = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: failedAttempt.id,
      resolutionKey: 'lesson-plan-prompt-1',
    });
    await service.startProviderAttempt({
      actor: teacherAuth,
      runId: run.id,
      attemptId: failedAttempt.id,
      inputs: [{
        resolutionId: failedPrompt.id,
        inputKind: 'user_prompt',
        segmentId: 'lesson-plan-prompt-1',
        includedContentHash: hashContent('Create a lesson plan.'),
        contentLengthBytes: Buffer.byteLength('Create a lesson plan.'),
      }],
    });
    await service.failGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: failedAttempt.id,
      errorCode: 'MOCK_PROVIDER_FAILURE',
    });

    const attempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      idempotencyKey: 'lesson-plan-provider-attempt-2',
    });
    const prompt = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      resolutionKey: 'lesson-plan-prompt-2',
    });
    const manifest = await service.startProviderAttempt({
      actor: teacherAuth,
      runId: run.id,
      attemptId: attempt.id,
      inputs: [{
        resolutionId: prompt.id,
        inputKind: 'user_prompt',
        segmentId: 'lesson-plan-prompt-1',
        includedContentHash: hashContent('Create a lesson plan.'),
        contentLengthBytes: Buffer.byteLength('Create a lesson plan.'),
      }],
    });
    const outputPayload = { text: 'Mock-generated lesson plan.' };
    const outputHash = hashContent(outputPayload);
    const outputItemId = stableUuid('lesson-plan-output-item', `${attempt.id}:lesson-plan`);
    const completed = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: run.id,
      attemptId: attempt.id,
      responseMetadata: {},
      outputs: [{
        outputKey: 'lesson-plan',
        artifactId: runArtifact.artifact.id,
        itemId: outputItemId,
        itemType: 'document',
        itemKey: 'lesson-plan',
        operationKey: `${attempt.id}:lesson-plan`,
        contentHash: outputHash,
        contentSnapshot: { format: 'lesson-plan-text-v1', outputKey: 'lesson-plan', contentHash: outputHash },
        outputPayload,
      }],
    });
    assert.equal(completed.outputs.length, 1);
    const replay = await service.getGenerationRunOutputs({
      actorUserId: teacherId,
      runId: run.id,
    });
    assert.equal(replay.attemptId, attempt.id);
    assert.equal(replay.outputs[0].output_payload.text, outputPayload.text);
    assert.equal(replay.manifestHash, manifest.manifestHash);
    const attemptRows = await client.query(
      `SELECT attempt_no, status, manifest_hash
         FROM content_generation_attempts
        WHERE run_id = $1
        ORDER BY attempt_no`,
      [run.id],
    );
    assert.deepEqual(attemptRows.rows.map(({ attempt_no, status }) => ({ attempt_no, status })), [
      { attempt_no: 1, status: 'failed' },
      { attempt_no: 2, status: 'succeeded' },
    ]);
    assert.notEqual(attemptRows.rows[0].manifest_hash, attemptRows.rows[1].manifest_hash);
    assert.equal(replay.outputs[0].run_id, run.id);
    assert.equal(replay.outputs[0].attempt_id, attempt.id);

    const schoolService = require('../services/school.service');
    const lessonDocument = (text) => ({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
    const generation = {
      runId: run.id,
      attemptId: attempt.id,
      outputId: completed.outputs[0].id,
      revisionId: completed.outputs[0].revision.id,
    };
    const draft = await schoolService.createTeacherLessonDraft(teacherAuth, {
      title: 'Provenance lesson plan',
      editorDocument: lessonDocument('Initial generated content'),
      generation,
    });
    assert.equal(draft.generation.outputId, generation.outputId);
    assert.equal(draft.generation.manifestHash, manifest.manifestHash);

    const editedDocument = lessonDocument('Edited lesson plan');
    const updatedDraft = await schoolService.updateTeacherLessonDraft(teacherAuth, draft.id, {
      title: draft.title,
      editorDocument: editedDocument,
      generation,
    });
    assert.equal(updatedDraft.generation.outputId, generation.outputId);
    await schoolService.updateTeacherLessonDraft(teacherAuth, draft.id, {
      title: draft.title,
      editorDocument: editedDocument,
      generation,
    });
    const restoredDraft = await schoolService.getTeacherLessonDraft(teacherAuth, draft.id);
    assert.equal(restoredDraft.generation.outputId, generation.outputId);
    assert.equal(restoredDraft.editor_document.content[0].content[0].text, 'Edited lesson plan');

    const draftLineage = await client.query(
      `SELECT revision.id, revision.revision_no, revision.parent_revision_id,
              relation.source_revision_id, relation.relation_type,
              revision.provenance_status, revision.content_hash
         FROM teacher_lesson_drafts draft
         JOIN content_provenance_artifacts artifact ON artifact.id = draft.provenance_artifact_id
         JOIN content_items item
           ON item.artifact_id = artifact.id AND item.item_type = 'document' AND item.item_key = 'root'
         JOIN content_revisions revision ON revision.item_id = item.id
         LEFT JOIN content_revision_relations relation
           ON relation.derived_revision_id = revision.id
        WHERE draft.id = $1
        ORDER BY revision.revision_no`,
      [draft.id],
    );
    assert.equal(draftLineage.rows.length, 2);
    assert.equal(draftLineage.rows[0].relation_type, 'copied_from');
    assert.equal(draftLineage.rows[0].source_revision_id, completed.outputs[0].revision.id);
    assert.equal(draftLineage.rows[1].parent_revision_id, draftLineage.rows[0].id);
    assert.deepEqual(draftLineage.rows.map((row) => row.provenance_status), ['unverified', 'unverified']);

    const editedAfterGeneration = lessonDocument('Edited without generation mapping');
    await schoolService.updateTeacherLessonDraft(teacherAuth, draft.id, {
      title: draft.title,
      editorDocument: editedAfterGeneration,
    });
    const recoveredGeneratedDraft = await schoolService.getTeacherLessonDraft(teacherAuth, draft.id);
    assert.equal(recoveredGeneratedDraft.generation.outputId, generation.outputId);
    assert.equal(
      recoveredGeneratedDraft.editor_document.content[0].content[0].text,
      'Edited without generation mapping',
    );
    const postGenerationEdit = await client.query(
      `SELECT revision.id, revision.parent_revision_id, revision.change_kind,
              relation.source_revision_id, relation.relation_type
         FROM teacher_lesson_drafts draft
         JOIN content_items item ON item.artifact_id = draft.provenance_artifact_id
         JOIN content_revisions revision ON revision.item_id = item.id
         LEFT JOIN content_revision_relations relation
           ON relation.derived_revision_id = revision.id
        WHERE draft.id = $1
        ORDER BY revision.revision_no DESC
        LIMIT 1`,
      [draft.id],
    );
    assert.equal(postGenerationEdit.rows[0].change_kind, 'user_edited');
    assert.ok(postGenerationEdit.rows[0].parent_revision_id);
    assert.equal(postGenerationEdit.rows[0].source_revision_id, null);
    assert.equal(postGenerationEdit.rows[0].relation_type, null);

    const manualDraft = await schoolService.createTeacherLessonDraft(teacherAuth, {
      title: 'Manual lesson draft',
      editorDocument: lessonDocument('Manual draft version one'),
    });
    const manualDraftUpdated = await schoolService.updateTeacherLessonDraft(teacherAuth, manualDraft.id, {
      title: manualDraft.title,
      editorDocument: lessonDocument('Manual draft version two'),
    });
    await schoolService.updateTeacherLessonDraft(teacherAuth, manualDraft.id, {
      title: manualDraft.title,
      editorDocument: lessonDocument('Manual draft version two'),
    });
    const manualDraftHistory = await client.query(
      `SELECT revision.id, revision.revision_no, revision.parent_revision_id,
              revision.change_kind, revision.provenance_status, revision.content_snapshot
         FROM teacher_lesson_drafts draft
         JOIN content_items item
           ON item.artifact_id = draft.provenance_artifact_id
          AND item.item_type = 'document' AND item.item_key = 'root'
         JOIN content_revisions revision ON revision.item_id = item.id
        WHERE draft.id = $1
        ORDER BY revision.revision_no`,
      [manualDraft.id],
    );
    assert.equal(manualDraftHistory.rowCount, 2);
    assert.deepEqual(
      manualDraftHistory.rows.map((row) => row.change_kind),
      ['user_edited', 'user_edited'],
    );
    assert.deepEqual(
      manualDraftHistory.rows.map((row) => row.provenance_status),
      ['unverified', 'unverified'],
    );
    assert.equal(manualDraftHistory.rows[1].parent_revision_id, manualDraftHistory.rows[0].id);
    assert.equal(
      manualDraftHistory.rows[1].content_snapshot.contentHash,
      hashContent(manualDraftUpdated.editor_document),
    );

    await client.query(
      `UPDATE content_provenance_artifacts
          SET status = 'tombstoned'
        WHERE target_kind = 'teacher_lesson_drafts' AND target_id = $1`,
      [manualDraft.id],
    );
    await assert.rejects(
      schoolService.updateTeacherLessonDraft(teacherAuth, manualDraft.id, {
        title: manualDraft.title,
        editorDocument: lessonDocument('Must roll back with revision failure'),
      }),
      (error) => error.code === 'PROVENANCE_ARTIFACT_TOMBSTONED',
    );
    const rolledBackManualDraft = await schoolService.getTeacherLessonDraft(teacherAuth, manualDraft.id);
    assert.equal(
      rolledBackManualDraft.editor_document.content[0].content[0].text,
      'Manual draft version two',
    );
    const manualDraftRevisionCountAfterFailure = await client.query(
      `SELECT count(*)::int AS count
         FROM content_revisions revision
         JOIN content_items item ON item.id = revision.item_id
        WHERE item.artifact_id = (
          SELECT provenance_artifact_id FROM teacher_lesson_drafts WHERE id = $1
        )`,
      [manualDraft.id],
    );
    assert.equal(manualDraftRevisionCountAfterFailure.rows[0].count, 2);

    const legacyDraftId = randomUUID();
    const legacyDraftDocument = lessonDocument('Existing legacy draft');
    await client.query(
      `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
       VALUES ($1, $2, 'Legacy draft', $3::jsonb)`,
      [legacyDraftId, teacherId, JSON.stringify(legacyDraftDocument)],
    );
    await service.createArtifactForTarget({
      ownerUserId: teacherId,
      targetKind: 'teacher_lesson_drafts',
      targetId: legacyDraftId,
      contentHash: hashContent(legacyDraftDocument),
      contentSnapshot: {
        format: 'lesson-editor-document-v1',
        contentHash: hashContent(legacyDraftDocument),
      },
      initialChangeKind: 'unknown_legacy',
      initialProvenanceStatus: 'unknown_legacy',
    });
    await schoolService.updateTeacherLessonDraft(teacherAuth, legacyDraftId, {
      title: 'Legacy draft',
      editorDocument: lessonDocument('Edited legacy draft'),
    });
    const legacyDraftRevision = await client.query(
      `SELECT revision.change_kind, revision.provenance_status
         FROM teacher_lesson_drafts draft
         JOIN content_items item ON item.artifact_id = draft.provenance_artifact_id
         JOIN content_revisions revision ON revision.item_id = item.id
        WHERE draft.id = $1
        ORDER BY revision.revision_no DESC
        LIMIT 1`,
      [legacyDraftId],
    );
    assert.equal(legacyDraftRevision.rows[0].change_kind, 'user_edited');
    assert.equal(legacyDraftRevision.rows[0].provenance_status, 'unknown_legacy');

    const mismatchedRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'lesson_plan',
      policyVersion: 'lesson-plan-integration-v1',
      idempotencyKey: 'lesson-plan-wrong-run',
      requestHash: hashContent('wrong run'),
    });
    await assert.rejects(
      schoolService.updateTeacherLessonDraft(teacherAuth, draft.id, {
        title: draft.title,
        editorDocument: lessonDocument('Must roll back'),
        generation: { ...generation, runId: mismatchedRun.id },
      }),
      (error) => error.code === 'PROVENANCE_OUTPUT_NOT_FOUND',
    );
    await assert.rejects(
      schoolService.createTeacherLessonDraft(teacherAuth, {
        title: 'Rejected provenance draft',
        editorDocument: lessonDocument('Must not persist'),
        generation: { ...generation, runId: mismatchedRun.id },
      }),
      (error) => error.code === 'PROVENANCE_OUTPUT_NOT_FOUND',
    );
    const rolledBackDraftCount = await client.query(
      `SELECT count(*)::int AS count
         FROM teacher_lesson_drafts
        WHERE teacher_user_id = $1 AND title = 'Rejected provenance draft'`,
      [teacherId],
    );
    assert.equal(rolledBackDraftCount.rows[0].count, 0);
    assert.equal(
      (await service.getGenerationRunOutputs({ actorUserId: teacherId, runId: run.id }))
        .outputs[0].output_payload.text,
      outputPayload.text,
    );
    const unchangedDraft = await schoolService.getTeacherLessonDraft(teacherAuth, draft.id);
    assert.equal(
      unchangedDraft.editor_document.content[0].content[0].text,
      'Edited without generation mapping',
    );
    await assert.rejects(
      schoolService.updateTeacherLessonDraft({
        userId: await insertUser(client, 'lecturer'),
        role: 'lecturer',
      }, draft.id, {
        title: draft.title,
        editorDocument: lessonDocument('Wrong owner'),
        generation,
      }),
      (error) => error.code === 'SCHOOL_LESSON_DRAFT_NOT_FOUND',
    );

    const materialPrompt = 'Create lesson material from teacher instructions.';
    const materialRunInput = {
      actorUserId: teacherId,
      endpoint: 'generic',
      policyVersion: 'lesson-material-v1',
      idempotencyKey: 'lesson-material-run',
      provider: 'gemini',
      model: 'mock-model',
      requestHash: hashContent({
        type: 'lesson-material',
        outputKey: 'lesson-material',
        prompt: materialPrompt,
      }),
    };
    const materialRun = await service.createGenerationRun(materialRunInput);
    const duplicateMaterialRun = await service.createGenerationRun(materialRunInput);
    assert.equal(duplicateMaterialRun.id, materialRun.id);
    await assert.rejects(
      service.createGenerationRun({
        ...materialRunInput,
        requestHash: hashContent('different material payload'),
      }),
      (error) => error.code === 'PROVENANCE_IDEMPOTENCY_CONFLICT',
    );
    const materialArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: materialRun.id,
    });
    const materialFailedAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: materialRun.id,
      idempotencyKey: 'lesson-material-provider-attempt-1',
    });
    const materialFailedPrompt = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: materialRun.id,
      attemptId: materialFailedAttempt.id,
      resolutionKey: 'lesson-material-prompt-1',
    });
    const materialFailedManifest = await service.startProviderAttempt({
      actor: teacherAuth,
      runId: materialRun.id,
      attemptId: materialFailedAttempt.id,
      inputs: [{
        resolutionId: materialFailedPrompt.id,
        inputKind: 'user_prompt',
        segmentId: 'lesson-material-prompt',
        includedContentHash: hashContent(materialPrompt),
        contentLengthBytes: Buffer.byteLength(materialPrompt, 'utf8'),
      }],
    });
    await service.failGenerationAttempt({
      actorUserId: teacherId,
      runId: materialRun.id,
      attemptId: materialFailedAttempt.id,
      errorCode: 'MOCK_PROVIDER_FAILURE',
    });

    const materialAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: materialRun.id,
      idempotencyKey: 'lesson-material-provider-attempt-2',
    });
    const materialPromptResolution = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: materialRun.id,
      attemptId: materialAttempt.id,
      resolutionKey: 'lesson-material-prompt-2',
    });
    const materialManifest = await service.startProviderAttempt({
      actor: teacherAuth,
      runId: materialRun.id,
      attemptId: materialAttempt.id,
      inputs: [{
        resolutionId: materialPromptResolution.id,
        inputKind: 'user_prompt',
        segmentId: 'lesson-material-prompt',
        includedContentHash: hashContent(materialPrompt),
        contentLengthBytes: Buffer.byteLength(materialPrompt, 'utf8'),
      }],
    });
    assert.notEqual(materialFailedManifest.manifestHash, materialManifest.manifestHash);
    const materialOutputPayload = { data: 'Mock-generated lesson material.' };
    const materialOutputHash = hashContent(materialOutputPayload);
    const materialOutput = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: materialRun.id,
      attemptId: materialAttempt.id,
      responseMetadata: { outputKey: 'lesson-material' },
      outputs: [{
        outputKey: 'lesson-material',
        artifactId: materialArtifact.artifact.id,
        itemId: stableUuid('generic-ai-output-item', `${materialAttempt.id}:lesson-material`),
        itemType: 'document',
        itemKey: 'lesson-material',
        operationKey: `${materialAttempt.id}:lesson-material`,
        contentHash: materialOutputHash,
        contentSnapshot: {
          format: 'lesson-material-text-v1',
          outputKey: 'lesson-material',
          contentHash: materialOutputHash,
        },
        outputPayload: materialOutputPayload,
      }],
    });
    const materialReplay = await service.getGenerationRunOutputs({
      actorUserId: teacherId,
      runId: materialRun.id,
      endpoint: 'generic',
    });
    assert.equal(materialReplay.attemptId, materialAttempt.id);
    assert.equal(materialReplay.outputs[0].output_payload.data, materialOutputPayload.data);
    assert.equal(
      await service.getGenerationRunOutputs({
        actorUserId: teacherId,
        runId: materialRun.id,
        endpoint: 'slides',
      }),
      null,
    );
    await assert.rejects(
      service.getGenerationAttemptOutputs({
        actorUserId: await insertUser(client, 'lecturer'),
        runId: materialRun.id,
        attemptId: materialAttempt.id,
      }),
      (error) => error.code === 'PROVENANCE_ATTEMPT_NOT_FOUND',
    );
    const materialAttemptRows = await client.query(
      `SELECT attempt_no, status
         FROM content_generation_attempts
        WHERE run_id = $1
        ORDER BY attempt_no`,
      [materialRun.id],
    );
    assert.deepEqual(materialAttemptRows.rows, [
      { attempt_no: 1, status: 'failed' },
      { attempt_no: 2, status: 'succeeded' },
    ]);

    const materialGeneration = {
      runId: materialRun.id,
      attemptId: materialAttempt.id,
      outputId: materialOutput.outputs[0].id,
      revisionId: materialOutput.outputs[0].revision.id,
    };
    const materialDraft = await schoolService.createTeacherLessonDraft(teacherAuth, {
      title: 'Provenance lesson material',
      editorDocument: lessonDocument('Generated lesson material'),
      generation: materialGeneration,
    });
    assert.equal(materialDraft.generation.outputId, materialGeneration.outputId);
    assert.equal(materialDraft.generation.manifestHash, materialManifest.manifestHash);
    await schoolService.updateTeacherLessonDraft(teacherAuth, materialDraft.id, {
      title: materialDraft.title,
      editorDocument: lessonDocument('Edited lesson material'),
      generation: materialGeneration,
    });
    const restoredMaterialDraft = await schoolService.getTeacherLessonDraft(teacherAuth, materialDraft.id);
    assert.equal(restoredMaterialDraft.generation.outputId, materialGeneration.outputId);
    assert.equal(restoredMaterialDraft.editor_document.content[0].content[0].text, 'Edited lesson material');
    const materialDraftLineage = await client.query(
      `SELECT revision.id, revision.parent_revision_id,
              relation.source_revision_id, relation.relation_type
         FROM teacher_lesson_drafts draft
         JOIN content_provenance_artifacts artifact ON artifact.id = draft.provenance_artifact_id
         JOIN content_items item
           ON item.artifact_id = artifact.id AND item.item_type = 'document' AND item.item_key = 'root'
         JOIN content_revisions revision ON revision.item_id = item.id
         LEFT JOIN content_revision_relations relation
           ON relation.derived_revision_id = revision.id
        WHERE draft.id = $1
        ORDER BY revision.revision_no`,
      [materialDraft.id],
    );
    assert.equal(materialDraftLineage.rows.length, 2);
    assert.equal(materialDraftLineage.rows[0].relation_type, 'copied_from');
    assert.equal(materialDraftLineage.rows[0].source_revision_id, materialGeneration.revisionId);
    assert.equal(materialDraftLineage.rows[1].parent_revision_id, materialDraftLineage.rows[0].id);
    const slidesPrompt = 'Create slides.\nChỉ trả về JSON hợp lệ, không có Markdown.';
    const slidesRun = await service.createGenerationRun({
      actorUserId: teacherId,
      endpoint: 'slides',
      policyVersion: 'slides-v1',
      idempotencyKey: 'slides-run',
      provider: 'gemini',
      model: 'mock-model',
      requestHash: hashContent({
        type: 'slides',
        outputKey: 'slides',
        prompt: slidesPrompt,
      }),
    });
    const slidesArtifact = await service.createGenerationRunArtifact({
      actorUserId: teacherId,
      runId: slidesRun.id,
    });
    const slidesAttempt = await service.createGenerationAttempt({
      actorUserId: teacherId,
      runId: slidesRun.id,
      idempotencyKey: 'slides-provider-attempt',
    });
    const slidesResolution = await service.recordUserPrompt({
      actorUserId: teacherId,
      runId: slidesRun.id,
      attemptId: slidesAttempt.id,
      resolutionKey: 'slides-prompt',
    });
    const slidesManifest = await service.startProviderAttempt({
      actor: teacherAuth,
      runId: slidesRun.id,
      attemptId: slidesAttempt.id,
      inputs: [{
        resolutionId: slidesResolution.id,
        inputKind: 'user_prompt',
        segmentId: 'slides-prompt',
        includedContentHash: hashContent(slidesPrompt),
        contentLengthBytes: Buffer.byteLength(slidesPrompt, 'utf8'),
      }],
    });
    const slideDeck = [{ title: 'Slide 1', detail: 'Mock slide content' }];
    const slidesOutputPayload = { data: slideDeck };
    const slidesOutputHash = hashContent(slidesOutputPayload);
    const slidesOutput = await service.completeGenerationAttempt({
      actorUserId: teacherId,
      runId: slidesRun.id,
      attemptId: slidesAttempt.id,
      responseMetadata: { outputKey: 'slides' },
      outputs: [{
        outputKey: 'slides',
        artifactId: slidesArtifact.artifact.id,
        itemId: stableUuid('generic-ai-output-item', `${slidesAttempt.id}:slides`),
        itemType: 'document',
        itemKey: 'slides',
        operationKey: `${slidesAttempt.id}:slides`,
        contentHash: slidesOutputHash,
        contentSnapshot: {
          format: 'slides-json-v1',
          outputKey: 'slides',
          contentHash: slidesOutputHash,
        },
        outputPayload: slidesOutputPayload,
      }],
    });
    const slidesReplay = await service.getGenerationRunOutputs({
      actorUserId: teacherId,
      runId: slidesRun.id,
      endpoint: 'slides',
    });
    assert.equal(slidesReplay.attemptId, slidesAttempt.id);
    assert.equal(slidesReplay.manifestHash, slidesManifest.manifestHash);
    assert.deepEqual(slidesReplay.outputs[0].output_payload.data, slideDeck);
    assert.equal(slidesOutput.outputs[0].run_id, slidesRun.id);
    assert.equal(slidesOutput.outputs[0].attempt_id, slidesAttempt.id);
    await assert.rejects(
      schoolService.updateTeacherLessonDraft(teacherAuth, materialDraft.id, {
        title: materialDraft.title,
        editorDocument: lessonDocument('Wrong output association'),
        generation: {
          ...materialGeneration,
          outputId: slidesOutput.outputs[0].id,
          revisionId: slidesOutput.outputs[0].revision.id,
        },
      }),
      (error) => error.code === 'PROVENANCE_OUTPUT_NOT_FOUND',
    );
  } finally {
    client.release();
  }
});

test('migration 055 rolls back partial DDL when application fails', {
  skip: !databaseUrl,
}, async () => {
  const migrationSchema = `eduflow_mapping_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
  const client = await pool.connect();
  let schemaCreated = false;
  try {
    await client.query(`CREATE SCHEMA "${migrationSchema}"`);
    schemaCreated = true;
    await applyMigrations(client, { schemaName: migrationSchema, through: '054_content_revision_immutability' });
    await client.query(`SET search_path TO "${migrationSchema}"`);
    await client.query(
      `CREATE FUNCTION content_provenance_guard_generation_run_artifact()
       RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         RETURN NEW;
       END;
       $$`,
    );

    await assert.rejects(
      applyMigrations(client, { schemaName: migrationSchema, through: '055_generation_run_artifacts' }),
      /transaction was rolled back where possible/,
    );
    const rolledBackColumn = await client.query(
      `SELECT count(*)::int AS count
         FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'content_generation_runs'
          AND column_name = 'provenance_artifact_id'`,
      [migrationSchema],
    );
    assert.equal(rolledBackColumn.rows[0].count, 0);
    const migrationState = await client.query(
      `SELECT name FROM "${migrationSchema}".eduflow_schema_migrations ORDER BY name DESC LIMIT 1`,
    );
    assert.equal(migrationState.rows[0].name, '054_content_revision_immutability');

    await client.query(`DROP FUNCTION "${migrationSchema}".content_provenance_guard_generation_run_artifact()`);
    assert.deepEqual(
      await applyMigrations(client, { schemaName: migrationSchema, through: '055_generation_run_artifacts' }),
      ['055_generation_run_artifacts'],
    );
  } finally {
    if (schemaCreated) await client.query(`DROP SCHEMA "${migrationSchema}" CASCADE`);
    client.release();
  }
});

test('migration 055 preflight rejects inconsistent legacy generation output without DDL', {
  skip: !databaseUrl,
}, async () => {
  const migrationSchema = `eduflow_mapping_preflight_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
  const client = await pool.connect();
  let schemaCreated = false;
  try {
    await client.query(`CREATE SCHEMA "${migrationSchema}"`);
    schemaCreated = true;
    await applyMigrations(client, { schemaName: migrationSchema, through: '054_content_revision_immutability' });
    await client.query(`SET search_path TO "${migrationSchema}"`);

    const ownerId = await insertUser(client, 'lecturer');
    const artifactId = randomUUID();
    const itemId = randomUUID();
    const revisionId = randomUUID();
    const runId = randomUUID();
    const attemptId = randomUUID();
    const outputHash = hashContent('invalid historical output');
    await client.query(
      `INSERT INTO content_provenance_artifacts (id, target_kind, target_id, owner_user_id)
       VALUES ($1, 'teacher_lesson_drafts', $2, $3)`,
      [artifactId, randomUUID(), ownerId],
    );
    await client.query(
      `INSERT INTO content_items (id, artifact_id, item_type, item_key)
       VALUES ($1, $2, 'document', 'preflight-output')`,
      [itemId, artifactId],
    );
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, change_kind,
          provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'document', 1, 'ai_generated',
               'unverified', $4, '{}'::jsonb, $5)`,
      [revisionId, artifactId, itemId, outputHash, ownerId],
    );
    await client.query(
      `INSERT INTO content_generation_runs
         (id, actor_user_id, endpoint, policy_version)
       VALUES ($1, $2, 'questions', 'preflight-test')`,
      [runId, ownerId],
    );
    await client.query(
      `INSERT INTO content_generation_attempts (id, run_id, attempt_no, status)
       VALUES ($1, $2, 1, 'failed')`,
      [attemptId, runId],
    );
    await client.query('ALTER TABLE content_generation_outputs DISABLE TRIGGER content_generation_outputs_attempt_guard');
    await client.query(
      `INSERT INTO content_generation_outputs
         (id, run_id, attempt_id, actor_user_id, output_key, artifact_id,
          item_id, revision_id, output_hash)
       VALUES ($1, $2, $3, $4, 'inconsistent-output', $5, $6, $7, $8)`,
      [randomUUID(), runId, attemptId, ownerId, artifactId, itemId, revisionId, outputHash],
    );
    await client.query('ALTER TABLE content_generation_outputs ENABLE TRIGGER content_generation_outputs_attempt_guard');

    await assert.rejects(
      applyMigrations(client, { schemaName: migrationSchema, through: '055_generation_run_artifacts' }),
      /existing generation outputs violate provenance ownership or lineage constraints/,
    );
    const migrationState = await client.query(
      `SELECT name FROM "${migrationSchema}".eduflow_schema_migrations ORDER BY name DESC LIMIT 1`,
    );
    assert.equal(migrationState.rows[0].name, '054_content_revision_immutability');
    const newColumn = await client.query(
      `SELECT count(*)::int AS count
         FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'content_generation_runs'
          AND column_name = 'provenance_artifact_id'`,
      [migrationSchema],
    );
    assert.equal(newColumn.rows[0].count, 0);
  } finally {
    if (schemaCreated) await client.query(`DROP SCHEMA "${migrationSchema}" CASCADE`);
    client.release();
  }
});

test('migration 055 preserves legacy outputs without inventing run artifacts', {
  skip: !databaseUrl,
}, async () => {
  const migrationSchema = `eduflow_legacy_output_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
  const client = await pool.connect();
  let schemaCreated = false;
  try {
    await client.query(`CREATE SCHEMA "${migrationSchema}"`);
    schemaCreated = true;
    await applyMigrations(client, { schemaName: migrationSchema, through: '054_content_revision_immutability' });
    await client.query(`SET search_path TO "${migrationSchema}"`);

    const schoolId = await insertSchool(client);
    const ownerId = await insertUser(client, 'lecturer');
    const membershipId = await insertSchoolMembership(client, ownerId, schoolId, 'lecturer');
    await client.query(
      'INSERT INTO teacher_profiles (user_id, membership_id, school_id) VALUES ($1, $2, $3)',
      [ownerId, membershipId, schoolId],
    );
    const runId = randomUUID();
    const attemptId = randomUUID();
    const draftId = randomUUID();
    const artifactId = randomUUID();
    const itemId = randomUUID();
    const revisionId = randomUUID();
    const outputId = randomUUID();
    const outputHash = hashContent('legacy generation output');
    await client.query(
      `INSERT INTO teacher_lesson_drafts (id, teacher_user_id, title, editor_document)
       VALUES ($1, $2, 'Legacy output target', '{}'::jsonb)`,
      [draftId, ownerId],
    );
    await client.query(
      `INSERT INTO content_provenance_artifacts (id, target_kind, target_id, owner_user_id)
       VALUES ($1, 'teacher_lesson_drafts', $2, $3)`,
      [artifactId, draftId, ownerId],
    );
    await client.query(
      `INSERT INTO content_items (id, artifact_id, item_type, item_key)
       VALUES ($1, $2, 'document', 'legacy-output')`,
      [itemId, artifactId],
    );
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, change_kind,
          provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'document', 1, 'ai_generated',
               'unverified', $4, '{}'::jsonb, $5)`,
      [revisionId, artifactId, itemId, outputHash, ownerId],
    );
    await client.query(
      `INSERT INTO content_generation_runs
         (id, actor_user_id, endpoint, policy_version)
       VALUES ($1, $2, 'questions', 'migration-test')`,
      [runId, ownerId],
    );
    await client.query(
      `INSERT INTO content_generation_attempts
         (id, run_id, attempt_no, status, started_at, provider_request_started_at,
          completed_at, manifest_hash)
       VALUES ($1, $2, 1, 'succeeded', now() - interval '2 seconds',
               now() - interval '1 second', now(), $3)`,
      [attemptId, runId, 'a'.repeat(64)],
    );
    await client.query(
      `UPDATE content_generation_runs
          SET status = 'completed', completed_at = now()
        WHERE id = $1`,
      [runId],
    );
    await client.query(
      `INSERT INTO content_generation_outputs
         (id, run_id, attempt_id, actor_user_id, output_key, artifact_id,
          item_id, revision_id, output_hash)
       VALUES ($1, $2, $3, $4, 'legacy-output', $5, $6, $7, $8)`,
      [outputId, runId, attemptId, ownerId, artifactId, itemId, revisionId, outputHash],
    );

    assert.deepEqual(
      await applyMigrations(client, { schemaName: migrationSchema, through: '055_generation_run_artifacts' }),
      ['055_generation_run_artifacts'],
    );
    const preserved = await client.query(
      `SELECT output.id, output.artifact_id, run.provenance_artifact_id
         FROM content_generation_outputs output
         JOIN content_generation_runs run ON run.id = output.run_id
        WHERE output.id = $1`,
      [outputId],
    );
    assert.deepEqual(preserved.rows[0], {
      id: outputId,
      artifact_id: artifactId,
      provenance_artifact_id: null,
    });
    await assert.rejects(
      client.query(
        `INSERT INTO content_generation_outputs
           (id, run_id, attempt_id, actor_user_id, output_key, artifact_id,
            item_id, revision_id, output_hash)
         VALUES ($1, $2, $3, $4, 'new-output-on-legacy-run', $5, $6, $7, $8)`,
        [randomUUID(), runId, attemptId, ownerId, artifactId, itemId, revisionId, outputHash],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO content_provenance_artifacts (id, target_kind, target_id, owner_user_id)
         VALUES ($1, 'content_generation_runs', $2, $3)`,
        [randomUUID(), runId, ownerId],
      ),
      (error) => error.code === '23514',
    );
    const artifactCount = await client.query(
      `SELECT count(*)::int AS count FROM content_provenance_artifacts
        WHERE target_kind = 'content_generation_runs' AND target_id = $1`,
      [runId],
    );
    assert.equal(artifactCount.rows[0].count, 0);
  } finally {
    if (schemaCreated) await client.query(`DROP SCHEMA "${migrationSchema}" CASCADE`);
    client.release();
  }
});

test('generation run artifacts are owner-bound, immutable, and output-scoped', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  const servicePool = () => ({
    connect: async () => connectToSchema(),
    query: async (sql, values) => {
      const scopedClient = await connectToSchema();
      try {
        return await scopedClient.query(sql, values);
      } finally {
        scopedClient.release();
      }
    },
  });
  const service = createContentProvenanceService(servicePool);
  let linkFailureTriggerCreated = false;
  let outputFailureTriggerCreated = false;

  try {
    const ownerId = await insertUser(client, 'lecturer');
    const otherOwnerId = await insertUser(client, 'lecturer');
    const runA = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'questions',
      policyVersion: 'mapping-test-v1',
      idempotencyKey: 'mapping-run-a',
    });
    const runB = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'questions',
      policyVersion: 'mapping-test-v1',
      idempotencyKey: 'mapping-run-b',
    });
    const runC = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'questions',
      policyVersion: 'mapping-test-v1',
      idempotencyKey: 'mapping-run-c',
    });
    const artifactA = await service.createGenerationRunArtifact({ actorUserId: ownerId, runId: runA.id });
    const artifactB = await service.createGenerationRunArtifact({ actorUserId: ownerId, runId: runB.id });
    const wrongOwnerArtifactId = randomUUID();
    await client.query(
      `INSERT INTO content_provenance_artifacts (id, target_kind, target_id, owner_user_id)
       VALUES ($1, 'teacher_lesson_drafts', $2, $3)`,
      [wrongOwnerArtifactId, randomUUID(), otherOwnerId],
    );
    assert.equal(
      (await service.createGenerationRunArtifact({ actorUserId: ownerId, runId: runA.id })).artifact.id,
      artifactA.artifact.id,
    );
    await assert.rejects(
      service.createGenerationRunArtifact({ actorUserId: otherOwnerId, runId: runA.id }),
      (error) => error.status === 404,
    );
    const closedRun = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'questions',
      policyVersion: 'mapping-test-v1',
      idempotencyKey: 'mapping-closed-run',
    });
    await client.query(
      `UPDATE content_generation_runs
          SET status = 'completed', completed_at = now()
        WHERE id = $1`,
      [closedRun.id],
    );
    await assert.rejects(
      service.createGenerationRunArtifact({ actorUserId: ownerId, runId: closedRun.id }),
      (error) => error.code === 'PROVENANCE_RUN_CLOSED',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO content_provenance_artifacts (id, target_kind, target_id, owner_user_id)
         VALUES ($1, 'content_generation_runs', $2, $3)`,
        [randomUUID(), runA.id, otherOwnerId],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO content_provenance_artifacts (id, target_kind, target_id, owner_user_id)
         VALUES ($1, 'content_generation_runs', $2, $3)`,
        [randomUUID(), runA.id, ownerId],
      ),
      (error) => error.code === '23505',
    );
    await assert.rejects(
      client.query(
        'UPDATE content_generation_runs SET provenance_artifact_id = $2 WHERE id = $1',
        [runA.id, artifactB.artifact.id],
      ),
      (error) => error.code === '23514',
    );
    await client.query('BEGIN');
    try {
      await client.query('ALTER TABLE content_generation_runs DISABLE TRIGGER content_generation_runs_provenance_target_guard');
      const expectSqlState = async (statement, values, expectedCode) => {
        await client.query('SAVEPOINT mapping_constraint_probe');
        let caught;
        try {
          await client.query(statement, values);
        } catch (error) {
          caught = error;
        }
        await client.query('ROLLBACK TO SAVEPOINT mapping_constraint_probe');
        await client.query('RELEASE SAVEPOINT mapping_constraint_probe');
        assert.equal(caught?.code, expectedCode);
      };
      await expectSqlState(
        'UPDATE content_generation_runs SET provenance_artifact_id = $2 WHERE id = $1',
        [runC.id, wrongOwnerArtifactId],
        '23503',
      );
      await expectSqlState(
        'UPDATE content_generation_runs SET provenance_artifact_id = $2 WHERE id = $1',
        [runC.id, artifactB.artifact.id],
        '23505',
      );
    } finally {
      await client.query('ROLLBACK');
    }
    await assert.rejects(
      client.query(
        'UPDATE content_generation_runs SET provenance_artifact_id = NULL WHERE id = $1',
        [runA.id],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        'UPDATE content_generation_runs SET actor_user_id = $2 WHERE id = $1',
        [runA.id, otherOwnerId],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        'UPDATE content_provenance_artifacts SET target_id = $2 WHERE id = $1',
        [artifactB.artifact.id, runA.id],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        'UPDATE content_provenance_artifacts SET owner_user_id = $2 WHERE id = $1',
        [artifactB.artifact.id, otherOwnerId],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        'UPDATE content_generation_runs SET provenance_artifact_id = $2 WHERE id = $1',
        [runC.id, artifactB.artifact.id],
      ),
      (error) => error.code === '23514',
    );

    const mismatchItem = await service.createItem({
      ownerUserId: ownerId,
      artifactId: artifactB.artifact.id,
      itemType: 'question',
      itemKey: 'wrong-run-output',
    });
    const mismatchAttempt = await service.createGenerationAttempt({
      actorUserId: ownerId,
      runId: runA.id,
      idempotencyKey: 'mapping-attempt-a',
    });
    const mismatchPrompt = await service.recordUserPrompt({
      actorUserId: ownerId,
      runId: runA.id,
      attemptId: mismatchAttempt.id,
      resolutionKey: 'mapping-prompt-a',
    });
    await service.startProviderAttempt({
      actor: { userId: ownerId, role: 'lecturer' },
      runId: runA.id,
      attemptId: mismatchAttempt.id,
      inputs: [{
        resolutionId: mismatchPrompt.id,
        inputKind: 'user_prompt',
        includedContentHash: hashContent('mapping prompt'),
        contentLengthBytes: 14,
      }],
    });
    await assert.rejects(
      service.completeGenerationAttempt({
        actorUserId: ownerId,
        runId: runA.id,
        attemptId: mismatchAttempt.id,
        outputs: [{
          outputKey: 'wrong-run-output',
          artifactId: artifactB.artifact.id,
          itemId: mismatchItem.id,
          operationKey: 'wrong-run-output',
          contentHash: hashContent({ id: mismatchItem.id, question: 'must not persist' }),
          contentSnapshot: { format: 'question-v1' },
          outputPayload: { id: mismatchItem.id, question: 'must not persist' },
        }],
      }),
      (error) => error.code === 'PROVENANCE_OUTPUT_ARTIFACT_MISMATCH',
    );
    const unchangedAttempt = await client.query(
      'SELECT status FROM content_generation_attempts WHERE id = $1',
      [mismatchAttempt.id],
    );
    assert.equal(unchangedAttempt.rows[0].status, 'provider_started');
    const noRejectedOutput = await client.query(
      'SELECT count(*)::int AS count FROM content_generation_outputs WHERE run_id = $1',
      [runA.id],
    );
    assert.equal(noRejectedOutput.rows[0].count, 0);

    await client.query(
      `UPDATE content_generation_attempts
          SET status = 'succeeded', completed_at = now()
        WHERE id = $1`,
      [mismatchAttempt.id],
    );
    const invalidRevisionId = randomUUID();
    const invalidOutputHash = hashContent('database guard rejection');
    await client.query(
      `INSERT INTO content_revisions
         (id, artifact_id, item_id, item_type, revision_no, change_kind,
          provenance_status, content_hash, content_snapshot, created_by)
       VALUES ($1, $2, $3, 'question', 1, 'ai_generated',
               'unverified', $4, '{}'::jsonb, $5)`,
      [invalidRevisionId, artifactB.artifact.id, mismatchItem.id, invalidOutputHash, ownerId],
    );
    await assert.rejects(
      client.query(
        `INSERT INTO content_generation_outputs
           (id, run_id, attempt_id, actor_user_id, output_key, artifact_id,
            item_id, revision_id, output_hash)
         VALUES ($1, $2, $3, $4, 'direct-wrong-run', $5, $6, $7, $8)`,
        [
          randomUUID(), runA.id, mismatchAttempt.id, ownerId,
          artifactB.artifact.id, mismatchItem.id, invalidRevisionId, invalidOutputHash,
        ],
      ),
      (error) => error.code === '23514',
    );

    const transactionRun = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'questions',
      policyVersion: 'mapping-test-v1',
      idempotencyKey: 'mapping-transaction-run',
    });
    await client.query('BEGIN');
    try {
      const transactionArtifact = await service.createGenerationRunArtifact({
        actorUserId: ownerId,
        runId: transactionRun.id,
        client,
      });
      assert.ok(transactionArtifact.artifact.id);
      const transactionLink = await client.query(
        'SELECT provenance_artifact_id FROM content_generation_runs WHERE id = $1',
        [transactionRun.id],
      );
      assert.equal(transactionLink.rows[0].provenance_artifact_id, transactionArtifact.artifact.id);
      await client.query('ROLLBACK');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    const rolledBackLink = await client.query(
      'SELECT provenance_artifact_id FROM content_generation_runs WHERE id = $1',
      [transactionRun.id],
    );
    assert.equal(rolledBackLink.rows[0].provenance_artifact_id, null);
    const rolledBackArtifact = await client.query(
      `SELECT count(*)::int AS count FROM content_provenance_artifacts
        WHERE target_kind = 'content_generation_runs' AND target_id = $1`,
      [transactionRun.id],
    );
    assert.equal(rolledBackArtifact.rows[0].count, 0);

    const failedLinkRun = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'questions',
      policyVersion: 'mapping-test-v1',
      idempotencyKey: 'mapping-failed-link-run',
    });
    await client.query(
      `CREATE FUNCTION provenance_test_fail_generation_run_link()
       RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         RAISE EXCEPTION 'forced generation artifact link failure' USING ERRCODE = '23514';
       END;
       $$`,
    );
    await client.query(
      `CREATE TRIGGER provenance_test_fail_generation_run_link
       BEFORE UPDATE OF provenance_artifact_id ON content_generation_runs
       FOR EACH ROW EXECUTE FUNCTION provenance_test_fail_generation_run_link()`,
    );
    linkFailureTriggerCreated = true;
    await assert.rejects(
      service.createGenerationRunArtifact({ actorUserId: ownerId, runId: failedLinkRun.id }),
      (error) => error.code === 'PROVENANCE_INTEGRITY_VIOLATION',
    );
    const failedLinkState = await client.query(
      `SELECT run.provenance_artifact_id,
              count(artifact.id)::int AS artifact_count
         FROM content_generation_runs run
         LEFT JOIN content_provenance_artifacts artifact
           ON artifact.target_kind = 'content_generation_runs'
          AND artifact.target_id = run.id
        WHERE run.id = $1
        GROUP BY run.id`,
      [failedLinkRun.id],
    );
    assert.equal(failedLinkState.rows[0].provenance_artifact_id, null);
    assert.equal(failedLinkState.rows[0].artifact_count, 0);
    await client.query('DROP TRIGGER provenance_test_fail_generation_run_link ON content_generation_runs');
    await client.query('DROP FUNCTION provenance_test_fail_generation_run_link()');
    linkFailureTriggerCreated = false;

    const rollbackRun = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'questions',
      policyVersion: 'mapping-test-v1',
      idempotencyKey: 'mapping-output-rollback-run',
    });
    const rollbackAttempt = await service.createGenerationAttempt({
      actorUserId: ownerId,
      runId: rollbackRun.id,
      idempotencyKey: 'mapping-output-rollback-attempt',
    });
    const rollbackArtifact = await service.createGenerationRunArtifact({
      actorUserId: ownerId,
      runId: rollbackRun.id,
    });
    const rollbackItem = await service.createItem({
      ownerUserId: ownerId,
      artifactId: rollbackArtifact.artifact.id,
      itemType: 'question',
      itemKey: 'rollback-output',
    });
    const rollbackPrompt = await service.recordUserPrompt({
      actorUserId: ownerId,
      runId: rollbackRun.id,
      attemptId: rollbackAttempt.id,
      resolutionKey: 'mapping-output-rollback-prompt',
    });
    await service.startProviderAttempt({
      actor: { userId: ownerId, role: 'lecturer' },
      runId: rollbackRun.id,
      attemptId: rollbackAttempt.id,
      inputs: [{
        resolutionId: rollbackPrompt.id,
        inputKind: 'user_prompt',
        includedContentHash: hashContent('rollback prompt'),
        contentLengthBytes: 15,
      }],
    });
    await client.query(
      `CREATE FUNCTION provenance_test_fail_generation_output()
       RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         RAISE EXCEPTION 'forced generation output failure' USING ERRCODE = '23514';
       END;
       $$`,
    );
    await client.query(
      `CREATE TRIGGER provenance_test_fail_generation_output
       BEFORE INSERT ON content_generation_outputs
       FOR EACH ROW EXECUTE FUNCTION provenance_test_fail_generation_output()`,
    );
    outputFailureTriggerCreated = true;
    const rollbackPayload = { id: rollbackItem.id, question: 'rollback output' };
    await assert.rejects(
      service.completeGenerationAttempt({
        actorUserId: ownerId,
        runId: rollbackRun.id,
        attemptId: rollbackAttempt.id,
        outputs: [{
          outputKey: 'rollback-output',
          artifactId: rollbackArtifact.artifact.id,
          itemId: rollbackItem.id,
          operationKey: 'rollback-output',
          contentHash: hashContent(rollbackPayload),
          contentSnapshot: { format: 'question-v1' },
          outputPayload: rollbackPayload,
        }],
      }),
      (error) => error.code === 'PROVENANCE_INTEGRITY_VIOLATION',
    );
    const rollbackState = await client.query(
      `SELECT attempt.status,
              (SELECT count(*)::int FROM content_generation_outputs output
                WHERE output.run_id = attempt.run_id) AS output_count,
              (SELECT count(*)::int FROM content_revisions revision
                WHERE revision.item_id = $2) AS revision_count
         FROM content_generation_attempts attempt
        WHERE attempt.id = $1`,
      [rollbackAttempt.id, rollbackItem.id],
    );
    assert.deepEqual(rollbackState.rows[0], {
      status: 'provider_started',
      output_count: 0,
      revision_count: 0,
    });
  } finally {
    if (outputFailureTriggerCreated) {
      await client.query('DROP TRIGGER IF EXISTS provenance_test_fail_generation_output ON content_generation_outputs');
      await client.query('DROP FUNCTION IF EXISTS provenance_test_fail_generation_output()');
    }
    if (linkFailureTriggerCreated) {
      await client.query('DROP TRIGGER IF EXISTS provenance_test_fail_generation_run_link ON content_generation_runs');
      await client.query('DROP FUNCTION IF EXISTS provenance_test_fail_generation_run_link()');
    }
    client.release();
  }
});

test('chat migrations preserve legacy messages, enforce owner links, and roll back atomically', {
  skip: !databaseUrl,
}, async () => {
  const migrationSchema = `eduflow_chat_compat_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
  const client = await pool.connect();
  let schemaCreated = false;
  try {
    await client.query(`CREATE SCHEMA "${migrationSchema}"`);
    schemaCreated = true;
    await applyMigrations(client, {
      schemaName: migrationSchema,
      through: '056_question_generation_output_payload',
    });
    await client.query(`SET search_path TO "${migrationSchema}"`);

    const ownerId = await insertUser(client, 'student');
    const otherOwnerId = await insertUser(client, 'student');
    const conversationId = randomUUID();
    const messageId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_conversations (id, user_id, user_role, title)
       VALUES ($1, $2, 'student', 'Legacy conversation')`,
      [conversationId, ownerId],
    );
    await client.query(
      `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content)
       VALUES ($1, $2, 'assistant', 'Legacy answer')`,
      [messageId, conversationId],
    );

    assert.deepEqual(await applyMigrations(client, {
      schemaName: migrationSchema,
      through: '057_chat_application_context_provenance',
    }), ['057_chat_application_context_provenance']);
    const migration058 = fs.readFileSync(
      path.join(__dirname, 'migrations', '058_chat_conversation_lifecycle.sql'),
      'utf8',
    );
    await client.query('BEGIN');
    try {
      await client.query(`SET LOCAL search_path TO "${migrationSchema}"`);
      await client.query(migration058);
    } finally {
      await client.query('ROLLBACK');
    }
    const rolledBackColumn = await client.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'ai_chat_conversations'
          AND column_name = 'deleted_at'`,
      [migrationSchema],
    );
    assert.equal(rolledBackColumn.rowCount, 0);

    assert.deepEqual(await applyMigrations(client, { schemaName: migrationSchema }), [
      '058_chat_conversation_lifecycle',
    ]);
    await client.query(`SET search_path TO "${migrationSchema}"`);
    const preservedLegacy = await client.query(
      `SELECT conversation.deleted_at, message.content,
              message.generation_run_id, message.generation_output_id
         FROM ai_chat_conversations conversation
         JOIN ai_chat_messages message ON message.conversation_id = conversation.id
        WHERE conversation.id = $1 AND message.id = $2`,
      [conversationId, messageId],
    );
    assert.deepEqual(preservedLegacy.rows[0], {
      deleted_at: null,
      content: 'Legacy answer',
      generation_run_id: null,
      generation_output_id: null,
    });
    const legacyArtifacts = await client.query(
      `SELECT count(*)::int AS count
         FROM content_provenance_artifacts
        WHERE target_kind = 'ai_chat_messages' AND target_id = $1`,
      [messageId],
    );
    assert.equal(legacyArtifacts.rows[0].count, 0);

    const scopedPool = () => ({
      connect: async () => {
        const scopedClient = await pool.connect();
        try {
          await scopedClient.query(`SET search_path TO "${migrationSchema}"`);
          return scopedClient;
        } catch (error) {
          scopedClient.release();
          throw error;
        }
      },
      query: async (sql, values) => {
        const scopedClient = await pool.connect();
        try {
          await scopedClient.query(`SET search_path TO "${migrationSchema}"`);
          return await scopedClient.query(sql, values);
        } finally {
          scopedClient.release();
        }
      },
    });
    const provenance = createContentProvenanceService(scopedPool);
    const validRun = await provenance.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'chat',
      policyVersion: 'chat-v1',
      idempotencyKey: 'legacy-owner-valid-run',
      chatConversationId: conversationId,
    });
    assert.ok(validRun.id);
    await assert.rejects(
      provenance.createGenerationRun({
        actorUserId: otherOwnerId,
        endpoint: 'chat',
        policyVersion: 'chat-v1',
        idempotencyKey: 'legacy-owner-invalid-run',
        chatConversationId: conversationId,
      }),
      (error) => error.code === 'PROVENANCE_INTEGRITY_VIOLATION',
    );
  } finally {
    if (schemaCreated) await client.query(`DROP SCHEMA "${migrationSchema}" CASCADE`);
    client.release();
  }
});

test('chat provenance persists application-context manifests, output lineage, ownership, replay, and deletion tombstones', {
  skip: !databaseUrl,
}, async () => {
  const client = await connectToSchema();
  const servicePool = () => ({
    connect: connectToSchema,
    query: async (sql, values) => {
      const scopedClient = await connectToSchema();
      try {
        return await scopedClient.query(sql, values);
      } finally {
        scopedClient.release();
      }
    },
  });
  const service = createContentProvenanceService(servicePool);

  try {
    const ownerId = await insertUser(client, 'lecturer');
    const conversationId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_conversations (id, user_id, user_role, title)
       VALUES ($1, $2, 'lecturer', 'Chat provenance integration')`,
      [conversationId, ownerId],
    );
    const prompt = 'Explain my recent learning progress.';
    const applicationContext = {
      assignmentId: randomUUID(),
      score: 9.5,
    };
    const contextJson = JSON.stringify(applicationContext);
    const providerInput = JSON.stringify({ prompt, context: applicationContext });
    const run = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'chat',
      policyVersion: 'chat-v1',
      idempotencyKey: 'chat-provenance-integration-run',
      requestHash: hashContent({ prompt }),
      chatConversationId: conversationId,
    });
    const repeatedRun = await service.createGenerationRun({
      actorUserId: ownerId,
      endpoint: 'chat',
      policyVersion: 'chat-v1',
      idempotencyKey: 'chat-provenance-integration-run',
      requestHash: hashContent({ prompt }),
      chatConversationId: conversationId,
    });
    assert.equal(repeatedRun.id, run.id);
    await assert.rejects(
      service.createGenerationRun({
        actorUserId: ownerId,
        endpoint: 'chat',
        policyVersion: 'chat-v1',
        idempotencyKey: 'chat-provenance-integration-run',
        requestHash: hashContent({ prompt: 'different prompt' }),
        chatConversationId: conversationId,
      }),
      (error) => error.code === 'PROVENANCE_IDEMPOTENCY_CONFLICT',
    );

    const runArtifact = await service.createGenerationRunArtifact({
      actorUserId: ownerId,
      runId: run.id,
    });
    const attempt = await service.createGenerationAttempt({
      actorUserId: ownerId,
      runId: run.id,
      idempotencyKey: 'chat-provenance-integration-provider-call-1',
    });
    const promptResolution = await service.recordUserPrompt({
      actorUserId: ownerId,
      runId: run.id,
      attemptId: attempt.id,
      resolutionKey: 'chat-provenance-integration-prompt',
    });
    const contextResolution = await service.resolveApplicationContext({
      actorUserId: ownerId,
      runId: run.id,
      attemptId: attempt.id,
      resolutionKey: 'chat-provenance-integration-context',
      contextType: 'student.assignments',
      recordKeyHash: hashContent(applicationContext.assignmentId),
      version: 'assignment-version-1',
      authorized: true,
    });
    const providerAttempt = await service.startProviderAttempt({
      actor: { userId: ownerId, role: 'lecturer' },
      runId: run.id,
      attemptId: attempt.id,
      inputs: [
        {
          resolutionId: promptResolution.id,
          inputKind: 'user_prompt',
          includedContentHash: hashContent(prompt),
          contentLengthBytes: Buffer.byteLength(prompt, 'utf8'),
        },
        {
          resolutionId: contextResolution.id,
          inputKind: 'application_context',
          includedContentHash: hashContent(contextJson),
          contentLengthBytes: Buffer.byteLength(contextJson, 'utf8'),
        },
      ],
      providerInputHash: hashContent(providerInput),
      providerInputLengthBytes: Buffer.byteLength(providerInput, 'utf8'),
    });
    const manifest = await client.query(
      `SELECT resolution.source_kind, resolution.application_context_type,
              resolution.application_context_record_key_hash,
              resolution.application_context_version, input.input_kind,
              input.included_content_hash, input.content_length_bytes
         FROM generation_attempt_inputs input
         JOIN generation_source_resolutions resolution
           ON resolution.id = input.resolution_id AND resolution.attempt_id = input.attempt_id
        WHERE input.attempt_id = $1
        ORDER BY input.ordinal`,
      [attempt.id],
    );
    assert.deepEqual(manifest.rows.map((row) => row.input_kind), ['user_prompt', 'application_context']);
    assert.equal(manifest.rows[1].source_kind, 'application_context');
    assert.equal(manifest.rows[1].application_context_type, 'student.assignments');
    assert.equal(manifest.rows[1].application_context_record_key_hash, hashContent(applicationContext.assignmentId));
    assert.equal(manifest.rows[1].application_context_version, 'assignment-version-1');
    assert.equal(manifest.rows[1].included_content_hash, hashContent(contextJson));
    const storedAttempt = await client.query(
      `SELECT provider_input_hash, provider_input_length_bytes, manifest_hash
         FROM content_generation_attempts
        WHERE id = $1`,
      [attempt.id],
    );
    assert.equal(storedAttempt.rows[0].provider_input_hash, hashContent(providerInput));
    assert.equal(storedAttempt.rows[0].provider_input_length_bytes, Buffer.byteLength(providerInput, 'utf8'));
    assert.equal(storedAttempt.rows[0].manifest_hash, providerAttempt.manifestHash);

    const reply = 'Your recent learning progress is strong.';
    const outputPayload = { reply };
    const itemId = randomUUID();
    const completed = await service.completeGenerationAttempt({
      actorUserId: ownerId,
      runId: run.id,
      attemptId: attempt.id,
      responseMetadata: { outputKey: 'chat-reply' },
      outputs: [{
        outputKey: 'chat-reply',
        itemId,
        itemType: 'chat_message',
        itemKey: 'chat-reply',
        operationKey: 'chat-provenance-integration-output',
        artifactId: runArtifact.artifact.id,
        contentHash: hashContent(outputPayload),
        contentSnapshot: { format: 'chat-reply-v1' },
        outputPayload,
      }],
    });
    const output = completed.outputs[0];
    const userMessageId = randomUUID();
    const assistantMessageId = randomUUID();
    await client.query(
      `INSERT INTO ai_chat_messages (id, conversation_id, sender_role, content)
       VALUES ($1, $2, 'user', $3), ($4, $2, 'assistant', $5)`,
      [userMessageId, conversationId, prompt, assistantMessageId, reply],
    );

    await assert.rejects(
      service.persistChatTurnLineage({
        actor: { userId: ownerId, role: 'lecturer' },
        conversationId,
        runId: run.id,
        attemptId: attempt.id,
        outputId: randomUUID(),
        userMessageId,
        assistantMessageId,
      }),
      (error) => error.code === 'PROVENANCE_CHAT_OUTPUT_MISMATCH',
    );
    const beforeLineage = await client.query(
      'SELECT count(*)::int AS count FROM content_provenance_artifacts WHERE target_kind = $1 AND target_id = ANY($2::uuid[])',
      ['ai_chat_messages', [userMessageId, assistantMessageId]],
    );
    assert.equal(beforeLineage.rows[0].count, 0);

    await client.query('BEGIN');
    await service.persistChatTurnLineage({
      actor: { userId: ownerId, role: 'lecturer' },
      conversationId,
      runId: run.id,
      attemptId: attempt.id,
      outputId: output.id,
      userMessageId,
      assistantMessageId,
      client,
    });
    const stagedLineage = await client.query(
      'SELECT generation_output_id FROM ai_chat_messages WHERE id = $1',
      [assistantMessageId],
    );
    assert.equal(stagedLineage.rows[0].generation_output_id, output.id);
    await client.query('ROLLBACK');
    const rolledBackLineage = await client.query(
      `SELECT message.generation_output_id,
              count(artifact.id)::int AS artifact_count
         FROM ai_chat_messages message
         LEFT JOIN content_provenance_artifacts artifact
           ON artifact.target_kind = 'ai_chat_messages' AND artifact.target_id = message.id
        WHERE message.id = $1
        GROUP BY message.id`,
      [assistantMessageId],
    );
    assert.equal(rolledBackLineage.rows[0].generation_output_id, null);
    assert.equal(rolledBackLineage.rows[0].artifact_count, 0);

    await client.query('BEGIN');
    try {
      await service.persistChatTurnLineage({
        actor: { userId: ownerId, role: 'lecturer' },
        conversationId,
        runId: run.id,
        attemptId: attempt.id,
        outputId: output.id,
        userMessageId,
        assistantMessageId,
        client,
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }

    const messageLineage = await client.query(
      `SELECT sender_role, generation_run_id, generation_output_id, provenance_artifact_id
         FROM ai_chat_messages
        WHERE id = ANY($1::uuid[])
        ORDER BY sender_role`,
      [[userMessageId, assistantMessageId]],
    );
    assert.equal(messageLineage.rows.length, 2);
    assert.equal(messageLineage.rows.find((row) => row.sender_role === 'assistant').generation_run_id, run.id);
    assert.equal(messageLineage.rows.find((row) => row.sender_role === 'assistant').generation_output_id, output.id);
    assert.ok(messageLineage.rows.every((row) => row.provenance_artifact_id));
    const replay = await service.getGenerationRunOutputs({
      actorUserId: ownerId,
      runId: run.id,
      endpoint: 'chat',
    });
    assert.equal(replay.outputs[0].output_payload.reply, reply);
    assert.equal(await service.getGenerationRunOutputs({
      actorUserId: await insertUser(client, 'lecturer'),
      runId: run.id,
      endpoint: 'chat',
    }), null);

    const historyPath = require.resolve('../services/aiChatHistory.service');
    const originalLoad = Module._load;
    const cachedHistoryModule = require.cache[historyPath];
    delete require.cache[historyPath];
    let history;
    try {
      Module._load = function loadScopedChatHistory(request, parent, isMain) {
        if (request === '../db/pool'  && parent?.filename === historyPath) {
          return { getPool: servicePool };
        }
        return originalLoad.call(this, request, parent, isMain);
      };
      history = require(historyPath);
    } finally {
      Module._load = originalLoad;
      if (cachedHistoryModule) require.cache[historyPath] = cachedHistoryModule;
      else delete require.cache[historyPath];
    }
    await client.query(
      `CREATE FUNCTION provenance_test_fail_chat_delete()
       RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         RAISE EXCEPTION 'forced chat deletion failure' USING ERRCODE = '23514';
       END;
       $$`,
    );
    await client.query(
      `CREATE TRIGGER provenance_test_fail_chat_delete
       BEFORE UPDATE OF deleted_at ON ai_chat_conversations
       FOR EACH ROW EXECUTE FUNCTION provenance_test_fail_chat_delete()`,
    );
    await assert.rejects(
      history.deleteConversation({ userId: ownerId, role: 'lecturer' }, conversationId),
      (error) => error.code === '23514',
    );
    await client.query('DROP TRIGGER provenance_test_fail_chat_delete ON ai_chat_conversations');
    await client.query('DROP FUNCTION provenance_test_fail_chat_delete()');
    const deletionRollback = await client.query(
      `SELECT conversation.deleted_at, message.content, output.output_payload,
              runArtifact.status AS run_artifact_status,
              messageArtifact.status AS message_artifact_status
         FROM ai_chat_conversations conversation
         JOIN ai_chat_messages message ON message.conversation_id = conversation.id
         JOIN content_generation_runs run ON run.chat_conversation_id = conversation.id
         JOIN content_generation_outputs output ON output.run_id = run.id
         JOIN content_provenance_artifacts runArtifact ON runArtifact.id = run.provenance_artifact_id
         JOIN content_provenance_artifacts messageArtifact ON messageArtifact.id = message.provenance_artifact_id
        WHERE conversation.id = $1 AND message.id = $2`,
      [conversationId, assistantMessageId],
    );
    assert.equal(deletionRollback.rows[0].deleted_at, null);
    assert.equal(deletionRollback.rows[0].content, reply);
    assert.deepEqual(deletionRollback.rows[0].output_payload, outputPayload);
    assert.equal(deletionRollback.rows[0].run_artifact_status, 'active');
    assert.equal(deletionRollback.rows[0].message_artifact_status, 'active');
    await history.deleteConversation({ userId: ownerId, role: 'lecturer' }, conversationId);

    const deletedState = await client.query(
      `SELECT conversation.deleted_at, message.content, message.provenance_artifact_id,
              output.output_payload, runArtifact.status AS run_artifact_status,
              messageArtifact.status AS message_artifact_status
         FROM ai_chat_conversations conversation
         JOIN ai_chat_messages message ON message.conversation_id = conversation.id
         JOIN content_generation_runs run ON run.chat_conversation_id = conversation.id
         JOIN content_generation_outputs output ON output.run_id = run.id
         JOIN content_provenance_artifacts runArtifact ON runArtifact.id = run.provenance_artifact_id
         JOIN content_provenance_artifacts messageArtifact ON messageArtifact.id = message.provenance_artifact_id
        WHERE conversation.id = $1 AND message.id = $2`,
      [conversationId, assistantMessageId],
    );
    assert.equal(deletedState.rows[0].content, '[redacted]');
    assert.equal(deletedState.rows[0].output_payload, null);
    assert.ok(deletedState.rows[0].deleted_at);
    assert.equal(deletedState.rows[0].run_artifact_status, 'tombstoned');
    assert.equal(deletedState.rows[0].message_artifact_status, 'tombstoned');
    await assert.rejects(
      service.getGenerationRunOutputs({ actorUserId: ownerId, runId: run.id, endpoint: 'chat' }),
      (error) => ['PROVENANCE_CHAT_DELETED', 'PROVENANCE_OUTPUT_PAYLOAD_UNAVAILABLE'].includes(error.code),
    );
  } finally {
    client.release();
  }
});
