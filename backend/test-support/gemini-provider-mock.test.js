const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

process.env.NODE_ENV = 'test';
process.env.EDUFLOW_AI_PROVIDER_MOCK = 'true';

let originalFetchCalls = 0;
globalThis.fetch = async () => {
  originalFetchCalls += 1;
  throw new Error('The original fetch must never be reached in this test.');
};

const mock = require('./gemini-provider-mock');
const {
  classifyExamObject,
  generateGroundedJson,
  generateJson,
  generateQuestionImage,
  generateText,
} = require('../services/ai.service');
const { GoogleGenerativeAI } = require('@google/generative-ai');

test('mock activation requires an explicit test-only environment', () => {
  const mockPath = path.resolve(__dirname, 'gemini-provider-mock.js');
  const inactive = spawnSync(process.execPath, [
    '-e',
    `process.stdout.write(String(require(${JSON.stringify(mockPath)}).active))`,
  ], {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '', NODE_ENV: 'test', EDUFLOW_AI_PROVIDER_MOCK: 'false' },
  });
  assert.equal(inactive.status, 0, inactive.stderr);
  assert.equal(inactive.stdout, 'false');

  const production = spawnSync(process.execPath, [
    '-e',
    `require(${JSON.stringify(mockPath)})`,
  ], {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '', NODE_ENV: 'production', EDUFLOW_AI_PROVIDER_MOCK: 'true' },
  });
  assert.notEqual(production.status, 0);
  assert.match(production.stderr, /cannot be enabled in production/i);
});

test('SDK and fetch provider paths return deterministic fixtures without network fallback', async () => {
  mock.reset();

  const questions = await generateJson({
    type: 'questions',
    prompt: 'Create a test question.',
    schema: 'questions',
  });
  const slides = await generateJson({
    type: 'slides',
    prompt: 'Create one test slide.',
    schema: 'slides',
  });
  const lessonPlan = await generateText({
    type: 'lesson-plan',
    prompt: 'Create a test lesson plan.',
  });
  const lessonMaterial = await generateText({
    type: 'lesson-material',
    prompt: 'Create test learning material.',
  });
  const chat = await generateText({
    type: 'student-chat',
    prompt: 'Answer a test question.',
  });
  const teacherChat = await generateText({
    type: 'teacher-chat',
    teacherGender: 'female',
    prompt: 'Answer a teacher test question.',
  });
  const grounded = await generateGroundedJson({
    type: 'questions',
    prompt: 'Create a grounded test question.',
    schema: 'questions',
  });
  const image = await generateQuestionImage('A simple diagram for a test.');
  const classification = await classifyExamObject(Buffer.from('mock-image'), 'image/jpeg');

  assert.equal(questions[0].id, 'mock-question-1');
  assert.equal(slides[0].title, 'Mock slide');
  assert.match(lessonPlan, /Mục tiêu học tập/);
  assert.match(lessonMaterial, /## I\. Nội dung mẫu/);
  assert.match(chat, /^\[\[SUBJECT:Toán học\]\]/);
  assert.equal(teacherChat, chat);
  assert.equal(grounded.data[0].id, 'mock-question-1');
  assert.equal(grounded.sources[0].url, 'https://mock-source-one.example.invalid/lesson');
  assert.equal(image.mimeType, 'image/png');
  assert.equal(classification.classification, 'UNCERTAIN');

  const snapshot = mock.snapshot();
  assert.equal(snapshot.active, true);
  assert.equal(snapshot.totalCalls, 9);
  assert.deepEqual(snapshot.counts, {
    questions: 2,
    slides: 1,
    'lesson-plan': 1,
    'lesson-material': 1,
    chat: 2,
    'question-image': 1,
    'exam-object-classification': 1,
  });
  assert.equal(snapshot.providerNetworkFallbacks, 0);
  assert.equal(snapshot.upstreamFetchCalls, 0);
  assert.equal(originalFetchCalls, 0);
  assert.deepEqual(
    snapshot.requests.map(({ transport, requestType, fixture }) => [transport, requestType, fixture]),
    [
      ['sdk', 'questions', 'questions'],
      ['sdk', 'slides', 'slides'],
      ['sdk', 'lesson-plan', 'lesson-plan'],
      ['sdk', 'lesson-material', 'lesson-material'],
      ['sdk', 'chat', 'chat'],
      ['sdk', 'chat', 'chat'],
      ['fetch', 'questions', 'questions'],
      ['fetch', 'question-image', 'question-image'],
      ['sdk', 'exam-object-classification', 'exam-object-classification'],
    ],
  );
});

test('question fixtures return the requested question count on SDK and fetch paths', async () => {
  mock.reset();

  const sdkQuestions = await generateJson({
    type: 'questions',
    prompt: 'Tạo chính xác 5 câu hỏi khoa học.',
    schema: 'questions',
  });
  const groundedQuestions = await generateGroundedJson({
    type: 'questions',
    prompt: 'Tạo chính xác 3 câu hỏi khoa học.',
    schema: 'questions',
  });

  assert.equal(sdkQuestions.length, 5);
  assert.equal(groundedQuestions.data.length, 3);
  assert.deepEqual(sdkQuestions.map(({ id }) => id), [
    'mock-question-1',
    'mock-question-2',
    'mock-question-3',
    'mock-question-4',
    'mock-question-5',
  ]);
  assert.equal(mock.snapshot().totalCalls, 2);
  assert.equal(mock.snapshot().providerNetworkFallbacks, 0);
  assert.equal(mock.snapshot().upstreamFetchCalls, 0);
});

test('unhandled SDK and fetch requests fail closed without delegating to network', async () => {
  mock.reset();

  assert.throws(
    () => new GoogleGenerativeAI('ignored-by-mock').getGenerativeModel({
      model: 'gemini-test-unknown',
      systemInstruction: 'Unrecognized provider request type.',
    }),
    { code: 'EDUFLOW_PROVIDER_MOCK_UNHANDLED_REQUEST' },
  );
  await assert.rejects(
    fetch('https://generativelanguage.googleapis.com/v1beta/models/unknown:countTokens', {
      method: 'POST',
      body: '{}',
    }),
    { code: 'EDUFLOW_PROVIDER_MOCK_UNHANDLED_REQUEST' },
  );
  await assert.rejects(
    fetch('https://unrecognized-provider.example/generate', { method: 'POST', body: '{}' }),
    { code: 'EDUFLOW_PROVIDER_MOCK_UNHANDLED_REQUEST' },
  );

  const snapshot = mock.snapshot();
  assert.equal(snapshot.requests.length, 0);
  assert.equal(snapshot.blockedRequests.length, 3);
  assert.equal(snapshot.providerNetworkFallbacks, 0);
  assert.equal(snapshot.localFetchPassThroughs, 0);
  assert.equal(snapshot.upstreamFetchCalls, 0);
  assert.equal(originalFetchCalls, 0);
});
