import { authenticatedFetch } from '@/auth/authApi';
import type { LearningResourceRightsInput } from '@/api/schoolApi';

export type LessonDocumentAssistantNode = {
  id: string;
  kind: 'text' | 'formula' | 'title';
  text: string;
  context?: string;
  display?: boolean;
  canChangeDisplay?: boolean;
  bold?: boolean;
  fontSize?: string;
};

export type LessonDocumentAssistantNodeResult = {
  id: string;
  text?: string;
  display?: boolean;
  bold?: boolean;
  fontSize?: string;
  replacements?: Array<{
    from: string;
    latex: string;
    display: boolean;
  }>;
};

export type LessonDocumentAssistantResult = {
  content: string;
};

export type LessonDocumentAssistantNodesResult = {
  items: LessonDocumentAssistantNodeResult[];
  skippedCount: number;
};

async function requestAssistant(
  prompt: string,
  type = 'lesson-document',
  timeoutMs = 45_000,
  sourceRights?: LearningResourceRightsInput,
  resourceId?: string,
  sourceSelection?: string,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await authenticatedFetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type,
        prompt,
        ...(resourceId ? { resourceId, sourceSelection } : { sourceRights }),
      }),
      signal: controller.signal,
    });
    let result: { success?: boolean; data?: string; message?: string };
    try {
      result = await response.json() as typeof result;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error('Yêu cầu AI quá thời gian chờ. Nội dung tài liệu chưa được thay đổi.');
      }
      if (error instanceof SyntaxError) throw new Error('Trợ lý AI trả về dữ liệu không hợp lệ.');
      throw error;
    }
    if (!response.ok || !result.success || !result.data?.trim()) {
      throw new Error(result.message || `Không thể xử lý nội dung bằng trợ lý AI (HTTP ${response.status}).`);
    }
    return result.data.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Yêu cầu AI quá thời gian chờ. Nội dung tài liệu chưa được thay đổi.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function parseAssistantJson(rawResult: string): unknown {
  const jsonResult = rawResult.trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');
  try {
    return JSON.parse(jsonResult);
  } catch {
    const start = jsonResult.indexOf('{');
    if (start >= 0) {
      let depth = 0;
      let inString = false;
      let isEscaped = false;
      for (let index = start; index < jsonResult.length; index += 1) {
        const character = jsonResult[index];
        if (inString) {
          if (isEscaped) isEscaped = false;
          else if (character === '\\') isEscaped = true;
          else if (character === '"') inString = false;
          continue;
        }
        if (character === '"') inString = true;
        else if (character === '{') depth += 1;
        else if (character === '}') {
          depth -= 1;
          if (depth === 0) {
            try {
              return JSON.parse(jsonResult.slice(start, index + 1));
            } catch {
              break;
            }
          }
        }
      }
    }
  }
  throw new Error('Trợ lý AI trả về kết quả không đúng định dạng; nội dung bài chưa được thay đổi.');
}

function formatSimpleMathToken(value: string): string {
  return value.trim()
    .replace(/([A-Za-z])(\d+)\b/g, '$1_{$2}')
    .replace(/\^\s*([A-Za-z0-9]+)/g, '^{$1}')
    .replace(/\boo\b/gi, '\\infty');
}

function getPlainTextMathReplacements(text: string) {
  const replacements: NonNullable<LessonDocumentAssistantNodeResult['replacements']> = [];
  const limitPattern = /\blim\s*\(([^()\n]+)\)\s*=\s*([+-]?(?:\d+(?:\.\d+)?|oo|∞))/giu;
  for (const match of text.matchAll(limitPattern)) {
    const source = match[0];
    const division = /^(.+?)\s*\/\s*(.+)$/.exec(match[1]);
    const expression = division
      ? `\\frac{${formatSimpleMathToken(division[1])}}{${formatSimpleMathToken(division[2])}}`
      : formatSimpleMathToken(match[1]);
    const context = text.slice((match.index ?? 0) + source.length, (match.index ?? 0) + source.length + 80);
    const limit = /n\s+tiến\s+ra\s+dương\s+vô\s+cực|n\s*->\s*\+?oo/i.test(context)
      || /\bn\b/i.test(match[1])
      ? '\\lim_{n\\to+\\infty}'
      : '\\lim';
    const result = formatSimpleMathToken(match[2]);
    replacements.push({
      from: source,
      latex: `${limit}\\left(${expression}\\right)=${result}`,
      display: text.trim().replace(/[.,;:]\s*$/, '') === source,
    });
  }

  const geometricSumPattern = /\bS\s*=\s*u\s*(\d+)\s*\/\s*\(([^()\n]+)\)/gu;
  for (const match of text.matchAll(geometricSumPattern)) {
    replacements.push({
      from: match[0],
      latex: `S=\\frac{u_{${match[1]}}}{${formatSimpleMathToken(match[2])}}`,
      display: text.trim().replace(/[.,;:]\s*$/, '') === match[0],
    });
  }
  return replacements;
}

export async function runLessonDocumentAssistant(
  content: string,
  timeoutMs = 45_000,
  sourceRights?: LearningResourceRightsInput,
  resourceId?: string,
): Promise<LessonDocumentAssistantResult> {
  if (!content.trim()) throw new Error('Chưa có nội dung để xử lý.');
  if (!resourceId  && !sourceRights?.aiProcessingAllowed) {
    throw new Error('Tài liệu chưa được cho phép xử lý AI.');
  }

  const instructions = [
    'Bạn là chuyên gia xử lý tài liệu toán học.',
    'Hãy chuyển đổi các biểu thức toán học trong văn bản đầu vào thành cú pháp LaTeX chuẩn, phù hợp để render bằng KaTeX.',
    'Nhận diện cả biểu thức viết bằng văn bản thông thường như lim(x -> x0+), căn(x^2), sqrt(x^2), phân số, tổng, tích và lũy thừa.',
    'Giữ nguyên văn bản tiếng Việt và cách diễn đạt ban đầu.',
    'Không viết lại, tóm tắt hoặc giải thích nội dung.',
    'Không thay đổi ý nghĩa toán học; chỉ bọc biểu thức toán học bằng cú pháp LaTeX phù hợp.',
    'Giữ nguyên cấu trúc đoạn văn, danh sách, tiêu đề, xuống dòng và thứ tự.',
    'Nếu không chắc chắn một đoạn có phải biểu thức toán học hay không, giữ nguyên.',
    'Trả về duy nhất nội dung đã xử lý trong trường content của JSON theo định dạng API; không Markdown code fence, không lời dẫn.',
  ];
  const rawResult = await requestAssistant([
    ...instructions,
    ...(!resourceId ? [JSON.stringify({ content })] : []),
  ].join('\n\n'), 'lesson-document', timeoutMs, sourceRights, resourceId, content);
  const parsed = parseAssistantJson(rawResult);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Trợ lý AI trả về nội dung không hợp lệ; bài chưa được thay đổi.');
  }
  const candidate = parsed as Record<string, unknown>;
  if (typeof candidate.content !== 'string'
    || !candidate.content.trim()
    || candidate.content.length > Math.max(1000, content.length * 8)) {
    throw new Error('Trợ lý AI trả về nội dung không an toàn; bài chưa được thay đổi.');
  }

  return {
    content: candidate.content.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim(),
  };
}

export async function runLessonDocumentAssistantOnNodes(
  nodes: LessonDocumentAssistantNode[],
  sourceRights?: LearningResourceRightsInput,
  resourceId?: string,
): Promise<LessonDocumentAssistantNodesResult> {
  if (nodes.length === 0) throw new Error('Chưa có nội dung phù hợp để xử lý.');
  if (!resourceId  && !sourceRights?.aiProcessingAllowed) {
    throw new Error('Tài liệu chưa được cho phép xử lý AI.');
  }

  const items: LessonDocumentAssistantNodeResult[] = [];
  let skippedCount = 0;
  const batchSize = 8;
  for (let offset = 0; offset < nodes.length; offset += batchSize) {
    const batch = nodes.slice(offset, offset + batchSize);
    const instructions = [
      'Chỉ định dạng tiêu đề và công thức; giữ nguyên toàn bộ chữ, ý nghĩa, văn xuôi, dữ liệu và thứ tự.',
      'text: chỉ trả replacements có from (đoạn công thức gốc chính xác), latex (không delimiter), display (true chỉ khi công thức đứng riêng). Không chọn biến đơn lẻ hoặc đoạn chồng lấn.',
      'Công thức đang viết dạng văn bản thường, như "lim (1 / n) = 0" hoặc "S = u1 / (1 - q)", vẫn phải chuyển sang LaTeX; không bỏ qua chỉ vì nội dung đã đọc được. from phải khớp nguyên văn đoạn công thức.',
      'Với mỗi node text có công thức rõ ràng, trả về replacements cho node đó; không bỏ qua công thức nào trong phạm vi đã chọn.',
      'formula: trả text LaTeX và display, không đổi ý nghĩa.',
      'title: giữ nguyên text, trả bold=true; chỉ trả fontSize (18px, 20px, 24px, 28px hoặc 32px) nếu tiêu đề cần phóng to so với cỡ hiện tại.',
      'Chỉ trả item cần đổi; có thể bỏ qua id không đổi. Trả duy nhất JSON {"items":[...]}.',
    ];
    const prompt = [
      ...instructions,
      ...(!resourceId ? [JSON.stringify(batch)] : []),
    ].join('\n\n');
    const parsed = parseAssistantJson(await requestAssistant(
      prompt,
      'lesson-document-nodes',
      45_000,
      sourceRights,
      resourceId,
      JSON.stringify(batch),
    ));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Trợ lý AI trả về danh sách không hợp lệ; nội dung bài chưa được thay đổi.');
    }
    const candidate = parsed as Record<string, unknown>;
    if (!Array.isArray(candidate.items)) {
      throw new Error('Trợ lý AI trả về danh sách không hợp lệ; nội dung bài chưa được thay đổi.');
    }

    const expectedById = new Map(batch.map((node) => [node.id, node]));
    for (const item of candidate.items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error('Trợ lý AI trả về mục không hợp lệ; nội dung bài chưa được thay đổi.');
      }
      const result = item as Record<string, unknown>;
      if (typeof result.id !== 'string'
        || !expectedById.has(result.id)) {
        throw new Error('Trợ lý AI trả về danh sách không khớp; nội dung bài chưa được thay đổi.');
      }
      const original = expectedById.get(result.id);
      if (!original) {
        throw new Error('Trợ lý AI trả về danh sách không khớp; nội dung bài chưa được thay đổi.');
      }
      expectedById.delete(result.id);
      if (original.kind === 'formula') {
        if (typeof result.text !== 'string'
          || !result.text.trim()
          || result.text.length > Math.max(1000, original.text.length * 8)
          || typeof result.display !== 'boolean'
          || result.bold !== undefined
          || result.fontSize !== undefined
          || result.replacements !== undefined
          || (original.canChangeDisplay === false  && result.display !== original.display)) {
          skippedCount += 1;
          continue;
        }
        if (result.text.trim() !== original.text.trim() || result.display !== original.display) {
          items.push({ id: result.id, text: result.text, display: result.display });
        }
      } else if (original.kind === 'text') {
        if (result.text !== undefined
          || result.display !== undefined
          || result.bold !== undefined
          || result.fontSize !== undefined
          || !Array.isArray(result.replacements)) {
          skippedCount += 1;
          continue;
        }
        const replacements: NonNullable<LessonDocumentAssistantNodeResult['replacements']> = [];
        for (const replacement of result.replacements) {
          if (!replacement || typeof replacement !== 'object'
            || typeof replacement.from !== 'string'
            || replacement.from.trim().length < 2
            || !original.text.includes(replacement.from)
            || typeof replacement.latex !== 'string'
            || !replacement.latex.trim()
            || replacement.latex.length > 500
            || /[\r\n]/.test(replacement.latex)
            || typeof replacement.display !== 'boolean') {
            skippedCount += 1;
            continue;
          }
          replacements.push({
            from: replacement.from,
            latex: replacement.latex.trim(),
            display: replacement.display,
          });
        }
        if (replacements.length > 0) items.push({ id: result.id, replacements });
      } else {
        const allowedFontSizes = new Set(['18px', '20px', '24px', '28px', '32px']);
        const currentFontSize = original.fontSize ?? '16px';
        const toPixels = (fontSize: string) => {
          const value = Number.parseFloat(fontSize);
          if (!Number.isFinite(value)) return Number.NaN;
          if (fontSize.endsWith('rem') || fontSize.endsWith('em')) return value * 16;
          if (fontSize.endsWith('px')) return value;
          return Number.NaN;
        };
        const requestedFontSize = typeof result.fontSize === 'string' ? result.fontSize : undefined;
        const fontSizeIsValid = Boolean(requestedFontSize
           && allowedFontSizes.has(requestedFontSize)
           && toPixels(requestedFontSize) >= toPixels(currentFontSize));
        if ((result.text !== undefined  && result.text !== original.text)
          || (result.bold !== undefined  && result.bold !== true)
          || (result.fontSize !== undefined  && !fontSizeIsValid)) {
          skippedCount += 1;
        }
        const fontSize = fontSizeIsValid
           && requestedFontSize
           && toPixels(requestedFontSize) > toPixels(currentFontSize)
          ? requestedFontSize
          : undefined;
        if (fontSize) items.push({ id: result.id, bold: true, fontSize });
      }
    }
  }

  const returnedIds = new Set(items.map((item) => item.id));
  for (const node of nodes) {
    if (node.kind !== 'text' || returnedIds.has(node.id)) continue;
    const replacements = getPlainTextMathReplacements(node.text);
    if (replacements.length > 0) items.push({ id: node.id, replacements });
  }

  return { items, skippedCount };
}
