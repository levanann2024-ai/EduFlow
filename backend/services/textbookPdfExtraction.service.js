const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const englishData = require('@tesseract.js-data/eng');
const vietnameseData = require('@tesseract.js-data/vie');

const EXTRACTOR_VERSION = 'textbook-pdf-1.0.1';
const MAX_PDF_PAGES = 2000;
const MAX_OCR_PAGES = 4;
const METADATA_FIELD_NAMES = ['series', 'subject', 'grade', 'volume', 'title', 'author', 'publisher'];
const SERIES = [
  'Kết nối tri thức với cuộc sống',
  'Chân trời sáng tạo',
  'Cánh Diều',
];
const SUBJECTS = [
  'Toán',
  'Ngữ văn',
  'Tiếng Việt',
  'Tiếng Anh',
  'Lịch sử và Địa lí',
  'Khoa học tự nhiên',
  'Vật lí',
  'Hóa học',
  'Sinh học',
  'Lịch sử',
  'Địa lí',
  'Khoa học',
  'Công nghệ',
  'Tin học',
  'Giáo dục công dân',
  'Giáo dục kinh tế và pháp luật',
  'Âm nhạc',
  'Mĩ thuật',
  'Hoạt động trải nghiệm',
];

let localLanguagePathPromise;

function cleanValue(value) {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().replace(/^[:：\-–\s]+|[:：\-–\s]+$/g, '')
    : '';
}

function normalizeMatchText(value) {
  return cleanValue(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (character) => (character === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function groupTextItems(items) {
  const lines = [];
  let currentY = null;
  for (const item of items) {
    const text = cleanValue(item.str);
    if (!text) continue;
    const y = Array.isArray(item.transform) ? item.transform[5] : null;
    if (!lines.length || (Number.isFinite(y)  && Number.isFinite(currentY)  && Math.abs(y - currentY) > 2)) {
      lines.push(text);
    } else {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${text}`;
    }
    if (Number.isFinite(y)) currentY = y;
  }
  return lines;
}

function priorityPages(pages) {
  const lastPage = pages.reduce((maximum, page) => Math.max(maximum, page.page), 0);
  const candidates = new Map();
  for (const page of pages) {
    const number = page.page;
    let priority = Number.POSITIVE_INFINITY;
    if (number === 1) priority = 0;
    else if (number === 2) priority = 1;
    else if (lastPage > 2  && number === lastPage - 1) priority = 2;
    else if (number === 3  && lastPage <= 4) priority = 2;
    else if (number === lastPage) priority = 3;
    if (/(?:mục lục|table of contents|contents|tác giả|chủ biên|nhà xuất bản|bản quyền|copyright|license|all rights reserved)/iu.test(page.text)) {
      priority = Math.min(priority, 5 + number / 10000);
    }
    if (Number.isFinite(priority)) candidates.set(number, { ...page, priority });
  }
  return [...candidates.values()].sort((first, second) => first.priority - second.priority);
}

function normalizePdfInfo(info = {}) {
  const output = {};
  for (const field of ['Title', 'Author', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Subject', 'Keywords']) {
    const value = info[field];
    output[field] = typeof value === 'string' ? value.trim() : null;
  }
  return output;
}

function labeledValue(pages, labelPattern) {
  for (const page of pages) {
    const lines = page.text.split(/\r?\n/).map(cleanValue).filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) {
      const match = lines[index].match(labelPattern);
      if (!match) continue;
      const inline = cleanValue(match[1]);
      if (inline  && inline.length <= 200) {
        return { value: inline, source: page.source, method: page.method, page: page.page };
      }
      const next = cleanValue(lines[index + 1]);
      if (next  && next.length <= 200
         && !/^(?:nhà xuất bản|nxb|tác giả|chủ biên|bản quyền|copyright|license|all rights reserved)\b/iu.test(next)) {
        return { value: next, source: page.source, method: page.method, page: page.page };
      }
    }
  }
  return null;
}

function exactListValue(valueList, pages) {
  for (const page of pages) {
    for (const line of page.text.split(/\r?\n/).map(cleanValue).filter(Boolean)) {
      const normalizedLine = normalizeMatchText(line);
      const match = valueList.find((value) => normalizedLine.includes(normalizeMatchText(value)));
      if (match) return { value: match, source: page.source, method: page.method, page: page.page };
    }
  }
  return null;
}

function differsByAtMostOneCharacter(first, second) {
  if (Math.abs(first.length - second.length) > 1) return false;
  let firstIndex = 0;
  let secondIndex = 0;
  let differences = 0;
  while (firstIndex < first.length  && secondIndex < second.length) {
    if (first[firstIndex] === second[secondIndex]) {
      firstIndex += 1;
      secondIndex += 1;
      continue;
    }
    differences += 1;
    if (differences > 1) return false;
    if (first.length > second.length) firstIndex += 1;
    else if (second.length > first.length) secondIndex += 1;
    else {
      firstIndex += 1;
      secondIndex += 1;
    }
  }
  return differences + (firstIndex < first.length || secondIndex < second.length ? 1 : 0) <= 1;
}

function subjectInLine(line, allowOcrCorrection = false) {
  const normalizedLine = normalizeMatchText(line);
  for (const subject of SUBJECTS) {
    const normalizedSubject = normalizeMatchText(subject);
    const index = ` ${normalizedLine} `.indexOf(` ${normalizedSubject} `);
    if (index >= 0) {
      return { subject, index: Math.max(0, index - 1), length: normalizedSubject.length };
    }
  }
  if (
    !allowOcrCorrection
    || !/\b(?:6|7|8|9|10|11|12)\b/u.test(normalizedLine)
    || !/\btap\b/u.test(normalizedLine)
  ) {
    return null;
  }
  let offset = 0;
  for (const word of normalizedLine.split(' ')) {
    const subject = SUBJECTS.find((candidate) => {
      const normalizedSubject = normalizeMatchText(candidate);
      return !normalizedSubject.includes(' ')
         && normalizedSubject.length >= 4
         && differsByAtMostOneCharacter(word, normalizedSubject);
    });
    if (subject) return { subject, index: offset, length: word.length };
    offset += word.length + 1;
  }
  return null;
}

function subjectValue(pages) {
  for (const page of pages) {
    for (const line of page.text.split(/\r?\n/).map(cleanValue).filter(Boolean)) {
      const match = subjectInLine(line, true);
      if (!match) continue;
      const followingText = normalizeMatchText(line).slice(match.index + match.length);
      if (
        /\b(?:6|7|8|9|10|11|12)\b/u.test(followingText)
        || /\btap\s+(?:1|2|3|4|5|mot|hai|ba|bon|tu|nam|one|two|three|four|five)\b/u.test(followingText)
      ) {
        return { value: match.subject, source: page.source, method: page.method, page: page.page };
      }
    }
  }
  for (const page of pages) {
    if (page.source === 'ocr') continue;
    for (const line of page.text.split(/\r?\n/).map(cleanValue).filter(Boolean)) {
      const match = subjectInLine(line);
      if (match) return { value: match.subject, source: page.source, method: page.method, page: page.page };
    }
  }
  return null;
}

function subjectAndGradeValue(pages, preferredSubject = null) {
  for (const page of pages) {
    for (const line of page.text.split(/\r?\n/).map(cleanValue).filter(Boolean)) {
      const match = subjectInLine(line, true);
      if (!match || (preferredSubject  && match.subject !== preferredSubject)) continue;
      const followingText = normalizeMatchText(line).slice(match.index + match.length);
      const grade = followingText.match(/(?:^|\s)(6|7|8|9|10|11|12)\b/u)?.[1];
      if (grade) {
        return { value: `${match.subject} ${grade}`, source: page.source, method: page.method, page: page.page };
      }
    }
  }
  return null;
}

function gradeValue(pages) {
  const labeled = regexValue(
    pages,
    /\b(?:lớp|grade)\s*(6|7|8|9|10|11|12)\b/iu,
  );
  if (labeled) return labeled;
  for (const page of pages) {
    const match = normalizeMatchText(page.text).match(/\b(?:lop|grade)\s*(6|7|8|9|10|11|12)\b/u);
    if (match) return { value: match[1], source: page.source, method: page.method, page: page.page };
  }
  const subjectAndGrade = subjectAndGradeValue(pages);
  return subjectAndGrade
    ? { ...subjectAndGrade, value: subjectAndGrade.value.match(/\d{1,2}$/u)?.[0] ?? '' }
    : null;
}

function volumeValue(pages) {
  const volumeNumbers = new Map([
    ['1', '1'], ['mot', '1'], ['one', '1'],
    ['2', '2'], ['hai', '2'], ['two', '2'],
    ['3', '3'], ['ba', '3'], ['three', '3'],
    ['4', '4'], ['bon', '4'], ['tu', '4'], ['four', '4'],
    ['5', '5'], ['nam', '5'], ['five', '5'],
  ]);
  for (const page of pages) {
    for (const line of page.text.split(/\r?\n/).map(cleanValue).filter(Boolean)) {
      const match = normalizeMatchText(line).match(/\b(?:tap|volume)\s+(1|2|3|4|5|mot|hai|ba|bon|tu|nam|one|two|three|four|five)\b/u);
      const value = match ? volumeNumbers.get(match[1]) : null;
      if (value) return { value, source: page.source, method: page.method, page: page.page };
    }
  }
  return null;
}

function authorCreditValue(pages) {
  const roles = [
    { pattern: /\btong chu bien\b/u, label: 'Tổng Chủ biên' },
    { pattern: /\bdong chu bien\b/u, label: 'đồng Chủ biên' },
    { pattern: /\bchu bien\b/u, label: 'Chủ biên' },
    { pattern: /\btac gia\b/u, label: 'Tác giả' },
  ];
  for (const page of pages) {
    for (const line of page.text.split(/\r?\n/).map(cleanValue).filter(Boolean)) {
      const normalizedLine = normalizeMatchText(line);
      const role = roles.find((candidate) => candidate.pattern.test(normalizedLine));
      if (!role) continue;
      const roleIndex = line.search(/[（(]/u);
      if (roleIndex < 0) continue;
      const name = cleanValue(line.slice(0, roleIndex));
      if (name  && name.length <= 120) {
        return {
          value: `${name} (${role.label})`,
          source: page.source,
          method: page.method,
          page: page.page,
        };
      }
    }
  }
  return null;
}

function publisherValue(pages) {
  const canonicalPublisher = 'Nhà xuất bản Giáo dục Việt Nam';
  const normalizedPublisher = normalizeMatchText(canonicalPublisher);
  for (const page of pages) {
    for (const line of page.text.split(/\r?\n/).map(cleanValue).filter(Boolean)) {
      const normalizedLine = normalizeMatchText(line);
      if (normalizedLine.includes(normalizedPublisher)) {
        return { value: canonicalPublisher, source: page.source, method: page.method, page: page.page };
      }
      if (/\b(?:nha xuat ban|nxb)\b/u.test(normalizedLine)) {
        return { value: line, source: page.source, method: page.method, page: page.page };
      }
    }
  }
  return null;
}

function isFilenameLikeTitle(value) {
  const normalized = normalizeMatchText(value);
  return /(?:^|\s)sgk(?:\s|$)/u.test(normalized)  && /[-_]/u.test(value);
}

function regexValue(pages, pattern, mapValue = (match) => match[1]) {
  for (const page of pages) {
    const match = page.text.match(pattern);
    if (match) {
      return { value: cleanValue(mapValue(match)), source: page.source, method: page.method, page: page.page };
    }
  }
  return null;
}

function makeEvidence(candidate, extractedAt) {
  return {
    extractedValue: candidate?.value ?? null,
    finalValue: candidate?.value ?? '',
    source: candidate?.source ?? 'none',
    method: candidate?.method ?? 'not_found',
    page: candidate?.page ?? null,
    status: candidate ? 'system_found' : 'unverified',
    extractedAt,
    extractorVersion: EXTRACTOR_VERSION,
    finalSource: candidate ? 'system' : null,
    confirmed: false,
  };
}

function recognizeFields(pdfInfo, pages, extractedAt) {
  const ordered = priorityPages(pages);
  const frontPages = ordered.filter((page) => page.page <= 3);
  const metadataTitle = cleanValue(pdfInfo.Title);
  const subject = subjectValue(frontPages) ?? subjectValue(ordered);
  const subjectAndGrade = subjectAndGradeValue(ordered, subject?.value);
  const title = metadataTitle  && !isFilenameLikeTitle(metadataTitle)
    ? { value: metadataTitle, source: 'pdf_metadata', method: 'document_info_title', page: null }
    : labeledValue(frontPages, /^(?:tên sách|title)\s*[:：\-–]?\s*(.*)$/iu)
      ?? subjectAndGrade
      ?? frontPages.slice(0, 3).map((page) => {
        const line = page.text.split(/\r?\n/).map(cleanValue).find((value) => (
          value.length >= 3  && value.length <= 200
           && (page.source !== 'ocr' || normalizeMatchText(value).split(' ').some((word) => word.length >= 3))
           && !/^(?:bộ giáo dục|nhà xuất bản|nxb|tác giả|chủ biên|author|editor|publisher|lớp\s+\d+|tập\s+\d+|\d+)$/iu.test(value)
           && !/^(?:bo giao duc(?: va dao tao)?|nha xuat ban|tac gia|chu bien|lop\s+\d+|tap\s+\w+|\d+)$/iu.test(normalizeMatchText(value))
        ));
        return line ? { value: line, source: page.source, method: page.method, page: page.page } : null;
      }).find(Boolean) ?? null;
  const metadataAuthor = cleanValue(pdfInfo.Author);
  const author = authorCreditValue(ordered)
    ?? labeledValue(ordered, /^(?:tác giả|chủ biên|đồng chủ biên|tổng chủ biên|authors?|editor)\s*[:：\-–]?\s*(.*)$/iu)
    ?? (metadataAuthor
      ? { value: metadataAuthor, source: 'pdf_metadata', method: 'document_info_author_hint', page: null }
      : null);
  const publisher = publisherValue(ordered)
    ?? labeledValue(ordered, /^(?:nhà xuất bản|nxb\.?|publishers?)\s*[:：\-–]?\s*(.*)$/iu);
  const series = exactListValue(SERIES, ordered);
  const grade = gradeValue(ordered);
  const volume = volumeValue(frontPages) ?? volumeValue(ordered);
  const candidates = { series, subject, grade, volume, title, author, publisher };
  return Object.fromEntries(METADATA_FIELD_NAMES.map((field) => [field, makeEvidence(candidates[field], extractedAt)]));
}

function getOcrPageNumbers(pages, fields) {
  const unresolvedFields = METADATA_FIELD_NAMES.filter((field) => !fields[field].extractedValue);
  if (!unresolvedFields.length) return [];
  return priorityPages(pages)
    .filter((page) => !page.text.trim())
    .slice(0, MAX_OCR_PAGES)
    .map((page) => page.page);
}

async function getLocalLanguagePath() {
  if (!localLanguagePathPromise) {
    localLanguagePathPromise = (async () => {
      const target = path.join(os.tmpdir(), `eduflow-tesseract-${EXTRACTOR_VERSION}`);
      await fs.mkdir(target, { recursive: true });
      for (const languageData of [englishData, vietnameseData]) {
        const source = path.join(
          path.dirname(languageData.langPath),
          '4.0.0_best_int',
          `${languageData.code}.traineddata.gz`,
        );
        const destination = path.join(target, `${languageData.code}.traineddata.gz`);
        try {
          await fs.access(destination);
        } catch {
          await fs.copyFile(source, destination);
        }
      }
      return target;
    })().catch((error) => {
      localLanguagePathPromise = null;
      throw error;
    });
  }
  return localLanguagePathPromise;
}

async function renderPdfPage(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const initialViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(2.5, 1800 / Math.max(initialViewport.width, initialViewport.height));
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.ceil(viewport.width));
  const height = Math.max(1, Math.ceil(viewport.height));
  if (width * height > 4_000_000) {
    throw new Error('PDF page exceeds the OCR rendering limit.');
  }
  const canvas = createCanvas(width, height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  const image = canvas.toBuffer('image/png');
  page.cleanup();
  return image;
}

async function recognizePdfPages(pdf, pageNumbers) {
  if (!pageNumbers.length) return new Map();
  const { createWorker } = require('tesseract.js');
  const langPath = await getLocalLanguagePath();
  const worker = await createWorker('vie+eng', 1, {
    langPath,
    gzip: true,
    logger: () => {},
  });
  const recognized = new Map();
  try {
    for (const pageNumber of pageNumbers) {
      const image = await renderPdfPage(pdf, pageNumber);
      const result = await worker.recognize(image);
      recognized.set(pageNumber, result.data.text ?? '');
    }
  } finally {
    await worker.terminate();
  }
  return recognized;
}

async function extractTextbookPdfMetadata(buffer, { recognizePages = recognizePdfPages, now = () => new Date() } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('Tệp không phải PDF hợp lệ.');
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let loadingTask;
  let pdf;
  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      isEvalSupported: false,
      useWorkerFetch: false,
      verbosity: 0,
    });
    pdf = await loadingTask.promise;
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error(`PDF vượt quá giới hạn ${MAX_PDF_PAGES} trang.`);
    }
    let info = {};
    try {
      info = (await pdf.getMetadata()).info ?? {};
    } catch {
      info = {};
    }
    const pdfInfo = normalizePdfInfo(info);
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent({ includeMarkedContent: false });
      pages.push({
        page: pageNumber,
        text: groupTextItems(content.items ?? []).join('\n'),
        source: 'pdf_text',
        method: 'text_layer',
      });
      page.cleanup();
    }
    const extractedAt = now().toISOString();
    let fields = recognizeFields(pdfInfo, pages, extractedAt);
    const ocrPages = getOcrPageNumbers(pages, fields);
    if (ocrPages.length) {
      const recognized = await recognizePages(pdf, ocrPages);
      const ocrTexts = ocrPages.map((pageNumber) => ({
        page: pageNumber,
        text: recognized.get(pageNumber) ?? '',
        source: 'ocr',
        method: 'selective_page_ocr',
      }));
      fields = recognizeFields(pdfInfo, [...pages, ...ocrTexts], extractedAt);
      for (const field of METADATA_FIELD_NAMES) {
        if (fields[field].source === 'ocr') fields[field].method = 'selective_page_ocr';
      }
    }
    return {
      fields,
      pdfInfo,
      pageCount: pdf.numPages,
      ocrPages,
      extractorVersion: EXTRACTOR_VERSION,
    };
  } catch (error) {
    if (error instanceof Error  && /PDF vượt quá giới hạn|Tệp không phải PDF/u.test(error.message)) throw error;
    throw new Error('Không thể đọc PDF. Kiểm tra tệp rồi thử lại.', { cause: error });
  } finally {
    await loadingTask?.destroy();
  }
}

function confirmTextbookMetadataFields(extractedFields, submitted) {
  const values = {};
  const fields = {};
  for (const field of METADATA_FIELD_NAMES) {
    const value = submitted?.[field];
    if (typeof value !== 'string' || value.length > (field === 'title' ? 200 : 120)) {
      throw new Error(`Giá trị metadata "${field}" không hợp lệ.`);
    }
    const requiresConfirmation = field === 'author' || field === 'publisher';
    const confirmed = requiresConfirmation
       && Boolean(value.trim())
       && submitted.confirmedFields?.[field] === true;
    if (requiresConfirmation  && value.trim()  && !confirmed) {
      throw new Error(`Cần xác nhận trường metadata "${field}".`);
    }
    values[field] = value.trim();
    const evidence = extractedFields[field];
    const extractedValue = evidence.extractedValue;
    const edited = values[field] !== (extractedValue ?? '');
    fields[field] = {
      ...evidence,
      finalValue: values[field],
      status: confirmed
        ? edited ? 'teacher_edited' : 'teacher_confirmed'
        : edited ? 'teacher_edited' : evidence.source === 'none' ? 'unverified' : 'system_found',
      finalSource: confirmed
        ? edited ? 'teacher' : 'teacher_confirmation'
        : edited ? 'teacher' : evidence.source === 'none' ? null : 'system',
      confirmed,
    };
  }
  for (const field of ['series', 'subject', 'grade', 'title']) {
    if (!values[field]) throw new Error(`Trường metadata "${field}" không được để trống.`);
  }
  return { values, fields };
}

module.exports = {
  EXTRACTOR_VERSION,
  MAX_OCR_PAGES,
  METADATA_FIELD_NAMES,
  confirmTextbookMetadataFields,
  extractTextbookPdfMetadata,
  getOcrPageNumbers,
  priorityPages,
};
