const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const path = require('node:path');
const { PDFDocument } = require('pdf-lib');
const { mathjax } = require('mathjax-full/js/mathjax.js');
const { TeX } = require('mathjax-full/js/input/tex.js');
const { SVG } = require('mathjax-full/js/output/svg.js');
const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js');
const { RegisterHTMLHandler } = require('mathjax-full/js/handlers/html.js');
const { AllPackages } = require('mathjax-full/js/input/tex/AllPackages.js');

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const CANVAS_SCALE = 3;
const PDF_FONT_FAMILY = 'EduFlow Noto Serif';
const FONT_FILES = path.join(__dirname, '..', 'node_modules', '@fontsource', 'noto-serif', 'files');

const TRAN_PHU_TEMPLATE_ID = 'THPT_TRAN_PHU_HOAN_KIEM_2026_2027';
const TRAN_PHU_TEMPLATE = Object.freeze({
  id: TRAN_PHU_TEMPLATE_ID,
  page: 'A4',
  pageWidthPt: PAGE_WIDTH,
  pageHeightPt: PAGE_HEIGHT,
  marginsPt: { top: 38, right: 42, bottom: 42, left: 42 },
  fonts: {
    family: PDF_FONT_FAMILY,
    header: 10.5,
    examTitle: 11,
    studentInfo: 10.5,
    body: 11.5,
    option: 11.5,
    footer: 11,
  },
  lineHeightFactor: 1.5,
  headerLeftRatio: 0.48,
});

const mathAdaptor = liteAdaptor();
RegisterHTMLHandler(mathAdaptor);
const mathDocument = mathjax.document('', {
  InputJax: new TeX({ packages: AllPackages }),
  OutputJax: new SVG({ fontCache: 'none' }),
});
const mathImageCache = new Map();
for (const [file, weight, style] of [
  ['noto-serif-latin-400-normal.woff', 400, 'normal'],
  ['noto-serif-vietnamese-400-normal.woff', 400, 'normal'],
  ['noto-serif-latin-700-normal.woff', 700, 'normal'],
  ['noto-serif-vietnamese-700-normal.woff', 700, 'normal'],
  ['noto-serif-latin-400-italic.woff', 400, 'italic'],
  ['noto-serif-vietnamese-400-italic.woff', 400, 'italic'],
]) {
  GlobalFonts.registerFromPath(path.join(FONT_FILES, file), PDF_FONT_FAMILY, { weight, style });
}

function serviceError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function normalizeText(value) {
  return typeof value === 'string' ? value.replace(/\r/g, '').trim() : '';
}

function normalizeExamText(value) {
  return normalizeText(value)
    .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, '√($1)')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\pm\b/g, '±')
    .replace(/\\times\b/g, '×')
    .replace(/\\ge\b/g, '≥')
    .replace(/\\le\b/g, '≤')
    .replace(/\\neq\b/g, '≠')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\infty\b/g, '∞')
    .replace(/\\to\b/g, '→')
    .replace(/\\in\b/g, '∈')
    .replace(/\\notin\b/g, '∉')
    .replace(/\\mathbb\s*\{R\}/g, 'ℝ')
    .replace(/\\mathbb\s*\{Z\}/g, 'ℤ')
    .replace(/\\mathbb\s*\{N\}/g, 'ℕ')
    .replace(/\\mathbb\s*\{Q\}/g, 'ℚ')
    .replace(/\\setminus\b/g, '\\')
    .replace(/\\left|\\right/g, '')
    .replace(/\\,/g, ' ')
    .replace(/\\[;:!]/g, ' ')
    .replace(/\{\}/g, '')
    .replace(/\^([A-Za-z0-9±+\-]+)/g, (_match, exponent) => {
      const superscript = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻' };
      return String(exponent).split('').map((character) => superscript[character] || character).join('');
    })
    .replace(/_\{([^{}]+)\}/g, '₍$1₎')
    .replace(/_([A-Za-z0-9])/g, '₍$1₎')
    .replace(/\\[a-zA-Z]+/g, (command) => command.slice(1));
}

function commandEnd(source, start) {
  const commandMatch = source.slice(start).match(/^\\(?:[a-zA-Z]+|.)/);
  if (!commandMatch) return start + 1;
  const command = commandMatch[0].slice(1);
  let end = start + commandMatch[0].length;
  if (command === 'left') {
    const rightStart = source.indexOf('\\right', end);
    if (rightStart >= 0) {
      const rightEnd = rightStart + '\\right'.length;
      return rightEnd < source.length  && '\\|()[]{}'.includes(source[rightEnd])
        ? rightEnd + 1
        : rightEnd;
    }
  }
  if (command === 'begin') {
    const environment = source.slice(end).match(/^\s*\{([^{}]+)\}/);
    if (environment) {
      const close = `\\end{${environment[1]}}`;
      const endStart = source.indexOf(close, end + environment[0].length);
      if (endStart >= 0) return endStart + close.length;
    }
  }
  while (source[end] === '_' || source[end] === '^') {
    end += 1;
    if (source[end] === '{') {
      let depth = 1;
      end += 1;
      while (end < source.length  && depth > 0) {
        if (source[end] === '{') depth += 1;
        if (source[end] === '}') depth -= 1;
        end += 1;
      }
    } else if (source[end] === '\\') {
      end = commandEnd(source, end);
    } else if (end < source.length) end += 1;
  }
  if (command === 'sqrt'  && source[end] === '[') {
    const closeIndex = source.indexOf(']', end + 1);
    if (closeIndex >= 0) end = closeIndex + 1;
  }
  const argumentCount = ['frac', 'dfrac', 'tfrac', 'binom', 'dbinom', 'tbinom'].includes(command)
    ? 2
    : ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'sinh', 'cosh', 'tanh', 'log', 'ln'].includes(command)
      ? 0
      : 1;
  for (let argumentIndex = 0; argumentIndex < argumentCount  && source[end] === '{'; argumentIndex += 1) {
    let depth = 1;
    end += 1;
    while (end < source.length  && depth > 0) {
      if (source[end] === '{') depth += 1;
      if (source[end] === '}') depth -= 1;
      end += 1;
    }
  }
  if (['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'sinh', 'cosh', 'tanh', 'log', 'ln'].includes(command)) {
    while (end < source.length  && /\s/.test(source[end])) end += 1;
    if (source[end] === '\\') return commandEnd(source, end);
    if (source[end]  && '([{'.includes(source[end])) {
      const opening = source[end];
      const closing = { '(': ')', '[': ']', '{': '}' }[opening];
      let depth = 1;
      end += 1;
      while (end < source.length  && depth > 0) {
        if (source[end] === opening) depth += 1;
        if (source[end] === closing) depth -= 1;
        end += 1;
      }
    } else {
      const argument = source.slice(end).match(/^[A-Za-z0-9]+/);
      if (argument) end += argument[0].length;
    }
  }
  return end;
}

function parseInlineTokens(value, style = {}) {
  let source = normalizeText(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li)>/gi, '\n')
    .replace(/<(?:p|div|li)\b[^>]*>/gi, '')
    .replace(/<\/?(?:span|u|s|sub|sup)\b[^>]*>/gi, '')
    .replace(/<(?!\/?(?:b|strong|i|em)\b)[^>]*>/gi, '');
  const tokens = [];
  let plain = '';
  const flushPlain = () => {
    if (!plain) return;
    normalizeExamText(plain).split(/(\s+)/).filter(Boolean).forEach((text) => tokens.push({ type: 'text', text, ...style }));
    plain = '';
  };
  for (let index = 0; index < source.length;) {
    const boldTag = source.slice(index).match(/^<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/i);
    const italicTag = source.slice(index).match(/^<(?:i|em)\b[^>]*>([\s\S]*?)<\/(?:i|em)>/i);
    const markdown = source.slice(index).match(/^\*\*([\s\S]*?)\*\*/);
    if (boldTag || italicTag || markdown) {
      flushPlain();
      const match = boldTag || italicTag || markdown;
      tokens.push(...parseInlineTokens(match[1], {
        ...style,
        ...(italicTag ? { italic: true } : { bold: true }),
      }));
      index += match[0].length;
      continue;
    }
    const mathDelimited = source.slice(index).match(/^\$\$([\s\S]+?)\$\$|^\$([^$\n]+?)\$|^\\\(([\s\S]+?)\\\)|^\\\[([\s\S]+?)\\\]/);
    if (mathDelimited) {
      flushPlain();
      const formula = mathDelimited.slice(1).find((part) => part !== undefined);
      tokens.push({ type: 'math', text: formula, ...style });
      index += mathDelimited[0].length;
      continue;
    }
    if (source[index] === '\\'  && source[index + 1] !== '\\') {
      flushPlain();
      const end = commandEnd(source, index);
      tokens.push({ type: 'math', text: source.slice(index, end), ...style });
      index = end;
      continue;
    }
    plain += source[index];
    index += 1;
  }
  flushPlain();
  const spacedTokens = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'math') {
      spacedTokens.push(token);
      continue;
    }
    const previous = spacedTokens[spacedTokens.length - 1];
    const next = tokens[index + 1];
    if (
      previous?.type === 'math'
      || (previous?.type === 'text'  && !/\s$/u.test(previous.text)  && !/[([{]$/u.test(previous.text))
    ) {
      spacedTokens.push({ type: 'text', text: ' ', ...style });
    }
    spacedTokens.push(token);
    if (next?.type === 'text'  && !/^\s/u.test(next.text)  && !/^[,.;:!?)}\]]/u.test(next.text)) {
      spacedTokens.push({ type: 'text', text: ' ', ...style });
    }
  }
  return spacedTokens;
}

async function mathImage(formula) {
  if (mathImageCache.has(formula)) return mathImageCache.get(formula);
  const node = mathDocument.convert(formula, { display: false });
  let svg = mathAdaptor.outerHTML(node);
  svg = svg.slice(svg.indexOf('<svg'), svg.indexOf('</svg>') + 6)
    .replace(/([0-9.]+)ex/g, (_match, value) => `${Number(value) * 8}px`);
  const image = await loadImage(Buffer.from(svg));
  mathImageCache.set(formula, image);
  return image;
}

async function prepareInlineTokens(tokens, context, fontSize) {
  const fontHeight = toCanvasPoint(fontSize);
  return Promise.all(tokens.map(async (token) => {
    if (token.type === 'math') {
      const image = await mathImage(token.text);
      const height = fontHeight;
      const width = image.width * height / image.height;
      return { ...token, image, width, height };
    }
    context.font = `${token.bold ? 'bold ' : ''}${token.italic ? 'italic ' : ''}${fontHeight}px "${PDF_FONT_FAMILY}", serif`;
    return { ...token, width: context.measureText(token.text).width, height: fontHeight };
  }));
}

function wrapInlineTokens(tokens, maxWidth, firstLineIndent = 0) {
  const lines = [];
  let line = [];
  let width = 0;
  let first = true;
  for (const token of tokens) {
    if (/^\s+$/.test(token.text || '')) {
      if (line.length) {
        line.push(token);
        width += token.width;
      }
      continue;
    }
    const available = maxWidth - (first ? firstLineIndent : 0);
    if (line.length  && width + token.width > available) {
      lines.push({ tokens: line, indent: first ? firstLineIndent : 0 });
      line = [];
      width = 0;
      first = false;
    }
    line.push(token);
    width += token.width;
  }
  if (line.length || !lines.length) lines.push({ tokens: line, indent: first ? firstLineIndent : 0 });
  return lines;
}

function drawInlineLine(context, line, x, y, fontSize) {
  let cursor = x + line.indent;
  const fontHeight = toCanvasPoint(fontSize);
  for (const token of line.tokens) {
    if (token.type === 'math') {
      context.drawImage(token.image, cursor, y + Math.max(0, (fontHeight - token.height) / 2), token.width, token.height);
    } else {
      context.font = `${token.bold ? 'bold ' : ''}${token.italic ? 'italic ' : ''}${fontHeight}px "${PDF_FONT_FAMILY}", serif`;
      context.fillStyle = '#000000';
      context.fillText(token.text, cursor, y);
    }
    cursor += token.width;
  }
}

function normalizeSchoolName(value) {
  return normalizeText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function isTranPhuSchoolName(value) {
  const normalized = normalizeSchoolName(value);
  return normalized === 'THPT TRAN PHU HOAN KIEM'
    || normalized === 'TRUONG THPT TRAN PHU HOAN KIEM';
}

async function resolvePdfTemplateId({ pool, auth }) {
  if (!auth || auth.isDemo || auth.role !== 'lecturer' || !Array.isArray(auth.schoolIds) || auth.schoolIds.length !== 1) {
    return 'DEFAULT';
  }
  if (!pool || typeof pool.query !== 'function') return 'DEFAULT';
  const result = await pool.query(
    'SELECT id, name, status FROM schools WHERE id = $1',
    [auth.schoolIds[0]],
  );
  const school = result.rows?.[0];
  if (!school || school.status !== 'active') return 'DEFAULT';
  return isTranPhuSchoolName(school.name) ? TRAN_PHU_TEMPLATE_ID : 'DEFAULT';
}

function wrapText(context, text, maxWidth) {
  const source = normalizeText(text);
  if (!source) return [''];
  const words = source.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth) line = candidate;
    else {
      if (line) lines.push(line);
      if (context.measureText(word).width <= maxWidth) line = word;
      else {
        let segment = '';
        for (const character of word) {
          const next = segment + character;
          if (segment  && context.measureText(next).width > maxWidth) {
            lines.push(segment);
            segment = character;
          } else segment = next;
        }
        line = segment;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

function toCanvasPoint(points) {
  return Math.round(points * CANVAS_SCALE);
}

async function embedCanvasPage(pdf, canvas) {
  const png = await canvas.encode('png');
  const image = await pdf.embedPng(png);
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  page.drawImage(image, { x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT });
  return page;
}

function createCanvasPage() {
  const canvas = createCanvas(
    Math.round(PAGE_WIDTH * CANVAS_SCALE),
    Math.round(PAGE_HEIGHT * CANVAS_SCALE),
  );
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#0f172a';
  context.textBaseline = 'top';
  return { canvas, context };
}

function setFont(context, sizePt, bold = false, italic = false) {
  const style = bold ? 'bold' : italic ? 'italic' : 'normal';
  context.font = `${style} ${toCanvasPoint(sizePt)}px "${PDF_FONT_FAMILY}", serif`;
  context.fillStyle = '#111827';
}

function fitHeaderText(context, text, maxWidth, sizePt, bold = false) {
  let fittedSize = sizePt;
  while (fittedSize > 8  && context.measureText(text).width > maxWidth) {
    fittedSize -= 0.25;
    setFont(context, fittedSize, bold);
  }
  return fittedSize;
}

function normalizeSectionHeading(value) {
  const source = normalizeText(value);
  const match = source.match(/^PHẦN\s+([IVX]+)\s*[.:]?\s*(.*)$/iu);
  if (!match) return source;
  const title = match[2].replace(/^[.:]\s*/u, '').trim().replace(/[.:]+\s*$/u, '');
  return title ? `PHẦN ${match[1].toUpperCase()}. ${title}.` : `PHẦN ${match[1].toUpperCase()}.`;
}

function drawFooter(context, code, pageNumber, totalPages) {
  const y = toCanvasPoint(PAGE_HEIGHT - 22);
  setFont(context, TRAN_PHU_TEMPLATE.fonts.footer, false);
  context.textAlign = 'left';
  context.fillText(`Mã đề ${code}`, toCanvasPoint(TRAN_PHU_TEMPLATE.marginsPt.left), y);
  context.textAlign = 'center';
  context.fillText(`Trang ${pageNumber}${totalPages ? `/${totalPages}` : ''}`, toCanvasPoint(PAGE_WIDTH / 2), y);
  context.textAlign = 'left';
  context.beginPath();
  context.moveTo(toCanvasPoint(TRAN_PHU_TEMPLATE.marginsPt.left), y - toCanvasPoint(8));
  context.lineTo(toCanvasPoint(PAGE_WIDTH - TRAN_PHU_TEMPLATE.marginsPt.right), y - toCanvasPoint(8));
  context.strokeStyle = '#475569';
  context.lineWidth = 1;
  context.stroke();
}

async function renderTranPhuExam(body) {
  const pdf = await PDFDocument.create();
  const code = normalizeText(body.code || body.examCode || '').slice(0, 20);
  const examTitle = normalizeText(body.examTitle || body.title || 'ĐỀ KIỂM TRA GIỮA HỌC KÌ I');
  const academicYear = normalizeText(body.academicYear || '2026 - 2027');
  const subject = normalizeText(body.subject || 'TOÁN').toUpperCase();
  const grade = normalizeText(body.grade || 'KHỐI 11').toLocaleUpperCase('vi');
  const duration = normalizeText(body.durationMinutes ? String(body.durationMinutes) : '90');

  const questions = Array.isArray(body.questions) ? body.questions : [];
  const pages = [];
  let page = createCanvasPage();
  let y = toCanvasPoint(TRAN_PHU_TEMPLATE.marginsPt.top);

  const addPage = () => {
    pages.push(page.canvas);
    page = createCanvasPage();
    y = toCanvasPoint(TRAN_PHU_TEMPLATE.marginsPt.top);
  };
  const pageBottom = () => toCanvasPoint(PAGE_HEIGHT - TRAN_PHU_TEMPLATE.marginsPt.bottom - 24);

  const ensureSpace = (height) => {
    if (y + height <= pageBottom()) return true;
    addPage();
    return false;
  };

  const leftWidthPt = PAGE_WIDTH * TRAN_PHU_TEMPLATE.headerLeftRatio - TRAN_PHU_TEMPLATE.marginsPt.left;
  const leftWidth = toCanvasPoint(leftWidthPt);
  const rightXPt = PAGE_WIDTH * TRAN_PHU_TEMPLATE.headerLeftRatio;
  const rightX = toCanvasPoint(rightXPt);
  const rightWidth = toCanvasPoint(PAGE_WIDTH - rightXPt - TRAN_PHU_TEMPLATE.marginsPt.right);

  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.header, true);
  fitHeaderText(page.context, 'SỞ GIÁO DỤC VÀ ĐÀO TẠO HÀ NỘI', leftWidth - toCanvasPoint(8), TRAN_PHU_TEMPLATE.fonts.header, true);
  page.context.textAlign = 'center';
  page.context.fillText('SỞ GIÁO DỤC VÀ ĐÀO TẠO HÀ NỘI', toCanvasPoint(42) + leftWidth / 2, y);
  y += toCanvasPoint(16);
  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.header, true);
  fitHeaderText(page.context, 'TRƯỜNG THPT TRẦN PHÚ – HOÀN KIẾM', leftWidth - toCanvasPoint(8), TRAN_PHU_TEMPLATE.fonts.header, true);
  page.context.fillText('TRƯỜNG THPT TRẦN PHÚ – HOÀN KIẾM', toCanvasPoint(42) + leftWidth / 2, y);
  page.context.beginPath();
  page.context.moveTo(toCanvasPoint(42) + toCanvasPoint(29), y + toCanvasPoint(14));
  page.context.lineTo(toCanvasPoint(42) + leftWidth - toCanvasPoint(29), y + toCanvasPoint(14));
  page.context.strokeStyle = '#000000';
  page.context.lineWidth = Math.max(1, toCanvasPoint(0.35));
  page.context.stroke();
  y += toCanvasPoint(18);

  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.header, false, true);
  page.context.fillText('(Đề có ... trang)', toCanvasPoint(42) + leftWidth / 2, y);

  let rightY = toCanvasPoint(TRAN_PHU_TEMPLATE.marginsPt.top);
  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.examTitle, true);
  fitHeaderText(page.context, examTitle.toUpperCase(), rightWidth - toCanvasPoint(8), TRAN_PHU_TEMPLATE.fonts.examTitle, true);
  page.context.textAlign = 'center';
  page.context.fillText(examTitle.toUpperCase(), rightX + rightWidth / 2, rightY);
  rightY += toCanvasPoint(17);
  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.header, true);
  fitHeaderText(page.context, `NĂM HỌC ${academicYear}`, rightWidth - toCanvasPoint(8), TRAN_PHU_TEMPLATE.fonts.header, true);
  page.context.fillText(`NĂM HỌC ${academicYear}`, rightX + rightWidth / 2, rightY);
  rightY += toCanvasPoint(16);
  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.header, true);
  fitHeaderText(page.context, `MÔN: ${subject} – ${grade}`, rightWidth - toCanvasPoint(8), TRAN_PHU_TEMPLATE.fonts.header, true);
  page.context.fillText(`MÔN: ${subject} – ${grade}`, rightX + rightWidth / 2, rightY);
  rightY += toCanvasPoint(16);
  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.header, false);
  fitHeaderText(page.context, `Thời gian: ${duration} phút (không kể thời gian phát đề)`, rightWidth - toCanvasPoint(8), TRAN_PHU_TEMPLATE.fonts.header, false);
  page.context.fillText(`Thời gian: ${duration} phút (không kể thời gian phát đề)`, rightX + rightWidth / 2, rightY);
  y = Math.max(y, rightY) + toCanvasPoint(26);

  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.studentInfo, false);
  page.context.textAlign = 'left';
  page.context.fillText('Họ và tên: ................................................', toCanvasPoint(42), y);
  page.context.fillText('Số báo danh: ................', toCanvasPoint(260), y);
  setFont(page.context, TRAN_PHU_TEMPLATE.fonts.studentInfo, true);
  page.context.fillText(`Mã đề: ${code}`, toCanvasPoint(430), y);
  y += toCanvasPoint(24);

  let currentSection = null;
  let sectionQuestionCount = 0;
  const context = () => page.context;
  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index];
    const text = normalizeText(question?.question)
      .replace(/^(?:\s*<p[^>]*>)+/i, '')
      .replace(/^Câu\s+\d+\s*[:.]?\s*/i, '')
      .replace(/<\/p>$/i, '');
    if (!text) continue;
    const sectionTitle = normalizeSectionHeading(question?.sectionTitle);
    const sectionDescription = normalizeText(question?.sectionDescription);
    let sectionHeadingLines = [];
    let sectionHeadingHeight = 0;
    if (sectionTitle  && sectionTitle !== currentSection) {
      currentSection = sectionTitle;
      sectionQuestionCount = 0;
      const headingText = sectionTitle.match(/^(PHẦN\s+[IVX]+\.)(.*)$/iu);
      const headerTokens = headingText
        ? [
          { type: 'text', text: `${headingText[1]} `, bold: true },
          ...parseInlineTokens(headingText[2].trim(), { bold: true }),
          ...(sectionDescription
            ? [{ type: 'text', text: ' ' }, ...parseInlineTokens(sectionDescription, { italic: true })]
            : []),
        ]
        : [
          ...parseInlineTokens(sectionTitle, { bold: true }),
          ...parseInlineTokens(sectionDescription ? ` ${sectionDescription}` : '', { italic: true }),
        ];
      const preparedHeading = await prepareInlineTokens(headerTokens, context(), TRAN_PHU_TEMPLATE.fonts.body);
      sectionHeadingLines = wrapInlineTokens(preparedHeading, toCanvasPoint(PAGE_WIDTH - 84));
      sectionHeadingHeight = sectionHeadingLines.length
        * toCanvasPoint(TRAN_PHU_TEMPLATE.fonts.body * TRAN_PHU_TEMPLATE.lineHeightFactor)
        + toCanvasPoint(3);
    }
    sectionQuestionCount += 1;
    const questionNumber = sectionTitle ? sectionQuestionCount : index + 1;
    const numberText = `Câu ${questionNumber}.`;
    const questionRows = [];
    for (const [paragraphIndex, paragraph] of text.split('\n').entries()) {
      if (!paragraph.trim()) continue;
      const subpart = paragraph.match(/^\s*([a-d]\))\s*/i);
      const paragraphText = subpart ? paragraph.slice(subpart[0].length) : paragraph;
      const paragraphTokens = await prepareInlineTokens(
        parseInlineTokens(paragraphText),
        context(),
        TRAN_PHU_TEMPLATE.fonts.body,
      );
      const prefixTokens = paragraphIndex === 0
        ? await prepareInlineTokens(parseInlineTokens(numberText, { bold: true }), context(), TRAN_PHU_TEMPLATE.fonts.body)
        : subpart
          ? await prepareInlineTokens(parseInlineTokens(`${subpart[1]} `, { bold: true }), context(), TRAN_PHU_TEMPLATE.fonts.body)
          : [];
      const indent = prefixTokens.reduce((sum, token) => sum + token.width, 0) + (prefixTokens.length ? toCanvasPoint(5) : 0);
      questionRows.push({
        prefixTokens,
        lines: wrapInlineTokens(paragraphTokens, toCanvasPoint(PAGE_WIDTH - 84), indent),
      });
    }
    const questionLineHeight = toCanvasPoint(TRAN_PHU_TEMPLATE.fonts.body * TRAN_PHU_TEMPLATE.lineHeightFactor);
    const questionHeight = questionRows.reduce((total, row) => total + row.lines.length * questionLineHeight, 0);

    let image = null;
    let imageWidth = 0;
    let imageHeight = 0;
    if (typeof question?.imageDataUrl === 'string') {
      try {
        image = await loadImage(question.imageDataUrl);
        const maxWidth = toCanvasPoint(PAGE_WIDTH - 84);
        const maxHeight = toCanvasPoint(160);
        const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
        imageWidth = Math.round(image.width * scale);
        imageHeight = Math.round(image.height * scale);
      } catch {
        image = null;
      }
    }

    const options = Array.isArray(question?.options) ? question.options.filter((option) => normalizeText(option)) : [];
    const optionRows = [];
    let optionsCanFitAcross = options.length > 0  && normalizeText(question?.type) !== 'true-false';
    const optionColumnCount = Math.min(4, Math.max(1, options.length));
    const optionColumnGap = toCanvasPoint(10);
    const optionColumnWidth = toCanvasPoint(
      (PAGE_WIDTH - 84 - (optionColumnCount - 1) * 10) / optionColumnCount,
    );
    for (let optionIndex = 0; optionIndex < options.length; optionIndex += 1) {
      const optionLabel = normalizeText(question?.type) === 'true-false'
        ? `${String.fromCharCode(97 + optionIndex)})`
        : `${String.fromCharCode(65 + optionIndex)}.`;
      const labelTokens = await prepareInlineTokens(parseInlineTokens(optionLabel, { bold: true }), context(), TRAN_PHU_TEMPLATE.fonts.option);
      const valueTokens = await prepareInlineTokens(parseInlineTokens(options[optionIndex]), context(), TRAN_PHU_TEMPLATE.fonts.option);
      const labelWidth = labelTokens.reduce((sum, token) => sum + token.width, 0) + toCanvasPoint(4);
      const itemLines = wrapInlineTokens(valueTokens, normalizeText(question?.type) === 'true-false'
        ? toCanvasPoint(PAGE_WIDTH - 84) - labelWidth
        : optionColumnWidth - labelWidth);
      if (normalizeText(question?.type) === 'true-false'  && itemLines[0]) itemLines[0].indent = labelWidth;
      if (itemLines.length > 1 || valueTokens.some((token) => token.width > optionColumnWidth - labelWidth)) {
        optionsCanFitAcross = false;
      }
      optionRows.push({ labelTokens, valueTokens, lines: itemLines, labelWidth });
    }

    let optionHeight = 0;
    const optionLineHeight = toCanvasPoint(TRAN_PHU_TEMPLATE.fonts.option * TRAN_PHU_TEMPLATE.lineHeightFactor);
    if (optionsCanFitAcross) optionHeight = optionLineHeight * Math.ceil(options.length / 4);
    else {
      optionHeight = 0;
      for (const row of optionRows) {
        row.lines = wrapInlineTokens(row.valueTokens, toCanvasPoint(PAGE_WIDTH - 84) - row.labelWidth);
        row.lines[0].indent = row.labelWidth;
        optionHeight += Math.max(1, row.lines.length) * optionLineHeight;
      }
    }

    const imageSpace = image ? imageHeight + toCanvasPoint(10) : 0;
    ensureSpace(questionHeight + imageSpace + optionHeight + sectionHeadingHeight + toCanvasPoint(18));

    if (sectionHeadingLines.length) {
      setFont(context(), TRAN_PHU_TEMPLATE.fonts.body, false);
      sectionHeadingLines.forEach((line) => {
        drawInlineLine(context(), line, toCanvasPoint(42), y, TRAN_PHU_TEMPLATE.fonts.body);
        y += toCanvasPoint(TRAN_PHU_TEMPLATE.fonts.body * TRAN_PHU_TEMPLATE.lineHeightFactor);
      });
      y += toCanvasPoint(3);
    }

    setFont(context(), TRAN_PHU_TEMPLATE.fonts.body, false);
    for (const row of questionRows) {
      for (let lineIndex = 0; lineIndex < row.lines.length; lineIndex += 1) {
        const line = row.lines[lineIndex];
        if (lineIndex === 0  && row.prefixTokens.length) {
          drawInlineLine(context(), { tokens: row.prefixTokens, indent: 0 }, toCanvasPoint(42), y, TRAN_PHU_TEMPLATE.fonts.body);
        }
        drawInlineLine(context(), line, toCanvasPoint(42), y, TRAN_PHU_TEMPLATE.fonts.body);
        y += questionLineHeight;
      }
    }
    y += toCanvasPoint(4);

    if (image) {
      context().drawImage(image, toCanvasPoint(42), y, imageWidth, imageHeight);
      y += imageHeight + toCanvasPoint(8);
    }

    if (optionsCanFitAcross) {
      const columns = Math.min(4, options.length);
      const colWidth = toCanvasPoint((PAGE_WIDTH - 84 - (columns - 1) * 10) / columns);
      optionRows.forEach((row, optionIndex) => {
        const column = optionIndex % columns;
        const rowIndex = Math.floor(optionIndex / columns);
        const optionY = y + rowIndex * optionLineHeight;
        const x = toCanvasPoint(42) + column * (colWidth + optionColumnGap);
        drawInlineLine(context(), { tokens: row.labelTokens, indent: 0 }, x, optionY, TRAN_PHU_TEMPLATE.fonts.option);
        drawInlineLine(context(), row.lines[0], x + row.labelWidth, optionY, TRAN_PHU_TEMPLATE.fonts.option);
      });
      y += optionHeight;
    } else {
      optionRows.forEach((row) => {
        for (let lineIndex = 0; lineIndex < row.lines.length; lineIndex += 1) {
          if (lineIndex === 0) drawInlineLine(context(), { tokens: row.labelTokens, indent: 0 }, toCanvasPoint(42), y, TRAN_PHU_TEMPLATE.fonts.option);
          const line = normalizeText(question?.type) !== 'true-false'
            ? { ...row.lines[lineIndex], indent: row.labelWidth }
            : row.lines[lineIndex];
          drawInlineLine(context(), line, toCanvasPoint(42), y, TRAN_PHU_TEMPLATE.fonts.option);
          y += optionLineHeight;
        }
      });
    }
    y += toCanvasPoint(9);
  }

  pages.push(page.canvas);
  const totalPages = pages.length;
  for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
    const canvas = pages[pageIndex];
    const context = canvas.getContext('2d');
    if (pageIndex === 0) {
      const leftX = toCanvasPoint(TRAN_PHU_TEMPLATE.marginsPt.left);
      const leftWidth = toCanvasPoint(PAGE_WIDTH * TRAN_PHU_TEMPLATE.headerLeftRatio - TRAN_PHU_TEMPLATE.marginsPt.left);
      const lineY = toCanvasPoint(72);
      context.fillStyle = '#ffffff';
      context.fillRect(leftX, lineY - toCanvasPoint(3), leftWidth, toCanvasPoint(18));
      setFont(context, 11.5, false, true);
      context.textAlign = 'center';
      context.fillText(`(Đề có ${totalPages} trang)`, leftX + leftWidth / 2, lineY);
    }
    drawFooter(context, code, pageIndex + 1, totalPages);
    await embedCanvasPage(pdf, canvas);
  }
  return pdf.save();
}

async function renderDefaultDocument(titleValue, blocks) {
  const title = normalizeText(titleValue) || 'EduFlow';
  const canvasWidth = Math.round(PAGE_WIDTH * CANVAS_SCALE);
  const canvasHeight = Math.round(PAGE_HEIGHT * CANVAS_SCALE);
  const pdf = await PDFDocument.create();
  let page = createCanvasPage();
  let y = 52;
  let pageNumber = 1;

  const addPage = () => {
    if (pageNumber > 1) page = createCanvasPage();
  };
  addPage();
  page.context.fillStyle = '#1d4ed8';
  page.context.font = 'bold 28px sans-serif';
  page.context.fillText(title.slice(0, 180), 42, y);
  y += 46;

  for (const block of blocks) {
    const heading = normalizeText(block?.title);
    const text = normalizeText(block?.text);
    const lines = [];
    if (heading) lines.push({ text: heading, heading: true });
    if (text) {
      for (const line of text.split('\n')) if (line.trim()) lines.push({ text: line.trim(), heading: false });
    }
    for (const line of lines) {
      page.context.font = line.heading ? 'bold 19px sans-serif' : '15px sans-serif';
      const wrapped = wrapText(page.context, line.text, canvasWidth - 84);
      const lineHeight = line.heading ? 24 : 18;
      if (y + wrapped.length * lineHeight > canvasHeight - 60) {
        await embedCanvasPage(pdf, page.canvas);
        pageNumber += 1;
        addPage();
        y = 52;
      }
      page.context.fillStyle = line.heading ? '#1e3a8a' : '#334155';
      for (const wrappedLine of wrapped) {
        page.context.fillText(wrappedLine, 42, y);
        y += lineHeight;
      }
      y += line.heading ? 8 : 4;
    }
  }
  await embedCanvasPage(pdf, page.canvas);
  return pdf.save();
}

async function createPdfExport(body, options = {}) {
  if (!body || typeof body !== 'object') throw serviceError(400, 'PDF_EXPORT_INVALID', 'Dữ liệu xuất PDF không hợp lệ.');
  const title = normalizeText(body.title).slice(0, 180);
  const kind = normalizeText(body.kind);
  if (!title || !['lesson', 'quiz', 'exam'].includes(kind)) {
    throw serviceError(400, 'PDF_EXPORT_INVALID', 'Loại hoặc tiêu đề xuất PDF không hợp lệ.');
  }

  const templateId = options.templateId || 'DEFAULT';
  if (templateId === TRAN_PHU_TEMPLATE_ID  && kind === 'exam') {
    const bytes = Buffer.from(await renderTranPhuExam(body));
    return { bytes, fileName: `${fileNameBase(title)}.pdf`, templateId };
  }

  const blocks = [];
  if (kind === 'quiz' || kind === 'exam') {
    const questions = Array.isArray(body.questions) ? body.questions : [];
    if (questions.length === 0 || questions.length > 500) throw serviceError(400, 'PDF_EXPORT_INVALID', 'Danh sách câu hỏi xuất PDF không hợp lệ.');
    questions.forEach((question, index) => {
      const text = normalizeText(question?.question);
      if (!text) return;
      const lines = [`Câu ${index + 1}: ${text}`];
      const options = Array.isArray(question?.options) ? question.options : [];
      options.forEach((option, optionIndex) => {
        const value = normalizeText(option);
        if (value) lines.push(`${String.fromCharCode(65 + optionIndex)}. ${value}`);
      });
      const answer = normalizeText(question?.answer);
      if (answer) lines.push(`Đáp án: ${answer}`);
      const explanation = normalizeText(question?.explanation);
      if (explanation) lines.push(`Giải thích: ${explanation}`);
      blocks.push({ title: `Câu ${index + 1}`, text: lines.join('\n'), ...(typeof question?.imageDataUrl === 'string' ? { imageDataUrl: question.imageDataUrl } : {}) });
    });
  } else {
    const sections = Array.isArray(body.sections) ? body.sections : [];
    if (sections.length === 0) throw serviceError(400, 'PDF_EXPORT_INVALID', 'Nội dung giáo án không hợp lệ.');
    sections.forEach((section) => blocks.push({ title: normalizeText(section?.title).slice(0, 200), text: normalizeText(section?.text).slice(0, 50000) }));
  }
  if (!blocks.length) throw serviceError(400, 'PDF_EXPORT_EMPTY', 'Không có nội dung để xuất PDF.');
  const bytes = Buffer.from(await renderDefaultDocument(title, blocks));
  return { bytes, fileName: `${fileNameBase(title)}.pdf`, templateId };
}

function fileNameBase(title) {
  return normalizeText(title).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'eduflow';
}

module.exports = {
  createPdfExport,
  resolvePdfTemplateId,
  isTranPhuSchoolName,
  TRAN_PHU_TEMPLATE,
  TRAN_PHU_TEMPLATE_ID,
};
