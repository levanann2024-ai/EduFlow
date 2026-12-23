const assert = require('node:assert/strict');
const argon2 = require('argon2');
const crypto = require('node:crypto');
const Module = require('node:module');
const { after, before, beforeEach, test } = require('node:test');
const cookieParser = require('cookie-parser');
const express = require('express');

process.env.AUTH_JWT_SECRET = crypto.randomBytes(32).toString('base64');
process.env.AUTH_ALLOWED_ORIGINS = 'http://localhost:5173';
process.env.EDUFLOW_DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.PRIMARY_ADMIN_EMAIL = 'test@example.invalid';

let activePool;
const poolModulePath = require.resolve('../db/pool');
const poolModule = new Module(poolModulePath);
poolModule.filename = poolModulePath;
poolModule.loaded = true;
poolModule.exports = { getPool: () => activePool };
require.cache[poolModulePath] = poolModule;

const { router } = require('./routes');
const { signAccessToken } = require('./tokens');

const USER_ID = 'user-test';
const SESSION_ID = 'session-test';
const SCHOOL_ID = 'school-test';
const TARGET_USER_ID = '00000000-0000-4000-8000-000000000002';
const DIRECT_SCHOOL_ID = '00000000-0000-4000-8000-000000000003';
const INITIAL_REFRESH_TOKEN = 'initial-test-refresh-token';
const REFRESH_COOKIE_NAME = 'eduflow_refresh';
const INITIAL_PASSWORD = 'Temporary-Password-2026';
const futureDate = () => new Date(Date.now() + 60 * 60 * 1000);

class FakeAuthPool {
  constructor({ role = 'admin', status = 'active', mustChangePassword = false, passwordHash } = {}) {
    this.user = {
      id: USER_ID,
      email: 'test@example.invalid',
      full_name: 'Test User',
      role,
      admin_scope: role === 'admin' ? 'system' : null,
      status,
      password_hash: passwordHash,
      avatar_url: null,
      must_change_password: mustChangePassword,
      profile_completed_at: new Date(),
      school_ids: role === 'admin' ? [] : [SCHOOL_ID],
    };
    this.profile = { grade: null, student_number: null, employee_number: null, school_id: SCHOOL_ID };
    this.createdProfiles = [];
    this.onboardingPages = new Set();
    this.schoolStudentNumberCounter = 0;
    this.targetUsers = new Map();
    this.sessions = new Map([[
      SESSION_ID,
      {
        id: SESSION_ID,
        user_id: USER_ID,
        expires_at: futureDate(),
        revoked_at: null,
      },
    ]]);
    this.refreshTokens = new Map();
    this.refreshTokens.set(
      require('./tokens').hashRefreshToken(INITIAL_REFRESH_TOKEN),
      {
        id: 'refresh-initial',
        session_id: SESSION_ID,
        expires_at: futureDate(),
        consumed_at: null,
        replaced_by: null,
      },
    );
  }

  async query(sql, values = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized.startsWith('SELECT id, email, password_hash, role, admin_scope, status FROM users')) {
      if (this.user.email.toLowerCase() !== values[0] || this.user.status !== 'active') return { rows: [] };
      return { rows: [this.user] };
    }
    if (normalized.startsWith('SELECT password_hash FROM users WHERE id = $1 AND status = $2')) {
      if (this.user.id !== values[0] || this.user.status !== values[1]) return { rows: [] };
      return { rows: [{ password_hash: this.user.password_hash }] };
    }
    if (normalized.startsWith('UPDATE auth_sessions SET revoked_at = COALESCE')) {
      const token = this.refreshTokens.get(values[0]);
      const session = token  && this.sessions.get(token.session_id);
      if (session) session.revoked_at = new Date();
      return { rowCount: session ? 1 : 0, rows: [] };
    }
    if (normalized.includes('FROM auth_sessions s')) {
      const session = this.sessions.get(values[0]);
      if (
        !session
        || session.user_id !== values[1]
        || session.revoked_at
        || session.expires_at <= new Date()
        || this.user.status !== 'active'
      ) {
        return { rows: [] };
      }
      return {
        rows: [{
          id: this.user.id,
          email: this.user.email,
          role: this.user.role,
          admin_scope: this.user.admin_scope,
          must_change_password: this.user.must_change_password,
          profile_completed_at: this.user.profile_completed_at,
          school_ids: this.user.school_ids,
        }],
      };
    }
    if (normalized.includes('FROM users u')  && normalized.includes('WHERE u.id = $1')) {
      if (values[0] !== this.user.id || this.user.status !== 'active') return { rows: [] };
      return { rows: [this.user] };
    }
    if (normalized.startsWith('UPDATE users SET avatar_url')) {
      if (values[0] !== this.user.id || this.user.status !== 'active') return { rowCount: 0, rows: [] };
      this.user.avatar_url = values[1];
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('SELECT page_key FROM user_onboarding_progress')) {
      if (values[0] !== this.user.id || values[1] !== this.user.role) return { rows: [] };
      return { rows: [...this.onboardingPages].sort().map((page_key) => ({ page_key })) };
    }
    if (normalized.startsWith('INSERT INTO user_onboarding_progress')) {
      if (values[0] === this.user.id  && values[1] === this.user.role) this.onboardingPages.add(values[2]);
      return { rowCount: 1, rows: [] };
    }
    throw new Error(`Unexpected pool query in auth test: ${normalized}`);
  }

  async connect() {
    return {
      query: async (sql, values = []) => this.clientQuery(sql, values),
      release() {},
    };
  }

  async clientQuery(sql, values = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(normalized)) {
      return { rows: [] };
    }
    if (normalized.startsWith('UPDATE schools SET student_number_counter = student_number_counter + 1')) {
      this.schoolStudentNumberCounter += 1;
      return {
        rowCount: 1,
        rows: [{ student_number_counter: this.schoolStudentNumberCounter }],
      };
    }
    if (normalized.startsWith('SELECT 1 FROM schools WHERE id = $1 AND status = $2')) {
      const exists = values[0] === DIRECT_SCHOOL_ID  && values[1] === 'active';
      return { rowCount: exists ? 1 : 0, rows: exists ? [{}] : [] };
    }
    if (normalized.startsWith('SELECT 1 FROM users WHERE lower(email) = $1')) {
      const exists = this.user.email.toLowerCase() === values[0]
        || [...this.targetUsers.values()].some((user) => user.email?.toLowerCase() === values[0]);
      return { rowCount: exists ? 1 : 0, rows: exists ? [{}] : [] };
    }
    if (normalized.startsWith('UPDATE account_invitations')) {
      return { rowCount: 0, rows: [] };
    }
    if (normalized.startsWith('INSERT INTO users')) {
      this.targetUsers.set(values[0], {
        id: values[0],
        email: values[1],
        full_name: values[2],
        password_hash: values[3],
        role: values[4],
        admin_scope: values[5],
        status: 'active',
        must_change_password: true,
        school_ids: [],
      });
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('INSERT INTO school_memberships')) {
      const target = this.targetUsers.get(values[1]);
      if (target) target.school_ids.push(values[2]);
      return { rowCount: target ? 1 : 0, rows: [] };
    }
    if (normalized.startsWith('INSERT INTO student_profiles')) {
      this.createdProfiles.push({
        role: 'student',
        user_id: values[0],
        membership_id: values[1],
        school_id: values[2],
        student_number: values[3],
      });
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('INSERT INTO teacher_profiles')) {
      this.createdProfiles.push({ role: 'lecturer', user_id: values[0], membership_id: values[1], school_id: values[2] });
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('INSERT INTO auth_sessions')) {
      this.sessions.set(values[0], {
        id: values[0],
        user_id: values[1],
        expires_at: values[2],
        revoked_at: null,
      });
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('UPDATE users SET password_hash = $2, must_change_password = false')) {
      if (values[0] !== this.user.id) return { rowCount: 0, rows: [] };
      this.user.password_hash = values[1];
      this.user.must_change_password = false;
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('UPDATE auth_sessions SET revoked_at = COALESCE')
       && normalized.includes('WHERE user_id = $1 AND id <> $2')) {
      let rowCount = 0;
      for (const session of this.sessions.values()) {
        if (session.user_id === values[0]  && session.id !== values[1]  && !session.revoked_at) {
          session.revoked_at = new Date();
          rowCount += 1;
        }
      }
      return { rowCount, rows: [] };
    }
    if (normalized.startsWith('SELECT u.id, u.role, u.admin_scope, u.status FROM users u')) {
      const target = this.targetUsers.get(values[0]);
      const inScope = values[1] || target?.school_ids?.some((schoolId) => values[2].includes(schoolId));
      return {
        rows: target  && inScope
          ? [{ id: target.id, role: target.role, admin_scope: target.admin_scope, status: target.status }]
          : [],
      };
    }
    if (normalized.startsWith('SELECT u.id, u.email, u.role, u.admin_scope FROM users u')) {
      const target = this.targetUsers.get(values[0]);
      const inScope = values[1] || target?.school_ids?.some((schoolId) => values[2].includes(schoolId));
      return {
        rows: target  && inScope
          ? [{ id: target.id, email: target.email, role: target.role, admin_scope: target.admin_scope }]
          : [],
      };
    }
    if (normalized.startsWith('SELECT u.id, u.role, u.admin_scope FROM users u')) {
      const target = this.targetUsers.get(values[0]);
      const inScope = values[1] || target?.school_ids?.some((schoolId) => values[2].includes(schoolId));
      return {
        rows: target  && inScope
          ? [{ id: target.id, role: target.role, admin_scope: target.admin_scope }]
          : [],
      };
    }
    if (normalized.startsWith('UPDATE users SET password_hash = $2, must_change_password = true')) {
      const target = this.targetUsers.get(values[0]);
      if (target) {
        target.password_hash = values[1];
        target.must_change_password = true;
      }
      return { rowCount: target ? 1 : 0, rows: [] };
    }
    if (normalized.startsWith('UPDATE users SET status = $2')) {
      const target = this.targetUsers.get(values[0]);
      if (target) target.status = values[1];
      return { rowCount: target ? 1 : 0, rows: [] };
    }
    if (normalized.startsWith('UPDATE users SET email = $2 WHERE id = $1')) {
      const target = this.targetUsers.get(values[0]);
      if (target) target.email = values[1];
      return { rowCount: target ? 1 : 0, rows: [] };
    }
    if (normalized.startsWith('UPDATE auth_sessions SET revoked_at = COALESCE')
       && normalized.includes('WHERE user_id = $1')) {
      let rowCount = 0;
      for (const session of this.sessions.values()) {
        if (session.user_id === values[0]  && !session.revoked_at) {
          session.revoked_at = new Date();
          rowCount += 1;
        }
      }
      return { rowCount, rows: [] };
    }
    if (normalized.startsWith('SELECT role FROM users')) {
      if (values[0] !== this.user.id || this.user.status !== 'active' || this.user.must_change_password) {
        return { rows: [] };
      }
      return { rows: [{ role: this.user.role }] };
    }
    if (normalized.startsWith('SELECT school_id, student_number FROM student_profiles')) {
      if (this.user.role !== 'student') return { rows: [] };
      return {
        rowCount: 1,
        rows: [{ school_id: this.profile.school_id, student_number: this.profile.student_number }],
      };
    }
    if (normalized.startsWith('UPDATE student_profiles')) {
      this.profile.grade = values[1] || this.profile.grade;
      this.profile.student_number = this.profile.student_number || values[2];
      return { rowCount: this.user.role === 'student' ? 1 : 0, rows: [] };
    }
    if (normalized.startsWith('UPDATE teacher_profiles')) {
      this.profile.employee_number = values[1] || this.profile.employee_number;
      return { rowCount: this.user.role === 'lecturer' ? 1 : 0, rows: [] };
    }
    if (normalized.startsWith('UPDATE users SET full_name')) {
      this.user.full_name = values[1];
      this.user.profile_completed_at = new Date();
      return { rowCount: 1, rows: [] };
    }
    if (normalized.includes('FROM auth_refresh_tokens rt')) {
      const token = this.refreshTokens.get(values[0]);
      if (!token) return { rows: [] };
      const session = this.sessions.get(token.session_id);
      return {
        rows: [{
          refresh_id: token.id,
          session_id: token.session_id,
          refresh_expires_at: token.expires_at,
          consumed_at: token.consumed_at,
          user_id: this.user.id,
          session_expires_at: session.expires_at,
          revoked_at: session.revoked_at,
          status: this.user.status,
          role: this.user.role,
          admin_scope: this.user.admin_scope,
          active_school_count: this.user.school_ids.length,
        }],
      };
    }
    if (normalized.startsWith('INSERT INTO auth_refresh_tokens')) {
      this.refreshTokens.set(values[2], {
        id: values[0],
        session_id: values[1],
        expires_at: values[3],
        consumed_at: null,
        replaced_by: null,
      });
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('UPDATE auth_refresh_tokens')) {
      const token = [...this.refreshTokens.values()].find((entry) => entry.id === values[0]);
      assert.ok(token, 'rotation must update the presented refresh token');
      token.consumed_at = new Date();
      token.replaced_by = values[1];
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('UPDATE auth_sessions SET last_used_at')) {
      return { rowCount: 1, rows: [] };
    }
    if (normalized.startsWith('UPDATE auth_sessions SET revoked_at = COALESCE')) {
      const session = this.sessions.get(values[0]);
      if (session) session.revoked_at = new Date();
      return { rowCount: session ? 1 : 0, rows: [] };
    }
    if (normalized.includes('FROM users u')  && normalized.includes('WHERE u.id = $1')) {
      return this.query(sql, values);
    }
    throw new Error(`Unexpected client query in auth test: ${normalized}`);
  }
}

let server;
let baseUrl;

before(async () => {
testPasswordHash = await argon2.hash(INITIAL_PASSWORD, { type: argon2.argon2id });
const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/auth', router);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ success: false });
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

let testPasswordHash;

beforeEach(() => {
  activePool = new FakeAuthPool({ passwordHash: testPasswordHash });
});

async function post(path, token) {
  return fetch(`${baseUrl}/api/auth/${path}`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      Cookie: `${REFRESH_COOKIE_NAME}=${token}`,
    },
  });
}

function loginWithPassword(email, password) {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });
}

test('LAN and production frontend origins are trusted while other origins remain blocked', async () => {
  const allowedResponse = await fetch(`${baseUrl}/api/auth/demo`, {
    method: 'POST',
    headers: {
      Origin: 'http://192.168.2.2:5173',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role: 'student' }),
  });
  assert.equal(allowedResponse.status, 200);

  const productionResponse = await fetch(`${baseUrl}/api/auth/demo`, {
    method: 'POST',
    headers: {
      Origin: 'https://edu-flow-dun.vercel.app',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role: 'student' }),
  });
  assert.equal(productionResponse.status, 200);

  const blockedResponse = await fetch(`${baseUrl}/api/auth/demo`, {
    method: 'POST',
    headers: {
      Origin: 'http://192.168.2.3:5173',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role: 'student' }),
  });
  assert.equal(blockedResponse.status, 403);
});

async function completeProfile(token, body) {
  return fetch(`${baseUrl}/api/auth/complete-profile`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

async function postWithAccessToken(path, token, body = {}) {
  return fetch(`${baseUrl}/api/auth/${path}`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

function getWithAccessToken(path, token) {
  return fetch(`${baseUrl}/api/auth/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

function putWithAccessToken(path, token, body = {}) {
  return fetch(`${baseUrl}/api/auth/${path}`, {
    method: 'PUT',
    headers: {
      Origin: 'http://localhost:5173',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

function patchWithAccessToken(path, token, body) {
  return fetch(`${baseUrl}/api/auth/${path}`, {
    method: 'PATCH',
    headers: {
      Origin: 'http://localhost:5173',
      Authorization: ['Bearer', token].join(' '),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

function refreshTokenFrom(response) {
  const cookie = response.headers.get('set-cookie') || '';
  const match = cookie.match(new RegExp(`${REFRESH_COOKIE_NAME}=([^;]+)`));
  assert.ok(match, 'successful refresh must set a successor refresh cookie');
  return match[1];
}

test('refresh rotation accepts the successor, rejects replay, and revokes the session', async () => {
  const firstRotation = await post('refresh', INITIAL_REFRESH_TOKEN);
  assert.equal(firstRotation.status, 200);
  const successor = refreshTokenFrom(firstRotation);

  const secondRotation = await post('refresh', successor);
  assert.equal(secondRotation.status, 200);
  const latestToken = refreshTokenFrom(secondRotation);

  const replay = await post('refresh', INITIAL_REFRESH_TOKEN);
  assert.equal(replay.status, 401);
  assert.ok(activePool.sessions.get(SESSION_ID).revoked_at);

  const afterReplay = await post('refresh', latestToken);
  assert.equal(afterReplay.status, 401);
  assert.equal(activePool.sessions.size, 1);
});

test('temporary-password login requires a change, blocks protected APIs, and accepts the new password', async () => {
  activePool = new FakeAuthPool({
    role: 'student',
    mustChangePassword: true,
    passwordHash: testPasswordHash,
  });

  const firstLogin = await loginWithPassword(activePool.user.email, INITIAL_PASSWORD);
  assert.equal(firstLogin.status, 200);
  const firstSession = await firstLogin.json();
  assert.equal(firstSession.user.mustChangePassword, true);

  const blockedRequest = await getWithAccessToken('users', firstSession.accessToken);
  assert.equal(blockedRequest.status, 403);
  assert.equal((await blockedRequest.json()).code, 'ACCOUNT_SETUP_REQUIRED');

  const weakPasswordResponse = await postWithAccessToken('change-password', firstSession.accessToken, {
    currentPassword: INITIAL_PASSWORD,
    newPassword: 'aaaaaaaaaaaa',
  });
  assert.equal(weakPasswordResponse.status, 400);
  assert.equal(activePool.user.must_change_password, true);

  const changeResponse = await postWithAccessToken('change-password', firstSession.accessToken, {
    currentPassword: INITIAL_PASSWORD,
    newPassword: 'My-New-Strong-Passphrase-2030',
  });
  assert.equal(changeResponse.status, 200);
  assert.equal(activePool.user.must_change_password, false);

  const oldPasswordLogin = await loginWithPassword(activePool.user.email, INITIAL_PASSWORD);
  assert.equal(oldPasswordLogin.status, 401);
  assert.equal((await oldPasswordLogin.json()).success, false);

  const nextLogin = await loginWithPassword(activePool.user.email, 'My-New-Strong-Passphrase-2030');
  assert.equal(nextLogin.status, 200);
  assert.equal((await nextLogin.json()).user.mustChangePassword, false);
});

test('logout revokes the session and prevents refresh from creating another session', async () => {
  const logout = await post('logout', INITIAL_REFRESH_TOKEN);
  assert.equal(logout.status, 200);
  assert.ok(logout.headers.get('set-cookie').includes(`${REFRESH_COOKIE_NAME}=;`));
  assert.ok(activePool.sessions.get(SESSION_ID).revoked_at);

  const refreshAfterLogout = await post('refresh', INITIAL_REFRESH_TOKEN);
  assert.equal(refreshAfterLogout.status, 401);
  assert.equal(activePool.sessions.size, 1);
});

test('refresh rejects a lecturer with multiple active schools and revokes the session', async () => {
  activePool = new FakeAuthPool({ role: 'lecturer' });
  activePool.user.school_ids = ['school-one', 'school-two'];

  const response = await post('refresh', INITIAL_REFRESH_TOKEN);

  assert.equal(response.status, 401);
  assert.ok(activePool.sessions.get(SESSION_ID).revoked_at);
  assert.equal(activePool.refreshTokens.size, 1);
});

test('expired and disabled accounts are rejected, and non-admins cannot access admin APIs', async () => {
  const expiredToken = require('jsonwebtoken').sign(
    { sid: SESSION_ID },
    process.env.AUTH_JWT_SECRET,
    {
      algorithm: 'HS256',
      subject: USER_ID,
      issuer: 'eduflow-api',
      audience: 'eduflow-app',
      expiresIn: -1,
    },
  );
  const expiredResponse = await getWithAccessToken('me', expiredToken);
  assert.equal(expiredResponse.status, 401);

  const expiredRefresh = [...activePool.refreshTokens.values()][0];
  expiredRefresh.expires_at = new Date(Date.now() - 1000);
  const expiredRefreshResponse = await post('refresh', INITIAL_REFRESH_TOKEN);
  assert.equal(expiredRefreshResponse.status, 401);
  assert.ok(activePool.sessions.get(SESSION_ID).revoked_at);

  activePool = new FakeAuthPool();
  activePool.user.status = 'disabled';
  const disabledResponse = await getWithAccessToken(
    'me',
    signAccessToken(USER_ID, SESSION_ID),
  );
  assert.equal(disabledResponse.status, 401);

  activePool = new FakeAuthPool({ role: 'student' });
  const studentToken = signAccessToken(USER_ID, SESSION_ID);
  const usersResponse = await getWithAccessToken('users', studentToken);
  const schoolsResponse = await getWithAccessToken('schools', studentToken);
  const statusResponse = await patchWithAccessToken(`users/${TARGET_USER_ID}/status`, studentToken, { status: 'disabled' });
  assert.equal(usersResponse.status, 403);
  assert.equal(schoolsResponse.status, 403);
  assert.equal(statusResponse.status, 403);

  activePool.user.school_ids = ['school-one', 'school-two'];
  const inconsistentScopeResponse = await getWithAccessToken('me', studentToken);
  assert.equal(inconsistentScopeResponse.status, 409);
  assert.equal((await inconsistentScopeResponse.json()).code, 'SCHOOL_MEMBERSHIP_INVARIANT_VIOLATION');
});

test('students and lecturers can persist onboarding completion separately by page', async () => {
  activePool = new FakeAuthPool({ role: 'student' });
  const studentToken = signAccessToken(USER_ID, SESSION_ID);
  const studentStatus = await getWithAccessToken('onboarding-progress', studentToken);
  assert.equal(studentStatus.status, 200);
  assert.deepEqual((await studentStatus.json()).completedPageKeys, []);

  const invalidPage = await putWithAccessToken('onboarding-progress/not a page', studentToken);
  assert.equal(invalidPage.status, 400);

  const studentSave = await putWithAccessToken('onboarding-progress/my-classes-subject-lessons', studentToken);
  assert.equal(studentSave.status, 200);
  const savedStudentStatus = await getWithAccessToken('onboarding-progress', studentToken);
  assert.deepEqual((await savedStudentStatus.json()).completedPageKeys, ['my-classes-subject-lessons']);

  activePool = new FakeAuthPool({ role: 'lecturer' });
  const lecturerToken = signAccessToken(USER_ID, SESSION_ID);
  const lecturerStatus = await getWithAccessToken('onboarding-progress', lecturerToken);
  assert.deepEqual((await lecturerStatus.json()).completedPageKeys, []);
  const lecturerSave = await putWithAccessToken('onboarding-progress/exam-monitor-room', lecturerToken);
  assert.equal(lecturerSave.status, 200);
  const savedLecturerStatus = await getWithAccessToken('onboarding-progress', lecturerToken);
  assert.deepEqual((await savedLecturerStatus.json()).completedPageKeys, ['exam-monitor-room']);

  activePool = new FakeAuthPool({ role: 'admin' });
  const adminStatus = await getWithAccessToken('onboarding-progress', signAccessToken(USER_ID, SESSION_ID));
  assert.equal(adminStatus.status, 403);
});

test('admins can disable accounts, revoke sessions, and re-enable them without restoring old sessions', async () => {
  activePool.targetUsers.set(TARGET_USER_ID, {
    id: TARGET_USER_ID,
    role: 'student',
    admin_scope: null,
    status: 'active',
    school_ids: [SCHOOL_ID],
  });
  activePool.sessions.set('target-session', {
    id: 'target-session',
    user_id: TARGET_USER_ID,
    expires_at: futureDate(),
    revoked_at: null,
  });
  const adminToken = signAccessToken(USER_ID, SESSION_ID);

  const disableResponse = await patchWithAccessToken(
    `users/${TARGET_USER_ID}/status`,
    adminToken,
    { status: 'disabled' },
  );
  assert.equal(disableResponse.status, 200);
  assert.deepEqual(await disableResponse.json(), {
    success: true,
    user: { id: TARGET_USER_ID, status: 'disabled' },
  });
  assert.equal(activePool.targetUsers.get(TARGET_USER_ID).status, 'disabled');
  assert.ok(activePool.sessions.get('target-session').revoked_at);

  const enableResponse = await patchWithAccessToken(
    `users/${TARGET_USER_ID}/status`,
    adminToken,
    { status: 'active' },
  );
  assert.equal(enableResponse.status, 200);
  assert.equal(activePool.targetUsers.get(TARGET_USER_ID).status, 'active');
  assert.ok(activePool.sessions.get('target-session').revoked_at);
});

test('admins can change only a non-admin account email within their scope', async () => {
  activePool.targetUsers.set(TARGET_USER_ID, {
    id: TARGET_USER_ID,
    email: 'old@example.invalid',
    role: 'student',
    admin_scope: null,
    status: 'active',
    school_ids: [SCHOOL_ID],
    full_name: 'Student User',
    password_hash: 'unchanged-password-hash',
  });
  const adminToken = signAccessToken(USER_ID, SESSION_ID);

  const response = await patchWithAccessToken(
    `users/${TARGET_USER_ID}/email`,
    adminToken,
    { email: ' New.Email@example.test ' },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true,
    user: { id: TARGET_USER_ID, email: 'new.email@example.test' },
  });
  assert.equal(activePool.targetUsers.get(TARGET_USER_ID).email, 'new.email@example.test');
  assert.equal(activePool.targetUsers.get(TARGET_USER_ID).full_name, 'Student User');
  assert.equal(activePool.targetUsers.get(TARGET_USER_ID).password_hash, 'unchanged-password-hash');

  const invalidEmail = await patchWithAccessToken(
    `users/${TARGET_USER_ID}/email`,
    adminToken,
    { email: 'not-an-email' },
  );
  assert.equal(invalidEmail.status, 400);
  const otherField = await patchWithAccessToken(
    `users/${TARGET_USER_ID}/email`,
    adminToken,
    { email: 'valid@example.test', role: 'lecturer' },
  );
  assert.equal(otherField.status, 400);
  assert.equal(activePool.targetUsers.get(TARGET_USER_ID).email, 'new.email@example.test');
});

test('admins can issue a one-time 12-character alphanumeric password and revoke target sessions', async () => {
  activePool.targetUsers.set(TARGET_USER_ID, {
    id: TARGET_USER_ID,
    role: 'student',
    admin_scope: null,
    status: 'active',
    school_ids: [SCHOOL_ID],
    password_hash: 'old-password-hash',
    must_change_password: false,
  });
  activePool.sessions.set('target-session', {
    id: 'target-session',
    user_id: TARGET_USER_ID,
    expires_at: futureDate(),
    revoked_at: null,
  });

  const response = await postWithAccessToken(
    `users/${TARGET_USER_ID}/password-reset`,
    signAccessToken(USER_ID, SESSION_ID),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  const { temporaryPassword } = body.user;
  assert.equal(body.success, true);
  assert.equal(body.user.id, TARGET_USER_ID);
  assert.equal(temporaryPassword.length, 12);
  assert.match(temporaryPassword, /[A-Za-z]/);
  assert.match(temporaryPassword, /\d/);
  assert.equal(activePool.targetUsers.get(TARGET_USER_ID).must_change_password, true);
  assert.ok(await argon2.verify(activePool.targetUsers.get(TARGET_USER_ID).password_hash, temporaryPassword));
  assert.ok(activePool.sessions.get('target-session').revoked_at);

  activePool.targetUsers.set(TARGET_USER_ID, {
    ...activePool.targetUsers.get(TARGET_USER_ID),
    role: 'admin',
    admin_scope: 'school',
  });
  activePool.user.email = 'another-admin@example.invalid';
  const adminTargetResponse = await postWithAccessToken(
    `users/${TARGET_USER_ID}/password-reset`,
    signAccessToken(USER_ID, SESSION_ID),
  );
  assert.equal(adminTargetResponse.status, 403);
});

test('primary system admin directly creates school admins with a forced password change', async () => {
  const response = await postWithAccessToken(
    'users',
    signAccessToken(USER_ID, SESSION_ID),
    {
      email: ' ThanhBinh@example.test ',
      fullName: 'Thanh Bình',
      role: 'admin',
      schoolId: DIRECT_SCHOOL_ID,
    },
  );
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.user.email, 'thanhbinh@example.test');
  assert.equal(body.user.role, 'admin');
  assert.equal(body.user.admin_scope, 'school');
  assert.deepEqual(body.user.school_ids, [DIRECT_SCHOOL_ID]);
  assert.equal(body.user.temporaryPassword.length, 12);

  const createdUser = activePool.targetUsers.get(body.user.id);
  assert.equal(createdUser.must_change_password, true);
  assert.ok(await argon2.verify(createdUser.password_hash, body.user.temporaryPassword));

  const emailResponse = await patchWithAccessToken(
    `users/${body.user.id}/email`,
    signAccessToken(USER_ID, SESSION_ID),
    { email: 'updated.thanhbinh@example.test' },
  );
  assert.equal(emailResponse.status, 200);
  assert.equal(activePool.targetUsers.get(body.user.id).email, 'updated.thanhbinh@example.test');

  const resetResponse = await postWithAccessToken(
    `users/${body.user.id}/password-reset`,
    signAccessToken(USER_ID, SESSION_ID),
  );
  assert.equal(resetResponse.status, 200);
  assert.equal(activePool.targetUsers.get(body.user.id).must_change_password, true);

  const disableResponse = await patchWithAccessToken(
    `users/${body.user.id}/status`,
    signAccessToken(USER_ID, SESSION_ID),
    { status: 'disabled' },
  );
  assert.equal(disableResponse.status, 200);
  assert.equal(activePool.targetUsers.get(body.user.id).status, 'disabled');

  activePool.user.email = 'another-admin@example.invalid';
  const forbiddenResponse = await postWithAccessToken(
    'users',
    signAccessToken(USER_ID, SESSION_ID),
    {
      email: 'another@example.test',
      fullName: 'Another Admin',
      role: 'admin',
      schoolId: DIRECT_SCHOOL_ID,
    },
  );
  assert.equal(forbiddenResponse.status, 403);
  const forbiddenStatus = await patchWithAccessToken(
    `users/${body.user.id}/status`,
    signAccessToken(USER_ID, SESSION_ID),
    { status: 'active' },
  );
  assert.equal(forbiddenStatus.status, 403);
  const forbiddenReset = await postWithAccessToken(
    `users/${body.user.id}/password-reset`,
    signAccessToken(USER_ID, SESSION_ID),
  );
  assert.equal(forbiddenReset.status, 403);
  const forbiddenEmail = await patchWithAccessToken(
    `users/${body.user.id}/email`,
    signAccessToken(USER_ID, SESSION_ID),
    { email: 'hijacked@example.test' },
  );
  assert.equal(forbiddenEmail.status, 403);
});

test('admins directly create student and lecturer accounts with the required profiles', async () => {
  const studentResponse = await postWithAccessToken(
    'users',
    signAccessToken(USER_ID, SESSION_ID),
    {
      email: 'student@example.test',
      fullName: 'Student User',
      role: 'student',
      schoolId: DIRECT_SCHOOL_ID,
    },
  );
  assert.equal(studentResponse.status, 201);
  const student = await studentResponse.json();
  assert.equal(student.user.role, 'student');
  assert.equal(student.user.student_number, '910001');
  assert.equal(activePool.targetUsers.get(student.user.id).must_change_password, true);

  const secondStudentResponse = await postWithAccessToken(
    'users',
    signAccessToken(USER_ID, SESSION_ID),
    {
      email: 'student-two@example.test',
      fullName: 'Second Student',
      role: 'student',
      schoolId: DIRECT_SCHOOL_ID,
    },
  );
  assert.equal(secondStudentResponse.status, 201);
  assert.equal((await secondStudentResponse.json()).user.student_number, '910002');

  const lecturerResponse = await postWithAccessToken(
    'users',
    signAccessToken(USER_ID, SESSION_ID),
    {
      email: 'lecturer@example.test',
      fullName: 'Lecturer User',
      role: 'lecturer',
      schoolId: DIRECT_SCHOOL_ID,
    },
  );
  assert.equal(lecturerResponse.status, 201);
  const lecturer = await lecturerResponse.json();
  assert.equal(lecturer.user.role, 'lecturer');
  assert.deepEqual(
    activePool.createdProfiles.map((profile) => profile.role),
    ['student', 'student', 'lecturer'],
  );
  assert.deepEqual(
    activePool.createdProfiles.map((profile) => profile.student_number).filter(Boolean),
    ['910001', '910002'],
  );
});

test('role-specific profile completion stores optional student and lecturer details', async () => {
  activePool = new FakeAuthPool({ role: 'student' });
  const studentToken = signAccessToken(USER_ID, SESSION_ID);
  const studentResponse = await completeProfile(studentToken, {
    fullName: 'Student User',
    grade: '10A',
    studentNumber: 'ST-001',
  });
  assert.equal(studentResponse.status, 200);
  assert.deepEqual(activePool.profile, {
    grade: '10A',
    student_number: '910001',
    employee_number: null,
    school_id: SCHOOL_ID,
  });
  assert.ok(activePool.user.profile_completed_at);

  activePool = new FakeAuthPool({ role: 'lecturer' });
  const lecturerToken = signAccessToken(USER_ID, SESSION_ID);
  const lecturerResponse = await completeProfile(lecturerToken, {
    fullName: 'Lecturer User',
    employeeNumber: 'TC-001',
  });
  assert.equal(lecturerResponse.status, 200);
  assert.deepEqual(activePool.profile, {
    grade: null,
    student_number: null,
    employee_number: 'TC-001',
    school_id: SCHOOL_ID,
  });
  assert.ok(activePool.user.profile_completed_at);
});

test('demo accounts cannot change a real account password or profile', async () => {
  const demoToken = require('./tokens').signDemoToken('student');
  const passwordResponse = await postWithAccessToken('change-password', demoToken, {
    currentPassword: 'not-a-real-password',
    newPassword: 'not-a-real-password-either',
  });
  const profileResponse = await postWithAccessToken('complete-profile', demoToken, {
    fullName: 'Demo User',
    grade: '10A',
  });

  assert.equal(passwordResponse.status, 403);
  assert.equal(profileResponse.status, 403);
  assert.equal(activePool.user.full_name, 'Test User');
});

test('avatar updates persist for the account and reject unsupported image formats', async () => {
  const token = signAccessToken(USER_ID, SESSION_ID);
  const avatar = 'data:image/webp;base64,AAAA';
  const response = await fetch(`${baseUrl}/api/auth/avatar`, {
    method: 'PUT',
    headers: avatarRequestHeaders(token),
    body: JSON.stringify({ avatar }),
  });

  assert.equal(response.status, 200);
  assert.equal(activePool.user.avatar_url, avatar);
  assert.equal((await response.json()).user.avatarUrl, avatar);

  const invalidResponse = await fetch(`${baseUrl}/api/auth/avatar`, {
    method: 'PUT',
    headers: avatarRequestHeaders(token),
    body: JSON.stringify({ avatar: 'data:image/svg+xml;base64,AAAA' }),
  });
  assert.equal(invalidResponse.status, 400);
  assert.equal(activePool.user.avatar_url, avatar);
});

function avatarRequestHeaders(token) {
  const headers = new Headers({ Origin: 'http://localhost:5173', 'Content-Type': 'application/json' });
  headers.set('Authorization', ['Bearer ', token].join(''));
  return headers;
}
