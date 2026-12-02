const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const { test } = require('node:test');

const SCHOOL_ID = '00000000-0000-4000-8000-000000000001';
let activePool;
const poolModulePath = require.resolve('../db/pool');
const poolModule = new Module(poolModulePath);
poolModule.filename = poolModulePath;
poolModule.loaded = true;
poolModule.exports = { getPool: () => activePool };
require.cache[poolModulePath] = poolModule;

const { createClassWithSubjects } = require('./service');

class FakeClassPool {
  constructor({ schoolExists = true, insertError = null } = {}) {
    this.schoolExists = schoolExists;
    this.insertError = insertError;
    this.queries = [];
    this.released = false;
  }

  async connect() {
    return {
      query: async (sql, values = []) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        this.queries.push({ sql: normalized, values });
        if (normalized === 'SELECT id FROM schools WHERE id = $1 AND status = $2 FOR UPDATE') {
          return { rowCount: this.schoolExists ? 1 : 0, rows: this.schoolExists ? [{ id: SCHOOL_ID }] : [] };
        }
        if (normalized.startsWith('INSERT INTO classes')) {
          if (this.insertError) throw this.insertError;
          return { rowCount: 1, rows: [] };
        }
        if (normalized.startsWith('INSERT INTO class_subjects')) return { rowCount: 1, rows: [] };
        return { rowCount: 0, rows: [] };
      },
      release: () => { this.released = true; },
    };
  }
}

test('creates a class with normalized subjects in one transaction', async () => {
  activePool = new FakeClassPool();

  const result = await createClassWithSubjects({
    schoolId: SCHOOL_ID,
    code: ' 11a1 ',
    name: ' Lớp 11A1 ',
    grade: '11',
    academicYear: '2026-2027',
    subjects: [' Toán học ', 'toán học', 'Tiếng Anh'],
    adminScope: 'school',
    allowedSchoolIds: [SCHOOL_ID],
  });

  assert.equal(result.code, '11A1');
  assert.equal(result.name, 'Lớp 11A1');
  assert.deepEqual(result.subjects, ['Toán học', 'Tiếng Anh']);
  assert.match(result.id, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(activePool.queries.map(({ sql }) => sql), [
    'BEGIN',
    'SELECT id FROM schools WHERE id = $1 AND status = $2 FOR UPDATE',
    'INSERT INTO classes (id, school_id, code, name, grade, academic_year) VALUES ($1, $2, $3, $4, $5, $6)',
    'INSERT INTO class_subjects (class_id, school_id, subject) VALUES ($1, $2, $3)',
    'INSERT INTO class_subjects (class_id, school_id, subject) VALUES ($1, $2, $3)',
    'COMMIT',
  ]);
  assert.equal(activePool.released, true);
});

test('rejects classes outside the school administrator scope without connecting', async () => {
  activePool = new FakeClassPool();

  await assert.rejects(
    createClassWithSubjects({
      schoolId: SCHOOL_ID,
      code: '11A1',
      name: 'Lớp 11A1',
      grade: '11',
      academicYear: '2026-2027',
      subjects: ['Toán học'],
      adminScope: 'school',
      allowedSchoolIds: [],
    }),
    { status: 403 },
  );
  assert.equal(activePool.queries.length, 0);
});

test('rolls back and reports a conflict when the class already exists', async () => {
  activePool = new FakeClassPool({ insertError: Object.assign(new Error('duplicate'), { code: '23505' }) });

  await assert.rejects(
    createClassWithSubjects({
      schoolId: SCHOOL_ID,
      code: '11A1',
      name: 'Lớp 11A1',
      grade: '11',
      academicYear: '2026-2027',
      subjects: ['Toán học'],
      adminScope: 'system',
      allowedSchoolIds: [],
    }),
    { status: 409, message: 'Mã lớp này đã tồn tại trong năm học được chọn.' },
  );
  assert.equal(activePool.queries.at(-1).sql, 'ROLLBACK');
  assert.equal(activePool.released, true);
});
