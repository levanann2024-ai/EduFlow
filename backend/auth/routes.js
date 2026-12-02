const express = require('express');
const rateLimit = require('express-rate-limit');
const { getPool } = require('../db/pool');
const { getAllowedOrigins } = require('./trustedOrigins');
const {
  demoModeEnabled,
  requireAccountReady,
  requireAuth,
  requirePersistentAccount,
  requireRole,
} = require('./middleware');
const {
  ACCESS_TOKEN_TTL_SECONDS,
  acceptInvitation,
  changePassword,
  completeProfile,
  createUserAccount,
  createInvitation,
  createSchool,
  loadUser,
  listSchools,
  listUsers,
  login,
  rotateRefreshToken,
  resetUserPassword,
  setUserStatus,
  updateUserEmail,
  updateAvatar,
} = require('./service');
const { isPrimarySystemAdmin } = require('./primary-admin');
const { hashRefreshToken, signDemoToken } = require('./tokens');

const router = express.Router();
const REFRESH_COOKIE_NAME = 'eduflow_refresh';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Quá nhiều lần thử. Vui lòng thử lại sau.' },
});

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function cookieOptions() {
  const sameSite = (process.env.AUTH_COOKIE_SAME_SITE || 'lax').toLowerCase();
  if (!['lax', 'strict', 'none'].includes(sameSite)) {
    throw new Error('AUTH_COOKIE_SAME_SITE must be lax, strict, or none.');
  }
  const secure = process.env.NODE_ENV === 'production' || process.env.AUTH_COOKIE_SECURE === 'true';
  if (sameSite === 'none' && !secure) {
    throw new Error('AUTH_COOKIE_SECURE=true is required with SameSite=None.');
  }
  return {
    httpOnly: true,
    secure,
    sameSite,
    path: '/api/auth',
  };
}

const REFRESH_COOKIE_OPTIONS = cookieOptions();

function setRefreshCookie(res, token, expiresAt) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...REFRESH_COOKIE_OPTIONS,
    expires: expiresAt,
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_OPTIONS);
}

function requireTrustedOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin) {
    return res.status(403).json({ success: false, message: 'Thiếu nguồn yêu cầu hợp lệ.' });
  }

  const allowedOrigins = getAllowedOrigins();
  if (!allowedOrigins.includes(origin)) {
    return res.status(403).json({ success: false, message: 'Nguồn yêu cầu không được phép.' });
  }
  return next();
}

router.post('/login', requireTrustedOrigin, loginLimiter, asyncRoute(async (req, res) => {
  const { email, password } = req.body ?? {};
  if (
    typeof email !== 'string'
    || email.length > 254
    || typeof password !== 'string'
    || password.length > 128
  ) {
    return res.status(400).json({ success: false, message: 'Email hoặc mật khẩu không hợp lệ.' });
  }
  const session = await login(email, password);
  setRefreshCookie(res, session.refreshToken, session.expiresAt);
  return res.json({
    success: true,
    accessToken: session.accessToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    user: session.user,
  });
}));

router.post('/refresh', requireTrustedOrigin, asyncRoute(async (req, res) => {
  const refreshToken = req.cookies[REFRESH_COOKIE_NAME];
  if (!refreshToken) {
    return res.status(401).json({ success: false, message: 'Phiên đăng nhập đã hết hạn.' });
  }
  const session = await rotateRefreshToken(refreshToken);
  setRefreshCookie(res, session.refreshToken, session.expiresAt);
  return res.json({
    success: true,
    accessToken: session.accessToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    user: session.user,
  });
}));

router.post('/logout', requireTrustedOrigin, asyncRoute(async (req, res) => {
  const refreshToken = req.cookies[REFRESH_COOKIE_NAME];
  if (refreshToken) {
    const tokenHash = hashRefreshToken(refreshToken);
    await getPool().query(
      `UPDATE auth_sessions
          SET revoked_at = COALESCE(revoked_at, now())
        WHERE id IN (
          SELECT session_id FROM auth_refresh_tokens WHERE token_hash = $1
        )`,
      [tokenHash],
    );
  }
  clearRefreshCookie(res);
  return res.json({ success: true });
}));

router.post('/demo', requireTrustedOrigin, (req, res) => {
  if (!demoModeEnabled()) {
    return res.status(404).json({ success: false, message: 'Không tìm thấy.' });
  }
  const { role } = req.body ?? {};
  if (!['student', 'lecturer', 'admin'].includes(role)) {
    return res.status(400).json({ success: false, message: 'Vai trò demo không hợp lệ.' });
  }
  const accessToken = signDemoToken(role);
  return res.json({
    success: true,
    accessToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    user: {
      id: `demo:${role}`,
      email: `demo-${role}@example.invalid`,
      fullName: role === 'student' ? 'Học sinh demo' : role === 'lecturer' ? 'Giáo viên demo' : 'Quản trị viên demo',
      role,
      schoolIds: [],
      mustChangePassword: false,
      profileComplete: true,
      isDemo: true,
    },
  });
});

router.post('/invitations/accept', requireTrustedOrigin, loginLimiter, asyncRoute(async (req, res) => {
  const { token, fullName, password } = req.body ?? {};
  if (typeof token !== 'string' || token.length < 32 || token.length > 100) {
    return res.status(400).json({ success: false, message: 'Liên kết mời không hợp lệ.' });
  }
  const session = await acceptInvitation({ token, fullName, password });
  setRefreshCookie(res, session.refreshToken, session.expiresAt);
  return res.status(201).json({
    success: true,
    accessToken: session.accessToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    user: session.user,
  });
}));

router.post('/invitations', requireTrustedOrigin, requireAuth, requireAccountReady, requireRole('admin'), asyncRoute(async (req, res) => {
  const { email, role, schoolId } = req.body ?? {};
  if (role === 'admin' && !isPrimarySystemAdmin(req.auth)) {
    return res.status(403).json({ success: false, message: 'Chỉ quản trị viên chính được quản lý tài khoản quản trị viên trường.' });
  }
  if (typeof email !== 'string' || email.length > 254) {
    return res.status(400).json({ success: false, message: 'Email không hợp lệ.' });
  }
  const invitation = await createInvitation({
    email,
    role,
    adminScope: req.auth.adminScope,
    schoolId,
    invitedBy: req.auth.userId,
    allowedSchoolIds: req.auth.schoolIds,
  });
  return res.status(201).json({
    success: true,
    invitationToken: invitation.token,
    expiresAt: invitation.expiresAt,
  });
}));

router.post('/users', requireTrustedOrigin, requireAuth, requireAccountReady, requirePersistentAccount, requireRole('admin'), asyncRoute(async (req, res) => {
  const bodyKeys = Object.keys(req.body ?? {});
  if (
    bodyKeys.length !== 4
    || !['email', 'fullName', 'role', 'schoolId'].every((key) => bodyKeys.includes(key))
    || typeof req.body.email !== 'string'
    || typeof req.body.fullName !== 'string'
    || typeof req.body.role !== 'string'
    || typeof req.body.schoolId !== 'string'
  ) {
    return res.status(400).json({ success: false, message: 'Thông tin tạo tài khoản không hợp lệ.' });
  }
  const user = await createUserAccount({
    ...req.body,
    systemAdmin: req.auth.adminScope === 'system',
    allowedSchoolIds: req.auth.schoolIds,
    primarySystemAdmin: isPrimarySystemAdmin(req.auth),
  });
  return res.status(201).json({ success: true, user });
}));

router.get('/schools', requireAuth, requireAccountReady, requireRole('admin'), asyncRoute(async (req, res) => {
  const schools = await listSchools(req.auth.schoolIds, req.auth.adminScope === 'system');
  return res.json({ success: true, schools });
}));

router.post('/schools', requireTrustedOrigin, requireAuth, requireAccountReady, requireRole('admin'), asyncRoute(async (req, res) => {
  if (req.auth.adminScope !== 'system') {
    return res.status(403).json({ success: false, message: 'Chỉ quản trị viên hệ thống được tạo trường.' });
  }
  const school = await createSchool(req.body?.name);
  return res.status(201).json({ success: true, school });
}));

router.get('/users', requireAuth, requireAccountReady, requireRole('admin'), asyncRoute(async (req, res) => {
  const users = await listUsers(req.auth.schoolIds, req.auth.adminScope === 'system');
  return res.json({ success: true, users });
}));

router.patch('/users/:userId/email', requireTrustedOrigin, requireAuth, requireAccountReady, requireRole('admin'), asyncRoute(async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.userId)) {
    return res.status(400).json({ success: false, message: 'Mã tài khoản không hợp lệ.' });
  }
  const bodyKeys = Object.keys(req.body ?? {});
  if (bodyKeys.length !== 1 || bodyKeys[0] !== 'email' || typeof req.body.email !== 'string') {
    return res.status(400).json({ success: false, message: 'Chỉ được phép cập nhật email.' });
  }
  const user = await updateUserEmail(req.params.userId, req.body.email, {
    actorUserId: req.auth.userId,
    allowedSchoolIds: req.auth.schoolIds,
    systemAdmin: req.auth.adminScope === 'system',
    primarySystemAdmin: isPrimarySystemAdmin(req.auth),
  });
  return res.json({ success: true, user });
}));

router.patch('/users/:userId/status', requireTrustedOrigin, requireAuth, requireAccountReady, requireRole('admin'), asyncRoute(async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.userId)) {
    return res.status(400).json({ success: false, message: 'Mã tài khoản không hợp lệ.' });
  }
  const user = await setUserStatus(req.params.userId, req.body?.status, {
    actorUserId: req.auth.userId,
    allowedSchoolIds: req.auth.schoolIds,
    systemAdmin: req.auth.adminScope === 'system',
    primarySystemAdmin: isPrimarySystemAdmin(req.auth),
  });
  return res.json({ success: true, user });
}));

router.post('/users/:userId/password-reset', requireTrustedOrigin, requireAuth, requireAccountReady, requireRole('admin'), asyncRoute(async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.userId)) {
    return res.status(400).json({ success: false, message: 'Mã tài khoản không hợp lệ.' });
  }
  const user = await resetUserPassword(req.params.userId, {
    actorUserId: req.auth.userId,
    allowedSchoolIds: req.auth.schoolIds,
    systemAdmin: req.auth.adminScope === 'system',
    primarySystemAdmin: isPrimarySystemAdmin(req.auth),
  });
  return res.json({ success: true, user });
}));

router.post('/change-password', requireTrustedOrigin, loginLimiter, requireAuth, requirePersistentAccount, asyncRoute(async (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (typeof currentPassword !== 'string' || currentPassword.length > 128) {
    return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không hợp lệ.' });
  }
  await changePassword(req.auth.userId, currentPassword, newPassword, req.auth.sessionId);
  return res.json({ success: true });
}));

router.post('/complete-profile', requireTrustedOrigin, requireAuth, requirePersistentAccount, asyncRoute(async (req, res) => {
  await completeProfile(req.auth.userId, req.body?.fullName, {
    grade: req.body?.grade,
    studentNumber: req.body?.studentNumber,
    employeeNumber: req.body?.employeeNumber,
  });
  const user = await loadUser(req.auth.userId);
  return res.json({ success: true, user });
}));

router.put('/avatar', requireTrustedOrigin, requireAuth, requirePersistentAccount, asyncRoute(async (req, res) => {
  await updateAvatar(req.auth.userId, req.body?.avatar);
  const user = await loadUser(req.auth.userId);
  return res.json({ success: true, user });
}));

router.get('/onboarding-progress', requireAuth, requireAccountReady, requirePersistentAccount, requireRole('student', 'lecturer'), asyncRoute(async (req, res) => {
  const result = await getPool().query(
    `SELECT page_key
       FROM user_onboarding_progress
      WHERE user_id = $1 AND role = $2
      ORDER BY page_key`,
    [req.auth.userId, req.auth.role],
  );
  return res.json({ success: true, completedPageKeys: result.rows.map((row) => row.page_key) });
}));

router.put('/onboarding-progress/:pageKey', requireTrustedOrigin, requireAuth, requireAccountReady, requirePersistentAccount, requireRole('student', 'lecturer'), asyncRoute(async (req, res) => {
  const { pageKey } = req.params;
  if (typeof pageKey !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pageKey) || pageKey.length > 80) {
    return res.status(400).json({ success: false, message: 'Trang hướng dẫn không hợp lệ.' });
  }
  await getPool().query(
    `INSERT INTO user_onboarding_progress (user_id, role, page_key)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, role, page_key) DO NOTHING`,
    [req.auth.userId, req.auth.role, pageKey],
  );
  return res.json({ success: true });
}));

router.get('/me', requireAuth, asyncRoute(async (req, res) => {
  if (req.auth.isDemo) {
    return res.json({
      success: true,
      user: {
        id: req.auth.userId,
        email: `demo-${req.auth.role}@example.invalid`,
        fullName: req.auth.role === 'student' ? 'Học sinh demo' : req.auth.role === 'lecturer' ? 'Giáo viên demo' : 'Quản trị viên demo',
        role: req.auth.role,
        schoolIds: [],
        mustChangePassword: false,
        profileComplete: true,
        isDemo: true,
      },
    });
  }
  const user = await loadUser(req.auth.userId);
  if (!user) {
    return res.status(401).json({ success: false, message: 'Tài khoản không còn hoạt động.' });
  }
  return res.json({ success: true, user });
}));

module.exports = { router, REFRESH_COOKIE_NAME };
