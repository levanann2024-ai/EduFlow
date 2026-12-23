export interface AssignmentQuestionBlock {
  number: string;
  title: string;
  content: string;
}

export interface ParsedAssignmentContent {
  introduction: string;
  questions: AssignmentQuestionBlock[];
  teacherNote: string;
}

const assignmentAnswersFormat = 'eduflow-assignment-answers-v1';
const formattedMathPattern = /\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/g;
const rawMathNotationPattern = /(?:\\[A-Za-z]+|[A-Za-z0-9)]\s*[_^]\s*(?:\{[^}]+\}|[A-Za-z0-9]+)|\b[A-Z][a-z]?\d+\b)/;
const unicodeMathNotationPattern = /[₀-₉⁰-⁹≤≥≠±×÷√∑πΔΩ⇌→]/u;

export function isAnswerAlreadyNormalized(answer: string): boolean {
  const formattedMath = answer.match(formattedMathPattern);
  const remainingText = answer.replace(formattedMathPattern, ' ');
  if (formattedMath?.length) return !rawMathNotationPattern.test(remainingText);
  return unicodeMathNotationPattern.test(remainingText)  && !rawMathNotationPattern.test(remainingText);
}

export function getAnswersToNormalize(
  answers: readonly string[],
  alreadyNormalizedIndexes: ReadonlySet<number>,
): Array<{ index: number; answer: string }> {
  return answers.flatMap((answer, index) => (
    answer.trim()  && !alreadyNormalizedIndexes.has(index)  && !isAnswerAlreadyNormalized(answer)
      ? [{ index, answer }]
      : []
  ));
}

export function distributeAssignmentPoints(questionCount: number): number[] {
  if (!Number.isInteger(questionCount) || questionCount <= 0) return [];
  const baseCents = Math.floor(1000 / questionCount);
  const remainingCents = 1000 - baseCents * questionCount;
  return Array.from({ length: questionCount }, (_, index) => (
    (baseCents + (index < remainingCents ? 1 : 0)) / 100
  ));
}

export function withAssignmentQuestionPoints(content: string, points: number): string {
  const formattedPoints = Number(points.toFixed(2)).toString();
  return content.replace(
    /\(\s*\d+(?:[.,]\d+)?\s*điểm\s*\)/i,
    `(${formattedPoints} điểm)`,
  );
}

export function parseAssignmentContent(content: string): ParsedAssignmentContent | null {
  const noteMatch = content.match(/(?:^|\n{2,})Lời nhắn của giáo viên:[ \t]*\r?\n([\s\S]*)$/i);
  const teacherNote = noteMatch?.[1].trim() ?? '';
  const withoutNote = noteMatch ? content.slice(0, noteMatch.index).trimEnd() : content;
  const headers = Array.from(withoutNote.matchAll(/^[ \t]*Câu[ \t]*(\d+)[ \t]*(?:[-–—:.)][ \t]*|$)(.*)$/gim));
  if (!headers.length) return null;

  const questions = headers.map((header, index): AssignmentQuestionBlock => {
    const start = header.index ?? 0;
    const end = headers[index + 1]?.index ?? withoutNote.length;
    const block = withoutNote.slice(start, end).trim();
    const firstLineEnd = block.search(/\r?\n/);
    const title = firstLineEnd < 0 ? block : block.slice(0, firstLineEnd).trim();
    const body = firstLineEnd < 0 ? '' : block.slice(firstLineEnd).trim();
    return {
      number: header[1],
      title,
      content: [title, body].filter(Boolean).join('\n\n'),
    };
  });

  return {
    introduction: withoutNote.slice(0, headers[0].index ?? 0).trim(),
    questions,
    teacherNote,
  };
}

export function serializeAssignmentAnswers(answers: string[]): string {
  return JSON.stringify({ format: assignmentAnswersFormat, answers });
}

export function parseAssignmentAnswers(responseText: string, questionCount: number): string[] | null {
  try {
    const value: unknown = JSON.parse(responseText);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const payload = value as { format?: unknown; answers?: unknown };
    if (payload.format !== assignmentAnswersFormat
      || !Array.isArray(payload.answers)
      || payload.answers.length !== questionCount
      || !payload.answers.every((answer) => typeof answer === 'string')) {
      return null;
    }
    return payload.answers;
  } catch {
    return null;
  }
}
