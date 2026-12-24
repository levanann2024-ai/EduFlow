const text = (value) => typeof value === 'string' ? value.replace(/\r/g, '').trim() : '';

const readingMarker = /(?:đọc\s+(?:đoạn\s+)?(?:trích|văn\s+bản|hiểu|đoạn\s+văn)|đoạn\s+(?:trích|văn|thơ)|ngữ\s+liệu|read\s+the\s+(?:following\s+)?(?:passage|text|extract)|read\s+the\s+following|reading\s+(?:passage|text))/iu;
const questionMarker = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:(?:câu\s+hỏi|câu|question)\s*\d+\s*[.:)]?\s*|(?:a|b|c|d)\s*[.)]\s*)/iu;
const promptMarker = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:xác\s+định|hãy|cho\s+biết|theo\s+(?:đoạn|bài|văn|em)|nêu|chỉ\s+ra|tìm|phân\s+tích|giải\s+thích|trình\s+bày|dựa\s+(?:vào|trên)|câu\s+hỏi|what|which|who|why|how|where|when|choose|complete|decide|answer|according\s+to|the\s+author|the\s+writer)\b/i;

function normalizeSubject(subject) {
  return text(subject).normalize('NFD').replace(/[\u0300-\u036f]/gu, '').replace(/đ/giu, 'd').toLowerCase();
}

export function isReadingSubject(subject) {
  const normalized = normalizeSubject(subject);
  return /(?:van|english|anh|literature|reading|tieng anh|ngu van)/iu.test(normalized);
}

export function getExamQuestionDisplay(value) {
  const original = text(value);
  const match = original.match(/^\s*Phần\s+([IVX\d]+)\s*[:.)-]\s*([^-\n]+?)\s*[-–]\s*Câu\s+\d+\s*(?:\(([^)]*)\))?\s*[:.)-]?\s*(?:((?:Viết\s+đoạn\s+văn|Viết\s+bài\s+văn))\s*[:.)-]?\s*)?/iu);
  if (!match) return { question: original, section: '', level: '' };
  return {
    question: original.slice(match[0].length).trim(),
    section: `PHẦN ${match[1].toUpperCase()}: ${match[2].trim()}`,
    level: match[3]?.trim() || match[4]?.trim() || '',
  };
}

function stripQuestionPrefix(value) {
  return value.replace(/^\s*(?:phần\s+[IVX\d]+\s*[:.)-]\s*)?(?:đọc\s+hiểu\s*[-–:]\s*)?câu\s+\d+\s*(?:\([^)]*\))?\s*[:.)-]?\s*/iu, '');
}

export function splitExamPassage(question, subject = '', explicitPassage = '') {
  const original = text(question);
  if (explicitPassage) return { question: original, passage: text(explicitPassage) };
  if (!original || !isReadingSubject(subject)) return { question: original, passage: '' };
  const withoutPrefix = stripQuestionPrefix(getExamQuestionDisplay(original).question);
  const lines = withoutPrefix.split(/\n+/u);
  const markerIndex = lines.findIndex((line) => readingMarker.test(line) && /(?:đọc|read|passage|đoạn|ngữ liệu)/iu.test(line));
  if (markerIndex < 0) return { question: original, passage: '' };
  const marker = lines[markerIndex];
  const remaining = lines.slice(markerIndex + 1);
  if (!remaining.length) return { question: original, passage: '' };
  let promptIndex = remaining.findIndex((line, index) => index > 0 && promptMarker.test(line) && /[?:.]$|(?:^|\s)(?:nào|gì|bao nhiêu|phần nào|đúng|sai)\b/iu.test(line));
  if (promptIndex < 0) promptIndex = remaining.findIndex((line, index) => index > 0 && questionMarker.test(line));
  if (promptIndex < 0) promptIndex = remaining.findIndex((line, index) => index > 0 && /[?:.]$/.test(line.trim()) && promptMarker.test(line));
  if (promptIndex < 0) return { question: original, passage: '' };
  const passageLines = remaining.slice(0, promptIndex);
  if (passageLines.length < 2 && passageLines.join(' ').length < 50) return { question: original, passage: '' };
  const prompt = remaining.slice(promptIndex).join('\n').trim();
  if (!prompt) return { question: original, passage: '' };
  const title = marker.replace(/^\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:đọc\s+(?:đoạn\s+)?trích|đọc\s+văn\s+bản|read\s+the\s+(?:following\s+)?(?:passage|text|extract))\s*(?:sau|below)?\s*[:.]?\s*(?:\*\*|__)?/iu, '').trim();
  const hasInstructionOnly = /^(?:và\s+thực\s+hiện|và\s+trả\s+lời|sau\s+và|and\s+(?:answer|complete)|below\s+and)/iu.test(title);
  const passage = [hasInstructionOnly ? '' : title, ...passageLines].filter(Boolean).join('\n');
  return { question: prompt, passage };
}
