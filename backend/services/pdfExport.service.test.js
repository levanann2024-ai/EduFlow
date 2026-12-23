const assert = require('node:assert/strict');
const test = require('node:test');
const { PDFDocument } = require('pdf-lib');
const { createPdfExport, resolvePdfTemplateId, isTranPhuSchoolName } = require('./pdfExport.service');

test('matches the Trần Phú school name from database data without accepting client school input', () => {
  assert.equal(isTranPhuSchoolName('TRƯỜNG THPT TRẦN PHÚ – HOÀN KIẾM'), true);
  assert.equal(isTranPhuSchoolName('THPT Trần Phú - Hoàn Kiếm'), true);
  assert.equal(isTranPhuSchoolName('THPT Nguyễn Trãi'), false);
});

test('selects the Trần Phú template only for one authenticated lecturer school membership', async () => {
  const pool = { query: async () => ({ rows: [{ id: 'school-1', name: 'THPT Trần Phú – Hoàn Kiếm', status: 'active' }] }) };
  assert.equal(await resolvePdfTemplateId({ pool, auth: { isDemo: false, role: 'lecturer', schoolIds: ['school-1'] } }), 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027');
  assert.equal(await resolvePdfTemplateId({ pool, auth: { isDemo: false, role: 'lecturer', schoolIds: ['school-1', 'school-2'] } }), 'DEFAULT');
  assert.equal(await resolvePdfTemplateId({ pool, auth: { isDemo: false, role: 'student', schoolIds: ['school-1'] } }), 'DEFAULT');
  assert.equal(await resolvePdfTemplateId({ pool, auth: { isDemo: true, role: 'lecturer', schoolIds: [] } }), 'DEFAULT');
});

test('creates a three-page Trần Phú exam with four question formats', async () => {
  const questions = [
    { type: 'multiple-choice', sectionTitle: 'PHẦN I. Trắc nghiệm nhiều phương án lựa chọn', question: 'Cho $x^2=4$. Giá trị của $x$ bằng bao nhiêu?', options: ['1', '2', '-2', '±2'] },
    { type: 'true-false', sectionTitle: 'PHẦN II. Trắc nghiệm lựa chọn đúng sai', question: 'Cho hàm số $y=x^2$. Xét các mệnh đề sau:', options: ['Hàm số chẵn', 'Đồ thị qua gốc tọa độ', 'Hàm số đồng biến trên R', 'Giá trị nhỏ nhất bằng 0'] },
    { type: 'short-answer', sectionTitle: 'PHẦN III. Trả lời ngắn', sectionDescription: 'Thí sinh trả lời từ câu 1 đến câu 4.', question: String.raw`Tìm nghiệm dương nhỏ nhất của $\sin x = 1$.`, options: [] },
    { type: 'essay', sectionTitle: 'PHẦN IV. Câu hỏi tự luận', question: String.raw`Chứng minh $\frac{a+b}{2} \ge \sqrt{ab}$ với $a,b>0$.`, options: [] },
  ];
  for (let index = 0; index < 120; index += 1) {
    questions.push({ type: 'multiple-choice', question: `Câu phụ ${index + 1}: Nội dung dài để kiểm tra phân trang và ngắt trang câu hỏi. ${'Phương pháp và công thức toán học. '.repeat(4)}`, options: ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D'] });
  }
  const exported = await createPdfExport({
    kind: 'exam',
    title: 'Đề kiểm tra cuối học kì I',
    examTitle: 'ĐỀ KIỂM TRA CUỐI HỌC KÌ I',
    academicYear: '2026 - 2027',
    subject: 'TOÁN',
    grade: 'KHỐI 11',
    durationMinutes: 90,
    code: '1104',
    questions,
  }, { templateId: 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027' });
  assert.equal(exported.templateId, 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027');
  const loaded = await PDFDocument.load(exported.bytes);
  assert.ok(loaded.getPageCount() >= 3);
  assert.equal(exported.bytes.subarray(0, 5).toString('ascii'), '%PDF-');
});

test('exports raw, delimiter-free LaTeX without corrupting a Vietnamese exam question', async () => {
  const exported = await createPdfExport({
    kind: 'exam',
    title: 'Kiểm tra Toán 11',
    grade: 'Khối 11',
    code: '1111',
    questions: [{
      type: 'multiple-choice',
      sectionTitle: 'PHẦN I: Trắc nghiệm:',
      question: String.raw`Câu 1: Tập xác định của y = \tan\left(x - \frac{\pi}{3}\right) là:`,
      options: [
        String.raw`D = \mathbb{R} \setminus \{\frac{\pi}{2}+k\pi, k\in\mathbb{Z}\}`,
        String.raw`D = \mathbb{R}`,
        String.raw`D = (0,\pi)`,
        String.raw`D = \emptyset`,
      ],
    }],
  }, { templateId: 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027' });
  const loaded = await PDFDocument.load(exported.bytes);
  assert.equal(loaded.getPageCount(), 1);
  assert.ok(exported.bytes.length > 10_000);
});

test('creates a real PDF download for a Vietnamese quiz with answers and LaTeX text', async () => {
  const exported = await createPdfExport({
    kind: 'quiz',
    title: 'Bài tập E2E khoa học',
    questions: [{
      question: 'Nhận biết dữ liệu: $1+1$ bằng bao nhiêu?',
      options: ['1', '2', '3', '4'],
      answer: 'B. 2',
      explanation: 'Phép cộng $1+1=2$.',
    }],
  });
  assert.equal(Buffer.isBuffer(exported.bytes), true);
  assert.ok(exported.bytes.length > 1000);
  assert.equal(exported.bytes.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.match(exported.fileName, /\.pdf$/);
  const loaded = await PDFDocument.load(exported.bytes);
  assert.equal(loaded.getPageCount(), 1);
});

test('creates paginated real PDF for a lesson plan', async () => {
  const exported = await createPdfExport({
    kind: 'lesson',
    title: 'Giáo án dữ liệu khoa học',
    sections: [
      { title: 'Mục tiêu học tập', text: 'Quan sát và mô tả dữ liệu khoa học.' },
      { title: 'Nội dung', text: 'Nội dung '.repeat(5000) },
    ],
  });
  const loaded = await PDFDocument.load(exported.bytes);
  assert.ok(loaded.getPageCount() >= 2);
  assert.equal(exported.bytes.subarray(0, 5).toString('ascii'), '%PDF-');
});

test('rejects invalid or empty PDF export payloads', async () => {
  await assert.rejects(
    () => createPdfExport({ kind: 'quiz', title: 'Đề trống', questions: [] }),
    /không hợp lệ/u,
  );
  await assert.rejects(
    () => createPdfExport({ kind: 'lesson', title: '', sections: [] }),
    /không hợp lệ/u,
  );
});
