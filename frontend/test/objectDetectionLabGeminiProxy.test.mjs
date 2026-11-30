import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGeminiLabProxyServer,
  LAB_GEMINI_PROXY_HOST,
  LAB_GEMINI_PROXY_MAX_BYTES,
  LAB_GEMINI_PROXY_ORIGIN,
  parseGeminiApiKeyFromEnv,
} from '../object-detection-lab-gemini-proxy.mjs';
import { ObjectEpisodeManager } from '../src/pages/student/exams/objectEpisodeManager.ts';

async function withProxy(options, run) {
  const server = createGeminiLabProxyServer({ port: 0, ...options });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LAB_GEMINI_PROXY_HOST, resolve);
  });
  const address = server.address();
  try {
    return await run(`http://${LAB_GEMINI_PROXY_HOST}:${address.port}`, address);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (
      error ? reject(error) : resolve()
    )));
  }
}

test('proxy receives the exact JPEG crop and returns classifier output without writing files', async () => {
  const cropBytes = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  let classifiedImage;
  let classifiedMime;

  await withProxy({
    getApiKey: () => 'test-only-not-a-real-key',
    classify: async (image, mimeType) => {
      classifiedImage = image;
      classifiedMime = mimeType;
      return { classification: 'PHONE', confidence: 0.94, reason: 'Visible phone.' };
    },
  }, async (baseUrl, address) => {
    assert.equal(address.address, LAB_GEMINI_PROXY_HOST);
    assert.equal(address.family, 'IPv4');
    const response = await fetch(`${baseUrl}/classify-crop`, {
      method: 'POST',
      headers: {
        Origin: LAB_GEMINI_PROXY_ORIGIN,
        'Content-Type': 'image/jpeg',
      },
      body: cropBytes,
    });

    test('one continuous 1,000-frame episode reserves and transmits at most one crop', async () => {
      let classifierCalls = 0;
      await withProxy({
        getApiKey: () => 'test-only-not-a-real-key',
        classify: async () => {
          classifierCalls += 1;
          return { classification: 'PHONE', confidence: 0.9, reason: 'Unit-test crop.' };
        },
      }, async (baseUrl) => {
        const manager = new ObjectEpisodeManager({
          candidateWindowMs: 0,
          priorityStableFrames: 1,
          maxRequestsPerMinute: 100,
          maxRequestsPerExam: 100,
          maxBudgetUnitsPerExam: 100,
        });
        const crop = Buffer.from([0xff, 0xd8, 1, 0xff, 0xd9]);
        let episodeId;

        for (let frameNumber = 1; frameNumber <= 1_000; frameNumber += 1) {
          const observedAt = frameNumber * 400;
          const frameResult = manager.observeFrame({
            frameId: `frame-${frameNumber}`,
            frameNumber,
            observedAt,
            frameWidth: 1280,
            frameHeight: 720,
            rawDetectionCount: 1,
            detections: [{
              frameId: `frame-${frameNumber}`,
              frameNumber,
              observedAt,
              sourceIndex: 0,
              className: 'cell phone',
              confidence: 0.9,
              bbox: [400, 200, 120, 160],
              association: 'BOX_OVERLAPS_HAND',
              cropQuality: 0.8,
            }],
          });

          const candidate = frameResult.readyCandidates[0];
          if (!candidate) continue;
          episodeId ??= candidate.id;
          const admission = manager.reserveGeminiRequest(candidate.id, observedAt);
          if (!admission.admitted) continue;

          const response = await fetch(`${baseUrl}/classify-crop`, {
            method: 'POST',
            headers: {
              Origin: LAB_GEMINI_PROXY_ORIGIN,
              'Content-Type': 'image/jpeg',
            },
            body: crop,
          });
          assert.equal(response.status, 200);
          const result = await response.json();
          assert.equal(manager.completeRequest(candidate.id, result.classification), true);
        }

        assert.ok(episodeId);
        assert.equal(classifierCalls, 1);
        assert.equal(manager.getTelemetry().geminiRequests, 1);
      });
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      classification: 'PHONE',
      confidence: 0.94,
      reason: 'Visible phone.',
    });
    assert.deepEqual(classifiedImage, cropBytes);
    assert.equal(classifiedMime, 'image/jpeg');
    assert.equal(response.headers.get('access-control-allow-origin'), LAB_GEMINI_PROXY_ORIGIN);
  });
});

test('proxy returns a clear configuration error when no API key is present', async () => {
  let classifierCalls = 0;
  const cropBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  await withProxy({
    getApiKey: () => '',
    classify: async () => {
      classifierCalls += 1;
      throw new Error('Must not call classifier without a key.');
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/classify-crop`, {
      method: 'POST',
      headers: {
        Origin: LAB_GEMINI_PROXY_ORIGIN,
        'Content-Type': 'image/jpeg',
      },
      body: cropBytes,
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: {
        code: 'GEMINI_API_KEY_MISSING',
        message: 'GEMINI_API_KEY is not configured in backend/.env.',
        receivedBytes: cropBytes.length,
      },
    });
    assert.equal(classifierCalls, 0);
  });
});

test('proxy credential parser reads only GEMINI_API_KEY from dotenv contents', () => {
  assert.equal(
    parseGeminiApiKeyFromEnv('DATABASE_URL=not-used\nGEMINI_API_KEY="file-test-key"\n'),
    'file-test-key',
  );
  assert.equal(parseGeminiApiKeyFromEnv('GEMINI_API_KEY=\n'), undefined);
  assert.equal(parseGeminiApiKeyFromEnv('DATABASE_URL=not-used\n'), undefined);
});

test('local crop delivery validation confirms bytes without forwarding to Gemini', async () => {
  const cropBytes = Buffer.from([0xff, 0xd8, 10, 20, 0xff, 0xd9]);
  let classifierCalls = 0;
  await withProxy({
    getApiKey: () => 'test-only-not-a-real-key',
    classify: async () => {
      classifierCalls += 1;
      throw new Error('Validation endpoint must not classify.');
    },
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/validate-crop`, {
      method: 'POST',
      headers: {
        Origin: LAB_GEMINI_PROXY_ORIGIN,
        'Content-Type': 'image/jpeg',
      },
      body: cropBytes,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      received: true,
      mimeType: 'image/jpeg',
      bytes: cropBytes.length,
      forwardedToGemini: false,
    });
    assert.equal(classifierCalls, 0);
  });
});

test('proxy rejects non-JPEG, oversized images, and non-Lab origins', async () => {
  let classifierCalls = 0;
  await withProxy({
    maxBytes: 64,
    getApiKey: () => 'test-only-not-a-real-key',
    classify: async () => {
      classifierCalls += 1;
      return { classification: 'OTHER', confidence: 0.8, reason: 'test' };
    },
  }, async (baseUrl) => {
    const wrongMime = await fetch(`${baseUrl}/classify-crop`, {
      method: 'POST',
      headers: {
        Origin: LAB_GEMINI_PROXY_ORIGIN,
        'Content-Type': 'image/png',
      },
      body: Buffer.from([1, 2, 3]),
    });
    assert.equal(wrongMime.status, 415);
    assert.equal((await wrongMime.json()).error.code, 'UNSUPPORTED_IMAGE_TYPE');

    const tooLarge = await fetch(`${baseUrl}/classify-crop`, {
      method: 'POST',
      headers: {
        Origin: LAB_GEMINI_PROXY_ORIGIN,
        'Content-Type': 'image/jpeg',
      },
      body: Buffer.alloc(65, 1),
    });
    assert.equal(tooLarge.status, 413);
    assert.equal((await tooLarge.json()).error.code, 'IMAGE_TOO_LARGE');

    const wrongOrigin = await fetch(`${baseUrl}/classify-crop`, {
      method: 'POST',
      headers: {
        Origin: 'http://127.0.0.1:9999',
        'Content-Type': 'image/jpeg',
      },
      body: Buffer.from([1, 2, 3]),
    });
    assert.equal(wrongOrigin.status, 403);
    assert.equal(classifierCalls, 0);
  });
});

test('proxy reports local-only health and rejects unsafe bind addresses or limits', async () => {
  assert.throws(() => createGeminiLabProxyServer({ host: '0.0.0.0' }), /only to 127\.0\.0\.1/);
  assert.throws(
    () => createGeminiLabProxyServer({ maxBytes: LAB_GEMINI_PROXY_MAX_BYTES + 1 }),
    /image limit is invalid/,
  );
  await withProxy({ getApiKey: () => '' }, async (baseUrl, address) => {
    assert.equal(address.address, '127.0.0.1');
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: 'ok',
      model: 'gemini-3.6-flash',
      credentialConfigured: false,
      maxImageBytes: LAB_GEMINI_PROXY_MAX_BYTES,
    });
  });
});
