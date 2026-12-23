import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  BookOpen, Check, ChevronDown, ChevronRight, Clock3, CloudUpload, Download, Edit3, ExternalLink, Eye, FileImage,
  FileText, FileVideo2, FolderOpen, Pencil, Presentation, Save, Search, Send,
  Trash2, Undo2, Upload, WandSparkles, X,
} from 'lucide-react';
import { LessonEditor } from '@/components/LessonEditor';
import { MathText } from '@/components/MathText';
import { RichLessonContent } from '@/components/LessonEditorContent';
import { showToast } from '@/components/toast';
import { parseAssignmentContent } from '@/pages/student/assignmentQuestions';
import {
  CHAPTER_LEVEL_RESOURCE_LESSON,
  isChapterLevelResourceLesson,
  isTextbookClassResource,
  TEXTBOOK_RESOURCE_CHAPTER,
} from '@/utils/classLearningResourceDisplay';
import { provenanceChangeKindLabel } from '@/utils/provenancePresentation';
import {
  runLessonDocumentAssistant,
} from '@/utils/lessonDocumentAssistant';
import {
  getLessonEditorDataImageSources,
  lessonImageDataUrlToFile,
  mapLessonEditorImageSources,
  readLessonImageAsDataUrl,
} from '@/utils/lessonEditorImages';
import {
  getLearningResourceType,
  type LearningResourceType,
} from '@/utils/learningResourceTypes';
import {
  classifyLearningResourceFile,
  createTextbookMetadataDraftFromPreview,
  createTextbookMetadataSubmission,
  describeTextbookMetadataEvidence,
  defaultLearningResourceTitle,
  getUnconfirmedTextbookMetadataFields,
  hasLearningResourceRecipients,
  isTextbookMetadataFieldVerified,
  isSupportedLearningResourceFile,
  learningMaterialCategories,
  learningResourceFileAccept,
  shouldShowLearningResourceChapterSection,
  supportedLearningResourceFileExtensions,
  createEmptyTextbookMetadataDraft,
  setTextbookMetadataFieldConfirmed,
  toggleLearningResourceRecipient,
  textbookVolumeSelection,
  updateTextbookMetadataField,
  type TextbookMetadataDraft,
  type LearningMaterialCategory,
} from './learningResourceUpload';
import { getTextbookSubjectOptions, textbookSeries } from './textbookOptions';
import type { AssignmentEditorSeed } from '@/pages/teacher/assessmentStorage';
import {
  createClassAssignment,
  createClassLearningResource,
  createClassLearningResourceChapter,
  deleteClassAssignment,
  deleteClassAssignmentChapter,
  deleteClassAssignmentLesson,
  deleteClassLearningResource,
  deleteClassLearningResourceChapter,
  deleteClassLearningResourceLesson,
  downloadClassLearningResourceFile,
  listClassLearningResourceContentVersions,
  restoreClassLearningResourceContentVersion,
  type LearningResourceContentVersion,
  type TeacherLessonDraftContentVersion,
  getClassAssignmentDescription,
  getClassLearningResource,
  getTeacherLessonDraft,
  listClassAssignmentSummaries,
  listClassLearningResourceChapters,
  listClassLearningResourceSummaries,
  listClassSubjects,
  listClasses,
  renameClassLearningResourceChapter,
  renameClassLearningResourceLesson,
  renameClassAssignmentChapter,
  renameClassAssignmentLesson,
  type ClassAssignmentSummary,
  type ClassLearningResource,
  type ClassLearningResourceSummary,
  type LearningResourceRightsInput,
  type LearningResourceSourceType,
  type SchoolClass,
  type TeacherLessonDraftGeneration,
  createTeacherLessonDraft,
  updateClassLearningResource,
  updateTeacherLessonDraft,
  updateClassAssignment,
  uploadClassLearningResourceImage,
  uploadClassLearningResource,
  previewTextbookMetadata,
  uploadTeacherLessonDraftImage,
} from '@/api/schoolApi';
import { buildLessonDraftSaveInput } from './lessonGenerationProvenance';
import {
  clearIndexedDbLessonEditorAutosave,
  clearLessonEditorAutosave,
  getLessonEditorAutosaveKey,
  readIndexedDbLessonEditorAutosave,
  readLessonEditorAutosave,
  writeIndexedDbLessonEditorAutosave,
  writeLessonEditorAutosave,
} from '@/pages/teacher/lessonEditorAutosave';
import type { LessonEditorDocument } from '@/types/lessonEditor';

type LessonFile = {
  id: string;
  name: string;
  size: number;
  file?: File;
  className?: string;
  chapter: string;
  lesson: string;
  period?: string;
  displayTitle?: string;
  note?: string;
  content?: string;
  uploadedAt: string;
};

const acceptedTypes = learningResourceFileAccept;
const maxFileSize = 50 * 1024 * 1024;
const acceptedExtensions = new Set<string>(supportedLearningResourceFileExtensions);

function hasLessonEditorContent(document: LessonEditorDocument | null) {
  const hasContent = (node: LessonEditorDocument['content'][number]): boolean => {
    if (node.type === 'text') return Boolean(node.text?.trim());
    if (node.type === 'inlineMath' || node.type === 'blockMath') {
      return typeof node.attrs?.latex === 'string'  && Boolean(node.attrs.latex.trim());
    }
    if (node.type === 'image') {
      return typeof node.attrs?.src === 'string'  && Boolean(node.attrs.src);
    }
    return node.content?.some(hasContent) ?? false;
  };
  return document?.content.some(hasContent) ?? false;
}

type ReviewDraft = {
  title: string;
  chapter: string;
  lesson: string;
  period: string;
  content: string;
  note: string;
  fileName: string;
}  & LearningResourceRightsInput;

type ReviewAssignmentDraft = {
  title: string;
  chapter: string;
  lesson: string;
  period: string;
  description: string;
  dueAt: string;
};

type ReviewAssignmentGroup = {
  chapter: string;
  isFree?: boolean;
  lessons: Array<{ lesson: string; assignments: ClassAssignmentSummary[] }>;
};

type ReviewAssignment = ClassAssignmentSummary  & { description: string };

export interface LessonRepositoryDraft {
  id: string;
  title: string;
  subject: string;
  content: string;
  editorDraftId?: string;
  generation?: TeacherLessonDraftGeneration;
  contentType?: 'lesson' | 'assignment';
}

function formatFileSize(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function normalizeAssignmentGroupLabel(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

function defaultDueAt() {
  const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function dateTimeLocalValue(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function fileKind(name: string) {
  const extension = name.split('.').pop()?.toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(extension ?? '')) return { label: 'IMG', color: 'bg-emerald-500', Icon: FileImage };
  if (extension === 'txt') return { label: 'TXT', color: 'bg-blue-500', Icon: FileText };
  if (extension === 'pdf') return { label: 'PDF', color: 'bg-rose-500', Icon: FileText };
  if (extension === 'ppt' || extension === 'pptx') return { label: 'PPT', color: 'bg-orange-500', Icon: Presentation };
  if (extension === 'mp4') return { label: 'MP4', color: 'bg-violet-500', Icon: FileVideo2 };
  if (extension === 'doc' || extension === 'docx') return { label: 'DOC', color: 'bg-blue-500', Icon: FileText };
  return { label: 'FILE', color: 'bg-sky-500', Icon: FileText };
}

function getFilePreviewKind(file?: File): 'image' | 'pdf' | 'video' | 'unsupported' | null {
  if (!file) return null;
  if (file.type.startsWith('image/')) return 'image';
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (file.type === 'application/pdf' || extension === 'pdf') return 'pdf';
  if (file.type === 'video/mp4' || extension === 'mp4') return 'video';
  return 'unsupported';
}

function emptyLearningResourceRights(): LearningResourceRightsInput {
  return {
    sourceType: 'self_authored',
    author: '',
    sourceUrl: '',
    licenseType: '',
    copyrightStatus: 'unknown',
    accessScope: 'class',
    aiProcessingAllowed: false,
    rightsNotes: '',
  };
}

function LearningResourceRightsFields({ value, onChange }: {
  value: LearningResourceRightsInput;
  onChange: (value: LearningResourceRightsInput) => void;
}) {
  return (
    <label className="block text-[0.6875rem] font-semibold text-slate-600">
      Nguồn tài liệu
      <select
        value={value.sourceType === 'external_link' ? 'external_link' : 'self_authored'}
        onChange={(event) => onChange({
          ...value,
          sourceType: event.target.value as LearningResourceSourceType,
        })}
        className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
      >
        <option value="self_authored">Giáo viên tự biên soạn</option>
        <option value="external_link">Internet</option>
      </select>
    </label>
  );
}

export function LessonRepository({
  userId,
  initialDraft,
  onCreateStructuredAssignment,
}: {
  userId: string;
  initialDraft?: LessonRepositoryDraft | null;
  onCreateStructuredAssignment: (seed: AssignmentEditorSeed) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reviewFileInputRef = useRef<HTMLInputElement>(null);
  const documentContentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [activeTab, setActiveTab] = useState<'create' | 'review' | 'sources'>('create');
  const [entryMode, setEntryMode] = useState<'write' | 'upload'>('write');
  const [contentType, setContentType] = useState<'lesson' | 'assignment'>('lesson');
  const [learningMaterialType, setLearningMaterialType] = useState<LearningMaterialCategory>('lesson');
  const [files, setFiles] = useState<LessonFile[]>([]);
  const [filePreviewUrl, setFilePreviewUrl] = useState('');
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [selectedSubject, setSelectedSubject] = useState('');
  const [reviewResources, setReviewResources] = useState<ClassLearningResourceSummary[]>([]);
  const [reviewResourceDetail, setReviewResourceDetail] = useState<ClassLearningResource | null>(null);
  const [reviewResourceLoading, setReviewResourceLoading] = useState(false);
  const [reviewResourceError, setReviewResourceError] = useState('');
  const [reviewAssignments, setReviewAssignments] = useState<ClassAssignmentSummary[]>([]);
  const [reviewAssignmentDetail, setReviewAssignmentDetail] = useState<{ id: string; description: string } | null>(null);
  const [reviewAssignmentLoading, setReviewAssignmentLoading] = useState(false);
  const [reviewAssignmentError, setReviewAssignmentError] = useState('');
  const [assignmentChapters, setAssignmentChapters] = useState<string[]>([]);
  const [savedResourceChapters, setSavedResourceChapters] = useState<string[]>([]);
  const [creatingChapter, setCreatingChapter] = useState(false);
  const [savingChapter, setSavingChapter] = useState(false);
  const [editingChapterName, setEditingChapterName] = useState<string | null>(null);
  const [chapterNameDraft, setChapterNameDraft] = useState('');
  const [editingLesson, setEditingLesson] = useState<{ chapter: string; lesson: string } | null>(null);
  const [lessonNameDraft, setLessonNameDraft] = useState('');
  const [editingAssignmentChapter, setEditingAssignmentChapter] = useState<string | null>(null);
  const [assignmentChapterDraft, setAssignmentChapterDraft] = useState('');
  const [editingAssignmentLesson, setEditingAssignmentLesson] = useState<{ chapter: string; lesson: string } | null>(null);
  const [assignmentLessonDraft, setAssignmentLessonDraft] = useState('');
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [selectedReviewAssignmentId, setSelectedReviewAssignmentId] = useState<string | null>(null);
  const [pendingReviewAssignmentEditId, setPendingReviewAssignmentEditId] = useState<string | null>(null);
  const [reviewPreviewTab, setReviewPreviewTab] = useState<'lesson' | 'assignment'>('lesson');
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft>({
    title: '', chapter: '', lesson: '', period: '', content: '', note: '', fileName: '',
    ...emptyLearningResourceRights(),
  });
  const [reviewEditorDocument, setReviewEditorDocument] = useState<LessonEditorDocument | null>(null);
  const [reviewEditorOpen, setReviewEditorOpen] = useState(false);
  const [reviewEditorSaveState, setReviewEditorSaveState] = useState<'idle' | 'unsaved' | 'saving' | 'saved' | 'error'>('saved');
  const [reviewEditorSaveError, setReviewEditorSaveError] = useState('');
  const [editingReview, setEditingReview] = useState(false);
  const [editingReviewAssignment, setEditingReviewAssignment] = useState(false);
  const [reviewAssignmentDraft, setReviewAssignmentDraft] = useState<ReviewAssignmentDraft>({
    title: '', chapter: '', lesson: '', period: '', description: '', dueAt: '',
  });
  const [reviewFileUrl, setReviewFileUrl] = useState<string | null>(null);
  const [contentVersions, setContentVersions] = useState<LearningResourceContentVersion[]>([]);
  const [contentVersionsLoading, setContentVersionsLoading] = useState(false);
  const [contentVersionsError, setContentVersionsError] = useState('');
  const [restoringContentVersionId, setRestoringContentVersionId] = useState<string | null>(null);
  const [replacementFile, setReplacementFile] = useState<File | null>(null);
  const [replacementFileUrl, setReplacementFileUrl] = useState<string | null>(null);
  const [reviewFileError, setReviewFileError] = useState('');
  const [reviewFileLoading, setReviewFileLoading] = useState(false);
  const [expandedReviewChapters, setExpandedReviewChapters] = useState<Set<string>>(() => new Set());
  const [expandedReviewLessons, setExpandedReviewLessons] = useState<Set<string>>(() => new Set());
  const [recentEntries, setRecentEntries] = useState<Array<{
    id: string;
    title: string;
    chapter: string;
    lesson: string;
    period: string | null;
    className: string;
    note: string;
    fileName?: string;
    resourceType?: LearningResourceType;
    resourceTypeCustom?: string;
    kind: 'lesson' | 'assignment';
    createdAt: string;
  }>>([]);
  const [classQuery, setClassQuery] = useState('');
  const [chapter, setChapter] = useState('');
  const [lesson, setLesson] = useState('');
  const [period, setPeriod] = useState('');
  const [resourceType, setResourceType] = useState<LearningResourceType>('lesson');
  const [resourceTypeCustom, setResourceTypeCustom] = useState('');
  const [rightsDraft, setRightsDraft] = useState<LearningResourceRightsInput>(emptyLearningResourceRights);
  const [linkUrl, setLinkUrl] = useState('');
  const [semester, setSemester] = useState('Kỳ 1');
  const [dueAt, setDueAt] = useState(defaultDueAt);
  const [title, setTitle] = useState('');
  const [titleEdited, setTitleEdited] = useState(false);
  const [textbookMetadata, setTextbookMetadata] = useState<TextbookMetadataDraft>(createEmptyTextbookMetadataDraft);
  const [textbookAnalysisStatus, setTextbookAnalysisStatus] = useState<'idle' | 'analyzing' | 'ready' | 'error'>('idle');
  const [textbookAnalysisError, setTextbookAnalysisError] = useState('');
  const [textbookAnalysisRetryKey, setTextbookAnalysisRetryKey] = useState(0);
  const [note, setNote] = useState('');
  const [documentContent, setDocumentContent] = useState('');
  const [initialEditorDocument, setInitialEditorDocument] = useState<LessonEditorDocument | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDraftLoading, setEditorDraftLoading] = useState(false);
  const [editorMountKey, setEditorMountKey] = useState(0);
  const [editorSaveState, setEditorSaveState] = useState<'idle' | 'unsaved' | 'saving' | 'saved' | 'local' | 'error'>('idle');
  const [editorLocalSaveState, setEditorLocalSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [editorSaveError, setEditorSaveError] = useState('');
  const [previousAssistantContent, setPreviousAssistantContent] = useState<string | null>(null);
  const [editingDocumentContent, setEditingDocumentContent] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const editorDraftIdRef = useRef<string | null>(initialDraft?.editorDraftId ?? null);
  const editorDraftProvenanceRef = useRef<TeacherLessonDraftGeneration | null>(initialDraft?.generation ?? null);
  const editorDocumentRef = useRef<LessonEditorDocument | null>(null);
  const reviewEditorDocumentRef = useRef<LessonEditorDocument | null>(null);
  const editorDraftGenerationRef = useRef(0);
  const editorSaveSequenceRef = useRef(0);
  const editorSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const editorServerSaveStateRef = useRef<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const textbookPreviewRequestIdRef = useRef(0);
  const textbookPreviewedFileRef = useRef<File | null>(null);
  const editorAutosaveKey = getLessonEditorAutosaveKey(userId, initialDraft?.id);
  const selectedFile = files[0]?.file;
  const availableTextbookSubjects = useMemo(
    () => getTextbookSubjectOptions(subjects),
    [subjects],
  );
  const isTextbookUpload = contentType === 'lesson'  && learningMaterialType === 'textbook';
  const selectedFilePreviewKind = getFilePreviewKind(selectedFile);
  const SelectedResourceTypeIcon = getLearningResourceType(resourceType).Icon;
  const hasComposedLessonContent = contentType === 'lesson'  && hasLessonEditorContent(initialEditorDocument);
  const preferredSubject = initialDraft?.subject ?? '';
  const parsedAssignmentContent = useMemo(
    () => contentType === 'assignment' ? parseAssignmentContent(documentContent) : null,
    [contentType, documentContent],
  );

  useEffect(() => {
    if (editingDocumentContent) documentContentTextareaRef.current?.focus();
  }, [editingDocumentContent]);

  const persistLocalEditorDraft = useCallback(async (
    editorDocument: LessonEditorDocument,
    draftTitle: string,
    draftId = editorDraftIdRef.current,
  ) => {
    try {
      writeLessonEditorAutosave(window.sessionStorage, editorAutosaveKey, {
        title: draftTitle,
        editorDocument,
        ...(draftId ? { draftId } : {}),
      });
    } catch (error) {
      console.error('Không thể ghi bản dự phòng trong sessionStorage.', error);
    }
    try {
      await writeIndexedDbLessonEditorAutosave(editorAutosaveKey, {
        title: draftTitle,
        editorDocument,
        ...(draftId ? { draftId } : {}),
      });
      return true;
    } catch (error) {
      console.error('Không thể tự lưu bản nháp bài giảng vào IndexedDB.', error);
      setEditorLocalSaveState('error');
      setEditorSaveError('Không thể lưu vào IndexedDB; bản dự phòng trong tab được giữ nếu sessionStorage cho phép.');
      return false;
    }
  }, [editorAutosaveKey]);

  const persistSavedEditorDraftId = useCallback(async (
    draftId: string,
    editorDocument: LessonEditorDocument,
    draftTitle: string,
  ) => {
    try {
      const localDraft = readLessonEditorAutosave(window.sessionStorage, editorAutosaveKey);
      writeLessonEditorAutosave(window.sessionStorage, editorAutosaveKey, {
        title: localDraft?.title ?? draftTitle,
        editorDocument: localDraft?.editorDocument ?? editorDocument,
        draftId,
      });
    } catch (error) {
      console.error('Không thể cập nhật mã bản nháp trong sessionStorage.', error);
    }
    try {
      const localDraft = await readIndexedDbLessonEditorAutosave(editorAutosaveKey);
      await writeIndexedDbLessonEditorAutosave(editorAutosaveKey, {
        title: localDraft?.title ?? draftTitle,
        editorDocument: localDraft?.editorDocument ?? editorDocument,
        draftId,
      });
      return true;
    } catch (error) {
      console.error('Không thể cập nhật mã bản nháp trong IndexedDB.', error);
      return false;
    }
  }, [editorAutosaveKey]);

  const saveEditorDraft = useCallback((
    editorDocument: LessonEditorDocument,
    draftTitle: string,
    updateSaveState = true,
  ) => {
    const generation = editorDraftGenerationRef.current;
    const sequence = ++editorSaveSequenceRef.current;
    if (updateSaveState) {
      editorServerSaveStateRef.current = 'saving';
      setEditorSaveState('saving');
      setEditorSaveError('');
    }
    const request = editorSaveQueueRef.current.then(async () => {
      if (generation !== editorDraftGenerationRef.current) {
        throw new Error('Bản nháp đã được thay thế bằng nội dung mới.');
      }
      const input = buildLessonDraftSaveInput(
        draftTitle,
        editorDocument,
        editorDraftProvenanceRef.current ?? undefined,
      );
      const saved = editorDraftIdRef.current
        ? await updateTeacherLessonDraft(editorDraftIdRef.current, input)
        : await createTeacherLessonDraft(input);
      if (generation === editorDraftGenerationRef.current) {
        editorDraftIdRef.current = saved.id;
        if (saved.generation) {
          editorDraftProvenanceRef.current = {
            runId: saved.generation.runId,
            attemptId: saved.generation.attemptId,
            outputId: saved.generation.outputId,
            revisionId: saved.generation.revisionId,
          };
        }
        const localDraftSaved = await persistSavedEditorDraftId(saved.id, editorDocument, draftTitle);
        if (updateSaveState  && sequence === editorSaveSequenceRef.current) {
          editorServerSaveStateRef.current = 'saved';
          setEditorSaveState('saved');
          setEditorLocalSaveState(localDraftSaved ? 'saved' : 'error');
          setEditorSaveError(localDraftSaved
            ? ''
            : 'Máy chủ đã nhận bản nháp; bản local vẫn được giữ nhưng chưa cập nhật mã đồng bộ.');
        }
      }
      return saved.id;
    }).catch((saveError: unknown) => {
      if (updateSaveState  && generation === editorDraftGenerationRef.current  && sequence === editorSaveSequenceRef.current) {
        editorServerSaveStateRef.current = 'error';
        setEditorSaveState('error');
        setEditorSaveError(`Lỗi đồng bộ máy chủ; bản nháp cục bộ vẫn được giữ. ${saveError instanceof Error ? saveError.message : 'Không thể lưu bản nháp bài giảng.'}`);
      }
      throw saveError;
    });
    editorSaveQueueRef.current = request.then(() => undefined, () => undefined);
    return request;
  }, [persistSavedEditorDraftId]);

  const markEditorDocumentUnsaved = () => {
    editorServerSaveStateRef.current = 'idle';
    setEditorSaveState('unsaved');
    setEditorLocalSaveState('idle');
    setEditorSaveError('');
  };

  const handleEditorDocumentChange = (editorDocument: LessonEditorDocument) => {
    editorDocumentRef.current = editorDocument;
    markEditorDocumentUnsaved();
  };

  const handleEditorDocumentReady = (editorDocument: LessonEditorDocument) => {
    const previousDocument = editorDocumentRef.current;
    if (!hasLessonEditorContent(editorDocument)  && hasLessonEditorContent(previousDocument)) {
      setInitialEditorDocument(previousDocument);
      return;
    }
    editorDocumentRef.current = editorDocument;
    if (!hasLessonEditorContent(editorDocument)) return;
    if (editorSaveState !== 'local'  && editorSaveState !== 'error') markEditorDocumentUnsaved();
  };

  const saveCurrentEditorDocument = async (
    documentToSave?: LessonEditorDocument,
    titleToSave = title.trim() || 'Bản nháp bài giảng',
  ) => {
    const currentDocument = documentToSave ?? editorDocumentRef.current;
    if (!currentDocument) throw new Error('Nội dung bài giảng chưa sẵn sàng. Vui lòng thử lại.');
    const draftTitle = titleToSave;
    editorDocumentRef.current = currentDocument;
    setEditorSaveState('saving');
    setEditorLocalSaveState('saving');
    setEditorSaveError('');
    const localDraftSaved = await persistLocalEditorDraft(currentDocument, draftTitle);
    if (localDraftSaved) setEditorLocalSaveState('saved');
    try {
      const imageSources = getLessonEditorDataImageSources(currentDocument);
      const serverDocument = imageSources.size
        ? mapLessonEditorImageSources(currentDocument, () => 'about:blank')
        : currentDocument;
      const draftId = await saveEditorDraft(serverDocument, draftTitle, imageSources.size === 0);
      if (!imageSources.size) {
        setInitialEditorDocument(currentDocument);
        if (!localDraftSaved) {
          setEditorLocalSaveState('error');
          setEditorSaveError('Đã đồng bộ máy chủ nhưng không thể lưu bản sao cục bộ trên thiết bị.');
        }
        return;
      }

      const uploadedSources: Record<string, string> = {};
      for (const [source, alt] of imageSources) {
        uploadedSources[source] = (await uploadTeacherLessonDraftImage(
          draftId,
          lessonImageDataUrlToFile(source, alt),
        )).src;
      }
      const savedDocument = mapLessonEditorImageSources(
        currentDocument,
        (source) => uploadedSources[source] ?? source,
      );
      editorDocumentRef.current = savedDocument;
      setInitialEditorDocument(savedDocument);
      const localFinalSaved = await persistLocalEditorDraft(savedDocument, draftTitle, draftId);
      if (localFinalSaved) setEditorLocalSaveState('saved');
      await saveEditorDraft(savedDocument, draftTitle);
      if (!localFinalSaved) {
        setEditorLocalSaveState('error');
        setEditorSaveError('Đã đồng bộ máy chủ nhưng không thể cập nhật bản sao cục bộ trên thiết bị.');
      }
      return uploadedSources;
    } catch (error) {
      editorServerSaveStateRef.current = 'error';
      setEditorSaveState('error');
      setEditorSaveError(`Không thể lưu bản nháp lên máy chủ; nội dung local được giữ. ${error instanceof Error ? error.message : 'Lưu bản nháp thất bại.'}`);
      throw error;
    }
  };

  const closeLessonEditor = () => {
    const currentDocument = editorDocumentRef.current;
    if (currentDocument) setInitialEditorDocument(currentDocument);
    setEditorOpen(false);
  };

  const uploadEditorImage = async (file: File) => {
    return readLessonImageAsDataUrl(file);
  };

  const handleDocumentContentChange = (content: string) => {
    if (initialEditorDocument || editorDraftIdRef.current) {
      editorDraftGenerationRef.current += 1;
      editorSaveSequenceRef.current += 1;
      editorDraftIdRef.current = null;
      editorDocumentRef.current = null;
      setInitialEditorDocument(null);
      setEditorSaveState('idle');
      setEditorLocalSaveState('idle');
      setEditorSaveError('');
    }
    setDocumentContent(content);
  };

  useEffect(() => {
    let active = true;
    editorDraftGenerationRef.current += 1;
    editorSaveSequenceRef.current += 1;
    editorServerSaveStateRef.current = 'idle';
    editorDraftIdRef.current = initialDraft?.editorDraftId ?? null;
    editorDraftProvenanceRef.current = initialDraft?.generation ?? null;
    editorDocumentRef.current = null;
    setInitialEditorDocument(null);
    setEditorOpen(false);
    setEditorSaveState('idle');
    setEditorLocalSaveState('idle');
    setEditorSaveError('');

    const initializeEditorDraft = async () => {
      let sessionDraft = null;
      try {
        sessionDraft = readLessonEditorAutosave(window.sessionStorage, editorAutosaveKey);
      } catch (error) {
        console.error('Không thể đọc bản dự phòng trong sessionStorage.', error);
        setEditorSaveError('Không thể đọc bản dự phòng trong tab; đang thử khôi phục từ IndexedDB.');
      }

      let indexedDraft = null;
      try {
        indexedDraft = await readIndexedDbLessonEditorAutosave(editorAutosaveKey);
      } catch (error) {
        console.error('Không thể đọc bản tự lưu IndexedDB.', error);
        if (!sessionDraft) {
          setEditorSaveState('error');
          setEditorSaveError('Không thể đọc bản tự lưu bền vững trên thiết bị.');
        }
      }
      if (!active) return;

      const localDraft = indexedDraft  && (!sessionDraft || indexedDraft.savedAt >= sessionDraft.savedAt)
        ? indexedDraft
        : sessionDraft;
      if (localDraft) {
        editorDraftIdRef.current = localDraft.draftId ?? initialDraft?.editorDraftId ?? null;
        editorDocumentRef.current = localDraft.editorDocument;
        setTitle(localDraft.title);
        setInitialEditorDocument(localDraft.editorDocument);
        setEditorOpen(true);
        setEditorSaveState('local');
        setEditorLocalSaveState('saved');
        setEditorSaveError('');
        if (localDraft.draftId  && !hasLessonEditorContent(localDraft.editorDocument)) {
          const generation = editorDraftGenerationRef.current;
          setEditorDraftLoading(true);
          void getTeacherLessonDraft(localDraft.draftId)
            .then((draft) => {
              if (!active || generation !== editorDraftGenerationRef.current) return;
              editorDraftIdRef.current = draft.id;
              editorDocumentRef.current = draft.editor_document;
              setTitle(draft.title);
              setInitialEditorDocument(draft.editor_document);
              setEditorLocalSaveState('saved');
            })
            .catch((error: unknown) => {
              console.error('Không thể khôi phục bản nháp từ máy chủ.', error);
              if (active  && generation === editorDraftGenerationRef.current) {
                setEditorSaveState('error');
                setEditorSaveError('Không thể khôi phục bản nháp từ máy chủ; bản cục bộ vẫn được giữ.');
              }
            })
            .finally(() => {
              if (active  && generation === editorDraftGenerationRef.current) setEditorDraftLoading(false);
            });
        }
        return;
      }

      if (!initialDraft) {
        setActiveTab('create');
        return;
      }
      setActiveTab('create');
      setContentType(initialDraft.contentType ?? 'lesson');
      setEntryMode('write');
      setTitle(initialDraft.title);
      setDocumentContent(initialDraft.content);
      setPreviousAssistantContent(null);
      setEditingDocumentContent(false);
      setFeedback(initialDraft.contentType === 'assignment'
        ? 'Bài tập đã được đưa vào nội dung. Chọn lớp và hạn nộp để giao cho học sinh.'
        : 'Bài giảng AI đã được đưa vào nội dung. Chọn lớp, chương và bài để giao cho học sinh.');
    };

    void initializeEditorDraft();
    return () => { active = false; };
  }, [editorAutosaveKey, initialDraft]);

  useEffect(() => {
    let active = true;
    if (!initialDraft?.editorDraftId) {
      setInitialEditorDocument(null);
      editorDocumentRef.current = null;
      setEditorDraftLoading(false);
      return () => { active = false; };
    }
    const initialDraftId = initialDraft.editorDraftId;
    setEditorDraftLoading(true);
    const localDraft = (() => {
      try {
        return readLessonEditorAutosave(window.sessionStorage, editorAutosaveKey);
      } catch (error) {
        console.error('Không thể đọc bản dự phòng trong sessionStorage.', error);
        return null;
      }
    })();
    void readIndexedDbLessonEditorAutosave(editorAutosaveKey)
      .catch((error: unknown) => {
        console.error('Không thể đọc bản tự lưu IndexedDB khi mở bản nháp.', error);
        return null;
      })
      .then((indexedDraft) => {
        if (!active) return null;
        const preferredLocalDraft = indexedDraft
           && (!localDraft || indexedDraft.savedAt >= localDraft.savedAt)
          ? indexedDraft
          : localDraft;
        if (preferredLocalDraft  && hasLessonEditorContent(preferredLocalDraft.editorDocument)) {
          editorDraftIdRef.current = preferredLocalDraft.draftId ?? initialDraftId;
          editorDocumentRef.current = preferredLocalDraft.editorDocument;
          setTitle(preferredLocalDraft.title);
          setInitialEditorDocument(preferredLocalDraft.editorDocument);
          setEditorOpen(true);
          setEditorSaveState('local');
          setEditorLocalSaveState('saved');
          return null;
        }
        return getTeacherLessonDraft(initialDraftId);
      })
      .then((draft) => {
        if (active  && draft) {
          editorDocumentRef.current = draft.editor_document;
          setInitialEditorDocument(draft.editor_document);
          setEditorSaveState('saved');
          setEditorLocalSaveState('idle');
        }
      })
      .catch((loadError: unknown) => {
        console.error('Không thể tải bản nháp bài giảng đã lưu.', loadError);
        if (active  && !localDraft) {
          setInitialEditorDocument(null);
          setFeedback(loadError instanceof Error ? loadError.message : 'Không thể tải bản nháp bài giảng.');
        } else if (active) {
          setEditorSaveState('error');
          setEditorSaveError('Không thể đồng bộ bản máy chủ; bản nháp cục bộ vẫn được giữ.');
        }
      })
      .finally(() => {
        if (active) setEditorDraftLoading(false);
      });
    return () => { active = false; };
  }, [editorAutosaveKey, initialDraft?.editorDraftId]);

  useEffect(() => {
    if (!selectedFile || selectedFilePreviewKind === 'unsupported' || !selectedFilePreviewKind) {
      setFilePreviewUrl('');
      return;
    }
    const previewUrl = URL.createObjectURL(selectedFile);
    setFilePreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [selectedFile, selectedFilePreviewKind]);

  const filteredClasses = useMemo(
    () => classes.filter((classroom) =>
      `${classroom.name} ${classroom.code}`.toLocaleLowerCase('vi').includes(classQuery.toLocaleLowerCase('vi'))),
    [classes, classQuery],
  );

  useEffect(() => {
    let active = true;
    listClasses()
      .then((items) => {
        if (!active) return;
        setClasses(items);
        setSelectedClasses([]);
      })
      .catch((loadError) => {
        if (active) setFeedback(loadError instanceof Error ? loadError.message : 'Không thể tải danh sách lớp.');
      })
      .finally(() => {
        if (active) setLoadingClasses(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const classId = selectedClasses[0];
    if (!classId) {
      setSubjects([]);
      setSelectedSubject('');
      return;
    }
    let active = true;
    listClassSubjects(classId)
      .then((items) => {
        if (!active) return;
        setSubjects(items);
        setSelectedSubject((current) => (
          preferredSubject  && items.includes(preferredSubject)
            ? preferredSubject
            : items.includes(current) ? current : (items[0] ?? '')
        ));
      })
      .catch((loadError) => {
        if (active) setFeedback(loadError instanceof Error ? loadError.message : 'Không thể tải môn học được phân công.');
      });
    return () => { active = false; };
  }, [selectedClasses, preferredSubject]);

  useEffect(() => {
    const isTextbookResource = contentType === 'lesson'  && learningMaterialType === 'textbook';
    const file = files[0]?.file;
    if (!isTextbookResource) return;
    if (!file) {
      textbookPreviewRequestIdRef.current += 1;
      textbookPreviewedFileRef.current = null;
      setTextbookMetadata(createEmptyTextbookMetadataDraft());
      setTextbookAnalysisStatus('idle');
      setTextbookAnalysisError('');
      return;
    }

    if (!/\.pdf$/i.test(file.name)) {
      textbookPreviewRequestIdRef.current += 1;
      textbookPreviewedFileRef.current = null;
      setTextbookMetadata(createEmptyTextbookMetadataDraft());
      setTextbookAnalysisStatus('error');
      setTextbookAnalysisError('Sách giáo khoa phải là tệp PDF.');
      return;
    }

    const fileChanged = textbookPreviewedFileRef.current !== file;
    if (fileChanged) {
      setTextbookMetadata(createEmptyTextbookMetadataDraft());
      setTextbookAnalysisStatus('idle');
      setTextbookAnalysisError('');
    }

    if (!fileChanged) return;

    textbookPreviewedFileRef.current = file;
    const requestId = ++textbookPreviewRequestIdRef.current;
    setTextbookAnalysisStatus('analyzing');
    setTextbookAnalysisError('');
    void previewTextbookMetadata(file)
      .then((preview) => {
        if (requestId !== textbookPreviewRequestIdRef.current) return;
        setTextbookMetadata(createTextbookMetadataDraftFromPreview(preview));
        setTextbookAnalysisStatus('ready');
      })
      .catch((analysisError) => {
        if (requestId !== textbookPreviewRequestIdRef.current) return;
        textbookPreviewedFileRef.current = null;
        setTextbookMetadata(createEmptyTextbookMetadataDraft());
        setTextbookAnalysisStatus('error');
        setTextbookAnalysisError(
          analysisError instanceof TypeError
            ? 'Không kết nối được dịch vụ phân tích PDF. Hãy kiểm tra máy chủ rồi thử lại.'
            : analysisError instanceof Error ? analysisError.message : 'Không thể phân tích tệp PDF.',
        );
      });
  }, [
    contentType,
    learningMaterialType,
    files,
    textbookAnalysisRetryKey,
  ]);

  useEffect(() => {
    const removeDeletedAssignment = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      setReviewAssignments((current) => {
        const next = current.filter((assignment) => assignment.id !== id);
        setAssignmentChapters(next.map((assignment) => assignment.chapter).filter(Boolean));
        return next;
      });
      setRecentEntries((current) => current.filter((entry) => entry.id !== id));
      setSelectedReviewAssignmentId((current) => (current === id ? null : current));
    };
    window.addEventListener('eduflow:assignment-deleted', removeDeletedAssignment);
    return () => window.removeEventListener('eduflow:assignment-deleted', removeDeletedAssignment);
  }, []);

  useEffect(() => {
    const classId = selectedClasses[0];
    const classroom = classes.find((item) => item.id === classId);
    if (!classId || !classroom || !selectedSubject) {
      setReviewResources([]);
      setReviewResourceDetail(null);
      setReviewAssignments([]);
      setReviewAssignmentDetail(null);
      setAssignmentChapters([]);
      setSavedResourceChapters([]);
      setRecentEntries([]);
      return;
    }
    let active = true;
    setReviewResources([]);
    setReviewResourceDetail(null);
    setReviewAssignments([]);
    setReviewAssignmentDetail(null);
    setLoadingRecent(true);
    Promise.all([
      listClassLearningResourceSummaries(classId),
      listClassAssignmentSummaries(classId, classroom.academic_year, semester, selectedSubject),
      listClassLearningResourceChapters(classId, {
        academicYear: classroom.academic_year,
        semester,
        subject: selectedSubject,
      }),
    ])
      .then(([resources, assignments, chapters]) => {
        if (!active) return;
        setReviewResources(resources.filter((resource) => resource.subject === selectedSubject));
        setReviewAssignments(assignments);
        setAssignmentChapters(assignments.map((assignment) => assignment.chapter).filter(Boolean));
        setSavedResourceChapters(chapters);
        setRecentEntries([
          ...resources.filter((resource) => resource.subject === selectedSubject).map((resource) => ({
            id: resource.id,
            title: resource.title,
            chapter: resource.chapter,
            lesson: isChapterLevelResourceLesson(resource.lesson) ? '' : resource.lesson,
            period: resource.period,
            className: classroom.code,
            note: resource.note,
            fileName: resource.files[0]?.name,
            resourceType: resource.resourceType,
            resourceTypeCustom: resource.resourceTypeCustom,
            kind: 'lesson' as const,
            createdAt: resource.createdAt,
          })),
          ...assignments.map((assignment) => ({
            id: assignment.id,
            title: assignment.title,
            chapter: assignment.chapter,
            lesson: assignment.lesson,
            period: assignment.period,
            className: classroom.code,
            note: assignment.descriptionPreview,
            kind: 'assignment' as const,
            createdAt: assignment.createdAt ?? assignment.dueAt,
          })),
        ].sort((first, second) => second.createdAt.localeCompare(first.createdAt)).slice(0, 4));
      })
      .catch((loadError) => {
        if (active) setFeedback(loadError instanceof Error ? loadError.message : 'Không thể tải nội dung đã đăng.');
      })
      .finally(() => {
        if (active) setLoadingRecent(false);
      });
    return () => { active = false; };
  }, [classes, selectedClasses, selectedSubject, semester]);

  const selectedClass = classes.find((classroom) => classroom.id === selectedClasses[0]) ?? null;
  const visibleReviewResources = useMemo(
    () => reviewResources.filter((resource) => resource.semester === semester),
    [reviewResources, semester],
  );
  const textbookReviewResources = useMemo(
    () => visibleReviewResources.filter(isTextbookClassResource),
    [visibleReviewResources],
  );
  const visibleReviewAssignments = useMemo(
    () => reviewAssignments.filter((assignment) => new Date(assignment.dueAt).getTime() > currentTime),
    [currentTime, reviewAssignments],
  );
  const availableChapters = useMemo(
    () => Array.from(new Set([
      ...visibleReviewResources
        .filter((resource) => !isTextbookClassResource(resource))
        .map((resource) => resource.chapter),
      ...assignmentChapters,
      ...savedResourceChapters.filter((savedChapter) => savedChapter !== TEXTBOOK_RESOURCE_CHAPTER),
    ])).sort((first, second) => first.localeCompare(second, 'vi', { numeric: true })),
    [assignmentChapters, savedResourceChapters, visibleReviewResources],
  );
  const confirmNewChapter = async () => {
    const newChapter = chapter.trim();
    if (!newChapter || !selectedClass || !selectedSubject) return;

    setSavingChapter(true);
    setFeedback('');
    try {
      const savedChapter = await createClassLearningResourceChapter(selectedClass.id, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
        chapter: newChapter,
      });
      setSavedResourceChapters((current) => (
        current.some((item) => item.toLocaleLowerCase('vi') === savedChapter.toLocaleLowerCase('vi'))
          ? current
          : [...current, savedChapter]
      ));
      setChapter(savedChapter);
      setCreatingChapter(false);
      showToast('Đã lưu chương vào danh sách lớp và môn học.');
    } catch (saveError) {
      setFeedback(saveError instanceof Error ? saveError.message : 'Không thể lưu chương vào cơ sở dữ liệu.');
    } finally {
      setSavingChapter(false);
    }
  };
  const selectedReviewResourceSummary = visibleReviewResources.find((resource) => resource.id === selectedReviewId)
    ?? visibleReviewResources[0]
    ?? null;
  const selectedReviewResource = useMemo(() => {
    if (!selectedReviewResourceSummary
      || reviewResourceDetail?.id !== selectedReviewResourceSummary.id
      || reviewResourceDetail.files[0]?.id !== selectedReviewResourceSummary.files[0]?.id) {
      return null;
    }
    return {
      ...reviewResourceDetail,
      ...selectedReviewResourceSummary,
      textbookMetadata: selectedReviewResourceSummary.textbookMetadata ?? reviewResourceDetail.textbookMetadata,
    };
  }, [reviewResourceDetail, selectedReviewResourceSummary]);
  const isSelectedReviewTextbook = Boolean(
    selectedReviewResource  && isTextbookClassResource(selectedReviewResource),
  );
  const selectedReviewAssignmentSummary = visibleReviewAssignments.find((assignment) =>
    assignment.id === selectedReviewAssignmentId) ?? visibleReviewAssignments[0] ?? null;
  const selectedReviewAssignment = useMemo(() => (
    selectedReviewAssignmentSummary  && reviewAssignmentDetail?.id === selectedReviewAssignmentSummary.id
      ? { ...selectedReviewAssignmentSummary, description: reviewAssignmentDetail.description }
      : null
  ), [reviewAssignmentDetail, selectedReviewAssignmentSummary]);
  const reviewChapterGroups = useMemo(() => {
    const chapters = new Map<string, Map<string, ClassLearningResourceSummary[]>>();
    visibleReviewResources.filter((resource) => !isTextbookClassResource(resource)).forEach((resource) => {
      const lessons = chapters.get(resource.chapter) ?? new Map<string, ClassLearningResourceSummary[]>();
      const lessonName = isChapterLevelResourceLesson(resource.lesson) ? '' : resource.lesson;
      const items = lessons.get(lessonName) ?? [];
      items.push(resource);
      lessons.set(lessonName, items);
      chapters.set(resource.chapter, lessons);
    });
    return Array.from(chapters.entries())
      .map(([chapterName, lessons]) => ({
        chapter: chapterName,
        lessons: Array.from(lessons.entries())
          .map(([lessonName, items]) => ({ lesson: lessonName, resources: items }))
          .sort((first, second) => first.lesson.localeCompare(second.lesson, 'vi', { numeric: true })),
      }))
      .sort((first, second) => first.chapter.localeCompare(second.chapter, 'vi', { numeric: true }));
  }, [visibleReviewResources]);
  const reviewAssignmentGroups = useMemo(() => {
    const chapters = new Map<string, Map<string, { lesson: string; assignments: ClassAssignmentSummary[] }>>();
    const freeAssignments: ClassAssignmentSummary[] = [];
    visibleReviewAssignments.forEach((assignment) => {
      if (!assignment.chapter.trim() || !assignment.lesson.trim()) {
        freeAssignments.push(assignment);
        return;
      }
      const lessons = chapters.get(assignment.chapter)
        ?? new Map<string, { lesson: string; assignments: ClassAssignmentSummary[] }>();
      const lessonKey = normalizeAssignmentGroupLabel(assignment.lesson);
      const group = lessons.get(lessonKey) ?? {
        lesson: assignment.lesson.trim().replace(/\s+/g, ' '),
        assignments: [],
      };
      group.assignments.push(assignment);
      lessons.set(lessonKey, group);
      chapters.set(assignment.chapter, lessons);
    });
    const groups: ReviewAssignmentGroup[] = Array.from(chapters.entries())
      .map(([chapterName, lessons]) => ({
        chapter: chapterName,
        lessons: Array.from(lessons.values())
          .sort((first, second) => first.lesson.localeCompare(second.lesson, 'vi', { numeric: true })),
      }))
      .sort((first, second) => first.chapter.localeCompare(second.chapter, 'vi', { numeric: true }));
    if (freeAssignments.length) {
      groups.unshift({
        chapter: 'Bài tập tự do',
        isFree: true,
        lessons: [{ lesson: '', assignments: freeAssignments }],
      });
    }
    return groups;
  }, [visibleReviewAssignments]);

  const selectedReviewResourceId = selectedReviewResourceSummary?.id ?? null;
  const selectedReviewResourceFileId = selectedReviewResourceSummary?.files[0]?.id ?? null;
  const reviewResourceDetailFileId = reviewResourceDetail?.files[0]?.id ?? null;
  const selectedResourceClassId = selectedClasses[0] ?? '';

  useEffect(() => {
    if (activeTab !== 'review' || reviewPreviewTab !== 'lesson'
      || !selectedResourceClassId || !selectedReviewResourceId) {
      setReviewResourceLoading(false);
      return;
    }
    if (
      reviewResourceDetail?.id === selectedReviewResourceId
       && reviewResourceDetailFileId === selectedReviewResourceFileId
    ) return;
    let active = true;
    setReviewResourceDetail(null);
    setReviewResourceError('');
    setReviewResourceLoading(true);
    getClassLearningResource(selectedResourceClassId, selectedReviewResourceId)
      .then((resource) => {
        if (active) setReviewResourceDetail(resource);
      })
      .catch((requestError) => {
        if (active) {
          setReviewResourceError(requestError instanceof Error ? requestError.message : 'Không thể tải nội dung bài giảng.');
        }
      })
      .finally(() => {
        if (active) setReviewResourceLoading(false);
      });
    return () => { active = false; };
  }, [
    activeTab,
    reviewPreviewTab,
    reviewResourceDetail?.id,
    reviewResourceDetailFileId,
    selectedResourceClassId,
    selectedReviewResourceFileId,
    selectedReviewResourceId,
  ]);

  useEffect(() => {
    if (!selectedReviewAssignment) return;
    const chapter = selectedReviewAssignment.chapter.trim()  && selectedReviewAssignment.lesson.trim()
      ? selectedReviewAssignment.chapter
      : 'Bài tập tự do';
    const chapterKey = `preview-assignment:${chapter}`;
    setExpandedReviewChapters((current) => new Set(current).add(chapterKey));
    if (chapter !== 'Bài tập tự do') {
      setExpandedReviewLessons((current) => new Set(current).add(
        `${chapterKey}:${normalizeAssignmentGroupLabel(selectedReviewAssignment.lesson)}`,
      ));
    }
  }, [selectedReviewAssignment]);

  useEffect(() => {
    const assignmentId = selectedReviewAssignmentSummary?.id;
    if (activeTab !== 'review' || reviewPreviewTab !== 'assignment' || !selectedResourceClassId || !assignmentId) {
      setReviewAssignmentLoading(false);
      return;
    }
    if (reviewAssignmentDetail?.id === assignmentId) return;
    let active = true;
    setReviewAssignmentDetail(null);
    setReviewAssignmentError('');
    setReviewAssignmentLoading(true);
    getClassAssignmentDescription(selectedResourceClassId, assignmentId)
      .then((description) => {
        if (active) setReviewAssignmentDetail({ id: assignmentId, description });
      })
      .catch((requestError) => {
        if (active) {
          setReviewAssignmentError(requestError instanceof Error ? requestError.message : 'Không thể tải nội dung bài tập.');
        }
      })
      .finally(() => {
        if (active) setReviewAssignmentLoading(false);
      });
    return () => { active = false; };
  }, [
    activeTab,
    reviewAssignmentDetail?.id,
    reviewPreviewTab,
    selectedResourceClassId,
    selectedReviewAssignmentSummary?.id,
  ]);

  useEffect(() => {
    if (!pendingReviewAssignmentEditId
      || pendingReviewAssignmentEditId !== selectedReviewAssignmentSummary?.id
      || reviewAssignmentDetail?.id !== pendingReviewAssignmentEditId
      || !selectedReviewAssignmentSummary) return;
    setReviewAssignmentDraft({
      title: selectedReviewAssignmentSummary.title,
      chapter: selectedReviewAssignmentSummary.chapter,
      lesson: selectedReviewAssignmentSummary.lesson,
      period: selectedReviewAssignmentSummary.period ?? '',
      description: reviewAssignmentDetail.description,
      dueAt: dateTimeLocalValue(selectedReviewAssignmentSummary.dueAt),
    });
    setEditingReviewAssignment(true);
    setPendingReviewAssignmentEditId(null);
  }, [pendingReviewAssignmentEditId, reviewAssignmentDetail, selectedReviewAssignmentSummary]);

  useEffect(() => {
    if (!selectedReviewResource) {
      setReplacementFile(null);
      setReviewEditorDocument(null);
      reviewEditorDocumentRef.current = null;
      setReviewEditorOpen(false);
      setReviewEditorSaveState('saved');
      setReviewEditorSaveError('');
      setReviewDraft({
        title: '', chapter: '', lesson: '', period: '', content: '', note: '', fileName: '',
        ...emptyLearningResourceRights(),
      });
      return;
    }
    setReplacementFile(null);
    setReviewEditorDocument(selectedReviewResource.editorDocument);
    reviewEditorDocumentRef.current = selectedReviewResource.editorDocument;
    setReviewEditorOpen(false);
    setReviewEditorSaveState('saved');
    setReviewEditorSaveError('');
    setReviewDraft({
      title: selectedReviewResource.title,
      chapter: selectedReviewResource.chapter,
      lesson: isChapterLevelResourceLesson(selectedReviewResource.lesson) ? '' : selectedReviewResource.lesson,
      period: selectedReviewResource.period ?? '',
      content: selectedReviewResource.content,
      note: selectedReviewResource.note,
      fileName: selectedReviewResource.files[0]?.name ?? '',
      sourceType: selectedReviewResource.sourceType,
      author: selectedReviewResource.author,
      sourceUrl: selectedReviewResource.sourceUrl,
      licenseType: selectedReviewResource.licenseType,
      copyrightStatus: selectedReviewResource.copyrightStatus,
      accessScope: selectedReviewResource.accessScope,
      aiProcessingAllowed: selectedReviewResource.aiProcessingAllowed,
      rightsNotes: selectedReviewResource.rightsNotes,
    });
    setExpandedReviewChapters((current) => new Set(current).add(selectedReviewResource.chapter));
    if (!isChapterLevelResourceLesson(selectedReviewResource.lesson)) {
      setExpandedReviewLessons((current) => new Set(current).add(`${selectedReviewResource.chapter}:${selectedReviewResource.lesson}`));
    }
  }, [selectedReviewResource]);

  useEffect(() => {
    if (!selectedClass || !selectedReviewResource) {
      setContentVersions([]);
      setContentVersionsError('');
      setContentVersionsLoading(false);
      return;
    }
    let active = true;
    setContentVersionsLoading(true);
    setContentVersionsError('');
    listClassLearningResourceContentVersions(selectedClass.id, selectedReviewResource.id)
      .then((versions) => {
        if (active) setContentVersions(versions);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setContentVersions([]);
          setContentVersionsError(loadError instanceof Error ? loadError.message : 'Không thể tải lịch sử nội dung.');
        }
      })
      .finally(() => {
        if (active) setContentVersionsLoading(false);
      });
    return () => { active = false; };
  }, [selectedClass, selectedReviewResource?.id]);

  useEffect(() => {
    if (!replacementFile?.type.startsWith('image/')) {
      setReplacementFileUrl(null);
      return;
    }
    const previewUrl = URL.createObjectURL(replacementFile);
    setReplacementFileUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [replacementFile]);

  useEffect(() => {
    const file = selectedReviewResource?.files[0];
    if (!selectedReviewResource || !file) {
      setReviewFileUrl(null);
      setReviewFileError('');
      setReviewFileLoading(false);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    setReviewFileUrl(null);
    setReviewFileError('');
    setReviewFileLoading(true);
    downloadClassLearningResourceFile(selectedReviewResource.id, file.id)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setReviewFileUrl(objectUrl);
      })
      .catch((downloadError) => {
        if (active) setReviewFileError(downloadError instanceof Error ? downloadError.message : 'Không thể tải tệp bài giảng.');
      })
      .finally(() => {
        if (active) setReviewFileLoading(false);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [selectedReviewResource]);

  const runDocumentAssistant = async () => {
    if (!documentContent.trim()) {
      setFeedback('Nhập nội dung tài liệu trước khi dùng trợ lý.');
      return;
    }

    setAiBusy(true);
    setFeedback('');
    try {
      const result = await runLessonDocumentAssistant(documentContent, 45_000, rightsDraft);
      setPreviousAssistantContent(documentContent);
      setDocumentContent(result.content);
      setFeedback('Đã định dạng công thức và tiêu đề. Hãy kiểm tra lại trước khi lưu.');
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể kết nối tới dịch vụ AI.');
    } finally {
      setAiBusy(false);
    }
  };

  const addFiles = (incomingFiles: FileList | File[]) => {
    const accepted = Array.from(incomingFiles).filter((file) => {
      return file.size <= maxFileSize
         && isSupportedLearningResourceFile(file.name)
         && (!isTextbookUpload || /\.pdf$/i.test(file.name));
    });
    if (accepted.length !== incomingFiles.length) {
      setFeedback(isTextbookUpload
        ? 'Sách giáo khoa phải là tệp PDF không vượt quá 50 MB.'
        : 'Một số tệp không đúng định dạng hỗ trợ hoặc vượt quá giới hạn 50 MB.');
    } else {
      setFeedback('');
    }
    if (accepted.length > 1) setFeedback('Mỗi bài đăng chỉ đính kèm một tệp. Đã chọn tệp đầu tiên.');
    const selected = accepted[0];
    if (selected) {
      const detectedType = classifyLearningResourceFile(selected);
      if (isTextbookUpload) {
        textbookPreviewRequestIdRef.current += 1;
        textbookPreviewedFileRef.current = null;
        setTextbookMetadata(createEmptyTextbookMetadataDraft());
        setTextbookAnalysisStatus('idle');
        setTextbookAnalysisError('');
      }
      setFiles([{
        id: `${selected.name}-${selected.lastModified}-${Math.random().toString(36).slice(2)}`,
        name: selected.name,
        size: selected.size,
        file: selected,
        chapter,
        lesson,
        uploadedAt: '',
      }]);
      setResourceType(detectedType);
      setResourceTypeCustom(detectedType === 'custom' ? 'Khác' : '');
      if (!isTextbookUpload  && !titleEdited) setTitle(defaultLearningResourceTitle(detectedType));
    }
  };

  const onFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) addFiles(event.target.files);
    event.target.value = '';
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const sendFiles = async () => {
    const file = entryMode === 'upload' ? files[0]?.file : undefined;
    const isTextbookResource = contentType === 'lesson'  && learningMaterialType === 'textbook';
    const selectedClassrooms = selectedClasses
      .map((classId) => classes.find((classroom) => classroom.id === classId))
      .filter((classroom): classroom is SchoolClass => Boolean(classroom));
    if (!hasLearningResourceRecipients(selectedClasses)
      || !selectedClassrooms.length
      || selectedClassrooms.length !== selectedClasses.length) {
      setFeedback('Chọn ít nhất một lớp nhận tài liệu.');
      return;
    }
    const targetClassrooms = contentType === 'assignment'
      ? selectedClassrooms.slice(0, 1)
      : selectedClassrooms;
    if (isTextbookResource  && !file) {
      setFeedback('Sách giáo khoa cần có tệp tải lên.');
      return;
    }
    if (isTextbookResource  && textbookAnalysisStatus !== 'ready') {
      setFeedback(textbookAnalysisStatus === 'analyzing'
        ? 'Đang phân tích PDF. Vui lòng chờ trước khi đăng sách giáo khoa.'
        : 'Chưa thể đăng sách giáo khoa: cần phân tích PDF thành công trước.');
      return;
    }
    if (isTextbookResource  && (!textbookMetadata.series.trim()
      || !textbookMetadata.subject.trim()
      || !textbookMetadata.grade.trim()
      || !textbookMetadata.title.trim())) {
      setFeedback('Điền đầy đủ bộ sách, môn học, lớp và tên tài liệu.');
      return;
    }
    const unconfirmedTextbookFields = isTextbookResource
      ? getUnconfirmedTextbookMetadataFields(textbookMetadata)
      : [];
    if (unconfirmedTextbookFields.length) {
      setFeedback('Kiểm tra và xác nhận tác giả/chủ biên và nhà xuất bản trước khi đăng.');
      return;
    }
    if (entryMode === 'upload'  && !file) {
      setFeedback('Chọn một tệp trước khi đăng.');
      return;
    }
    if (contentType === 'lesson'  && resourceType === 'custom'  && !resourceTypeCustom.trim()) {
      setFeedback('Nhập tên loại tài liệu.');
      return;
    }
    if (contentType === 'lesson'  && resourceType === 'link'
       && !/^https?:\/\/\S+$/i.test(linkUrl.trim())) {
      setFeedback('Nhập liên kết hợp lệ, bắt đầu bằng http:// hoặc https://.');
      return;
    }
    if (contentType === 'lesson'  && resourceType === 'link'  && file) {
      setFeedback('Loại Liên kết dùng đường dẫn bên ngoài, không cần tải tệp lên.');
      return;
    }
    const hasUnloadedInitialDraft = Boolean(
      initialDraft?.editorDraftId
       && editorDraftIdRef.current === initialDraft.editorDraftId
       && !editorDocumentRef.current,
    );
    if (entryMode === 'write'
       && !documentContent.trim()
       && !hasLessonEditorContent(editorDocumentRef.current)
       && !hasUnloadedInitialDraft
       && !(contentType === 'lesson'  && resourceType === 'link'  && linkUrl.trim())) {
      setFeedback('Nhập nội dung tài liệu trước khi gửi.');
      return;
    }
    if (contentType === 'assignment'  && file) {
      setFeedback('Bài tập hiện chỉ hỗ trợ nội dung văn bản. Hãy chọn “Viết trực tiếp” để giao bài tập.');
      return;
    }
    if (!selectedSubject) {
      setFeedback('Chọn môn học được phân công.');
      return;
    }
    if (contentType === 'lesson'  && !isTextbookResource  && !chapter.trim()) {
      setFeedback('Nhập chương.');
      return;
    }
    if (contentType === 'assignment'  && !title.trim()) {
      setFeedback('Nhập tên tài liệu trước khi gửi.');
      return;
    }
    if (contentType === 'lesson'  && !isTextbookResource  && !lesson.trim()
       && !window.confirm('Thầy/cô chưa nhập tên bài. Nếu tiếp tục, bài giảng sẽ hiển thị trực tiếp bên trong mục chương, không nằm trong bài cụ thể. Thầy/cô có chắc muốn tiếp tục không?')) {
      return;
    }
    setPublishing(true);
    setFeedback('');
    try {
      const subjectChecks = await Promise.all(targetClassrooms.map(async (classroom) => ({
        classroom,
        subjects: await listClassSubjects(classroom.id),
      })));
      const classesWithoutSubject = subjectChecks
        .filter(({ subjects }) => !subjects.includes(selectedSubject))
        .map(({ classroom }) => classroom.code);
      if (classesWithoutSubject.length) {
        throw new Error(`Môn "${selectedSubject}" chưa được phân công cho lớp: ${classesWithoutSubject.join(', ')}.`);
      }

      if (contentType === 'assignment') {
        if ((!chapter.trim() || !lesson.trim())
           && !window.confirm('Bài tập chưa có đủ chương và bài cụ thể. Nếu tiếp tục, bài tập sẽ được chuyển vào mục “Bài tập tự do” của học sinh. Tiếp tục?')) {
          return;
        }
        if (!Number.isFinite(Date.parse(dueAt)) || Date.parse(dueAt) <= Date.now()) {
          setFeedback('Chọn hạn nộp bài tập trong tương lai.');
          return;
        }
      }

      const resourceTitle = (isTextbookResource ? textbookMetadata.title : title).trim()
        || (resourceType === 'link' ? 'Tài liệu' : defaultLearningResourceTitle(resourceType));
      if (contentType === 'lesson'  && !file  && resourceType !== 'link'  && editorDocumentRef.current) {
        await saveCurrentEditorDocument(editorDocumentRef.current, resourceTitle);
      }
      const savedDraftId = editorDraftIdRef.current;
      const assignmentDescription = [
        documentContent.trim(),
        note.trim() ? `Lời nhắn của giáo viên:\n${note.trim()}` : '',
      ].filter(Boolean).join('\n\n');
      if (contentType === 'assignment'  && assignmentDescription.length > 5000) {
        setFeedback('Nội dung bài tập và lời nhắn không được vượt quá 5.000 ký tự.');
        return;
      }

      const payloadForClass = (classroom: SchoolClass) => ({
        academicYear: classroom.academic_year,
        semester,
        subject: selectedSubject,
        chapter: isTextbookResource ? TEXTBOOK_RESOURCE_CHAPTER : chapter.trim(),
        lesson: isTextbookResource
          ? CHAPTER_LEVEL_RESOURCE_LESSON
          : contentType === 'lesson'  && !lesson.trim()
            ? CHAPTER_LEVEL_RESOURCE_LESSON
            : lesson.trim(),
        period: isTextbookResource ? null : period.trim() || null,
        resourceType,
        resourceTypeCustom: resourceType === 'custom' ? resourceTypeCustom.trim() : '',
        linkUrl: resourceType === 'link' ? linkUrl.trim() : '',
        ...rightsDraft,
        ...(isTextbookResource ? { sourceType: 'unknown' as const } : {}),
        accessScope: 'class' as const,
        aiProcessingAllowed: false,
      });

      const successfulClassrooms: SchoolClass[] = [];
      const failedClassrooms: Array<{ classroom: SchoolClass; message: string }> = [];
      for (const classroom of targetClassrooms) {
        try {
          const payload = payloadForClass(classroom);
          if (contentType === 'lesson'  && resourceType === 'link') {
            await createClassLearningResource(classroom.id, {
              ...payload,
              title: resourceTitle,
              content: '',
              note: note.trim(),
            });
          } else if (contentType === 'lesson'  && file) {
            await uploadClassLearningResource(classroom.id, {
              ...payload,
              title: resourceTitle,
              note: note.trim(),
              file,
              ...(isTextbookResource
                ? { textbookMetadata: createTextbookMetadataSubmission(textbookMetadata) }
                : {}),
            });
          } else if (contentType === 'lesson') {
            await createClassLearningResource(classroom.id, {
              ...payload,
              title: resourceTitle,
              content: savedDraftId ? '' : documentContent.trim(),
              note: note.trim(),
              ...(savedDraftId ? { editorDraftId: savedDraftId } : {}),
            });
          } else {
            await createClassAssignment(classroom.id, {
              ...payload,
              title: title.trim(),
              description: assignmentDescription,
              dueAt: new Date(dueAt).toISOString(),
            });
          }
          successfulClassrooms.push(classroom);
        } catch (requestError) {
          failedClassrooms.push({
            classroom,
            message: requestError instanceof Error ? requestError.message : 'Lỗi không xác định.',
          });
        }
      }
      if (!successfulClassrooms.length) {
        throw new Error(failedClassrooms
          .map(({ classroom, message }) => `${classroom.code}: ${message}`)
          .join(' '));
      }

      let classSummaries: Array<{
        classroom: SchoolClass;
        resources: ClassLearningResourceSummary[];
        assignments: ClassAssignmentSummary[];
      }> = [];
      let summaryRefreshError = '';
      try {
        classSummaries = await Promise.all(successfulClassrooms.map(async (classroom) => {
          const [resources, assignments] = await Promise.all([
            listClassLearningResourceSummaries(classroom.id),
            listClassAssignmentSummaries(classroom.id, classroom.academic_year, semester, selectedSubject),
          ]);
          return { classroom, resources, assignments };
        }));
        const firstClassSummary = classSummaries[0];
        setReviewResources(firstClassSummary.resources.filter((resource) => resource.subject === selectedSubject));
        setReviewAssignments(firstClassSummary.assignments);
        setAssignmentChapters(firstClassSummary.assignments.map((assignment) => assignment.chapter).filter(Boolean));
        const newResourceEntries = classSummaries.flatMap(({ classroom: recipientClass, resources }) => (
          resources.filter((resource) => resource.subject === selectedSubject).map((resource) => ({
            id: resource.id,
            title: resource.title,
            chapter: resource.chapter,
            lesson: isChapterLevelResourceLesson(resource.lesson) ? '' : resource.lesson,
            period: resource.period,
            className: recipientClass.code,
            note: resource.note,
            fileName: resource.files[0]?.name,
            resourceType: resource.resourceType,
            resourceTypeCustom: resource.resourceTypeCustom,
            kind: 'lesson' as const,
            createdAt: resource.createdAt,
          }))
        ));
        const newAssignmentEntries = classSummaries.flatMap(({ classroom: recipientClass, assignments }) => (
          assignments.map((assignment) => ({
            id: assignment.id,
            title: assignment.title,
            chapter: assignment.chapter,
            lesson: assignment.lesson,
            period: assignment.period,
            className: recipientClass.code,
            note: assignment.descriptionPreview,
            kind: 'assignment' as const,
            createdAt: assignment.createdAt ?? assignment.dueAt,
          }))
        ));
        setRecentEntries([...newResourceEntries, ...newAssignmentEntries]
          .sort((first, second) => second.createdAt.localeCompare(first.createdAt))
          .slice(0, 4));
      } catch (refreshError) {
        summaryRefreshError = refreshError instanceof Error
          ? refreshError.message
          : 'Không thể tải lại danh sách tài liệu.';
      }

      if (failedClassrooms.length) {
        setSelectedClasses(failedClassrooms.map(({ classroom }) => classroom.id));
        setFeedback(
          `Đã chia sẻ cho ${successfulClassrooms.map((classroom) => classroom.code).join(', ')}. `
          + `Chưa chia sẻ được cho ${failedClassrooms.map(({ classroom }) => classroom.code).join(', ')}: `
          + `${failedClassrooms.map(({ message }) => message).join(' ')} `
          + 'Danh sách lớp đã chọn chỉ còn các lớp chưa thành công để tránh gửi trùng khi thử lại.'
          + (summaryRefreshError ? ` ${summaryRefreshError}` : ''),
        );
        return;
      }

      if (summaryRefreshError) {
        setFeedback(`Tài liệu đã được chia sẻ nhưng không thể tải lại danh sách: ${summaryRefreshError}`);
      }
      if (contentType === 'lesson') {
        try {
          await clearIndexedDbLessonEditorAutosave(editorAutosaveKey);
          clearLessonEditorAutosave(window.sessionStorage, editorAutosaveKey);
        } catch (error) {
          console.error('Không thể xóa bản tự lưu sau khi đăng bài giảng.', error);
          setFeedback('Bài đã đăng nhưng chưa thể xóa bản tự lưu cục bộ trên thiết bị.');
        }
      }
      setTitle('');
      setTitleEdited(false);
      setNote('');
      setResourceType('lesson');
      setResourceTypeCustom('');
      setLinkUrl('');
      setRightsDraft(emptyLearningResourceRights());
      setDocumentContent('');
      editorDraftGenerationRef.current += 1;
      editorSaveSequenceRef.current += 1;
      editorDraftIdRef.current = null;
      editorDraftProvenanceRef.current = null;
      editorDocumentRef.current = null;
      setInitialEditorDocument(null);
      setEditorOpen(false);
      setEditorSaveState('idle');
      setEditorSaveError('');
      setPreviousAssistantContent(null);
      setFiles([]);
      showToast(contentType === 'lesson'
        ? `Đã chia sẻ tài liệu cho ${successfulClassrooms.map((classroom) => classroom.code).join(', ')}.`
        : 'Bài tập đã được giao.');
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể đăng nội dung.');
    } finally {
      setPublishing(false);
    }
  };

  const saveReviewedLesson = async () => {
    if (!selectedClass || !selectedReviewResource) return;
    const editorDocument = reviewEditorDocumentRef.current ?? reviewEditorDocument ?? selectedReviewResource.editorDocument;
    if (!reviewDraft.title.trim() || !reviewDraft.chapter.trim()) {
      setFeedback('Tên bài giảng và chương không được để trống.');
      return;
    }
    if (!isChapterLevelResourceLesson(selectedReviewResource.lesson)
       && selectedReviewResource.lesson.trim()  && !reviewDraft.lesson.trim()
       && !window.confirm('Thầy/cô chưa nhập tên bài. Nếu tiếp tục, bài giảng sẽ hiển thị trực tiếp bên trong mục chương, không nằm trong bài cụ thể. Thầy/cô có chắc muốn tiếp tục không?')) {
      return;
    }
    if (!reviewDraft.content.trim()
       && !editorDocument
       && !selectedReviewResource.files.length
       && !replacementFile) {
      setFeedback('Bài giảng cần có nội dung hoặc tệp đính kèm.');
      return;
    }
    if (selectedReviewResource.files.length  && !reviewDraft.fileName.trim()) {
      setFeedback('Tên tệp hiển thị không được để trống.');
      return;
    }
    setPublishing(true);
    setFeedback('');
    setReviewEditorSaveState('saving');
    setReviewEditorSaveError('');
    try {
      await updateClassLearningResource(selectedClass.id, selectedReviewResource.id, {
        academicYear: selectedReviewResource.academicYear,
        semester: selectedReviewResource.semester,
        subject: selectedReviewResource.subject,
        chapter: reviewDraft.chapter.trim(),
        lesson: reviewDraft.lesson.trim() || CHAPTER_LEVEL_RESOURCE_LESSON,
        period: reviewDraft.period.trim() || null,
        title: reviewDraft.title.trim(),
        resourceType: selectedReviewResource.resourceType,
        resourceTypeCustom: selectedReviewResource.resourceTypeCustom,
        linkUrl: selectedReviewResource.linkUrl,
        sourceType: reviewDraft.sourceType,
        author: reviewDraft.author,
        sourceUrl: reviewDraft.sourceUrl,
        licenseType: reviewDraft.licenseType,
        copyrightStatus: reviewDraft.copyrightStatus,
        accessScope: reviewDraft.accessScope,
        aiProcessingAllowed: reviewDraft.aiProcessingAllowed,
        rightsNotes: reviewDraft.rightsNotes,
        content: editorDocument ? '' : reviewDraft.content,
        note: reviewDraft.note.trim(),
        ...(editorDocument ? { editorDocument } : {}),
        ...(selectedReviewResource.files.length ? { fileName: reviewDraft.fileName.trim() } : {}),
        ...(replacementFile ? { file: replacementFile } : {}),
      });
      const updatedResources = (await listClassLearningResourceSummaries(selectedClass.id))
        .filter((resource) => resource.subject === selectedReviewResource.subject);
      setReviewResources(updatedResources);
      const updatedSummary = updatedResources.find((resource) => resource.id === selectedReviewResource.id);
      if (updatedSummary) {
        setReviewResourceDetail({
          ...selectedReviewResource,
          ...updatedSummary,
          content: editorDocument ? '' : reviewDraft.content,
          editorDocument,
          note: reviewDraft.note.trim(),
        });
      }
      setReplacementFile(null);
      setReviewEditorDocument(editorDocument);
      reviewEditorDocumentRef.current = editorDocument;
      setReviewEditorSaveState('saved');
      setRecentEntries((current) => current.map((entry) => entry.id === selectedReviewResource.id
        ? {
          ...entry,
          title: reviewDraft.title.trim(),
          resourceType: selectedReviewResource.resourceType,
          chapter: reviewDraft.chapter.trim(),
          lesson: reviewDraft.lesson.trim(),
          period: reviewDraft.period.trim() || null,
          note: reviewDraft.note.trim(),
          fileName: reviewDraft.fileName.trim() || entry.fileName,
        }
        : entry));
      setEditingReview(false);
      showToast('Bài giảng đã được cập nhật và đăng lại cho học sinh.');
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Không thể cập nhật bài giảng.';
      setFeedback(message);
      setReviewEditorSaveState('error');
      setReviewEditorSaveError(message);
    } finally {
      setPublishing(false);
    }
  };

  const saveChapterName = async (currentChapter: string) => {
    if (!selectedClass) return;
    const nextChapter = chapterNameDraft.trim();
    if (!nextChapter || nextChapter.length > 160) {
      setFeedback('Tên chương phải có từ 1 đến 160 ký tự.');
      return;
    }
    if (nextChapter === currentChapter) {
      setEditingChapterName(null);
      return;
    }
    const resourceIds = new Set(reviewResources
      .filter((resource) => resource.subject === selectedSubject
         && resource.semester === semester
         && resource.chapter === currentChapter)
      .map((resource) => resource.id));
    setPublishing(true);
    setFeedback('');
    try {
      await renameClassLearningResourceChapter(selectedClass.id, currentChapter, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
        newChapter: nextChapter,
      });
      const resources = await listClassLearningResourceSummaries(selectedClass.id);
      setReviewResources(resources.filter((resource) => resource.subject === selectedSubject));
      setRecentEntries((current) => current.map((entry) => resourceIds.has(entry.id)
        ? { ...entry, chapter: nextChapter }
        : entry));
      setExpandedReviewChapters((current) => {
        const next = new Set(current);
        next.delete(currentChapter);
        next.add(nextChapter);
        return next;
      });
      setEditingChapterName(null);
      showToast('Đã đổi tên chương cho các bài giảng trong học kỳ này.');
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể đổi tên chương.');
    } finally {
      setPublishing(false);
    }
  };

  const removeChapter = async (chapterName: string) => {
    if (!selectedClass) return;
    const resourceIds = new Set(reviewResources
      .filter((resource) => resource.subject === selectedSubject
         && resource.semester === semester
         && resource.chapter === chapterName)
      .map((resource) => resource.id));
    const firstConfirmation = window.confirm(
      `Xóa chương "${chapterName}" khỏi lớp ${selectedClass.code}, môn ${selectedSubject}, ${semester}? Toàn bộ bài giảng và tệp trong chương sẽ bị xóa.`,
    );
    if (!firstConfirmation) return;
    const secondConfirmation = window.confirm(
      `Xác nhận lần cuối: xóa vĩnh viễn chương "${chapterName}" cùng tất cả bài giảng và tệp của chương? Thao tác này không thể hoàn tác.`,
    );
    if (!secondConfirmation) return;
    setPublishing(true);
    setFeedback('');
    try {
      await deleteClassLearningResourceChapter(selectedClass.id, chapterName, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
      });
      setReviewResources((current) => current.filter((resource) =>
        !(resource.subject === selectedSubject
           && resource.semester === semester
           && resource.chapter === chapterName)));
      setRecentEntries((current) => current.filter((entry) => !resourceIds.has(entry.id)));
      setExpandedReviewChapters((current) => {
        const next = new Set(current);
        next.delete(chapterName);
        return next;
      });
      setSelectedReviewId(null);
      setEditingReview(false);
      setReplacementFile(null);
      setEditingChapterName(null);
      showToast(`Đã xóa chương "${chapterName}" cùng các bài giảng và tệp thuộc chương.`);
      setEditingLesson(null);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể xóa chương.');
    } finally {
      setPublishing(false);
    }
  };

  const saveLessonName = async (currentChapter: string, currentLesson: string) => {
    if (!selectedClass) return;
    const nextLesson = lessonNameDraft.trim();
    if (!nextLesson || nextLesson.length > 200) {
      setFeedback('Tên bài học phải có từ 1 đến 200 ký tự.');
      return;
    }
    if (nextLesson === currentLesson) {
      setEditingLesson(null);
      return;
    }
    const resourceIds = new Set(reviewResources
      .filter((resource) => resource.subject === selectedSubject
         && resource.semester === semester
         && resource.chapter === currentChapter
         && resource.lesson === currentLesson)
      .map((resource) => resource.id));
    setPublishing(true);
    setFeedback('');
    try {
      await renameClassLearningResourceLesson(selectedClass.id, currentChapter, currentLesson, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
        newLesson: nextLesson,
      });
      const resources = await listClassLearningResourceSummaries(selectedClass.id);
      setReviewResources(resources.filter((resource) => resource.subject === selectedSubject));
      setRecentEntries((current) => current.map((entry) => resourceIds.has(entry.id)
        ? { ...entry, lesson: nextLesson }
        : entry));
      setExpandedReviewLessons((current) => {
        const next = new Set(current);
        next.delete(`${currentChapter}:${currentLesson}`);
        next.add(`${currentChapter}:${nextLesson}`);
        return next;
      });
      setEditingLesson(null);
      showToast(`Đã đổi tên bài "${currentLesson}" thành "${nextLesson}".`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể đổi tên bài.');
    } finally {
      setPublishing(false);
    }
  };

  const removeLesson = async (chapterName: string, lessonName: string) => {
    if (!selectedClass) return;
    const resourceIds = new Set(reviewResources
      .filter((resource) => resource.subject === selectedSubject
         && resource.semester === semester
         && resource.chapter === chapterName
         && resource.lesson === lessonName)
      .map((resource) => resource.id));
    const confirmation = window.confirm(
      `Xóa bài "${lessonName}" trong chương "${chapterName}"? Toàn bộ bài giảng và tệp thuộc bài này sẽ bị xóa.`,
    );
    if (!confirmation) return;
    setPublishing(true);
    setFeedback('');
    try {
      await deleteClassLearningResourceLesson(selectedClass.id, chapterName, lessonName, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
      });
      setReviewResources((current) => current.filter((resource) =>
        !(resource.subject === selectedSubject
           && resource.semester === semester
           && resource.chapter === chapterName
           && resource.lesson === lessonName)));
      setRecentEntries((current) => current.filter((entry) => !resourceIds.has(entry.id)));
      setExpandedReviewLessons((current) => {
        const next = new Set(current);
        next.delete(`${chapterName}:${lessonName}`);
        return next;
      });
      if (reviewResources.some((resource) => resource.chapter === chapterName
         && resource.subject === selectedSubject
         && resource.semester === semester
         && resource.lesson === lessonName
         && resource.id === selectedReviewId)) {
        setSelectedReviewId(null);
        setEditingReview(false);
      }
      setEditingLesson(null);
      showToast(`Đã xóa bài "${lessonName}" cùng các bài giảng và tệp thuộc bài.`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể xóa bài.');
    } finally {
      setPublishing(false);
    }
  };

  const removeResource = async (resource: ClassLearningResource) => {
    if (!selectedClass) return;
    if (!window.confirm(`Xóa bài giảng "${resource.title}" và tệp đính kèm (nếu có)?`)) return;
    setPublishing(true);
    setFeedback('');
    try {
      await deleteClassLearningResource(selectedClass.id, resource.id, {
        academicYear: resource.academicYear,
        semester: resource.semester,
        subject: resource.subject,
      });
      setReviewResources((current) => current.filter((item) => item.id !== resource.id));
      setRecentEntries((current) => current.filter((entry) => entry.id !== resource.id));
      setSelectedReviewId(null);
      setEditingReview(false);
      setReplacementFile(null);
      showToast(`Đã xóa bài giảng "${resource.title}" và tệp đính kèm.`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể xóa bài giảng.');
    } finally {
      setPublishing(false);
    }
  };

  const startEditingAssignment = (assignment: ReviewAssignment) => {
    setSelectedReviewAssignmentId(assignment.id);
    setSelectedReviewId(null);
    setEditingReview(false);
    setReviewAssignmentDraft({
      title: assignment.title,
      chapter: assignment.chapter,
      lesson: assignment.lesson,
      period: assignment.period ?? '',
      description: assignment.description,
      dueAt: dateTimeLocalValue(assignment.dueAt),
    });
    setEditingReviewAssignment(true);
  };

  const saveReviewedAssignment = async () => {
    if (!selectedClass || !selectedReviewAssignment) return;
    if (!reviewAssignmentDraft.title.trim()
      || !reviewAssignmentDraft.dueAt
      || !Number.isFinite(new Date(reviewAssignmentDraft.dueAt).getTime())
      || reviewAssignmentDraft.description.length > 5000) {
      setFeedback('Tên, hạn nộp và mô tả bài tập cần hợp lệ.');
      return;
    }
    setPublishing(true);
    setFeedback('');
    try {
      await updateClassAssignment(selectedClass.id, selectedReviewAssignment.id, {
        title: reviewAssignmentDraft.title.trim(),
        description: reviewAssignmentDraft.description,
        chapter: reviewAssignmentDraft.chapter.trim(),
        lesson: reviewAssignmentDraft.lesson.trim(),
        period: reviewAssignmentDraft.period.trim() || null,
        dueAt: new Date(reviewAssignmentDraft.dueAt).toISOString(),
      });
      const assignments = await listClassAssignmentSummaries(
        selectedClass.id,
        selectedClass.academic_year,
        semester,
        selectedSubject,
      );
      setReviewAssignments(assignments);
      setReviewAssignmentDetail({
        id: selectedReviewAssignment.id,
        description: reviewAssignmentDraft.description,
      });
      setRecentEntries((current) => current.map((entry) => entry.id === selectedReviewAssignment.id
        ? {
          ...entry,
          title: reviewAssignmentDraft.title.trim(),
          chapter: reviewAssignmentDraft.chapter.trim(),
          lesson: reviewAssignmentDraft.lesson.trim(),
          period: reviewAssignmentDraft.period.trim() || null,
          note: reviewAssignmentDraft.description,
        }
        : entry));
      setEditingReviewAssignment(false);
      showToast('Đã cập nhật bài tập và nội dung học sinh sẽ nhìn thấy.');
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể cập nhật bài tập.');
    } finally {
      setPublishing(false);
    }
  };

  const removeReviewedAssignment = async (assignment: ClassAssignmentSummary) => {
    if (!selectedClass) return;
    const hasSubmissions = assignment.submittedCount > 0;
    const confirmation = window.confirm(
      `Xóa bài tập "${assignment.title}"?${hasSubmissions
        ? ' Tất cả bài làm, điểm, lời phê và tệp nộp của học sinh cũng sẽ bị xóa vĩnh viễn.'
        : ''}`,
    );
    if (!confirmation) return;
    setPublishing(true);
    setFeedback('');
    try {
      await deleteClassAssignment(selectedClass.id, assignment.id, {
        academicYear: assignment.academicYear,
        semester: assignment.semester,
        subject: assignment.subject,
      });
      setReviewAssignments((current) => current.filter((item) => item.id !== assignment.id));
      setRecentEntries((current) => current.filter((entry) => entry.id !== assignment.id));
      setSelectedReviewAssignmentId(null);
      setEditingReviewAssignment(false);
      showToast(`Đã xóa bài tập "${assignment.title}".`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể xóa bài tập.');
    } finally {
      setPublishing(false);
    }
  };

  const saveAssignmentChapterName = async (currentChapter: string) => {
    if (!selectedClass) return;
    const nextChapter = assignmentChapterDraft.trim();
    if (!nextChapter || nextChapter.length > 160) {
      setFeedback('Tên chương phải có từ 1 đến 160 ký tự.');
      return;
    }
    if (nextChapter === currentChapter) {
      setEditingAssignmentChapter(null);
      return;
    }
    const assignmentIds = new Set(visibleReviewAssignments
      .filter((assignment) => assignment.chapter === currentChapter)
      .map((assignment) => assignment.id));
    setPublishing(true);
    setFeedback('');
    try {
      await renameClassAssignmentChapter(selectedClass.id, currentChapter, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
        newChapter: nextChapter,
      });
      setReviewAssignments((current) => current.map((assignment) =>
        assignment.chapter === currentChapter
           && assignment.semester === semester
           && assignment.subject === selectedSubject
           && new Date(assignment.dueAt).getTime() > Date.now()
          ? { ...assignment, chapter: nextChapter }
          : assignment));
      setRecentEntries((current) => current.map((entry) => assignmentIds.has(entry.id)
        ? { ...entry, chapter: nextChapter }
        : entry));
      setExpandedReviewChapters((current) => {
        const next = new Set(current);
        next.delete(`preview-assignment:${currentChapter}`);
        next.add(`preview-assignment:${nextChapter}`);
        return next;
      });
      setEditingAssignmentChapter(null);
      showToast(`Đã đổi tên chương bài tập thành "${nextChapter}".`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể đổi tên chương bài tập.');
    } finally {
      setPublishing(false);
    }
  };

  const removeAssignmentChapter = async (chapterName: string) => {
    if (!selectedClass) return;
    const matchingAssignments = visibleReviewAssignments.filter((assignment) => assignment.chapter === chapterName);
    if (!window.confirm(
      `Xóa chương "${chapterName}" cùng ${matchingAssignments.length} bài tập đang hiển thị? Bài làm, điểm, lời phê và tệp nộp thuộc các bài này sẽ bị xóa vĩnh viễn.`,
    )) return;
    const assignmentIds = new Set(matchingAssignments.map((assignment) => assignment.id));
    setPublishing(true);
    setFeedback('');
    try {
      await deleteClassAssignmentChapter(selectedClass.id, chapterName, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
      });
      setReviewAssignments((current) => current.filter((assignment) => !assignmentIds.has(assignment.id)));
      setRecentEntries((current) => current.filter((entry) => !assignmentIds.has(entry.id)));
      if (selectedReviewAssignmentId  && assignmentIds.has(selectedReviewAssignmentId)) {
        setSelectedReviewAssignmentId(null);
        setEditingReviewAssignment(false);
      }
      setExpandedReviewChapters((current) => {
        const next = new Set(current);
        next.delete(`preview-assignment:${chapterName}`);
        return next;
      });
      setEditingAssignmentChapter(null);
      showToast(`Đã xóa chương "${chapterName}" và các bài tập đang còn hạn trong chương.`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể xóa chương bài tập.');
    } finally {
      setPublishing(false);
    }
  };

  const saveAssignmentLessonName = async (chapterName: string, currentLesson: string) => {
    if (!selectedClass) return;
    const nextLesson = assignmentLessonDraft.trim();
    if (!nextLesson || nextLesson.length > 200) {
      setFeedback('Tên bài học phải có từ 1 đến 200 ký tự.');
      return;
    }
    if (nextLesson === currentLesson) {
      setEditingAssignmentLesson(null);
      return;
    }
    const assignmentIds = new Set(visibleReviewAssignments
      .filter((assignment) => assignment.chapter === chapterName
         && normalizeAssignmentGroupLabel(assignment.lesson) === normalizeAssignmentGroupLabel(currentLesson))
      .map((assignment) => assignment.id));
    setPublishing(true);
    setFeedback('');
    try {
      await renameClassAssignmentLesson(selectedClass.id, chapterName, currentLesson, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
        newLesson: nextLesson,
      });
      setReviewAssignments((current) => current.map((assignment) =>
        assignment.chapter === chapterName
           && normalizeAssignmentGroupLabel(assignment.lesson) === normalizeAssignmentGroupLabel(currentLesson)
           && assignment.semester === semester
           && assignment.subject === selectedSubject
           && new Date(assignment.dueAt).getTime() > Date.now()
          ? { ...assignment, lesson: nextLesson }
          : assignment));
      setRecentEntries((current) => current.map((entry) => assignmentIds.has(entry.id)
        ? { ...entry, lesson: nextLesson }
        : entry));
      setExpandedReviewLessons((current) => {
        const next = new Set(current);
        next.delete(`preview-assignment:${chapterName}:${normalizeAssignmentGroupLabel(currentLesson)}`);
        next.add(`preview-assignment:${chapterName}:${normalizeAssignmentGroupLabel(nextLesson)}`);
        return next;
      });
      setEditingAssignmentLesson(null);
      showToast(`Đã đổi tên bài tập thành "${nextLesson}".`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể đổi tên bài tập.');
    } finally {
      setPublishing(false);
    }
  };

  const removeAssignmentLesson = async (chapterName: string, lessonName: string) => {
    if (!selectedClass) return;
    const matchingAssignments = visibleReviewAssignments.filter((assignment) =>
      assignment.chapter === chapterName
         && normalizeAssignmentGroupLabel(assignment.lesson) === normalizeAssignmentGroupLabel(lessonName));
    if (!window.confirm(
      `Xóa bài "${lessonName}" cùng ${matchingAssignments.length} bài tập đang hiển thị? Bài làm, điểm, lời phê và tệp nộp sẽ bị xóa vĩnh viễn.`,
    )) return;
    const assignmentIds = new Set(matchingAssignments.map((assignment) => assignment.id));
    setPublishing(true);
    setFeedback('');
    try {
      await deleteClassAssignmentLesson(selectedClass.id, chapterName, lessonName, {
        academicYear: selectedClass.academic_year,
        semester,
        subject: selectedSubject,
      });
      setReviewAssignments((current) => current.filter((assignment) => !assignmentIds.has(assignment.id)));
      setRecentEntries((current) => current.filter((entry) => !assignmentIds.has(entry.id)));
      if (selectedReviewAssignmentId  && assignmentIds.has(selectedReviewAssignmentId)) {
        setSelectedReviewAssignmentId(null);
        setEditingReviewAssignment(false);
      }
      setExpandedReviewLessons((current) => {
        const next = new Set(current);
        next.delete(`preview-assignment:${chapterName}:${normalizeAssignmentGroupLabel(lessonName)}`);
        return next;
      });
      setEditingAssignmentLesson(null);
      showToast(`Đã xóa bài "${lessonName}" và các bài tập đang còn hạn thuộc bài.`);
    } catch (requestError) {
      setFeedback(requestError instanceof Error ? requestError.message : 'Không thể xóa bài tập.');
    } finally {
      setPublishing(false);
    }
  };

  const renderTextbookVerification = (field: 'author' | 'publisher') => {
    const verified = isTextbookMetadataFieldVerified(textbookMetadata, field);
    const fieldLabel = field === 'author' ? 'tác giả / chủ biên' : 'nhà xuất bản';
    return (
      <button
        type="button"
        aria-pressed={verified}
        aria-label={`${verified ? 'Bỏ xác minh' : 'Xác minh'} ${fieldLabel}`}
        disabled={textbookAnalysisStatus !== 'ready' || !textbookMetadata[field].trim()}
        onClick={() => setTextbookMetadata((current) => (
          setTextbookMetadataFieldConfirmed(
            current,
            field,
            !isTextbookMetadataFieldVerified(current, field),
          )
        ))}
        className={`rounded-full px-2 py-0.5 text-[0.625rem] font-semibold disabled:cursor-not-allowed disabled:opacity-70 ${
          verified
            ? 'bg-emerald-50 text-emerald-700'
            : 'bg-slate-100 text-slate-500'
        }`}
      >
        {verified ? 'Đã xác minh' : 'Chưa xác minh'}
      </button>
    );
  };

  return (
    <section className="teacher-library flex min-h-0 flex-1 flex-col bg-sky-50/60 md:overflow-hidden">
      {feedback  && (
        <div role="status" className="mb-2 flex max-h-20 shrink-0 items-start justify-between gap-3 overflow-auto whitespace-pre-wrap rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-800">
          <span>{feedback}</span>
          <button onClick={() => setFeedback('')} aria-label="Đóng thông báo" className="shrink-0"><X className="h-4 w-4" /></button>
        </div>
      )}

      <div className="mb-3 flex shrink-0 gap-1 rounded-xl border border-blue-100 bg-white p-1 shadow-sm" role="tablist" aria-label="Quản lý bài giảng">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'create'}
          onClick={() => setActiveTab('create')}
          data-guide-target="teacher-lessons-create-tab"
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold ${activeTab === 'create' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-blue-50'}`}
        >
          <CloudUpload className="h-4 w-4" /> Đăng tài liệu / bài tập
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'review'}
          onClick={() => {
            setActiveTab('review');
            if (selectedClasses.length === 0  && classes[0]) {
              setSelectedClasses([classes[0].id]);
            }
          }}
          data-guide-target="teacher-lessons-review-tab"
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold ${activeTab === 'review' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-blue-50'}`}
        >
          <Eye className="h-4 w-4" /> Tài liệu của tôi
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sources'}
          onClick={() => setActiveTab('sources')}
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold ${activeTab === 'sources' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-blue-50'}`}
        >
          <BookOpen className="h-4 w-4" /> Nguồn chính thống
        </button>
      </div>

      {activeTab === 'sources'  && (
        <section className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-blue-100 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">Nguồn học liệu chính thống</h2>
          <p className="mt-1 text-sm leading-6 text-slate-600">
            Truy cập trực tiếp website của đơn vị cung cấp. EduFlow không tải, sao chép, nhúng hoặc lưu sách từ các nguồn này; quyền sử dụng phụ thuộc điều khoản của từng tài liệu.
          </p>
          <ul className="mt-4 divide-y divide-slate-100">
            {[
              {
                name: 'Hành trang số – NXBGDVN',
                description: 'Sách giáo khoa điện tử và học liệu số do Nhà xuất bản Giáo dục Việt Nam cung cấp.',
                kind: 'Sách giáo khoa điện tử, học liệu số',
                url: 'https://hanhtrangso.nxbgd.vn/sach-dien-tu/',
              },
              {
                name: 'Tập huấn – NXBGDVN',
                description: 'Thông tin và tài liệu tập huấn dành cho giáo viên từ Nhà xuất bản Giáo dục Việt Nam.',
                kind: 'Tài liệu tập huấn',
                url: 'https://taphuan.nxbgd.vn/',
              },
              {
                name: 'Cổng sách giáo khoa điện tử NXBGDVN',
                description: 'Cổng truy cập sách giáo khoa điện tử thuộc hệ thống NXBGDVN.',
                kind: 'Sách giáo khoa điện tử',
                url: 'https://truonghocsoquocgia.nxbgd.vn/',
              },
            ].map((source) => (
              <li key={source.url} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-slate-900">{source.name}</h3>
                  <p className="mt-1 text-sm text-slate-600">{source.description}</p>
                  <p className="mt-1 text-xs text-slate-500">Loại tài liệu: {source.kind}</p>
                </div>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                >
                  Truy cập nguồn
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">
            Chưa bổ sung đường dẫn danh mục SGK của cơ quan quản lý giáo dục vì chưa xác minh được URL chính thức và tính cập nhật trong phạm vi triển khai này.
          </p>
        </section>
      )}

      {activeTab === 'create'  && (
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-3 overflow-y-visible md:overflow-y-auto lg:grid-cols-[minmax(0,1fr)_260px] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
        <div className="order-last flex min-h-0 flex-col gap-3 lg:order-none lg:overflow-y-auto lg:pr-1">
          <section data-guide-target="teacher-lessons-editor" data-guide-large-target className="shrink-0 rounded-xl border border-blue-100 bg-white p-3 shadow-sm">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-blue-950">
              <CloudUpload className="h-5 w-5 text-blue-600" /> 1. Tạo nội dung
            </h2>
            {!isTextbookUpload  && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div data-guide-target="teacher-lessons-content-type" className="inline-flex h-10 shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Loại nội dung">
                <button type="button" onClick={() => setContentType('lesson')} aria-pressed={contentType === 'lesson'} className={`h-full rounded-md px-3 text-xs font-semibold transition-colors ${contentType === 'lesson' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-blue-50 hover:text-blue-700'}`}>Bài giảng</button>
                <button
                  type="button"
                  onClick={() => {
                    setContentType('assignment');
                    setSelectedClasses((current) => current.slice(0, 1));
                  }}
                  aria-pressed={contentType === 'assignment'}
                  className={`h-full rounded-md px-3 text-xs font-semibold transition-colors ${contentType === 'assignment' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-blue-50 hover:text-blue-700'}`}
                >
                  Bài tập
                </button>
              </div>
              <div data-guide-target="teacher-lessons-entry-mode" className="inline-flex h-10 shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-1" role="tablist" aria-label="Cách tạo tài liệu">
                <button
                  role="tab"
                  aria-selected={entryMode === 'write'}
                  onClick={() => {
                    setEntryMode('write');
                    setFiles([]);
                    setFilePreviewUrl('');
                    setResourceType('lesson');
                    setResourceTypeCustom('');
                    if (!titleEdited) setTitle(defaultLearningResourceTitle('lesson'));
                  }}
                  className={`inline-flex h-full items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${entryMode === 'write' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-blue-50 hover:text-blue-700'}`}
                >
                  <FileText className="h-3.5 w-3.5" /> Viết trực tiếp
                </button>
                <button
                  role="tab"
                  aria-selected={entryMode === 'upload'}
                  onClick={() => setEntryMode('upload')}
                  className={`inline-flex h-full items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${entryMode === 'upload' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-blue-50 hover:text-blue-700'}`}
                >
                  <Upload className="h-3.5 w-3.5" /> Tải tài liệu lên
                </button>
              </div>
            </div>
            )}
            {entryMode === 'write' ? (
              <div data-guide-target="teacher-lessons-content-input" className="space-y-2">
                <textarea
                  ref={documentContentTextareaRef}
                  hidden={hasComposedLessonContent || (Boolean(documentContent.trim())  && !editingDocumentContent)}
                  value={documentContent}
                  onChange={(event) => handleDocumentContentChange(event.target.value)}
                  onBlur={() => {
                    if (documentContent.trim()) setEditingDocumentContent(false);
                  }}
                  placeholder={contentType === 'assignment'
                    ? 'Nhập nội dung hoặc câu hỏi bài tập tại đây...'
                    : 'Nhập hoặc dán nội dung tài liệu tại đây...'}
                  rows={Math.min(30, Math.max(5, documentContent.split('\n').length))}
                  className="input-field min-h-28 resize-y text-sm"
                  aria-label={contentType === 'assignment' ? 'Nội dung bài tập' : 'Nội dung tài liệu'}
                />
                {(documentContent.trim() || initialEditorDocument)  && (
                  <section
                    aria-label="Xem trước công thức"
                    hidden={editingDocumentContent  && !initialEditorDocument}
                    className="rounded-lg border border-slate-200 bg-white"
                  >
                    <div className="border-b border-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500">
                      {initialEditorDocument
                        ? 'Bản xem trước nội dung đã lưu trong trình soạn thảo'
                        : 'Bản xem trước - Bấm vào nội dung để sửa LaTeX (Ctrl+Z để hoàn tác)'}
                    </div>
                    {initialEditorDocument
                      ? <RichLessonContent document={initialEditorDocument} className="max-h-72 overflow-y-auto px-3 py-2 text-sm" />
                      : (
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label="Bấm để sửa nội dung và công thức LaTeX"
                          onClick={() => setEditingDocumentContent(true)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setEditingDocumentContent(true);
                            }
                          }}
                          className="max-h-72 cursor-text overflow-y-auto px-3 py-2 text-sm leading-6 text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                        >
                          <MathText
                            text={documentContent}
                            variant={contentType === 'lesson' ? 'lesson' : 'default'}
                            enableGfm={contentType === 'lesson'}
                          />
                        </div>
                      )}
                  </section>
                )}
                {contentType === 'assignment'  && documentContent.trim()  && (
                  <section aria-live="polite" className={`rounded-lg border p-3 text-xs ${parsedAssignmentContent ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/70'}`}>
                    {parsedAssignmentContent ? (
                      <>
                        <p className="font-semibold text-emerald-800">
                          Nhận diện được {parsedAssignmentContent.questions.length} câu. Học sinh sẽ thấy từng câu riêng và có ô trả lời tương ứng.
                        </p>
                        <ol className="mt-2 max-h-36 list-decimal space-y-1 overflow-y-auto pl-5 text-slate-700">
                          {parsedAssignmentContent.questions.map((question, index) => (
                            <li key={`${question.number}-${index}`} className="truncate">{question.title}</li>
                          ))}
                        </ol>
                      </>
                    ) : (
                      <p className="text-amber-900">
                        Chưa nhận diện được câu riêng. Để tách tự động, bắt đầu mỗi câu ở một dòng mới theo dạng “Câu 1 - …”, “Câu 2 - …”. Nếu giữ cách viết hiện tại, học sinh sẽ nhận một đề và một ô trả lời chung.
                      </p>
                    )}
                  </section>
                )}
                {editorSaveError  && (
                  <p role="alert" className="text-xs text-rose-700">{editorSaveError}</p>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  {previousAssistantContent !== null  && (
                    <button
                      type="button"
                      onClick={() => {
                        setDocumentContent(previousAssistantContent);
                        setPreviousAssistantContent(null);
                        setEditingDocumentContent(false);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-amber-800 transition-colors hover:bg-amber-100"
                    >
                      <Undo2 className="h-3.5 w-3.5" /> Hoàn tác trình bày nâng cao
                    </button>
                  )}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => { void runDocumentAssistant(); }}
                      data-guide-target="teacher-lessons-advanced"
                      disabled={aiBusy || !documentContent.trim() || !rightsDraft.aiProcessingAllowed || contentType !== 'lesson'}
                      aria-label="Trình bày nâng cao toàn bộ nội dung bằng AI"
                      className="inline-flex items-center gap-1.5 rounded-md border border-blue-100 bg-blue-50/70 px-2.5 py-1.5 text-[0.6875rem] font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                      title="AI rà soát LaTeX, xuống dòng công thức và sửa lỗi rõ ràng"
                    >
                      <WandSparkles className="h-3.5 w-3.5" />
                      {aiBusy ? 'Đang xử lý...' : 'Trình bày nâng cao'}
                    </button>
                  </div>
                  {contentType === 'lesson'  && (
                    <button
                      type="button"
                      onClick={() => setEditorOpen(true)}
                      data-guide-target="teacher-lessons-rich-editor"
                      disabled={editorDraftLoading || publishing}
                      title="Mở môi trường soạn bài chuyên nghiệp"
                      aria-label="Mở môi trường soạn bài chuyên nghiệp"
                      className="ml-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-md transition hover:bg-blue-700 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Pencil className="h-5 w-5" />
                    </button>
                  )}
                  {contentType === 'assignment'  && (
                    <button
                      type="button"
                      onClick={() => onCreateStructuredAssignment({
                        title: title.trim(),
                        subject: selectedSubject,
                        grade: selectedClass?.grade ?? '',
                        topic: lesson.trim() || chapter.trim(),
                      })}
                      data-guide-target="teacher-lessons-assignment-editor"
                      title="Mở trình soạn bài tập theo câu hỏi"
                      aria-label="Mở trình soạn bài tập theo câu hỏi"
                      className="ml-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-md transition hover:bg-blue-700 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                    >
                      <Pencil className="h-5 w-5" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div
                  data-guide-target="teacher-lessons-content-input"
                  onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  className={`flex min-h-32 flex-col items-center justify-center rounded-lg border border-dashed px-4 py-3 text-center transition-colors ${dragging ? 'border-blue-500 bg-blue-50' : 'border-blue-300 bg-sky-50/70'}`}
                >
                  <CloudUpload className="h-8 w-8 text-blue-500" />
                  <p className="mt-1 text-xs font-semibold text-blue-950">Kéo và thả tệp vào đây</p>
                  <p className="text-[0.6875rem] text-slate-400">hoặc</p>
                  <button onClick={() => fileInputRef.current?.click()} className="mt-1 inline-flex items-center gap-2 rounded-md bg-blue-500 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-600">
                    <FolderOpen className="h-4 w-4" /> Chọn tệp từ máy tính
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={isTextbookUpload ? '.pdf,application/pdf' : acceptedTypes}
                    className="hidden"
                    onChange={onFileInput}
                  />
                  <p className="mt-2 text-[0.625rem] text-slate-500">
                    {isTextbookUpload
                      ? 'Tệp sách giáo khoa sẽ được chia sẻ cho các lớp đã chọn.'
                      : 'Tệp sẽ được lưu cùng bài giảng để học sinh trong lớp truy cập.'}
                  </p>
                  {!isTextbookUpload  && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('sources')}
                      className="mt-2 text-xs font-semibold text-blue-700 underline underline-offset-2"
                    >
                      Khám phá nguồn học liệu chính thống
                    </button>
                  )}
                </div>
                {files.length > 0  && (
                  <ul className="mt-2 space-y-1.5">
                    {files.map((file) => {
                      const { color, Icon } = fileKind(file.name);
                      return (
                        <li key={file.id} className="flex items-center gap-2 rounded-lg border border-slate-100 px-2.5 py-2">
                          <span className={`${color} rounded-md p-1.5 text-white`}><Icon className="h-4 w-4" /></span>
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-800">{file.name}<span className="ml-2 font-normal text-slate-400">{formatFileSize(file.size)}</span></span>
                          {file.file  && file.id === files[0]?.id  && filePreviewUrl  && (
                            <a
                              href={filePreviewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Mở ${file.name} trong tab mới`}
                              title="Mở file trong tab mới"
                              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-blue-200 px-2 py-1 text-[0.6875rem] font-semibold text-blue-700 hover:bg-blue-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Mở file
                            </a>
                          )}
                          <button
                            onClick={() => {
                              setFiles((current) => current.filter((item) => item.id !== file.id));
                              setFilePreviewUrl('');
                              setResourceType('lesson');
                              setResourceTypeCustom('');
                              if (!titleEdited) setTitle(defaultLearningResourceTitle('lesson'));
                            }}
                            aria-label={`Xóa ${file.name}`}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </section>

          {contentType === 'lesson'  && (
            <section data-guide-target="teacher-lessons-learning-type" className="shrink-0 rounded-xl border border-blue-100 bg-white p-3 shadow-sm">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-blue-950">
                <BookOpen className="h-5 w-5 text-blue-600" /> 2. Loại học liệu
              </h2>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Loại học liệu">
                {learningMaterialCategories.map((category) => (
                  <button
                    key={category.value}
                    type="button"
                    aria-pressed={learningMaterialType === category.value}
                    onClick={() => {
                      setLearningMaterialType(category.value);
                      if (category.value === 'textbook') setEntryMode('upload');
                    }}
                    className={`min-h-10 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      learningMaterialType === category.value
                        ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50'
                    }`}
                  >
                    {category.label}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section data-guide-target="teacher-lessons-metadata" className="shrink-0 rounded-xl border border-blue-100 bg-white p-2.5 shadow-sm">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-blue-950">
              {contentType === 'lesson'
                ? <SelectedResourceTypeIcon className={`h-5 w-5 ${getLearningResourceType(resourceType).color}`} />
                : <FileText className="h-5 w-5 text-blue-600" />}
              {contentType === 'lesson' ? '3. Thông tin tài liệu' : '3. Thông tin bài tập'}
            </h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {contentType === 'lesson'  && learningMaterialType !== 'textbook'  && (
                <label className="block text-[0.6875rem] font-semibold text-slate-600">
                  Loại tài liệu (tự nhận diện)
                  <select
                    value={resourceType}
                    disabled
                    aria-label="Loại tài liệu được nhận diện"
                    className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:bg-slate-100"
                  >
                    <option value="lesson">Bài giảng</option>
                    <option value="document">File bài giảng</option>
                    <option value="video">Video</option>
                    <option value="image">Ảnh</option>
                    <option value="custom">Khác</option>
                  </select>
                </label>
              )}
              {contentType === 'lesson'  && learningMaterialType === 'textbook'  && (
                <>
                  <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-2.5 text-xs leading-5 text-blue-950 sm:col-span-2">
                    <p className="font-semibold">Tệp sách giáo khoa <span className="text-rose-600">*</span></p>
                    <p>{files[0]?.name ? `Tệp đã chọn: ${files[0].name}` : 'Chưa chọn tệp. Hãy tải tệp lên tại mục 1. Tạo nội dung.'}</p>
                    {textbookAnalysisStatus === 'analyzing'  && (
                      <p role="status" className="mt-1">Đang phân tích metadata và các trang PDF liên quan...</p>
                    )}
                    {textbookAnalysisStatus === 'ready'  && (
                      <p role="status" className="mt-1">
                        Đã phân tích {textbookMetadata.pageCount ?? 0} trang.
                        {textbookMetadata.ocrPages.length > 0
                          ? ` OCR có chọn lọc đã chạy ở trang ${textbookMetadata.ocrPages.join(', ')}.`
                          : ' Không cần OCR.'}
                      </p>
                    )}
                    {textbookAnalysisStatus === 'error'  && (
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                        <p role="alert" className="text-rose-700">{textbookAnalysisError}</p>
                        {files[0]?.file  && (
                          <button
                            type="button"
                            onClick={() => setTextbookAnalysisRetryKey((current) => current + 1)}
                            className="rounded-md border border-rose-200 bg-white px-2 py-1 text-[0.625rem] font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            Thử lại phân tích
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <label className="block text-[0.6875rem] font-semibold text-slate-600">
                    Bộ sách
                    <select
                      aria-label="Bộ sách giáo khoa"
                      value={textbookMetadata.series}
                      onChange={(event) => setTextbookMetadata((current) => updateTextbookMetadataField(current, 'series', event.target.value))}
                      className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Chọn bộ sách</option>
                      {textbookSeries.map((series) => <option key={series} value={series}>{series}</option>)}
                    </select>
                  </label>
                  <label className="block text-[0.6875rem] font-semibold text-slate-600">
                    Môn học
                    <select
                      aria-label="Môn học sách giáo khoa"
                      value={textbookMetadata.subject}
                      onChange={(event) => {
                        const subject = event.target.value;
                        setTextbookMetadata((current) => updateTextbookMetadataField(current, 'subject', subject));
                      }}
                      className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Chọn môn học</option>
                      {textbookMetadata.subject  && !availableTextbookSubjects.includes(textbookMetadata.subject)  && (
                        <option value={textbookMetadata.subject}>{textbookMetadata.subject}</option>
                      )}
                      {availableTextbookSubjects.map((subject) => <option key={subject} value={subject}>{subject}</option>)}
                    </select>
                  </label>
                  <label className="block text-[0.6875rem] font-semibold text-slate-600">
                    Lớp
                    <input
                      aria-label="Lớp sách giáo khoa"
                      value={textbookMetadata.grade}
                      onChange={(event) => setTextbookMetadata((current) => updateTextbookMetadataField(current, 'grade', event.target.value))}
                      placeholder="Ví dụ: 6"
                      maxLength={40}
                      className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <label className="block text-[0.6875rem] font-semibold text-slate-600">
                    Tập (nếu có)
                    <select
                      aria-label="Tập sách giáo khoa"
                      value={textbookVolumeSelection(textbookMetadata.volume)}
                      onChange={(event) => setTextbookMetadata((current) => updateTextbookMetadataField(current, 'volume', event.target.value))}
                      className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Không áp dụng</option>
                      <option value="1">1</option>
                      <option value="2">2</option>
                    </select>
                  </label>
                  <label className="block text-[0.6875rem] font-semibold text-slate-600">
                    Tên sách
                    <input
                      aria-label="Tên sách giáo khoa"
                      value={textbookMetadata.title}
                      onChange={(event) => setTextbookMetadata((current) => updateTextbookMetadataField(current, 'title', event.target.value))}
                      placeholder="Nhập tên sách"
                      maxLength={200}
                      className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <div className="block text-[0.6875rem] font-semibold text-slate-600">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label htmlFor="textbook-author">Tác giả / Chủ biên</label>
                      {renderTextbookVerification('author')}
                    </div>
                    <input
                      id="textbook-author"
                      aria-label="Tác giả hoặc chủ biên sách giáo khoa"
                      value={textbookMetadata.author}
                      onChange={(event) => setTextbookMetadata((current) => updateTextbookMetadataField(current, 'author', event.target.value))}
                      placeholder="Chưa có thông tin nhận diện"
                      maxLength={200}
                      className="input-field h-9 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="block text-[0.6875rem] font-semibold text-slate-600">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label htmlFor="textbook-publisher">Nhà xuất bản</label>
                      {renderTextbookVerification('publisher')}
                    </div>
                    <input
                      id="textbook-publisher"
                      aria-label="Nhà xuất bản sách giáo khoa"
                      value={textbookMetadata.publisher}
                      onChange={(event) => setTextbookMetadata((current) => updateTextbookMetadataField(current, 'publisher', event.target.value))}
                      placeholder="Chưa có thông tin nhận diện"
                      maxLength={200}
                      className="input-field h-9 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <section
                    aria-label="Bằng chứng trích xuất metadata"
                    className="rounded-lg border border-slate-100 bg-slate-50 p-2"
                  >
                    <h3 className="text-[0.625rem] font-semibold text-slate-700">Bằng chứng theo trường</h3>
                    <dl className="mt-1 space-y-1 text-[0.625rem] leading-4 text-slate-500">
                      {([
                        ['series', 'Bộ sách'],
                        ['subject', 'Môn học'],
                        ['grade', 'Lớp'],
                        ['volume', 'Tập'],
                        ['title', 'Tên sách'],
                        ['author', 'Tác giả / Chủ biên'],
                        ['publisher', 'Nhà xuất bản'],
                      ] as const).map(([field, label]) => (
                        <div key={field}>
                          <dt className="font-semibold text-slate-600">{label}</dt>
                          <dd>{describeTextbookMetadataEvidence(textbookMetadata.evidence[field])}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                </>
              )}
              {!(contentType === 'lesson'  && learningMaterialType === 'textbook')  && <label className="block text-[0.6875rem] font-semibold text-slate-600">
                {contentType === 'lesson'
                  ? 'Tên tài liệu con (tùy chọn)'
                  : 'Tên bài tập'}
                {contentType === 'assignment'  && <span className="text-rose-500"> *</span>}
                <input
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    setTitleEdited(true);
                  }}
                  placeholder={contentType === 'lesson'
                    ? 'Ví dụ: Phiếu tổng hợp công thức'
                    : 'Nhập tên bài tập'}
                  maxLength={200}
                  className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
                />
              </label>}
              {contentType === 'assignment'  && (
                <label className="block text-[0.6875rem] font-semibold text-slate-600">Hạn nộp
                  <input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs" />
                </label>
              )}
              {!(contentType === 'lesson'  && learningMaterialType === 'textbook')  && <label className="block text-[0.6875rem] font-semibold text-slate-600">
                {contentType === 'lesson' ? 'Nội dung / Lời nhắn' : 'Lời nhắn bổ sung'}
                <span className="font-normal text-slate-800"> (tùy chọn)</span>
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={contentType === 'lesson' ? 'Lời nhắn cho học sinh...' : 'Lời nhắn riêng cho học sinh...'}
                  maxLength={500}
                  rows={1}
                  className="input-field mt-1 h-9 min-h-0 resize-y px-2.5 py-1.5 text-xs"
                />
              </label>}
              {contentType === 'lesson'  && learningMaterialType !== 'textbook'  && (
                <LearningResourceRightsFields
                  value={rightsDraft}
                  onChange={setRightsDraft}
                />
              )}
            </div>
          </section>

          {(contentType === 'assignment' || shouldShowLearningResourceChapterSection(learningMaterialType))  && (
          <section data-guide-target="teacher-lessons-chapter" className="shrink-0 rounded-xl border border-blue-100 bg-white p-3 shadow-sm">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-blue-950">
              <BookOpen className="h-5 w-5 text-blue-600" /> 4. Gắn chương - bài
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="block text-[0.6875rem] font-semibold text-slate-600">Chương
                {creatingChapter ? (
                  <span className="mt-1 flex gap-1">
                    <input
                      autoFocus
                      value={chapter}
                      onChange={(event) => setChapter(event.target.value)}
                      maxLength={160}
                      placeholder="Nhập tên chương mới"
                      className="input-field h-9 min-w-0 flex-1 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void confirmNewChapter()}
                      disabled={!chapter.trim() || !selectedClass || !selectedSubject || savingChapter}
                      className="shrink-0 rounded-md border border-blue-200 px-2 text-[0.625rem] font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {savingChapter ? 'Đang lưu...' : 'Xác nhận'}
                    </button>
                  </span>
                ) : (
                  <span className="mt-1 flex items-center gap-1">
                    <select
                      value={chapter}
                      onChange={(event) => setChapter(event.target.value)}
                      className="input-field h-9 min-w-0 flex-1 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Chọn chương</option>
                      {chapter  && !availableChapters.includes(chapter)  && <option value={chapter}>{chapter}</option>}
                      {availableChapters.map((item) => <option key={item} value={item}>{item}</option>)}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingChapter(true);
                        setChapter('');
                      }}
                      className="shrink-0 rounded-md border border-blue-200 px-2 py-2 text-[0.625rem] font-semibold text-blue-700 hover:bg-blue-50"
                    >
                      + Tạo chương mới
                    </button>
                  </span>
                )}
              </label>
              <label className="block text-[0.6875rem] font-semibold text-slate-600">
                Bài {contentType === 'lesson'  && <span className="font-normal text-slate-500">(không bắt buộc)</span>}
                <input
                  value={lesson}
                  onChange={(event) => setLesson(event.target.value)}
                  maxLength={200}
                  placeholder={contentType === 'lesson' ? 'Để trống để hiển thị trực tiếp trong chương' : 'Ví dụ: Bài 1 - ...'}
                  className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block text-[0.6875rem] font-semibold text-slate-600">Tiết (nếu có)
                <input value={period} onChange={(event) => setPeriod(event.target.value)} maxLength={80} placeholder="Nhập tiết (không bắt buộc)" className="input-field mt-1 h-9 px-2.5 py-1.5 text-xs" />
              </label>
            </div>
          </section>
          )}
          {feedback  && <p role="status" className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800">{feedback}</p>}
          <button
            onClick={sendFiles}
            disabled={publishing}
            data-guide-target="teacher-lessons-publish"
            className="inline-flex min-h-14 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-4 text-base font-bold text-white shadow-md transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:opacity-60"
          >
            <Send className="h-5 w-5" /> {publishing ? 'Đang đăng...' : isTextbookUpload ? 'Đăng sách giáo khoa' : contentType === 'lesson' ? 'Đăng bài giảng' : 'Giao bài tập'}
          </button>
        </div>

        <div className="order-first flex min-h-0 flex-col gap-3 lg:order-last lg:h-full lg:overflow-y-auto lg:pr-1">
          <section data-guide-target="teacher-lessons-classes" data-guide-large-target className="flex shrink-0 flex-col rounded-xl border border-blue-100 bg-white p-2.5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-blue-950">
                <BookOpen className="h-4 w-4 text-blue-600" /> Chọn lớp nhận
              </h2>
            </div>
            <label className="relative mt-1.5 block">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={classQuery} onChange={(event) => setClassQuery(event.target.value)} placeholder="Tìm lớp học..." className="h-8 w-full rounded-md border border-slate-200 pl-8 pr-2 text-xs outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-50" />
            </label>
            <div className="mt-1.5 max-h-36 min-h-0 space-y-1 overflow-y-auto">
              {loadingClasses ? <p className="py-4 text-center text-xs text-slate-500">Đang tải lớp...</p> : filteredClasses.map((classroom) => {
                const selected = selectedClasses.includes(classroom.id);
                return (
                  <button
                    key={classroom.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      if (contentType === 'assignment') {
                        setSelectedClasses([classroom.id]);
                        return;
                      }
                      setSelectedClasses((current) => toggleLearningResourceRecipient(current, classroom.id));
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1 text-left transition-colors ${selected ? 'border-blue-100 bg-blue-50/60' : 'border-slate-100 hover:bg-slate-50'}`}
                  >
                    <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${selected ? 'border-blue-500 bg-blue-500 text-white' : 'border-slate-300 bg-white'}`}>{selected  && <Check className="h-2.5 w-2.5" />}</span>
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800">{classroom.name || classroom.code}</span>
                  </button>
                );
              })}
              {!loadingClasses  && filteredClasses.length === 0  && <p className="py-5 text-center text-xs text-slate-400">Không tìm thấy lớp.</p>}
            </div>
            <p className="mt-1 text-[0.625rem] text-slate-500">
              {selectedClasses.length
                ? `Đã chọn ${selectedClasses.length} lớp nhận tài liệu.`
                : 'Chọn ít nhất một lớp nhận tài liệu.'}
            </p>
            {subjects.length > 1  && (
              <select
                aria-label="Chọn môn học được phân công"
                value={selectedSubject}
                onChange={(event) => setSelectedSubject(event.target.value)}
                className="input-field mt-2 h-9 !py-1 px-2 text-xs"
              >
                {subjects.map((item) => <option key={item}>{item}</option>)}
              </select>
            )}
            <label className="mt-2 block text-[0.625rem] font-semibold text-slate-600">Học kỳ
              <select value={semester} onChange={(event) => setSemester(event.target.value)} className="input-field mt-1 h-9 !py-1 px-2 text-xs">
                <option>Kỳ 1</option><option>Kỳ 2</option>
              </select>
            </label>
          </section>

          <section className="flex shrink-0 flex-col rounded-xl border border-blue-100 bg-white p-2.5 shadow-sm">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-blue-950"><Clock3 className="h-4 w-4 text-blue-600" /> Tài liệu mới đăng</h2>
              <span className="text-[0.625rem] font-medium text-blue-600">{loadingRecent ? 'Đang tải...' : 'Gần đây'}</span>
            </div>
            <div data-guide-target="teacher-lessons-list" className="max-h-[300px] divide-y divide-slate-100 overflow-y-auto">
              {recentEntries.map((entry) => {
                const resourceType = entry.kind === 'lesson'
                  ? getLearningResourceType(entry.resourceType ?? 'lesson')
                  : getLearningResourceType('document');
                const { color, Icon } = entry.kind === 'assignment'
                  ? fileKind('exercise.txt')
                  : { color: resourceType.badge, Icon: resourceType.Icon };
                return (
                  <article key={entry.id} className="flex items-center gap-1.5 py-2">
                    <span className={`${color} flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${entry.kind === 'assignment' ? 'text-white' : ''}`}>
                      <Icon className={`h-3.5 w-3.5 ${entry.kind === 'lesson' ? resourceType.color : ''}`} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[0.625rem] font-semibold leading-4 text-slate-800">{entry.title}</p>
                      <p className="truncate text-[0.5625rem] leading-3 text-slate-400">
                        {entry.kind === 'assignment'  && (!entry.chapter.trim() || !entry.lesson.trim())
                          ? 'Bài tập tự do'
                          : `${entry.kind === 'lesson'
                            ? (entry.resourceType === 'custom' ? entry.resourceTypeCustom || 'Khác' : resourceType.label)
                            : 'Bài tập'} - ${entry.chapter} - ${entry.lesson}${entry.period ? ` - ${entry.period}` : ''}`}
                      </p>
                      {entry.note  && <p className="truncate text-[0.5625rem] leading-3 text-slate-500">{entry.note}</p>}
                    </div>
                    <span className="max-w-16 truncate rounded-full bg-blue-50 px-1.5 py-0.5 text-[0.5625rem] font-medium text-blue-700">{entry.className}</span>
                  </article>
                );
              })}
              {!loadingRecent  && recentEntries.length === 0  && <p className="py-5 text-center text-xs text-slate-400">Chưa có nội dung đã đăng.</p>}
            </div>
          </section>
        </div>
      </div>
      )}

      {activeTab === 'review'  && (
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <header className="flex min-w-0 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 sm:px-4">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-slate-900" title={`${selectedSubject || 'Bài giảng'}${selectedClass ? ` - ${selectedClass.code}` : ''}`}>
                {selectedSubject || 'Bài giảng'}{selectedClass ? ` - ${selectedClass.code}` : ''}
              </p>
            </div>
            <div className="flex shrink-0 flex-nowrap items-center gap-1">
              <select
                aria-label="Lớp cần kiểm tra"
                value={selectedClass?.id ?? ''}
                onChange={(event) => {
                  setSelectedClasses(event.target.value ? [event.target.value] : []);
                  setSelectedReviewId(null);
                  setSelectedReviewAssignmentId(null);
                  setEditingReview(false);
                }}
                className="input-field min-h-9 w-20 px-2 text-xs"
              >
                {classes.map((classroom) => <option key={classroom.id} value={classroom.id}>{classroom.code}</option>)}
              </select>
              {subjects.length > 1  && (
                <select
                  aria-label="Môn học cần kiểm tra"
                  value={selectedSubject}
                  onChange={(event) => {
                    setSelectedSubject(event.target.value);
                    setSelectedReviewId(null);
                    setSelectedReviewAssignmentId(null);
                    setEditingReview(false);
                  }}
                  className="input-field min-h-9 w-24 px-2 text-xs"
                >
                  {subjects.map((item) => <option key={item}>{item}</option>)}
                </select>
              )}
              <select
                aria-label="Học kỳ cần kiểm tra"
                value={semester}
                onChange={(event) => {
                  setSemester(event.target.value);
                  setSelectedReviewId(null);
                  setSelectedReviewAssignmentId(null);
                  setEditingReview(false);
                }}
                className="input-field min-h-9 w-20 px-2 text-xs"
              >
                <option>Kỳ 1</option><option>Kỳ 2</option>
              </select>
            </div>
          </header>
          <div className="grid min-h-0 flex-1 lg:grid-cols-[360px_minmax(0,1fr)]">
            <aside data-guide-target="teacher-lessons-review-sidebar" data-guide-large-target className="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto border-b border-slate-200 bg-slate-50/70 p-4 lg:border-b-0 lg:border-r sm:p-5">
              <div className="mb-4 grid grid-cols-2 gap-2" role="tablist" aria-label="Nội dung học sinh">
                <button
                  type="button"
                  role="tab"
                  aria-selected={reviewPreviewTab === 'lesson'}
                  onClick={() => setReviewPreviewTab('lesson')}
                  className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold ${
                    reviewPreviewTab === 'lesson' ? 'bg-blue-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <BookOpen className="h-4 w-4" /> Bài giảng
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={reviewPreviewTab === 'assignment'}
                  onClick={() => setReviewPreviewTab('assignment')}
                  className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold ${
                    reviewPreviewTab === 'assignment' ? 'bg-rose-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Clock3 className="h-4 w-4" /> Bài tập
                  <span className={`rounded-full px-1.5 py-0.5 text-[0.6875rem] ${
                    reviewPreviewTab === 'assignment' ? 'bg-white/20' : 'bg-rose-50 text-rose-700'
                  }`}>{visibleReviewAssignments.length}</span>
                </button>
              </div>
              <p className="mb-3 text-xs text-slate-500">
                {reviewPreviewTab === 'lesson'
                  ? 'Nhấp đúp vào chương, bài hoặc tài liệu để sửa hoặc xóa.'
                  : 'Nhấp đúp vào chương, bài hoặc bài tập để sửa hoặc xóa.'}
              </p>
              {reviewPreviewTab === 'lesson'  && (loadingRecent ? <p className="py-3 text-sm text-slate-500">Đang tải bài giảng...</p> : reviewChapterGroups.length || textbookReviewResources.length ? (
                <nav aria-label="Danh sách bài giảng để xem trước" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 overflow-x-hidden">
                  {textbookReviewResources.map((resource) => (
                    <button
                      key={resource.id}
                      type="button"
                      data-guide-target="teacher-lessons-review-resource"
                      onClick={() => {
                        setSelectedReviewId(resource.id);
                        setSelectedReviewAssignmentId(null);
                        setEditingReview(false);
                      }}
                      onDoubleClick={(event) => {
                        event.preventDefault();
                        setSelectedReviewId(resource.id);
                        setSelectedReviewAssignmentId(null);
                        setEditingReview(true);
                      }}
                      className={`flex min-h-12 min-w-0 items-center gap-3 rounded-lg border px-3 py-2 text-left ${
                        selectedReviewResourceSummary?.id === resource.id
                          ? 'border-blue-300 bg-blue-50 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-blue-200 hover:bg-blue-50/60'
                      }`}
                    >
                      <BookOpen className="h-5 w-5 shrink-0 text-blue-600" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold" title={resource.title}>{resource.title}</span>
                        <span className="mt-0.5 block text-xs text-slate-500">Sách giáo khoa · PDF</span>
                      </span>
                    </button>
                  ))}
                  {reviewChapterGroups.map(({ chapter: chapterName, lessons }) => {
                    const chapterExpanded = expandedReviewChapters.has(chapterName);
                    return (
                      <section key={chapterName} className="group min-w-0 border-b border-slate-200/80 pb-1">
                        <div className="flex min-h-10 min-w-0 items-center gap-1">
                          {editingChapterName === chapterName ? (
                            <>
                              <input
                                autoFocus
                                value={chapterNameDraft}
                                onChange={(event) => setChapterNameDraft(event.target.value)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') void saveChapterName(chapterName);
                                  if (event.key === 'Escape') setEditingChapterName(null);
                                }}
                                maxLength={160}
                                aria-label={`Tên mới cho ${chapterName}`}
                                className="input-field min-h-9 min-w-0 flex-1 px-2 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => void saveChapterName(chapterName)}
                                disabled={publishing}
                                aria-label="Lưu tên chương"
                                className="rounded p-1.5 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                              >
                                <Save className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingChapterName(null)}
                                disabled={publishing}
                                aria-label="Hủy sửa tên chương"
                                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                              >
                                <X className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeChapter(chapterName)}
                                disabled={publishing}
                                aria-label="Xóa chương và nội dung bên trong"
                                title="Xóa chương và nội dung bên trong"
                                className="rounded p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              aria-expanded={chapterExpanded}
                              onClick={() => setExpandedReviewChapters((current) => {
                                const next = new Set(current);
                                if (next.has(chapterName)) next.delete(chapterName);
                                else next.add(chapterName);
                                return next;
                              })}
                              className="flex min-h-10 min-w-0 flex-1 items-center justify-between gap-2 overflow-hidden rounded-md px-2 py-2 text-left text-sm font-extrabold uppercase tracking-wide text-slate-800 hover:bg-white"
                            >
                              <span
                                className="min-w-0 flex-1 truncate"
                                title={`${chapterName} - Nhấp đúp để sửa hoặc xóa`}
                                onDoubleClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  setChapterNameDraft(chapterName);
                                  setEditingChapterName(chapterName);
                                }}
                              >
                                {chapterName}
                              </span>
                              {chapterExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                            </button>
                          )}
                        </div>
                        {chapterExpanded  && (
                          <div className="min-w-0 space-y-1 pl-3">
                            {lessons.map(({ lesson: lessonName, resources }) => {
                              const lessonKey = `${chapterName}:${lessonName}`;
                              const lessonExpanded = !lessonName || expandedReviewLessons.has(lessonKey);
                              return (
                                <section key={lessonKey} className="min-w-0">
                                  {lessonName  && (editingLesson?.chapter === chapterName  && editingLesson.lesson === lessonName ? (
                                    <div className="flex min-h-9 min-w-0 items-center gap-1">
                                      <input
                                        autoFocus
                                        value={lessonNameDraft}
                                        onChange={(event) => setLessonNameDraft(event.target.value)}
                                        onKeyDown={(event) => {
                                          if (event.key === 'Enter') void saveLessonName(chapterName, lessonName);
                                          if (event.key === 'Escape') setEditingLesson(null);
                                        }}
                                        maxLength={200}
                                        aria-label={`Tên mới cho ${lessonName}`}
                                        className="input-field min-h-8 min-w-0 flex-1 px-2 text-xs"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => void saveLessonName(chapterName, lessonName)}
                                        disabled={publishing}
                                        aria-label="Lưu tên bài"
                                        className="rounded p-1 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                                      >
                                        <Save className="h-4 w-4" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingLesson(null)}
                                        disabled={publishing}
                                        aria-label="Hủy sửa tên bài"
                                        className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                                      >
                                        <X className="h-4 w-4" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void removeLesson(chapterName, lessonName)}
                                        disabled={publishing}
                                        aria-label="Xóa bài cùng nội dung bên trong"
                                        title="Xóa bài cùng nội dung bên trong"
                                        className="rounded p-1 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      aria-expanded={lessonExpanded}
                                      onClick={() => setExpandedReviewLessons((current) => {
                                        const next = new Set(current);
                                        if (next.has(lessonKey)) next.delete(lessonKey);
                                        else next.add(lessonKey);
                                        return next;
                                      })}
                                      className="flex min-h-9 min-w-0 w-full items-center justify-between gap-2 overflow-hidden rounded-md px-2 py-1.5 text-left text-sm font-bold text-slate-700 hover:bg-white"
                                    >
                                      <span
                                        className="min-w-0 flex-1 truncate"
                                        title={`${lessonName} - Nhấp đúp để sửa hoặc xóa`}
                                        onDoubleClick={(event) => {
                                          event.preventDefault();
                                          event.stopPropagation();
                                          setLessonNameDraft(lessonName);
                                          setEditingLesson({ chapter: chapterName, lesson: lessonName });
                                        }}
                                      >
                                        {lessonName}
                                      </span>
                                      {lessonExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                                    </button>
                                  ))}
                                  {lessonExpanded  && (
                                    <ul className="min-w-0 space-y-1 overflow-x-hidden pb-1 pl-3">
                                      {resources.map((resource) => {
                                        const file = resource.files[0];
                                        const resourceType = getLearningResourceType(resource.resourceType);
                                        const ResourceIcon = resourceType.Icon;
                                        return (
                                          <li key={resource.id} className="min-w-0">
                                            <button
                                              type="button"
                                              data-guide-target="teacher-lessons-review-resource"
                                              onClick={() => {
                                                setSelectedReviewId(resource.id);
                                                setSelectedReviewAssignmentId(null);
                                                setEditingReview(false);
                                              }}
                                              onDoubleClick={(event) => {
                                                event.preventDefault();
                                                event.stopPropagation();
                                                setSelectedReviewId(resource.id);
                                                setSelectedReviewAssignmentId(null);
                                                setEditingReview(true);
                                              }}
                                              className={`flex min-h-10 min-w-0 w-full items-start gap-2 overflow-hidden rounded-md border-l-2 px-2 py-1.5 text-left text-xs ${
                                                selectedReviewResourceSummary?.id === resource.id
                                                  ? 'border-blue-600 bg-blue-50 text-blue-900'
                                                  : 'border-transparent text-slate-600 hover:bg-white'
                                              }`}
                                            >
                                              <ResourceIcon className={`mt-0.5 h-4 w-4 shrink-0 ${resourceType.color}`} />
                                              <span className="min-w-0 flex-1">
                                                <span className="block truncate font-semibold" title={resource.title}>{resource.title}</span>
                                                <span className={`mt-0.5 inline-flex rounded px-1.5 py-0.5 text-[0.625rem] font-medium ${resourceType.badge}`}>
                                                  {resource.resourceType === 'custom' ? resource.resourceTypeCustom : resourceType.label}
                                                </span>
                                                {file  && <span className="mt-0.5 block truncate text-[0.6875rem]" title={file.name}>{file.name}</span>}
                                                {resource.period  && <span className="mt-0.5 block truncate text-[0.6875rem] text-slate-500">{resource.period}</span>}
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
              ) : <p className="py-3 text-sm text-slate-500">{selectedClass ? 'Chưa có bài giảng trong học kỳ này.' : 'Chọn lớp để xem bài giảng.'}</p>)}
              {reviewPreviewTab === 'assignment'  && (loadingRecent ? (
                <p className="py-3 text-sm text-slate-500">Đang tải bài tập...</p>
              ) : reviewAssignmentGroups.length ? (
                <nav aria-label="Bài tập hiển thị cho học sinh" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 overflow-x-hidden">
                  {reviewAssignmentGroups.map(({ chapter: chapterName, lessons, isFree }) => {
                    const chapterKey = `preview-assignment:${chapterName}`;
                    const chapterExpanded = expandedReviewChapters.has(chapterKey);
                    return (
                      <section
                        key={chapterKey}
                        className={`min-w-0 rounded-lg border pb-1 ${
                          isFree ? 'mb-2 border-rose-200 bg-rose-50/70 px-1' : 'border-x-0 border-t-0 border-slate-200/80'
                        }`}
                      >
                        {editingAssignmentChapter === chapterName  && !isFree ? (
                          <div className="flex min-h-10 min-w-0 items-center gap-1">
                            <input
                              autoFocus
                              value={assignmentChapterDraft}
                              onChange={(event) => setAssignmentChapterDraft(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') void saveAssignmentChapterName(chapterName);
                                if (event.key === 'Escape') setEditingAssignmentChapter(null);
                              }}
                              maxLength={160}
                              aria-label={`Tên chương bài tập mới cho ${chapterName}`}
                              className="input-field min-h-9 min-w-0 flex-1 px-2 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => void saveAssignmentChapterName(chapterName)}
                              disabled={publishing}
                              aria-label="Lưu tên chương bài tập"
                              className="rounded p-1.5 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                            >
                              <Save className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAssignmentChapter(null)}
                              disabled={publishing}
                              aria-label="Hủy sửa chương bài tập"
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                            >
                              <X className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeAssignmentChapter(chapterName)}
                              disabled={publishing}
                              aria-label="Xóa chương bài tập cùng các bài tập"
                              className="rounded p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-expanded={chapterExpanded}
                            onClick={() => setExpandedReviewChapters((current) => {
                              const next = new Set(current);
                              if (next.has(chapterKey)) next.delete(chapterKey);
                              else next.add(chapterKey);
                              return next;
                            })}
                            className={`flex min-h-10 min-w-0 w-full items-center justify-between gap-2 overflow-hidden rounded-md px-2 py-2 text-left text-xs font-extrabold uppercase tracking-wide ${
                              isFree ? 'text-rose-800 hover:bg-rose-100' : 'text-slate-800 hover:bg-white'
                            }`}
                          >
                            <span
                              className="min-w-0 flex-1 truncate"
                              title={isFree ? chapterName : `${chapterName} - Nhấp đúp để sửa hoặc xóa`}
                              onDoubleClick={isFree ? undefined : (event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                setAssignmentChapterDraft(chapterName);
                                setEditingAssignmentChapter(chapterName);
                              }}
                            >
                              {chapterName}
                            </span>
                            {chapterExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                          </button>
                        )}
                        {chapterExpanded  && (
                          <div className="min-w-0 space-y-1 pl-3">
                            {lessons.map(({ lesson: lessonName, assignments: lessonAssignments }) => {
                              const lessonKey = `${chapterKey}:${normalizeAssignmentGroupLabel(lessonName)}`;
                              const lessonExpanded = expandedReviewLessons.has(lessonKey);
                              return (
                                <section key={lessonKey} className="min-w-0">
                                  {!isFree  && (editingAssignmentLesson?.chapter === chapterName
                                     && editingAssignmentLesson.lesson === lessonName ? (
                                      <div className="flex min-h-8 min-w-0 items-center gap-1">
                                        <input
                                          autoFocus
                                          value={assignmentLessonDraft}
                                          onChange={(event) => setAssignmentLessonDraft(event.target.value)}
                                          onKeyDown={(event) => {
                                            if (event.key === 'Enter') void saveAssignmentLessonName(chapterName, lessonName);
                                            if (event.key === 'Escape') setEditingAssignmentLesson(null);
                                          }}
                                          maxLength={200}
                                          aria-label={`Tên bài tập mới cho ${lessonName}`}
                                          className="input-field min-h-8 min-w-0 flex-1 px-2 text-xs"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => void saveAssignmentLessonName(chapterName, lessonName)}
                                          disabled={publishing}
                                          aria-label="Lưu tên bài tập"
                                          className="rounded p-1 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                                        >
                                          <Save className="h-4 w-4" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingAssignmentLesson(null)}
                                          disabled={publishing}
                                          aria-label="Hủy sửa tên bài tập"
                                          className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                                        >
                                          <X className="h-4 w-4" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void removeAssignmentLesson(chapterName, lessonName)}
                                          disabled={publishing}
                                          aria-label="Xóa bài cùng các bài tập"
                                          className="rounded p-1 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                        >
                                          <Trash2 className="h-4 w-4" />
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        aria-expanded={lessonExpanded}
                                        onClick={() => setExpandedReviewLessons((current) => {
                                          const next = new Set(current);
                                          if (next.has(lessonKey)) next.delete(lessonKey);
                                          else next.add(lessonKey);
                                          return next;
                                        })}
                                        className="flex min-h-8 min-w-0 w-full items-center justify-between gap-2 overflow-hidden rounded-md px-2 py-1.5 text-left text-xs font-bold text-slate-700 hover:bg-white"
                                      >
                                        <span
                                          className="min-w-0 flex-1 truncate"
                                          title={`${lessonName} - Nhấp đúp để sửa hoặc xóa`}
                                          onDoubleClick={(event) => {
                                            event.preventDefault();
                                            event.stopPropagation();
                                            setAssignmentLessonDraft(lessonName);
                                            setEditingAssignmentLesson({ chapter: chapterName, lesson: lessonName });
                                          }}
                                        >
                                          {lessonName}
                                        </span>
                                        {lessonExpanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                                      </button>
                                    ))}
                                  {(isFree || lessonExpanded)  && (
                                    <ul className="min-w-0 space-y-1 overflow-x-hidden pb-1 pl-3">
                                      {lessonAssignments.map((assignment) => (
                                        <li key={assignment.id} className="min-w-0">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setSelectedReviewAssignmentId(assignment.id);
                                              setPendingReviewAssignmentEditId(null);
                                              setSelectedReviewId(null);
                                              setEditingReview(false);
                                              setEditingReviewAssignment(false);
                                              setReviewPreviewTab('assignment');
                                            }}
                                            onDoubleClick={(event) => {
                                              event.preventDefault();
                                              event.stopPropagation();
                                              setSelectedReviewAssignmentId(assignment.id);
                                              setSelectedReviewId(null);
                                              setEditingReview(false);
                                              setReviewPreviewTab('assignment');
                                              setPendingReviewAssignmentEditId(assignment.id);
                                            }}
                                            className={`flex min-h-9 min-w-0 w-full items-start gap-2 overflow-hidden rounded-md border-l-2 px-2 py-1.5 text-left text-xs ${
                                              selectedReviewAssignmentSummary?.id === assignment.id
                                                ? 'border-rose-500 bg-rose-50 text-rose-900'
                                                : 'border-transparent text-slate-600 hover:bg-white'
                                            }`}
                                          >
                                            <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                                            <span className="min-w-0 flex-1 truncate font-semibold" title={`${assignment.title} - Nhấp đúp để sửa hoặc xóa`}>{assignment.title}</span>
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
              ) : <p className="py-3 text-sm text-slate-500">{selectedClass ? 'Không có bài tập còn hạn trong học kỳ này.' : 'Chọn lớp để xem bài tập.'}</p>)}
            </aside>
            <article data-guide-target="teacher-lessons-preview" data-guide-large-target className="min-h-0 overflow-y-auto p-5 sm:p-8">
              {reviewPreviewTab === 'assignment'  && selectedReviewAssignmentSummary
                 && (reviewAssignmentLoading || reviewAssignmentError) ? (
                <div role={reviewAssignmentError ? 'alert' : 'status'} className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                  {reviewAssignmentError || 'Đang tải nội dung bài tập...'}
                </div>
              ) : reviewPreviewTab === 'assignment'  && selectedReviewAssignment ? (
                <div className="mx-auto max-w-4xl">
                  {editingReviewAssignment ? (
                    <div className="space-y-4">
                      <h1 className="text-xl font-bold text-slate-900">Chỉnh sửa bài tập</h1>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {([
                          ['title', 'Tên bài tập', 200],
                          ['chapter', 'Chương', 160],
                          ['lesson', 'Bài', 200],
                          ['period', 'Tiết (nếu có)', 80],
                        ] as const).map(([field, label, maxLength]) => (
                          <label key={field} className="block text-sm font-semibold text-slate-700">
                            {label}
                            <input
                              value={reviewAssignmentDraft[field]}
                              onChange={(event) => setReviewAssignmentDraft((current) => ({
                                ...current,
                                [field]: event.target.value,
                              }))}
                              maxLength={maxLength}
                              className="input-field mt-1 min-h-10 px-3 text-sm"
                            />
                          </label>
                        ))}
                        <label className="block text-sm font-semibold text-slate-700">
                          Hạn nộp
                          <input
                            type="datetime-local"
                            value={reviewAssignmentDraft.dueAt}
                            onChange={(event) => setReviewAssignmentDraft((current) => ({
                              ...current,
                              dueAt: event.target.value,
                            }))}
                            className="input-field mt-1 min-h-10 px-3 text-sm"
                          />
                        </label>
                      </div>
                      <label className="block text-sm font-semibold text-slate-700">
                        Nội dung hiển thị cho học sinh
                        <textarea
                          value={reviewAssignmentDraft.description}
                          onChange={(event) => setReviewAssignmentDraft((current) => ({
                            ...current,
                            description: event.target.value,
                          }))}
                          maxLength={5000}
                          rows={14}
                          className="input-field mt-1 min-h-64 w-full resize-y whitespace-pre-wrap p-3 text-sm leading-6"
                        />
                      </label>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void removeReviewedAssignment(selectedReviewAssignment)}
                          disabled={publishing}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-200 px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                        >
                          <Trash2 className="h-4 w-4" /> Xóa bài tập
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingReviewAssignment(false)}
                          disabled={publishing}
                          className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveReviewedAssignment()}
                          disabled={publishing}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                          <Save className="h-4 w-4" /> {publishing ? 'Đang lưu...' : 'Lưu thay đổi'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-rose-700">
                            {selectedReviewAssignment.chapter.trim()  && selectedReviewAssignment.lesson.trim()
                              ? `${selectedReviewAssignment.chapter} - ${selectedReviewAssignment.lesson}`
                              : 'Bài tập tự do'}
                          </p>
                          <h1 className="mt-2 break-words text-2xl font-bold text-slate-950">{selectedReviewAssignment.title}</h1>
                          <p className="mt-3 flex items-center gap-2 text-sm text-slate-500">
                            <Clock3 className="h-4 w-4" /> Hạn nộp: {new Date(selectedReviewAssignment.dueAt).toLocaleString('vi-VN')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => startEditingAssignment(selectedReviewAssignment)}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          <Edit3 className="h-4 w-4" /> Chỉnh sửa
                        </button>
                      </div>
                      <MathText
                        text={selectedReviewAssignment.description}
                        className="mt-6 whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-base leading-7 text-slate-700"
                      />
                    </>
                  )}
                </div>
              ) : reviewPreviewTab === 'lesson'  && selectedReviewResourceSummary
                 && (reviewResourceLoading || reviewResourceError) ? (
                <div role={reviewResourceError ? 'alert' : 'status'} className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                  {reviewResourceError || 'Đang tải nội dung bài giảng...'}
                </div>
              ) : reviewPreviewTab === 'lesson'  && selectedReviewResource ? (
                <>
                  {(!isSelectedReviewTextbook || editingReview)  && (
                    <div className={`flex flex-wrap items-start justify-between gap-3 ${isSelectedReviewTextbook ? 'mb-2' : 'mb-5'}`}>
                      {!isSelectedReviewTextbook  && (
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-blue-700">
                            {selectedReviewResource.subject} - {selectedClass?.code} - Học kỳ {selectedReviewResource.semester.replace('Kỳ ', '')}
                          </p>
                          <p className="mt-2 text-sm font-medium text-slate-600">
                            {selectedReviewResource.chapter} - {selectedReviewResource.lesson}{selectedReviewResource.period ? ` - ${selectedReviewResource.period}` : ''}
                          </p>
                          <h1 className="mt-2 break-words text-2xl font-bold text-slate-950">{selectedReviewResource.title}</h1>
                        </div>
                      )}
                    {!editingReview ? (
                      !isSelectedReviewTextbook  && (
                        <button
                          type="button"
                          onClick={() => setEditingReview(true)}
                          data-guide-target="teacher-lessons-review-edit"
                          className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          <Edit3 className="h-4 w-4" /> Chỉnh sửa
                        </button>
                      )
                    ) : (
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          onClick={() => void removeResource(selectedReviewResource)}
                          disabled={publishing}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-200 px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                        >
                          <Trash2 className="h-4 w-4" /> Xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReviewDraft({
                              title: selectedReviewResource.title,
                              chapter: selectedReviewResource.chapter,
                              lesson: selectedReviewResource.lesson,
                              period: selectedReviewResource.period ?? '',
                              content: selectedReviewResource.content,
                              note: selectedReviewResource.note,
                              fileName: selectedReviewResource.files[0]?.name ?? '',
                              sourceType: selectedReviewResource.sourceType,
                              author: selectedReviewResource.author,
                              sourceUrl: selectedReviewResource.sourceUrl,
                              licenseType: selectedReviewResource.licenseType,
                              copyrightStatus: selectedReviewResource.copyrightStatus,
                              accessScope: selectedReviewResource.accessScope,
                              aiProcessingAllowed: selectedReviewResource.aiProcessingAllowed,
                              rightsNotes: selectedReviewResource.rightsNotes,
                            });
                            setReplacementFile(null);
                            setReviewEditorDocument(selectedReviewResource.editorDocument);
                            reviewEditorDocumentRef.current = selectedReviewResource.editorDocument;
                            setReviewEditorOpen(false);
                            setReviewEditorSaveState('saved');
                            setReviewEditorSaveError('');
                            setEditingReview(false);
                          }}
                          disabled={publishing}
                          className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveReviewedLesson()}
                          data-guide-target="teacher-lessons-review-publish"
                          disabled={publishing}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                          <Save className="h-4 w-4" /> {publishing ? 'Đang đăng lại...' : 'Đăng lại'}
                        </button>
                      </div>
                    )}
                    </div>
                  )}

                  {!editingReview  && (
                    <section className="mb-5 rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold text-slate-900">Lịch sử nội dung bài giảng</h2>
                        {contentVersionsLoading  && <span className="text-xs text-slate-500">Đang tải...</span>}
                      </div>
                      {contentVersionsError ? (
                        <p role="alert" className="mt-3 text-sm text-rose-700">{contentVersionsError}</p>
                      ) : contentVersions.length === 0 ? (
                        <p className="mt-3 text-sm text-slate-500">
                          {contentVersionsLoading ? '' : 'Chưa có phiên bản nội dung có thể khôi phục.'}
                        </p>
                      ) : (
                        <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-100">
                          {contentVersions.map((version) => (
                            <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-slate-800">
                                  Phiên bản {version.versionNo}{version.isCurrent ? ' — Hiện tại' : ''} · {version.title}
                                </p>
                                <p className="mt-1 text-xs text-slate-500">
                                  {new Date(version.createdAt).toLocaleString('vi-VN')} · {provenanceChangeKindLabel(version.changeKind)}
                                  {version.fileName ? ` · Tệp: ${version.fileName}` : ' · Không có tệp'}
                                </p>
                              </div>
                              <div className="flex shrink-0 flex-wrap items-center gap-2">
                                {version.fileId  && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        const blob = await downloadClassLearningResourceFile(
                                          selectedReviewResource.id,
                                          version.fileId!,
                                        );
                                        const url = URL.createObjectURL(blob);
                                        const link = document.createElement('a');
                                        link.href = url;
                                        link.download = version.fileName || `tai-lieu-phien-ban-${version.versionNo}`;
                                        document.body.appendChild(link);
                                        link.click();
                                        link.remove();
                                        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                                      } catch (downloadError) {
                                        setFeedback(downloadError instanceof Error
                                          ? downloadError.message
                                          : 'Không thể tải phiên bản tệp.');
                                      }
                                    }}
                                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    <Download className="h-3.5 w-3.5" /> Tải tệp
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={restoringContentVersionId !== null}
                                  onClick={async () => {
                                    if (!selectedClass || !window.confirm(`Khôi phục nội dung và tệp phiên bản ${version.versionNo}? Phiên bản hiện tại sẽ được lưu thành phiên bản mới.`)) {
                                      return;
                                    }
                                    setRestoringContentVersionId(version.id);
                                    setContentVersionsError('');
                                    try {
                                      await restoreClassLearningResourceContentVersion(
                                        selectedClass.id,
                                        selectedReviewResource.id,
                                        version.id,
                                      );
                                      const [resource, summaries, contentHistory] = await Promise.all([
                                        getClassLearningResource(selectedClass.id, selectedReviewResource.id),
                                        listClassLearningResourceSummaries(selectedClass.id),
                                        listClassLearningResourceContentVersions(selectedClass.id, selectedReviewResource.id),
                                      ]);
                                      setReviewResourceDetail(resource);
                                      setReviewResources(summaries.filter((item) => item.subject === selectedSubject));
                                      setContentVersions(contentHistory);
                                      showToast('Đã khôi phục nội dung và tệp bài giảng.');
                                    } catch (restoreError) {
                                      setContentVersionsError(
                                        restoreError instanceof Error
                                          ? restoreError.message
                                          : 'Không thể khôi phục phiên bản nội dung.',
                                      );
                                    } finally {
                                      setRestoringContentVersionId(null);
                                    }
                                  }}
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                                >
                                  <Undo2 className="h-3.5 w-3.5" />
                                  {restoringContentVersionId === version.id ? 'Đang khôi phục...' : 'Khôi phục'}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {selectedReviewResource.textbookMetadata  && (
                    <section className="mb-5 rounded-xl border border-blue-100 bg-blue-50/50 p-4">
                      <h2 className="text-sm font-semibold text-blue-950">Thông tin sách giáo khoa đã lưu</h2>
                      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                        {([
                          ['series', 'Bộ sách'],
                          ['subject', 'Môn học'],
                          ['grade', 'Lớp'],
                          ['volume', 'Tập'],
                          ['title', 'Tên sách'],
                          ['author', 'Tác giả / Chủ biên'],
                          ['publisher', 'Nhà xuất bản'],
                        ] as const).map(([field, label]) => {
                          const evidence = selectedReviewResource.textbookMetadata?.metadata.fields[field];
                          const requiresVerification = field === 'author' || field === 'publisher';
                          const verified = evidence?.confirmed ?? false;
                          return (
                            <div key={field}>
                              <dt className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                                <span>{label}</span>
                                {requiresVerification  && (
                                  <span className={`rounded-full px-2 py-0.5 text-[0.625rem] font-semibold ${
                                    verified ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                                  }`}>
                                    {verified ? 'Đã xác minh' : 'Chưa xác minh'}
                                  </span>
                                )}
                              </dt>
                              <dd className="mt-0.5 text-sm font-semibold text-slate-800">
                                {evidence?.finalValue || 'Chưa tìm thấy thông tin'}
                              </dd>
                              {evidence  && (
                                <dd className="mt-1 text-[0.625rem] leading-4 text-slate-500">
                                  {describeTextbookMetadataEvidence(evidence)}
                                </dd>
                              )}
                            </div>
                          );
                        })}
                      </dl>
                    </section>
                  )}

                  {editingReview ? (
                    <div className="space-y-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        {([
                          ['title', 'Tên bài giảng'],
                          ['chapter', 'Chương'],
                          ['lesson', 'Bài'],
                          ['period', 'Tiết (nếu có)'],
                        ] as const).map(([field, label]) => (
                          <label key={field} className="block text-sm font-semibold text-slate-700">{label}
                            <input
                              value={reviewDraft[field]}
                              onChange={(event) => setReviewDraft((current) => ({ ...current, [field]: event.target.value }))}
                              maxLength={field === 'title' ? 200 : field === 'chapter' ? 160 : field === 'lesson' ? 200 : 80}
                              className="input-field mt-1 min-h-10 px-3 text-sm"
                            />
                          </label>
                        ))}
                      </div>
                      {selectedReviewResource.files[0]  && (
                        <label className="block text-sm font-semibold text-slate-700">Tên tệp hiển thị
                          <input
                            value={reviewDraft.fileName}
                            onChange={(event) => setReviewDraft((current) => ({ ...current, fileName: event.target.value }))}
                            maxLength={255}
                            className="input-field mt-1 min-h-10 px-3 text-sm"
                          />
                          <span className="mt-1 block text-xs font-normal text-slate-500">Có thể sửa tên tệp nếu ký tự tiếng Việt hiển thị sai.</span>
                        </label>
                      )}
                      <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <h2 className="text-sm font-semibold text-slate-800">Tệp đính kèm</h2>
                        {replacementFileUrl  && replacementFile?.type.startsWith('image/')  && (
                          <img src={replacementFileUrl} alt="Xem trước ảnh thay thế" className="mt-3 max-h-64 max-w-full rounded-lg object-contain" />
                        )}
                        {!replacementFile  && reviewFileUrl  && selectedReviewResource.files[0]?.mediaType.startsWith('image/')  && (
                          <img src={reviewFileUrl} alt={selectedReviewResource.title} className="mt-3 max-h-64 max-w-full rounded-lg object-contain" />
                        )}
                        {!replacementFile  && reviewFileUrl  && selectedReviewResource.files[0]?.mediaType === 'video/mp4'  && (
                          <video controls src={reviewFileUrl} className="mt-3 max-h-64 max-w-full rounded-lg" />
                        )}
                        <input
                          ref={reviewFileInputRef}
                          type="file"
                          accept={acceptedTypes}
                          className="hidden"
                          onChange={(event) => {
                            const selected = event.target.files?.[0];
                            event.target.value = '';
                            if (!selected) return;
                            const extension = selected.name.split('.').pop()?.toLowerCase() ?? '';
                            if (selected.size > maxFileSize || !acceptedExtensions.has(extension)) {
                              setFeedback('Tệp không đúng định dạng hỗ trợ hoặc vượt quá giới hạn 50 MB.');
                              return;
                            }
                            setFeedback('');
                            setReplacementFile(selected);
                            if (selectedReviewResource.files.length) {
                              setReviewDraft((current) => ({ ...current, fileName: selected.name }));
                            }
                          }}
                        />
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => reviewFileInputRef.current?.click()}
                            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                          >
                            <Upload className="h-4 w-4" /> {replacementFile ? 'Chọn tệp khác' : selectedReviewResource.files.length ? 'Thay tệp đính kèm' : 'Đính kèm tệp'}
                          </button>
                          <span className="min-w-0 break-all text-xs text-slate-600">
                            {replacementFile?.name ?? selectedReviewResource.files[0]?.name ?? 'Chưa có tệp đính kèm'}
                          </span>
                          {replacementFile  && (
                            <button type="button" onClick={() => setReplacementFile(null)} className="text-xs font-semibold text-rose-600 hover:underline">
                              Bỏ thay thế
                            </button>
                          )}
                        </div>
                        {replacementFile  && !replacementFile.type.startsWith('image/')  && (
                          <p className="mt-2 text-xs text-slate-500">Tệp mới sẽ thay tệp hiện tại khi nhấn “Đăng lại”.</p>
                        )}
                      </section>
                      <label className="block text-sm font-semibold text-slate-700">Lời nhắn cho học sinh
                        <textarea
                          value={reviewDraft.note}
                          onChange={(event) => setReviewDraft((current) => ({ ...current, note: event.target.value }))}
                          maxLength={500}
                          rows={2}
                          className="input-field mt-1 resize-y text-sm"
                        />
                      </label>
                      {selectedReviewResource.editorDocument ? (
                        <section className="rounded-xl border border-slate-200 bg-white p-4">
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-700">Nội dung có định dạng</p>
                            <button
                              type="button"
                              onClick={() => {
                                reviewEditorDocumentRef.current = reviewEditorDocument ?? selectedReviewResource.editorDocument;
                                setReviewEditorOpen(true);
                              }}
                              data-guide-target="teacher-lessons-edit"
                              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                            >
                              <Pencil className="h-4 w-4" /> Sửa nội dung
                            </button>
                          </div>
                          <RichLessonContent document={reviewEditorDocument ?? selectedReviewResource.editorDocument} />
                          <p className="mt-3 text-xs text-slate-500">Chỉnh sửa trong trình soạn thảo rồi nhấn “Đăng lại” để lưu và gửi bản mới cho học sinh.</p>
                        </section>
                      ) : (
                        <section className="rounded-xl border border-slate-200 bg-white p-4">
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-700">Nội dung bài giảng</p>
                            <button
                              type="button"
                              onClick={() => {
                                reviewEditorDocumentRef.current = reviewEditorDocument;
                                setReviewEditorOpen(true);
                              }}
                              data-guide-target="teacher-lessons-edit"
                              className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                            >
                              <Pencil className="h-4 w-4" /> Sửa nội dung
                            </button>
                          </div>
                          <MathText text={reviewDraft.content || 'Chưa có nội dung dạng văn bản.'} className="whitespace-pre-wrap text-sm leading-6 text-slate-700" variant="lesson" enableGfm />
                          <p className="mt-3 text-xs text-slate-500">Chỉnh sửa trong trình soạn thảo rồi nhấn “Đăng lại” để gửi bản mới cho học sinh.</p>
                        </section>
                      )}
                      <p className="text-xs text-slate-500">Tệp hiện tại được giữ nguyên nếu không chọn tệp thay thế. Nhấn “Đăng lại” để học sinh thấy bản cập nhật.</p>
                    </div>
                  ) : (
                    <>
                      {selectedReviewResource.note  && (
                        <MathText
                          text={selectedReviewResource.note}
                          className="mb-5 rounded-xl bg-blue-50 p-4 text-sm text-blue-900"
                        />
                      )}
                      {selectedReviewResource.files[0]  && (
                        <section className={`rounded-xl border border-slate-200 bg-slate-50 p-4 ${isSelectedReviewTextbook ? 'mb-3' : 'mb-6'}`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 className="break-all text-sm font-semibold text-slate-800">{selectedReviewResource.files[0].name}</h2>
                            <div className="flex flex-wrap items-center gap-2">
                              {isSelectedReviewTextbook  && (
                                <button
                                  type="button"
                                  onClick={() => setEditingReview(true)}
                                  data-guide-target="teacher-lessons-review-edit"
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                                >
                                  <Edit3 className="h-4 w-4" /> Chỉnh sửa
                                </button>
                              )}
                              {reviewFileUrl  && selectedReviewResource.files[0].mediaType === 'application/pdf'  && (
                                <a
                                  href={reviewFileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                                >
                                  <ExternalLink className="h-4 w-4" /> Mở PDF trong tab mới
                                </a>
                              )}
                            </div>
                          </div>
                          {reviewFileLoading  && <p className="mt-3 text-sm text-slate-500">Đang tải tệp...</p>}
                          {reviewFileError  && <p role="alert" className="mt-3 text-sm text-rose-700">{reviewFileError}</p>}
                          {reviewFileUrl  && selectedReviewResource.files[0].mediaType.startsWith('image/')  && (
                            <img src={reviewFileUrl} alt={selectedReviewResource.title} className="mt-3 max-h-[70vh] max-w-full rounded-lg object-contain" />
                          )}
                          {reviewFileUrl  && selectedReviewResource.files[0].mediaType === 'video/mp4'  && (
                            <video controls src={reviewFileUrl} className="mt-3 max-h-[70vh] max-w-full rounded-lg" />
                          )}
                          {reviewFileUrl  && selectedReviewResource.files[0].mediaType === 'application/pdf'  && (
                            <iframe
                              title={`Xem trước sách giáo khoa ${selectedReviewResource.title}`}
                              src={reviewFileUrl}
                              className={`mt-3 w-full rounded-lg border border-slate-200 bg-white ${
                                isSelectedReviewTextbook ? 'h-[55vh] min-h-[320px] max-h-[560px]' : 'h-[85vh]'
                              }`}
                            />
                          )}
                          {reviewFileUrl  && (
                            <a href={reviewFileUrl} download={selectedReviewResource.files[0].name} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
                              <Download className="h-4 w-4" /> Tải tệp về
                            </a>
                          )}
                        </section>
                      )}
                      {selectedReviewResource.editorDocument
                        ? <RichLessonContent
                          document={selectedReviewResource.editorDocument}
                          className="text-base leading-7 text-slate-700"
                        />
                        : selectedReviewResource.content
                          ? <MathText
                          text={selectedReviewResource.content}
                          className="text-base leading-7 text-slate-700"
                          variant="lesson"
                          enableGfm
                          />
                          : !selectedReviewResource.files.length  && <p className="text-sm text-slate-500">Bài giảng chưa có nội dung.</p>}
                    </>
                  )}
                </>
              ) : <div className="flex h-full min-h-48 items-center justify-center text-center text-sm text-slate-500">
                {loadingRecent
                  ? 'Đang tải nội dung...'
                  : reviewPreviewTab === 'assignment'
                    ? 'Không có bài tập còn hạn trong học kỳ này.'
                    : 'Chọn bài giảng ở danh sách bên trái để xem trước.'}
              </div>}
            </article>
          </div>
        </section>
      )}
      {editorOpen  && contentType === 'lesson'  && entryMode === 'write'  && (
        <LessonEditor
          key={editorMountKey}
          subject={selectedSubject}
          provenanceDraftId={editorDraftIdRef.current ?? undefined}
          onRestoreDraft={async (version: TeacherLessonDraftContentVersion) => {
            await editorSaveQueueRef.current;
            editorDraftGenerationRef.current += 1;
            editorSaveSequenceRef.current += 1;
            const draftId = editorDraftIdRef.current;
            if (!draftId) throw new Error('Không tìm thấy bản nháp cần khôi phục.');
            const saved = await updateTeacherLessonDraft(draftId, {
              title: version.title,
              editorDocument: version.editorDocument,
            });
            editorDraftIdRef.current = saved.id;
            editorDraftProvenanceRef.current = saved.generation
              ? {
                runId: saved.generation.runId,
                attemptId: saved.generation.attemptId,
                outputId: saved.generation.outputId,
                revisionId: saved.generation.revisionId,
              }
              : null;
            editorDocumentRef.current = version.editorDocument;
            setTitle(version.title);
            setInitialEditorDocument(version.editorDocument);
            editorServerSaveStateRef.current = 'saved';
            setEditorSaveState('saved');
            setEditorSaveError('');
            const localSaved = await persistLocalEditorDraft(version.editorDocument, version.title, saved.id);
            setEditorLocalSaveState(localSaved ? 'saved' : 'error');
            setEditorMountKey((current) => current + 1);
          }}
          sourceRights={rightsDraft}
          title={title}
          initialMarkdown={documentContent}
          document={initialEditorDocument}
          saveState={editorSaveState}
          localSaveState={editorLocalSaveState}
          saveError={editorSaveError}
          onTitleChange={(nextTitle) => {
            setTitle(nextTitle);
            if (editorDocumentRef.current) markEditorDocumentUnsaved();
          }}
          onDocumentReady={handleEditorDocumentReady}
          onDocumentChange={handleEditorDocumentChange}
          onSave={saveCurrentEditorDocument}
          onClose={closeLessonEditor}
          onUploadImage={uploadEditorImage}
        />
      )}
      {activeTab === 'review'
         && reviewEditorOpen
         && selectedReviewResource
         && selectedClass  && (
          <LessonEditor
            subject={selectedReviewResource.subject}
            sourceRights={reviewDraft}
            resourceId={selectedReviewResource.id}
            title={reviewDraft.title}
            initialMarkdown={reviewDraft.content}
            document={reviewEditorDocument}
            saveState={reviewEditorSaveState}
            saveError={reviewEditorSaveError}
            onTitleChange={(nextTitle) => {
              setReviewDraft((current) => ({ ...current, title: nextTitle }));
              setReviewEditorSaveState('unsaved');
            }}
            onDocumentReady={(document) => {
              reviewEditorDocumentRef.current = document;
            }}
            onDocumentChange={(document) => {
              reviewEditorDocumentRef.current = document;
              setReviewEditorSaveState((current) => current === 'unsaved' ? current : 'unsaved');
              setReviewEditorSaveError('');
            }}
            onSave={saveReviewedLesson}
            onClose={() => {
              setReviewEditorDocument(reviewEditorDocumentRef.current);
              setReviewEditorOpen(false);
            }}
            onUploadImage={async (file) => {
              const asset = await uploadClassLearningResourceImage(
                selectedClass.id,
                selectedReviewResource.id,
                file,
              );
              return asset.src;
            }}
          />
        )}
    </section>
  );
}
