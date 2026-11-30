const test = require('node:test');
const assert = require('node:assert/strict');
const { generateQuestionImage } = require('./ai.service');

test('image generation sends the selected prompt with the configured server key', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  let requestUrl = '';
  let requestOptions;
  try {
    const image = await generateQuestionImage('A classroom illustration', async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [
                { text: 'Illustration generated.' },
                { inlineData: { mimeType: 'image/jpeg', data: 'aW1hZ2U=' } },
              ],
            },
          }],
        }),
      };
    });

    assert.equal(requestUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent');
    assert.equal(requestOptions.headers['x-goog-api-key'], 'test-key');
    assert.deepEqual(JSON.parse(requestOptions.body).generationConfig.responseModalities, ['TEXT', 'IMAGE']);
    assert.deepEqual(image, { mimeType: 'image/jpeg', data: 'aW1hZ2U=' });
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});

test('image generation rejects a response that has no image part', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  try {
    await assert.rejects(
      generateQuestionImage('A classroom illustration', async () => ({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'No image.' }] } }] }),
      })),
      { code: 'AI_IMAGE_GENERATION_EMPTY', status: 502 },
    );
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
