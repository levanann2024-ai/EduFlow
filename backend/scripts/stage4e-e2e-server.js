const dotenv = require('dotenv');
const http = require('node:http');
const { connectVerifiedDatabase } = require('./stage4e-e2e-safety');

dotenv.config = () => ({ parsed: {} });

async function start() {
  const allowedTestOrigins = new Set([
    'http://127.0.0.1:3001',
    'http://127.0.0.1:3001,http://127.0.0.1:4173',
    'http://127.0.0.1:3001,http://127.0.0.1:4173,http://127.0.0.1:4174',
  ]);
  if (
    process.env.NODE_ENV !== 'test'
    || process.env.HOST !== '127.0.0.1'
    || process.env.PORT !== '3001'
    || !allowedTestOrigins.has(process.env.AUTH_ALLOWED_ORIGINS)
    || process.env.EDUFLOW_DEMO_MODE !== 'false'
    || process.env.TRUST_PROXY_HOPS !== '0'
    || Buffer.byteLength(process.env.AUTH_JWT_SECRET || '', 'utf8') < 32
  ) {
    throw new Error('Backend launcher environment does not match the approved local-only test configuration.');
  }

  const { client } = await connectVerifiedDatabase();
  await client.end();

  const mock = require('../test-support/gemini-provider-mock');
  if (!mock.active) {
    throw new Error('Fail-closed provider mock is inactive; backend startup refused.');
  }

  let server = null;
  const originalListen = http.Server.prototype.listen;
  http.Server.prototype.listen = function stage4eListen(...args) {
    server = this;
    const result = originalListen.apply(this, args);
    this.once('listening', () => {
      if (typeof process.send === 'function') {
        process.send({
          type: 'ready',
          address: server.address(),
          database: 'eduflow_test',
        });
      }
    });
    return result;
  };

  if (typeof process.send === 'function') {
    process.on('message', (message) => {
      if (message?.type === 'provider-mock-stats') {
        process.send({ type: 'provider-mock-stats', id: message.id, snapshot: mock.snapshot() });
        return;
      }
      if (message?.type === 'shutdown'  && server?.listening) {
        const requestId = message.id;
        server.close(async (error) => {
          if (error) {
            process.send({ type: 'shutdown-error', id: requestId, message: error.message });
            process.exitCode = 1;
            return;
          }
          try {
            const { getPool } = require('../db/pool');
            await getPool().end();
            process.send({ type: 'stopped', id: requestId }, () => process.disconnect());
          } catch (shutdownError) {
            process.send({
              type: 'shutdown-error',
              id: requestId,
              message: shutdownError.message,
            });
            process.exitCode = 1;
          }
        });
      }
    });
  }

  require('../server');
}

start().catch((error) => {
  process.stderr.write(`Stage 4E backend startup refused: ${error.message}\n`);
  process.exitCode = 1;
});
