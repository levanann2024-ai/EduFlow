import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Star,
  BookOpen,
  ClipboardCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ClipboardList,
  Clock3,
  ExternalLink,
  FileImage,
  FileText,
  Link2,
  LoaderCircle,
  Mic,
  MicOff,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Send,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { AssignmentSubmissionFiles } from '@/components/AssignmentSubmissionFiles';
import { MathText } from '@/components/MathText';
import { MathAnswerEditor } from '@/components/MathAnswerEditor';
import { showToast } from '@/components/toast';
import { RichLessonContent } from '@/components/LessonEditorContent';
import { recordStudentLearningActivity } from '@/api/studentLearningActivity';
import { authenticatedFetch } from '@/auth/authApi';
import { useSpeechInput } from '@/hooks/useSpeechInput';
import { useSavedItems } from './savedItems';
import { getStudentSubjectSlug } from './studentSubjectRoutes';
import {
  isChapterLevelResourceLesson,
  isTextbookClassResource,
} from '@/utils/classLearningResourceDisplay';
import { getLearningResourceType } from '@/utils/learningResourceTypes';
import {
  distributeAssignmentPoints,
  getAnswersToNormalize,
  parseAssignmentAnswers,
  parseAssignmentContent,
  serializeAssignmentAnswers,
  withAssignmentQuestionPoints,
} from './assignmentQuestions';
import {
  downloadClassLearningResourceFile,
  getStudentAssignment,
  getStudentLearningResource,
  listClasses,
  listStudentAssignmentSummaries,
  listStudentExamResults,
  listStudentLearningResourceSummaries,
  listStudentSubjectAverages,
  markStudentExamResultRead,
  submitAssignment,
  type StudentAssignment,
  type StudentAssignmentSummary,
  type StudentExamResult,
  type StudentLearningResource,
  type StudentLearningResourceSummary,
  type SchoolClass,
  type StudentSubjectAverage,
} from '@/api/schoolApi';
import { StudentExamResults } from './StudentExamResults';
import { useAppLanguage } from '@/i18n/AppLanguageContext';
import { localizeStudentSubject, t } from '@/i18n/i18n';

interface MyClassesProps {
  studentUserId: string;
  isDemo?: boolean;
  isGuideActive?: boolean;
  onOpenSchedule: () => void;
  initialSubjectCode: string | null;
  initialSubjectView: 'lessons' | 'assignments' | 'exam' | null;
  initialSubjectTopic: string | null;
  initialExamSessionId?: string | null;
  initialExamClassId?: string | null;
  initialResourceId?: string | null;
  initialAssignmentId?: string | null;
  routeSubjectSlug: string | null;
  onActiveTabChange: (tab: 'lesson' | 'assignment' | 'exam') => void;
  onSubjectSelected: (subject: string) => void;
  onExitGroup: () => void;
  onAskAI: (prompt: string, subject?: string) => void;
}

function PendingSubmissionImagePreview({ file }: { file: File }) {
  const [imageUrl, setImageUrl] = useState('');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!imageUrl) return <FileImage className="h-4 w-4 shrink-0 text-blue-700" />;
  return (
    <>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-label={`Xem trước ảnh ${file.name}`}
        className="shrink-0 overflow-hidden rounded border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <img src={imageUrl} alt="" className="h-10 w-10 object-cover" />
      </button>
      {expanded  && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/80 p-4"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setExpanded(false); }}
          onKeyDown={(event) => { if (event.key === 'Escape') setExpanded(false); }}
        >
          <section role="dialog" aria-modal="true" aria-label={`Xem trước ${file.name}`} className="relative flex max-h-[92vh] max-w-[94vw] flex-col overflow-hidden rounded-xl bg-white p-2 shadow-2xl">
            <button type="button" onClick={() => setExpanded(false)} aria-label="Đóng xem trước" className="absolute right-3 top-3 z-10 rounded-full bg-white/95 p-2 text-slate-700 shadow hover:bg-white">
              <X className="h-5 w-5" />
            </button>
            <img src={imageUrl} alt={file.name} className="max-h-[82vh] max-w-[92vw] rounded-lg object-contain" />
            <p className="truncate px-2 pt-2 text-center text-xs text-slate-600">{file.name}</p>
          </section>
        </div>
      )}
    </>
  );
}

type Semester = 'Kỳ 1' | 'Kỳ 2';
const maxSubmissionFiles = 5;
const maxSubmissionFileBytes = 10 * 1024 * 1024;
const submissionFileExtensions = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx',
]);
type LearningGroup = {
  key: string;
  classId: string;
  className: string;
  classCode: string;
  subject: string;
  academicYear: string;
  teacherName: string | null;
  teacherGender?: 'female' | 'male' | 'other' | 'unspecified' | null;
  resources: StudentLearningResourceSummary[];
  assignments: StudentAssignmentSummary[];
};

type LearningGroupSource = Pick<
  LearningGroup,
  'classId' | 'className' | 'classCode' | 'subject' | 'academicYear' | 'teacherName'
  | 'teacherGender'
>;

type ChapterGroup = {
  chapter: string;
  lessons: Array<{ lesson: string; resources: StudentLearningResourceSummary[] }>;
};

type AssignmentChapterGroup = {
  chapter: string;
  isFree?: boolean;
  lessons: Array<{ lesson: string; assignments: StudentAssignmentSummary[] }>;
};

function displaySemester(value: string): Semester {
  return value === 'Kỳ 2' ? 'Kỳ 2' : 'Kỳ 1';
}

function formatDueDate(value: string) {
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}

function isAssignmentPastDue(assignment: Pick<StudentAssignmentSummary, 'dueAt'>, now = Date.now()) {
  return now > new Date(assignment.dueAt).getTime();
}

function assignmentStatus(assignment: StudentAssignmentSummary, now = Date.now()) {
  if (assignment.score !== null) return `Đã chấm - ${assignment.score}/10`;
  if (assignment.submittedAt) return 'Đã làm';
  return isAssignmentPastDue(assignment, now) ? 'Quá hạn nộp bài' : 'Chưa làm';
}

function assignmentStatusPriority(assignment: StudentAssignmentSummary) {
  if (assignment.score !== null) return 2;
  return assignment.submittedAt ? 1 : 0;
}

function sortAssignmentsByStatus(assignments: StudentAssignmentSummary[]) {
  return assignments
    .map((assignment, index) => ({ assignment, index }))
    .sort((first, second) =>
      assignmentStatusPriority(first.assignment) - assignmentStatusPriority(second.assignment)
      || first.index - second.index)
    .map(({ assignment }) => assignment);
}

function assignmentGradeRevision(assignment: Pick<StudentAssignmentSummary, 'gradedAt' | 'score'>) {
  return assignment.gradedAt ?? `score:${assignment.score}`;
}

function assignmentGradeReadStorageKey(studentUserId: string) {
  return `eduflow.student.assignment-grades-read:${studentUserId}`;
}

function examGradeRevision(result: StudentExamResult) {
  return result.grade.gradedAt;
}

function studentFacingAssignmentIntroduction(introduction: string, assignment: StudentAssignment) {
  const lines = introduction.split(/\r?\n/);
  const metadataLines = lines
    .map((line, index) => ({ line: line.trim(), index }))
    .filter(({ line }) => line);
  const [titleLine, subjectLine] = metadataLines;
  if (titleLine?.line !== `Bài tập: ${assignment.title}`
    || !/^.+\s-\sKhối\s+[^-]+\s-\s.+$/i.test(subjectLine?.line ?? '')) {
    return introduction;
  }
  return lines.slice(subjectLine.index + 1).join('\n').trim();
}

function canEditAssignment(assignment: StudentAssignment, now = Date.now()) {
  return !isAssignmentPastDue(assignment, now)  && assignment.score === null;
}

function normalizeSubjectName(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleUpperCase('vi').replace(/[^A-Z0-9]/g, '');
}

function teacherLabel(name: string | null, gender?: LearningGroup['teacherGender']) {
  if (!name) return '';
  if (/^(cô|thầy)\s/i.test(name)) return name;
  const honorific = gender === 'female' ? 'Cô' : gender === 'male' ? 'Thầy' : 'GV';
  return `${honorific} ${name}`;
}

function scoreColor(score: number) {
  const stops = [
    { score: 0, color: [17, 24, 39] },
    { score: 2, color: [185, 28, 28] },
    { score: 4, color: [234, 88, 12] },
    { score: 6, color: [202, 138, 4] },
    { score: 8, color: [101, 163, 13] },
    { score: 10, color: [21, 128, 61] },
  ];
  const boundedScore = Math.min(10, Math.max(0, score));
  const upperIndex = stops.findIndex((stop) => stop.score >= boundedScore);
  const upper = stops[upperIndex] ?? stops[stops.length - 1];
  const lower = stops[Math.max(0, upperIndex - 1)];
  const ratio = (boundedScore - lower.score) / (upper.score - lower.score || 1);
  const channels = lower.color.map((channel, index) =>
    Math.round(channel + (upper.color[index] - channel) * ratio));
  return `rgb(${channels.join(' ')})`;
}

function TourAssignmentExample() {
  const [answer, setAnswer] = useState('x^2 + 2x + 1 = 0');
  const [normalized, setNormalized] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [formatError, setFormatError] = useState('');
  const speech = useSpeechInput((transcript) => {
    setAnswer((current) => `${current}${current  && !/\s$/.test(current) ? ' ' : ''}${transcript}`);
    setNormalized(false);
    setFormatError('');
  });
  const normalizeAnswer = async () => {
    if (!answer.trim() || formatting) return;
    setFormatting(true);
    setFormatError('');
    setNormalized(false);
    try {
      const response = await authenticatedFetch('/api/ai/format-answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: answer }),
      });
      const result: {
        success: boolean;
        data?: { formattedText?: string };
        message?: string;
      } = await response.json();
      const formattedText = result.data?.formattedText;
      if (!response.ok || !result.success || typeof formattedText !== 'string' || !formattedText.trim()) {
        throw new Error('Không thể chuẩn hóa câu trả lời. Vui lòng thử lại.');
      }
      setAnswer(formattedText.trim());
      setNormalized(true);
    } catch {
      setFormatError('Không thể chuẩn hóa câu trả lời. Vui lòng thử lại.');
    } finally {
      setFormatting(false);
    }
  };

  return (
    <article className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <p className="text-sm font-bold text-blue-700">Bài Câu hỏi tự luận mẫu · chỉ trong hướng dẫn</p>
      <div className="mt-3 rounded-xl bg-slate-50 p-4 text-base leading-7 text-slate-800">
        <MathText text="Giải phương trình x^2 + 2x + 1 = 0 và trình bày cách làm." />
      </div>
      <label data-guide-target="student-assignment-answer" className="mt-4 block text-sm font-semibold text-slate-700">
        Câu trả lời
        <MathAnswerEditor
          keyboardSubject="Toán"
          value={answer}
          editable={!formatting}
          onChange={(value) => {
            setAnswer(value);
            setNormalized(false);
            setFormatError('');
          }}
          onBlur={() => setNormalized(false)}
        />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-guide-target="student-assignment-normalize"
          onClick={() => void normalizeAnswer()}
          disabled={formatting || !answer.trim()}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-blue-200 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-wait disabled:opacity-60"
        >
          {formatting
            ? <><LoaderCircle className="h-4 w-4 animate-spin" /> Đang gửi...</>
            : <><Sparkles className="h-4 w-4" /> Chuẩn hóa ký hiệu</>}
        </button>
        <button
          type="button"
          data-guide-target="student-assignment-mic"
          onClick={() => speech.toggle()}
          disabled={formatting}
          className={`inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold ${
            speech.listening
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          {speech.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          {speech.listening ? 'Dừng ghi âm' : 'Trả lời bằng giọng nói'}
        </button>
      </div>
      {formatting  && <p role="status" className="mt-2 text-xs text-blue-700">Đang chuẩn hóa ký hiệu LaTeX...</p>}
      {normalized  && <p role="status" className="mt-2 text-xs text-emerald-700">Đã chuẩn hóa ký hiệu; câu trả lời chưa được nộp.</p>}
      {formatError  && <p role="alert" className="mt-2 text-xs text-rose-700">{formatError}</p>}
      {speech.error  && <p role="alert" className="mt-2 text-xs text-rose-700">{speech.error}</p>}
      <p className="mt-3 text-xs leading-5 text-slate-500">Có thể thử nhập, chuẩn hóa hoặc đọc câu trả lời. Nội dung mẫu chỉ nằm trong trình duyệt; tour không lưu hay nộp bài.</p>
    </article>
  );
}

export function MyClasses(props: MyClassesProps) {
  const language = useAppLanguage();
  const {
    studentUserId,
    isDemo = false,
    isGuideActive = false,
    initialSubjectCode,
    initialSubjectView,
    initialSubjectTopic,
    initialExamSessionId,
    initialExamClassId,
    initialResourceId,
    initialAssignmentId,
    routeSubjectSlug,
    onActiveTabChange,
    onSubjectSelected,
    onExitGroup,
    onAskAI,
  } = props;
  const [resources, setResources] = useState<StudentLearningResourceSummary[]>([]);
  const [resourceDetail, setResourceDetail] = useState<StudentLearningResource | null>(null);
  const [resourceDetailLoading, setResourceDetailLoading] = useState(false);
  const [resourceDetailError, setResourceDetailError] = useState('');
  const [assignments, setAssignments] = useState<StudentAssignmentSummary[]>([]);
  const [assignmentDetail, setAssignmentDetail] = useState<StudentAssignment | null>(null);
  const [assignmentDetailLoading, setAssignmentDetailLoading] = useState(false);
  const [assignmentDetailError, setAssignmentDetailError] = useState('');
  const [assignmentDetailReloadKey, setAssignmentDetailReloadKey] = useState(0);
  const [examResults, setExamResults] = useState<StudentExamResult[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [subjectAverages, setSubjectAverages] = useState<StudentSubjectAverage[]>([]);
  const [averageLoadError, setAverageLoadError] = useState('');
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [gradeReadError, setGradeReadError] = useState('');
  const [readGradedAssignments, setReadGradedAssignments] = useState<Record<string, string>>({});
  const [examResultsLoading, setExamResultsLoading] = useState(true);
  const [examResultsError, setExamResultsError] = useState('');
  const [examGradeReadError, setExamGradeReadError] = useState('');
  const [query, setQuery] = useState('');
  const [semester, setSemester] = useState<Semester>('Kỳ 1');
  const [activeTab, setActiveTab] = useState<'lesson' | 'assignment' | 'exam'>(() => (
    initialSubjectView === 'assignments' ? 'assignment' : initialSubjectView === 'exam' ? 'exam' : 'lesson'
  ));
  useEffect(() => {
    onActiveTabChange(activeTab);
  }, [activeTab, onActiveTabChange]);
  const [contentSidebarHidden, setContentSidebarHidden] = useState(false);
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [selectedResourceId, setSelectedResourceId] = useState<string | null>(null);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(null);
  const [responseText, setResponseText] = useState('');
  const [submissionFiles, setSubmissionFiles] = useState<File[]>([]);
  const [submitError, setSubmitError] = useState('');
  const [bookmarkError, setBookmarkError] = useState('');
  const [bookmarkPending, setBookmarkPending] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formattingAnswerIndex, setFormattingAnswerIndex] = useState<number | null>(null);
  const [formatAnswerError, setFormatAnswerError] = useState('');
  const [formatAnswerErrorIndex, setFormatAnswerErrorIndex] = useState<number | null>(null);
  const [formattedOriginalAnswers, setFormattedOriginalAnswers] = useState<Record<string, string>>({});
  const [editingAnswerIndex, setEditingAnswerIndex] = useState<number | null>(null);
  const [editingPlainAnswer, setEditingPlainAnswer] = useState(false);
  const [resourceFileUrl, setResourceFileUrl] = useState<string | null>(null);
  const [resourceFileLoading, setResourceFileLoading] = useState(false);
  const [resourceFileError, setResourceFileError] = useState('');
  const refreshInFlight = useRef(false);
  const refreshGeneration = useRef(0);
  const mounted = useRef(false);
  const assignmentDetailRefreshController = useRef<AbortController | null>(null);
  const refreshExamResultsRef = useRef<(() => Promise<void>) | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const responseDraft = useRef({ assignmentId: null as string | null, dirty: false });
  const speechTargetIndex = useRef<number | null>(null);
  const saved = useSavedItems();
  const savedResourceIds = new Set(saved.items.filter((item) => item.type === 'resource').map((item) => item.id));
  const savedAssignmentIds = new Set(saved.items.filter((item) => item.type === 'assignment'  && 'assignmentId' in item).map((item) => item.id));
  const savedExamIds = new Set(saved.items.filter((item) => item.type === 'exam'  && 'sessionId' in item).map((item) => item.id));

  useEffect(() => {
    try {
      const stored = localStorage.getItem(assignmentGradeReadStorageKey(studentUserId));
      if (!stored) {
        setReadGradedAssignments({});
        setGradeReadError('');
        return;
      }
      const parsed: unknown = JSON.parse(stored);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || Object.values(parsed).some((revision) => typeof revision !== 'string')) {
        throw new Error('Dữ liệu trạng thái bài chấm đã xem không hợp lệ.');
      }
      setReadGradedAssignments(parsed as Record<string, string>);
      setGradeReadError('');
    } catch (error) {
      setGradeReadError(error instanceof Error ? error.message : 'Không thể đọc trạng thái bài chấm đã xem.');
    }
  }, [studentUserId]);

  useEffect(() => {
    let active = true;
    let refreshing = false;
    const refreshExamResults = async () => {
      if (refreshing) return;
      refreshing = true;
      setExamResultsLoading(true);
      try {
        const nextResults = await listStudentExamResults();
        if (active) {
          setExamResults(nextResults);
          setExamResultsError('');
        }
      } catch (requestError) {
        if (active) {
          setExamResultsError(
            requestError instanceof Error ? requestError.message : 'Không thể tải kết quả kiểm tra.',
          );
        }
      } finally {
        if (active) setExamResultsLoading(false);
        refreshing = false;
      }
    };
    refreshExamResultsRef.current = refreshExamResults;
    void refreshExamResults();
    return () => {
      active = false;
      if (refreshExamResultsRef.current === refreshExamResults) {
        refreshExamResultsRef.current = null;
      }
    };
  }, [studentUserId]);

  const refresh = async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    const generation = ++refreshGeneration.current;
    setLoading(true);
    try {
      const [nextResources, nextAssignments, nextClasses] = await Promise.all([
        listStudentLearningResourceSummaries(),
        listStudentAssignmentSummaries(),
        listClasses(),
      ]);
      if (!mounted.current || generation !== refreshGeneration.current) return;
      setResources(nextResources);
      setResourceDetail(null);
      setAssignments(nextAssignments);
      setClasses(nextClasses);
      setLoadError('');
      const selectedAssignmentIdToRefresh = activeTab === 'assignment' ? assignmentDetail?.id : null;
      if (selectedAssignmentIdToRefresh) {
        assignmentDetailRefreshController.current?.abort();
        const controller = new AbortController();
        assignmentDetailRefreshController.current = controller;
        setAssignmentDetailLoading(true);
        getStudentAssignment(selectedAssignmentIdToRefresh, controller.signal)
          .then((detail) => {
            if (mounted.current  && generation === refreshGeneration.current  && !controller.signal.aborted) {
              setAssignmentDetail(detail);
              setAssignmentDetailError('');
            }
          })
          .catch((requestError: unknown) => {
            if (mounted.current  && generation === refreshGeneration.current  && !controller.signal.aborted) {
              setAssignmentDetailError(requestError instanceof Error
                ? requestError.message
                : 'Không thể tải chi tiết bài tập.');
            }
          })
          .finally(() => {
            if (mounted.current  && generation === refreshGeneration.current  && !controller.signal.aborted) {
              setAssignmentDetailLoading(false);
            }
          });
      }
    } catch (requestError) {
      if (!mounted.current || generation !== refreshGeneration.current) return;
      setLoadError(requestError instanceof Error ? requestError.message : 'Không thể tải tài liệu lớp học.');
    } finally {
      if (mounted.current  && generation === refreshGeneration.current) setLoading(false);
      refreshInFlight.current = false;
    }
  };
  refreshRef.current = refresh;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // StrictMode replays this cleanup; keep the in-flight initial load valid.
      assignmentDetailRefreshController.current?.abort();
    };
  }, []);

  useEffect(() => {
    void refreshRef.current();
  }, []);

  const refreshPageData = () => {
    void refresh();
    void refreshExamResultsRef.current?.();
  };

  useEffect(() => {
    let active = true;
    setAverageLoadError('');
    listStudentSubjectAverages(semester)
      .then((averages) => {
        if (active) setSubjectAverages(averages);
      })
      .catch((requestError) => {
        if (active) {
          setAverageLoadError(
            requestError instanceof Error ? requestError.message : 'Không thể tải điểm trung bình môn.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [semester]);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const groups = useMemo(() => {
    const grouped = new Map<string, LearningGroup>();
    const ensureGroup = (item: LearningGroupSource) => {
      const key = `${item.classId}:${item.subject}:${item.academicYear}`;
      const group = grouped.get(key) ?? {
        key,
        classId: item.classId,
        className: item.className,
        classCode: item.classCode,
        subject: item.subject,
        academicYear: item.academicYear,
        teacherName: item.teacherName,
        teacherGender: item.teacherGender,
        resources: [],
        assignments: [],
      };
      if (!group.teacherName  && item.teacherName) group.teacherName = item.teacherName;
      if (!group.teacherGender  && item.teacherGender) group.teacherGender = item.teacherGender;
      grouped.set(key, group);
      return group;
    };
    resources.forEach((resource) => ensureGroup(resource).resources.push(resource));
    assignments.forEach((assignment) => ensureGroup(assignment).assignments.push(assignment));
    classes.forEach((classroom) => {
      classroom.subjects?.forEach(({ subject, teacherName, teacherGender }) => {
        ensureGroup({
          classId: classroom.id,
          className: classroom.name,
          classCode: classroom.code,
          subject,
          academicYear: classroom.academic_year,
          teacherName,
          teacherGender,
        });
      });
    });
    return Array.from(grouped.values()).sort((first, second) =>
      first.classCode.localeCompare(second.classCode, 'vi') || first.subject.localeCompare(second.subject, 'vi'));
  }, [assignments, classes, resources]);

  useEffect(() => {
    if (!initialAssignmentId || selectedGroupKey) return;
    const match = groups.find((group) => group.assignments.some((item) => item.id === initialAssignmentId));
    const assignment = match?.assignments.find((item) => item.id === initialAssignmentId);
    if (!match || !assignment) return;
    setSemester(displaySemester(assignment.semester));
    setSelectedGroupKey(match.key);
    setSelectedAssignmentId(assignment.id);
    setSelectedResourceId(null);
    setActiveTab('assignment');
  }, [groups, initialAssignmentId, selectedGroupKey]);

  useEffect(() => {
    if (!initialExamSessionId || !initialExamClassId || selectedGroupKey) return;
    const result = examResults.find((item) => item.sessionId === initialExamSessionId  && item.classId === initialExamClassId);
    if (!result) return;
    const match = groups.find((group) => group.classId === result.classId
       && group.academicYear === result.academicYear
       && normalizeSubjectName(group.subject) === normalizeSubjectName(result.subject));
    if (!match) return;
    setSemester(result.semester === 'Kỳ 2' ? 'Kỳ 2' : 'Kỳ 1');
    setSelectedGroupKey(match.key);
    setActiveTab('exam');
  }, [examResults, groups, initialExamClassId, initialExamSessionId, selectedGroupKey]);

  useEffect(() => {
    if (!initialResourceId || selectedGroupKey) return;
    const match = groups.find((group) => group.resources.some((item) => item.id === initialResourceId));
    if (match) {
      const resource = match.resources.find((item) => item.id === initialResourceId);
      if (!resource) return;
      setSemester(displaySemester(resource.semester));
      setSelectedGroupKey(match.key);
      setSelectedResourceId(resource.id);
      setActiveTab('lesson');
    }
  }, [groups, initialResourceId, selectedGroupKey]);

  useEffect(() => {
    if (initialAssignmentId || initialResourceId || initialExamSessionId) return;
    if (!routeSubjectSlug) {
      if (selectedGroupKey) {
        setSelectedGroupKey(null);
        setSelectedResourceId(null);
        setSelectedAssignmentId(null);
      }
      return;
    }
    const currentGroup = groups.find((group) => group.key === selectedGroupKey);
    if (currentGroup  && getStudentSubjectSlug(currentGroup.subject) === routeSubjectSlug) return;
    const match = groups.find((group) => getStudentSubjectSlug(group.subject) === routeSubjectSlug);
    if (!match) {
      setSelectedGroupKey(null);
      return;
    }
    setSelectedGroupKey(match.key);
    setSelectedResourceId(null);
    setSelectedAssignmentId(null);
    setActiveTab(initialSubjectView === 'assignments'
      ? 'assignment'
      : initialSubjectView === 'exam' ? 'exam' : 'lesson');
  }, [groups, initialAssignmentId, initialExamSessionId, initialResourceId, initialSubjectView, routeSubjectSlug, selectedGroupKey]);

  useEffect(() => {
    if (!routeSubjectSlug  && !initialResourceId  && !initialAssignmentId  && !initialExamSessionId  && !selectedGroupKey  && initialSubjectCode) {
      const subjectCode = normalizeSubjectName(initialSubjectCode).replace(/\d+$/, '');
      const match = groups.find((group) => {
        const subjectName = normalizeSubjectName(group.subject);
        return group.subject.toLocaleLowerCase('vi').includes(initialSubjectCode.toLocaleLowerCase('vi'))
          || (subjectCode.length >= 3  && subjectName.startsWith(subjectCode))
          || getStudentSubjectSlug(group.subject) === initialSubjectCode.toLocaleLowerCase('vi');
      });
      if (match) {
        setSelectedGroupKey(match.key);
        if (initialSubjectView === 'assignments') {
          setActiveTab('assignment');
          const assignment = match.assignments.find((item) => item.semester === semester  && !item.submittedAt);
          setSelectedAssignmentId(assignment?.id ?? null);
        } else if (initialSubjectView === 'exam') {
          setActiveTab('exam');
        } else {
          setActiveTab('lesson');
          const resource = match.resources.find((item) =>
            displaySemester(item.semester) === semester
             && (!initialSubjectTopic
              || `${item.title} ${item.chapter} ${item.lesson}`.toLocaleLowerCase('vi')
                .includes(initialSubjectTopic.toLocaleLowerCase('vi'))));
          setSelectedResourceId(resource?.id ?? null);
        }
      }
    }
  }, [groups, initialAssignmentId, initialExamSessionId, initialResourceId, initialSubjectCode, initialSubjectTopic, initialSubjectView, routeSubjectSlug, selectedGroupKey, semester]);

  const filteredGroups = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('vi');
    return groups.filter((group) =>
      `${group.classCode} ${group.className} ${group.subject} ${group.teacherName}`
        .toLocaleLowerCase('vi').includes(normalizedQuery));
  }, [groups, query]);
  const selectedGroup = groups.find((group) => group.key === selectedGroupKey) ?? null;
  const selectedGroupExamResults = useMemo(() => selectedGroup
    ? examResults.filter((result) => (
      result.classId === selectedGroup.classId
       && result.academicYear === selectedGroup.academicYear
       && normalizeSubjectName(result.subject) === normalizeSubjectName(selectedGroup.subject)
    ))
    : [], [examResults, selectedGroup]);
  const readExamGrades = useMemo(() => Object.fromEntries(
    examResults
      .filter((result) => result.grade.isRead)
      .map((result) => [result.sessionId, examGradeRevision(result)]),
  ), [examResults]);
  const visibleResources = useMemo(
    () => selectedGroup?.resources.filter((resource) => displaySemester(resource.semester) === semester) ?? [],
    [selectedGroup, semester],
  );
  const textbookResources = useMemo(
    () => visibleResources.filter(isTextbookClassResource),
    [visibleResources],
  );
  const chapterGroups = useMemo(() => {
    const chapters = new Map<string, Map<string, StudentLearningResourceSummary[]>>();
    visibleResources.filter((resource) => !isTextbookClassResource(resource)).forEach((resource) => {
      const chapter = chapters.get(resource.chapter) ?? new Map<string, StudentLearningResourceSummary[]>();
      const lessonName = isChapterLevelResourceLesson(resource.lesson) ? '' : resource.lesson;
      const lessons = chapter.get(lessonName) ?? [];
      lessons.push(resource);
      chapter.set(lessonName, lessons);
      chapters.set(resource.chapter, chapter);
    });
    return Array.from(chapters.entries())
      .map(([chapter, lessons]): ChapterGroup => ({
        chapter,
        lessons: Array.from(lessons.entries())
          .map(([lesson, items]) => ({ lesson, resources: items }))
          .sort((first, second) => first.lesson.localeCompare(second.lesson, 'vi', { numeric: true })),
      }))
      .sort((first, second) => first.chapter.localeCompare(second.chapter, 'vi', { numeric: true }));
  }, [visibleResources]);
  const visibleAssignments = useMemo(
    () => selectedGroup?.assignments.filter((assignment) =>
      assignment.semester === semester) ?? [],
    [selectedGroup, semester],
  );
  const assignmentChapterGroups = useMemo(() => {
    const chapters = new Map<string, Map<string, StudentAssignmentSummary[]>>();
    const freeAssignments: StudentAssignmentSummary[] = [];
    visibleAssignments.forEach((assignment) => {
      if (!assignment.chapter.trim() || !assignment.lesson.trim()) {
        freeAssignments.push(assignment);
        return;
      }
      const chapter = chapters.get(assignment.chapter) ?? new Map<string, StudentAssignmentSummary[]>();
      const lessons = chapter.get(assignment.lesson) ?? [];
      lessons.push(assignment);
      chapter.set(assignment.lesson, lessons);
      chapters.set(assignment.chapter, chapter);
    });
    const groups = Array.from(chapters.entries())
      .map(([chapter, lessons]): AssignmentChapterGroup => ({
        chapter,
        lessons: Array.from(lessons.entries())
          .map(([lesson, items]) => ({ lesson, assignments: sortAssignmentsByStatus(items) }))
          .sort((first, second) => first.lesson.localeCompare(second.lesson, 'vi', { numeric: true })),
      }))
      .sort((first, second) => first.chapter.localeCompare(second.chapter, 'vi', { numeric: true }));
    if (freeAssignments.length) {
      groups.unshift({
        chapter: 'Bài tập tự do',
        isFree: true,
        lessons: [{ lesson: '', assignments: sortAssignmentsByStatus(freeAssignments) }],
      });
    }
    return groups;
  }, [visibleAssignments]);
  const selectedResource = visibleResources.find((resource) => resource.id === selectedResourceId) ?? visibleResources[0] ?? null;
  const isSelectedTextbook = Boolean(selectedResource  && isTextbookClassResource(selectedResource));
  const selectedResourceContent = resourceDetail?.id === selectedResource?.id ? resourceDetail : null;
  const selectedAssignmentSummary = visibleAssignments.find((assignment) => assignment.id === selectedAssignmentId)
    ?? visibleAssignments[0]
    ?? null;
  const selectedAssignment = assignmentDetail?.id === selectedAssignmentSummary?.id ? assignmentDetail : null;
  const selectedAssignmentContent = selectedAssignment
    ? parseAssignmentContent(selectedAssignment.description)
    : null;
  const assignmentIntroduction = selectedAssignment  && selectedAssignmentContent
    ? studentFacingAssignmentIntroduction(selectedAssignmentContent.introduction, selectedAssignment)
    : '';
  const structuredAnswers = selectedAssignmentContent
    ? parseAssignmentAnswers(responseText, selectedAssignmentContent.questions.length)
    : null;
  const legacyAssignmentResponse = selectedAssignmentContent  && responseText.trim()  && !structuredAnswers
    ? responseText
    : '';
  const assignmentAnswerValues = selectedAssignmentContent
    ? structuredAnswers ?? Array.from({ length: selectedAssignmentContent.questions.length }, () => '')
    : [];
  const formattedAnswerIndexes = new Set(Object.keys(formattedOriginalAnswers).map(Number));
  const plainAnswerIndexes = formattedAnswerIndexes.has(-1) ? new Set<number>([0]) : new Set<number>();
  const hasAnswersToFormat = selectedAssignmentContent
    ? getAnswersToNormalize(assignmentAnswerValues, formattedAnswerIndexes).length > 0
    : getAnswersToNormalize([responseText], plainAnswerIndexes).length > 0;
  const assignmentQuestionMaximums = distributeAssignmentPoints(selectedAssignmentContent?.questions.length ?? 0);
  const speech = useSpeechInput((transcript) => {
    const targetIndex = speechTargetIndex.current;
    if (targetIndex === null) return;
    responseDraft.current.dirty = true;
    if (targetIndex >= 0) {
      setFormattedOriginalAnswers((current) => {
        if (!(String(targetIndex) in current)) return current;
        const next = { ...current };
        delete next[String(targetIndex)];
        return next;
      });
    } else {
      setFormattedOriginalAnswers((current) => {
        if (!('-1' in current)) return current;
        const next = { ...current };
        delete next['-1'];
        return next;
      });
    }
    setResponseText((currentText) => {
      const appendTranscript = (answer: string) => (
        `${answer}${answer  && !/\s$/.test(answer) ? ' ' : ''}${transcript}`
      );
      if (targetIndex < 0) return appendTranscript(currentText);
      const questionCount = selectedAssignmentContent?.questions.length ?? 0;
      const answers = parseAssignmentAnswers(currentText, questionCount)
        ?? Array.from({ length: questionCount }, () => '');
      if (targetIndex >= answers.length) return currentText;
      answers[targetIndex] = appendTranscript(answers[targetIndex]);
      return serializeAssignmentAnswers(answers);
    });
  });
  const { cancel: cancelSpeech } = speech;
  const toggleSpeechForAnswer = (index: number) => {
    if (speech.listening  && speechTargetIndex.current !== index) cancelSpeech();
    speechTargetIndex.current = index;
    speech.toggle();
  };
  const selectedResourceIdForDetail = activeTab === 'lesson' ? selectedResource?.id : undefined;
  const selectStudentResource = (resource: StudentLearningResourceSummary) => {
    setSelectedResourceId(resource.id);
    setSelectedAssignmentId(null);
    if (!isDemo) {
      void recordStudentLearningActivity('resource_view').catch((activityError: unknown) => {
        console.error('Could not record student learning-resource activity.', activityError);
      });
    }
  };

  useEffect(() => {
    if (!selectedResourceIdForDetail) {
      setResourceDetailLoading(false);
      return;
    }
    if (resourceDetail?.id === selectedResourceIdForDetail) return;
    let active = true;
    setResourceDetail(null);
    setResourceDetailError('');
    setResourceDetailLoading(true);
    getStudentLearningResource(selectedResourceIdForDetail)
      .then((detail) => {
        if (active) setResourceDetail(detail);
      })
      .catch((requestError) => {
        if (active) {
          setResourceDetailError(requestError instanceof Error ? requestError.message : 'Không thể tải nội dung bài giảng.');
        }
      })
      .finally(() => {
        if (active) setResourceDetailLoading(false);
      });
    return () => { active = false; };
  }, [resourceDetail?.id, selectedResourceIdForDetail]);

  const selectedResourceIdForFile = activeTab === 'lesson' ? selectedResource?.id : undefined;
  const selectedFileId = selectedResourceIdForFile ? selectedResource?.files[0]?.id : undefined;

  useEffect(() => {
    if (!selectedResourceIdForFile || !selectedFileId) {
      setResourceFileUrl(null);
      setResourceFileError('');
      setResourceFileLoading(false);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    setResourceFileUrl(null);
    setResourceFileError('');
    setResourceFileLoading(true);
    downloadClassLearningResourceFile(selectedResourceIdForFile, selectedFileId)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResourceFileUrl(objectUrl);
      })
      .catch((downloadError) => {
        if (active) setResourceFileError(downloadError instanceof Error ? downloadError.message : 'Không thể tải tệp đính kèm.');
      })
      .finally(() => {
        if (active) setResourceFileLoading(false);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [selectedResourceIdForFile, selectedFileId]);
  const [expandedChapters, setExpandedChapters] = useState<Set<string>>(() => new Set());
  const [expandedLessons, setExpandedLessons] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (selectedResource) {
      setExpandedChapters((current) => new Set(current).add(selectedResource.chapter));
      setExpandedLessons((current) => new Set(current).add(`${selectedResource.chapter}:${selectedResource.lesson}`));
    }
  }, [selectedResource]);

  useEffect(() => {
    if (selectedAssignmentSummary) {
      const chapterKey = `assignment:${selectedAssignmentSummary.chapter}`;
      setExpandedChapters((current) => new Set(current).add(chapterKey));
      setExpandedLessons((current) => new Set(current).add(`${chapterKey}:${selectedAssignmentSummary.lesson}`));
    }
  }, [selectedAssignmentSummary]);
  useEffect(() => {
    const assignmentId = activeTab === 'assignment' ? selectedAssignmentSummary?.id : undefined;
    assignmentDetailRefreshController.current?.abort();
    assignmentDetailRefreshController.current = null;
    if (!assignmentId) {
      setAssignmentDetail(null);
      setAssignmentDetailLoading(false);
      setAssignmentDetailError('');
      return;
    }
    const controller = new AbortController();
    setAssignmentDetail(null);
    setAssignmentDetailLoading(true);
    setAssignmentDetailError('');
    getStudentAssignment(assignmentId, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) setAssignmentDetail(detail);
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) {
          setAssignmentDetailError(requestError instanceof Error
            ? requestError.message
            : 'Không thể tải chi tiết bài tập.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setAssignmentDetailLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, assignmentDetailReloadKey, selectedAssignmentSummary?.id]);
  useEffect(() => {
    const assignmentId = selectedAssignmentSummary?.id ?? null;
    if (responseDraft.current.assignmentId !== assignmentId) {
      responseDraft.current = { assignmentId, dirty: false };
      setSubmissionFiles([]);
      setFormattedOriginalAnswers({});
      setEditingAnswerIndex(null);
      setEditingPlainAnswer(false);
      speechTargetIndex.current = null;
      cancelSpeech();
    }
    if (!responseDraft.current.dirty) setResponseText(selectedAssignment?.responseText ?? '');
  }, [selectedAssignmentSummary?.id, selectedAssignment?.responseText, cancelSpeech]);
  const allPendingAssignments = assignments.filter((assignment) => assignment.submittedAt === null);
  const submittedAssignments = assignments.filter((assignment) => assignment.submittedAt !== null);

  const openGroup = (group: LearningGroup, view: 'lesson' | 'assignment' | 'exam') => {
    setSelectedGroupKey(group.key);
    onSubjectSelected(group.subject);
    setActiveTab(view);
    const matchingResources = group.resources.filter((item) => displaySemester(item.semester) === semester);
    const matchingAssignments = group.assignments.filter((item) => item.semester === semester);
    if (view === 'assignment'  && matchingAssignments.length) {
      setSelectedAssignmentId(matchingAssignments[0].id);
      setSelectedResourceId(null);
    } else {
      setSelectedResourceId(matchingResources[0]?.id ?? null);
      setSelectedAssignmentId(null);
    }
    if (initialSubjectTopic) {
      const resourceMatch = matchingResources.find((item) =>
        `${item.title} ${item.chapter} ${item.lesson}`.toLocaleLowerCase('vi')
          .includes(initialSubjectTopic.toLocaleLowerCase('vi')));
      if (resourceMatch) setSelectedResourceId(resourceMatch.id);
    }
  };

  const handleSaveResource = async (resource: StudentLearningResourceSummary) => {
    try {
      if (savedResourceIds.has(resource.id)) {
        await saved.removeSavedItem('resource', resource.id);
      } else {
        await saved.saveItem({
        id: resource.id,
        type: 'resource',
        title: resource.title,
        subject: resource.subject,
        savedAt: new Date().toISOString(),
        });
      }
      setSubmitError('');
    } catch (saveError) {
      setSubmitError(saveError instanceof Error ? saveError.message : 'Không thể lưu tài liệu.');
    }
  };

  const toggleAssignmentBookmark = async (assignment: Pick<StudentAssignmentSummary, 'id' | 'title' | 'subject'>) => {
    if (bookmarkPending.includes(`assignment:${assignment.id}`)) return;
    setBookmarkPending((current) => [...current, `assignment:${assignment.id}`]);
    setBookmarkError('');
    try {
      if (savedAssignmentIds.has(assignment.id)) {
        await saved.removeSavedItem('assignment', assignment.id);
      } else {
        await saved.saveItem({
          id: assignment.id,
          type: 'assignment',
          title: assignment.title,
          subject: assignment.subject,
          savedAt: new Date().toISOString(),
          assignmentId: assignment.id,
        });
      }
    } catch (error) {
      setBookmarkError(error instanceof Error ? error.message : 'Không thể cập nhật nội dung đã lưu.');
    } finally {
      setBookmarkPending((current) => current.filter((key) => key !== `assignment:${assignment.id}`));
    }
  };

  const toggleExamBookmark = async (result: StudentExamResult) => {
    if (bookmarkPending.includes(`exam:${result.sessionId}`)) return;
    setBookmarkPending((current) => [...current, `exam:${result.sessionId}`]);
    setBookmarkError('');
    try {
      if (savedExamIds.has(result.sessionId)) {
        await saved.removeSavedItem('exam', result.sessionId);
      } else {
        await saved.saveItem({
          id: result.sessionId,
          type: 'exam',
          title: result.title,
          subject: result.subject,
          savedAt: new Date().toISOString(),
          sessionId: result.sessionId,
          classId: result.classId,
        });
      }
    } catch (error) {
      setBookmarkError(error instanceof Error ? error.message : 'Không thể cập nhật nội dung đã lưu.');
    } finally {
      setBookmarkPending((current) => current.filter((key) => key !== `exam:${result.sessionId}`));
    }
  };

  const toggleExpandedChapter = (chapter: string) => {
    setExpandedChapters((current) => {
      const next = new Set(current);
      if (next.has(chapter)) next.delete(chapter);
      else next.add(chapter);
      return next;
    });
  };

  const toggleExpandedLesson = (chapter: string, lesson: string) => {
    const key = `${chapter}:${lesson}`;
    setExpandedLessons((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const markAssignmentGradeAsRead = (assignment: StudentAssignmentSummary) => {
    if (assignment.score === null) return;
    const revision = assignmentGradeRevision(assignment);
    const next = { ...readGradedAssignments, [assignment.id]: revision };
    try {
      localStorage.setItem(assignmentGradeReadStorageKey(studentUserId), JSON.stringify(next));
      setReadGradedAssignments(next);
      setGradeReadError('');
    } catch (error) {
      setGradeReadError(error instanceof Error ? error.message : 'Không thể lưu trạng thái bài chấm đã xem.');
    }
  };

  const markExamGradeAsRead = useCallback(async (result: StudentExamResult) => {
    try {
      await markStudentExamResultRead(result.sessionId);
      if (!isDemo) {
        void recordStudentLearningActivity('result_view').catch((activityError: unknown) => {
          console.error('Could not record student exam-result activity.', activityError);
        });
      }
      setExamResults((current) => current.map((item) => (
        item.sessionId === result.sessionId
          ? { ...item, grade: { ...item.grade, isRead: true } }
          : item
      )));
      setExamGradeReadError('');
    } catch (error) {
      setExamGradeReadError(error instanceof Error ? error.message : 'Không thể lưu trạng thái bài thi đã xem.');
    }
  }, [isDemo]);

  const handleSubmitAssignment = async () => {
    const hasAnswer = submissionFiles.length > 0 || (selectedAssignmentContent
      ? assignmentAnswerValues.some((answer) => answer.trim())
      : Boolean(responseText.trim()));
    if (!selectedAssignment || !hasAnswer || !canEditAssignment(selectedAssignment, currentTime)) {
      setSubmitError('Nhập câu trả lời trước khi nộp bài.');
      return;
    }
    const submissionText = selectedAssignmentContent
      ? serializeAssignmentAnswers(assignmentAnswerValues)
      : responseText.trim() || (submissionFiles.length ? 'Bài làm gửi dưới dạng tệp đính kèm.' : '');
    if (submissionText.length > 20000) {
      setSubmitError('Bài làm không được vượt quá 20.000 ký tự.');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const submission = await submitAssignment(selectedAssignment.id, submissionText, submissionFiles);
      showToast(t(language, selectedAssignment.submittedAt ? 'Đã cập nhật bài nộp.' : 'Đã nộp bài.'));
      if (!isDemo) {
        void recordStudentLearningActivity('assignment_submit').catch((activityError: unknown) => {
          console.error('Could not record student assignment activity.', activityError);
        });
      }
      responseDraft.current.dirty = false;
      setSubmissionFiles([]);
      setEditingAnswerIndex(null);
      setEditingPlainAnswer(false);
      setAssignments((current) => current.map((assignment) => assignment.id === submission.assignmentId
        ? { ...assignment, submittedAt: submission.submittedAt, score: null, gradedAt: null }
        : assignment));
      setAssignmentDetail((current) => current?.id === submission.assignmentId
        ? {
          ...current,
          responseText: submission.responseText,
          submittedAt: submission.submittedAt,
          files: submission.files,
          score: null,
          teacherFeedback: '',
          questionScores: {},
          questionFeedback: {},
          gradedAt: null,
        }
        : current);
      setResponseText(submission.responseText);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (requestError) {
      setSubmitError(requestError instanceof Error ? requestError.message : 'Không thể nộp bài tập.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormatAllAnswers = async () => {
    if (!selectedAssignment || !canEditAssignment(selectedAssignment, currentTime) || formattingAnswerIndex !== null) return;
    const assignmentId = selectedAssignment.id;
    const questionCount = selectedAssignmentContent?.questions.length ?? 0;
    const answersToFormat = selectedAssignmentContent
      ? getAnswersToNormalize(assignmentAnswerValues, formattedAnswerIndexes)
      : getAnswersToNormalize([responseText], plainAnswerIndexes);
    if (!answersToFormat.length) return;
    setFormattingAnswerIndex(-2);
    setFormatAnswerError('');
    setFormatAnswerErrorIndex(null);
    const failures: string[] = [];
    let formattedCount = 0;
    try {
      for (const { index, answer } of answersToFormat) {
        const answerIndex = selectedAssignmentContent ? index : -1;
        try {
          const response = await authenticatedFetch('/api/ai/format-answer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: answer }),
          });
          const result: {
            success: boolean;
            data?: { formattedText?: string };
            message?: string;
          } = await response.json();
          const formattedText = result.data?.formattedText;
          if (!response.ok || !result.success || typeof formattedText !== 'string' || !formattedText.trim()) {
            throw new Error(result.message || `Không thể chuẩn hóa câu trả lời ${index + 1}.`);
          }
          if (responseDraft.current.assignmentId !== assignmentId) return;
          setFormattedOriginalAnswers((current) => (
            String(answerIndex) in current
              ? current
              : { ...current, [answerIndex]: answer }
          ));
          responseDraft.current.dirty = true;
          if (selectedAssignmentContent) {
            setResponseText((currentText) => {
              const currentAnswers = parseAssignmentAnswers(currentText, questionCount)
                ?? Array.from({ length: questionCount }, () => '');
              currentAnswers[index] = formattedText.trim();
              return serializeAssignmentAnswers(currentAnswers);
            });
          } else {
            setResponseText(formattedText.trim());
          }
          formattedCount += 1;
        } catch (requestError) {
          const label = selectedAssignmentContent ? `Câu ${index + 1}` : 'Bài làm';
          const message = requestError instanceof Error
            ? requestError.message
            : 'Không thể chuẩn hóa ký hiệu trong câu trả lời.';
          failures.push(`${label}: ${message}`);
        }
      }
      setEditingAnswerIndex(null);
      setEditingPlainAnswer(false);
      if (failures.length) {
        const successMessage = formattedCount ? `Đã chuẩn hóa ${formattedCount} câu. ` : '';
        setFormatAnswerError(`${successMessage}${failures.join(' ')}`);
        setFormatAnswerErrorIndex(-2);
      }
    } catch (requestError) {
      setFormatAnswerError(
        requestError instanceof Error ? requestError.message : 'Không thể chuẩn hóa ký hiệu trong câu trả lời.',
      );
      setFormatAnswerErrorIndex(-2);
    } finally {
      setFormattingAnswerIndex(null);
    }
  };

  const undoFormattedAnswer = (index: number) => {
    const original = formattedOriginalAnswers[String(index)];
    if (original === undefined || !selectedAssignmentContent) return;
    const questionCount = selectedAssignmentContent.questions.length;
    setResponseText((currentText) => {
      const currentAnswers = parseAssignmentAnswers(currentText, questionCount)
        ?? Array.from({ length: questionCount }, () => '');
      currentAnswers[index] = original;
      return serializeAssignmentAnswers(currentAnswers);
    });
    setFormattedOriginalAnswers((current) => {
      const next = { ...current };
      delete next[String(index)];
      return next;
    });
    responseDraft.current.dirty = true;
    setFormatAnswerError('');
    setFormatAnswerErrorIndex(null);
  };

  const undoFormattedPlainAnswer = () => {
    const original = formattedOriginalAnswers['-1'];
    if (original === undefined) return;
    setResponseText(original);
    setFormattedOriginalAnswers((current) => {
      const next = { ...current };
      delete next['-1'];
      return next;
    });
    responseDraft.current.dirty = true;
    setFormatAnswerError('');
    setFormatAnswerErrorIndex(null);
  };

  if (selectedGroup) {
    return (
      <section className="animate-fadeIn overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => {
              setSelectedGroupKey(null);
              onExitGroup();
            }} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100 hover:text-blue-700">
              <ChevronLeft className="h-5 w-5" /> {t(language, "Lớp học")}
            </button>
            <span className="h-6 border-l border-slate-200" />
            <div className="min-w-0">
              <p className="truncate text-base font-bold text-slate-900">{localizeStudentSubject(selectedGroup.subject, language)}</p>
            </div>
          </div>
          <button
            type="button"
            aria-controls="student-class-content-sidebar"
            aria-expanded={!contentSidebarHidden}
            onClick={() => setContentSidebarHidden((hidden) => !hidden)}
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
          >
            {contentSidebarHidden
              ? <><PanelLeftOpen className="h-4 w-4" /><span className="hidden sm:inline">{t(language, "Hiện danh mục")}</span></>
              : <><PanelLeftClose className="h-4 w-4" /><span className="hidden sm:inline">{t(language, "Ẩn danh mục")}</span></>}
          </button>
          <button
            type="button"
            onClick={refreshPageData}
            disabled={loading || examResultsLoading}
            className="inline-flex min-h-10 shrink-0 items-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            {t(language, 'Làm mới')}
          </button>
        </header>
        <div className={`grid min-h-[min(72vh,760px)] ${contentSidebarHidden ? 'grid-cols-1' : 'lg:grid-cols-[360px_minmax(0,1fr)]'}`}>
          {!contentSidebarHidden  && <aside
            id="student-class-content-sidebar"
            data-guide-target={activeTab === 'lesson'
              ? 'student-subject-lessons-sidebar'
              : activeTab === 'assignment'
                ? 'student-subject-assignment-sidebar'
                : 'student-subject-exam-sidebar'}
            data-guide-large-target=""
            className="min-w-0 overflow-x-hidden border-b border-slate-200 bg-slate-50/70 p-4 lg:border-b-0 lg:border-r sm:p-5"
          >
            <div className="mb-4 grid grid-cols-3 gap-2" role="tablist" aria-label={t(language, "Nội dung lớp học")} data-guide-target="student-subject-tabs">
              <button
                id="student-lessons-tab"
                type="button"
                role="tab"
                aria-selected={activeTab === 'lesson'}
                aria-controls="student-lessons-panel"
                onClick={() => setActiveTab('lesson')}
                className={`inline-flex min-h-10 items-center justify-center gap-1 rounded-lg px-1 text-xs font-semibold ${
                  activeTab === 'lesson' ? 'bg-blue-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                <BookOpen className="h-4 w-4" /> {t(language, "Bài giảng")}
              </button>
              <button
                id="student-assignments-tab"
                type="button"
                role="tab"
                aria-selected={activeTab === 'assignment'}
                aria-controls="student-assignments-panel"
                data-guide-target="student-subject-assignment-tab"
                onClick={() => setActiveTab('assignment')}
                className={`inline-flex min-h-10 items-center justify-center gap-0.5 rounded-lg px-0.5 text-xs font-semibold ${
                  activeTab === 'assignment' ? 'bg-rose-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                <ClipboardList className="h-4 w-4" /> {t(language, 'phrase:Bài tập::Assignments')}
                <span className={`rounded-full px-1.5 py-0.5 text-[0.6875rem] ${activeTab === 'assignment' ? 'bg-white/20' : 'bg-rose-50 text-rose-700'}`}>
                  {visibleAssignments.length}
                </span>
              </button>
              <button
                id="student-exams-tab"
                type="button"
                role="tab"
                aria-selected={activeTab === 'exam'}
                aria-controls="student-exams-panel"
                data-guide-target="student-subject-exam-tab"
                onClick={() => setActiveTab('exam')}
                className={`inline-flex min-h-10 items-center justify-center gap-0.5 rounded-lg px-0.5 text-xs font-semibold ${
                  activeTab === 'exam' ? 'bg-blue-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                <ClipboardCheck className="h-4 w-4" /> {t(language, 'phrase:Kiểm tra::Exams')}
                {selectedGroupExamResults.some((result) => (
                  readExamGrades[result.sessionId] !== examGradeRevision(result)
                ))  && (
                  <span
                    className={`h-2 w-2 rounded-full ${activeTab === 'exam' ? 'bg-white' : 'bg-rose-500'}`}
                    aria-label={t(language, "Có điểm kiểm tra mới")}
                  />
                )}
              </button>
            </div>
            {activeTab === 'lesson'  && (
              <div id="student-lessons-panel" role="tabpanel" aria-labelledby="student-lessons-tab">
            {textbookResources.length || chapterGroups.length ? (
              <nav aria-label="Danh sách bài giảng" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
                {textbookResources.map((resource) => (
                  <button
                    key={resource.id}
                    type="button"
                    aria-label={`Sách giáo khoa ${resource.title}`}
                    onClick={() => selectStudentResource(resource)}
                    className={`flex min-h-12 min-w-0 items-center gap-3 rounded-lg border px-3 py-2 text-left ${
                      selectedResource?.id === resource.id  && !selectedAssignment
                        ? 'border-blue-300 bg-blue-50 text-blue-900'
                        : 'border-slate-200 bg-white text-slate-800 hover:border-blue-200 hover:bg-blue-50/60'
                    }`}
                  >
                    <BookOpen className="h-5 w-5 shrink-0 text-blue-600" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold">{resource.title}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">Sách giáo khoa · PDF</span>
                    </span>
                  </button>
                ))}
                {chapterGroups.map(({ chapter, lessons }) => {
                  const chapterExpanded = expandedChapters.has(chapter);
                  return (
                    <section key={chapter} className="min-w-0 border-b border-slate-200/80 pb-1">
                      <button
                        type="button"
                        aria-expanded={chapterExpanded}
                        onClick={() => toggleExpandedChapter(chapter)}
                        className="flex min-h-10 min-w-0 w-full items-start justify-between gap-2 rounded-md px-2 py-2 text-left text-sm font-extrabold uppercase tracking-wide text-slate-800 hover:bg-white"
                      >
                        <span className="min-w-0 flex-1 whitespace-normal break-words">{chapter}</span>
                        {chapterExpanded ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
                      </button>
                      {chapterExpanded  && (
                        <div className="min-w-0 space-y-1 pl-3">
                          {lessons.map(({ lesson, resources: lessonResources }) => {
                            const lessonKey = `${chapter}:${lesson}`;
                            const lessonExpanded = !lesson || expandedLessons.has(lessonKey);
                            return (
                              <section key={lessonKey} className="min-w-0">
                                {lesson  && (
                                  <button
                                    type="button"
                                    aria-expanded={lessonExpanded}
                                    onClick={() => toggleExpandedLesson(chapter, lesson)}
                                    className="flex min-h-9 min-w-0 w-full items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm font-bold text-slate-700 hover:bg-white"
                                  >
                                    <span className="min-w-0 flex-1 whitespace-normal break-words">{lesson}</span>
                                    {lessonExpanded ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
                                  </button>
                                )}
                                {lessonExpanded  && (
                                  <ul className="min-w-0 space-y-1 overflow-x-hidden pb-1 pl-3">
                                    {lessonResources.map((resource) => {
                                      const resourceFile = resource.files[0];
                                      const resourceType = getLearningResourceType(resource.resourceType);
                                      const ResourceIcon = resourceType.Icon;
                                      return (
                                        <li key={resource.id} className="min-w-0">
                                          <button
                                            type="button"
                                            onClick={() => selectStudentResource(resource)}
                                            className={`flex min-h-9 min-w-0 w-full items-start gap-2 rounded-md border-l-2 px-2 py-1.5 text-left text-xs ${
                                              selectedResource?.id === resource.id  && !selectedAssignment
                                                ? 'border-blue-600 bg-blue-50 text-blue-900'
                                                : 'border-transparent text-slate-600 hover:bg-white'
                                            }`}
                                          >
                                            <ResourceIcon className={`mt-0.5 h-4 w-4 shrink-0 ${resourceType.color}`} />
                                            <span className="min-w-0 flex-1">
                                              <span className="block whitespace-normal break-words font-semibold">{resource.title}</span>
                                              <span className={`mt-0.5 inline-flex rounded px-1.5 py-0.5 text-[0.625rem] font-medium ${resourceType.badge}`}>
                                                {resource.resourceType === 'custom' ? resource.resourceTypeCustom : resourceType.label}
                                              </span>
                                              {resourceFile  && <span className="mt-0.5 block whitespace-normal break-words text-[0.6875rem]">{resourceFile.name}</span>}
                                              {resource.period  && <span className="mt-0.5 block whitespace-normal break-words text-[0.6875rem] text-slate-500">{resource.period}</span>}
                                            </span>
                                          </button>
                                        </li>
                                      );
                                    })}
                                  </ul>
                                )}
                              </section>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })}
              </nav>
            ) : <p className="py-3 text-sm text-slate-500">{t(language, "Chưa có bài giảng trong học kỳ này.")}</p>}
              </div>
            )}
            {activeTab === 'assignment'  && (
              <div id="student-assignments-panel" role="tabpanel" aria-labelledby="student-assignments-tab">
                {gradeReadError  && <p role="alert" className="mb-3 text-xs text-rose-700">{gradeReadError}</p>}
              {visibleAssignments.length ? (
                <nav aria-label="Danh sách bài tập" className="grid min-w-0 grid-cols-[minmax(0,1fr)] max-h-[66vh] gap-1 overflow-x-hidden overflow-y-auto">
                  {assignmentChapterGroups.map(({ chapter, lessons, isFree }) => {
                    const chapterKey = `assignment:${chapter}`;
                    const chapterExpanded = expandedChapters.has(chapterKey);
                    return (
                      <section
                        key={chapterKey}
                        className={`min-w-0 rounded-lg pb-1 ${isFree ? 'border border-rose-200 bg-rose-50/70' : ''}`}
                      >
                        <button
                          type="button"
                          aria-expanded={chapterExpanded}
                          onClick={() => toggleExpandedChapter(chapterKey)}
                          className={`flex min-h-10 min-w-0 w-full items-center justify-between gap-2 overflow-hidden rounded-md px-2 py-2 text-left text-xs font-extrabold uppercase tracking-wide ${
                            isFree
                              ? 'text-rose-800 hover:bg-rose-100'
                              : 'text-slate-800 hover:bg-white'
                          }`}
                        >
                          <span className="min-w-0 flex-1 truncate" title={chapter}>{chapter}</span>
                          {chapterExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                        </button>
                        {chapterExpanded  && (
                          <div className="min-w-0 space-y-1 pl-3">
                            {lessons.map(({ lesson, assignments: lessonAssignments }) => {
                              const lessonKey = `assignment:${chapter}:${lesson}`;
                              const lessonExpanded = expandedLessons.has(lessonKey);
                              return (
                                <section key={lessonKey} className="min-w-0">
                                  {!isFree  && (
                                    <button
                                      type="button"
                                      aria-expanded={lessonExpanded}
                                      onClick={() => toggleExpandedLesson(`assignment:${chapter}`, lesson)}
                                      className="flex min-h-8 min-w-0 w-full items-center justify-between gap-2 overflow-hidden rounded-md px-2 py-1.5 text-left text-xs font-bold text-slate-700 hover:bg-white"
                                    >
                                      <span className="min-w-0 flex-1 truncate" title={lesson}>{lesson}</span>
                                      {lessonExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                                    </button>
                                  )}
                                  {(isFree || lessonExpanded)  && (
                                    <ul className="min-w-0 space-y-1 overflow-x-hidden pb-1 pl-3">
                                      {lessonAssignments.map((assignment) => (
                                        <li key={assignment.id} className="flex min-w-0 items-start gap-1">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              markAssignmentGradeAsRead(assignment);
                                              setSelectedAssignmentId(assignment.id);
                                              setSelectedResourceId(null);
                                              setSubmitError('');
                                            }}
                                            className={`flex min-h-9 min-w-0 flex-1 items-start gap-2 overflow-hidden rounded-md border-l-2 px-2 py-1.5 text-left text-xs ${
                                              selectedAssignment?.id === assignment.id
                                                ? 'border-rose-500 bg-rose-50 text-rose-900'
                                                : 'border-transparent text-slate-600 hover:bg-white'
                                            }`}
                                          >
                                            <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                                            <span className="min-w-0 flex-1">
                                              <span className="block truncate font-semibold" title={assignment.title}>{assignment.title}</span>
                                              <span className={`mt-0.5 flex min-w-0 items-center gap-1.5 text-[0.6875rem] font-medium ${
                                                assignment.score !== null ? 'text-emerald-700'
                                                  : assignment.submittedAt ? 'text-blue-700'
                                                    : 'text-rose-700'
                                              }`}>
                                                <span className="truncate">{assignmentStatus(assignment, currentTime)}</span>
                                                {assignment.score !== null
                                                   && readGradedAssignments[assignment.id] !== assignmentGradeRevision(assignment)  && (
                                                    <span className="shrink-0 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-semibold leading-none text-slate-900">
                                                      mới
                                                    </span>
                                                )}
                                              </span>
                                            </span>
                                          </button>
                                          <button
                                            type="button"
                                            disabled={saved.loading || Boolean(saved.error) || bookmarkPending.includes(`assignment:${assignment.id}`)}
                                            aria-pressed={savedAssignmentIds.has(assignment.id)}
                                            aria-label={savedAssignmentIds.has(assignment.id) ? `Bỏ lưu ${assignment.title}` : `Lưu ${assignment.title}`}
                                            title={savedAssignmentIds.has(assignment.id) ? 'Bỏ lưu' : 'Lưu bài tập'}
                                            onClick={() => void toggleAssignmentBookmark(assignment)}
                                            className="mt-1 shrink-0 rounded-md p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-600 disabled:opacity-50"
                                          >
                                            <Star className={`h-4 w-4 ${savedAssignmentIds.has(assignment.id) ? 'fill-amber-400 text-amber-500' : ''}`} />
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </section>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </nav>
              ) : <p className="py-3 text-sm text-slate-500">{t(language, "Chưa có bài tập trong học kỳ này.")}</p>}
              </div>
            )}
            {activeTab === 'exam'  && (
              <div id="student-exams-panel" role="tabpanel" aria-labelledby="student-exams-tab">
                {examGradeReadError  && <p role="alert" className="mb-3 text-xs text-rose-700">{examGradeReadError}</p>}
                <p className="py-3 text-sm text-slate-500">
                  {examResultsLoading  && selectedGroupExamResults.length === 0
                    ? 'Đang tải kết quả kiểm tra...'
                    : selectedGroupExamResults.length
                      ? `${selectedGroupExamResults.length} bài kiểm tra đã có điểm`
                      : 'Chưa có bài kiểm tra được công bố điểm.'}
                </p>
              </div>
            )}
          </aside>}
          <main
            className="min-w-0 px-5 py-7 sm:px-8 sm:py-10 lg:px-12"
            data-guide-large-target=""
            data-guide-target={activeTab === 'lesson'
              ? 'student-subject-lesson-content'
              : activeTab === 'assignment' ? 'student-subject-assignment-content' : 'student-subject-exam-content'}
          >
            {loadError  && <p role="alert" className="mb-5 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{loadError}</p>}
            {bookmarkError  && !(activeTab === 'assignment'  && selectedAssignment)  && <p role="alert" className="mb-5 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{bookmarkError}</p>}
            {activeTab === 'assignment'  && isGuideActive ? (
              <TourAssignmentExample />
            ) : activeTab === 'exam' ? (
              <StudentExamResults
                results={selectedGroupExamResults}
                loading={examResultsLoading}
                error={examResultsError}
                readRevisions={readExamGrades}
                readError={examGradeReadError}
                onMarkRead={markExamGradeAsRead}
                onAskAI={onAskAI}
                initialSessionId={initialExamSessionId}
                savedResultIds={savedExamIds}
                bookmarkPendingIds={new Set(bookmarkPending.filter((key) => key.startsWith('exam:')).map((key) => key.slice('exam:'.length)))}
                onToggleSaved={(result) => void toggleExamBookmark(result)}
              />
            ) : activeTab === 'assignment'  && selectedAssignmentSummary ? selectedAssignment ? (
              <article className="mx-auto max-w-4xl">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h1 data-guide-target="student-class-assignment" className="min-w-0 flex-1 text-2xl font-bold text-slate-950 sm:text-3xl">{selectedAssignment.title}</h1>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {canEditAssignment(selectedAssignment, currentTime)  && (
                      <button
                        type="button"
                        data-guide-target="student-assignment-normalize"
                        disabled={!hasAnswersToFormat || formattingAnswerIndex !== null || speech.listening}
                        onClick={() => void handleFormatAllAnswers()}
                        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Sparkles className="h-4 w-4" />
                        {formattingAnswerIndex === -2 ? 'Đang chuẩn hóa...' : 'Chuẩn hóa cả bài'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saved.loading || Boolean(saved.error) || bookmarkPending.includes(`assignment:${selectedAssignment.id}`)}
                      aria-pressed={savedAssignmentIds.has(selectedAssignment.id)}
                      aria-label={savedAssignmentIds.has(selectedAssignment.id) ? 'Bỏ lưu bài tập' : 'Lưu bài tập'}
                      onClick={() => void toggleAssignmentBookmark(selectedAssignment)}
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Star className={`h-4 w-4 ${savedAssignmentIds.has(selectedAssignment.id) ? 'fill-amber-400 text-amber-500' : ''}`} />
                      {savedAssignmentIds.has(selectedAssignment.id) ? 'Đã lưu' : 'Lưu bài'}
                    </button>
                  </div>
                </div>
                {formatAnswerErrorIndex === -2  && formatAnswerError  && <p role="alert" className="mt-2 text-sm text-rose-700">{formatAnswerError}</p>}
                {speech.error  && <p role="alert" className="mt-2 text-sm text-rose-700">{speech.error}</p>}
                {bookmarkError  && <p role="alert" className="mt-3 text-sm text-rose-700">{bookmarkError}</p>}
                <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-500">
                  <span className="inline-flex items-center gap-2">
                    <Clock3 className="h-4 w-4" /> Hạn nộp: {formatDueDate(selectedAssignment.dueAt)}
                  </span>
                  {selectedAssignment.submittedAt  && (
                    <span className="inline-flex items-center gap-2 text-blue-700">
                      <CheckCircle2 className="h-4 w-4" /> Đã nộp lúc {formatDueDate(selectedAssignment.submittedAt)}
                    </span>
                  )}
                </div>
                {(selectedAssignment.score !== null || selectedAssignment.teacherFeedback)  && (
                  <section className="mb-5 flex flex-wrap items-stretch gap-4 rounded-xl border border-slate-200 bg-white p-4">
                    {selectedAssignment.score !== null  && (
                      <div className={`flex shrink-0 items-baseline gap-2 ${selectedAssignment.teacherFeedback ? 'border-r border-slate-200 pr-5' : ''}`}>
                        <span className="text-2xl font-bold leading-none text-slate-600">Điểm:</span>
                        <span className="text-5xl font-extrabold leading-none tracking-tight" style={{ color: scoreColor(selectedAssignment.score) }}>
                          {selectedAssignment.score}
                        </span>
                        <span className="text-2xl font-semibold leading-none text-slate-500">/ 10</span>
                      </div>
                    )}
                    {selectedAssignment.teacherFeedback  && (
                      <div className="min-w-0 flex-1">
                        <p className="mb-1 text-sm font-semibold text-slate-700">Lời phê giáo viên:</p>
                        <MathText text={selectedAssignment.teacherFeedback} enableGfm className="text-sm leading-6 text-slate-700" />
                      </div>
                    )}
                  </section>
                )}
                {canEditAssignment(selectedAssignment, currentTime)  && selectedAssignment.score === null  && (
                  <section className="mb-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4">
                    <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100">
                      <Paperclip className="h-4 w-4" />
                      Đính kèm ảnh hoặc tệp
                      <input
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/gif,image/webp,application/pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx"
                        disabled={(selectedAssignment.files.length + submissionFiles.length) >= maxSubmissionFiles}
                        onChange={(event) => {
                          const addedFiles = Array.from(event.currentTarget.files ?? []);
                          event.currentTarget.value = '';
                          if (selectedAssignment.files.length + submissionFiles.length + addedFiles.length > maxSubmissionFiles) {
                            setSubmitError('Mỗi bài nộp được đính kèm tối đa 5 tệp.');
                            return;
                          }
                          const oversized = addedFiles.find((file) => file.size === 0 || file.size > maxSubmissionFileBytes);
                          if (oversized) {
                            setSubmitError('Mỗi tệp đính kèm phải có dung lượng từ 1 byte đến 10 MB.');
                            return;
                          }
                          const unsupported = addedFiles.find((file) => (
                            !submissionFileExtensions.has(file.name.split('.').pop()?.toLowerCase() ?? '')
                          ));
                          if (unsupported) {
                            setSubmitError('Định dạng tệp không được hỗ trợ. Hãy chọn ảnh, PDF, Word, Excel hoặc PowerPoint.');
                            return;
                          }
                          setSubmissionFiles((current) => [...current, ...addedFiles]);
                          setSubmitError('');
                        }}
                        className="sr-only"
                      />
                    </label>
                    <p className="mt-2 text-xs text-slate-500">Tối đa 5 tệp, mỗi tệp không quá 10 MB. Hỗ trợ ảnh, PDF, Word, Excel và PowerPoint.</p>
                    {submissionFiles.length > 0  && (
                      <ul className="mt-3 space-y-2">
                        {submissionFiles.map((file, index) => (
                          <li key={`${file.name}-${file.size}-${index}`} className="flex items-center gap-2 text-sm text-slate-700">
                            {file.type.startsWith('image/')
                              ? <PendingSubmissionImagePreview file={file} />
                              : <FileText className="h-4 w-4 shrink-0 text-blue-700" />}
                            <span className="min-w-0 flex-1 truncate">{file.name}</span>
                            <span className="shrink-0 text-xs text-slate-500">{(file.size / (1024 * 1024)).toFixed(2)} MB</span>
                            <button
                              type="button"
                              aria-label={`Xóa tệp ${file.name}`}
                              onClick={() => setSubmissionFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}
                              className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-rose-700"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
                <section>
                  {selectedAssignmentContent ? (
                    <div className="space-y-4">
                      {assignmentIntroduction  && (
                        <div className="whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-base leading-7 text-slate-700">
                          <MathText text={assignmentIntroduction} enableGfm />
                        </div>
                      )}
                      {legacyAssignmentResponse  && (
                        <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                          <h3 className="text-sm font-semibold text-amber-900">Bài nộp trước đây (chưa tách theo từng câu)</h3>
                          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{legacyAssignmentResponse}</p>
                          {canEditAssignment(selectedAssignment, currentTime)  && (
                            <p className="mt-2 text-xs text-amber-900">Hãy nhập lại câu trả lời vào từng câu bên dưới nếu muốn cập nhật bài nộp.</p>
                          )}
                        </section>
                      )}
                      {selectedAssignmentContent.questions.map((question, index) => (
                        <article key={`${question.number}-${index}`} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                          <div className="text-base leading-7 text-slate-800">
                            <MathText text={withAssignmentQuestionPoints(question.content, assignmentQuestionMaximums[index])} enableGfm />
                          </div>
                          <label data-guide-target="student-assignment-answer" className="mt-4 block text-sm font-semibold text-slate-700">
                            Câu trả lời
                            {assignmentAnswerValues[index]?.trim()  && editingAnswerIndex !== index ? (
                              canEditAssignment(selectedAssignment, currentTime) ? (
                                <button
                                  type="button"
                                  onClick={() => setEditingAnswerIndex(index)}
                                  aria-label={`Bấm để sửa câu trả lời ${question.number}`}
                                  className="mt-2 block min-h-20 w-full rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-base font-normal leading-7 text-slate-800 hover:border-blue-300 hover:bg-blue-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                  title="Bấm để sửa văn bản và LaTeX"
                                >
                                  <MathText text={assignmentAnswerValues[index] ?? ''} enableGfm />
                                </button>
                              ) : (
                                <div className="mt-2 min-h-20 rounded-xl border border-slate-200 bg-slate-50 p-4 text-base font-normal leading-7 text-slate-800">
                                  <MathText text={assignmentAnswerValues[index] ?? ''} enableGfm />
                                </div>
                              )
                            ) : (
                              <MathAnswerEditor
                                keyboardSubject={selectedAssignment.subject}
                                value={assignmentAnswerValues[index] ?? ''}
                                editable={canEditAssignment(selectedAssignment, currentTime)
                                   && formattingAnswerIndex !== index
                                   && formattingAnswerIndex !== -2}
                                onChange={(value) => {
                                  const nextAnswers = [...assignmentAnswerValues];
                                  nextAnswers[index] = value.slice(0, 20000);
                                  responseDraft.current.dirty = true;
                                  setFormattedOriginalAnswers((current) => {
                                    if (!(String(index) in current)) return current;
                                    const next = { ...current };
                                    delete next[String(index)];
                                    return next;
                                  });
                                  setResponseText(serializeAssignmentAnswers(nextAnswers));
                                }}
                                onBlur={() => setEditingAnswerIndex(null)}
                              />
                            )}
                          </label>
                          {canEditAssignment(selectedAssignment, currentTime)  && (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                data-guide-target="student-assignment-mic"
                                disabled={formattingAnswerIndex !== null}
                                onClick={() => toggleSpeechForAnswer(index)}
                                className={`inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${speech.listening  && speechTargetIndex.current === index ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}
                              >
                                {speech.listening  && speechTargetIndex.current === index ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                                {speech.listening  && speechTargetIndex.current === index ? 'Dừng ghi âm' : 'Trả lời bằng giọng nói'}
                              </button>
                              {String(index) in formattedOriginalAnswers  && (
                                <button
                                  type="button"
                                  disabled={formattingAnswerIndex !== null || speech.listening}
                                  onClick={() => undoFormattedAnswer(index)}
                                  className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-200 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50"
                                >
                                  <Undo2 className="h-4 w-4" />Hoàn tác câu này
                                </button>
                              )}
                            </div>
                          )}
                          {speechTargetIndex.current === index  && speech.interim  && (
                            <p role="status" className="mt-2 text-xs text-blue-700">Đang nghe: {speech.interim}</p>
                          )}
                          {speechTargetIndex.current === index  && speech.error  && (
                            <p role="alert" className="mt-2 text-xs text-rose-700">{speech.error}</p>
                          )}
                          {selectedAssignment.score !== null  && (
                            <section className="mt-4 rounded-xl border border-blue-100 bg-blue-50/60 p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-sm font-bold text-blue-900">
                                  Điểm câu {question.number}:{' '}
                                  {selectedAssignment.questionScores[String(index)] === undefined
                                    ? 'Chưa có điểm riêng'
                                    : `${selectedAssignment.questionScores[String(index)]} / ${assignmentQuestionMaximums[index]}`}
                                </p>
                                {assignmentAnswerValues[index]?.trim()  && (
                                  <button
                                    type="button"
                                    onClick={() => onAskAI([
                                      `Mình đang xem lại câu ${question.number} của bài tập "${selectedAssignment.title}" môn ${selectedAssignment.subject}.`,
                                      `Đề bài: ${question.content}`,
                                      `Bài làm của mình: ${assignmentAnswerValues[index]}`,
                                      selectedAssignment.questionFeedback[String(index)]
                                        ? `Lời phê của giáo viên: ${selectedAssignment.questionFeedback[String(index)]}`
                                        : 'Giáo viên chưa ghi lời phê riêng cho câu này.',
                                      selectedAssignment.questionScores[String(index)] !== undefined
                                        ? `Điểm câu: ${selectedAssignment.questionScores[String(index)]} / ${assignmentQuestionMaximums[index]}`
                                        : '',
                                      'Hãy giúp mình hiểu phần nào đúng/chưa rõ và giải thích kiến thức dựa trên nội dung trên. Chỉ hướng dẫn học tập; không chỉnh sửa bài đã nộp và không tự kết luận thay giáo viên.',
                                    ].filter(Boolean).join('\n\n'), selectedAssignment.subject)}
                                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-violet-200 bg-white px-3 text-xs font-semibold text-violet-700 hover:bg-violet-50"
                                  >
                                    <Sparkles className="h-4 w-4" />Hỏi AI về câu này
                                  </button>
                                )}
                              </div>
                              {selectedAssignment.questionFeedback[String(index)]  && (
                                <div className="mt-2 text-sm leading-6 text-slate-700">
                                  <strong>Lời phê giáo viên: </strong>
                                  <MathText text={selectedAssignment.questionFeedback[String(index)]} enableGfm />
                                </div>
                              )}
                            </section>
                          )}
                        </article>
                      ))}
                      {selectedAssignmentContent.teacherNote  && (
                        <p className="whitespace-pre-wrap rounded-xl bg-blue-50 p-4 text-sm leading-6 text-blue-900">
                          <span className="font-semibold">Lời nhắn của giáo viên: </span>
                          {selectedAssignmentContent.teacherNote}
                        </p>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-base leading-7 text-slate-700">{selectedAssignment.description}</div>
                      <label data-guide-target="student-assignment-answer" className="mt-5 block text-sm font-semibold text-slate-700">
                        {selectedAssignment.submittedAt ? 'Bài làm đã nộp' : 'Câu trả lời'}
                        {responseText.trim()  && !editingPlainAnswer ? (
                          canEditAssignment(selectedAssignment, currentTime) ? (
                            <button
                              type="button"
                              onClick={() => setEditingPlainAnswer(true)}
                              aria-label="Bấm để sửa bài làm"
                              className="mt-2 block min-h-32 w-full rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-base font-normal leading-7 text-slate-800 hover:border-blue-300 hover:bg-blue-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                              title="Bấm để sửa văn bản và LaTeX"
                            >
                              <MathText text={responseText} enableGfm />
                            </button>
                          ) : (
                            <div className="mt-2 min-h-32 rounded-xl border border-slate-200 bg-slate-50 p-4 text-base font-normal leading-7 text-slate-800">
                              <MathText text={responseText} enableGfm />
                            </div>
                          )
                        ) : (
                          <MathAnswerEditor
                            keyboardSubject={selectedAssignment.subject}
                            value={responseText}
                            editable={canEditAssignment(selectedAssignment, currentTime)
                               && formattingAnswerIndex !== -1
                               && formattingAnswerIndex !== -2}
                            onChange={(value) => {
                              responseDraft.current.dirty = true;
                              setFormattedOriginalAnswers((current) => {
                                if (!('-1' in current)) return current;
                                const next = { ...current };
                                delete next['-1'];
                                return next;
                              });
                              setResponseText(value.slice(0, 20000));
                            }}
                            onBlur={() => setEditingPlainAnswer(false)}
                          />
                        )}
                      </label>
                      {canEditAssignment(selectedAssignment, currentTime)  && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-guide-target="student-assignment-mic"
                            disabled={formattingAnswerIndex !== null}
                            onClick={() => toggleSpeechForAnswer(-1)}
                            className={`inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${speech.listening  && speechTargetIndex.current === -1 ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}
                          >
                            {speech.listening  && speechTargetIndex.current === -1 ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                            {speech.listening  && speechTargetIndex.current === -1 ? 'Dừng ghi âm' : 'Trả lời bằng giọng nói'}
                          </button>
                          {'-1' in formattedOriginalAnswers  && (
                            <button
                              type="button"
                              disabled={formattingAnswerIndex !== null || speech.listening}
                              onClick={undoFormattedPlainAnswer}
                              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-200 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50"
                            >
                              <Undo2 className="h-4 w-4" />Hoàn tác chuẩn hóa
                            </button>
                          )}
                        </div>
                      )}
                      {speechTargetIndex.current === -1  && speech.interim  && (
                        <p role="status" className="mt-2 text-xs text-blue-700">Đang nghe: {speech.interim}</p>
                      )}
                      {formatAnswerErrorIndex === -1  && formatAnswerError  && (
                        <p role="alert" className="mt-2 text-sm text-rose-700">{formatAnswerError}</p>
                      )}
                    </>
                  )}
                </section>
                {selectedAssignment.files.length > 0  && (
                  <AssignmentSubmissionFiles
                    assignmentId={selectedAssignment.id}
                    files={selectedAssignment.files}
                  />
                )}
                {isAssignmentPastDue(selectedAssignment, currentTime)  && (
                  <p className={`mt-3 rounded-lg p-3 text-sm font-semibold ${
                    selectedAssignment.submittedAt ? 'bg-slate-50 text-slate-600' : 'bg-rose-50 text-rose-700'
                  }`}>
                    {selectedAssignment.submittedAt
                      ? 'Đã hết hạn nộp — không thể chỉnh sửa bài làm.'
                      : 'Quá hạn nộp bài — bạn chưa nộp bài tập này.'}
                  </p>
                )}
                {submitError  && <p role="alert" className="mt-3 text-sm text-rose-700">{submitError}</p>}
                {!isAssignmentPastDue(selectedAssignment, currentTime)  && selectedAssignment.score === null  && (
                  <button type="button" disabled={submitting} onClick={handleSubmitAssignment} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
                    <Send className="h-4 w-4" /> {submitting ? 'Đang lưu...' : selectedAssignment.submittedAt ? 'Cập nhật bài nộp' : 'Nộp bài'}
                  </button>
                )}
              </article>
            ) : (
              <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white p-5">
                {assignmentDetailLoading  && <p role="status" className="text-sm text-slate-500">Đang tải chi tiết bài tập...</p>}
                {assignmentDetailError  && (
                  <div role="alert" className="text-sm text-rose-700">
                    <p>{assignmentDetailError}</p>
                    <button
                      type="button"
                      onClick={() => setAssignmentDetailReloadKey((key) => key + 1)}
                      className="mt-2 font-semibold underline"
                    >
                      Thử tải lại
                    </button>
                  </div>
                )}
              </div>
            ) : activeTab === 'lesson'  && selectedResource ? (
              <article className="mx-auto max-w-4xl">
                <div className={`flex flex-wrap items-start justify-between gap-3 ${isSelectedTextbook ? 'mb-2' : ''}`}>
                  {!isSelectedTextbook  && (
                    <div>
                      <h1 className="mt-2 text-2xl font-bold leading-tight text-slate-950 sm:text-3xl">{selectedResource.title}</h1>
                    </div>
                  )}
                  <button type="button" onClick={() => void handleSaveResource(selectedResource)} disabled={saved.loading || Boolean(saved.error)} aria-pressed={savedResourceIds.has(selectedResource.id)} aria-label={savedResourceIds.has(selectedResource.id) ? 'Bỏ lưu tài liệu' : 'Lưu tài liệu'} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                    <Star className={`h-4 w-4 ${savedResourceIds.has(selectedResource.id) ? 'fill-amber-400 text-amber-500' : ''}`} />
                    {savedResourceIds.has(selectedResource.id) ? 'Đã lưu' : 'Lưu bài'}
                  </button>
                </div>
                {selectedResource.note  && <p className="mt-5 rounded-xl bg-blue-50 p-4 text-sm text-blue-900">{selectedResource.note}</p>}
                {selectedResource.files[0]  && (
                  <section className={`rounded-xl border border-slate-200 bg-slate-50 p-4 ${isSelectedTextbook ? 'mt-2' : 'mt-7'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="break-all text-sm font-semibold text-slate-800">{selectedResource.files[0].name}</h2>
                      {resourceFileUrl  && selectedResource.files[0].mediaType === 'application/pdf'  && (
                        <a
                          href={resourceFileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          <ExternalLink className="h-4 w-4" /> Mở PDF trong tab mới
                        </a>
                      )}
                    </div>
                    {resourceFileLoading  && <p className="mt-3 text-sm text-slate-500">Đang tải tệp...</p>}
                    {resourceFileError  && <p role="alert" className="mt-3 text-sm text-rose-700">{resourceFileError}</p>}
                    {resourceFileUrl  && selectedResource.files[0].mediaType.startsWith('image/')  && (
                      <img src={resourceFileUrl} alt={selectedResource.title} className="mt-3 max-h-[70vh] max-w-full rounded-lg object-contain" />
                    )}
                    {resourceFileUrl  && selectedResource.files[0].mediaType === 'video/mp4'  && (
                      <video controls src={resourceFileUrl} className="mt-3 max-h-[70vh] max-w-full rounded-lg" />
                    )}
                    {resourceFileUrl  && selectedResource.files[0].mediaType === 'application/pdf'  && (
                      <iframe
                        title={`Xem trước ${isSelectedTextbook ? 'sách giáo khoa' : 'tệp PDF'} ${selectedResource.title}`}
                        src={resourceFileUrl}
                        className={`mt-3 w-full rounded-lg border border-slate-200 bg-white ${
                          isSelectedTextbook ? 'h-[55vh] min-h-[320px] max-h-[560px]' : 'h-[85vh]'
                        }`}
                      />
                    )}
                    {resourceFileUrl  && (
                      <a href={resourceFileUrl} download={selectedResource.files[0].name} className="mt-3 inline-flex min-h-10 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
                        Tải tệp về
                      </a>
                    )}
                  </section>
                )}
                {resourceDetailLoading  && <p role="status" className="mt-7 text-sm text-slate-500">Đang tải nội dung bài giảng...</p>}
                {resourceDetailError  && <p role="alert" className="mt-7 text-sm text-rose-700">{resourceDetailError}</p>}
                {selectedResourceContent?.linkUrl  && (
                  <a
                    href={selectedResourceContent.linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-7 inline-flex items-center gap-2 rounded-lg border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm font-semibold text-cyan-800 hover:bg-cyan-100"
                  >
                    <Link2 className="h-4 w-4" />
                    Mở tài liệu liên kết
                  </a>
                )}
                {selectedResourceContent  && (selectedResourceContent.editorDocument || selectedResourceContent.content)  && (
                  <section className="mt-7 text-base leading-7 text-slate-700">
                    {selectedResourceContent.editorDocument
                      ? <RichLessonContent document={selectedResourceContent.editorDocument} />
                      : <MathText text={selectedResourceContent.content} variant="lesson" enableGfm />}
                  </section>
                )}
                {selectedResourceContent
                   && !selectedResourceContent.editorDocument
                   && !selectedResourceContent.content
                   && !selectedResourceContent.linkUrl
                   && selectedResource.files.length === 0
                   && (
                    <p role="status" className="mt-7 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                      Bài giảng chưa có nội dung để hiển thị. Vui lòng báo giáo viên kiểm tra lại nội dung đã gửi.
                    </p>
                  )}
                {submitError  && <p role="alert" className="mt-4 text-sm text-rose-700">{submitError}</p>}
                {saved.error  && <p role="alert" className="mt-4 text-sm text-rose-700">{saved.error}</p>}
              </article>
            ) : (
              <div className="flex min-h-64 flex-col items-center justify-center text-center">
                {activeTab === 'lesson' ? <BookOpen className="h-10 w-10 text-slate-300" /> : <ClipboardList className="h-10 w-10 text-slate-300" />}
                <p className="mt-3 font-semibold text-slate-700">{activeTab === 'lesson' ? t(language, "Chưa có bài giảng trong học kỳ này") : t(language, "Chưa có bài tập trong học kỳ này")}</p>
                <p className="mt-1 text-sm text-slate-500">{activeTab === 'lesson' ? t(language, "Giáo viên chưa đăng bài giảng.") : t(language, "Giáo viên chưa giao bài tập.")}</p>
              </div>
            )}
          </main>
        </div>
      </section>
    );
  }

  return (
    <div className="animate-fadeIn space-y-6 text-base" style={{ zoom: 0.9 }}>
      <section className="grid gap-3 sm:grid-cols-2">
        <article className="flex items-center justify-between rounded-xl bg-amber-50 px-5 py-4">
          <p className="flex items-center gap-2 text-sm font-medium text-slate-600"><Clock3 className="h-5 w-5 text-amber-600" />{t(language, "Bài tập chưa nộp")}</p>
          <strong className="text-2xl text-amber-700">{allPendingAssignments.length}</strong>
        </article>
        <article className="flex items-center justify-between rounded-xl bg-emerald-50 px-5 py-4">
          <p className="flex items-center gap-2 text-sm font-medium text-slate-600"><CheckCircle2 className="h-5 w-5 text-emerald-600" />{t(language, "Bài tập đã nộp")}</p>
          <strong className="text-2xl text-emerald-700">{submittedAssignments.length}</strong>
        </article>
      </section>
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex gap-2">
            <label className="relative">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t(language, "Tìm lớp, môn, giáo viên")} className="input-field w-96 h-10 pl-9 pr-3 text-sm" data-guide-target="student-classes-search" />
            </label>
            <select className="input-field h-10 px-3 text-sm" value={semester} onChange={(event) => setSemester(event.target.value as Semester)}>
              <option value="Kỳ 1">{t(language, "Học kỳ 1")}</option>
              <option value="Kỳ 2">{t(language, "Học kỳ 2")}</option>
            </select>
            <button
              type="button"
              onClick={refreshPageData}
              disabled={loading || examResultsLoading}
              className="min-h-10 shrink-0 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
            >
              {t(language, 'Làm mới')}
            </button>
          </div>
        </div>
        {loading ? <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-500">{t(language, "Đang tải lớp học...")}</p> : null}
        {loadError  && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{loadError}<button type="button" onClick={() => void refresh()} className="ml-3 font-semibold underline">{t(language, "Thử lại")}</button></div>}
        {!loading  && !loadError  && initialResourceId  && !groups.some((group) => group.resources.some((item) => item.id === initialResourceId))  && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">{t(language, "Không tìm thấy tài liệu này hoặc bạn không còn quyền truy cập.")}</p>}
        {averageLoadError  && !loadError  && (
          <p role="alert" className="text-sm text-rose-700">{averageLoadError}</p>
        )}
        {!loading  && !loadError  && !groups.length  && (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
            <BookOpen className="mx-auto h-9 w-9 text-slate-300" />
            <p className="mt-3 font-semibold text-slate-700">{t(language, "Chưa có tài liệu hoặc bài tập")}</p>
            <p className="mt-1 text-sm text-slate-500">{t(language, "Khi giáo viên đăng nội dung, lớp học sẽ hiển thị tại đây.")}</p>
          </div>
        )}
        {!loading  && !loadError  && groups.length > 0  && !filteredGroups.length  && <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-500">{t(language, "Không tìm thấy lớp học phù hợp.")}</p>}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" data-guide-target="student-classes-list">
          {filteredGroups.map((group, index) => {
            const termAssignments = group.assignments.filter((item) => item.semester === semester  && item.submittedAt === null);
            const groupExamResults = examResults.filter((result) => (
              result.classId === group.classId
               && result.academicYear === group.academicYear
               && normalizeSubjectName(result.subject) === normalizeSubjectName(group.subject)
            ));
            const unreadExamCount = groupExamResults.filter((result) => (
              readExamGrades[result.sessionId] !== examGradeRevision(result)
            )).length;
            const subjectAverage = subjectAverages.find((item) =>
              item.classId === group.classId
               && item.subject === group.subject
               && item.academicYear === group.academicYear);
            return (
              <article
                key={group.key}
                data-guide-target={index === 0 ? 'student-classes-first-subject' : undefined}
                style={{ zoom: 0.9 }}
                className="group relative cursor-pointer overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md sm:p-6"
              >
                <button
                  type="button"
                  aria-label={unreadExamCount > 0
                    ? t(language, 'myClasses.group.openExamResults', { subject: localizeStudentSubject(group.subject, language) })
                    : t(language, 'myClasses.group.openResources', { subject: localizeStudentSubject(group.subject, language) })}
                  onClick={() => openGroup(group, unreadExamCount > 0 ? 'exam' : 'lesson')}
                  className="absolute inset-0 z-0 rounded-2xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-blue-500"
                />
                <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-blue-600 via-sky-500 to-cyan-400" />
                <div className="pointer-events-none relative z-10">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className={`min-w-0 text-xl font-bold tracking-tight text-slate-950 sm:text-2xl ${unreadExamCount > 0 ? 'pr-12' : ''}`}>
                      {localizeStudentSubject(group.subject, language)}
                      {group.teacherName  && <span className="font-medium text-slate-500"> - {teacherLabel(group.teacherName, group.teacherGender)}</span>}
                    </h2>
                    {unreadExamCount > 0  && (
                      <span
                        aria-label={`${unreadExamCount} ${t(language, "kết quả kiểm tra mới")}`}
                        title={`${unreadExamCount} ${t(language, "kết quả kiểm tra mới")}`}
                        className="absolute right-0 top-0 inline-flex h-10 w-10 items-center justify-center rounded-full bg-rose-600 text-xl font-black leading-none text-white shadow-md ring-4 ring-rose-100"
                      >
                        !
                      </span>
                    )}
                  </div>
                  <div className="mt-4 flex min-h-12 flex-wrap items-baseline gap-x-1 gap-y-1 whitespace-normal sm:gap-x-2">
                    <span className="shrink-0 text-xs font-semibold text-slate-600 sm:text-base">{t(language, "Điểm trung bình môn:")}</span>
                    <span
                      className="text-3xl font-extrabold leading-none tracking-tight sm:text-5xl"
                      style={{ color: subjectAverage?.average == null ? '#111827' : scoreColor(subjectAverage.average) }}
                    >
                      {subjectAverage?.average == null ? '—' : subjectAverage.average.toFixed(1)}
                    </span>
                    {subjectAverage?.previousAverage != null  && (
                      <>
                        <span aria-hidden="true" className="text-lg font-semibold text-slate-400 sm:text-2xl">←</span>
                        <span
                          className="text-xl font-bold leading-none tracking-tight sm:text-3xl"
                          style={{ color: scoreColor(subjectAverage.previousAverage) }}
                        >
                          {subjectAverage.previousAverage.toFixed(1)}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="mt-4 min-h-6">
                    {termAssignments.length > 0  && (
                      <p className="text-base font-semibold text-rose-700">
                        {termAssignments.length} {t(language, "bài chưa làm")}
                      </p>
                    )}
                  </div>
                  <div className="pointer-events-auto relative mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-4">
                    <button type="button" data-guide-target={index === 0 ? 'student-classes-first-subject-resources' : undefined} onClick={() => openGroup(group, 'lesson')} className="min-h-11 rounded-lg bg-blue-600 px-2 text-sm font-semibold text-white transition hover:bg-blue-700">{t(language, "Tài liệu")}</button>
                    <button type="button" data-guide-target={index === 0 ? 'student-classes-first-subject-assignments' : undefined} onClick={() => openGroup(group, 'assignment')} className="min-h-11 rounded-lg border border-slate-200 px-2 text-sm font-semibold text-slate-700 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700">{t(language, 'phrase:Bài tập::Assignments')}</button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
