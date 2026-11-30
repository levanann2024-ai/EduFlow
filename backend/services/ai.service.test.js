const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  classifyExamObject,
  extractGroundingSources,
  generateGroundedJson,
  getGenerationConfig,
  getSystemInstruction,
  getTeacherHonorific,
} = require('./ai.service');

test('exam object classifier pins Gemini 3.6 Flash and supports all normalized classes', async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = global.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  let requestUrl;
  let requestBody;
  global.fetch = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({
              classification: 'OTHER',
              confidence: 0.93,
              reason: 'Vật thể có dấu hiệu nhận dạng rõ.',
            }) }],
          },
        }],
      }),
    };
  };
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    global.fetch = previousFetch;
  });

  const result = await classifyExamObject(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg');

  assert.match(requestUrl, /gemini-3\.6-flash:generateContent/);
  assert.deepEqual(requestBody.generationConfig.responseSchema.properties.classification.enum, [
    'PHONE', 'CALCULATOR', 'OTHER', 'UNCERTAIN',
  ]);
  const prompt = JSON.stringify(requestBody);
  assert.match(prompt, /Quan sát kỹ vật thể chính trong ảnh và cân nhắc bối cảnh phòng thi/);
  assert.match(prompt, /cụm camera sau, ống kính hoặc đèn flash/);
  assert.match(prompt, /thanh solar phía trên màn hình/);
  assert.match(prompt, /Không thấy camera không chứng minh đó là CALCULATOR/);
  assert.match(prompt, /Không thấy bàn phím không chứng minh đó là PHONE/);
  assert.match(prompt, /chọn UNCERTAIN thay vì đoán PHONE/);
  assert.match(prompt, /Không nhầm máy tính hoặc điều khiển với điện thoại/);
  assert.match(prompt, /reason phải là một nhận xét ngắn gọn bằng tiếng Việt/);
  assert.equal(requestBody.generationConfig.maxOutputTokens, 512);
  assert.deepEqual(requestBody.generationConfig.thinkingConfig, { thinkingLevel: 'minimal' });
  assert.equal('temperature' in requestBody.generationConfig, false);
  assert.equal(result.classification, 'OTHER');
  assert.equal(result.confidence, 0.93);
  assert.equal(result.reason, 'Vật thể có dấu hiệu nhận dạng rõ.');
  assert.ok(result.geminiMs >= 0);
});

test('exam object classifier maps mocked Gemini HTTP, timeout, and response failures', async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = global.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    global.fetch = previousFetch;
  });
  const image = Buffer.from([0xff, 0xd8, 0xff, 0x00]);

  for (const [status, code] of [[429, 'GEMINI_RATE_LIMIT'], [503, 'GEMINI_SERVICE_UNAVAILABLE']]) {
    global.fetch = async () => ({
      ok: false,
      status,
      json: async () => ({ error: { message: 'synthetic failure' } }),
    });
    await assert.rejects(
      classifyExamObject(image, 'image/jpeg'),
      (error) => error.code === code,
    );
  }

  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: 'not-json' }] } }],
    }),
  });
  await assert.rejects(
    classifyExamObject(image, 'image/jpeg'),
    (error) => error.code === 'GEMINI_INVALID_RESPONSE',
  );

  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: { parts: [{ text: JSON.stringify({
          classification: 'PHONE',
          confidence: 2,
          reason: 'outside range',
        }) }] },
      }],
    }),
  });
  await assert.rejects(
    classifyExamObject(image, 'image/jpeg'),
    (error) => error.code === 'GEMINI_INVALID_RESPONSE',
  );

  global.fetch = async (_url, options) => new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException('synthetic fetch abort', 'AbortError'));
    if (options.signal.aborted) abort();
    else options.signal.addEventListener('abort', abort, { once: true });
  });
  await assert.rejects(
    classifyExamObject(image, 'image/jpeg', { timeoutMs: 10 }),
    (error) => error.code === 'GEMINI_TIMEOUT',
  );
});

test('lesson document AI uses JSON output mode and strict response instructions', () => {
  const contentConfig = getGenerationConfig('lesson-document');
  assert.equal(contentConfig.responseMimeType, 'application/json');
  assert.deepEqual(contentConfig.responseSchema.required, ['content']);

  const nodeConfig = getGenerationConfig('lesson-document-nodes');
  assert.equal(nodeConfig.responseMimeType, 'application/json');
  assert.equal(nodeConfig.maxOutputTokens, 4096);
  assert.deepEqual(nodeConfig.responseSchema.required, ['items']);
  assert.equal(nodeConfig.responseSchema.properties.items.items.properties.bold.type, 'boolean');
  assert.equal(nodeConfig.responseSchema.properties.items.items.properties.fontSize.type, 'string');
  assert.deepEqual(nodeConfig.responseSchema.properties.items.items.required, ['id']);
  assert.deepEqual(
    nodeConfig.responseSchema.properties.items.items.properties.replacements.items.required,
    ['from', 'latex', 'display'],
  );
  assert.equal(getGenerationConfig('lesson-plan'), undefined);

  for (const type of ['lesson-document', 'lesson-document-nodes']) {
    const instruction = getSystemInstruction(type);
    assert.match(instruction, /JSON object hợp lệ/);
    assert.match(instruction, /không thêm Markdown/);
  }
});

test('grounding sources include unique secure web URLs only', () => {
  assert.deepEqual(extractGroundingSources([
    { web: { title: 'Official text', uri: 'https://example.edu/text' } },
    { web: { title: 'Duplicate', uri: 'https://example.edu/text' } },
    { web: { title: 'Insecure', uri: 'http://example.edu/text' } },
    { web: { title: 'Invalid', uri: 'not a url' } },
    { retrievedContext: { title: 'Not a web citation', uri: 'https://example.edu/context' } },
  ]), [
    { title: 'Official text', url: 'https://example.edu/text' },
  ]);
});

test('grounded question generation enables Google Search and returns source citations', async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = global.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  let requestOptions;
  global.fetch = async (_url, options) => {
    requestOptions = options;
    return {
      ok: true,
      json: async () => ({
        candidates: [{
          content: { parts: [{ text: '[{"question":"Grounded question"}]' }] },
          groundingMetadata: {
            webSearchQueries: ['authoritative source'],
            groundingChunks: [{ web: { title: 'Source', uri: 'https://example.edu/source' } }],
          },
        }],
      }),
    };
  };
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    global.fetch = previousFetch;
  });

  const result = await generateGroundedJson({
    type: 'questions',
    prompt: 'Create a question from verified sources.',
    schema: 'questions',
  });
  assert.deepEqual(result.data, [{ question: 'Grounded question' }]);
  assert.deepEqual(result.sources, [{ title: 'Source', url: 'https://example.edu/source' }]);
  assert.deepEqual(result.searchQueries, ['authoritative source']);
  assert.deepEqual(JSON.parse(requestOptions.body).tools, [{ google_search: {} }]);
  assert.equal(requestOptions.headers['x-goog-api-key'], 'test-key');

  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{
        content: { parts: [{ text: '[]' }] },
        groundingMetadata: { groundingChunks: [] },
      }],
    }),
  });
  await assert.rejects(
    generateGroundedJson({ type: 'questions', prompt: 'No source', schema: 'questions' }),
    /Không tìm thấy nguồn web có thể xác minh/,
  );
});

test('student AI instructions consistently use toi-ban address', () => {
  for (const type of ['student-chat', 'student-progress', 'student-schedule']) {
    const instruction = getSystemInstruction(type);
    assert.match(instruction, /xưng "tôi"/);
    assert.match(instruction, /gọi học sinh là "bạn"/);
    assert.doesNotMatch(instruction, /xưng hô với học sinh là "em"/);
    if (type === 'student-chat') {
      assert.match(instruction, /Không mở đầu bằng lời chào/);
      assert.match(instruction, /chỉ ở chế độ Tư duy mới dẫn dắt/);
      assert.match(instruction, /khối đã xác minh từ lớp đang học trong CSDL EduFlow/);
      assert.match(instruction, /không mặc định học sinh đã biết/);
    }
  }
});

test('student and teacher chat instructions answer directly without repeating the request', () => {
  for (const type of ['student-chat', 'teacher-chat']) {
    const instruction = getSystemInstruction(type);
    assert.match(instruction, /không nhắc lại/i);
    assert.match(instruction, /đưa đáp án ngay câu đầu|đưa kết luận\/đáp án trước/i);
  }
});

test('AI question generation instructions stay within the provided grade curriculum', () => {
  const instruction = getSystemInstruction('questions');
  assert.match(instruction, /bám sát chương trình phổ thông đến khối đó/);
  assert.match(instruction, /không tạo câu hỏi cần kiến thức vượt cấp/);
  assert.match(instruction, /Không bao giờ xuất các chỗ trống hoặc giá trị lập trình như undefined/);
  assert.match(instruction, /Bảng số liệu phải là Markdown table có dấu \| và hàng phân cách/);
  assert.match(instruction, /Không xếp giá trị bảng bằng dấu cách/);
  assert.match(instruction, /không xuất dòng dữ liệu bảng bằng lệnh \\text trần/);
  assert.match(instruction, /hoặc lệnh \\hline rời/);
  assert.match(instruction, /mỗi ý bắt đầu bằng a\), b\), c\).*một đoạn riêng/);
  assert.match(instruction, /mã hóa ranh giới đoạn bằng \\n\\n trong chuỗi JSON/);
});

test('student schedule instructions do not ask the model to report missing data', () => {
  const instruction = getSystemInstruction('student-schedule');
  assert.match(instruction, /không tạo mục báo thiếu dữ liệu/);
  assert.match(instruction, /không tạo hoạt động trong quá khứ/);
  assert.match(instruction, /các môn ghi trong tổ hợp/);
  assert.match(instruction, /mức trần thời gian tự học mỗi ngày/);
  assert.match(instruction, /Deadline ngoài trường ưu tiên cao còn trong 14 ngày/);
  assert.match(instruction, /deadlinePreparation/);
  assert.match(instruction, /1-2 giờ mỗi ngày/);
  assert.doesNotMatch(instruction, /Lịch cố định là khung bị chiếm/);
  assert.match(instruction, /không phải hoạt động cần chép lại vào timeline/);
  assert.match(instruction, /adjustments/);
  assert.doesNotMatch(instruction, /gồm overview, lifeBalanceTip, dataNotes/);
});

test('teacher honorific follows the authenticated account gender', () => {
  assert.equal(getTeacherHonorific('male'), 'thầy');
  assert.equal(getTeacherHonorific('female'), 'cô');
  assert.equal(getTeacherHonorific('other'), null);
  assert.equal(getTeacherHonorific('unspecified'), null);

  for (const [gender, honorific] of [['male', 'thầy'], ['female', 'cô']]) {
    for (const type of ['teacher-chat', 'teacher-progress-analysis', 'teacher-schedule']) {
      const instruction = getSystemInstruction(type, gender);
      assert.match(instruction, new RegExp(`gọi (?:người dùng|giáo viên) là "${honorific}"`));
      assert.match(instruction, /xưng "tôi"/);
      if (type === 'teacher-chat') {
        assert.match(instruction, /Không mở đầu bằng lời chào/);
      }
    }
  }
  for (const type of ['teacher-chat', 'teacher-progress-analysis', 'teacher-schedule']) {
    const instruction = getSystemInstruction(type, 'unspecified');
    assert.doesNotMatch(instruction, /thầy\/cô/);
    assert.match(instruction, /không dùng đại từ hoặc danh xưng/);
  }
});
