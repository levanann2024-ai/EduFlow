import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const backendRequire = createRequire(new URL('../backend/package.json', import.meta.url));
const dotenv = backendRequire('dotenv');
const backendEnvPath = fileURLToPath(new URL('../backend/.env', import.meta.url));
const backendEnvKey = loadGeminiApiKeyFromEnvFile();
const { classifyExamObject } = require('../backend/services/ai.service.js');

export const LAB_GEMINI_PROXY_HOST = '127.0.0.1';
export const LAB_GEMINI_PROXY_PORT = 5175;
export const LAB_GEMINI_PROXY_ORIGIN = 'http://127.0.0.1:5174';
export const LAB_GEMINI_PROXY_MAX_BYTES = 500 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;

export function parseGeminiApiKeyFromEnv(contents) {
  const parsed = dotenv.parse(contents);
  const key = parsed.GEMINI_API_KEY;
  return typeof key === 'string'  && key.trim() ? key.trim() : undefined;
}

function loadGeminiApiKeyFromEnvFile() {
  let contents;
  try {
    contents = readFileSync(backendEnvPath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw new Error('Unable to read backend/.env for the Object Detection Lab proxy.', { cause: error });
  }
  return parseGeminiApiKeyFromEnv(contents);
}

async function classifyWithBackendEnvKey(image, mimeType, options) {
  if (backendEnvKey) process.env.GEMINI_API_KEY = backendEnvKey;
  return classifyExamObject(image, mimeType, options);
}

class ProxyRequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendJson(response, status, body, origin) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(origin === LAB_GEMINI_PROXY_ORIGIN
      ? {
        'Access-Control-Allow-Origin': LAB_GEMINI_PROXY_ORIGIN,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Vary': 'Origin',
      }
      : {}),
  });
  response.end(JSON.stringify(body));
}

async function readJpegBody(request, maxBytes) {
  const contentLength = Number(request.headers['content-length']);
  if (Number.isFinite(contentLength)  && contentLength > maxBytes) {
    throw new ProxyRequestError(413, 'IMAGE_TOO_LARGE', `JPEG exceeds the ${maxBytes}-byte limit.`);
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new ProxyRequestError(413, 'IMAGE_TOO_LARGE', `JPEG exceeds the ${maxBytes}-byte limit.`);
    }
    chunks.push(chunk);
  }
  if (totalBytes === 0) {
    throw new ProxyRequestError(400, 'IMAGE_EMPTY', 'A JPEG crop is required.');
  }
  return Buffer.concat(chunks, totalBytes);
}

export function createGeminiLabProxyServer({
  host = LAB_GEMINI_PROXY_HOST,
  port = LAB_GEMINI_PROXY_PORT,
  maxBytes = LAB_GEMINI_PROXY_MAX_BYTES,
  classify = classifyWithBackendEnvKey,
  getApiKey = () => backendEnvKey,
} = {}) {
  if (host !== LAB_GEMINI_PROXY_HOST) {
    throw new Error('The Gemini Lab proxy must bind only to 127.0.0.1.');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error('Gemini Lab proxy port is invalid.');
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > LAB_GEMINI_PROXY_MAX_BYTES) {
    throw new Error('Gemini Lab proxy image limit is invalid.');
  }

  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    const requestOrigin = typeof origin === 'string' ? origin : undefined;
    const path = new URL(request.url ?? '/', `http://${LAB_GEMINI_PROXY_HOST}`).pathname;

    if (requestOrigin  && requestOrigin !== LAB_GEMINI_PROXY_ORIGIN) {
      sendJson(response, 403, {
        error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Only the Object Detection Lab origin is allowed.' },
      });
      return;
    }

    if (request.method === 'OPTIONS'  && ['/classify-crop', '/validate-crop'].includes(path)) {
      if (requestOrigin !== LAB_GEMINI_PROXY_ORIGIN) {
        sendJson(response, 403, {
          error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Only the Object Detection Lab origin is allowed.' },
        });
        return;
      }
      response.writeHead(204, {
        'Access-Control-Allow-Origin': LAB_GEMINI_PROXY_ORIGIN,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '300',
        'Vary': 'Origin',
      });
      response.end();
      return;
    }

    if (request.method === 'GET'  && path === '/health') {
      sendJson(response, 200, {
        status: 'ok',
        model: 'gemini-3.6-flash',
        credentialConfigured: Boolean(getApiKey()),
        maxImageBytes: maxBytes,
      }, requestOrigin);
      return;
    }

    if (request.method === 'POST'  && path === '/validate-crop') {
      if (requestOrigin !== LAB_GEMINI_PROXY_ORIGIN) {
        sendJson(response, 403, {
          error: { code: 'ORIGIN_NOT_ALLOWED', message: 'A request from the Object Detection Lab is required.' },
        });
        return;
      }
      if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'image/jpeg') {
        sendJson(response, 415, {
          error: { code: 'UNSUPPORTED_IMAGE_TYPE', message: 'Only image/jpeg crop payloads are accepted.' },
        }, requestOrigin);
        request.resume();
        return;
      }
      try {
        const image = await readJpegBody(request, maxBytes);
        sendJson(response, 200, {
          received: true,
          mimeType: 'image/jpeg',
          bytes: image.length,
          forwardedToGemini: false,
        }, requestOrigin);
      } catch (error) {
        const status = error instanceof ProxyRequestError ? error.status : 400;
        const code = error instanceof ProxyRequestError ? error.code : 'IMAGE_READ_FAILED';
        const message = error instanceof ProxyRequestError ? error.message : 'Could not read the crop payload.';
        sendJson(response, status, { error: { code, message } }, requestOrigin);
      }
      return;
    }

    if (request.method !== 'POST' || path !== '/classify-crop') {
      sendJson(response, 404, {
        error: { code: 'NOT_FOUND', message: 'Unknown local Gemini test endpoint.' },
      }, requestOrigin);
      return;
    }

    if (requestOrigin !== LAB_GEMINI_PROXY_ORIGIN) {
      sendJson(response, 403, {
        error: { code: 'ORIGIN_NOT_ALLOWED', message: 'A request from the Object Detection Lab is required.' },
      });
      return;
    }

    if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'image/jpeg') {
      sendJson(response, 415, {
        error: { code: 'UNSUPPORTED_IMAGE_TYPE', message: 'Only image/jpeg crop payloads are accepted.' },
      }, requestOrigin);
      request.resume();
      return;
    }

    try {
      const image = await readJpegBody(request, maxBytes);
      if (!getApiKey()) {
        sendJson(response, 503, {
          error: {
            code: 'GEMINI_API_KEY_MISSING',
            message: 'GEMINI_API_KEY is not configured in backend/.env.',
            receivedBytes: image.length,
          },
        }, requestOrigin);
        return;
      }
      const result = await classify(image, 'image/jpeg', { timeoutMs: REQUEST_TIMEOUT_MS });
      sendJson(response, 200, result, requestOrigin);
    } catch (error) {
      const status = error instanceof ProxyRequestError
        ? error.status
        : Number.isInteger(error?.status) ? error.status : 502;
      const code = error instanceof ProxyRequestError
        ? error.code
        : typeof error?.code === 'string'  && /^GEMINI_[A-Z_]+$/.test(error.code)
          ? error.code
          : 'GEMINI_CLASSIFICATION_FAILED';
      const message = error instanceof ProxyRequestError
        ? error.message
        : status === 503
          ? 'Gemini service is unavailable or not configured.'
          : 'Gemini classification failed. Check the proxy and provider configuration.';
      sendJson(response, status, { error: { code, message } }, requestOrigin);
    }
  });
}

if (process.argv[1]  && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = createGeminiLabProxyServer();
  server.on('error', (error) => {
    process.stderr.write(`Object Detection Lab Gemini proxy failed to bind: ${error.code ?? 'server error'}\n`);
    process.exitCode = 1;
  });
  server.listen(LAB_GEMINI_PROXY_PORT, LAB_GEMINI_PROXY_HOST, () => {
    process.stdout.write(`Object Detection Lab Gemini proxy listening on http://${LAB_GEMINI_PROXY_HOST}:${LAB_GEMINI_PROXY_PORT}\n`);
  });
}
