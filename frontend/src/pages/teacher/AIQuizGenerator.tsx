import { useEffect, useState, type FormEvent } from 'react';
import { Wand2, Copy, Check, RefreshCw, Download, ChevronDown, ChevronRight, BookOpen, GraduationCap, Layers, Target, Lightbulb, Plus, Trash2, FileText } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { rehypeInlineMathLayout } from '@/utils/rehypeInlineMathLayout';
import type { QuizQuestion } from '@/types';
import { authenticatedFetch } from '@/auth/authApi';
import { MathAnswerEditor } from '@/components/MathAnswerEditor';
import { MathText as SharedMathText } from '@/components/MathText';
import { getAISubjectExamples } from './aiSubjectExamples';
import { containsUndefinedPlaceholder, normalizeGeneratedQuestionText } from '@/utils/generatedQuestionText';
import { getExamQuestionDisplay, splitExamPassage } from '../../../../shared/examPassage.mjs';
import { getGenerateImagesSetting } from './assessmentDraftSettings';
import { getDefaultExamDurationMinutes } from '../../../../shared/examDuration.mjs';
import { downloadEduFlowPdf } from '@/api/schoolApi';
import '../../components/LessonEditorContent.css';

interface GeneratedQuestionSet {
  id?: string;
  title?: string;
  topic: string;
  subject: string;
  grade: string;
  questions: QuizQuestion[];
  durationMinutes?: number | null;
  structureSummary?: string[];
  sectionPoints?: Record<GeneratedQuestionType, number>;
  writtenSection?: string;
  sections?: Array<{ id: string; title: string; description: string; questionIds: string[]; questionType?: QuizQuestion['type'] }>;
  sourceReferences?: SourceReference[];
  generation?: QuestionGenerationResult;
}

interface SourceReference {
  title: string;
  url: string;
}

export interface QuestionGenerationResult {
  runId: string;
  attemptId: string;
  manifestHash?: string;
  sourceStatus?: 'grounded' | 'no_grounded_sources' | 'not_requested';
  outputs: Array<{
    outputId: string;
    outputKey: string;
    questionId: string;
    revisionId: string;
  }>;
}

interface QuestionGenerationRequest {
  idempotencyKey: string;
  attemptIdempotencyKey: string;
  imageAttemptIdempotencyKey: string;
}

type PracticeFormat = 'free' | 'multiple-choice' | 'true-false' | 'short-answer' | 'essay';
type AssessmentType = 'practice' | 'official';
type VietnameseWritingFormat = 'paragraph-and-essay' | 'essay-only';
type VietnameseReadingField = 'title' | 'author' | 'source' | 'origin' | 'position';
type VietnameseReadingDetails = Record<VietnameseReadingField, string>;
type VietnameseReadingMode = 'details' | 'full-text';
type GeneratedQuestionType = NonNullable<QuizQuestion['type']>;

const vietnameseReadingFields: { key: VietnameseReadingField; label: string; placeholder: string }[] = [
  { key: 'title', label: 'Nhan đề văn bản', placeholder: 'Tên tác phẩm hoặc văn bản' },
  { key: 'author', label: 'Tác giả', placeholder: 'Tên nhà văn, nhà thơ nếu có' },
  { key: 'source', label: 'Nguồn trích dẫn', placeholder: 'Tên sách, tuyển tập, tài liệu' },
  { key: 'origin', label: 'Xuất xứ', placeholder: 'Trích từ tác phẩm nào, phần nào' },
  { key: 'position', label: 'Vị trí đoạn trích', placeholder: 'Chương, phần, trang nếu có' },
];

const emptyVietnameseReadingDetails: VietnameseReadingDetails = {
  title: '',
  author: '',
  source: '',
  origin: '',
  position: '',
};
const defaultVietnameseCounts = { recognition: 2, comprehension: 2, application: 1 };
const defaultGeneralCounts = { multipleChoice: 12, trueFalse: 2, shortAnswer: 4, essay: 6 };
const defaultEnglishCounts = { multipleChoice: 40, trueFalse: 0, shortAnswer: 0, essay: 0 };
const defaultGeneralSectionPoints: Record<GeneratedQuestionType, number> = {
  'multiple-choice': 3,
  'true-false': 2,
  'short-answer': 2,
  essay: 3,
};
const defaultEnglishSectionPoints: Record<GeneratedQuestionType, number> = {
  'multiple-choice': 10,
  'true-false': 0,
  'short-answer': 0,
  essay: 0,
};

function getDefaultGeneralCounts(subject: string) {
  return subject === 'Tiếng Anh' ? defaultEnglishCounts : defaultGeneralCounts;
}

function getDefaultSectionPoints(subject: string) {
  return subject === 'Tiếng Anh' ? defaultEnglishSectionPoints : defaultGeneralSectionPoints;
}

function normalizeVietnameseReadingDetails(value: unknown): VietnameseReadingDetails {
  const source = value  && typeof value === 'object'  && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return vietnameseReadingFields.reduce((details, { key }) => ({
    ...details,
    [key]: typeof source[key] === 'string' ? source[key] : '',
  }), { ...emptyVietnameseReadingDetails });
}

async function compressQuestionIllustration(illustration: NonNullable<QuizQuestion['illustration']>) {
  const source = await fetch(illustration.dataUrl);
  if (!source.ok) throw new Error('Không thể đọc ảnh minh họa do AI tạo.');
  const image = await createImageBitmap(await source.blob());
  try {
    const render = async (maxDimension: number, quality: number) => {
      const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Không thể xử lý ảnh minh họa trên trình duyệt này.');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Không thể nén ảnh minh họa.'));
        }, 'image/jpeg', quality);
      });
    };

    let compressed = await render(512, 0.62);
    for (const quality of [0.5, 0.4, 0.3]) {
      if (compressed.size <= 20 * 1024) break;
      compressed = await render(512, quality);
    }
    if (compressed.size > 20 * 1024) compressed = await render(384, 0.28);
    if (compressed.size > 20 * 1024) {
      throw new Error('Ảnh minh họa quá lớn để lưu cùng đề. Hãy tạo lại đề hoặc bỏ ảnh.');
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Không thể mã hóa ảnh minh họa.'));
      reader.onerror = () => reject(reader.error ?? new Error('Không thể mã hóa ảnh minh họa.'));
      reader.readAsDataURL(compressed);
    });
    return { ...illustration, dataUrl };
  } finally {
    image.close();
  }
}

interface GeneratedAssessmentDraft {
  id?: string;
  topic: string;
  subject?: string;
  readingMode?: VietnameseReadingMode;
  readingDetails?: VietnameseReadingDetails;
  readingFullText?: string;
  includeReadingNotes?: boolean;
  grade: string;
  difficulty: 'easy' | 'medium' | 'hard';
  numQuestions: number;
  englishDefaultsApplied?: boolean;
  englishStructureApplied?: boolean;
  practiceFormat: PracticeFormat;
  vietnameseCounts: { recognition: number; comprehension: number; application: number };
  includeReading?: boolean;
  includeWriting?: boolean;
  generateImages?: boolean;
  writingFormat: VietnameseWritingFormat;
  generalCounts: { multipleChoice: number; trueFalse: number; shortAnswer: number; essay: number };
  sectionPoints: Record<GeneratedQuestionType, number>;
  writtenSection: string;
  paragraphSection?: string;
  essaySection?: string;
  sourceReferences?: SourceReference[];
  questions: QuizQuestion[];
  generation?: QuestionGenerationResult | null;
  generationRequest?: QuestionGenerationRequest | null;
  imageWarnings?: Array<{ questionId: string; status: string }>;
}

const assessmentDraftKey = (type: AssessmentType) => `eduflow.teacher.ai-assessment-preview.${type}`;

function createAssessmentId() {
  return `assessment-${typeof crypto !== 'undefined'  && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function createOperationKey() {
  return typeof crypto !== 'undefined'  && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readAssessmentDraft(type: AssessmentType): GeneratedAssessmentDraft | null {
  try {
    const stored = localStorage.getItem(assessmentDraftKey(type));
    if (!stored) return null;
    const value: unknown = JSON.parse(stored);
    if (!value || typeof value !== 'object') return null;
    const draft = value as Partial<GeneratedAssessmentDraft>;
    if (
      typeof draft.topic !== 'string'
      || typeof draft.grade !== 'string'
      || !Array.isArray(draft.questions)
      || !draft.questions.every((question) => question  && typeof question.question === 'string'  && Array.isArray(question.options))
      || draft.questions.some((question) => (
        containsUndefinedPlaceholder(question.question)
        || question.options.some((option) => typeof option === 'string'  && containsUndefinedPlaceholder(option))
        || (typeof question.correctAnswer === 'string'  && containsUndefinedPlaceholder(question.correctAnswer))
        || (typeof question.explanation === 'string'  && containsUndefinedPlaceholder(question.explanation))
      ))
    ) return null;
    const hasSectionSelectionSettings = typeof draft.includeReading === 'boolean'
      || typeof draft.includeWriting === 'boolean';
    const hasLegacyEnglishDefaults = draft.englishDefaultsApplied !== true
       && draft.subject === 'Tiếng Anh'
       && draft.numQuestions === 5;
    const hasLegacyEnglishStructure = draft.subject === 'Tiếng Anh'
      && draft.englishStructureApplied !== true;
    return {
      id: typeof draft.id === 'string'  && draft.id.trim() ? draft.id : createAssessmentId(),
      topic: draft.topic,
      subject: typeof draft.subject === 'string' ? draft.subject : '',
      readingMode: draft.readingMode === 'details' || draft.readingMode === 'full-text'
        ? draft.readingMode
        : draft.topic.trim() ? 'full-text' : 'details',
      readingDetails: normalizeVietnameseReadingDetails(draft.readingDetails),
      readingFullText: typeof draft.readingFullText === 'string' ? draft.readingFullText : draft.topic,
      includeReadingNotes: draft.includeReadingNotes ?? true,
      grade: draft.grade,
      difficulty: draft.difficulty === 'easy' || draft.difficulty === 'hard' ? draft.difficulty : 'medium',
      numQuestions: hasLegacyEnglishDefaults ? 40 : typeof draft.numQuestions === 'number' ? draft.numQuestions : 5,
      englishDefaultsApplied: true,
      englishStructureApplied: true,
      practiceFormat: hasLegacyEnglishDefaults
        ? 'multiple-choice'
        : practiceFormats.some(({ value: format }) => format === draft.practiceFormat) ? draft.practiceFormat! : 'free',
      vietnameseCounts: hasSectionSelectionSettings ? draft.vietnameseCounts ?? defaultVietnameseCounts : defaultVietnameseCounts,
      includeReading: draft.includeReading ?? true,
      includeWriting: draft.includeWriting ?? true,
      generateImages: getGenerateImagesSetting(draft),
      writingFormat: draft.writingFormat === 'essay-only' ? 'essay-only' : 'paragraph-and-essay',
      generalCounts: hasLegacyEnglishStructure
        ? defaultEnglishCounts
        : draft.generalCounts ?? getDefaultGeneralCounts(draft.subject ?? ''),
      sectionPoints: hasLegacyEnglishStructure
        ? defaultEnglishSectionPoints
        : draft.sectionPoints ?? getDefaultSectionPoints(draft.subject ?? ''),
      writtenSection: typeof draft.writtenSection === 'string' ? draft.writtenSection : '',
      paragraphSection: typeof draft.paragraphSection === 'string' ? draft.paragraphSection : '',
      essaySection: typeof draft.essaySection === 'string' ? draft.essaySection : '',
      sourceReferences: Array.isArray(draft.sourceReferences)
        ? draft.sourceReferences.filter((source): source is SourceReference => (
          Boolean(source)
           && typeof source.title === 'string'
           && typeof source.url === 'string'
           && source.url.startsWith('https://')
        ))
        : [],
      questions: draft.questions.map((question, index) => ({
        ...question,
        id: typeof question.id === 'string' ? question.id : `restored-question-${index}`,
        options: question.options.map((option) => String(option ?? '')),
        correctIndex: typeof question.correctIndex === 'number'  && Number.isInteger(question.correctIndex)
          ? Math.min(Math.max(question.correctIndex, 0), Math.max(question.options.length - 1, 0))
          : 0,
        explanation: typeof question.explanation === 'string' ? question.explanation : '',
        difficulty: question.difficulty === 'easy' || question.difficulty === 'hard' ? question.difficulty : 'medium',
      })),
      generation: draft.generation ?? null,
      generationRequest: draft.generationRequest ?? null,
      imageWarnings: Array.isArray(draft.imageWarnings)
        ? draft.imageWarnings.filter((warning): warning is { questionId: string; status: string } => (
          Boolean(warning)
           && typeof warning.questionId === 'string'
           && typeof warning.status === 'string'
        ))
        : [],
    };
  } catch (draftError) {
    console.error('Không thể khôi phục bản xem trước đề đã tạo.', draftError);
    return null;
  }
}

const subjects = ['Toán học', 'Vật lý', 'Hóa học', 'Sinh học', 'Ngữ văn', 'Lịch sử', 'Địa lý', 'Tiếng Anh'];
const isMathematicsSubject = (value: string) => ['toán', 'toán học'].includes(value.trim().toLocaleLowerCase('vi'));
const practiceFormats: { value: PracticeFormat; label: string }[] = [
  { value: 'free', label: 'Tự do / ngẫu nhiên' },
  { value: 'multiple-choice', label: 'Trắc nghiệm' },
  { value: 'true-false', label: 'Đúng / Sai' },
  { value: 'short-answer', label: 'Trả lời ngắn' },
  { value: 'essay', label: 'Câu hỏi tự luận' },
];
const questionTypeLabels: Record<GeneratedQuestionType, string> = {
  'multiple-choice': 'Trắc nghiệm',
  'true-false': 'Đúng / Sai',
  'short-answer': 'Trả lời ngắn',
  essay: 'Câu hỏi tự luận',
};

function normalizeGeneratedQuestion(value: unknown, index: number): QuizQuestion {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Câu ${index + 1} không phải object JSON.`);
  }
  const raw = value as Record<string, unknown>;
  const questionText = raw.question ?? raw.content ?? raw.text;
  if (typeof questionText !== 'string' || !questionText.trim()) {
    throw new Error(`Câu ${index + 1} thiếu nội dung câu hỏi.`);
  }
  if (containsUndefinedPlaceholder(questionText)) {
    throw new Error(`Câu ${index + 1} chứa chỗ trống "undefined" do AI trả về. Hãy tạo lại đề.`);
  }
  const rawOptions = raw.options ?? raw.choices;
  if (rawOptions !== undefined  && (!Array.isArray(rawOptions) || !rawOptions.every((option) => typeof option === 'string'))) {
    throw new Error(`Câu ${index + 1} có danh sách phương án không hợp lệ.`);
  }
  const options = Array.isArray(rawOptions) ? rawOptions : [];
  if (options.some((option) => containsUndefinedPlaceholder(option))) {
    throw new Error(`Câu ${index + 1} có phương án chứa chỗ trống "undefined". Hãy tạo lại đề.`);
  }
  const rawType = raw.type ?? raw.questionType;
  const inferredType = rawType === undefined  && options.length === 4
    ? 'multiple-choice'
    : rawType;
  if (!['multiple-choice', 'true-false', 'short-answer', 'essay'].includes(String(inferredType))) {
    throw new Error(`Câu ${index + 1} thiếu dạng câu hỏi hợp lệ.`);
  }
  const type = inferredType as GeneratedQuestionType;
  const answer = raw.correctAnswer ?? raw.answer;
  const answerText = typeof answer === 'string' ? answer : '';
  if (containsUndefinedPlaceholder(answerText)) {
    throw new Error(`Câu ${index + 1} có đáp án chứa chỗ trống "undefined". Hãy tạo lại đề.`);
  }
  const explanation = typeof raw.explanation === 'string' ? raw.explanation : '';
  if (containsUndefinedPlaceholder(explanation)) {
    throw new Error(`Câu ${index + 1} có giải thích chứa chỗ trống "undefined". Hãy tạo lại đề.`);
  }
  const rawIndex = raw.correctIndex;
  const answerIndex = answerText ? options.indexOf(answerText) : -1;
  const correctIndex = typeof rawIndex === 'number'  && Number.isInteger(rawIndex)
    ? rawIndex
    : answerIndex;
  const rawCorrectAnswers = raw.correctAnswers;
  const correctAnswers = Array.isArray(rawCorrectAnswers)
     && rawCorrectAnswers.every((item) => typeof item === 'boolean')
    ? rawCorrectAnswers as boolean[]
    : undefined;
  const rawIllustration = raw.illustration;
  const illustration = rawIllustration  && typeof rawIllustration === 'object'  && !Array.isArray(rawIllustration)
    ? rawIllustration as Record<string, unknown>
    : null;
  if (rawIllustration !== undefined
     && (!illustration
      || typeof illustration.dataUrl !== 'string'
      || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(illustration.dataUrl)
      || typeof illustration.alt !== 'string'
      || illustration.alt.length > 300)) {
    throw new Error(`Câu ${index + 1} có ảnh minh họa không hợp lệ.`);
  }
  const difficulty = ['easy', 'medium', 'hard'].includes(String(raw.difficulty))
    ? raw.difficulty as QuizQuestion['difficulty']
    : 'medium';
  const rawPassageMetadata = raw.passageMetadata;
  const passageMetadata = rawPassageMetadata && typeof rawPassageMetadata === 'object' && !Array.isArray(rawPassageMetadata)
    ? Object.fromEntries(
      Object.entries(rawPassageMetadata as Record<string, unknown>)
        .filter((entry): entry is [string, string] => (
          ['title', 'author', 'source', 'origin', 'position'].includes(entry[0])
          && typeof entry[1] === 'string'
          && entry[1].trim().length > 0
        )),
    ) as NonNullable<QuizQuestion['passageMetadata']>
    : undefined;
  const basePoints = type === 'multiple-choice' ? 0.25
    : type === 'true-false' ? 1
      : type === 'short-answer' ? 0.5
        : 2;
  const difficultyMultiplier = difficulty === 'easy' ? 0.75 : difficulty === 'hard' ? 1.5 : 1;
  const points = typeof raw.points === 'number'  && Number.isFinite(raw.points)  && raw.points > 0
    ? raw.points
    : Math.max(0.25, Math.round(basePoints * difficultyMultiplier * 4) / 4);

  if (type === 'multiple-choice'  && (options.length !== 4 || correctIndex < 0 || correctIndex >= options.length)) {
    throw new Error(`Câu ${index + 1} trắc nghiệm cần 4 phương án và đáp án đúng hợp lệ.`);
  }
  if (type === 'true-false'  && (options.length !== 4 || correctAnswers?.length !== 4)) {
    throw new Error(`Câu ${index + 1} đúng/sai cần 4 nhận định và 4 đáp án đúng/sai.`);
  }
  if ((type === 'short-answer' || type === 'essay')  && !answerText.trim()) {
    throw new Error(`Câu ${index + 1} dạng ${questionTypeLabel(type)} thiếu đáp án tham khảo.`);
  }

  return {
    id: typeof raw.id === 'string'  && raw.id ? raw.id : `generated-question-${index + 1}`,
    type,
    question: questionText,
    ...(typeof raw.passage === 'string' && raw.passage.trim() ? { passage: raw.passage } : {}),
    ...(typeof raw.passageTitle === 'string' && raw.passageTitle.trim() ? { passageTitle: raw.passageTitle.trim() } : {}),
    ...(raw.passageFormat === 'prose' || raw.passageFormat === 'poetry' ? { passageFormat: raw.passageFormat } : {}),
    ...(passageMetadata && Object.keys(passageMetadata).length ? { passageMetadata } : {}),
    ...(typeof raw.passageNotes === 'string' && raw.passageNotes.trim() ? { passageNotes: raw.passageNotes } : {}),
    options: options as string[],
    ...(illustration ? {
      illustration: {
        dataUrl: illustration.dataUrl as string,
        alt: illustration.alt as string,
        ...(typeof illustration.provenanceOutputId === 'string'
          ? { provenanceOutputId: illustration.provenanceOutputId }
          : {}),
      },
    } : {}),
    correctIndex: type === 'multiple-choice' ? correctIndex : -1,
    correctAnswer: answerText || (type === 'multiple-choice' ? options[correctIndex] : ''),
    correctAnswers,
    points,
    explanation,
    difficulty,
  };
}

function questionTypeLabel(type?: QuizQuestion['type']): string {
  return type ? questionTypeLabels[type] : questionTypeLabels['multiple-choice'];
}

function generatedQuestionSection(
  question: QuizQuestion,
  subject: string,
  index: number,
  questions: QuizQuestion[],
  fallbackLabel = '',
) {
  const fromText = getExamQuestionDisplay(question.question);
  const fromStored = question.sectionLabel ? getExamQuestionDisplay(`${question.sectionLabel}: ${question.question}`) : fromText;
  if (fromStored.section) return { title: fromStored.section, level: fromStored.level };
  const fromFallback = fallbackLabel ? getExamQuestionDisplay(`${fallbackLabel}: ${question.question}`) : fromText;
  if (fromFallback.section) return { title: fromFallback.section, level: fromFallback.level };
  if (subject === 'Ngữ văn') return { title: '', level: '' };
  const types = [...new Set(questions.map((item) => item.type ?? 'multiple-choice'))];
  const type = question.type ?? 'multiple-choice';
  const roman = ['I', 'II', 'III', 'IV'][types.indexOf(type)] ?? String(types.indexOf(type) + 1);
  return { title: `PHẦN ${roman}: ${questionTypeLabel(type)}`, level: '' };
}

function vietnameseQuestionLabels(
  counts: { recognition: number; comprehension: number; application: number },
  writingFormat: VietnameseWritingFormat,
  includeReading: boolean,
  includeWriting: boolean,
) {
  const readingLabels = includeReading ? [
    ...Array.from({ length: counts.recognition }, (_, index) => `Phần I: Đọc hiểu - Câu ${index + 1} (Nhận biết)`),
    ...Array.from({ length: counts.comprehension }, (_, index) => `Phần I: Đọc hiểu - Câu ${counts.recognition + index + 1} (Thông hiểu)`),
    ...Array.from({ length: counts.application }, (_, index) => `Phần I: Đọc hiểu - Câu ${counts.recognition + counts.comprehension + index + 1} (Vận dụng)`),
  ] : [];
  return [
    ...readingLabels,
    ...(!includeWriting ? [] : writingFormat === 'paragraph-and-essay'
      ? ['Phần II: Viết - Câu 1: Viết đoạn văn', 'Phần II: Viết - Câu 2: Viết bài văn']
      : ['Phần II: Viết - Câu 1: Viết bài văn']),
  ];
}

const difficulties = [
  { value: 'easy', label: 'Dễ', activeClass: 'bg-green-50 border-green-300 text-green-700' },
  { value: 'medium', label: 'Trung bình', activeClass: 'bg-amber-50 border-amber-300 text-amber-700' },
  { value: 'hard', label: 'Khó', activeClass: 'bg-rose-50 border-rose-300 text-rose-700' },
] as const;

function distributeQuestionPoints(
  questions: QuizQuestion[],
  sectionPoints: Record<GeneratedQuestionType, number>,
) {
  const counts = questions.reduce<Record<GeneratedQuestionType, number>>((result, question) => {
    const type = question.type ?? 'multiple-choice';
    result[type] += 1;
    return result;
  }, { 'multiple-choice': 0, 'true-false': 0, 'short-answer': 0, essay: 0 });
  return questions.map((question) => {
    const type = question.type ?? 'multiple-choice';
    return { ...question, points: sectionPoints[type] / counts[type] };
  });
}

function VietnameseReadingInput({
  mode,
  details,
  fullText,
  onModeChange,
  onDetailChange,
  onFullTextChange,
}: {
  mode: VietnameseReadingMode;
  details: VietnameseReadingDetails;
  fullText: string;
  onModeChange: (mode: VietnameseReadingMode) => void;
  onDetailChange: (field: VietnameseReadingField, value: string) => void;
  onFullTextChange: (value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Cách nhập thông tin bài đọc hiểu" className="inline-flex rounded-lg bg-slate-100 p-1">
        {([
          ['details', 'Thông tin bài đọc hiểu'],
          ['full-text', 'Toàn bộ văn bản'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => onModeChange(value)}
            className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${mode === value ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'details' ? (
        <div className="space-y-3">
          {vietnameseReadingFields.map(({ key, label, placeholder }) => (
            <label key={key} className="block text-sm font-medium text-slate-700">
              {label}
              <textarea
                value={details[key]}
                onChange={(event) => onDetailChange(key, event.target.value)}
                rows={1}
                placeholder={placeholder}
                className="input-field mt-1.5 resize-y text-base leading-6"
              />
            </label>
          ))}
        </div>
      ) : (
        <textarea
          value={fullText}
          onChange={(event) => onFullTextChange(event.target.value)}
          rows={14}
          placeholder="Dán toàn bộ văn bản hoặc nguồn đọc hiểu vào đây. Nội dung sẽ được giữ nguyên để AI tạo câu hỏi."
          className="input-field min-h-80 resize-y text-base leading-7"
        />
      )}
      <p className="text-sm leading-6 text-slate-600">
        AI sẽ tìm kiếm và đối chiếu nguồn trên web; đường dẫn nguồn sẽ hiện cùng kết quả. Nếu không xác minh được nguồn đáng tin cậy hoặc toàn văn hợp pháp, AI sẽ dừng thay vì tự bịa.
      </p>
    </div>
  );
}

function VietnameseWritingInputs({
  writingFormat,
  paragraphSection,
  essaySection,
  onParagraphChange,
  onEssayChange,
}: {
  writingFormat: VietnameseWritingFormat;
  paragraphSection: string;
  essaySection: string;
  onParagraphChange: (value: string) => void;
  onEssayChange: (value: string) => void;
}) {
  return (
    <div className="space-y-3">
      {writingFormat === 'paragraph-and-essay'  && (
        <label className="block text-sm font-medium text-slate-700">
          Câu 1 - Viết đoạn văn
          <textarea
            value={paragraphSection}
            onChange={(event) => onParagraphChange(event.target.value)}
            rows={3}
            placeholder="Nhập yêu cầu, chủ đề hoặc nội dung cần viết thành đoạn văn..."
            className="input-field mt-1.5 resize-y text-base leading-6"
          />
        </label>
      )}
      <label className="block text-sm font-medium text-slate-700">
        {writingFormat === 'paragraph-and-essay' ? 'Câu 2 - Viết bài văn' : 'Câu 1 - Viết bài văn'}
        <textarea
          value={essaySection}
          onChange={(event) => onEssayChange(event.target.value)}
          rows={3}
          placeholder="Nhập yêu cầu, chủ đề hoặc nội dung cần viết thành bài văn..."
          className="input-field mt-1.5 resize-y text-base leading-6"
        />
      </label>
    </div>
  );
}

export function AIQuizGenerator({
  onSaveQuestions,
  saveLabel = 'Lưu vào ngân hàng',
  examMode = false,
  assessmentType,
  assignedSubjects = [],
}: {
  onSaveQuestions: (set: GeneratedQuestionSet) => void | Promise<void>;
  saveLabel?: string;
  examMode?: boolean;
  assessmentType?: 'practice' | 'official';
  assignedSubjects?: string[];
}) {
  const [initialDraft] = useState(() => assessmentType ? readAssessmentDraft(assessmentType) : null);
  const defaultSubject = initialDraft?.subject ?? assignedSubjects[0] ?? '';
  const [topic, setTopic] = useState(initialDraft?.topic ?? '');
  const [subject, setSubject] = useState(defaultSubject);
  const [readingMode, setReadingMode] = useState<VietnameseReadingMode>(initialDraft?.readingMode ?? 'details');
  const [readingDetails, setReadingDetails] = useState<VietnameseReadingDetails>(initialDraft?.readingDetails ?? emptyVietnameseReadingDetails);
  const [readingFullText, setReadingFullText] = useState(initialDraft?.readingFullText ?? '');
  const [includeReadingNotes, setIncludeReadingNotes] = useState(initialDraft?.includeReadingNotes ?? true);
  const [grade, setGrade] = useState(initialDraft?.grade ?? 'Khối 10');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>(initialDraft?.difficulty ?? 'medium');
  const [numQuestions, setNumQuestions] = useState(
    initialDraft?.numQuestions ?? (defaultSubject === 'Tiếng Anh' ? 40 : 5),
  );
  const [practiceFormat, setPracticeFormat] = useState<PracticeFormat>(
    initialDraft?.practiceFormat ?? (defaultSubject === 'Tiếng Anh' ? 'multiple-choice' : 'free'),
  );
  const [vietnameseCounts, setVietnameseCounts] = useState(initialDraft?.vietnameseCounts ?? defaultVietnameseCounts);
  const [includeReading, setIncludeReading] = useState(initialDraft?.includeReading ?? true);
  const [includeWriting, setIncludeWriting] = useState(initialDraft?.includeWriting ?? true);
  const [generateImages, setGenerateImages] = useState(initialDraft?.generateImages ?? false);
  const [useWebGrounding, setUseWebGrounding] = useState(false);
  const [hydratedDraftType, setHydratedDraftType] = useState<AssessmentType | null>(
    assessmentType ?? null,
  );
  const [writingFormat, setWritingFormat] = useState<VietnameseWritingFormat>(initialDraft?.writingFormat ?? 'paragraph-and-essay');
  const [generalCounts, setGeneralCounts] = useState(initialDraft?.generalCounts ?? getDefaultGeneralCounts(defaultSubject));
  const [sectionPoints, setSectionPoints] = useState<Record<GeneratedQuestionType, number>>(
    initialDraft?.sectionPoints ?? getDefaultSectionPoints(defaultSubject),
  );
  const [writtenSection, setWrittenSection] = useState(initialDraft?.writtenSection ?? '');
  const [paragraphSection, setParagraphSection] = useState(initialDraft?.paragraphSection ?? '');
  const [essaySection, setEssaySection] = useState(initialDraft?.essaySection ?? initialDraft?.writtenSection ?? '');
  const [questions, setQuestions] = useState<QuizQuestion[]>(initialDraft?.questions ?? []);
  const [assessmentId, setAssessmentId] = useState(initialDraft?.id ?? createAssessmentId());
  const [sourceReferences, setSourceReferences] = useState<SourceReference[]>(initialDraft?.sourceReferences ?? []);
  const [generation, setGeneration] = useState<QuestionGenerationResult | null>(initialDraft?.generation ?? null);
  const [generationRequest, setGenerationRequest] = useState<QuestionGenerationRequest | null>(
    initialDraft?.generationRequest ?? null,
  );
  const [imageWarnings, setImageWarnings] = useState(initialDraft?.imageWarnings ?? []);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [originalQuestion, setOriginalQuestion] = useState<QuizQuestion | null>(null);
  const [saveNameDialogOpen, setSaveNameDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveNameError, setSaveNameError] = useState('');
  const [savingAssessment, setSavingAssessment] = useState(false);

  useEffect(() => {
    if (!assessmentType) return;
    setEditingQuestionId(null);
    setOriginalQuestion(null);
    const draft = readAssessmentDraft(assessmentType);
    if (draft) {
      setAssessmentId(draft.id ?? createAssessmentId());
      setTopic(draft.topic);
      setSubject(assignedSubjects.includes(draft.subject ?? '') ? draft.subject! : assignedSubjects[0] ?? '');
      setReadingMode(draft.readingMode ?? 'details');
      setReadingDetails(draft.readingDetails ?? emptyVietnameseReadingDetails);
      setReadingFullText(draft.readingFullText ?? '');
      setIncludeReadingNotes(draft.includeReadingNotes ?? true);
      setGrade(draft.grade);
      setDifficulty(draft.difficulty);
      setNumQuestions(draft.numQuestions);
      setPracticeFormat(draft.practiceFormat);
      setVietnameseCounts(draft.vietnameseCounts);
      setIncludeReading(draft.includeReading ?? true);
      setIncludeWriting(draft.includeWriting ?? true);
      setGenerateImages(draft.generateImages ?? false);
      setWritingFormat(draft.writingFormat);
      setGeneralCounts(draft.generalCounts);
      setSectionPoints(draft.sectionPoints);
      setWrittenSection(draft.writtenSection);
      setParagraphSection(draft.paragraphSection ?? '');
      setEssaySection(draft.essaySection || draft.writtenSection);
      setQuestions(draft.questions);
      setSourceReferences(draft.sourceReferences ?? []);
      setGeneration(draft.generation ?? null);
      setGenerationRequest(draft.generationRequest ?? null);
      setImageWarnings(draft.imageWarnings ?? []);
    } else {
      setAssessmentId(createAssessmentId());
      setQuestions([]);
      setGenerateImages(false);
      setSourceReferences([]);
      setGeneration(null);
      setGenerationRequest(null);
      setImageWarnings([]);
    }
    setHydratedDraftType(assessmentType);
    setError('');
    setExpandedId(null);
    if (assessmentType === 'practice'  && subject !== 'Tiếng Anh') {
      setNumQuestions((current) => Math.min(10, Math.max(5, current)));
    }
  }, [assessmentType, assignedSubjects, subject]);

  const draftHydrated = !assessmentType || hydratedDraftType === assessmentType;
  const isVietnamese = subject === 'Ngữ văn';
  const isEnglish = subject === 'Tiếng Anh';
  const hasReadingSection = assessmentType === 'official'  && isVietnamese ? true : includeReading;
  const hasWritingSection = assessmentType === 'official'  && isVietnamese ? true : includeWriting;
  const subjectExamples = getAISubjectExamples(subject);
  const assessmentTopic = assessmentType  && isVietnamese
    ? readingMode === 'details'
      ? vietnameseReadingFields
        .map(({ key, label }) => readingDetails[key].trim() ? `${label}: ${readingDetails[key]}` : '')
        .filter(Boolean)
        .join('\n')
      : readingFullText
    : topic;
  const vietnameseWritingInstructions = writingFormat === 'paragraph-and-essay'
    ? [
      paragraphSection.trim() ? `Thông tin cho câu viết đoạn văn (Câu 1): ${paragraphSection.trim()}` : '',
      essaySection.trim() ? `Thông tin cho câu viết bài văn (Câu 2): ${essaySection.trim()}` : '',
    ].filter(Boolean).join('\n')
    : essaySection.trim() ? `Thông tin cho câu viết bài văn (Câu 1): ${essaySection.trim()}` : '';
  const currentCounts = isVietnamese
    ? assessmentType === 'practice'
      ? hasReadingSection ? vietnameseCounts : { recognition: 0, comprehension: 0, application: 0 }
      : hasReadingSection ? defaultVietnameseCounts : { recognition: 0, comprehension: 0, application: 0 }
    : generalCounts;
  const vietnameseCountsForAssessment = assessmentType === 'practice'
    ? hasReadingSection ? vietnameseCounts : { recognition: 0, comprehension: 0, application: 0 }
    : hasReadingSection ? defaultVietnameseCounts : { recognition: 0, comprehension: 0, application: 0 };
  const vietnameseWritingQuestionCount = writingFormat === 'paragraph-and-essay' ? 2 : 1;
  const vietnameseReadingQuestionCount = Object.values(currentCounts).reduce((total, count) => total + count, 0);
  const selectedVietnameseWritingQuestionCount = hasWritingSection ? vietnameseWritingQuestionCount : 0;
  const vietnameseBasePoints = [
    ...(hasReadingSection ? [0.5, 0.5, 1, 1, 1] : []),
    ...(hasWritingSection ? writingFormat === 'paragraph-and-essay' ? [2, 4] : [6] : []),
  ];
  const vietnamesePointScale = hasReadingSection  && hasWritingSection
    ? 1
    : vietnameseBasePoints.length
      ? 10 / vietnameseBasePoints.reduce((total, points) => total + points, 0)
      : 0;
  const vietnameseQuestionPoints = vietnameseBasePoints.map((points) => points * vietnamesePointScale);
  const vietnameseReadingPointTotal = vietnameseQuestionPoints
    .slice(0, hasReadingSection ? vietnameseReadingQuestionCount : 0)
    .reduce((total, points) => total + points, 0);
  const vietnameseWritingPointTotal = vietnameseQuestionPoints
    .slice(hasReadingSection ? vietnameseReadingQuestionCount : 0)
    .reduce((total, points) => total + points, 0);
  const vietnameseQuestionCount = vietnameseReadingQuestionCount + selectedVietnameseWritingQuestionCount;
  const totalExamQuestions = isVietnamese
    ? assessmentType === 'practice'
      ? vietnameseQuestionCount
      : (hasReadingSection ? 5 : 0) + selectedVietnameseWritingQuestionCount
    : Object.values(currentCounts).reduce((total, count) => total + count, 0);
  const sectionCounts: Record<GeneratedQuestionType, number> = {
    'multiple-choice': generalCounts.multipleChoice,
    'true-false': generalCounts.trueFalse,
    'short-answer': generalCounts.shortAnswer,
    essay: generalCounts.essay,
  };
  const totalSectionPoints = Object.values(sectionPoints).reduce((total, points) => total + points, 0);
  const sectionPointsValid = Object.values(sectionPoints).every((points) => Number.isFinite(points)  && points >= 0)
     && Math.abs(totalSectionPoints - 10) < 0.000001
     && Object.entries(sectionPoints).every(([type, points]) => (
      sectionCounts[type as GeneratedQuestionType] > 0 ? points > 0 : points === 0
    ));
  const generatedStructureMatches = Object.entries(sectionCounts).every(([type, count]) => (
    questions.filter((question) => (question.type ?? 'multiple-choice') === type).length === count
  ));
  const distributedQuestions = examMode && !isVietnamese
    ? distributeQuestionPoints(questions, sectionPoints)
    : questions;
  const sectionFallbackLabels = isVietnamese
    ? vietnameseQuestionLabels(vietnameseCountsForAssessment, writingFormat, hasReadingSection, hasWritingSection)
    : [];
  const examQuestionLimitExceeded = examMode  && totalExamQuestions > 50;
  const vietnamesePracticeQuestionCountInvalid = assessmentType === 'practice'
     && isVietnamese
     && (totalExamQuestions < 1 || totalExamQuestions > 10);
  const requestedQuestionCount = assessmentType === 'practice'  && isVietnamese
    ? totalExamQuestions
    : examMode || isEnglish ? totalExamQuestions : numQuestions;
  const examStructure = isVietnamese
    ? [
      hasReadingSection ? `Phần I: Đọc hiểu - Nhận biết: ${vietnameseCountsForAssessment.recognition} câu` : '',
      hasReadingSection ? `Phần I: Đọc hiểu - Thông hiểu: ${vietnameseCountsForAssessment.comprehension} câu` : '',
      hasReadingSection ? `Phần I: Đọc hiểu - Vận dụng: ${vietnameseCountsForAssessment.application} câu` : '',
      hasWritingSection ? `Phần II: Viết - ${writingFormat === 'paragraph-and-essay' ? 'viết đoạn văn và bài văn' : 'chỉ viết bài văn'}` : '',
    ].filter(Boolean)
    : [
      `Trắc nghiệm ABCD: ${generalCounts.multipleChoice} câu`,
      `Đúng / Sai (4 ý mỗi câu): ${generalCounts.trueFalse} câu`,
      `Trả lời ngắn: ${generalCounts.shortAnswer} câu`,
      `Câu hỏi tự luận: ${generalCounts.essay} câu`,
    ];
  const persistAssessmentDraft = (overrides: Partial<GeneratedAssessmentDraft> = {}) => {
    if (!assessmentType || hydratedDraftType !== assessmentType) return;
    try {
      localStorage.setItem(assessmentDraftKey(assessmentType), JSON.stringify({
        id: assessmentId,
        topic: assessmentTopic,
        subject,
        readingMode,
        readingDetails,
        readingFullText,
        includeReadingNotes,
        grade,
        difficulty,
        numQuestions,
        englishDefaultsApplied: true,
        englishStructureApplied: true,
        practiceFormat,
        vietnameseCounts,
        includeReading,
        includeWriting,
        generateImages,
        writingFormat,
        generalCounts,
        sectionPoints,
        writtenSection,
        paragraphSection,
        essaySection,
        questions,
        generation,
        generationRequest,
        imageWarnings,
        ...overrides,
      } satisfies GeneratedAssessmentDraft));
    } catch (draftError) {
      console.error('Không thể lưu cấu hình đề trong phiên này.', draftError);
    }
  };

  const updateQuestion = (questionId: string, updates: Partial<QuizQuestion>) => {
    const updatedQuestions = questions.map((question) => (
      question.id === questionId ? { ...question, ...updates } : question
    ));
    setQuestions(updatedQuestions);
  };

  const startEditingQuestion = (question: QuizQuestion) => {
    setEditingQuestionId(question.id);
    setOriginalQuestion({
      ...question,
      options: [...question.options],
      correctAnswers: question.correctAnswers ? [...question.correctAnswers] : undefined,
    });
    setExpandedId(question.id);
  };

  const cancelEditingQuestion = () => {
    if (editingQuestionId  && originalQuestion) {
      const restoredQuestions = questions.map((question) => (
        question.id === editingQuestionId ? originalQuestion : question
      ));
      setQuestions(restoredQuestions);
    }
    setEditingQuestionId(null);
    setOriginalQuestion(null);
  };

  const handleGenerate = async () => {
    if (
      !(assessmentType  && isVietnamese  && !hasReadingSection)
       && !assessmentTopic.trim()
       && !(examMode  && !isVietnamese  && writtenSection.trim())
    ) return;
    if (examMode && !isVietnamese && !sectionPointsValid) {
      setError('Tổng điểm các phần phải bằng 10; phần có câu hỏi phải có điểm, phần trống phải đặt 0.');
      return;
    }
    setGenerating(true);
    const retryPendingRequest = Boolean(generationRequest  && !generation  && questions.length === 0);
    const generatedAssessmentId = retryPendingRequest ? assessmentId : createAssessmentId();
    let requestKeys = retryPendingRequest
      ? generationRequest!
      : {
        idempotencyKey: createOperationKey(),
        attemptIdempotencyKey: createOperationKey(),
        imageAttemptIdempotencyKey: createOperationKey(),
      };
    setAssessmentId(generatedAssessmentId);
    setEditingQuestionId(null);
    setOriginalQuestion(null);
    setQuestions([]);
    setSourceReferences([]);
    setGeneration(null);
    setGenerationRequest(requestKeys);
    setImageWarnings([]);
    setError('');
    persistAssessmentDraft({
      id: generatedAssessmentId,
      questions: [],
      sourceReferences: [],
      generation: null,
      generationRequest: requestKeys,
      imageWarnings: [],
    });
    try {
      const requestTopic = assessmentType === 'practice'
        ? [
          `Bài tập tự luyện môn ${subject}.${hasReadingSection  && assessmentTopic.trim() ? `\nThông tin bài đọc hiểu:\n${assessmentTopic}` : ''}`,
          isVietnamese ? [
            hasReadingSection
              ? `Phần I: Đọc hiểu gồm ${vietnameseCounts.recognition} câu mức độ nhận biết, ${vietnameseCounts.comprehension} câu mức độ thông hiểu, ${vietnameseCounts.application} câu mức độ vận dụng.`
              : 'Không tạo Phần I: Đọc hiểu.',
            hasWritingSection
              ? `Phần II: Viết gồm ${writingFormat === 'paragraph-and-essay' ? 'một câu viết đoạn văn và một câu viết bài văn' : 'một câu viết bài văn'}.`
              : 'Không tạo Phần II: Viết.',
            'Tất cả câu đều là Câu hỏi tự luận; không tạo trắc nghiệm ABCD, đúng/sai hoặc trả lời ngắn.',
            'Đánh số câu liên tục trong từng phần. Không gộp nhiều câu vào một câu hỏi.',
            hasReadingSection  && assessmentTopic.trim()
              ? `Thông tin bài đọc hiểu do giáo viên cung cấp:\n${assessmentTopic}\nDùng đúng thông tin ở từng trường; không tự suy diễn hoặc bịa nhan đề, tác giả, nguồn trích dẫn, xuất xứ hay vị trí. Nếu giáo viên cung cấp đoạn trích hoặc toàn văn, giữ nguyên từng chữ, dấu câu và cách viết; không sửa, rút gọn, diễn đạt lại hoặc thêm nội dung. Nếu đầu ra có phần văn bản/ngữ liệu, chép đầy đủ nguyên văn nội dung được cung cấp. Câu hỏi và đáp án đọc hiểu phải dựa trên chính văn bản đó.`
              : hasReadingSection ? 'Tìm nguồn đọc hiểu đáng tin cậy trên web; nếu không xác minh được văn bản/nguồn phù hợp thì không suy đoán hoặc tự viết thay văn bản.' : '',
                hasReadingSection ? `Trả nguyên văn ngữ liệu trong trường passage của câu đầu tiên, không gộp vào question; các câu sau không lặp ngữ liệu. Trả nhan đề riêng trong passageTitle, thông tin đã xác minh trong passageMetadata (title, author, source, origin, position) và thể loại passageFormat là "poetry" hoặc "prose". ${readingMode === 'full-text' ? 'Giữ nguyên tuyệt đối văn bản giáo viên nhập: không thêm dấu chú thích, sửa chữ hoặc tách bỏ dòng nhan đề khỏi passage; không tự tạo chú thích cho văn bản này.' : 'Với ngữ liệu do AI tìm được từ nguồn đáng tin cậy, chèn dấu [1], [2] ngay tại vị trí cần giải thích trong passage; ghi nội dung chú thích tương ứng mỗi dòng trong passageNotes, bắt đầu bằng [1], [2]. Chỉ chú giải thông tin có căn cứ từ nguồn, không bịa; không cần chú thích thì để passageNotes trống.'} ${includeReadingNotes ? 'Thông tin nhan đề/tác giả/nguồn/xuất xứ/vị trí đã xác minh phải nằm trong passageMetadata, không trộn với passageNotes.' : 'Không trả passageMetadata ngoài nhan đề nếu đã biết.'}` : '',
            hasWritingSection
              ? writingFormat === 'paragraph-and-essay'
                ? 'Trong Phần II: Viết, Câu 1 phải là viết đoạn văn và Câu 2 phải là viết bài văn.'
                : 'Trong Phần II: Viết, Câu 1 là viết bài văn.'
              : '',
            hasWritingSection ? vietnameseWritingInstructions : '',
          ].join('\n') : '',
        ].filter(Boolean).join('\n')
        : examMode  && isVietnamese
          ? [
            `Đề kiểm tra chính thức môn Ngữ văn luôn gồm đủ hai phần. Phần I: Đọc hiểu. Thông tin bài đọc hiểu:\n${assessmentTopic}`,
            hasReadingSection
              ? 'Phần I: Đọc hiểu gồm đúng 5 câu Câu hỏi tự luận: câu 1-2 mức độ nhận biết; câu 3-4 mức độ thông hiểu; câu 5 mức độ vận dụng.'
              : 'Không tạo Phần I: Đọc hiểu.',
            hasWritingSection
              ? `Phần II: Viết gồm ${writingFormat === 'paragraph-and-essay' ? 'một yêu cầu viết đoạn văn và một yêu cầu viết bài văn' : 'một yêu cầu viết bài văn'}.`
              : 'Không tạo Phần II: Viết.',
            'Tất cả câu đều là Câu hỏi tự luận, tuyệt đối không tạo trắc nghiệm ABCD, đúng/sai hoặc trả lời ngắn.',
            hasReadingSection  && assessmentTopic.trim()
              ? `Thông tin bài đọc hiểu do giáo viên cung cấp:\n${assessmentTopic}\nDùng đúng thông tin ở từng trường; không tự suy diễn hoặc bịa nhan đề, tác giả, nguồn trích dẫn, xuất xứ hay vị trí. Nếu giáo viên cung cấp đoạn trích hoặc toàn văn, giữ nguyên từng chữ, dấu câu và cách viết; không sửa, rút gọn, diễn đạt lại hoặc thêm nội dung. Nếu đầu ra có phần văn bản/ngữ liệu, chép đầy đủ nguyên văn nội dung được cung cấp. Câu hỏi và đáp án đọc hiểu phải dựa trên chính văn bản đó.`
              : hasReadingSection ? 'Tìm nguồn đọc hiểu đáng tin cậy trên web; nếu không xác minh được văn bản/nguồn phù hợp thì không suy đoán hoặc tự viết thay văn bản.' : '',
            hasReadingSection ? `Trả nguyên văn ngữ liệu trong trường passage của câu đầu tiên, không gộp vào question; các câu sau không lặp ngữ liệu. Trả nhan đề riêng trong passageTitle, thông tin đã xác minh trong passageMetadata (title, author, source, origin, position) và thể loại passageFormat là "poetry" hoặc "prose". ${readingMode === 'full-text' ? 'Giữ nguyên tuyệt đối văn bản giáo viên nhập: không thêm dấu chú thích, sửa chữ hoặc tách bỏ dòng nhan đề khỏi passage; không tự tạo chú thích cho văn bản này.' : 'Với ngữ liệu do AI tìm được từ nguồn đáng tin cậy, chèn dấu [1], [2] ngay tại vị trí cần giải thích trong passage; ghi nội dung chú thích tương ứng mỗi dòng trong passageNotes, bắt đầu bằng [1], [2]. Chỉ chú giải thông tin có căn cứ từ nguồn, không bịa; không cần chú thích thì để passageNotes trống.'} ${includeReadingNotes ? 'Thông tin nhan đề/tác giả/nguồn/xuất xứ/vị trí đã xác minh phải nằm trong passageMetadata, không trộn với passageNotes.' : 'Không trả passageMetadata ngoài nhan đề nếu đã biết.'}` : '',
            'Không ghi số câu hoặc tên phần ở đầu trường question; ứng dụng sẽ gắn nhãn phần, số câu và mức độ.',
            hasReadingSection  && hasWritingSection
              ? 'Tổng điểm đề là 10: Phần I Đọc hiểu 4 điểm, Phần II Viết 6 điểm. Ứng dụng sẽ gán điểm cụ thể cho từng câu.'
              : 'Tổng điểm của phần được chọn là 10. Ứng dụng sẽ gán điểm cụ thể cho từng câu.',
            hasWritingSection
              ? writingFormat === 'paragraph-and-essay'
                ? 'Trong Phần II: Viết, Câu 1 phải là viết đoạn văn và Câu 2 phải là viết bài văn.'
                : 'Trong Phần II: Viết, Câu 1 là viết bài văn.'
              : '',
            hasWritingSection ? vietnameseWritingInstructions : '',
          ].filter(Boolean).join('\n')
        : examMode
        ? [
          `Nội dung/chủ đề của đề: ${assessmentTopic.trim()}`,
          `Cấu trúc đề yêu cầu: ${examStructure.join('; ')}.`,
          isEnglish ? 'Đảm bảo câu hỏi theo đúng thứ tự từng dạng, nội dung tiếng Anh phù hợp chương trình phổ thông Việt Nam.' : '',
          !isVietnamese ? 'Tạo câu hỏi theo đúng nội dung và cơ cấu từng phần nêu trên.' : '',
        ].filter(Boolean).join('\n')
        : topic;
      const generationTopic = isEnglish
        ? `${requestTopic}\nEvery student-facing part of this English exam must be written entirely in English: questions, passages, choices, instructions, answer keys, and explanations. Do not write Vietnamese questions or Vietnamese directions.`
        : requestTopic;
      const quantity = assessmentType === 'practice'  && isVietnamese
        ? totalExamQuestions
        : examMode ? totalExamQuestions : numQuestions;
      const examQuestionStructure = examMode && isVietnamese
        ? [{ type: 'essay' as const, count: quantity }]
        : examMode
          ? [
          { type: 'multiple-choice', count: generalCounts.multipleChoice },
          { type: 'true-false', count: generalCounts.trueFalse },
          { type: 'short-answer', count: generalCounts.shortAnswer },
          { type: 'essay', count: generalCounts.essay },
        ].filter((section) => section.count > 0)
        : undefined;
      const expectedTypes: GeneratedQuestionType[] = examQuestionStructure
        ? examQuestionStructure.flatMap(({ type, count }) => Array(count).fill(type as GeneratedQuestionType))
        : isVietnamese
          ? Array(quantity).fill('essay')
        : examMode
          ? Array(quantity).fill('multiple-choice')
          : assessmentType === 'practice'  && practiceFormat === 'free'
            ? []
            : Array(quantity).fill(assessmentType === 'practice' ? practiceFormat as GeneratedQuestionType : 'multiple-choice');
      const requestPayload = {
        contentSource: 'user',
        idempotencyKey: requestKeys.idempotencyKey,
        attemptIdempotencyKey: requestKeys.attemptIdempotencyKey,
        imageAttemptIdempotencyKey: requestKeys.imageAttemptIdempotencyKey,
        grade,
        topic: generationTopic,
        quantity,
        difficulty,
        questionFormat: isVietnamese ? 'essay' : assessmentType === 'practice' ? practiceFormat : 'multiple-choice',
        subject,
        ...(examQuestionStructure ? { questionStructure: examQuestionStructure } : {}),
        useWebGrounding,
        generateImages: generateImages  && examMode  && isMathematicsSubject(subject),
      };
      const sendGenerationRequest = (payload: typeof requestPayload) => authenticatedFetch('/api/ai/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let response = await sendGenerationRequest(requestPayload);
      let result: {
        success: boolean;
        data?: QuizQuestion[];
        sources?: SourceReference[];
        sourceStatus?: 'grounded' | 'no_grounded_sources';
        message?: string;
        code?: string;
        generation?: QuestionGenerationResult;
        imageWarnings?: Array<{ questionId: string; status: string }>;
      } = await response.json();
      if (!response.ok  && result.code === 'PROVENANCE_IDEMPOTENCY_CONFLICT') {
        requestKeys = {
          idempotencyKey: createOperationKey(),
          attemptIdempotencyKey: createOperationKey(),
          imageAttemptIdempotencyKey: createOperationKey(),
        };
        setGenerationRequest(requestKeys);
        persistAssessmentDraft({
          id: generatedAssessmentId,
          questions: [],
          generation: null,
          generationRequest: requestKeys,
        });
        response = await sendGenerationRequest({
          ...requestPayload,
          idempotencyKey: requestKeys.idempotencyKey,
          attemptIdempotencyKey: requestKeys.attemptIdempotencyKey,
          imageAttemptIdempotencyKey: requestKeys.imageAttemptIdempotencyKey,
        });
        result = await response.json();
      }
      if (!response.ok || !result.success || !Array.isArray(result.data)) {
        let retryKeys: QuestionGenerationRequest;
        if (result.code === 'PROVENANCE_IDEMPOTENCY_CONFLICT') {
          retryKeys = {
            idempotencyKey: createOperationKey(),
            attemptIdempotencyKey: createOperationKey(),
            imageAttemptIdempotencyKey: createOperationKey(),
          };
        } else if (response.status === 409) {
          retryKeys = requestKeys;
        } else if (response.status >= 500) {
          retryKeys = {
            ...requestKeys,
            attemptIdempotencyKey: createOperationKey(),
          };
        } else {
          retryKeys = {
            idempotencyKey: createOperationKey(),
            attemptIdempotencyKey: createOperationKey(),
            imageAttemptIdempotencyKey: createOperationKey(),
          };
        }
        setGenerationRequest(retryKeys);
        persistAssessmentDraft({
          id: generatedAssessmentId,
          questions: [],
          generation: null,
          generationRequest: retryKeys,
        });
        throw new Error(result.code === 'PROVENANCE_IDEMPOTENCY_CONFLICT'
          ? 'Yêu cầu tạo đề bị trùng khóa thao tác. Hệ thống đã cấp khóa mới; hãy bấm tạo lại.'
          : result.message || 'Không thể tạo câu hỏi.');
      }
      if (!result.generation
        || typeof result.generation.runId !== 'string'
        || typeof result.generation.attemptId !== 'string'
        || !Array.isArray(result.generation.outputs)
        || result.generation.outputs.length !== quantity) {
        throw new Error('Phản hồi tạo câu hỏi chưa có đủ thông tin nguồn gốc. Hãy thử tải lại kết quả.');
      }
      setGeneration({
        ...result.generation,
        sourceStatus: result.sourceStatus
          ?? (useWebGrounding ? 'no_grounded_sources' : 'not_requested'),
      });
      setGenerationRequest(null);
      setImageWarnings(result.imageWarnings ?? []);
      const generatedSources = Array.isArray(result.sources) ? result.sources : [];
      setSourceReferences(generatedSources);
      if (result.data.length !== quantity) {
        throw new Error(`AI trả về ${result.data.length} câu, trong khi yêu cầu ${quantity} câu. Hãy thử tạo lại.`);
      }
      let normalizedQuestions = result.data.map(normalizeGeneratedQuestion);
      if (generateImages  && examMode  && isMathematicsSubject(subject)) {
        const questionsWithImages = normalizedQuestions.filter((question) => question.illustration);
        if (questionsWithImages.length === 0 || questionsWithImages.length > 3) {
          throw new Error('Không nhận được số ảnh minh họa hợp lệ từ AI. Hãy thử tạo lại đề.');
        }
        normalizedQuestions = await Promise.all(normalizedQuestions.map(async (question) => (
          question.illustration
            ? { ...question, illustration: await compressQuestionIllustration(question.illustration) }
            : question
        )));
      }
      if (expectedTypes.length > 0) {
        const mismatchIndex = normalizedQuestions.findIndex((question, index) => question.type !== expectedTypes[index]);
        if (mismatchIndex >= 0) {
          throw new Error(
            `AI trả về dạng câu chưa đúng ở câu ${mismatchIndex + 1}: yêu cầu ${questionTypeLabel(expectedTypes[mismatchIndex])}, nhận ${questionTypeLabel(normalizedQuestions[mismatchIndex].type)}. Backend/API có thể chưa được cập nhật phiên bản hỗ trợ cấu trúc câu hỏi mới.`,
          );
        }
      }
      if (examMode && !isVietnamese) {
        normalizedQuestions = distributeQuestionPoints(normalizedQuestions, sectionPoints);
      }
      if (examMode  && isVietnamese) {
        const labels = vietnameseQuestionLabels(vietnameseCountsForAssessment, writingFormat, hasReadingSection, hasWritingSection);
        normalizedQuestions = normalizedQuestions.map((question, index) => ({
          ...question,
          question: getExamQuestionDisplay(question.question).question || question.question,
          ...(labels[index] ? { sectionLabel: labels[index] } : {}),
          points: vietnameseQuestionPoints[index],
        }));
      } else if (assessmentType === 'practice'  && isVietnamese) {
        const labels = vietnameseQuestionLabels(vietnameseCountsForAssessment, writingFormat, hasReadingSection, hasWritingSection);
        normalizedQuestions = normalizedQuestions.map((question, index) => ({
          ...question,
          question: getExamQuestionDisplay(question.question).question || question.question,
          ...(labels[index] ? { sectionLabel: labels[index] } : {}),
        }));
      }
      if (isVietnamese || isEnglish) {
        normalizedQuestions = normalizedQuestions.map((question) => {
          const split = splitExamPassage(question.question, subject, question.passage);
          const display = getExamQuestionDisplay(split.question);
          return split.passage ? { ...question, question: display.question, passage: split.passage } : { ...question, question: display.question };
        });
      }
      if (isVietnamese && hasReadingSection && !includeReadingNotes && readingMode === 'full-text') {
        normalizedQuestions = normalizedQuestions.map((question) => ({ ...question, passageNotes: undefined }));
      }
      if (isVietnamese && hasReadingSection && normalizedQuestions.length) {
        const suppliedPassage = readingMode === 'full-text' ? readingFullText.trim() : '';
        const suppliedMetadata = {
          ...(readingDetails.title.trim() ? { title: readingDetails.title.trim() } : {}),
          ...(includeReadingNotes && readingDetails.author.trim() ? { author: readingDetails.author.trim() } : {}),
          ...(includeReadingNotes && readingDetails.source.trim() ? { source: readingDetails.source.trim() } : {}),
          ...(includeReadingNotes && readingDetails.origin.trim() ? { origin: readingDetails.origin.trim() } : {}),
          ...(includeReadingNotes && readingDetails.position.trim() ? { position: readingDetails.position.trim() } : {}),
        };
        normalizedQuestions = normalizedQuestions.map((question, index) => index === 0 ? {
          ...question,
          ...(suppliedPassage ? { passage: suppliedPassage } : {}),
          ...(readingDetails.title.trim() ? { passageTitle: readingDetails.title.trim() } : {}),
          ...(Object.keys(suppliedMetadata).length
            ? { passageMetadata: { ...question.passageMetadata, ...suppliedMetadata } }
            : {}),
        } : question);
      }
      setQuestions(normalizedQuestions);
      if (assessmentType) {
        try {
          localStorage.setItem(assessmentDraftKey(assessmentType), JSON.stringify({
            id: generatedAssessmentId,
            topic: assessmentTopic,
            subject,
            readingMode,
            readingDetails,
            readingFullText,
            includeReadingNotes,
            grade,
            difficulty,
            numQuestions,
            englishDefaultsApplied: true,
            practiceFormat,
            vietnameseCounts,
            includeReading,
            includeWriting,
            generateImages,
            writingFormat,
            generalCounts,
            sectionPoints,
            writtenSection,
            paragraphSection,
            essaySection,
            sourceReferences: generatedSources,
            questions: normalizedQuestions,
            generation: result.generation,
            generationRequest: null,
            imageWarnings: result.imageWarnings ?? [],
          } satisfies GeneratedAssessmentDraft));
        } catch (draftError) {
          console.error('Không thể lưu bản xem trước đề đã tạo trong phiên này.', draftError);
        }
      }
    } catch (requestError) {
      const message = requestError instanceof Error
        ? requestError.message
        : 'Không thể kết nối tới AI server.';
      setError(/GoogleGenerativeAI Error|Request aborted|operation was aborted/i.test(message)
        ? 'AI phản hồi quá lâu hoặc kết nối bị gián đoạn. Hãy kiểm tra mạng rồi thử tạo lại.'
        : message);
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = (id: string) => {
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const getGeneratedQuestionSet = (title?: string): GeneratedQuestionSet => ({
    id: assessmentId,
    ...(title ? { title } : {}),
    topic: assessmentTopic.trim()
      || (isVietnamese  && hasWritingSection ? vietnameseWritingInstructions.slice(0, 80) : '')
      || (examMode ? writtenSection.trim().slice(0, 80) : topic),
    subject,
    grade,
    questions: distributedQuestions,
    ...(assessmentType ? {
      sections: distributedQuestions.reduce<NonNullable<GeneratedQuestionSet['sections']>>((result, question, index) => {
        const section = generatedQuestionSection(question, subject, index, distributedQuestions, sectionFallbackLabels[index]);
        if (!section.title) return result;
        let group = result.find((item) => item.title === section.title);
        if (!group) {
          group = { id: `generated-section-${result.length + 1}`, title: section.title, description: '', questionIds: [], questionType: question.type };
          result.push(group);
        }
        group.questionIds.push(question.id);
        return result;
      }, []),
    } : {}),
    sourceReferences,
    ...(generation ? { generation } : {}),
    ...(examMode ? {
      durationMinutes: getDefaultExamDurationMinutes(subject),
      structureSummary: examStructure,
      sectionPoints: !isVietnamese ? sectionPoints : undefined,
      writtenSection: hasWritingSection ? vietnameseWritingInstructions || writtenSection : '',
    } : {}),
  });

  const beginSaving = () => {
    if (examMode) {
      const dateLabel = new Date().toLocaleDateString('vi-VN');
      setSaveName(`Đề kiểm tra - ${subject} - ${grade} - ${dateLabel}`.slice(0, 200));
      setSaveNameError('');
      setSaveNameDialogOpen(true);
      return;
    }
    onSaveQuestions(getGeneratedQuestionSet());
  };

  const saveNamedExam = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = saveName.trim();
    if (!title || title.length > 200) {
      setSaveNameError('Tên đề phải có từ 1 đến 200 ký tự.');
      return;
    }
    setSavingAssessment(true);
    setSaveNameError('');
    try {
      await onSaveQuestions(getGeneratedQuestionSet(title));
      setSaveNameDialogOpen(false);
    } catch (saveError) {
      setSaveNameError(saveError instanceof Error ? saveError.message : 'Không thể lưu đề. Hãy thử lại.');
    } finally {
      setSavingAssessment(false);
    }
  };

  const handleExportPdf = async () => {
    const title = assessmentType === 'official'
      ? `Đề kiểm tra - ${subject} - ${grade}`
      : assessmentType === 'practice'
        ? `Bài tập - ${subject} - ${grade}`
        : `Câu hỏi - ${subject} - ${grade}`;
    try {
      const exported = await downloadEduFlowPdf({
        kind: assessmentType === 'official' ? 'exam' : 'quiz',
        title,
        subject,
        grade,
        questions: distributedQuestions.map((question, index) => ({
          question: getExamQuestionDisplay(question.question).question,
          passage: question.passage,
          passageTitle: question.passageTitle ?? (index === 0 ? readingDetails.title : undefined),
          passageFormat: question.passageFormat,
          passageMetadata: question.passageMetadata,
          passageNotes: question.passageNotes,
          points: question.points,
          type: question.type,
          sectionTitle: generatedQuestionSection(question, subject, index, distributedQuestions, sectionFallbackLabels[index]).title,
          options: question.options,
          answer: question.correctAnswer
            || question.options[question.correctIndex]
            || question.correctAnswers?.map((answer, index) => `${answer ? 'Đúng' : 'Sai'} - ${String.fromCharCode(97 + index)}`).join('; ')
            || '',
          explanation: question.explanation,
          ...(question.illustration?.dataUrl ? { imageDataUrl: question.illustration.dataUrl } : {}),
        })),
      });
      const url = URL.createObjectURL(exported.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = exported.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Không thể xuất PDF.');
    }
  };

  return (
    <div className="space-y-4 animate-fadeIn">
      {imageWarnings.length > 0  && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Câu hỏi đã được tạo và giữ lại. {imageWarnings.some((warning) => warning.status === 'provenance_recovery_required')
            ? 'Một ảnh đã tạo nhưng chưa được lưu an toàn, nên ảnh đó không được gắn vào câu hỏi.'
            : 'Một số ảnh minh họa không hoàn tất; bạn vẫn có thể lưu các câu hỏi.'}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:h-[calc(100dvh-14rem)] lg:min-h-0 lg:grid-cols-3 lg:grid-rows-1 lg:overflow-hidden">
        {/* Config panel */}
        <div className="lg:col-span-1 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pr-1">
          <div data-guide-target="teacher-lesson-builder-input" data-guide-large-target className="card p-4">

            {assessmentType && (
              <label className="mb-4 block min-w-0 border-b border-slate-100 pb-4 text-xs font-medium text-slate-600">
                Khối lớp
                <select value={grade} onChange={(event) => setGrade(event.target.value)} className="input-field mt-1 h-9 min-w-0 px-2 text-xs">
                  {['Khối 10', 'Khối 11', 'Khối 12'].map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
            )}

            <div className="space-y-3.5">
              {!assessmentType  && <div>
                <label className="text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                  Môn học
                </label>
                <select
                  value={subject}
                  onChange={(event) => {
                    const nextSubject = event.target.value;
                    setSubject(nextSubject);
                    setNumQuestions(nextSubject === 'Tiếng Anh' ? 40 : 5);
                    setPracticeFormat(nextSubject === 'Tiếng Anh' ? 'multiple-choice' : 'free');
                    setGeneralCounts(getDefaultGeneralCounts(nextSubject));
                    setSectionPoints(getDefaultSectionPoints(nextSubject));
                    setGenerateImages(false);
                    setQuestions([]);
                    setError('');
                    persistAssessmentDraft({
                      subject: nextSubject,
                      generalCounts: getDefaultGeneralCounts(nextSubject),
                      sectionPoints: getDefaultSectionPoints(nextSubject),
                      englishStructureApplied: true,
                      questions: [],
                      generateImages: false,
                    });
                  }}
                  className="input-field cursor-pointer"
                >
                  {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>}

              {assessmentType  && assignedSubjects.length > 1  && (
                <label className="block min-w-0 text-xs font-medium text-slate-600">Môn được phân công
                  <select
                    value={subject}
                    onChange={(event) => {
                      const nextSubject = event.target.value;
                      setSubject(nextSubject);
                      setNumQuestions(nextSubject === 'Tiếng Anh' ? 40 : 5);
                      setPracticeFormat(nextSubject === 'Tiếng Anh' ? 'multiple-choice' : 'free');
                      setGeneralCounts(getDefaultGeneralCounts(nextSubject));
                      setSectionPoints(getDefaultSectionPoints(nextSubject));
                      setGenerateImages(false);
                      setQuestions([]);
                      setError('');
                      persistAssessmentDraft({
                        subject: nextSubject,
                        generalCounts: getDefaultGeneralCounts(nextSubject),
                        sectionPoints: getDefaultSectionPoints(nextSubject),
                        englishStructureApplied: true,
                        questions: [],
                        generateImages: false,
                      });
                    }}
                    className="input-field mt-1 h-9 min-w-0 px-2 text-xs"
                  >
                    {assignedSubjects.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
              )}

              {assessmentType === 'practice'  && isVietnamese  && (
                <div className="grid gap-2 rounded-lg border border-blue-100 bg-blue-50/40 p-3 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={includeReading}
                      onChange={(event) => {
                        setIncludeReading(event.target.checked);
                        setQuestions([]);
                        persistAssessmentDraft({ includeReading: event.target.checked, questions: [] });
                      }}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Phần I: Đọc hiểu
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={includeWriting}
                      onChange={(event) => {
                        setIncludeWriting(event.target.checked);
                        setQuestions([]);
                        persistAssessmentDraft({ includeWriting: event.target.checked, questions: [] });
                      }}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Phần II: Viết
                  </label>
                </div>
              )}

              {!examMode  && !assessmentType  && <div>
                <label className="text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5 text-slate-400" />
                  Khối lớp
                </label>
                <select value={grade} onChange={(e) => setGrade(e.target.value)} className="input-field cursor-pointer">
                  {['Khối 10','Khối 11','Khối 12'].map((g) => <option key={g}>{g}</option>)}
                </select>
              </div>}

              {assessmentType  && isVietnamese  && !hasReadingSection ? null : <div>
                <label className="mb-2 flex items-center gap-2 text-base font-semibold text-slate-700">
                  <Target className="h-4 w-4 text-slate-400" />
                  {assessmentType  && isVietnamese ? 'Thông tin bài đọc hiểu' : 'Chủ đề / Nội dung'}
                </label>
                {assessmentType  && isVietnamese ? (
                  <VietnameseReadingInput
                    mode={readingMode}
                    details={readingDetails}
                    fullText={readingFullText}
                    onModeChange={(nextMode) => {
                      setReadingMode(nextMode);
                      persistAssessmentDraft({ readingMode: nextMode });
                    }}
                    onDetailChange={(field, value) => {
                      const nextDetails = { ...readingDetails, [field]: value };
                      setReadingDetails(nextDetails);
                      persistAssessmentDraft({ readingDetails: nextDetails });
                    }}
                    onFullTextChange={(value) => {
                      setReadingFullText(value);
                      persistAssessmentDraft({ readingFullText: value });
                    }}
                  />
                ) : (
                  <textarea
                    value={topic}
                    onChange={(event) => {
                      setTopic(event.target.value);
                      if (assessmentType) persistAssessmentDraft({ topic: event.target.value });
                    }}
                    placeholder={examMode
                      ? `Nhập phạm vi kiến thức môn ${subject} muốn kiểm tra...`
                      : `Ví dụ: ${subjectExamples.topic}`}
                    rows={4}
                    className="input-field min-h-32 resize-y text-base leading-relaxed placeholder:text-sm"
                  />
                )}
              </div>}

              {assessmentType && isVietnamese && hasReadingSection && (
                <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={includeReadingNotes}
                    onChange={(event) => {
                      setIncludeReadingNotes(event.target.checked);
                      persistAssessmentDraft({ includeReadingNotes: event.target.checked });
                    }}
                    className="h-4 w-4 accent-blue-600"
                  />
                  Có chú thích tác giả / nguồn / thông tin bổ sung về văn bản
                </label>
              )}

              {assessmentType  && isVietnamese  && (
                <section className="space-y-3 rounded-xl border border-blue-100 bg-blue-50/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-800">
                      {assessmentType === 'practice' ? 'Cấu trúc bài tập Ngữ văn' : 'Cấu trúc đề Ngữ văn'}
                    </h4>
                    <span className="text-xs font-semibold text-blue-700">{requestedQuestionCount} câu</span>
                  </div>
                  {hasReadingSection  && <div>
                    <p className="text-sm font-semibold text-slate-800">Phần I: Đọc hiểu</p>
                    {assessmentType === 'official' ? (
                      <div className="mt-1 space-y-1 text-sm text-slate-600">
                        <p>Câu 1-2: mức độ nhận biết</p>
                        <p>Câu 3-4: mức độ thông hiểu</p>
                        <p>Câu 5: mức độ vận dụng</p>
                      </div>
                    ) : (
                      <div className="mt-2 space-y-2">
                        {([
                          ['recognition', 'Mức độ nhận biết'],
                          ['comprehension', 'Mức độ thông hiểu'],
                          ['application', 'Mức độ vận dụng'],
                        ] as const).map(([key, label]) => (
                          <label key={key} className="flex items-center justify-between gap-3 text-xs text-slate-700">
                            {label}
                            <input
                              type="number"
                              min={0}
                              max={10}
                              value={vietnameseCounts[key]}
                              onChange={(event) => {
                                const nextCounts = {
                                  ...vietnameseCounts,
                                  [key]: Math.max(0, Math.min(10, Number(event.target.value) || 0)),
                                };
                                setVietnameseCounts(nextCounts);
                                setQuestions([]);
                                persistAssessmentDraft({ vietnameseCounts: nextCounts, questions: [] });
                              }}
                              className="input-field h-9 w-20 text-center"
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>}
                  {hasWritingSection  && <fieldset className="border-t border-blue-100 pt-2">
                    <legend className="mb-1.5 text-sm font-semibold text-slate-800">Phần II: Viết</legend>
                    {([
                      ['paragraph-and-essay', 'Viết đoạn văn + bài văn'],
                      ['essay-only', 'Chỉ viết bài văn'],
                    ] as const).map(([value, label]) => (
                      <label key={value} className="flex cursor-pointer items-center gap-2 py-1 text-xs text-slate-700">
                        <input
                          type="radio"
                          name="vietnamese-practice-writing-format"
                          value={value}
                          checked={writingFormat === value}
                          onChange={() => {
                            setWritingFormat(value);
                            setQuestions([]);
                            setError('');
                            persistAssessmentDraft({ writingFormat: value, questions: [] });
                          }}
                          className="accent-blue-600"
                        />
                        {label}
                      </label>
                    ))}
                  </fieldset>}
                  {vietnamesePracticeQuestionCountInvalid  && (
                    <p role="alert" className="text-xs font-medium text-rose-700">
                      Chọn ít nhất một phần và thiết lập tổng cộng 1-10 câu. Hiện có {totalExamQuestions} câu.
                    </p>
                  )}
                  {hasWritingSection  && <div className="border-t border-blue-100 pt-2">
                    <p className="mb-2 text-sm font-semibold text-slate-700">Thông tin phần đoạn/bài văn</p>
                    <VietnameseWritingInputs
                      writingFormat={writingFormat}
                      paragraphSection={paragraphSection}
                      essaySection={essaySection}
                      onParagraphChange={(value) => {
                        setParagraphSection(value);
                        persistAssessmentDraft({ paragraphSection: value });
                      }}
                      onEssayChange={(value) => {
                        setEssaySection(value);
                        setWrittenSection(value);
                        persistAssessmentDraft({ essaySection: value, writtenSection: value });
                      }}
                    />
                  </div>}
                </section>
              )}

              {assessmentType === 'official'  && !isVietnamese  && (
                <div className="space-y-2.5 rounded-xl border border-blue-100 bg-blue-50/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-800">Cấu trúc đề</h4>
                    <span className="text-xs font-semibold text-blue-700">{totalExamQuestions} câu</span>
                  </div>
                  {isVietnamese ? (
                    <div className="space-y-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-800">Phần I: Đọc hiểu</p>
                        <div className="mt-1 space-y-1 text-sm text-slate-600">
                          <p>Câu 1-2: mức độ nhận biết</p>
                          <p>Câu 3-4: mức độ thông hiểu</p>
                          <p>Câu 5: mức độ vận dụng</p>
                        </div>
                      </div>
                      <fieldset className="border-t border-blue-100 pt-2">
                        <legend className="mb-1.5 text-sm font-semibold text-slate-800">Phần II: Viết</legend>
                        {([
                          ['paragraph-and-essay', 'Viết đoạn văn + bài văn'],
                          ['essay-only', 'Chỉ viết bài văn'],
                        ] as const).map(([value, label]) => (
                          <label key={value} className="flex cursor-pointer items-center gap-2 py-1 text-xs text-slate-700">
                            <input
                              type="radio"
                              name="vietnamese-writing-format"
                              value={value}
                              checked={writingFormat === value}
                              onChange={() => {
                                setWritingFormat(value);
                                setQuestions([]);
                                setError('');
                                persistAssessmentDraft({ writingFormat: value, questions: [] });
                              }}
                              className="accent-blue-600"
                            />
                            {label}
                          </label>
                        ))}
                      </fieldset>
                      <p className="rounded-md bg-white/80 px-2.5 py-2 text-xs text-slate-600">
                        Phân bổ mặc định 10 điểm: Đọc hiểu 4 điểm, Viết 6 điểm.
                      </p>
                      <div className="border-t border-blue-100 pt-2">
                        <p className="mb-2 text-sm font-semibold text-slate-700">Thông tin phần đoạn/bài văn</p>
                        <VietnameseWritingInputs
                          writingFormat={writingFormat}
                          paragraphSection={paragraphSection}
                          essaySection={essaySection}
                          onParagraphChange={(value) => {
                            setParagraphSection(value);
                            persistAssessmentDraft({ paragraphSection: value });
                          }}
                          onEssayChange={(value) => {
                            setEssaySection(value);
                            setWrittenSection(value);
                            persistAssessmentDraft({ essaySection: value, writtenSection: value });
                          }}
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2">
                        {([
                          ['multipleChoice', 'Trắc nghiệm ABCD'],
                          ['trueFalse', 'Đúng / Sai - 4 ý a, b, c, d mỗi câu'],
                          ['shortAnswer', 'Trả lời ngắn'],
                          ['essay', 'Câu hỏi tự luận'],
                        ] as const).map(([key, label]) => (
                          <label key={key} className="flex items-center justify-between gap-3 text-sm text-slate-700">
                            {label}
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={generalCounts[key]}
                              onChange={(event) => {
                                const nextCounts = {
                                  ...generalCounts,
                                  [key]: Math.max(0, Math.min(100, Number(event.target.value) || 0)),
                                };
                                setGeneralCounts(nextCounts);
                                setQuestions([]);
                                persistAssessmentDraft({ generalCounts: nextCounts, questions: [] });
                              }}
                              className="input-field h-9 w-20 text-center"
                            />
                          </label>
                        ))}
                      </div>
                      <div className="space-y-2 border-t border-blue-100 pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-800">Tổng điểm từng phần</p>
                          <span className={`text-xs font-bold ${sectionPointsValid ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {totalSectionPoints.toFixed(2)} / 10 điểm
                          </span>
                        </div>
                        {([
                          ['multiple-choice', 'Phần I - Trắc nghiệm ABCD'],
                          ['true-false', 'Phần II - Đúng / Sai'],
                          ['short-answer', 'Phần III - Trả lời ngắn'],
                          ['essay', 'Phần IV - Câu hỏi tự luận'],
                        ] as const).map(([type, label]) => (
                          <label key={type} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-2 text-xs text-slate-700">
                            <span>{label} <span className="text-slate-400">({sectionCounts[type]} câu - {sectionCounts[type] ? (sectionPoints[type] / sectionCounts[type]).toFixed(2) : '0.00'} điểm/câu)</span></span>
                            <input
                              type="number"
                              min={0}
                              max={10}
                              step={0.25}
                              value={sectionPoints[type]}
                              onChange={(event) => setSectionPoints((current) => ({
                                ...current,
                                [type]: Math.max(0, Number(event.target.value) || 0),
                              }))}
                              aria-label={`${label}, tổng điểm phần`}
                              className="input-field h-9 w-20 text-center"
                            />
                          </label>
                        ))}
                        {!sectionPointsValid  && (
                          <p className="text-xs font-medium text-rose-700">
                            Tổng điểm phải bằng 10; phần có câu hỏi cần điểm lớn hơn 0 và phần trống cần đặt 0.
                          </p>
                        )}
                        {questions.length > 0  && !generatedStructureMatches  && (
                          <p className="text-xs font-medium text-rose-700">
                            Số câu đã thay đổi; hãy tạo lại đề trước khi lưu.
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {!examMode  && !assessmentType  && <div>
                <label className="text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-slate-400" />
                  Mức độ khó
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {difficulties.map((d) => (
                    <button
                      key={d.value}
                      onClick={() => setDifficulty(d.value)}
                      className={`px-2 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                        difficulty === d.value ? d.activeClass : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>}

              {!examMode  && (!assessmentType || (assessmentType === 'practice'  && !isVietnamese))  && <div>
                <label className="text-sm font-medium text-slate-600 mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    Số câu {isEnglish  && <span className="text-xs font-normal text-slate-400">(mặc định 40 trắc nghiệm)</span>}
                    {assessmentType === 'practice'  && !isEnglish  && <span className="text-xs font-normal text-slate-400">(5–10)</span>}
                  </span>
                  <span className="text-blue-600 font-semibold tabular-nums">{numQuestions}</span>
                </label>
                <input
                  type="range"
                  min={assessmentType === 'practice'  && !isEnglish ? 5 : isEnglish ? 1 : 3}
                  max={assessmentType === 'practice'  && !isEnglish ? 10 : isEnglish ? 50 : 15}
                  value={numQuestions}
                  onChange={(e) => setNumQuestions(Number(e.target.value))}
                  className="w-full accent-blue-600 cursor-pointer"
                />
                <div className="flex justify-between text-sm text-slate-400 mt-0.5">
                  <span>{assessmentType === 'practice'  && !isEnglish ? 5 : isEnglish ? 1 : 3}</span>
                  <span>{assessmentType === 'practice'  && !isEnglish ? 10 : isEnglish ? 50 : 15}</span>
                </div>
              </div>}

              {examQuestionLimitExceeded  && <p role="alert" className="text-sm text-rose-700">Đề thi tối đa 50 câu. Hãy giảm số câu trong cấu trúc đề.</p>}
              {examMode  && isMathematicsSubject(subject)  && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <label className="flex cursor-pointer items-start gap-2 text-sm font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={draftHydrated  && generateImages}
                      disabled={generating || !draftHydrated}
                      onChange={(event) => {
                        const enabled = event.target.checked;
                        setGenerateImages(enabled);
                        persistAssessmentDraft({ generateImages: enabled });
                      }}
                      className="mt-0.5 accent-blue-600"
                    />
                    <span>Tạo ảnh minh họa cho một số bài toán thực tế (tối đa 3 ảnh)</span>
                  </label>
                </div>
              )}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <label className="flex cursor-pointer items-start gap-2 text-sm font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={useWebGrounding}
                    disabled={generating}
                    onChange={(event) => setUseWebGrounding(event.target.checked)}
                    className="mt-0.5 accent-blue-600"
                  />
                  <span>Tra cứu nguồn web khi tạo đề</span>
                </label>
                <p className="mt-1 pl-6 text-xs text-slate-600">
                  Bật để Gemini tra cứu và ghi tối đa 3 link nguồn; tắt để AI tự tạo theo chủ đề/nội dung bạn nhập.
                </p>
              </div>
              <button data-guide-target="teacher-lesson-builder-generate" onClick={handleGenerate} disabled={!draftHydrated || (!(assessmentType  && isVietnamese  && !hasReadingSection)  && !assessmentTopic.trim()  && !(examMode  && !isVietnamese  && writtenSection.trim())) || generating || vietnamesePracticeQuestionCountInvalid || (examMode  && (totalExamQuestions === 0 || examQuestionLimitExceeded || (!isVietnamese  && !sectionPointsValid)))} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
                {generating ? (
                  <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Đang tạo...</>
                ) : (
                  <><Wand2 className="w-3.5 h-3.5" /> {assessmentType === 'official' ? 'Tạo bài kiểm tra' : assessmentType === 'practice' ? 'Tạo bài tập' : 'Tạo câu hỏi'}</>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Results */}
        <div data-guide-target="teacher-lesson-builder-content" data-guide-large-target className="lg:col-span-2 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pr-1">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-800">
              {assessmentType === 'official' ? 'Xem trước bài kiểm tra chính thức' : assessmentType === 'practice' ? 'Xem trước bài tập tự luyện' : 'Kết quả tạo câu hỏi'}
            </h3>
            {assessmentType  &&             <span className="text-xs text-slate-500">{requestedQuestionCount} câu</span>}
          </div>
          {generating ? (
            <GeneratingSkeleton num={requestedQuestionCount} generateImages={generateImages  && examMode  && isMathematicsSubject(subject)} />
          ) : error ? (
            <div className="card p-10 text-center text-sm text-rose-600">{error}</div>
          ) : questions.length > 0 ? (
            <div className="space-y-3">
              <div className="card px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-md bg-green-50 flex items-center justify-center">
                    <Check className="w-4 h-4 text-green-600" />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-800 text-sm">{assessmentType === 'official' ? 'Đã tạo đề kiểm tra' : assessmentType === 'practice' ? 'Đã tạo bài tập tự luyện' : `Đã tạo ${questions.length} câu hỏi`}</p>
                  </div>
                </div>
                <div data-guide-target="teacher-lesson-builder-output-actions" className="flex flex-wrap items-center justify-end gap-3">
                  <button onClick={handleGenerate} className="btn-ghost">
                    <RefreshCw className="w-3.5 h-3.5" /> Tạo lại
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    title="Mở hộp thoại in để lưu câu hỏi, đáp án và hình ảnh thành PDF"
                    className="btn-outline"
                  >
                    <Download className="w-3.5 h-3.5" /> Xuất PDF
                  </button>
                  <button
                    disabled={!draftHydrated || (examMode && !isVietnamese && (!sectionPointsValid || !generatedStructureMatches))}
                    onClick={beginSaving}
                    data-guide-target="teacher-lesson-builder-save"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" /> {saveLabel}
                  </button>
                </div>
              </div>

              <section className="card space-y-2 p-4">
                <h4 className="text-sm font-semibold text-slate-800">Nguồn tạo nội dung</h4>
                {sourceReferences.length > 0 ? (
                  <>
                    <p className="text-sm text-slate-600">AI đã tra cứu web; các nguồn chính được rút gọn tối đa 3 link.</p>
                    <ul className="list-inside list-disc space-y-1 text-sm">
                      {sourceReferences.slice(0, 3).map((source) => (
                      <li key={source.url}>
                        <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">
                          {source.title}
                        </a>
                      </li>
                      ))}
                    </ul>
                  </>
                ) : generation?.sourceStatus === 'no_grounded_sources' ? (
                  <p className="text-sm text-slate-600">Đã tra cứu web nhưng không có link nguồn cụ thể được ghi nhận.</p>
                ) : (
                  <p className="text-sm text-slate-600">AI tự tạo theo chủ đề/nội dung bạn nhập; không tra cứu web.</p>
                )}
              </section>

              {examMode  && isVietnamese  && (
                <div className="card grid gap-2 p-3 text-xs sm:grid-cols-2">
                  {hasReadingSection  && (
                    <div>
                      <p className="font-semibold text-slate-800">Phần I: Đọc hiểu - {vietnameseReadingPointTotal.toFixed(2)} điểm</p>
                      <p className="mt-1 text-slate-600">Câu 1-2: nhận biết · Câu 3-4: thông hiểu · Câu 5: vận dụng</p>
                    </div>
                  )}
                  {hasWritingSection  && (
                    <div>
                      <p className="font-semibold text-slate-800">Phần II: Viết - {vietnameseWritingPointTotal.toFixed(2)} điểm</p>
                      <p className="mt-1 text-slate-600">
                        {writingFormat === 'paragraph-and-essay'
                          ? `Viết đoạn văn (${vietnameseQuestionPoints[hasReadingSection ? 5 : 0]?.toFixed(2)} điểm) + bài văn (${vietnameseQuestionPoints[hasReadingSection ? 6 : 1]?.toFixed(2)} điểm)`
                          : `Chỉ viết bài văn (${vietnameseWritingPointTotal.toFixed(2)} điểm)`}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {questions.map((q, i) => {
                const expanded = expandedId === q.id;
                const editing = editingQuestionId === q.id;
                const displayedQuestion = distributedQuestions[i];
                const display = getExamQuestionDisplay(q.question);
                const split = splitExamPassage(display.question, subject, q.passage);
                const section = generatedQuestionSection(q, subject, i, questions, sectionFallbackLabels[i]);
                const previousSection = i > 0
                  ? generatedQuestionSection(questions[i - 1], subject, i - 1, questions, sectionFallbackLabels[i - 1])
                  : null;
                const showSection = Boolean(section.title && section.title !== previousSection?.title);
                const passageAlreadyShown = split.passage && questions.slice(0, i).some((previous) => (
                  splitExamPassage(getExamQuestionDisplay(previous.question).question, subject, previous.passage).passage === split.passage
                ));
                return (
                  <div key={q.id} className="space-y-2">
                    {showSection && <h3 className="px-1 text-sm font-bold uppercase text-slate-900">{section.title}</h3>}
                    {split.passage && !passageAlreadyShown && (
                      <div className="card space-y-2 p-4 text-sm leading-7 text-slate-800">
                        <div className="whitespace-pre-wrap"><MathText text={split.passage} enableGfm /></div>
                        {q.passageNotes && (!isVietnamese || includeReadingNotes) && <div className="border-t border-slate-100 pt-2 text-xs italic text-slate-600"><MathText text={q.passageNotes} enableGfm /></div>}
                      </div>
                    )}
                  <div key={q.id} className="card overflow-hidden">
                    <div className="p-4">
                      <div className="flex items-start gap-2.5">
                        <span className="w-6 h-6 rounded-md bg-slate-100 text-slate-600 font-semibold text-sm flex items-center justify-center shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="mb-2 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="mb-1 text-[0.6875rem] font-semibold text-blue-700">
                                {questionTypeLabel(q.type)}{examMode  && ` - ${Number(displayedQuestion.points?.toFixed(2) ?? 0)} điểm`}
                                {section.level && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5">{section.level}</span>}
                              </p>
                              {editing ? (
                                <div className="mt-2">
                                  {isVietnamese && i === 0 && (
                                    <label className="mb-3 block text-sm font-medium text-slate-700">
                                      Đoạn văn / ngữ liệu
                                      <textarea className="input-field mt-1 min-h-32" value={split.passage} onChange={(event) => updateQuestion(q.id, { passage: event.target.value })} />
                                    </label>
                                  )}
                                  <p className="text-sm font-medium text-slate-700">Nội dung câu hỏi</p>
                                  <MathAnswerEditor
                                    keyboardSubject={subject}
                                    value={split.question}
                                    onChange={(value) => updateQuestion(q.id, {
                                      question: value,
                                      ...(!q.sectionLabel && display.section ? { sectionLabel: q.question.slice(0, q.question.indexOf(display.question)).trim() } : {}),
                                    })}
                                    onBlur={() => undefined}
                                    editable
                                    allowTables
                                    ariaLabel={`Nội dung câu hỏi ${i + 1}`}
                                  />
                                </div>
                              ) : (
                                <MathText text={split.question} enableGfm className="font-medium text-slate-800 text-sm leading-relaxed" />
                              )}
                            </div>
                          </div>
                          {q.illustration  && (
                            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/60 p-2.5">
                              <img
                                src={q.illustration.dataUrl}
                                alt={q.illustration.alt}
                                className="mx-auto max-h-64 max-w-full rounded-md object-contain"
                              />
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="text-amber-800">Ảnh AI tạo — vui lòng kiểm tra trước khi sử dụng.</span>
                                <button
                                  type="button"
                                  onClick={() => updateQuestion(q.id, { illustration: undefined })}
                                  className="font-semibold text-rose-700 hover:text-rose-900"
                                >
                                  Bỏ ảnh
                                </button>
                              </div>
                            </div>
                          )}
                          {q.type === 'multiple-choice'  && <div className="mt-2.5 space-y-1.5">
                            {q.options.map((opt, j) => (
                              editing ? (
                                <div key={j} className="flex items-start gap-2 rounded-md border border-blue-100 bg-blue-50/40 p-2.5">
                                  <label className="flex shrink-0 items-center gap-1.5 pt-2 text-xs font-medium text-slate-600">
                                    <input
                                      type="radio"
                                      name={`correct-answer-${q.id}`}
                                      checked={q.correctIndex === j}
                                      onChange={() => updateQuestion(q.id, {
                                        correctIndex: j,
                                        correctAnswer: q.options[j],
                                      })}
                                      aria-label={`Chọn phương án ${String.fromCharCode(65 + j)} là đáp án đúng`}
                                      className="accent-blue-600"
                                    />
                                    {String.fromCharCode(65 + j)}
                                  </label>
                                  <div className="min-w-0 flex-1">
                                    <MathAnswerEditor
                                      keyboardSubject={subject}
                                      value={opt}
                                      onChange={(value) => {
                                        const options = q.options.map((option, index) => index === j ? value : option);
                                        updateQuestion(q.id, {
                                          options,
                                          correctAnswer: q.correctIndex === j ? value : q.correctAnswer,
                                        });
                                      }}
                                      onBlur={() => undefined}
                                      editable
                                      compact
                                      ariaLabel={`Nội dung phương án ${String.fromCharCode(65 + j)}`}
                                    />
                                  </div>
                                </div>
                              ) : (
                              <div
                                key={j}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-sm border transition-colors ${
                                  expanded  && j === q.correctIndex
                                    ? 'bg-green-50 border-green-200'
                                    : 'bg-slate-50 border-transparent'
                                }`}
                              >
                                <span className={`w-5 h-5 rounded flex items-center justify-center text-sm font-semibold shrink-0 ${
                                  expanded  && j === q.correctIndex ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-500'
                                }`}>
                                  {String.fromCharCode(65 + j)}
                                </span>
                                <MathText
                                  text={opt}
                                  enableGfm
                                  className={`min-w-0 flex-1 ${expanded  && j === q.correctIndex ? 'text-green-800 font-medium' : 'text-slate-600'}`}
                                />
                                {expanded  && j === q.correctIndex  && <Check className="w-3.5 h-3.5 text-green-600 ml-auto" />}
                              </div>
                              )
                            ))}
                          </div>}
                          {q.type === 'true-false'  && <div className="mt-2.5 space-y-1.5">
                            {q.options.map((statement, statementIndex) => editing ? (
                              <div key={statementIndex} className="flex items-center gap-2 rounded-md border border-blue-100 bg-blue-50/40 p-2.5">
                                <span className="shrink-0 text-sm font-semibold text-slate-500">{String.fromCharCode(97 + statementIndex)}.</span>
                                <div className="min-w-0 flex-1">
                                  <MathAnswerEditor
                                    keyboardSubject={subject}
                                    value={statement}
                                    onChange={(value) => {
                                      const options = q.options.map((option, index) => index === statementIndex ? value : option);
                                      updateQuestion(q.id, { options });
                                    }}
                                    onBlur={() => undefined}
                                    editable
                                    compact
                                    ariaLabel={`Nội dung nhận định ${String.fromCharCode(97 + statementIndex)}`}
                                  />
                                </div>
                                <select
                                  value={q.correctAnswers?.[statementIndex] ? 'true' : 'false'}
                                  onChange={(event) => {
                                    const correctAnswers = q.options.map((_, index) => (
                                      index === statementIndex
                                        ? event.target.value === 'true'
                                        : q.correctAnswers?.[index] ?? false
                                    ));
                                    updateQuestion(q.id, {
                                      correctAnswers,
                                      correctAnswer: correctAnswers
                                        .map((answer, index) => `${String.fromCharCode(97 + index)} ${answer ? 'Đúng' : 'Sai'}`)
                                        .join('; '),
                                    });
                                  }}
                                  aria-label={`Đáp án nhận định ${String.fromCharCode(97 + statementIndex)}`}
                                  className="input-field h-9 w-24 shrink-0 text-sm"
                                >
                                  <option value="true">Đúng</option>
                                  <option value="false">Sai</option>
                                </select>
                              </div>
                            ) : (
                              <div key={statementIndex} className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-sm ${
                                expanded ? q.correctAnswers?.[statementIndex] ? 'border-green-200 bg-green-50' : 'border-rose-100 bg-rose-50' : 'border-transparent bg-slate-50'
                              }`}>
                                <span className="shrink-0 font-semibold text-slate-500">{String.fromCharCode(97 + statementIndex)}.</span>
                                <MathText text={statement} enableGfm className="min-w-0 flex-1 text-slate-700" />
                                {expanded  && <span className="shrink-0 text-xs font-semibold">{q.correctAnswers?.[statementIndex] ? 'Đúng' : 'Sai'}</span>}
                              </div>
                            ))}
                          </div>}

                          {expanded  && (
                            <div className="mt-2.5 p-3 rounded-md bg-amber-50 border border-amber-100 animate-fadeIn">
                              {editing ? (
                                <div className="space-y-3">
                                  {q.type !== 'multiple-choice'  && q.type !== 'true-false'  && (
                                    <label className="block space-y-1.5 text-sm font-semibold text-amber-800">
                                      Đáp án tham khảo
                                      <MathAnswerEditor
                                        keyboardSubject={subject}
                                        value={q.correctAnswer ?? ''}
                                        onChange={(value) => updateQuestion(q.id, { correctAnswer: value })}
                                        onBlur={() => undefined}
                                        editable
                                        ariaLabel={`Đáp án tham khảo câu ${i + 1}`}
                                      />
                                    </label>
                                  )}
                                  <label className="block space-y-1.5 text-sm font-semibold text-amber-800">
                                    Giải thích
                                    <MathAnswerEditor
                                      keyboardSubject={subject}
                                      value={q.explanation}
                                      onChange={(value) => updateQuestion(q.id, { explanation: value })}
                                      onBlur={() => undefined}
                                      editable
                                      compact
                                      ariaLabel={`Giải thích câu ${i + 1}`}
                                    />
                                  </label>
                                </div>
                              ) : (
                                <div className="flex items-start gap-2">
                                  <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                                  <div>
                                    {q.type !== 'multiple-choice'  && q.type !== 'true-false'  && (
                                      <>
                                        <p className="text-sm font-semibold text-amber-700 mb-0.5">Đáp án tham khảo</p>
                                        <MathText text={q.correctAnswer ?? ''} enableGfm className="mb-2 text-sm text-amber-900/80 leading-relaxed" />
                                      </>
                                    )}
                                    <p className="text-sm font-semibold text-amber-700 mb-0.5">Giải thích</p>
                                    <MathText text={q.explanation} enableGfm className="text-sm text-amber-900/80 leading-relaxed" />
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between px-4 py-2 border-t border-slate-100 bg-slate-50/50">
                      <button
                        onClick={() => setExpandedId(expanded ? null : q.id)}
                        disabled={editing}
                        className="flex items-center gap-1 text-sm font-medium text-slate-500 transition-colors hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        {expanded ? 'Thu gọn' : 'Xem đáp án'}
                      </button>
                      <div className="flex items-center gap-0.5">
                        {editing ? (
                          <>
                            <button onClick={cancelEditingQuestion} className="rounded px-2 py-1 text-sm font-medium text-slate-600 hover:bg-white">
                              Hủy
                            </button>
                            <button
                              onClick={() => {
                                persistAssessmentDraft({ questions });
                                setEditingQuestionId(null);
                                setOriginalQuestion(null);
                              }}
                              className="rounded bg-blue-600 px-2.5 py-1 text-sm font-semibold text-white hover:bg-blue-700"
                            >
                              Lưu
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => startEditingQuestion(q)}
                              disabled={editingQuestionId !== null}
                              aria-label={`Chỉnh sửa câu ${i + 1}`}
                              className="rounded px-2 py-1 text-sm font-medium text-blue-700 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Chỉnh sửa
                            </button>
                            <button onClick={() => handleCopy(q.id)} aria-label={`Sao chép câu ${i + 1}`} className="p-1.5 rounded text-slate-400 hover:bg-white hover:text-blue-600 transition-colors">
                              {copiedId === q.id ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                            <button aria-label={`Xóa câu ${i + 1}`} className="p-1.5 rounded text-slate-400 hover:bg-white hover:text-rose-500 transition-colors">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  </div>
                );
              })}
              <div id="ai-quiz-pdf" className="quiz-pdf-print-only" aria-hidden="true">
                <header className="mb-6 border-b border-slate-400 pb-3">
                  <h1 className="text-xl font-bold">
                    {assessmentType === 'official'
                      ? 'Đề kiểm tra'
                      : assessmentType === 'practice' ? 'Bài tập tự luyện' : 'Câu hỏi'}
                  </h1>
                  <p className="mt-1 text-sm">{subject} · {grade}{topic ? ` · ${topic}` : ''}</p>
                  {examMode  && examStructure.length > 0  && (
                    <ul className="mt-2 list-disc pl-5 text-sm">
                      {examStructure.map((section) => <li key={section}>{section}</li>)}
                    </ul>
                  )}
                </header>
                <section aria-label="Nội dung câu hỏi">
                  {questions.map((question, index) => {
                    const displayedQuestion = distributedQuestions[index];
                    return (
                      <article key={question.id} className="quiz-pdf-question">
                        <p className="text-xs font-semibold">
                          Câu {index + 1} · {questionTypeLabel(question.type)}
                          {examMode  && ` · ${Number(displayedQuestion?.points?.toFixed(2) ?? 0)} điểm`}
                        </p>
                        <div className="mt-1 text-sm leading-6">
                          <MathText text={question.question} enableGfm />
                        </div>
                        {question.illustration  && (
                          <img
                            src={question.illustration.dataUrl}
                            alt={question.illustration.alt}
                            className="mx-auto mt-3 max-h-64 max-w-full object-contain"
                          />
                        )}
                        {question.type === 'multiple-choice'  && (
                          <ol className="mt-2 list-[upper-alpha] space-y-1 pl-6 text-sm">
                            {question.options.map((option, optionIndex) => (
                              <li key={optionIndex}><MathText text={option} enableGfm /></li>
                            ))}
                          </ol>
                        )}
                        {question.type === 'true-false'  && (
                          <ol className="mt-2 list-[lower-alpha] space-y-1 pl-6 text-sm">
                            {question.options.map((statement, statementIndex) => (
                              <li key={statementIndex}><MathText text={statement} enableGfm /></li>
                            ))}
                          </ol>
                        )}
                      </article>
                    );
                  })}
                </section>
                <section className="quiz-pdf-answer-key" aria-label="Đáp án và giải thích">
                  <h2 className="mb-3 text-lg font-bold">Đáp án và giải thích</h2>
                  {questions.map((question, index) => (
                    <article key={question.id} className="quiz-pdf-question">
                      <h3 className="font-semibold">Câu {index + 1}</h3>
                      {question.type === 'multiple-choice' ? (
                        <p className="mt-1 text-sm">
                          Đáp án: {String.fromCharCode(65 + question.correctIndex)}
                          {question.options[question.correctIndex]  && (
                            <> · <MathText text={question.options[question.correctIndex]} enableGfm /></>
                          )}
                        </p>
                      ) : question.type === 'true-false' ? (
                        <ol className="mt-1 list-[lower-alpha] pl-6 text-sm">
                          {question.options.map((statement, statementIndex) => (
                            <li key={statementIndex}>
                              <MathText text={statement} enableGfm /> — {question.correctAnswers?.[statementIndex] ? 'Đúng' : 'Sai'}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <div className="mt-1 text-sm">
                          <p className="font-medium">Đáp án tham khảo</p>
                          <MathText text={question.correctAnswer ?? ''} enableGfm />
                        </div>
                      )}
                      {question.explanation  && (
                        <div className="mt-2 text-sm">
                          <p className="font-medium">Giải thích</p>
                          <MathText text={question.explanation} enableGfm />
                        </div>
                      )}
                    </article>
                  ))}
                </section>
              </div>
            </div>
          ) : (
            <EmptyState assessmentType={assessmentType} />
          )}
        </div>
      </div>
      {saveNameDialogOpen  && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4"
          onMouseDown={(event) => {
            if (!savingAssessment  && event.target === event.currentTarget) setSaveNameDialogOpen(false);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-exam-title"
            onSubmit={saveNamedExam}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
          >
            <h2 id="save-exam-title" className="text-lg font-bold text-slate-900">Đặt tên đề kiểm tra</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">
              Tên đề được lưu riêng với chủ đề/nội dung dài của đề.
            </p>
            <label htmlFor="save-exam-name" className="mt-4 block text-sm font-semibold text-slate-700">
              Tên đề
            </label>
            <input
              id="save-exam-name"
              autoFocus
              required
              maxLength={200}
              value={saveName}
              onChange={(event) => {
                setSaveName(event.target.value);
                setSaveNameError('');
              }}
              aria-describedby={saveNameError ? 'save-exam-name-error' : 'save-exam-name-hint'}
              className="input-field mt-1.5"
              placeholder="Ví dụ: Kiểm tra giữa kỳ - Toán 11"
            />
            <p id="save-exam-name-hint" className="mt-1 text-xs text-slate-500">Tối đa 200 ký tự.</p>
            {saveNameError  && <p id="save-exam-name-error" role="alert" className="mt-2 text-sm text-rose-700">{saveNameError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingAssessment}
                onClick={() => setSaveNameDialogOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={!saveName.trim() || savingAssessment}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {savingAssessment ? 'Đang lưu...' : 'Lưu đề'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function GeneratingSkeleton({ num, generateImages }: { num: number; generateImages: boolean }) {
  return (
    <div role="status" aria-live="polite" className="card flex min-h-[400px] flex-col items-center justify-center px-6 py-10 text-center">
      <RefreshCw className="h-10 w-10 animate-spin text-blue-600" aria-hidden="true" />
      <p className="mt-5 text-lg font-bold text-slate-900">AI đang soạn {num} câu hỏi</p>
      <p className="mt-2 max-w-md text-sm leading-6 text-slate-600">
        Đang phân tích nội dung và tạo đề{generateImages ? ', sau đó tạo tối đa 3 ảnh minh họa' : ''}. Đề có nhiều câu hỏi có thể cần thêm thời gian.
      </p>
    </div>
  );
}

function EmptyState({ assessmentType }: { assessmentType?: 'practice' | 'official' }) {
  return (
    <div className="card p-10 flex flex-col items-center text-center min-h-[400px] justify-center">
      <div className="w-14 h-14 rounded-md bg-slate-100 flex items-center justify-center">
        <Wand2 className="w-6 h-6 text-slate-400" />
      </div>
      <h3 className="text-base font-semibold text-slate-800 mt-4">
        {assessmentType === 'official' ? 'Tạo bài kiểm tra chính thức bằng AI' : assessmentType === 'practice' ? 'Tạo bài tập tự luyện bằng AI' : 'Tạo câu hỏi trắc nghiệm bằng AI'}
      </h3>
      <p className="text-sm text-slate-400 mt-1.5 max-w-sm">
        Nhập chủ đề và cấu hình bộ đề ở bảng bên trái. AI sẽ tạo câu hỏi kèm đáp án và giải thích.
      </p>
    </div>
  );
}

function MathText({
  text,
  className = '',
  enableGfm = false,
}: {
  text: string;
  className?: string;
  enableGfm?: boolean;
}) {
  if (enableGfm) return <SharedMathText text={text} className={className} enableGfm />;
  return (
    <div className={className}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeInlineMathLayout, rehypeKatex]}
        components={{
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto">
              <table className="min-w-full border-collapse text-left">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border border-slate-200 px-3 py-1.5">{children}</td>
          ),
        }}
      >
        {normalizeGeneratedQuestionText(text)}
      </ReactMarkdown>
    </div>
  );
}
