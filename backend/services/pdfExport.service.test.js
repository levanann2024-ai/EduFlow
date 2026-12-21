const assert = require('node:assert/strict');
const test = require('node:test');
const { PDFDocument } = require('pdf-lib');
const { createPdfExport } = require('./pdfExport.service');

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
