const crypto = require('node:crypto');

if (process.env.NODE_ENV === 'production') {
  throw new Error('The local demo server cannot run with NODE_ENV=production.');
}

process.env.NODE_ENV = 'development';
process.env.HOST = '127.0.0.1';
process.env.PORT = '3011';
process.env.DATABASE_URL = '';
process.env.TRUST_PROXY_HOPS = '0';
process.env.AUTH_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:5174,http://localhost:5174';
process.env.AUTH_JWT_SECRET = crypto.randomBytes(32).toString('base64url');
process.env.EDUFLOW_DEMO_MODE = 'true';

require('../server');
