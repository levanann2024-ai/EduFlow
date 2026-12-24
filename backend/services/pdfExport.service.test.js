const assert = require('node:assert/strict');
const test = require('node:test');
const { PDFDocument } = require('pdf-lib');
const {
  createPdfExport,
  resolvePdfTemplateId,
  isTranPhuSchoolName,
  isLiteratureSubject,
  formatLiteratureSectionHeading,
  formatPassageCitation,
  parseInlineTokens,
  prepareInlineTokens,
  stripOptionPrefix,
  shouldShowSectionHeadings,
} = require('./pdfExport.service');

test('keeps the glyph scale consistent for formulas with subscripts', async () => {
  const formulas = await prepareInlineTokens([
    { type: 'math', text: 'N' },
    { type: 'math', text: 'CO_2' },
    { type: 'math', text: 'NO_2' },
  ], null, 11.5);
  const scaleFactors = formulas.map((formula) => formula.width / formula.image.width);

  assert.ok(scaleFactors.every((scale) => Math.abs(scale - scaleFactors[0]) < 0.000001));
  assert.ok(formulas[1].height > formulas[0].height);
  assert.ok(formulas[2].height > formulas[0].height);
});

test('chooses exam duration defaults by subject', async () => {
  const { getDefaultExamDurationMinutes } = await import('../../shared/examDuration.mjs');
  assert.equal(getDefaultExamDurationMinutes('Ngữ văn'), 120);
  assert.equal(getDefaultExamDurationMinutes('Literature'), 120);
  assert.equal(getDefaultExamDurationMinutes('Toán học'), 90);
  assert.equal(getDefaultExamDurationMinutes('Mathematics'), 90);
  assert.equal(getDefaultExamDurationMinutes('Sinh học'), 45);
  assert.equal(getDefaultExamDurationMinutes('Tiếng Anh'), 45);
});

test('formats literature section headings without the word Phần', () => {
  assert.equal(isLiteratureSubject('Ngữ văn'), true);
  assert.equal(isLiteratureSubject('Literature'), true);
  assert.equal(isLiteratureSubject('Toán'), false);
  assert.equal(formatLiteratureSectionHeading('PHẦN I: Đọc hiểu', 4), 'I. ĐỌC HIỂU (4,0 điểm)');
  assert.equal(formatPassageCitation({
    title: 'Bà má Hậu Giang',
    author: 'Tố Hữu',
    source: 'Tố Hữu - Tác phẩm và lời bình, NXB Văn học, 2011, tr.29',
    origin: 'Đầu năm 1941',
  }), '(Tố Hữu, Tác phẩm và lời bình, NXB Văn học, 2011, tr.29; Đầu năm 1941)');
  assert.equal(stripOptionPrefix('A. drive', 0, 'multiple-choice'), 'drive');
  assert.equal(stripOptionPrefix('B) live', 1, 'multiple-choice'), 'live');
  assert.equal(stripOptionPrefix('A. unchanged', 1, 'multiple-choice'), 'A. unchanged');
  assert.equal(shouldShowSectionHeadings([{ sectionTitle: 'PHẦN I: Multiple choice' }]), false);
  assert.equal(shouldShowSectionHeadings([
    { sectionTitle: 'PHẦN I: Multiple choice' },
    { sectionTitle: 'PHẦN II: Written response' },
  ]), true);
  assert.equal(
    parseInlineTokens('implementing**cutting-edge**technology').map((token) => token.text).join(''),
    'implementing cutting-edge technology',
  );
  assert.equal(
    parseInlineTokens('<strong>không</strong><strong>phải</strong> là đặc điểm').map((token) => token.text).join(''),
    'không phải là đặc điểm',
  );
  assert.equal(
    parseInlineTokens('Đây là <b>không</b>phải đáp án.').map((token) => token.text).join(''),
    'Đây là không phải đáp án.',
  );
});

test('extracts a reading passage separately and keeps Vietnamese and English questions intact', async () => {
  const { getExamQuestionDisplay, splitExamPassage } = await import('../../shared/examPassage.mjs');
  const passage = 'Đoạn thơ mở đầu về tuổi trẻ và miền Nam.\nDòng thơ thứ hai vẫn giữ nguyên.\n(Trích Bà má Hậu Giang, Tố Hữu, 1941.)';
  const prompt = 'Xác định phương thức biểu đạt chính được sử dụng trong đoạn trích trên.';
  const question = `Phần I: Đọc hiểu - Câu 1 (Nhận biết): Đọc đoạn trích sau và thực hiện các yêu cầu:\n${passage}\n${prompt}`;
  assert.deepEqual(splitExamPassage(question, 'Ngữ văn'), { question: prompt, passage });
  assert.deepEqual(splitExamPassage(question, 'Toán'), { question, passage: '' });
  assert.deepEqual(getExamQuestionDisplay('Phần I: Đọc hiểu - Câu 2 (Nhận biết): Xác định nội dung.'), {
    question: 'Xác định nội dung.', section: 'PHẦN I: Đọc hiểu', level: 'Nhận biết',
  });
  assert.deepEqual(splitExamPassage('Which answer is correct?', 'Tiếng Anh', 'Read this shared English passage.'), {
    question: 'Which answer is correct?', passage: 'Read this shared English passage.',
  });
  assert.deepEqual(splitExamPassage(`Read the following passage and answer the questions below:\n${passage}\nWhich idea is supported by the passage?`, 'English'), {
    question: 'Which idea is supported by the passage?', passage,
  });
});

test('exports reading passage as a block separate from subsequent questions', async () => {
  const exported = await createPdfExport({
    kind: 'exam',
    title: 'Đề Ngữ văn',
    subject: 'Ngữ văn',
    grade: 'Khối 11',
    code: '1234',
    questions: [
      { type: 'short-answer', sectionTitle: 'PHẦN I. Đọc hiểu', passageTitle: 'NHỮNG VÙNG TRỜI KHÁC NHAU', passageFormat: 'prose', passageMetadata: { title: 'NHỮNG VÙNG TRỜI KHÁC NHAU', author: 'Nguyễn Minh Châu', source: 'Nguyễn Minh Châu - Tuyển tập truyện ngắn hay nhất, NXB Văn học, 2022, tr.33-35', origin: 'Trích truyện ngắn.' }, points: 2, passage: 'Đoạn văn được in thành một khối riêng.\nDòng tiếp theo được căn đều hai lề.', passageNotes: '[1] Chú thích ngữ liệu.', question: 'Xác định phương thức biểu đạt?', options: [] },
      { type: 'essay', sectionTitle: 'PHẦN I. Đọc hiểu', points: 2, question: 'Phân tích ý nghĩa của đoạn văn.', options: [] },
    ],
  }, { templateId: 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027' });
  assert.equal((await PDFDocument.load(exported.bytes)).getPageCount(), 1);
  assert.ok(exported.bytes.length > 10_000);
});

test('places legacy literature source details under the passage without pushing question five to another page', async () => {
  const legacyNotes = [
    'Nhan đề văn bản: Bà má Hậu Giang',
    'Tác giả: Tố Hữu',
    'Nguồn trích dẫn: Tố Hữu - Tác phẩm và lời bình, NXB Văn học, 2011, tr.29',
    'Xuất xứ: Đầu năm 1941',
  ].join('\n');
  const questions = Array.from({ length: 5 }, (_, index) => ({
    type: 'essay',
    sectionTitle: 'PHẦN I: Đọc hiểu',
    points: 0.8,
    ...(index === 0 ? {
      passageTitle: 'BÀ MÁ HẬU GIANG',
      passageFormat: 'poetry',
      passage: 'Chung quanh giặc bắt giặc đồn\nMá ơi má ở trong thôn một mình...',
      passageNotes: legacyNotes,
    } : {}),
    question: `Câu hỏi ngắn số ${index + 1}.`,
    options: [],
  }));
  const exported = await createPdfExport({
    kind: 'exam',
    title: 'Đề Ngữ văn',
    subject: 'Ngữ văn',
    questions,
  }, { templateId: 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027' });
  assert.equal((await PDFDocument.load(exported.bytes)).getPageCount(), 1);
});

test('exports poem passages with their layout metadata and footnotes', async () => {
  const exported = await createPdfExport({
    kind: 'exam',
    title: 'Đề Ngữ văn',
    subject: 'Ngữ văn',
    questions: [{
      type: 'essay',
      sectionTitle: 'PHẦN I: Đọc hiểu',
      points: 4,
      passageTitle: 'NHỮNG CÂU THƠ',
      passageFormat: 'poetry',
      passage: 'Dòng thơ thứ nhất [1]\nDòng thơ thứ hai',
      passageNotes: '[1] Lời chú giải ngắn.',
      question: 'Nêu cảm nhận của em.',
      options: [],
    }],
  }, { templateId: 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027' });
  assert.equal((await PDFDocument.load(exported.bytes)).getPageCount(), 1);
});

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
    { type: 'short-answer', sectionTitle: 'PHẦN III. Trả lời ngắn', sectionDescription: 'Thí sinh trả lời ngắn.', question: String.raw`Tìm nghiệm dương nhỏ nhất của $\sin x = 1$.`, options: [] },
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
