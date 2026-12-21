const assert = require('node:assert/strict');
const { createCanvas } = require('@napi-rs/canvas');
const { PDFDocument } = require('pdf-lib');
const { test } = require('node:test');
const {
  confirmTextbookMetadataFields,
  extractTextbookPdfMetadata,
} = require('./textbookPdfExtraction.service');

async function createPdf({ title, author, pages }) {
  const document = await PDFDocument.create();
  if (title) document.setTitle(title);
  if (author) document.setAuthor(author);
  for (const lines of pages) {
    const page = document.addPage([612, 792]);
    let y = 735;
    for (const line of lines) {
      if (Buffer.isBuffer(line)) {
        const image = await document.embedJpg(line);
        page.drawImage(image, { x: 45, y: 450, width: 520, height: 210 });
      } else {
        page.drawText(line, { x: 50, y, size: 15 });
        y -= 28;
      }
    }
  }
  return Buffer.from(await document.save());
}

function makeOcrImage(text) {
  const canvas = createCanvas(1200, 260);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#111111';
  context.font = 'bold 64px Arial';
  context.fillText(text, 40, 150);
  return canvas.toBuffer('image/jpeg', 0.95);
}

test('extracts PDF info and labeled text-layer fields with page evidence', async () => {
  const pdf = await createPdf({
    title: 'Mathematics Textbook',
    author: 'PDF Metadata Author',
    pages: [['Publisher: Edu Press', 'Grade 6', 'Volume 1', 'Table of Contents']],
  });
  const result = await extractTextbookPdfMetadata(pdf);

  assert.equal(result.pdfInfo.Title, 'Mathematics Textbook');
  assert.equal(result.pdfInfo.Author, 'PDF Metadata Author');
  assert.equal(result.fields.title.source, 'pdf_metadata');
  assert.equal(result.fields.author.method, 'document_info_author_hint');
  assert.equal(result.fields.publisher.extractedValue, 'Edu Press');
  assert.equal(result.fields.publisher.page, 1);
  assert.equal(result.fields.publisher.source, 'pdf_text');
  assert.equal(result.fields.grade.extractedValue, '6');
  assert.equal(result.fields.volume.extractedValue, '1');
  assert.deepEqual(result.ocrPages, []);
});

test('extracts labeled text when PDF metadata is empty', async () => {
  const pdf = await createPdf({
    pages: [['Title: Geometry Guide', 'Author: Lan Nguyen', 'Publisher: Local Press']],
  });
  const result = await extractTextbookPdfMetadata(pdf);

  assert.equal(result.pdfInfo.Title, null);
  assert.equal(result.fields.title.extractedValue, 'Geometry Guide');
  assert.equal(result.fields.title.page, 1);
  assert.equal(result.fields.author.extractedValue, 'Lan Nguyen');
  assert.equal(result.fields.publisher.extractedValue, 'Local Press');
});

test('OCRs only selected sparse pages and reports the OCR page as evidence', { timeout: 90_000 }, async () => {
  const pages = [[makeOcrImage('AUTHOR: OCR SAMPLE')]];
  for (let index = 0; index < 9; index += 1) {
    pages.push([
      `This text page ${index + 1} contains enough selectable content for the parser and does not need OCR.`,
      `Additional text lines make page ${index + 1} dense enough to skip OCR.`,
    ]);
  }
  const pdf = await createPdf({ pages });
  const result = await extractTextbookPdfMetadata(pdf);

  assert.deepEqual(result.ocrPages, [1]);
  assert.match(result.fields.author.extractedValue, /OCR SAMPLE/i);
  assert.equal(result.fields.author.source, 'ocr');
  assert.equal(result.fields.author.method, 'selective_page_ocr');
  assert.equal(result.fields.author.page, 1);
});

test('recognizes textbook metadata from Vietnamese scanned-page OCR variants', async () => {
  const pages = Array.from({ length: 134 }, () => []);
  const pdf = await createPdf({ title: '11-sgk-toan-11-tap-mot', pages });
  let analyzedPages;
  const result = await extractTextbookPdfMetadata(pdf, {
    recognizePages: async (_document, pageNumbers) => {
      analyzedPages = pageNumbers;
      return new Map([
        [1, 'TAP MOT'],
        [2, 'HA HUY KHOAI (Tong Chu bien)\nNHA XUAT BAN GIAO DUC VIET NAM'],
        [133, 'NHA XUAT BAN GIAO DUC VIET NAM\nBIEN TAP MI THUAT: NGUYEN BICH LA\nTOAN 11 - TAP MOT'],
        [134, 'BO SACH GIAO KHOA LOP 11 - KET NOI TRI THUC VOI CUOC SONG\nNGU VAN 11, TAP MOT\n4. Todn 11, tap mot'],
      ]);
    },
  });

  assert.deepEqual(analyzedPages, [1, 2, 133, 134]);
  assert.deepEqual(result.ocrPages, [1, 2, 133, 134]);
  assert.equal(result.fields.series.extractedValue, 'Kết nối tri thức với cuộc sống');
  assert.equal(result.fields.series.page, 134);
  assert.equal(result.fields.subject.extractedValue, 'Toán');
  assert.equal(result.fields.subject.page, 133);
  assert.equal(result.fields.grade.extractedValue, '11');
  assert.equal(result.fields.grade.page, 134);
  assert.equal(result.fields.volume.extractedValue, '1');
  assert.equal(result.fields.volume.page, 1);
  assert.equal(result.fields.title.extractedValue, 'Toán 11');
  assert.equal(result.fields.title.source, 'ocr');
  assert.equal(result.fields.title.page, 133);
  assert.equal(result.fields.author.extractedValue, 'HA HUY KHOAI (Tổng Chủ biên)');
  assert.equal(result.fields.author.page, 2);
  assert.equal(result.fields.author.source, 'ocr');
  assert.equal(result.fields.publisher.extractedValue, 'Nhà xuất bản Giáo dục Việt Nam');
  assert.equal(result.fields.publisher.page, 2);
});

test('leaves unavailable fields unverified instead of inferring an author or publisher', async () => {
  const pdf = await createPdf({ pages: [['Basic learning material', 'Grade 8']] });
  const result = await extractTextbookPdfMetadata(pdf);

  assert.equal(result.fields.author.extractedValue, null);
  assert.equal(result.fields.author.status, 'unverified');
  assert.equal(result.fields.publisher.extractedValue, null);
  assert.equal(result.fields.publisher.status, 'unverified');
});

test('stores teacher-confirmed edits separately from extracted values', async () => {
  const pdf = await createPdf({
    pages: [['Title: Original Book', 'Author: Extracted Writer', 'Publisher: Edu Press']],
  });
  const extraction = await extractTextbookPdfMetadata(pdf);
  const submission = {
    series: 'Chân trời sáng tạo',
    subject: 'Toán',
    grade: '6',
    volume: '',
    title: 'Corrected Book Title',
    author: 'Confirmed Writer',
    publisher: 'Edu Press',
    confirmedFields: {
      series: true,
      subject: true,
      grade: true,
      volume: true,
      title: true,
      author: true,
      publisher: true,
    },
  };
  const saved = confirmTextbookMetadataFields(extraction.fields, submission);

  assert.equal(saved.fields.author.extractedValue, 'Extracted Writer');
  assert.equal(saved.fields.author.finalValue, 'Confirmed Writer');
  assert.equal(saved.fields.author.status, 'teacher_edited');
  assert.equal(saved.fields.author.finalSource, 'teacher');
  assert.equal(saved.fields.publisher.status, 'teacher_confirmed');
});

test('requires confirmation only for populated author and publisher metadata', async () => {
  const pdf = await createPdf({ pages: [['Title: Book']] });
  const extraction = await extractTextbookPdfMetadata(pdf);
  const submission = {
    series: 'Kết nối tri thức với cuộc sống',
    subject: 'Toán',
    grade: '6',
    volume: '',
    title: 'Book',
    author: 'Tác giả',
    publisher: 'Nhà xuất bản',
    confirmedFields: {},
  };

  assert.throws(() => confirmTextbookMetadataFields(extraction.fields, submission), /"author"/u);
  assert.throws(() => confirmTextbookMetadataFields(extraction.fields, {
    ...submission,
    confirmedFields: { author: true },
  }), /"publisher"/u);

  const saved = confirmTextbookMetadataFields(extraction.fields, {
    ...submission,
    confirmedFields: { author: true, publisher: true },
  });
  assert.equal(saved.fields.author.confirmed, true);
  assert.equal(saved.fields.publisher.confirmed, true);
  assert.equal(saved.fields.series.confirmed, false);
  assert.equal(saved.fields.series.status, 'teacher_edited');

  const withoutOptionalCredits = confirmTextbookMetadataFields(extraction.fields, {
    ...submission,
    author: '',
    publisher: '',
  });
  assert.equal(withoutOptionalCredits.fields.author.confirmed, false);
  assert.equal(withoutOptionalCredits.fields.publisher.confirmed, false);
});
