const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { PDFDocument } = require('pdf-lib');

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 42;
const CANVAS_SCALE = 1.25;

function serviceError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function normalizeText(value) {
  return typeof value === 'string' ? value.replace(/\r/g, '').trim() : '';
}

function wrapText(context, text, maxWidth) {
  const source = normalizeText(text);
  if (!source) return [''];
  const words = source.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      if (context.measureText(word).width <= maxWidth) {
        line = word;
      } else {
        let segment = '';
        for (const character of word) {
          const next = segment + character;
          if (segment && context.measureText(next).width > maxWidth) {
            lines.push(segment);
            segment = character;
          } else {
            segment = next;
          }
        }
        line = segment;
      }
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

async function renderDocument(titleValue, blocks) {
  const title = normalizeText(titleValue) || 'EduFlow';
  const canvasWidth = Math.round(PAGE_WIDTH * CANVAS_SCALE);
  const canvasHeight = Math.round(PAGE_HEIGHT * CANVAS_SCALE);
  const pdf = await PDFDocument.create();
  let canvas = createCanvas(canvasWidth, canvasHeight);
  let context = canvas.getContext('2d');
  let y = 52;
  let pageNumber = 1;

  const setupPage = () => {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvasWidth, canvasHeight);
    context.fillStyle = '#0f172a';
    context.textBaseline = 'top';
  };

  const addPage = () => {
    if (pageNumber > 1) {
      canvas = createCanvas(canvasWidth, canvasHeight);
      context = canvas.getContext('2d');
    }
    setupPage();
    y = 52;
  };

  addPage();
  context.fillStyle = '#1d4ed8';
  context.font = 'bold 22px sans-serif';
  context.fillText(title.slice(0, 180), 42, y);
  y += 46;

  for (const block of blocks) {
    const heading = normalizeText(block?.title);
    const text = normalizeText(block?.text);
    const lines = [];
    if (heading) lines.push({ text: heading, heading: true });
    if (text) {
      for (const line of text.split('\n')) {
        if (line.trim()) lines.push({ text: line.trim(), heading: false });
      }
    }
    if (!lines.length && block?.imageDataUrl) lines.push({ text: '', heading: false });

    for (const line of lines) {
      context.font = line.heading ? 'bold 15px sans-serif' : '12px sans-serif';
      const wrapped = wrapText(context, line.text, canvasWidth - 84);
      const lineHeight = line.heading ? 24 : 18;
      if (y + wrapped.length * lineHeight > canvasHeight - 60) {
        await embedCurrentPage(pdf, canvas);
        pageNumber += 1;
        addPage();
        context.font = 'bold 22px sans-serif';
        context.fillStyle = '#1d4ed8';
        context.fillText(title.slice(0, 180), 42, y);
        y += 46;
      }
      context.fillStyle = line.heading ? '#1e3a8a' : '#334155';
      context.font = line.heading ? 'bold 15px sans-serif' : '12px sans-serif';
      for (const wrappedLine of wrapped) {
        context.fillText(wrappedLine, 42, y);
        y += lineHeight;
      }
      y += line.heading ? 8 : 4;
    }

    if (typeof block?.imageDataUrl === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/i.test(block.imageDataUrl)) {
      try {
        const image = await loadImage(block.imageDataUrl);
        if (image) {
          const maxHeight = 180;
          const maxWidth = canvasWidth - 84;
          const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          if (y + height > canvasHeight - 60) {
            await embedCurrentPage(pdf, canvas);
            pageNumber += 1;
            addPage();
          }
          context.drawImage(image, 42, y, width, height);
          y += height + 14;
        }
      } catch {
        // Continue without an illustration when a data URL is invalid.
      }
    }
  }

  await embedCurrentPage(pdf, canvas);
  return pdf.save();
}

async function embedCurrentPage(pdf, canvas) {
  const png = await canvas.encode('png');
  const image = await pdf.embedPng(png);
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  page.drawImage(image, {
    x: 0,
    y: 0,
    width: PAGE_WIDTH,
    height: PAGE_HEIGHT,
  });
}

async function createPdfExport(body) {
  if (!body || typeof body !== 'object') {
    throw serviceError(400, 'PDF_EXPORT_INVALID', 'Dữ liệu xuất PDF không hợp lệ.');
  }
  const title = normalizeText(body.title).slice(0, 180);
  const kind = normalizeText(body.kind);
  if (!title || !['lesson', 'quiz', 'exam'].includes(kind)) {
    throw serviceError(400, 'PDF_EXPORT_INVALID', 'Loại hoặc tiêu đề xuất PDF không hợp lệ.');
  }

  const blocks = [];
  if (kind === 'quiz' || kind === 'exam') {
    const questions = Array.isArray(body.questions) ? body.questions : [];
    if (questions.length === 0 || questions.length > 500) {
      throw serviceError(400, 'PDF_EXPORT_INVALID', 'Danh sách câu hỏi xuất PDF không hợp lệ.');
    }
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
      blocks.push({
        title: `Câu ${index + 1}`,
        text: lines.join('\n'),
        ...(typeof question?.imageDataUrl === 'string'
          ? { imageDataUrl: question.imageDataUrl }
          : {}),
      });
    });
  } else {
    const sections = Array.isArray(body.sections) ? body.sections : [];
    if (sections.length === 0) {
      throw serviceError(400, 'PDF_EXPORT_INVALID', 'Nội dung giáo án không hợp lệ.');
    }
    for (const section of sections) {
      blocks.push({
        title: normalizeText(section?.title).slice(0, 200),
        text: normalizeText(section?.text).slice(0, 50000),
      });
    }
  }

  if (!blocks.length) {
    throw serviceError(400, 'PDF_EXPORT_EMPTY', 'Không có nội dung để xuất PDF.');
  }
  const bytes = Buffer.from(await renderDocument(title, blocks));
  return {
    bytes,
    fileName: `${title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'eduflow'}.pdf`,
  };
}

module.exports = { createPdfExport };
