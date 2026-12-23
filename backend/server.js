require('dotenv').config();

const express = require('express');
const cookieParser = require('cookie-parser');
const aiRoutes = require('./routes/ai.routes');
const adminSchoolRoutes = require('./routes/adminSchool.routes');
const schoolRoutes = require('./routes/school.routes');
const savedItemsRoutes = require('./routes/savedItems.routes');
const { router: authRoutes } = require('./auth/routes');
const { getAllowedOrigins } = require('./auth/trustedOrigins');
const { requireAccountReady, requireAuth } = require('./auth/middleware');
const { purgeExpiredStudentExamMobileUploadSessions } = require('./services/school.service');
const {
  isExamObjectCheckEnabled,
  purgeExpiredExamObjectEvidence,
  recoverStaleExamObjectChecks,
} = require('./services/examObjectCheck.service');

const app = express();
const port = Number(process.env.PORT) || 3001;
const host = process.env.HOST || '0.0.0.0';
const trustedProxyHops = process.env.TRUST_PROXY_HOPS === undefined
  ? (process.env.NODE_ENV === 'production' ? 1 : 0)
  : Number(process.env.TRUST_PROXY_HOPS);

if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 0) {
  throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
}
app.set('trust proxy', trustedProxyHops);

if (process.env.NODE_ENV === 'production'  && process.env.EDUFLOW_DEMO_MODE === 'true') {
  throw new Error('EDUFLOW_DEMO_MODE cannot be enabled in production.');
}

app.use((req, res, next) => {
  const allowedOrigins = getAllowedOrigins();
  const origin = req.get('origin');
  if (origin  && allowedOrigins.includes(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Credentials', 'true');
  }
  res.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use((error, req, res, next) => {
  if (error instanceof SyntaxError  && error.status === 400  && 'body' in error) {
    return res.status(400).json({
      success: false,
      message: 'Request body phải là JSON hợp lệ.',
    });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      message: req.path === '/api/saved-items/import'
        ? 'Request body vượt quá 1 MiB; không có mục nào được nhập.'
        : 'Request body vượt quá 1 MiB.',
    });
  }
  return next(error);
});
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminSchoolRoutes);
app.use('/api/saved-items', savedItemsRoutes);
app.use('/api', schoolRoutes);
app.use('/api/ai', requireAuth, requireAccountReady, aiRoutes);

app.get('/health', (_req, res) => {
  res.json({ success: true, status: 'ok' });
});

app.use((error, _req, res, _next) => {
  console.error('Unhandled server error:', error);
  const status = Number.isInteger(error.status) ? error.status : (
    error.code === 'AUTH_DATABASE_NOT_CONFIGURED' || error.code === 'AUTH_JWT_SECRET_NOT_CONFIGURED'
      ? 503
      : 500
  );
  res.status(status).json({
    success: false,
    message: status < 500 ? error.message : status === 503 ? error.message : 'Internal server error.',
  });
});

app.listen(port, host, () => {
  console.log(`EduFlow backend listening on ${host}:${port}`);
});

if (isExamObjectCheckEnabled()) {
  let recoveringObjectChecks = false;
  const recoverObjectChecks = async () => {
    if (recoveringObjectChecks) return;
    recoveringObjectChecks = true;
    try {
      const failedCount = await recoverStaleExamObjectChecks();
      if (failedCount > 0) {
        console.info('Expired exam object checks were marked failed.', { failedCount });
      }
    } catch (error) {
      console.error('Expired exam object check recovery failed.', error);
    } finally {
      recoveringObjectChecks = false;
    }
  };
  void recoverObjectChecks();
  const objectCheckRecoveryTimer = setInterval(() => {
    void recoverObjectChecks();
  }, 15_000);
  objectCheckRecoveryTimer.unref();

  const purgeObjectEvidence = () => {
    void purgeExpiredExamObjectEvidence()
      .then((deletedCount) => {
        console.info('Expired exam object evidence cleanup completed.', { deletedCount });
      })
      .catch((error) => {
        console.error('Expired exam object evidence cleanup failed.', error);
      });
  };
  purgeObjectEvidence();
  const objectEvidenceCleanupTimer = setInterval(purgeObjectEvidence, 15 * 60 * 1000);
  objectEvidenceCleanupTimer.unref();
}

const mobileUploadCleanupTimer = setInterval(() => {
  void purgeExpiredStudentExamMobileUploadSessions().catch((error) => {
    console.error('Không thể dọn các phiên tải ảnh bài thi đã hết hạn.', error);
  });
}, 15 * 60 * 1000);
mobileUploadCleanupTimer.unref();
