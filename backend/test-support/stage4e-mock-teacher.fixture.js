const argon2 = require('argon2');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { FIXTURE } = require('../scripts/stage4e-e2e-fixtures');
const { connectVerifiedDatabase } = require('../scripts/stage4e-e2e-safety');

const CONTAINER_NAME = 'eduflow-stage4e-e2e-postgres';
const MOCK_PATH = path.resolve(__dirname, 'gemini-provider-mock.js');
const TEACHER_EMAIL = 'stage4e-mock-teacher@eduflow.invalid';
const TEACHER_PASSWORD = 'E2ETeacher2026!';
const API_ORIGIN = process.env.STAGE4E_API_ORIGIN || 'http://127.0.0.1:3002';

function configureApprovedTestProcess() {
  const containerEnvironment = execFileSync(
    'docker',
    ['inspect', '--format', '{{range .Config.Env}}{{println .}}{{end}}', CONTAINER_NAME],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).split(/\r?\n/);
  const credential = containerEnvironment.find((entry) => (
    entry.startsWith('POSTGRES_PASSWORD=') || entry.startsWith('PGPASSWORD=')
  ));
  if (!credential) {
    throw new Error('Approved E2E database credential is unavailable; refusing to seed.');
  }

  const password = credential.slice(credential.indexOf('=') + 1);
  const databaseUrl = new URL('postgresql://127.0.0.1:5433/eduflow_test');
  databaseUrl.username = 'eduflow_e2e';
  databaseUrl.password = password;

  process.env.NODE_ENV = 'test';
  process.env.EDUFLOW_AI_PROVIDER_MOCK = 'true';
  process.env.DATABASE_URL = databaseUrl.toString();
  process.env.NODE_OPTIONS = `--require="${MOCK_PATH}"`;
  require(MOCK_PATH);
}

async function seedMockTeacher(client) {
  const existing = await client.query(
    `SELECT id, role, status
       FROM users
      WHERE lower(email) = lower($1)`,
    [TEACHER_EMAIL],
  );
  if (existing.rows[0]) {
    if (existing.rows[0].role !== 'lecturer' || existing.rows[0].status !== 'active') {
      throw new Error('Mock teacher email already exists with an unexpected role or status; no changes made.');
    }
    return { userId: existing.rows[0].id, created: false };
  }

  const prerequisites = await client.query(
    `SELECT
       EXISTS (SELECT 1 FROM schools WHERE id = $1 AND status = 'active') AS school_ready,
       EXISTS (SELECT 1 FROM classes WHERE id = $2 AND school_id = $1 AND status = 'active') AS class_ready,
       EXISTS (SELECT 1 FROM school_subjects WHERE id = $3 AND school_id = $1) AS subject_ready,
       EXISTS (SELECT 1 FROM users WHERE id = $4 AND role = 'admin' AND status = 'active') AS admin_ready`,
    [FIXTURE.school, FIXTURE.class, FIXTURE.subject, FIXTURE.admin],
  );
  if (Object.values(prerequisites.rows[0]).some((ready) => !ready)) {
    throw new Error('Required Stage 4E school/class fixtures are unavailable; no changes made.');
  }

  const userId = randomUUID();
  const membershipId = randomUUID();
  const passwordHash = await argon2.hash(TEACHER_PASSWORD, { type: argon2.argon2id });

  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO users
         (id, email, full_name, password_hash, role, admin_scope, profile_completed_at)
       VALUES ($1, $2, 'Stage 4E Mock Teacher', $3, 'lecturer', NULL, now())`,
      [userId, TEACHER_EMAIL, passwordHash],
    );
    await client.query(
      `INSERT INTO school_memberships (id, user_id, school_id, role)
       VALUES ($1, $2, $3, 'lecturer')`,
      [membershipId, userId, FIXTURE.school],
    );
    await client.query(
      `INSERT INTO teacher_profiles (user_id, membership_id, school_id)
       VALUES ($1, $2, $3)`,
      [userId, membershipId, FIXTURE.school],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }

  return { userId, created: true };
}

async function verifyLogin() {
  const response = await fetch(`${API_ORIGIN}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://127.0.0.1:4173',
    },
    body: JSON.stringify({ email: TEACHER_EMAIL, password: TEACHER_PASSWORD }),
  });
  const body = await response.json();
  if (
    response.status !== 200
    || body.success !== true
    || body.user?.email !== TEACHER_EMAIL
    || body.user?.role !== 'lecturer'
    || body.user?.profileComplete !== true
    || body.user?.schoolIds?.length !== 1
  ) {
    throw new Error(`Mock teacher login verification failed with HTTP ${response.status}.`);
  }

  const cookie = response.headers.get('set-cookie')?.match(/eduflow_refresh=[^;]+/)?.[0];
  if (cookie) {
    const logout = await fetch(`${API_ORIGIN}/api/auth/logout`, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:4173', Cookie: cookie },
    });
    if (logout.status !== 200) {
      throw new Error(`Mock teacher test-session logout failed with HTTP ${logout.status}.`);
    }
  }

  return { status: response.status, role: body.user.role };
}

async function main() {
  configureApprovedTestProcess();
  const { client, identity, containers } = await connectVerifiedDatabase();
  try {
    const account = await seedMockTeacher(client);
    const login = await verifyLogin();
    console.log(JSON.stringify({
      database: identity.database_name,
      databaseUser: identity.database_user,
      containerId: containers.test.id,
      email: TEACHER_EMAIL,
      accountCreated: account.created,
      loginStatus: login.status,
      role: login.role,
    }));
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`Stage 4E mock teacher setup failed: ${error.message}`);
  process.exitCode = 1;
});
