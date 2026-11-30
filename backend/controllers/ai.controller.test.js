const test = require('node:test');
const assert = require('node:assert/strict');
const { formatStudentAnswer, generateQuestions } = require('./ai.controller');

async function requestQuestions(body, { auth, dependencies } = {}) {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  await generateQuestions({ body: { topic: 'Ôn tập', ...body }, auth }, response, dependencies);
  return response;
}

async function requestFormatAnswer(body) {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  await formatStudentAnswer({ body }, response);
  return response;
}

test('answer formatting rejects empty input', async () => {
  const response = await requestFormatAnswer({ text: '  ' });
  assert.equal(response.statusCode, 400);
  assert.equal(response.body.success, false);
});

test('answer formatting rejects oversized input', async () => {
  const response = await requestFormatAnswer({ text: 'x'.repeat(12001) });
  assert.equal(response.statusCode, 400);
  assert.equal(response.body.success, false);
});

test('question generation rejects quantities outside the supported range', async () => {
  const response = await requestQuestions({ quantity: 51 });
  assert.equal(response.statusCode, 400);
  assert.equal(response.body.success, false);
});

test('image generation is restricted to teacher-created mathematics questions', async () => {
  let generated = false;
  const response = await requestQuestions({
    quantity: 1,
    subject: 'Toán học',
    generateImages: true,
  }, {
    auth: { role: 'student' },
    dependencies: {
      generateJsonRequest: async () => {
        generated = true;
        return [];
      },
    },
  });

  assert.equal(response.statusCode, 403);
  assert.equal(response.body.success, false);
  assert.equal(generated, false);
});

test('question generation adds no image unless the teacher opts in', async () => {
  let imageRequestCount = 0;
  const response = await requestQuestions({
    quantity: 1,
    subject: 'Toán học',
  }, {
    auth: { role: 'lecturer' },
    dependencies: {
      generateJsonRequest: async () => [{
        id: 'q1',
        type: 'essay',
        question: 'Bài toán thực tế',
        options: [],
        correctAnswer: 'Đáp án',
        explanation: '',
        difficulty: 'medium',
        imagePrompt: 'Không được dùng khi checkbox tắt',
      }],
      generateImageRequest: async () => {
        imageRequestCount += 1;
        return { mimeType: 'image/jpeg', data: 'dGVzdA==' };
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(imageRequestCount, 0);
  assert.equal(response.body.data[0].illustration, undefined);
  assert.equal(response.body.data[0].imagePrompt, undefined);
});

test('opted-in math image generation is capped at three and removes prompts from the response', async () => {
  const questions = Array.from({ length: 4 }, (_, index) => ({
    id: `q${index + 1}`,
    type: 'essay',
    question: `Bài toán thực tế ${index + 1}`,
    options: [],
    correctAnswer: 'Đáp án',
    explanation: '',
    difficulty: 'medium',
    imagePrompt: `Hình minh họa ${index + 1}`,
    imageAlt: `Ảnh minh họa ${index + 1}`,
  }));
  const prompts = [];
  const response = await requestQuestions({
    quantity: 4,
    subject: 'Toán học',
    generateImages: true,
  }, {
    auth: { role: 'lecturer' },
    dependencies: {
      generateJsonRequest: async () => questions,
      generateImageRequest: async (prompt) => {
        prompts.push(prompt);
        return { mimeType: 'image/jpeg', data: 'dGVzdA==' };
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /Hình minh họa 1/);
  assert.equal(response.body.data.filter((question) => question.illustration).length, 3);
  assert.equal(response.body.data[3].illustration, undefined);
  assert.equal(response.body.data.some((question) => 'imagePrompt' in question), false);
  assert.equal(response.body.data.some((question) => 'imageAlt' in question), false);
});

test('question generation rejects unsupported question formats', async () => {
  const response = await requestQuestions({ quantity: 5, questionFormat: 'matching' });
  assert.equal(response.statusCode, 400);
  assert.equal(response.body.success, false);
});

test('question generation rejects a structure with a mismatched question count', async () => {
  const response = await requestQuestions({
    quantity: 5,
    questionStructure: [{ type: 'true-false', count: 4 }],
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.body.success, false);
});

test('student question generation uses the enrolled database grade instead of the request grade', async () => {
  const auth = { userId: 'student-1', role: 'student' };
  let prompt = '';
  const response = await requestQuestions({
    topic: 'Luyện tập lớp 12',
    quantity: 1,
    grade: '12',
  }, {
    auth,
    dependencies: {
      listClasses: async (receivedAuth) => {
        assert.equal(receivedAuth, auth);
        return [{ name: 'Lớp 10A1', grade: '10' }];
      },
      generateJsonRequest: async (request) => {
        prompt = request.prompt;
        return [{
          id: 'q1',
          type: 'multiple-choice',
          question: 'Câu hỏi',
          options: ['A', 'B', 'C', 'D'],
          correctIndex: 0,
          explanation: 'Giải thích',
          difficulty: 'medium',
        }];
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.match(prompt, /Khối lớp xác thực từ CSDL EduFlow: 10/);
  assert.match(prompt, /bỏ qua khối đó/);
  assert.match(prompt, /không tạo câu hỏi đòi hỏi học sinh biết kiến thức vượt cấp/);
  assert.match(prompt, /Không xuất giá trị literal undefined/);
  assert.match(prompt, /bảng số liệu phải là Markdown table có dấu \| và hàng phân cách/);
  assert.match(prompt, /Không xếp giá trị bảng bằng dấu cách/);
  assert.match(prompt, /không xuất dòng dữ liệu bảng bằng lệnh \\text trần/);
  assert.match(prompt, /mỗi ý bắt đầu bằng a\), b\), c\).*một đoạn riêng/);
  assert.match(prompt, /mã hóa ranh giới đoạn bằng \\n\\n trong chuỗi JSON/);
  assert.match(prompt, /delimiters LaTeX/);
});

test('student question generation stops when no enrolled grade exists', async () => {
  let generated = false;
  const response = await requestQuestions({ quantity: 1, grade: '11' }, {
    auth: { userId: 'student-1', role: 'student' },
    dependencies: {
      listClasses: async () => [],
      generateJsonRequest: async () => {
        generated = true;
        return [];
      },
    },
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.success, false);
  assert.equal(generated, false);
});

test('student question generation follows the selected English language', async () => {
  let prompt = '';
  const response = await requestQuestions({
    quantity: 1,
    language: 'en',
  }, {
    auth: { role: 'student', isDemo: true },
    dependencies: {
      generateJsonRequest: async (request) => {
        prompt = request.prompt;
        return [{
          id: 'q1',
          type: 'multiple-choice',
          question: 'Sample question',
          options: ['A', 'B', 'C', 'D'],
          correctIndex: 0,
          explanation: 'Sample explanation',
          difficulty: 'medium',
        }];
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.match(prompt, /nội dung câu hỏi.*bằng English/i);
});
