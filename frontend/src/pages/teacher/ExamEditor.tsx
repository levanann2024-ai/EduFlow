import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Eye, FileCheck2, FileText, LoaderCircle, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { rehypeInlineMathLayout } from '@/utils/rehypeInlineMathLayout';
import { isReadingSubject, splitExamPassage } from '../../../../shared/examPassage.mjs';
import { getDefaultExamDurationMinutes } from '../../../../shared/examDuration.mjs';
import { MathAnswerEditor } from '@/components/MathAnswerEditor';
import { MathText as SharedMathText } from '@/components/MathText';
import { ProvenancePanel } from '@/components/ProvenancePanel';
import { authenticatedFetch } from '@/auth/authApi';
import { ExamAnswerTourDemo } from './ExamAnswerTourDemo';
import {
  downloadEduFlowPdf,
  restoreTeacherAssessmentContentVersion,
} from '@/api/schoolApi';
import {
  defaultAssessmentSections,
  normalizeAssessmentSections,
  type AssessmentSection,
  type ExamQuestion,
  type ExamQuestionType,
  type SavedExam,
} from '@/pages/teacher/assessmentStorage';

const questionTypeLabels: Record<ExamQuestionType, string> = {
  'multiple-choice': 'Trắc nghiệm nhiều phương án lựa chọn',
  'true-false': 'Trắc nghiệm lựa chọn đúng sai',
  'short-answer': 'Câu hỏi trắc nghiệm trả ngắn',
  essay: 'Câu hỏi tự luận',
};

const romanNumbers = ['I', 'II', 'III', 'IV', 'V', 'VI'];

type StructureSetupPart = {
  questionCount: number;
  category: ExamQuestionType | 'other';
  questionType: ExamQuestionType;
};

type LiteratureSetupPart = {
  category: 'reading' | 'writing';
  questionCount: number;
};

type DemoStructurePart = {
  questionCount: number;
  questionType: ExamQuestionType;
  title: string;
  questionTypeMode?: 'other';
};

function pointsForType(type: ExamQuestionType) {
  if (type === 'multiple-choice') return 0.25;
  if (type === 'true-false') return 1;
  if (type === 'short-answer') return 0.5;
  return 2;
}

function createQuestion(type: ExamQuestionType, index: number): ExamQuestion {
  const options = type === 'multiple-choice'
    ? ['', '', '', '']
    : type === 'true-false'
      ? ['', '', '', '']
      : [];
  return {
    id: `question-${Date.now()}-${index}`,
    type,
    question: '',
    options,
    correctIndex: 0,
    correctAnswer: '',
    ...(type === 'true-false' ? { correctAnswers: [false, false, false, false] } : {}),
    explanation: '',
    difficulty: 'medium',
    points: pointsForType(type),
  };
}

function questionTypeFromSectionTitle(title: string): ExamQuestionType | null {
  const normalized = title.toLocaleLowerCase('vi');
  if (normalized.includes('đúng / sai') || normalized.includes('đúng-sai') || normalized.includes('đúng sai')) {
    return 'true-false';
  }
  if (normalized.includes('trả lời ngắn')) return 'short-answer';
  if (normalized.includes('Câu hỏi tự luận') || normalized.includes('đọc hiểu') || normalized.includes('viết')) return 'essay';
  if (normalized.includes('nhiều phương án') || normalized.includes('abcd')) return 'multiple-choice';
  return null;
}

function isLiteratureSubject(subject: string) {
  const normalized = subject.trim().toLocaleLowerCase('vi');
  return normalized.includes('văn') || normalized === 'van' || normalized === 'ngu van';
}

function editableExam(exam: SavedExam, kind: 'exam' | 'assignment' = 'exam'): SavedExam {
  const questions = exam.questions.map((question) => ({ ...question, options: [...question.options] }));
  const sections = normalizeAssessmentSections(questions, exam.sections).map((section) => {
    const sectionQuestions = questions.filter((question) => section.questionIds.includes(question.id));
    const titleType = questionTypeFromSectionTitle(section.title);
    const canUseTitleType = titleType  && sectionQuestions.every((question) => question.type === titleType);
    return {
      ...section,
      questionType: canUseTitleType ? titleType : section.questionType,
    };
  });
  return {
    ...exam,
    durationMinutes: exam.durationMinutes ?? (kind === 'exam' ? getDefaultExamDurationMinutes(exam.subject) : null),
    questions,
    sections,
  };
}

function sectionCategoryValue(section: AssessmentSection  & { questions: ExamQuestion[] }) {
  const titleType = questionTypeFromSectionTitle(section.title);
  if (section.questionTypeMode === 'other'
    || !titleType
    || section.questions.some((question) => question.type !== titleType)) return 'other';
  return titleType;
}

export function ExamEditor({
  exam,
  kind = 'exam',
  startWithStructureSetup = false,
  showProvenance = false,
  onClose,
  onSave,
  onAssessmentRestored,
}: {
  exam: SavedExam;
  kind?: 'exam' | 'assignment';
  startWithStructureSetup?: boolean;
  showProvenance?: boolean;
  onClose: () => void;
  onSave: (updated: SavedExam, status: 'draft' | 'ready') => boolean | void | Promise<boolean | void>;
  onAssessmentRestored?: (updated: SavedExam) => void;
}) {
  const originalEditableExam = useMemo(() => editableExam(exam, kind), [exam, kind]);
  const [workingExam, setWorkingExam] = useState<SavedExam>(() => editableExam(exam, kind));
  const [selectedId, setSelectedId] = useState(workingExam.questions[0]?.id ?? null);
  const [selectedSectionId, setSelectedSectionId] = useState(() => (
    workingExam.sections?.find((section) => section.questionIds.includes(workingExam.questions[0]?.id ?? ''))?.id
    ?? workingExam.sections?.[0]?.id
    ?? null
  ));
  const [preview, setPreview] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [savingAssessment, setSavingAssessment] = useState(false);
  const [normalizingAssessment, setNormalizingAssessment] = useState(false);
  const [normalizationProgress, setNormalizationProgress] = useState('');
  const [normalizationError, setNormalizationError] = useState('');
  const [normalizationSuccess, setNormalizationSuccess] = useState('');
  const [showStructureSetup, setShowStructureSetup] = useState(
    startWithStructureSetup  && exam.questions.length === 0,
  );
  const [structureSetupParts, setStructureSetupParts] = useState<StructureSetupPart[]>([
    { questionCount: 5, category: 'multiple-choice', questionType: 'multiple-choice' },
    { questionCount: 5, category: 'multiple-choice', questionType: 'multiple-choice' },
  ]);
  const [structureSetupError, setStructureSetupError] = useState('');
  const [structureSetupSubject, setStructureSetupSubject] = useState(exam.subject);
  const [literatureSetupParts, setLiteratureSetupParts] = useState<LiteratureSetupPart[]>([
    { category: 'reading', questionCount: 5 },
    { category: 'writing', questionCount: 2 },
  ]);
  const [sectionPointInputs, setSectionPointInputs] = useState<Record<string, string>>({});
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [collapsedSectionIds, setCollapsedSectionIds] = useState<string[]>(
    () => workingExam.sections?.map((section) => section.id) ?? [],
  );
  const sectionListRef = useRef<HTMLDivElement>(null);
  const pendingSectionScrollId = useRef<string | null>(null);
  const selectedQuestion = workingExam.questions.find((question) => question.id === selectedId) ?? null;
  const totalPoints = useMemo(() => workingExam.questions.reduce((total, question) => total + Math.max(0, question.points), 0), [workingExam.questions]);
  const hasUnsavedChanges = JSON.stringify(workingExam) !== JSON.stringify(originalEditableExam);
  const assessmentLabel = kind === 'assignment' ? 'bài tập' : 'đề';
  const readyLabel = kind === 'assignment' ? 'Sẵn sàng giao' : 'Sẵn sàng sử dụng';
  const literatureAssessment = kind === 'exam'  && isLiteratureSubject(workingExam.subject);
  const sections = workingExam.sections ?? defaultAssessmentSections(workingExam.questions);
  const selectedQuestionSectionId = selectedQuestion
    ? sections.find((section) => section.questionIds.includes(selectedQuestion.id))?.id ?? ''
    : '';

  useEffect(() => {
    setNormalizationError('');
    setNormalizationSuccess('');
  }, [selectedId]);

  useEffect(() => {
    setSectionPointInputs(Object.fromEntries(sections.map((section) => [
      section.id,
      String(Number(workingExam.questions
        .filter((question) => section.questionIds.includes(question.id))
        .reduce((total, question) => total + question.points, 0)
        .toFixed(4))),
    ])));
  }, [sections, workingExam.questions]);

  useEffect(() => {
    const sectionId = pendingSectionScrollId.current;
    if (!sectionId) return;
    pendingSectionScrollId.current = null;
    sectionListRef.current
      ?.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(sectionId)}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [sections.length, workingExam.questions.length]);

  const closeEditor = () => {
    if (normalizingAssessment) return;
    if (hasUnsavedChanges  && !window.confirm('Có thay đổi chưa lưu. Đóng và bỏ các thay đổi này?')) return;
    onClose();
  };

  const updateQuestion = (questionId: string, patch: Partial<ExamQuestion>) => {
    setWorkingExam((current) => ({
      ...current,
      questions: current.questions.map((question) => question.id === questionId
        ? { ...question, ...patch }
        : question),
    }));
  };

  const normalizeAssessmentNotation = async () => {
    if (!selectedQuestion || normalizingAssessment) return;
    const questionsSnapshot = workingExam.questions.map((question) => ({
      ...question,
      options: [...question.options],
    }));
    type NormalizationField = {
      questionId: string;
      questionNumber: number;
      label: string;
      value: string;
      optionIndex?: number;
    };
    const fields: NormalizationField[] = questionsSnapshot.flatMap((question, questionIndex) => [
      { questionId: question.id, questionNumber: questionIndex + 1, label: 'Nội dung câu hỏi', value: question.question },
      ...(question.type === 'multiple-choice' || question.type === 'true-false'
        ? question.options.map((value, optionIndex) => ({
          questionId: question.id,
          questionNumber: questionIndex + 1,
          label: `Phương án ${optionIndex + 1}`,
          value,
          optionIndex,
        }))
        : [{
          questionId: question.id,
          questionNumber: questionIndex + 1,
          label: 'Đáp án / hướng dẫn chấm',
          value: question.correctAnswer,
        }]),
      {
        questionId: question.id,
        questionNumber: questionIndex + 1,
        label: 'Lời giải / ghi chú chấm',
        value: question.explanation,
      },
    ]).filter(({ value }) => value.trim().length > 0);
    if (fields.length === 0) {
      setNormalizationError(`Chưa có nội dung trong ${assessmentLabel} để chuẩn hóa.`);
      setNormalizationSuccess('');
      return;
    }

    setNormalizingAssessment(true);
    setNormalizationError('');
    setNormalizationSuccess('');
    const formattedFields = new Map<string, Partial<ExamQuestion>>();
    const failures: string[] = [];
    let formattedCount = 0;
    try {
      for (const [index, field] of fields.entries()) {
        setNormalizationProgress(`Đang chuẩn hóa ${index + 1}/${fields.length} · Câu ${field.questionNumber}: ${field.label}...`);
        try {
          const response = await authenticatedFetch('/api/ai/format-answer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: field.value }),
          });
          const result: {
            success: boolean;
            data?: { formattedText?: string };
            message?: string;
          } = await response.json();
          const formattedText = result.data?.formattedText;
          if (response.status === 401 || response.status === 403) {
            failures.push(`Câu ${field.questionNumber} – ${field.label}: ${result.message || 'Bạn không có quyền sử dụng chức năng này.'}`);
            break;
          }
          if (!response.ok || !result.success || typeof formattedText !== 'string' || !formattedText.trim()) {
            throw new Error(result.message || `Không thể chuẩn hóa "${field.label}".`);
          }
          const questionPatch = formattedFields.get(field.questionId) ?? {};
          if (field.label === 'Nội dung câu hỏi') {
            questionPatch.question = formattedText.trim();
          } else if (field.label === 'Lời giải / ghi chú chấm') {
            questionPatch.explanation = formattedText.trim();
          } else if (field.optionIndex !== undefined) {
            const question = questionsSnapshot.find((item) => item.id === field.questionId);
            const options = [...(questionPatch.options ?? question?.options ?? [])];
            options[field.optionIndex] = formattedText.trim();
            questionPatch.options = options;
            if (question?.type === 'multiple-choice'  && questionPatch.correctIndex !== undefined) {
              questionPatch.correctAnswer = options[questionPatch.correctIndex] ?? '';
            }
          } else {
            questionPatch.correctAnswer = formattedText.trim();
          }
          formattedFields.set(field.questionId, questionPatch);
          formattedCount += 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Không thể chuẩn hóa ký hiệu.';
          failures.push(`Câu ${field.questionNumber} – ${field.label}: ${message}`);
        }
      }

      if (formattedFields.size > 0) {
        setWorkingExam((current) => ({
          ...current,
          questions: current.questions.map((question) => {
            const patch = formattedFields.get(question.id);
            if (!patch) return question;
            const nextQuestion = { ...question, ...patch };
            if (question.type === 'multiple-choice'  && patch.options) {
              nextQuestion.correctAnswer = patch.options[question.correctIndex] ?? '';
            }
            return nextQuestion;
          }),
        }));
      }
      if (failures.length > 0) {
        const partialSuccess = formattedCount > 0 ? `Đã chuẩn hóa ${formattedCount} mục. ` : '';
        const remainingFailureCount = failures.length - 3;
        const failureSummary = failures.slice(0, 3).join(' ');
        setNormalizationError(`${partialSuccess}${failures.length} mục chưa chuẩn hóa được: ${failureSummary}${remainingFailureCount > 0 ? ` Và còn ${remainingFailureCount} mục lỗi khác.` : ''}`);
      } else {
        setNormalizationSuccess(`Đã chuẩn hóa ${formattedCount} mục trong toàn bộ ${assessmentLabel}.`);
      }
    } finally {
      setNormalizingAssessment(false);
      setNormalizationProgress('');
    }
  };

  const distributeSectionPoints = (section: AssessmentSection, value: string) => {
    const total = Number(value.replace(',', '.'));
    const questionCount = section.questionIds.length;
    if (!Number.isFinite(total) || total < 0 || questionCount === 0) return;
    const pointsPerQuestion = total / questionCount;
    setWorkingExam((current) => ({
      ...current,
      questions: current.questions.map((question) => (
        section.questionIds.includes(question.id) ? { ...question, points: pointsPerQuestion } : question
      )),
    }));
    setSectionPointInputs((current) => ({ ...current, [section.id]: String(total) }));
  };

  const addQuestionOfType = (sectionId: string) => {
    const section = sections.find((item) => item.id === sectionId);
    if (!section) return;
    const type = section.questionType ?? 'multiple-choice';
    const question = createQuestion(type, workingExam.questions.length);
    const sectionQuestions = workingExam.questions.filter((item) => section.questionIds.includes(item.id));
    const previousCount = sectionQuestions.length;
    const sectionTotal = sectionQuestions.reduce((total, item) => total + item.points, 0);
    const points = previousCount > 0
      ? sectionTotal / (previousCount + 1)
      : pointsForType(type);
    setWorkingExam((current) => ({
      ...current,
      sections: (current.sections ?? []).map((item) => item.id === sectionId
        ? { ...item, questionIds: [...item.questionIds, question.id] }
        : item),
      questions: [
        ...current.questions.map((item) => (
          section.questionIds.includes(item.id)  && previousCount > 0 ? { ...item, points } : item
        )),
        { ...question, points },
      ],
    }));
    if (section.questionIds.length === 0  && section.title === 'Phần I: Câu hỏi tự luận') {
      setWorkingExam((current) => ({
        ...current,
        sections: (current.sections ?? []).map((item) => item.id === sectionId
          ? { ...item, title: `Phần I: ${questionTypeLabels[type]}` }
          : item),
      }));
    }
    setSelectedId(question.id);
    setSelectedSectionId(sectionId);
    pendingSectionScrollId.current = sectionId;
    setPreview(false);
  };

  const removeQuestion = (questionId: string) => {
    const nextQuestions = workingExam.questions.filter((question) => question.id !== questionId);
    setWorkingExam((current) => ({
      ...current,
      questions: nextQuestions,
      sections: (current.sections ?? []).map((section) => ({
        ...section,
        questionIds: section.questionIds.filter((id) => id !== questionId),
      })),
    }));
    setSelectedId(nextQuestions[0]?.id ?? null);
  };

  const groupedQuestions = sections.map((section) => ({
    ...section,
    questions: section.questionIds.flatMap((id) => {
      const question = workingExam.questions.find((item) => item.id === id);
      return question ? [question] : [];
    }),
  }));
  const questionNumber = (question: ExamQuestion) => {
    const section = groupedQuestions.find((item) => item.questionIds.includes(question.id));
    return section ? section.questions.findIndex((item) => item.id === question.id) + 1 : 0;
  };

  const addSection = () => {
    const id = `section-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sectionNumber = romanNumbers[sections.length] ?? sections.length + 1;
    const literatureTitle = sections.length % 2 === 0 ? 'Đọc hiểu' : 'Viết';
    const section: AssessmentSection = {
      id,
      title: `Phần ${sectionNumber}: ${literatureAssessment ? literatureTitle : 'Phần mới'}`,
      description: '',
      questionIds: [],
      questionType: literatureAssessment ? 'essay' : 'multiple-choice',
      questionTypeMode: literatureAssessment ? undefined : 'other',
    };
    setWorkingExam((current) => ({ ...current, sections: [...(current.sections ?? []), section] }));
    setSelectedSectionId(id);
    setCollapsedSectionIds((current) => current.filter((sectionId) => sectionId !== id));
    pendingSectionScrollId.current = id;
  };

  const removeSection = (section: AssessmentSection) => {
    if (sections.length <= 1) return;
    const sectionQuestions = workingExam.questions.filter((question) => section.questionIds.includes(question.id));
    const sectionType = section.questionType ?? sectionQuestions[0]?.type ?? 'multiple-choice';
    const remainingSections = sections.filter((item) => item.id !== section.id);
    const target = remainingSections.find((item) => item.questionType === sectionType)
      ?? remainingSections.find((item) => item.questionIds.length === 0)
      ?? (sectionQuestions.length === 0 ? remainingSections[0] : undefined);
    if (!target) {
      setValidationError('Không thể xóa phần này vì chưa có phần cùng dạng để chuyển câu hỏi sang.');
      return;
    }
    if (section.questionIds.length > 0
       && !window.confirm(`Xóa "${section.title}" và chuyển ${section.questionIds.length} câu sang "${target.title}"?`)) return;
    setWorkingExam((current) => ({
      ...current,
      sections: (current.sections ?? [])
        .filter((item) => item.id !== section.id)
        .map((item) => item.id === target.id
          ? {
            ...item,
            questionType: item.questionIds.length === 0 ? sectionType : item.questionType,
            questionIds: [...item.questionIds, ...section.questionIds],
          }
          : item),
    }));
    setCollapsedSectionIds((current) => current.filter((sectionId) => sectionId !== section.id));
    if (selectedSectionId === section.id) setSelectedSectionId(target.id);
  };

  const moveQuestionToSection = (questionId: string, sectionId: string) => {
    const question = workingExam.questions.find((item) => item.id === questionId);
    const targetSection = sections.find((section) => section.id === sectionId);
    if (!question || !targetSection || targetSection.questionType !== question.type) {
      setValidationError('Chỉ có thể chuyển câu hỏi vào phần cùng loại câu hỏi.');
      return;
    }
    setWorkingExam((current) => ({
      ...current,
      sections: (current.sections ?? []).map((section) => ({
        ...section,
        questionIds: section.id === sectionId
          ? [...section.questionIds.filter((id) => id !== questionId), questionId]
          : section.questionIds.filter((id) => id !== questionId),
      })),
    }));
    setSelectedSectionId(sectionId);
    setValidationError('');
  };

  const updateSection = (sectionId: string, patch: Partial<AssessmentSection>) => {
    setWorkingExam((current) => ({
      ...current,
      sections: (current.sections ?? []).map((section) => section.id === sectionId
        ? { ...section, ...patch }
        : section),
    }));
  };

  const changeSectionType = (section: AssessmentSection, value: string) => {
    if (value === 'other') {
      updateSection(section.id, { questionTypeMode: 'other' });
      setValidationError('');
      return;
    }
    const type = value as ExamQuestionType;
    const sectionQuestions = workingExam.questions.filter((question) => section.questionIds.includes(question.id));
    if (sectionQuestions.some((question) => question.type !== type)) {
      setValidationError('Phần này đã có câu hỏi thuộc dạng khác. Hãy chuyển hoặc xóa các câu trước khi đổi dạng phần.');
      return;
    }
    const sectionIndex = sections.findIndex((item) => item.id === section.id);
    const sectionNumber = romanNumbers[sectionIndex] ?? sectionIndex + 1;
    updateSection(section.id, {
      title: `Phần ${sectionNumber}: ${questionTypeLabels[type]}`,
      questionType: type,
      questionTypeMode: undefined,
    });
    setEditingSectionId(null);
    setValidationError('');
  };

  const changeLiteratureSectionType = (section: AssessmentSection, value: string) => {
    if (value !== 'reading'  && value !== 'writing') return;
    const sectionIndex = sections.findIndex((item) => item.id === section.id);
    const sectionNumber = romanNumbers[sectionIndex] ?? sectionIndex + 1;
    updateSection(section.id, {
      title: `Phần ${sectionNumber}: ${value === 'reading' ? 'Đọc hiểu' : 'Viết'}`,
      questionTypeMode: undefined,
    });
    setEditingSectionId(null);
    setValidationError('');
  };

  const changeOtherSectionType = (section: AssessmentSection, type: ExamQuestionType) => {
    const sectionQuestions = workingExam.questions.filter((question) => section.questionIds.includes(question.id));
    if (sectionQuestions.some((question) => question.type !== type)) {
      setValidationError('Phần này đã có câu hỏi thuộc dạng khác. Hãy chuyển hoặc xóa các câu trước khi đổi dạng câu hỏi.');
      return;
    }
    updateSection(section.id, { questionType: type });
    setValidationError('');
  };

  const toggleSection = (sectionId: string) => {
    setCollapsedSectionIds((current) => current.includes(sectionId)
      ? current.filter((id) => id !== sectionId)
      : [...current, sectionId]);
  };

  const save = async (status: 'draft' | 'ready') => {
    if (savingAssessment) return;
    if (!workingExam.title.trim()) {
      setValidationError(`Hãy nhập tên ${assessmentLabel} trước khi lưu.`);
      return;
    }
    if (sections.some((section) => !section.title.trim() || section.title.length > 160 || section.description.length > 2000)) {
      setValidationError('Mỗi phần cần có tiêu đề tối đa 160 ký tự; hướng dẫn không được vượt quá 2.000 ký tự.');
      return;
    }
    if (status === 'ready') {
      const incompleteIndex = workingExam.questions.findIndex((question) => (
        !question.question.trim()
        || question.points <= 0
        || (question.type === 'multiple-choice'  && (question.options.length !== 4 || question.options.some((option) => !option.trim()) || question.correctIndex < 0 || question.correctIndex >= 4))
        || (question.type === 'true-false'  && (question.options.length !== 4 || question.options.some((option) => !option.trim()) || question.correctAnswers?.length !== 4))
        || ((question.type === 'short-answer' || question.type === 'essay')  && !question.correctAnswer.trim())
      ));
      if (incompleteIndex >= 0) {
        setValidationError(`Câu ${questionNumber(workingExam.questions[incompleteIndex])} còn thiếu nội dung, đáp án hoặc điểm. Hoàn thiện trước khi xác nhận ${assessmentLabel}.`);
        setSelectedId(workingExam.questions[incompleteIndex].id);
        return;
      }
      if (kind === 'exam'  && Math.abs(totalPoints - 10) > 0.000001) {
        setValidationError(`Tổng điểm đề thi hiện là ${Number(totalPoints.toFixed(2))}; cần phân bổ đúng 10 điểm trước khi xác nhận.`);
        return;
      }
      if (workingExam.questions.length === 0) {
        setValidationError(`${kind === 'assignment' ? 'Bài tập' : 'Đề'} cần có ít nhất một câu hỏi để chuyển sang trạng thái sẵn sàng.`);
        return;
      }
    }
    setValidationError('');
    setSavingAssessment(true);
    try {
      const saved = await onSave({
        ...workingExam,
        sectionPoints: undefined,
      }, status);
      if (saved === false) {
        setValidationError('Không lưu được. Hãy kiểm tra kết nối và thử lại.');
      }
    } finally {
      setSavingAssessment(false);
    }
  };

  const resizeStructureSetup = (count: number) => {
    const boundedCount = Math.min(10, Math.max(1, Math.trunc(count) || 1));
    setStructureSetupParts((current) => Array.from({ length: boundedCount }, (_, index) => (
      current[index] ?? { questionCount: 5, category: 'multiple-choice', questionType: 'multiple-choice' }
    )));
    setStructureSetupError('');
  };

  const updateStructureSetupPart = (index: number, patch: Partial<StructureSetupPart>) => {
    setStructureSetupParts((current) => current.map((part, partIndex) => (
      partIndex === index ? { ...part, ...patch } : part
    )));
    setStructureSetupError('');
  };

  const createDemoStructure = () => {
    const literatureMode = isLiteratureSubject(structureSetupSubject);
    const demoParts: DemoStructurePart[] = literatureMode
      ? literatureSetupParts.map((part) => ({
        questionCount: part.questionCount,
        questionType: 'essay' as const,
        title: part.category === 'reading' ? 'Đọc hiểu' : 'Viết',
      }))
      : structureSetupParts.map((part) => ({
        questionCount: part.questionCount,
        questionType: part.questionType,
        title: part.category === 'other' ? 'Phần khác' : questionTypeLabels[part.questionType],
        ...(part.category === 'other' ? { questionTypeMode: 'other' as const } : {}),
      }));
    const totalQuestionCount = demoParts.reduce((total, part) => total + part.questionCount, 0);
    if (demoParts.some((part) => !Number.isInteger(part.questionCount) || part.questionCount < 1 || part.questionCount > 100)) {
      setStructureSetupError('Mỗi phần cần có từ 1 đến 100 câu hỏi.');
      return;
    }
    if (totalQuestionCount > 500) {
      setStructureSetupError('Tổng số câu hỏi không được vượt quá 500.');
      return;
    }

    const questions: ExamQuestion[] = [];
    const sections: AssessmentSection[] = [];
    let pointsAssigned = 0;
    const basePoints = Number((10 / totalQuestionCount).toFixed(4));

    demoParts.forEach((part, partIndex) => {
      const sectionId = `section-${Date.now()}-${partIndex}`;
      const questionIds: string[] = [];
      for (let questionIndex = 0; questionIndex < part.questionCount; questionIndex += 1) {
        const question = createQuestion(part.questionType, questions.length);
        question.points = questions.length === totalQuestionCount - 1
          ? Number((10 - pointsAssigned).toFixed(4))
          : basePoints;
        pointsAssigned = Number((pointsAssigned + question.points).toFixed(4));
        questionIds.push(question.id);
        questions.push(question);
      }

      const sectionNumber = romanNumbers[partIndex] ?? partIndex + 1;
      sections.push({
        id: sectionId,
        title: `Phần ${sectionNumber}: ${part.title}`,
        description: '',
        questionIds,
        questionType: part.questionType,
        questionTypeMode: part.questionTypeMode,
      });
    });

    setWorkingExam((current) => ({
      ...current,
      subject: structureSetupSubject.trim(),
      questions,
      sections,
    }));
    setSelectedId(questions[0]?.id ?? null);
    setSelectedSectionId(sections[0]?.id ?? null);
    setCollapsedSectionIds(sections.map((section) => section.id));
    setStructureSetupError('');
    setShowStructureSetup(false);
  };

  const exportExamPdf = async () => {
    if (!workingExam.title.trim()) {
      setValidationError('Hãy nhập tên đề trước khi xuất PDF.');
      return;
    }
    if (workingExam.questions.length === 0) {
      setValidationError('Đề cần có ít nhất một câu hỏi để xuất PDF.');
      return;
    }
    try {
      const exported = await downloadEduFlowPdf({
        kind: 'exam',
        title: workingExam.title,
        examTitle: workingExam.title,
        academicYear: '2026 - 2027',
        subject: workingExam.subject,
        grade: workingExam.grade,
        durationMinutes: workingExam.durationMinutes ?? undefined,
        questions: workingExam.questions.map((question) => {
          const sectionIndex = sections.findIndex((section) => section.questionIds.includes(question.id));
          const section = sectionIndex >= 0 ? sections[sectionIndex] : undefined;
          const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'][sectionIndex] ?? String(sectionIndex + 1);
          const rawTitle = section?.title.trim() ?? '';
          const sectionTitle = rawTitle
            ? (/^PHẦN\s+[IVX]+/i.test(rawTitle) ? rawTitle : `PHẦN ${roman}. ${rawTitle}`)
            : undefined;
          return {
            type: question.type,
            sectionTitle,
            sectionDescription: section?.description,
            question: question.question,
            passage: question.passage,
            passageTitle: question.passageTitle,
            passageFormat: question.passageFormat,
            passageMetadata: question.passageMetadata,
            passageNotes: question.passageNotes,
            points: question.points,
            options: question.options,
            answer: question.correctAnswer
              || question.options[question.correctIndex]
              || question.correctAnswers?.map((answer, index) => `${String.fromCharCode(97 + index)}. ${answer ? 'Đúng' : 'Sai'}`).join('; ')
              || '',
            explanation: question.explanation,
            ...(question.illustration?.dataUrl ? { imageDataUrl: question.illustration.dataUrl } : {}),
          };
        }),
      });
      const url = URL.createObjectURL(exported.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = exported.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setValidationError('');
    } catch (exportError) {
      setValidationError(exportError instanceof Error ? exportError.message : 'Không thể xuất PDF.');
    }
  };

  if (showStructureSetup) {
    const literatureMode = isLiteratureSubject(structureSetupSubject);
    const totalQuestionCount = literatureMode
      ? literatureSetupParts.reduce((total, part) => total + part.questionCount, 0)
      : structureSetupParts.reduce((total, part) => total + part.questionCount, 0);
    return (
      <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-4">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="exam-structure-setup-title"
          data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-structure' : 'teacher-exams-structure'}
          data-guide-large-target
          className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="exam-structure-setup-title" className="text-xl font-bold text-slate-950">
                {literatureMode ? 'Soạn đề kiểm tra môn Ngữ văn' : 'Tạo khung đề kiểm tra'}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {literatureMode
                  ? 'Chọn Đọc hiểu hoặc Viết cho từng phần và số câu cần tạo. Phần I và II được thiết lập sẵn theo cấu trúc thường dùng.'
                  : 'Chọn số phần và số câu mỗi phần. Hệ thống chỉ tạo câu hỏi trống để thầy cô tự chỉnh sửa, không gọi AI.'}
              </p>
            </div>
            <button type="button" onClick={onClose} aria-label="Đóng tạo khung đề" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
              <X className="h-5 w-5" />
            </button>
          </div>

          <label className="mt-5 block text-sm font-semibold text-slate-700">
            Môn học
            <input
              value={structureSetupSubject}
              onChange={(event) => {
                setStructureSetupSubject(event.target.value);
                setStructureSetupError('');
              }}
              placeholder="Ví dụ: Toán, Ngữ văn, Vật lý"
              className="input-field mt-1.5"
              aria-label="Môn học của đề"
            />
          </label>

          {literatureMode ? (
            <div className="mt-4 space-y-3">
              {literatureSetupParts.map((part, index) => (
                <section key={index} className="rounded-xl border border-slate-200 p-3">
                  <h3 className="mb-2 text-sm font-semibold text-slate-800">Phần {romanNumbers[index]}</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-slate-700">
                      Nội dung phần
                      <select
                        value={part.category}
                        onChange={(event) => {
                          const category = event.target.value as LiteratureSetupPart['category'];
                          setLiteratureSetupParts((current) => current.map((item, partIndex) => (
                            partIndex === index ? { ...item, category } : item
                          )));
                          setStructureSetupError('');
                        }}
                        className="input-field mt-1.5"
                      >
                        <option value="reading">Đọc hiểu</option>
                        <option value="writing">Viết</option>
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-slate-700">
                      Số câu
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={part.questionCount}
                        onChange={(event) => {
                          const questionCount = Math.min(100, Math.max(1, Number(event.target.value) || 1));
                          setLiteratureSetupParts((current) => current.map((item, partIndex) => (
                            partIndex === index ? { ...item, questionCount } : item
                          )));
                          setStructureSetupError('');
                        }}
                        className="input-field mt-1.5"
                        aria-label={`Số câu của Phần ${romanNumbers[index]}`}
                      />
                    </label>
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <>
              <label className="mt-4 block text-sm font-semibold text-slate-700">
                Số phần (tối đa 10)
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={structureSetupParts.length}
                  onChange={(event) => resizeStructureSetup(Number(event.target.value))}
                  className="input-field mt-1.5"
                  aria-label="Số phần trong đề"
                />
              </label>

              <div className="mt-4 space-y-3">
                {structureSetupParts.map((part, index) => (
                  <section key={index} className="rounded-xl border border-slate-200 p-3">
                    <h3 className="mb-2 text-sm font-semibold text-slate-800">
                      Phần {romanNumbers[index] ?? index + 1}
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-sm font-medium text-slate-700">
                        Dạng câu hỏi
                        <select
                          value={part.category}
                          onChange={(event) => {
                            const category = event.target.value as StructureSetupPart['category'];
                            updateStructureSetupPart(index, {
                              category,
                              ...(category !== 'other' ? { questionType: category } : {}),
                            });
                          }}
                          className="input-field mt-1.5"
                        >
                          <option value="multiple-choice">Trắc nghiệm nhiều phương án lựa chọn</option>
                          <option value="true-false">Trắc nghiệm lựa chọn đúng sai</option>
                          <option value="short-answer">Câu hỏi trắc nghiệm trả ngắn</option>
                          <option value="essay">Câu hỏi tự luận</option>
                          <option value="other">Khác</option>
                        </select>
                      </label>
                      {part.category === 'other'  && (
                        <label className="block text-sm font-medium text-slate-700">
                          Loại câu hỏi
                          <select
                            value={part.questionType}
                            onChange={(event) => updateStructureSetupPart(index, { questionType: event.target.value as ExamQuestionType })}
                            className="input-field mt-1.5"
                          >
                            {Object.entries(questionTypeLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                          </select>
                        </label>
                      )}
                      <label className="block text-sm font-medium text-slate-700">
                        Số câu
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={part.questionCount}
                          onChange={(event) => updateStructureSetupPart(index, {
                            questionCount: Math.min(100, Math.max(1, Number(event.target.value) || 1)),
                          })}
                          className="input-field mt-1.5"
                          aria-label={`Số câu của phần ${romanNumbers[index] ?? index + 1}`}
                        />
                      </label>
                    </div>
                  </section>
                ))}
              </div>
            </>
          )}

          <p className="mt-3 text-xs text-slate-500">Tổng cộng: {totalQuestionCount} câu · Điểm mẫu được chia đều trên tổng 10 điểm · Tối đa 500 câu.</p>
          {structureSetupError  && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{structureSetupError}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn-outline">Hủy</button>
            <button type="button" onClick={createDemoStructure} data-guide-target={kind === 'assignment' ? 'teacher-assignment-create-structure' : 'teacher-exams-create-structure'} className="btn-primary">Tạo khung đề</button>
          </div>
        </section>
      </div>
    );
  }

  return createPortal((
    <div className="assessment-editor-backdrop-enter fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-0" onClick={closeEditor}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="exam-editor-title"
        data-guide-target={kind === 'assignment' ? 'teacher-saved-assignment-editor' : 'teacher-exams-editor'}
        data-guide-large-target
        onClick={(event) => event.stopPropagation()}
        className="assessment-editor-panel-enter flex h-dvh max-h-dvh w-full max-w-none flex-col overflow-hidden rounded-none bg-slate-50 shadow-2xl"
      >
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id="exam-editor-title" className="truncate text-lg font-semibold text-slate-950">{workingExam.title}</h2>
          </div>
          <div data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-actions' : 'teacher-exams-editor-actions'} className="flex flex-wrap items-center gap-2">
            {!preview  && (
              <button
                type="button"
                data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-normalize' : 'teacher-exams-editor-normalize'}
                onClick={() => void normalizeAssessmentNotation()}
                disabled={!selectedQuestion || normalizingAssessment}
                title={`Chuẩn hóa câu hỏi, đáp án và lời giải/ghi chú chấm trong toàn bộ ${assessmentLabel}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {normalizingAssessment
                  ? <><LoaderCircle className="h-4 w-4 animate-spin" /> Đang chuẩn hóa...</>
                  : <><Sparkles className="h-4 w-4" /> Chuẩn hóa LaTeX</>}
              </button>
            )}
            <button onClick={() => setPreview((current) => !current)} disabled={normalizingAssessment} className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${preview ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
              <Eye className="h-4 w-4" /> {preview ? 'Quay lại chỉnh sửa' : 'Xem trước học sinh'}
            </button>
            <button type="button" onClick={() => void exportExamPdf()} disabled={normalizingAssessment} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
              <FileText className="h-4 w-4" /> Xuất PDF
            </button>
            {!preview  && (
              <button onClick={() => void save('ready')} disabled={normalizingAssessment || savingAssessment} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
                {savingAssessment
                  ? <><LoaderCircle className="h-4 w-4 animate-spin" /> Đang lưu...</>
                  : <><FileCheck2 className="h-4 w-4" /> {readyLabel}</>}
              </button>
            )}
            <button onClick={closeEditor} disabled={normalizingAssessment || savingAssessment} aria-label="Đóng trình chỉnh sửa" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"><X className="h-5 w-5" /></button>
          </div>
        </header>

        {showProvenance  && (
          <div className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-3 sm:px-5">
            <ProvenancePanel
              target={{ type: 'assessment', kind, clientId: exam.id }}
              onRestoreAssessment={async (snapshotId) => {
                const restored = await restoreTeacherAssessmentContentVersion<SavedExam>(
                  kind,
                  exam.id,
                  snapshotId,
                );
                const nextExam = editableExam(restored, kind);
                setWorkingExam(nextExam);
                setSelectedId(nextExam.questions[0]?.id ?? null);
                setSelectedSectionId(
                  nextExam.sections?.find((section) => section.questionIds.includes(nextExam.questions[0]?.id ?? ''))?.id
                    ?? nextExam.sections?.[0]?.id
                    ?? null,
                );
                setValidationError('');
                onAssessmentRestored?.(restored);
              }}
            />
          </div>
        )}

        {preview ? (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            <article className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
              <h1 className="text-center text-xl font-bold text-slate-950">{workingExam.title}</h1>
              <p className="mt-2 text-center text-sm text-slate-500">
                {[workingExam.subject, workingExam.grade, workingExam.durationMinutes ? `${workingExam.durationMinutes} phút` : '']
                  .filter(Boolean)
                  .join(' - ')}
              </p>
              <p className="mt-1 text-center text-xs text-slate-500">{workingExam.questions.length} câu - {totalPoints} điểm</p>
              <div className="mt-6 space-y-6">
                {groupedQuestions.filter((section) => section.questions.length > 0).map((section) => (
                  <section key={section.id} className="space-y-4">
                    <header className="rounded-lg bg-slate-50 p-3">
                      <h2 className="font-bold text-slate-900">{section.title} ({section.questions.reduce((total, question) => total + question.points, 0)} điểm)</h2>
                      {section.description  && <p className="mt-1 text-sm font-semibold text-slate-700">{section.description}</p>}
                    </header>
                    {section.questions.map((question, questionIndex) => {
                      const split = splitExamPassage(question.question, workingExam.subject, question.passage);
                      const passage = split.passage
                        && !section.questions.slice(0, questionIndex).some((previous) => splitExamPassage(previous.question, workingExam.subject, previous.passage).passage === split.passage)
                        ? split.passage : '';
                      return (
                  <article key={question.id} className="border-b border-slate-100 pb-5 last:border-0">
                    {passage && <div className="mb-4 whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm leading-6 text-slate-800"><MathText text={passage} enableGfm />{question.passageNotes && <div className="mt-2 border-t border-slate-200 pt-2 text-xs italic text-slate-600"><MathText text={question.passageNotes} enableGfm /></div>}</div>}
                    <div className="font-medium leading-6 text-slate-900">
                      <MathText text={`Câu ${questionNumber(question)}. ${split.question || 'Chưa nhập nội dung câu hỏi'}`} enableGfm />
                      <span className="ml-2 whitespace-nowrap text-xs font-normal text-slate-500">({question.points} điểm)</span>
                    </div>
                    {question.illustration  && (
                      <img
                        src={question.illustration.dataUrl}
                        alt={question.illustration.alt}
                        className="mx-auto mt-3 max-h-64 max-w-full rounded-lg object-contain"
                      />
                    )}
                    {question.type === 'multiple-choice'  && (
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {question.options.map((option, optionIndex) => (
                          <div key={optionIndex} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                            <input type="radio" name={`preview-${question.id}`} className="accent-blue-700" />
                            <span>{String.fromCharCode(65 + optionIndex)}.</span>
                            <MathText text={option || '...'} enableGfm />
                          </div>
                        ))}
                      </div>
                    )}
                    {question.type === 'true-false'  && (
                      <div className="mt-3 space-y-2">
                        {question.options.map((option, optionIndex) => (
                          <div key={optionIndex} className="grid grid-cols-[1fr_100px] items-center gap-2 text-sm text-slate-700">
                            <div className="flex items-start gap-1">
                              <span>{String.fromCharCode(97 + optionIndex)})</span>
                              <MathText text={option} enableGfm />
                            </div>
                            <select defaultValue="" className="input-field h-9"><option value="" disabled>Chọn</option><option>Đúng</option><option>Sai</option></select>
                          </div>
                        ))}
                      </div>
                    )}
                    {(question.type === 'short-answer' || question.type === 'essay')  && <div className={`mt-3 rounded-lg border border-dashed border-slate-300 ${question.type === 'essay' ? 'h-28' : 'h-10'}`} />}
                  </article>
                    ); })}
                  </section>
                ))}
              </div>
            </article>
          </div>
        ) : (
          <div className="relative grid min-h-0 flex-1 gap-3 overflow-hidden p-3 lg:grid-cols-[240px_minmax(0,1fr)_260px]">
              <ExamAnswerTourDemo kind={kind} />
              <aside data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-sidebar' : 'teacher-exams-editor-sidebar'} data-guide-large-target className="min-h-0 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Câu hỏi ({workingExam.questions.length})</h3>
                <button type="button" onClick={addSection} className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100">
                  <Plus className="h-3 w-3" /> Thêm phần
                </button>
              </div>
              <div ref={sectionListRef} data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-questions' : 'teacher-exams-editor-questions'} data-guide-large-target className="space-y-4">
                {groupedQuestions.map((section) => {
                  const isEditingSection = editingSectionId === section.id;
                  const sectionCategory = sectionCategoryValue(section);
                  return (
                  <section key={section.id} data-section-id={section.id}>
                    <header className={`mb-1.5 ${collapsedSectionIds.includes(section.id) ? '' : 'space-y-1.5'}`}>
                      <div className="flex items-start gap-0">
                        <button
                          type="button"
                          onClick={() => toggleSection(section.id)}
                          data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-part' : 'teacher-exams-editor-part'}
                          aria-label={`${collapsedSectionIds.includes(section.id) ? 'Mở rộng' : 'Thu gọn'} ${section.title}`}
                          aria-expanded={!collapsedSectionIds.includes(section.id)}
                          className="mt-1 shrink-0 rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          {collapsedSectionIds.includes(section.id)
                            ? <ChevronRight className="h-3 w-3" />
                            : <ChevronDown className="h-3 w-3" />}
                        </button>
                        <span title={section.title} className="min-w-0 flex-1 py-1 text-base font-bold leading-6 text-blue-700">
                          {section.title || `Phần ${romanNumbers[sections.findIndex((item) => item.id === section.id)] ?? sections.findIndex((item) => item.id === section.id) + 1}`}
                        </span>
                        {isEditingSection  && (
                          <button
                            type="button"
                            onClick={() => removeSection(section)}
                            onMouseDown={(event) => event.preventDefault()}
                            disabled={sections.length <= 1}
                            aria-label={`Xóa ${section.title}`}
                            className="mt-1 shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditingSection) {
                              setEditingSectionId(null);
                              return;
                            }
                            setEditingSectionId(section.id);
                            if (!literatureAssessment  && sectionCategory === 'other') {
                              updateSection(section.id, { questionTypeMode: 'other' });
                            }
                          }}
                          aria-label={`${isEditingSection ? 'Hoàn tất' : 'Chỉnh sửa'} ${section.title}`}
                          title={isEditingSection ? 'Hoàn tất chỉnh sửa phần' : 'Chỉnh sửa phần'}
                          className="mt-1 shrink-0 rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700"
                        >
                          {isEditingSection ? <Check className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      {isEditingSection  && (
                        <div className="ml-4 space-y-1.5">
                          <label htmlFor={`question-category-${section.id}`} className="sr-only">Dạng câu hỏi của {section.title}</label>
                          {literatureAssessment ? (
                            <select
                              id={`question-category-${section.id}`}
                              value={section.title.toLocaleLowerCase('vi').includes('viết') ? 'writing' : 'reading'}
                              onChange={(event) => changeLiteratureSectionType(section, event.target.value)}
                              aria-label={`Nội dung phần ${section.title}`}
                              className="input-field box-border h-10 min-h-10 w-full min-w-0 !py-0 !pl-3 !pr-8 text-sm leading-normal"
                            >
                              <option value="reading">Đọc hiểu</option>
                              <option value="writing">Viết</option>
                            </select>
                          ) : (
                            <>
                              <select
                                id={`question-category-${section.id}`}
                                value={sectionCategory}
                                onChange={(event) => changeSectionType(section, event.target.value)}
                                aria-label={`Dạng câu hỏi của ${section.title}`}
                                className="input-field box-border h-10 min-h-10 w-full min-w-0 !py-0 !pl-3 !pr-8 text-sm leading-normal"
                              >
                                <option value="multiple-choice">Trắc nghiệm nhiều phương án lựa chọn</option>
                                <option value="true-false">Trắc nghiệm lựa chọn đúng sai</option>
                                <option value="short-answer">Câu hỏi trắc nghiệm trả ngắn</option>
                                <option value="essay">Câu hỏi tự luận</option>
                                <option value="other">Khác</option>
                              </select>
                              {sectionCategory === 'other'  && (
                                <input
                                  autoFocus
                                  value={section.title}
                                  maxLength={160}
                                  onChange={(event) => updateSection(section.id, { title: event.target.value })}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                      event.preventDefault();
                                      setEditingSectionId(null);
                                    }
                                  }}
                                  aria-label="Tên phần tùy chỉnh"
                                  placeholder="Nhập tên phần tùy chỉnh"
                                  className="input-field box-border h-10 min-h-10 w-full min-w-0 !py-0 !pl-3 !pr-3 text-sm leading-normal"
                                />
                              )}
                            </>
                          )}
                        </div>
                      )}
                      {collapsedSectionIds.includes(section.id) ? (
                        <p className="ml-4 truncate py-0.5 text-xs text-slate-500">
                          {section.questions.length} câu · {Number(section.questions.reduce((total, question) => total + question.points, 0).toFixed(2))} điểm
                        </p>
                      ) : (
                        <>
                      <textarea
                        value={section.description}
                        onChange={(event) => updateSection(section.id, { description: event.target.value })}
                        placeholder="Hướng dẫn cho phần này"
                        aria-label="Hướng dẫn phần"
                        rows={2}
                        spellCheck={false}
                        className="w-full resize-y rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs leading-5 text-slate-700 outline-none hover:border-slate-300 focus:border-blue-300 focus:ring-2 focus:ring-blue-100"
                      />
                      {section.questionTypeMode === 'other'  && !literatureAssessment  && (
                          <label className="block text-sm font-medium text-slate-700">
                            Chọn loại câu hỏi
                            <select
                              value={section.questionType ?? 'multiple-choice'}
                              onChange={(event) => changeOtherSectionType(section, event.target.value as ExamQuestionType)}
                              aria-label={`Loại câu hỏi trong ${section.title}`}
                              className="input-field mt-1.5 box-border h-10 min-h-10 w-full min-w-0 !py-0 !pl-3 !pr-8 text-sm leading-normal"
                            >
                              {Object.entries(questionTypeLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                            </select>
                          </label>
                      )}
                      <div className="flex items-center justify-between gap-1 py-1">
                        {kind === 'exam' ? (
                          <div className="flex min-w-0 items-center gap-1">
                            <label htmlFor={`section-points-${section.id}`} className="shrink-0 text-xs font-bold text-slate-700">Tổng điểm:</label>
                            <input
                              id={`section-points-${section.id}`}
                              type="number"
                              min={0}
                              max={10}
                              step={0.25}
                              value={sectionPointInputs[section.id] ?? '0'}
                              disabled={section.questions.length === 0}
                              onChange={(event) => setSectionPointInputs((current) => ({
                                ...current,
                                [section.id]: event.target.value,
                              }))}
                              onBlur={(event) => distributeSectionPoints(section, event.target.value)}
                              aria-label={`${section.title}, tổng điểm`}
                              className="input-field h-8 w-12 px-1 text-right text-xs font-semibold disabled:bg-slate-50"
                            />
                          </div>
                        ) : (
                          <p className="min-w-0 truncate text-xs font-bold text-slate-700">
                            Tổng điểm: {Number(section.questions.reduce((total, question) => total + question.points, 0).toFixed(2))}
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => addQuestionOfType(section.id)}
                          aria-label={`Thêm câu vào ${section.title}`}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-blue-50 px-1.5 py-1 text-[0.6875rem] font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          <Plus className="h-3 w-3" /> Thêm câu
                        </button>
                      </div>
                        </>
                      )}
                    </header>
                    {!collapsedSectionIds.includes(section.id)  && <div className="space-y-1.5">
                    {section.questions.map((question) => (
                  <div key={question.id} className={`rounded-lg border p-2 ${selectedId === question.id ? 'border-blue-300 bg-blue-50' : 'border-slate-100'}`}>
                    <button onClick={() => { setSelectedId(question.id); setSelectedSectionId(section.id); }} className="block w-full text-left">
                      <span className="block text-xs font-semibold text-slate-800">Câu {questionNumber(question)}</span>
                      <MathText
                        text={question.question || 'Chưa nhập nội dung'}
                        className="mt-1 block truncate text-xs text-slate-500"
                      />
                    </button>
                  </div>
                ))}
                    {section.questions.length === 0  && <p className="rounded-lg border border-dashed border-slate-200 p-2 text-center text-[0.6875rem] text-slate-500">Chưa có câu hỏi</p>}
                </div>}
                  </section>
                  );
                })}
              </div>
            </aside>

            <section data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-question' : 'teacher-exams-editor-question'} data-guide-large-target aria-busy={normalizingAssessment} className="relative min-h-0 min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-4">
              {selectedQuestion ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-slate-950">Chỉnh sửa câu hỏi {questionNumber(selectedQuestion)}</h3>
                    <button onClick={() => removeQuestion(selectedQuestion.id)} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50">Xóa câu hỏi</button>
                  </div>
                  <label className="block text-sm font-medium text-slate-700">Phần
                    <select
                      value={selectedQuestionSectionId}
                      onChange={(event) => moveQuestionToSection(selectedQuestion.id, event.target.value)}
                      className="input-field mt-1.5"
                    >
                      {sections.filter((section) => section.questionType === selectedQuestion.type)
                        .map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
                    </select>
                  </label>
                  <div className="block text-sm font-medium text-slate-700">
                    <p>Nội dung câu hỏi</p>
                    {(() => {
                      const split = splitExamPassage(selectedQuestion.question, workingExam.subject, selectedQuestion.passage);
                      return split.passage || selectedQuestion.passage !== undefined ? (
                        <div className="mb-3 mt-2">
                          <label className="mb-1 block font-semibold text-slate-700">Đoạn văn / Passage (dùng chung cho các câu hỏi)</label>
                          <textarea
                            className="input-field min-h-36"
                            value={split.passage}
                            onChange={(event) => updateQuestion(selectedQuestion.id, { passage: event.target.value, question: split.question })}
                          />
                          {selectedQuestion.passageNotes && <textarea className="input-field mt-2 min-h-16 text-xs" aria-label="Chú thích đoạn văn" value={selectedQuestion.passageNotes} onChange={(event) => updateQuestion(selectedQuestion.id, { passageNotes: event.target.value })} />}
                        </div>
                      ) : isReadingSubject(workingExam.subject) ? (
                        <button type="button" onClick={() => updateQuestion(selectedQuestion.id, { passage: '' })} className="mb-3 mt-2 rounded border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700">Thêm đoạn văn / Passage</button>
                      ) : null;
                    })()}
                    <MathAnswerEditor
                      keyboardSubject={workingExam.subject}
                      value={splitExamPassage(selectedQuestion.question, workingExam.subject, selectedQuestion.passage).question}
                      onChange={(value) => updateQuestion(selectedQuestion.id, {
                        question: value,
                        ...(splitExamPassage(selectedQuestion.question, workingExam.subject, selectedQuestion.passage).passage
                          ? { passage: splitExamPassage(selectedQuestion.question, workingExam.subject, selectedQuestion.passage).passage }
                          : {}),
                      })}
                      onBlur={() => undefined}
                      editable
                      allowTables
                      allowFormulaInsert
                      focusOnCreate={false}
                      ariaLabel={`Nội dung câu hỏi ${questionNumber(selectedQuestion)}`}
                    />
                  </div>
                  {selectedQuestion.illustration  && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                      <img
                        src={selectedQuestion.illustration.dataUrl}
                        alt={selectedQuestion.illustration.alt}
                        className="mx-auto max-h-64 max-w-full rounded-lg object-contain"
                      />
                      <button
                        type="button"
                        onClick={() => updateQuestion(selectedQuestion.id, { illustration: undefined })}
                        className="mt-2 text-sm font-semibold text-rose-700 hover:text-rose-900"
                      >
                        Bỏ ảnh minh họa
                      </button>
                    </div>
                  )}

                  {selectedQuestion.type === 'multiple-choice'  && (
                    <fieldset data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-answers' : 'teacher-exams-editor-answers'} className="space-y-2">
                      <legend className="mb-2 text-sm font-medium text-slate-700">Phương án - chọn đáp án đúng</legend>
                      {selectedQuestion.options.map((option, index) => (
                        <div key={index} className="flex items-center gap-2">
                          <input type="radio" name={`correct-${selectedQuestion.id}`} checked={selectedQuestion.correctIndex === index} onChange={() => updateQuestion(selectedQuestion.id, { correctIndex: index, correctAnswer: option })} aria-label={`Đặt phương án ${String.fromCharCode(65 + index)} là đáp án đúng`} className="accent-blue-700" />
                          <span className="w-5 text-sm text-slate-500">{String.fromCharCode(65 + index)}.</span>
                          <div className="min-w-0 flex-1">
                            <MathAnswerEditor
                              keyboardSubject={workingExam.subject}
                              value={option}
                              onChange={(value) => {
                                const options = [...selectedQuestion.options];
                                options[index] = value;
                                updateQuestion(selectedQuestion.id, {
                                  options,
                                  ...(selectedQuestion.correctIndex === index ? { correctAnswer: value } : {}),
                                });
                              }}
                              onBlur={() => undefined}
                              editable
                              compact
                              allowFormulaInsert
                              focusOnCreate={false}
                              ariaLabel={`Phương án ${String.fromCharCode(65 + index)}`}
                            />
                          </div>
                        </div>
                      ))}
                    </fieldset>
                  )}

                  {selectedQuestion.type === 'true-false'  && (
                    <fieldset data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-answers' : 'teacher-exams-editor-answers'} className="space-y-2">
                      <legend className="text-sm font-medium text-slate-700">Các nhận định - chọn nhận định đúng</legend>
                      {selectedQuestion.options.map((option, index) => (
                        <div key={index} className="flex items-center gap-2">
                          <select
                            value={selectedQuestion.correctAnswers?.[index] ? 'true' : 'false'}
                            onChange={(event) => {
                              const correctAnswers = [...(selectedQuestion.correctAnswers ?? selectedQuestion.options.map(() => false))];
                              correctAnswers[index] = event.target.value === 'true';
                              updateQuestion(selectedQuestion.id, { correctAnswers });
                            }}
                            aria-label={`Đáp án nhận định ${String.fromCharCode(97 + index)}`}
                            className="input-field h-9 w-24"
                          >
                            <option value="true">Đúng</option>
                            <option value="false">Sai</option>
                          </select>
                          <span className="w-5 text-sm text-slate-500">{String.fromCharCode(97 + index)}.</span>
                          <div className="min-w-0 flex-1">
                            <MathAnswerEditor
                              keyboardSubject={workingExam.subject}
                              value={option}
                              onChange={(value) => {
                                const options = [...selectedQuestion.options];
                                options[index] = value;
                                updateQuestion(selectedQuestion.id, { options });
                              }}
                              onBlur={() => undefined}
                              editable
                              compact
                              allowFormulaInsert
                              focusOnCreate={false}
                              ariaLabel={`Nhận định ${String.fromCharCode(97 + index)}`}
                            />
                          </div>
                        </div>
                      ))}
                      <button onClick={() => updateQuestion(selectedQuestion.id, { options: [...selectedQuestion.options, ''] })} className="text-xs font-semibold text-blue-700 hover:underline">+ Thêm nhận định</button>
                    </fieldset>
                  )}

                  {(selectedQuestion.type === 'short-answer' || selectedQuestion.type === 'essay')  && (
                    <div data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-answers' : 'teacher-exams-editor-answers'} className="block text-sm font-medium text-slate-700">
                      <p>Đáp án / hướng dẫn chấm</p>
                      <MathAnswerEditor
                        keyboardSubject={workingExam.subject}
                        value={selectedQuestion.correctAnswer}
                        onChange={(value) => updateQuestion(selectedQuestion.id, { correctAnswer: value })}
                        onBlur={() => undefined}
                        editable
                        allowFormulaInsert
                        focusOnCreate={false}
                        ariaLabel="Đáp án hoặc hướng dẫn chấm"
                      />
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-slate-700">Điểm
                      <input type="number" min={0} step={0.25} value={selectedQuestion.points} onChange={(event) => updateQuestion(selectedQuestion.id, { points: Math.max(0, Number(event.target.value) || 0) })} className="input-field mt-1.5" />
                    </label>
                  </div>
                  <div className="block text-sm font-medium text-slate-700">
                    <p>Lời giải / ghi chú chấm</p>
                    <MathAnswerEditor
                      keyboardSubject={workingExam.subject}
                      value={selectedQuestion.explanation}
                      onChange={(value) => updateQuestion(selectedQuestion.id, { explanation: value })}
                      onBlur={() => undefined}
                      editable
                      allowFormulaInsert
                      focusOnCreate={false}
                      ariaLabel="Lời giải hoặc ghi chú chấm"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex min-h-48 flex-col items-center justify-center text-center text-sm text-slate-500">
                  <FileText className="h-8 w-8 text-slate-300" />
                  <p className="mt-2">Chọn câu hỏi để chỉnh sửa hoặc thêm câu mới.</p>
                </div>
              )}
              {normalizationProgress  && (
                <p role="status" className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800">
                  {normalizationProgress}
                </p>
              )}
              {normalizationSuccess  && (
                <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  {normalizationSuccess}
                </p>
              )}
              {normalizationError  && (
                <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
                  {normalizationError}
                </p>
              )}
              {validationError  && !preview  && <p role="alert" className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">{validationError}</p>}
              {normalizingAssessment  && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 p-4" aria-hidden="true">
                  <p className="flex items-center gap-2 rounded-xl border border-blue-100 bg-white px-4 py-3 text-sm font-semibold text-blue-800 shadow-sm">
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    {normalizationProgress}
                  </p>
                </div>
              )}
            </section>

            <aside data-guide-target={kind === 'assignment' ? 'teacher-assignment-editor-info' : 'teacher-exams-editor-info'} data-guide-large-target className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
              <h3 className="text-sm font-semibold text-slate-900">Thông tin {assessmentLabel}</h3>
              <label className="block text-xs font-medium text-slate-600">Tên {assessmentLabel}
                <input value={workingExam.title} onChange={(event) => setWorkingExam((current) => ({ ...current, title: event.target.value, topic: event.target.value }))} className="input-field mt-1" />
              </label>
              <label className="block text-xs font-medium text-slate-600">Môn học
                <input value={workingExam.subject} onChange={(event) => {
                  const subject = event.target.value;
                  setWorkingExam((current) => ({
                    ...current,
                    subject,
                    ...(kind === 'exam'
                      && (current.durationMinutes == null
                        || current.durationMinutes === getDefaultExamDurationMinutes(current.subject))
                      ? { durationMinutes: getDefaultExamDurationMinutes(subject) }
                      : {}),
                  }));
                }} className="input-field mt-1" />
              </label>
              <label className="block text-xs font-medium text-slate-600">Khối lớp
                <input value={workingExam.grade} onChange={(event) => setWorkingExam((current) => ({ ...current, grade: event.target.value }))} className="input-field mt-1" />
              </label>
              <label className="block text-xs font-medium text-slate-600">Thời gian (phút)
                <input type="number" min={1} max={300} value={workingExam.durationMinutes ?? ''} onChange={(event) => setWorkingExam((current) => ({ ...current, durationMinutes: event.target.value ? Math.min(300, Math.max(1, Number(event.target.value))) : null }))} className="input-field mt-1" />
              </label>
              <dl className="space-y-2 border-t border-slate-100 pt-3 text-sm">
                <div className="flex justify-between gap-2"><dt className="text-slate-500">Số câu</dt><dd className="font-semibold text-slate-900">{workingExam.questions.length}</dd></div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Tổng điểm</dt>
                  <dd className={`font-semibold ${kind === 'exam'  && Math.abs(totalPoints - 10) > 0.000001 ? 'text-rose-700' : 'text-slate-900'}`}>
                    {Number(totalPoints.toFixed(2))}{kind === 'exam' ? ' / 10' : ''}
                  </dd>
                </div>
                <div className="flex justify-between gap-2"><dt className="text-slate-500">Trạng thái</dt><dd className={`font-semibold ${exam.status === 'ready' ? 'text-emerald-700' : 'text-amber-700'}`}>{exam.status === 'ready' ? readyLabel : 'Bản nháp'}</dd></div>
              </dl>
              {kind === 'exam'  && Math.abs(totalPoints - 10) > 0.000001  && (
                <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium leading-5 text-rose-800">
                  Tổng điểm hiện là {Number(totalPoints.toFixed(2))}. Hãy điều chỉnh điểm các phần để đề thi có đúng 10 điểm.
                </p>
              )}
            </aside>
          </div>
        )}
      </section>
    </div>
  ), document.body);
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
        {normalizeMathDelimiters(text)}
      </ReactMarkdown>
    </div>
  );
}

function normalizeMathDelimiters(value: string) {
  return value
    .replace(/\\\$/g, '$')
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula: string) => `$${formula}$`)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, formula: string) => `$$${formula}$$`);
}
