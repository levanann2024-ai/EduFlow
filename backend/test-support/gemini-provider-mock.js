const PROVIDER_HOST = 'generativelanguage.googleapis.com';
const MOCK_FLAG = 'EDUFLOW_AI_PROVIDER_MOCK';
const MOCK_API_KEY = 'test-only-provider-mock';
const IMAGE_FIXTURE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lqsAAAAASUVORK5CYII=';

const fixtures = Object.freeze({
  questions: Object.freeze({
    text: JSON.stringify([{
      id: 'mock-question-1',
      type: 'multiple-choice',
      question: 'Which answer is the deterministic test fixture?',
      options: ['A', 'B', 'C', 'D'],
      correctIndex: 0,
      correctAnswer: 'A',
      correctAnswers: [],
      explanation: 'Deterministic provider-mock fixture.',
      difficulty: 'easy',
    }]),
  }),
  'lesson-plan': Object.freeze({
    text: [
      'Mục tiêu học tập',
      'Mock objective.',
      'Kiến thức trọng tâm',
      'Mock key knowledge.',
      'Nội dung bài giảng',
      'Mock lesson content.',
      'Hoạt động trên lớp',
      'Mock classroom activity.',
      'Phương pháp đánh giá',
      'Mock assessment.',
      'Tài liệu tham khảo',
      'Mock reference.',
    ].join('\n'),
  }),
  'lesson-material': Object.freeze({
    text: '## I. Nội dung mẫu\n### 1. Khái niệm\nNội dung fixture xác định cho kiểm thử.',
  }),
  slides: Object.freeze({
    text: JSON.stringify([{
      title: 'Mock slide',
      detail: 'Deterministic slide fixture.',
    }]),
  }),
  chat: Object.freeze({
    text: '[[SUBJECT:Toán học]]\nĐây là câu trả lời fixture xác định.',
  }),
  'question-image': Object.freeze({
    mimeType: 'image/png',
    data: IMAGE_FIXTURE_BASE64,
  }),
  'exam-object-classification': Object.freeze({
    text: JSON.stringify({
      classification: 'UNCERTAIN',
      confidence: 0.1,
      reason: 'Deterministic provider-mock fixture.',
    }),
  }),
});

const instructionMarkers = Object.freeze([
  ['questions', 'Bạn là giáo viên Việt Nam, có chuyên môn thiết kế câu hỏi'],
  ['lesson-plan', 'Bạn là trợ lý soạn giáo án cho giáo viên Việt Nam.'],
  ['lesson-material', 'Bạn là tác giả biên soạn tài liệu học tập'],
  ['slides', 'Bạn là chuyên gia thiết kế bài giảng phổ thông Việt Nam.'],
  ['chat', 'Bạn là EduBot, trợ lý học tập AI'],
  ['chat', 'Bạn là trợ lý AI EduFlow dành cho giáo viên Việt Nam;'],
  ['exam-object-classification', 'Bạn là bộ phân loại vật thể trong ảnh crop'],
]);

function inactiveMock() {
  return {
    active: false,
    snapshot: () => ({
      active: false,
      requests: [],
      totalCalls: 0,
      counts: {},
      blockedRequests: [],
      localFetchPassThroughs: 0,
      upstreamFetchCalls: 0,
      providerNetworkFallbacks: 0,
    }),
    reset() {},
  };
}

const activationRequested = process.env[MOCK_FLAG] === 'true';
if (activationRequested  && process.env.NODE_ENV === 'production') {
  throw new Error('EduFlow Gemini provider mock cannot be enabled in production.');
}
if (activationRequested  && process.env.NODE_ENV !== 'test') {
  throw new Error('EduFlow Gemini provider mock requires NODE_ENV=test.');
}

if (!activationRequested) {
  module.exports = inactiveMock();
} else {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const blockedRequests = [];
  let localFetchPassThroughs = 0;
  let upstreamFetchCalls = 0;

  function recordBlocked(transport, reason, target = {}) {
    const entry = {
      transport,
      reason,
      host: target.host,
      path: target.path,
    };
    blockedRequests.push(entry);
    const error = new Error(`Gemini provider mock blocked an unhandled ${transport} request.`);
    error.code = 'EDUFLOW_PROVIDER_MOCK_UNHANDLED_REQUEST';
    throw error;
  }

  function instructionText(instruction) {
    if (typeof instruction === 'string') return instruction;
    if (Array.isArray(instruction?.parts)) {
      return instruction.parts
        .map((part) => typeof part?.text === 'string' ? part.text : '')
        .join(' ');
    }
    return '';
  }

  function requestTypeFromInstruction(instruction) {
    const text = instructionText(instruction);
    const match = instructionMarkers.find(([, marker]) => text.includes(marker));
    return match?.[0];
  }

  function promptText(value) {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      return value.map((part) => (
        typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : promptText(part)
      )).join('\n');
    }
    if (value  && typeof value === 'object') {
      if (Array.isArray(value.parts)) return promptText(value.parts);
      if (Array.isArray(value.contents)) return promptText(value.contents);
    }
    return '';
  }

  function questionFixture(prompt) {
    const match = promptText(prompt).match(/Tạo chính xác\s+(\d+)\s+câu hỏi/iu);
    const count = match ? Math.min(50, Math.max(1, Number(match[1]))) : 1;
    const template = JSON.parse(fixtures.questions.text)[0];
    return {
      text: JSON.stringify(Array.from({ length: count }, (_, index) => ({
        ...template,
        id: `mock-question-${index + 1}`,
        question: `Which answer is the deterministic test fixture (item ${index + 1})?`,
      }))),
    };
  }

  function fixtureFor(requestType, transport, target, prompt) {
    const fixture = requestType === 'questions'
      ? questionFixture(prompt)
      : fixtures[requestType];
    if (!fixture) recordBlocked(transport, 'unsupported-request-type', target);
    requests.push({
      transport,
      requestType,
      fixture: requestType,
      model: target.model,
      method: target.method,
    });
    return fixture;
  }

  function sdkResult(fixture) {
    return { response: { text: () => fixture.text } };
  }

  function isLoopbackHost(hostname) {
    return hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname === '::1'
      || hostname === '[::1]';
  }

  async function parseRequestBody(input, init) {
    if (typeof init?.body === 'string') return JSON.parse(init.body);
    if (Buffer.isBuffer(init?.body)) return JSON.parse(init.body.toString('utf8'));
    if (init?.body != null) return null;
    if (typeof input?.clone === 'function') {
      return JSON.parse(await input.clone().text());
    }
    return null;
  }

  function fetchResult(body, requestType, fixture) {
    if (requestType === 'question-image') {
      return {
        candidates: [{
          content: {
            parts: [{
              inlineData: {
                mimeType: fixture.mimeType,
                data: fixture.data,
              },
            }],
          },
        }],
      };
    }

    const candidate = {
      content: { parts: [{ text: fixture.text }] },
    };
    if (Array.isArray(body.tools)  && body.tools.some((tool) => tool.google_search)
       && !JSON.stringify(body.contents ?? []).includes('[E2E_NO_GROUNDING]')) {
      candidate.groundingMetadata = {
        groundingChunks: [
          {
            web: {
              uri: 'https://mock-source-one.example.invalid/lesson',
              title: 'Stage 4E Mock Curriculum Source',
            },
          },
          {
            web: {
              uri: 'https://mock-source-two.example.invalid/reference',
              title: 'Stage 4E Mock Reference Source',
            },
          },
        ],
        groundingSupports: [
          {
            segment: { text: 'Mock citation excerpt from the curriculum source.' },
            groundingChunkIndices: [0],
          },
          {
            segment: { text: 'Mock citation excerpt from the reference source.' },
            groundingChunkIndices: [1],
          },
        ],
        webSearchQueries: ['deterministic mock query'],
      };
    }
    return { candidates: [candidate] };
  }

  globalThis.fetch = async function failClosedProviderFetch(input, init = {}) {
    let url;
    try {
      const requestUrl = typeof input === 'string' || input instanceof URL
        ? input.toString()
        : input?.url;
      url = new URL(requestUrl);
    } catch {
      recordBlocked('fetch', 'invalid-url');
    }

    if (isLoopbackHost(url.hostname)) {
      localFetchPassThroughs += 1;
      upstreamFetchCalls += 1;
      return originalFetch(input, init);
    }
    if (url.hostname !== PROVIDER_HOST || url.protocol !== 'https:') {
      recordBlocked('fetch', 'external-network-disabled', {
        host: url.hostname,
        path: url.pathname,
      });
    }

    const method = String(init.method || input?.method || 'GET').toUpperCase();
    const modelMatch = url.pathname.match(/^\/v1beta\/models\/([^/]+):generateContent$/);
    if (method !== 'POST' || !modelMatch) {
      recordBlocked('fetch', 'unsupported-provider-endpoint', {
        host: url.hostname,
        path: url.pathname,
      });
    }

    let body;
    try {
      body = await parseRequestBody(input, init);
    } catch {
      recordBlocked('fetch', 'invalid-provider-body', {
        host: url.hostname,
        path: url.pathname,
      });
    }
    if (!body || typeof body !== 'object') {
      recordBlocked('fetch', 'missing-provider-body', {
        host: url.hostname,
        path: url.pathname,
      });
    }

    const model = decodeURIComponent(modelMatch[1]);
    const imageRequest = model === 'gemini-2.5-flash-image'
       && body.generationConfig?.responseModalities?.includes('IMAGE');
    const requestType = imageRequest
      ? 'question-image'
      : requestTypeFromInstruction(body.systemInstruction);
    if (!requestType) {
      recordBlocked('fetch', 'unrecognized-system-instruction', {
        host: url.hostname,
        path: url.pathname,
      });
    }

    const fixture = fixtureFor(requestType, 'fetch', {
      model,
      method,
    }, body.contents);
    return {
      ok: true,
      status: 200,
      json: async () => fetchResult(body, requestType, fixture),
    };
  };

  const { GoogleGenerativeAI } = require('@google/generative-ai');
  GoogleGenerativeAI.prototype.getGenerativeModel = function getGenerativeModel(config = {}) {
    const requestType = requestTypeFromInstruction(config.systemInstruction);
    if (!requestType) {
      recordBlocked('sdk', 'unrecognized-system-instruction', { model: config.model });
    }
    return {
      generateContent: async (prompt) => {
        const fixture = fixtureFor(requestType, 'sdk', {
          model: config.model,
          method: 'generateContent',
        }, prompt);
        return sdkResult(fixture);
      },
    };
  };

  // The key only satisfies ai.service's configuration preflight; both transports are intercepted above.
  process.env.GEMINI_API_KEY = MOCK_API_KEY;

  module.exports = {
    active: true,
    snapshot() {
      const counts = {};
      for (const request of requests) {
        counts[request.requestType] = (counts[request.requestType] || 0) + 1;
      }
      return {
        active: true,
        requests: requests.map((request) => ({ ...request })),
        totalCalls: requests.length,
        counts,
        blockedRequests: blockedRequests.map((request) => ({ ...request })),
        localFetchPassThroughs,
        upstreamFetchCalls,
        providerNetworkFallbacks: 0,
      };
    },
    reset() {
      requests.length = 0;
      blockedRequests.length = 0;
      localFetchPassThroughs = 0;
      upstreamFetchCalls = 0;
    },
  };
}
