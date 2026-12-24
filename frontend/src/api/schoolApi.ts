import { authenticatedFetch } from '@/auth/authApi';
import { lookupAmbiguousObjectCheck } from './objectCheckDelivery';
import { isLessonEditorDocument, type LessonEditorDocument } from '@/types/lessonEditor';
import { isLearningResourceType, type LearningResourceType } from '@/utils/learningResourceTypes';
import { cacheLessonImagePreview, prepareLessonImageUpload } from '@/utils/lessonImage';
import type {
  TextbookMetadataEvidence,
  TextbookMetadataField,
  TextbookMetadataFields,
  TextbookMetadataPreview,
  TextbookMetadataRecord,
  TextbookMetadataSubmission,
} from '@/types/textbookMetadata';

export interface SchoolClass {
  id: string;
  school_id: string;
  code: string;
  name: string;
  grade: string;
  academic_year: string;
  status: string;
  school_name: string;
  is_homeroom: boolean;
  homeroom_subject: string | null;
  student_count?: number;
  class_average?: number | null;
  pending_assignment_count?: number;
  subjects?: Array<{
    subject: string;
    teacherName: string | null;
    teacherGender?: 'female' | 'male' | 'other' | 'unspecified' | null;
  }>;
}

export type TeacherAssessmentKind = 'exam' | 'assignment';
export interface TeacherAssessmentRecord {
  id: string;
}

export interface TeacherAssessmentContentVersion {
  id: string;
  revisionNo: number;
  title: string;
  createdAt: string;
}

export interface ProvenanceGeneration {
  runId: string;
  attemptId: string;
  attemptNo: number;
  outputId: string;
  outputKey: string;
  endpoint: string;
  runStatus: string;
  attemptStatus: string;
  manifestHash: string;
  sourceStatus?: 'grounded' | 'no_grounded_sources' | 'not_requested' | null;
  revisionId: string;
  generatedAt?: string;
}

export interface ProvenanceRelation {
  type: string;
  sourceRevisionId: string;
  revisionNo: number;
  changeKind: string;
  provenanceStatus: string;
}

export interface ProvenanceRightsState {
  status?: string;
  aiProcessingAllowed?: boolean;
  copyrightStatus?: string;
}

export interface ProvenanceSource {
  sourceKind: string;
  sourceClaimId?: string;
  sourceType?: string;
  title?: string | null;
  author?: string | null;
  sourceUrl?: string | null;
  citation?: string | null;
  licenseType?: string | null;
  verificationStatus?: string;
  resolutionStatus?: string;
  selectionStatus?: string;
  checkedAt?: string;
  resource?: Record<string, unknown>;
  capturedRights?: ProvenanceRightsState;
  currentRights?: ProvenanceRightsState;
}

export interface ProvenanceRevision {
  id: string;
  revisionNo: number;
  createdAt: string;
  createdBy: string | null;
  changeKind: string;
  provenanceStatus: string;
  contentHash: string | null;
  metadata?: Record<string, unknown>;
  contentSnapshot?: Record<string, unknown>;
  parentRevisionId: string | null;
  relations: ProvenanceRelation[];
  generation: ProvenanceGeneration | null;
  sources?: ProvenanceSource[];
  reviewRequired?: boolean;
}

export interface TeacherLessonDraftProvenance {
  success: true;
  artifact: { status: string; updatedAt: string };
  currentRevision: ProvenanceRevision | null;
  generation: ProvenanceGeneration | null;
  sources: ProvenanceSource[];
  rights: { reviewRequired: boolean };
}

export interface TeacherLessonDraftRevisionHistory {
  success: true;
  currentRevisionId: string | null;
  revisions: ProvenanceRevision[];
  nextBeforeRevisionNo: number | null;
}

export interface TeacherAssessmentProvenance {
  success: true;
  artifact: {
    status: string;
    updatedAt: string;
    rights: { reviewRequired: boolean };
  };
  assessment: {
    itemId: string;
    currentRevisionId: string | null;
    revisionNo: number | null;
    changeKind: string | null;
    provenanceStatus: string | null;
    contentHash: string | null;
    metadata: Record<string, unknown>;
    relations: ProvenanceRelation[];
    generation: ProvenanceGeneration | null;
    sources: ProvenanceSource[];
    versions?: Array<{
      revisionId: string;
      revisionNo: number;
      title: string;
      payload: Record<string, unknown>;
      sections: unknown[];
      createdAt: string;
    }>;
    rights: { reviewRequired: boolean };
  };
  membership: {
    total: number;
    questions: Array<{
      position: number;
      itemId: string;
      revisionId: string;
      revisionNo: number;
      createdAt: string;
      changeKind: string;
      provenanceStatus: string;
      relations: ProvenanceRelation[];
      generation: ProvenanceGeneration | null;
      sources: ProvenanceSource[];
      readyVersions: Array<{
        revisionId: string;
        readyVersionNo: number | null;
        revisionNo: number;
        createdAt: string;
        changeKind: string;
        content: Record<string, unknown>;
      }>;
      pendingReady: boolean;
    }>;
    nextAfterPosition: number | null;
  };
}

export interface ClassStudent {
  id: string;
  fullName: string;
  email: string;
  grade: string | null;
  studentNumber: string | null;
}

export type TermGrades = {
  regular: (number | null)[];
  midterm: number | null;
  final: number | null;
};

export interface GradebookStudent extends ClassStudent {
  grades: TermGrades;
  confirmedAverage: number | null;
  previousConfirmedAverage: number | null;
  averageHistory: Array<{
    average: number;
    recordedAt: string;
  }>;
  assignments: {
    total: number;
    submitted: number;
    overdueMissing: number;
  };
}

export interface ClassGradebookSummary {
  average: number | null;
  gradedStudents: number;
  concerns: Array<{
    studentId: string;
    studentName: string;
    average: number;
    previousAverage: number | null;
    kind: 'low' | 'declining';
  }>;
}

export interface TeacherProgressAnalysis {
  classOverview: string;
  learningAdvice: string;
  strengths: string[];
  focusAreas: string[];
  studentInsights: Array<{
    studentKey: string;
    level: 'support' | 'steady' | 'strong';
    insight: string;
    evidence: string[];
  }>;
  recommendations: Array<{
    type: 'assignment' | 'exam' | 'review' | 'classroom';
    title: string;
    action: string;
    reason: string;
  }>;
  limitations: string[];
}

export interface TeacherProgressAnalysisResult {
  scope: {
    classId: string;
    className: string;
    academicYear: string;
    semester: string;
    subject: string;
    isHomeroom: boolean;
  };
  crossSubjectSummary: Array<{
    subject: string;
    classAverage: number | null;
    studentsWithGrades: number;
  }> | null;
  students: Array<{
    studentId: string;
    fullName: string;
    studentKey: string;
  }>;
  analysis: TeacherProgressAnalysis;
}

export interface HomeroomGradeSummary {
  classId: string;
  academicYear: string;
  semester: string;
  homeroomSubject: string;
  subjects: string[];
  students: Array<{
    id: string;
    fullName: string;
    averages: Record<string, number | null>;
  }>;
}

function isHomeroomGradeSummary(
  value: unknown,
  classId: string,
  academicYear: string,
  semester: string,
): value is HomeroomGradeSummary {
  if (!isRecord(value)
    || value.classId !== classId
    || value.academicYear !== academicYear
    || value.semester !== semester
    || typeof value.homeroomSubject !== 'string'
    || !Array.isArray(value.subjects)
    || !Array.isArray(value.students)) {
    return false;
  }
  const subjects = value.subjects;
  if (!subjects.every((subject): subject is string => typeof subject === 'string')) return false;
  return value.students.every((student) => {
    if (!isRecord(student)
      || typeof student.id !== 'string'
      || typeof student.fullName !== 'string'
      || !isRecord(student.averages)) {
      return false;
    }
    const averages = student.averages;
    return subjects.every((subject) => (
      averages[subject] === null
      || (typeof averages[subject] === 'number'  && Number.isFinite(averages[subject]))
    ));
  });
}

export interface ClassAssignment {
  id: string;
  title: string;
  description: string;
  subject: string;
  academicYear: string;
  semester: string;
  chapter: string;
  lesson: string;
  period: string | null;
  dueAt: string;
  createdAt?: string;
  studentCount: number;
  submittedCount: number;
  students: AssignmentStudentStatus[];
}

export interface ClassAssignmentSummary extends Omit<ClassAssignment, 'description' | 'students'> {
  descriptionPreview: string;
  gradedCount: number;
  ungradedCount: number;
  latestUngradedSubmissionAt: string | null;
  latestGradedAt: string | null;
}

export interface AssignmentStudentStatus {
  id: string;
  fullName: string;
  submittedAt: string | null;
  score: number | null;
  gradedAt: string | null;
}

export interface ClassStudentAssignmentSummary {
  id: string;
  title: string;
  subject: string;
  dueAt: string;
  submittedAt: string | null;
  score: number | null;
  gradedAt: string | null;
}

export interface AssignmentSubmission {
  studentId: string;
  studentName: string;
  responseText: string | null;
  files: AssignmentSubmissionFile[];
  submittedAt: string | null;
  score: number | null;
  teacherFeedback: string;
  questionScores: Record<string, number>;
  questionFeedback: Record<string, string>;
  gradedAt: string | null;
}

export interface AssignmentSubmissionSummary {
  studentId: string;
  studentName: string;
  submittedAt: string | null;
  score: number | null;
  gradedAt: string | null;
}

export interface AssignmentSubmissionFile {
  id: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
}

export interface SubmittedAssignmentResult {
  assignmentId: string;
  responseText: string;
  submittedAt: string;
  files: AssignmentSubmissionFile[];
}

export interface StudentAssignment extends Omit<ClassAssignment, 'studentCount' | 'submittedCount' | 'students'> {
  classId: string;
  className: string;
  classCode: string;
  teacherName: string;
  responseText: string | null;
  files: AssignmentSubmissionFile[];
  submittedAt: string | null;
  score: number | null;
  teacherFeedback: string;
  questionScores: Record<string, number>;
  questionFeedback: Record<string, string>;
  gradedAt: string | null;
}

export interface StudentAssignmentSummary {
  id: string;
  title: string;
  subject: string;
  academicYear: string;
  semester: string;
  chapter: string;
  lesson: string;
  period: string | null;
  dueAt: string;
  createdAt?: string;
  classId: string;
  className: string;
  classCode: string;
  teacherName: string;
  submittedAt: string | null;
  score: number | null;
  gradedAt: string | null;
}

export interface StudentAssignmentNotificationSummary {
  id: string;
  title: string;
  subject: string;
  classCode: string;
  createdAt: string;
  dueAt: string;
  submittedAt: string | null;
}

export interface ClassLearningResource {
  id: string;
  classId: string;
  subject: string;
  academicYear: string;
  semester: string;
  chapter: string;
  lesson: string;
  period: string | null;
  title: string;
  resourceType: LearningResourceType;
  resourceTypeCustom: string;
  linkUrl: string;
  content: string;
  editorDocument: LessonEditorDocument | null;
  note: string;
  sourceType: LearningResourceSourceType;
  author: string;
  sourceUrl: string;
  licenseType: string;
  copyrightStatus: LearningResourceCopyrightStatus;
  accessScope: LearningResourceAccessScope;
  aiProcessingAllowed: boolean;
  rightsNotes: string;
  createdAt: string;
  files: LearningResourceFile[];
  textbookMetadata: TextbookMetadataRecord | null;
}

export type ClassLearningResourceSummary = Omit<ClassLearningResource, 'content' | 'editorDocument'>;

export type LearningResourceSourceType =
  | 'unknown'
  | 'self_authored'
  | 'open_license'
  | 'licensed'
  | 'third_party_basis'
  | 'external_link';
export type LearningResourceCopyrightStatus = 'unknown' | 'teacher_declared';
export type LearningResourceAccessScope = 'personal' | 'class';

export interface LearningResourceRightsInput {
  sourceType: LearningResourceSourceType;
  author: string;
  sourceUrl: string;
  licenseType: string;
  copyrightStatus: LearningResourceCopyrightStatus;
  accessScope: LearningResourceAccessScope;
  aiProcessingAllowed: boolean;
  rightsNotes: string;
}

export interface LearningResourceFile {
  id: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
}

export interface LearningResourceFileVersion {
  versionNo: number;
  changeKind: 'migration_baseline' | 'created' | 'updated' | 'file_replaced' | 'metadata_updated';
  capturedAt: string;
  fileId: string | null;
  fileName: string | null;
  mediaType: string | null;
  sizeBytes: number | null;
  isCurrent: boolean;
  replacesFileId: string | null;
  historyOrigin: 'migration_baseline' | 'application';
}

export interface LearningResourceContentVersion {
  id: string;
  versionNo: number;
  title: string;
  content: string;
  editorDocument: LessonEditorDocument | null;
  changeKind: string;
  isCurrent: boolean;
  fileId: string | null;
  fileName: string | null;
  fileMediaType: string | null;
  fileSizeBytes: number | null;
  createdAt: string;
}

export interface StudentLearningResource extends ClassLearningResource {
  className: string;
  classCode: string;
  teacherName: string;
}

export type StudentLearningResourceSummary = Omit<StudentLearningResource, 'content' | 'editorDocument'>;

export interface StudentTimetable {
  semester: ProgressSemester;
  session: 'morning' | 'afternoon';
  effectiveFrom: string;
  periodCount: number;
  entries: Array<{
    weekday: number;
    period: number;
    subject: string;
    type?: 'lesson' | 'makeup' | 'homework' | 'exam' | 'exam_return';
    title?: string;
    topic?: string;
    dueAt?: string | null;
    hasHomework?: boolean;
    homeworkTitle?: string;
    homeworkDueAt?: string | null;
    hasExam?: boolean;
    examTitle?: string;
    examStartsAt?: string | null;
    hasExamReturn?: boolean;
    examReturnNote?: string;
    examReturnAt?: string | null;
  }>;
}

export interface StudentTimetableResponse {
  weekNumber: number | null;
  classroom: {
    id: string;
    code: string;
    name: string;
    academicYear: string;
  } | null;
  timetable: StudentTimetable | null;
}

export interface TeacherTimetableClass {
  id: string;
  code: string;
  name: string;
  grade: string;
  academicYear: string;
  isHomeroom: boolean;
  subjects: string[];
}

export type TimetableEntryType = 'lesson' | 'makeup' | 'homework' | 'exam' | 'exam_return' | 'cancelled';

export interface TeacherTimetableEntry {
  weekday: number;
  period: number;
  classId: string;
  classCode: string;
  className: string;
  isHomeroom: boolean;
  subject: string;
  type: TimetableEntryType;
  title: string;
  topic: string;
  dueAt: string | null;
  hasHomework: boolean;
  homeworkTitle: string;
  homeworkDueAt: string | null;
  hasExam: boolean;
  examTitle: string;
  examStartsAt: string | null;
  hasExamReturn: boolean;
  examReturnNote: string;
  examReturnAt: string | null;
  roomExamTitle?: string;
}

export interface TeacherTimetableResponse {
  weekNumber: number | null;
  classes: TeacherTimetableClass[];
  timetable: {
    id: string;
    academicYear: string;
    semester: ProgressSemester;
    weekStart: string;
    session: 'morning' | 'afternoon';
    periodCount: number;
    status: 'draft' | 'published';
    isEstimated: boolean;
    isTemplate: boolean;
    dailyNote: string;
  } | null;
  entries: TeacherTimetableEntry[];
  upcomingWork: Array<{
    id: string;
    title: string;
    subject: string;
    dueAt: string;
    classId: string;
    classCode: string;
    submittedCount: number;
    ungradedCount: number;
  }>;
}

export interface StudentSubjectAverage {
  classId: string;
  className: string;
  classCode: string;
  academicYear: string;
  subject: string;
  average: number | null;
  regularScores?: (number | null)[];
  previousAverage: number | null;
  averageHistory?: Array<{
    average: number;
    recordedAt: string;
  }>;
}

export type ProgressSemester = 'Kỳ 1' | 'Kỳ 2';

export interface StudentProgressClass {
  id: string;
  name: string;
  code: string;
  grade: string;
  academicYear: string;
  subjects: string[];
}

export interface StudentProgressAverage extends StudentSubjectAverage {
  semester: ProgressSemester;
}

export interface StudentProgressScope {
  classId: string | null;
  academicYear: string | null;
  semester: ProgressSemester | 'Cả năm' | null;
  subject: string | null;
}

export interface StudentProgressResource {
  id: string;
  classId: string;
  subject: string;
  academicYear: string;
  semester: ProgressSemester;
  chapter: string;
  lesson: string;
  title: string;
}

export interface StudentProgressData {
  scope: StudentProgressScope;
  classes: StudentProgressClass[];
  officialAverages: StudentProgressAverage[];
  assignments: StudentAssignment[];
  examResults: StudentExamResult[];
  upcomingExams: Array<{
    id: string;
    classIds: string[];
    title: string;
    subject: string;
    startsAt: string;
  }>;
  resources: StudentProgressResource[];
  academicCalendar: {
    available: false;
    message: string;
  };
}

export interface StudentProgressAnalysis {
  overview: { text: string; evidenceIds: string[] };
  strengths: Array<{ text: string; evidenceIds: string[] }>;
  focusAreas: Array<{ topic: string; text: string; evidenceIds: string[] }>;
  recommendations: Array<{
    priority: 'high' | 'medium' | 'low';
    action: string;
    evidenceIds: string[];
    resourceIds: string[];
  }>;
  roadmap: Array<{
    stage: string;
    goal: string;
    actions: string[];
    evaluation: string;
    evidenceIds: string[];
  }>;
  limitations: string[];
}

export interface StudentProgressFilters {
  classId?: string;
  academicYear?: string;
  semester?: ProgressSemester | 'Cả năm';
  subject?: string;
  assessmentId?: string;
}

export type StudentProgressAnalysisResponse =
  | { status: 'insufficient-data'; message: string; analysis: null }
  | { status: 'analyzed'; analysis: StudentProgressAnalysis; limitations: string[] };

export class SchoolApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'SchoolApiError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object'  && value !== null  && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isProvenanceGeneration(value: unknown): value is ProvenanceGeneration | null {
  return value === null || (isRecord(value)
     && typeof value.runId === 'string'
     && typeof value.attemptId === 'string'
     && typeof value.attemptNo === 'number'
     && typeof value.outputId === 'string'
     && typeof value.outputKey === 'string'
     && typeof value.endpoint === 'string'
     && typeof value.runStatus === 'string'
     && typeof value.attemptStatus === 'string'
     && typeof value.manifestHash === 'string'
     && (value.sourceStatus === undefined || value.sourceStatus === null
      || value.sourceStatus === 'grounded'
      || value.sourceStatus === 'no_grounded_sources'
      || value.sourceStatus === 'not_requested')
     && typeof value.revisionId === 'string'
     && (value.generatedAt === undefined || typeof value.generatedAt === 'string'));
}

function isProvenanceRelation(value: unknown): value is ProvenanceRelation {
  return isRecord(value)
     && typeof value.type === 'string'
     && typeof value.sourceRevisionId === 'string'
     && typeof value.revisionNo === 'number'
     && typeof value.changeKind === 'string'
     && typeof value.provenanceStatus === 'string';
}

function isProvenanceSource(value: unknown): value is ProvenanceSource {
  return isRecord(value)  && typeof value.sourceKind === 'string';
}

function isProvenanceRevision(value: unknown): value is ProvenanceRevision {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.revisionNo === 'number'
     && typeof value.createdAt === 'string'
     && isNullableString(value.createdBy)
     && typeof value.changeKind === 'string'
     && typeof value.provenanceStatus === 'string'
     && isNullableString(value.contentHash)
     && (value.metadata === undefined || isRecord(value.metadata))
     && (value.contentSnapshot === undefined || isRecord(value.contentSnapshot))
     && isNullableString(value.parentRevisionId)
     && Array.isArray(value.relations)  && value.relations.every(isProvenanceRelation)
     && isProvenanceGeneration(value.generation)
     && (value.sources === undefined || (Array.isArray(value.sources)  && value.sources.every(isProvenanceSource)));
}

function isTeacherLessonDraftProvenance(value: unknown): value is TeacherLessonDraftProvenance {
  return isRecord(value)
     && value.success === true
     && isRecord(value.artifact)
     && typeof value.artifact.status === 'string'
     && typeof value.artifact.updatedAt === 'string'
     && (value.currentRevision === null || isProvenanceRevision(value.currentRevision))
     && isProvenanceGeneration(value.generation)
     && Array.isArray(value.sources)  && value.sources.every(isProvenanceSource)
     && isRecord(value.rights)  && typeof value.rights.reviewRequired === 'boolean';
}

function isTeacherLessonDraftRevisionHistory(value: unknown): value is TeacherLessonDraftRevisionHistory {
  return isRecord(value)
     && value.success === true
     && isNullableString(value.currentRevisionId)
     && Array.isArray(value.revisions)  && value.revisions.every(isProvenanceRevision)
     && (typeof value.nextBeforeRevisionNo === 'number' || value.nextBeforeRevisionNo === null);
}

function isTeacherAssessmentProvenance(value: unknown): value is TeacherAssessmentProvenance {
  return isRecord(value)
     && value.success === true
     && isRecord(value.artifact)
     && typeof value.artifact.status === 'string'
     && typeof value.artifact.updatedAt === 'string'
     && isRecord(value.artifact.rights)
     && typeof value.artifact.rights.reviewRequired === 'boolean'
     && isRecord(value.assessment)
     && typeof value.assessment.itemId === 'string'
     && isNullableString(value.assessment.currentRevisionId)
     && (typeof value.assessment.revisionNo === 'number' || value.assessment.revisionNo === null)
     && isNullableString(value.assessment.changeKind)
     && isNullableString(value.assessment.provenanceStatus)
     && isNullableString(value.assessment.contentHash)
     && isRecord(value.assessment.metadata)
     && Array.isArray(value.assessment.relations)  && value.assessment.relations.every(isProvenanceRelation)
     && isProvenanceGeneration(value.assessment.generation)
     && Array.isArray(value.assessment.sources)  && value.assessment.sources.every(isProvenanceSource)
     && (value.assessment.versions === undefined
      || (Array.isArray(value.assessment.versions)  && value.assessment.versions.every((version) => (
        isRecord(version)
         && typeof version.revisionId === 'string'
         && typeof version.revisionNo === 'number'
         && typeof version.title === 'string'
         && isRecord(version.payload)
         && Array.isArray(version.sections)
         && typeof version.createdAt === 'string'
      ))))
     && isRecord(value.assessment.rights)
     && typeof value.assessment.rights.reviewRequired === 'boolean'
     && isRecord(value.membership)
     && typeof value.membership.total === 'number'
     && Array.isArray(value.membership.questions)
     && value.membership.questions.every((question) => isRecord(question)
       && typeof question.position === 'number'
       && typeof question.itemId === 'string'
       && typeof question.revisionId === 'string'
       && typeof question.revisionNo === 'number'
       && typeof question.createdAt === 'string'
       && typeof question.changeKind === 'string'
       && typeof question.provenanceStatus === 'string'
       && Array.isArray(question.relations)  && question.relations.every(isProvenanceRelation)
       && isProvenanceGeneration(question.generation)
       && Array.isArray(question.sources)  && question.sources.every(isProvenanceSource)
       && Array.isArray(question.readyVersions)  && question.readyVersions.every((version) => (
        isRecord(version)
         && typeof version.revisionId === 'string'
         && (typeof version.readyVersionNo === 'number' || version.readyVersionNo === null)
         && typeof version.revisionNo === 'number'
         && typeof version.createdAt === 'string'
         && typeof version.changeKind === 'string'
         && isRecord(version.content)
         && typeof version.content.question === 'string'
      ))
       && typeof question.pendingReady === 'boolean')
     && (typeof value.membership.nextAfterPosition === 'number' || value.membership.nextAfterPosition === null);
}

function isQuestionIllustration(value: unknown): value is { dataUrl: string; alt: string } {
  return isRecord(value)
     && typeof value.dataUrl === 'string'
     && value.dataUrl.length <= 28_000
     && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.dataUrl)
     && typeof value.alt === 'string'
     && value.alt.length <= 300;
}

function getAcademicYearWeekNumber(academicYear: string, weekStart?: string): number | null {
  const yearMatch = academicYear.match(/^(\d{4})-\d{4}$/);
  if (!yearMatch || !weekStart || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return null;

  const firstDay = new Date(Date.UTC(Number(yearMatch[1]), 8, 5));
  const weekday = firstDay.getUTCDay();
  firstDay.setUTCDate(firstDay.getUTCDate() - ((weekday + 6) % 7) + (weekday >= 5 || weekday === 0 ? 7 : 0));
  const selectedWeek = new Date(`${weekStart}T00:00:00.000Z`);
  if (Number.isNaN(selectedWeek.getTime()) || selectedWeek.getUTCDay() !== 1
    || selectedWeek.toISOString().slice(0, 10) !== weekStart || selectedWeek < firstDay) {
    return null;
  }
  return Math.floor((selectedWeek.getTime() - firstDay.getTime()) / (7 * 24 * 60 * 60 * 1000)) + 1;
}

function normalizeTimetableEntry(entry: unknown): unknown {
  if (!isRecord(entry)) return entry;
  const legacyType = entry.type;
  const homework = legacyType === 'homework';
  const exam = legacyType === 'exam';
  const examReturn = legacyType === 'exam_return';
  return {
    ...entry,
    type: homework || exam ? 'lesson' : legacyType,
    hasHomework: entry.hasHomework === undefined ? homework : entry.hasHomework,
    homeworkTitle: entry.homeworkTitle === undefined
      ? homework  && typeof entry.title === 'string' ? entry.title : ''
      : entry.homeworkTitle,
    homeworkDueAt: entry.homeworkDueAt === undefined
      ? homework  && (typeof entry.dueAt === 'string' || entry.dueAt === null) ? entry.dueAt : null
      : entry.homeworkDueAt,
    hasExam: entry.hasExam === undefined ? exam : entry.hasExam,
    examTitle: entry.examTitle === undefined
      ? exam  && typeof entry.title === 'string' ? entry.title : ''
      : entry.examTitle,
    examStartsAt: entry.examStartsAt === undefined
      ? exam  && (typeof entry.dueAt === 'string' || entry.dueAt === null) ? entry.dueAt : null
      : entry.examStartsAt,
    hasExamReturn: entry.hasExamReturn === undefined ? examReturn : entry.hasExamReturn,
    examReturnNote: entry.examReturnNote === undefined
      ? examReturn  && typeof entry.title === 'string' ? entry.title : ''
      : entry.examReturnNote,
    examReturnAt: entry.examReturnAt === undefined
      ? examReturn  && (typeof entry.dueAt === 'string' || entry.dueAt === null) ? entry.dueAt : null
      : entry.examReturnAt,
  };
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  return isRecord(value)
     && Object.values(value).every((item) => typeof item === 'number'  && Number.isFinite(item));
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value)  && Object.values(value).every((item) => typeof item === 'string');
}

async function readResponse(response: Response): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('Máy chủ trả về dữ liệu không hợp lệ.');
  }

  if (!isRecord(body)) {
    throw new Error('Máy chủ trả về dữ liệu không hợp lệ.');
  }

  if (!response.ok || body.success !== true) {
    throw new SchoolApiError(
      typeof body.message === 'string' ? body.message : 'Không thể tải dữ liệu lớp học.',
      response.status,
      typeof body.code === 'string' ? body.code : undefined,
    );
  }

  return body;
}

function isSchoolClass(value: unknown): value is SchoolClass {
  return isRecord(value)
     && ['id', 'school_id', 'code', 'name', 'grade', 'academic_year', 'status', 'school_name']
      .every((field) => typeof value[field] === 'string')
     && typeof value.is_homeroom === 'boolean'
     && (typeof value.homeroom_subject === 'string' || value.homeroom_subject === null)
     && (value.student_count === undefined || (typeof value.student_count === 'number'  && Number.isInteger(value.student_count)  && value.student_count >= 0))
     && (value.class_average === undefined || value.class_average === null || (typeof value.class_average === 'number'  && Number.isFinite(value.class_average)))
     && (value.pending_assignment_count === undefined || (typeof value.pending_assignment_count === 'number'  && Number.isInteger(value.pending_assignment_count)  && value.pending_assignment_count >= 0))
     && (value.subjects === undefined || (
      Array.isArray(value.subjects)
       && value.subjects.every((subject) => isRecord(subject)
         && typeof subject.subject === 'string'
         && (typeof subject.teacherName === 'string' || subject.teacherName === null)
         && (subject.teacherGender === undefined || subject.teacherGender === null
          || ['female', 'male', 'other', 'unspecified'].includes(String(subject.teacherGender))))
    ));
}

function isClassStudent(value: unknown): value is ClassStudent {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.fullName === 'string'
     && typeof value.email === 'string'
     && (typeof value.grade === 'string' || value.grade === null)
     && (typeof value.studentNumber === 'string' || value.studentNumber === null);
}

export async function listClasses(): Promise<SchoolClass[]> {
  const response = await authenticatedFetch('/api/classes', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.classes) || !body.classes.every(isSchoolClass)) {
    throw new Error('Phản hồi danh sách lớp không đúng định dạng.');
  }
  return body.classes;
}

export async function listTeacherAssessments<T extends TeacherAssessmentRecord>(
  kind: TeacherAssessmentKind,
): Promise<T[]> {
  const response = await authenticatedFetch(
    `/api/teacher/assessments/${kind}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!Array.isArray(body.assessments) || !body.assessments.every((assessment) => (
    isRecord(assessment)  && typeof assessment.id === 'string'
  ))) {
    throw new Error('Phản hồi danh sách nội dung đã lưu không đúng định dạng.');
  }
  return body.assessments as T[];
}

export async function saveTeacherAssessment<T extends TeacherAssessmentRecord>(
  kind: TeacherAssessmentKind,
  assessment: T,
): Promise<T> {
  const response = await authenticatedFetch(`/api/teacher/assessments/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(assessment),
  });
  const body = await readResponse(response);
  if (!isRecord(body.assessment) || typeof body.assessment.id !== 'string') {
    throw new Error('Phản hồi lưu nội dung không đúng định dạng.');
  }
  return body.assessment as T;
}

export async function deleteTeacherAssessment(
  kind: TeacherAssessmentKind,
  clientId: string,
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/teacher/assessments/${kind}/${encodeURIComponent(clientId)}`,
    { method: 'DELETE' },
  );
  await readResponse(response);
}

export async function getTeacherLessonDraftProvenance(
  draftId: string,
): Promise<TeacherLessonDraftProvenance> {
  const response = await authenticatedFetch(
    `/api/teacher/lesson-drafts/${encodeURIComponent(draftId)}/provenance`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isTeacherLessonDraftProvenance(body)) {
    throw new Error('Phản hồi nguồn gốc bản nháp bài giảng không đúng định dạng.');
  }
  return body;
}

export async function listTeacherLessonDraftProvenanceRevisions(
  draftId: string,
  options: { beforeRevisionNo?: number; limit?: number } = {},
): Promise<TeacherLessonDraftRevisionHistory> {
  const params = new URLSearchParams();
  if (options.beforeRevisionNo !== undefined) params.set('beforeRevisionNo', String(options.beforeRevisionNo));
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  const query = params.toString();
  const response = await authenticatedFetch(
    `/api/teacher/lesson-drafts/${encodeURIComponent(draftId)}/provenance/revisions${query ? `?${query}` : ''}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isTeacherLessonDraftRevisionHistory(body)) {
    throw new Error('Phản hồi lịch sử phiên bản bài giảng không đúng định dạng.');
  }
  return body;
}

export async function getTeacherAssessmentProvenance(
  kind: TeacherAssessmentKind,
  clientId: string,
  options: { questionsAfterPosition?: number; questionsLimit?: number } = {},
): Promise<TeacherAssessmentProvenance> {
  const params = new URLSearchParams();
  if (options.questionsAfterPosition !== undefined) {
    params.set('questionsAfterPosition', String(options.questionsAfterPosition));
  }
  if (options.questionsLimit !== undefined) params.set('questionsLimit', String(options.questionsLimit));
  const query = params.toString();
  const response = await authenticatedFetch(
    `/api/teacher/assessments/${kind}/${encodeURIComponent(clientId)}/provenance${query ? `?${query}` : ''}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isTeacherAssessmentProvenance(body)) {
    throw new Error('Phản hồi nguồn gốc nội dung đã lưu không đúng định dạng.');
  }
  return body;
}

export async function listTeacherAssessmentContentVersions(
  kind: TeacherAssessmentKind,
  clientId: string,
): Promise<TeacherAssessmentContentVersion[]> {
  const response = await authenticatedFetch(
    `/api/teacher/assessments/${kind}/${encodeURIComponent(clientId)}/content-versions`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isRecord(body) || !Array.isArray(body.versions)) {
    throw new Error('Phản hồi lịch sử nội dung không hợp lệ.');
  }
  return body.versions.flatMap((version): TeacherAssessmentContentVersion[] => (
    isRecord(version)
       && typeof version.id === 'string'
       && typeof version.revisionNo === 'number'
       && typeof version.title === 'string'
       && typeof version.createdAt === 'string'
      ? [{
        id: version.id,
        revisionNo: version.revisionNo,
        title: version.title,
        createdAt: version.createdAt,
      }]
      : []
  ));
}

export async function restoreTeacherAssessmentContentVersion<T extends TeacherAssessmentRecord>(
  kind: TeacherAssessmentKind,
  clientId: string,
  snapshotId: string,
): Promise<T> {
  const response = await authenticatedFetch(
    `/api/teacher/assessments/${kind}/${encodeURIComponent(clientId)}/content-versions/${encodeURIComponent(snapshotId)}/restore`,
    { method: 'POST' },
  );
  const body = await readResponse(response);
  if (!isRecord(body.assessment) || typeof body.assessment.id !== 'string') {
    throw new Error('Phản hồi khôi phục nội dung không đúng định dạng.');
  }
  return body.assessment as T;
}

export async function listTeacherExamRooms<T extends { id: string }>(): Promise<T[]> {
  const response = await authenticatedFetch('/api/teacher/exam-rooms', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.rooms) || !body.rooms.every((room) => (
    isRecord(room)  && typeof room.id === 'string'
  ))) {
    throw new Error('Phản hồi danh sách phòng thi không đúng định dạng.');
  }
  return body.rooms as T[];
}

export interface TeacherExamObjectCheck {
  id: string;
  eventId: string;
  detectedAt: string;
  detectorLabel: string;
  detectorScore: number | null;
  bbox: {
    x: number | null;
    y: number | null;
    width: number | null;
    height: number | null;
    frameWidth: number | null;
    frameHeight: number | null;
    frameId?: string;
    detectionIndex?: number;
    frameDetectedCount?: number;
    frameQueuedCount?: number;
    queuedForCrop?: boolean;
    coordinateSpace: 'pixels' | 'normalized';
  };
  durationMs: number;
  detectionMs: number | null;
  cropMs: number | null;
  geminiMs: number | null;
  classification: 'PHONE' | 'CALCULATOR' | 'OTHER' | 'UNCERTAIN' | null;
  confidence: number | null;
  reason: string | null;
  reviewStatus: 'PENDING_REVIEW' | 'REVIEWED' | 'NOT_REQUIRED';
  status: 'queued' | 'processing' | 'complete' | 'failed';
  hasEvidence: boolean;
  errorCode: string | null;
}

export interface StudentExamObjectCropFailureInput {
  eventId: string;
  detectedAt: string;
  label: string;
  score: number | null;
  bbox: [number, number, number, number] | null;
  frameId: string;
  detectionIndex: number;
  frameDetectedCount: number;
  frameQueuedCount: number;
  wasQueued: boolean;
  frameWidth: number;
  frameHeight: number;
  durationMs: number;
  detectionMs: number;
  reason: string;
}

function isTeacherExamObjectCheck(value: unknown): value is TeacherExamObjectCheck {
  if (!isRecord(value) || !isRecord(value.bbox)) return false;
  const bbox = value.bbox;
  return typeof value.id === 'string'
     && typeof value.eventId === 'string'
     && typeof value.detectedAt === 'string'
     && typeof value.detectorLabel === 'string'
     && (value.detectorScore === null || typeof value.detectorScore === 'number')
     && ['x', 'y', 'width', 'height'].every((key) => (
      bbox[key] === null || typeof bbox[key] === 'number'
    ))
     && (bbox.frameWidth === null || typeof bbox.frameWidth === 'number' || bbox.frameWidth === undefined)
     && (bbox.frameHeight === null || typeof bbox.frameHeight === 'number' || bbox.frameHeight === undefined)
     && (bbox.frameId === undefined || typeof bbox.frameId === 'string')
     && (bbox.detectionIndex === undefined || Number.isInteger(bbox.detectionIndex))
     && (bbox.frameDetectedCount === undefined || Number.isInteger(bbox.frameDetectedCount))
     && (bbox.frameQueuedCount === undefined || Number.isInteger(bbox.frameQueuedCount))
     && (bbox.queuedForCrop === undefined || typeof bbox.queuedForCrop === 'boolean')
     && (bbox.coordinateSpace === 'pixels' || bbox.coordinateSpace === 'normalized' || bbox.coordinateSpace === undefined)
     && typeof value.durationMs === 'number'
     && ['detectionMs', 'cropMs', 'geminiMs'].every((key) => (
      value[key] === null || typeof value[key] === 'number'
    ))
     && (value.classification === null || ['PHONE', 'CALCULATOR', 'OTHER', 'UNCERTAIN'].includes(String(value.classification)))
     && (value.confidence === null || typeof value.confidence === 'number')
     && (value.reason === null || typeof value.reason === 'string')
     && ['PENDING_REVIEW', 'REVIEWED', 'NOT_REQUIRED'].includes(String(value.reviewStatus))
     && ['queued', 'processing', 'complete', 'failed'].includes(String(value.status))
     && typeof value.hasEvidence === 'boolean'
     && (value.errorCode === null || typeof value.errorCode === 'string');
}

export async function listTeacherExamObjectChecks(
  roomId: string,
  sessionId: string,
): Promise<TeacherExamObjectCheck[]> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/object-checks`,
  );
  const body = await readResponse(response);
  if (!Array.isArray(body.events) || !body.events.every(isTeacherExamObjectCheck)) {
    throw new Error('Phản hồi sự kiện vật thể của phòng thi không đúng định dạng.');
  }
  return body.events;
}

export async function acknowledgeTeacherExamObjectCheck(
  roomId: string,
  sessionId: string,
  eventId: string,
): Promise<string[]> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/object-checks/${encodeURIComponent(eventId)}/review`,
    { method: 'POST' },
  );
  const body = await readResponse(response);
  if (!Array.isArray(body.eventIds)
    || !body.eventIds.every((id) => typeof id === 'string')
    || !body.eventIds.includes(eventId)) {
    throw new Error('Phản hồi xác nhận cảnh báo PHONE không đúng định dạng.');
  }
  return body.eventIds;
}

export async function terminateTeacherExamSessionForPhoneAlert(
  roomId: string,
  sessionId: string,
  eventId: string,
): Promise<{ eventIds: string[]; terminatedAt?: string }> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/object-checks/${encodeURIComponent(eventId)}/terminate`,
    { method: 'POST' },
  );
  const body = await readResponse(response);
  if (body.status !== 'terminated'
    || !Array.isArray(body.eventIds)
    || !body.eventIds.every((id) => typeof id === 'string')
    || (body.terminatedAt !== undefined  && typeof body.terminatedAt !== 'string')) {
    throw new Error('Phản hồi kết thúc phiên thi không đúng định dạng.');
  }
  return {
    eventIds: body.eventIds,
    ...(typeof body.terminatedAt === 'string' ? { terminatedAt: body.terminatedAt } : {}),
  };
}

export async function getTeacherExamObjectEvidence(
  roomId: string,
  sessionId: string,
  eventId: string,
): Promise<Blob> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/object-checks/${encodeURIComponent(eventId)}/evidence`,
  );
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/jpeg') {
    if (!response.ok) await readResponse(response);
    throw new Error('Không thể tải ảnh evidence của sự kiện.');
  }
  return response.blob();
}

export async function listTeacherExamRoomIds(): Promise<string[]> {
  const response = await authenticatedFetch('/api/teacher/exam-rooms?idsOnly=true', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.rooms) || !body.rooms.every((room) => (
    isRecord(room)  && typeof room.id === 'string'
  ))) {
    throw new Error('Phản hồi danh sách mã phòng thi không đúng định dạng.');
  }
  return body.rooms.map((room) => {
    if (!isRecord(room) || typeof room.id !== 'string') {
      throw new Error('Phản hồi danh sách mã phòng thi không đúng định dạng.');
    }
    return room.id;
  });
}

export interface TeacherExamGradingQuestion {
  id: string;
  type: 'multiple-choice' | 'true-false' | 'short-answer' | 'essay';
  question: string;
  options: string[];
  correctIndex: number;
  correctAnswer: string;
  correctAnswers?: boolean[];
  points: number;
}

export interface TeacherExamGradingRoom {
  id: string;
  code: string;
  title: string;
  status: string;
  startsAt: string;
  classIds: string[];
  classNames: string[];
  examSnapshot: {
    subject: string;
    questions: TeacherExamGradingQuestion[];
  };
}

export interface TeacherExamSessionGrade {
  questionScores: Record<string, number>;
  questionFeedback: Record<string, string>;
  totalScore: number;
  teacherFeedback: string;
  evidenceFiles: TeacherExamGradeEvidenceFile[];
  gradedAt: string;
  publishedAt: string | null;
}

export interface TeacherExamGradeEvidenceFile {
  id: string;
  questionId: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
}

export interface TeacherExamSubmissionFile {
  id: string;
  questionNumber: number;
  name: string;
  mediaType: string;
  sizeBytes: number;
}

export interface TeacherExamGradingStudent {
  studentId: string;
  studentName: string;
  className: string;
  sessionId: string | null;
  status: 'not-started' | 'in-progress' | 'review' | 'submitted';
  submittedAt: string | null;
  answers: Record<string, string>;
  files: TeacherExamSubmissionFile[];
  automaticScores: Record<string, number>;
  grade: TeacherExamSessionGrade | null;
}

function isTeacherExamSubmissionFile(value: unknown): value is TeacherExamSubmissionFile {
  return isRecord(value)
     && typeof value.id === 'string'
     && Number.isInteger(value.questionNumber)
     && typeof value.name === 'string'
     && typeof value.mediaType === 'string'
     && typeof value.sizeBytes === 'number';
}

function isTeacherExamGradingStudent(value: unknown): value is TeacherExamGradingStudent {
  return isRecord(value)
     && typeof value.studentId === 'string'
     && typeof value.studentName === 'string'
     && typeof value.className === 'string'
     && (typeof value.sessionId === 'string' || value.sessionId === null)
     && ['not-started', 'in-progress', 'review', 'submitted'].includes(String(value.status))
     && (typeof value.submittedAt === 'string' || value.submittedAt === null)
     && isRecord(value.answers)
     && Object.values(value.answers).every((answer) => typeof answer === 'string')
     && Array.isArray(value.files)
     && value.files.every(isTeacherExamSubmissionFile)
     && isRecord(value.automaticScores)
     && Object.values(value.automaticScores).every((score) => typeof score === 'number')
     && (value.grade === null || isTeacherExamSessionGrade(value.grade));
}

function isTeacherExamGradingRoom(value: unknown): value is TeacherExamGradingRoom {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.code === 'string'
     && typeof value.title === 'string'
     && typeof value.status === 'string'
     && typeof value.startsAt === 'string'
     && Array.isArray(value.classIds)
     && value.classIds.every((id) => typeof id === 'string')
     && Array.isArray(value.classNames)
     && value.classNames.every((name) => typeof name === 'string')
     && isRecord(value.examSnapshot)
     && typeof value.examSnapshot.subject === 'string'
     && Array.isArray(value.examSnapshot.questions)
     && value.examSnapshot.questions.every((question) => (
      isRecord(question)
       && typeof question.id === 'string'
       && ['multiple-choice', 'true-false', 'short-answer', 'essay'].includes(String(question.type))
       && typeof question.question === 'string'
       && Array.isArray(question.options)
       && question.options.every((option) => typeof option === 'string')
       && typeof question.correctIndex === 'number'
       && typeof question.correctAnswer === 'string'
       && (question.correctAnswers === undefined || (
        Array.isArray(question.correctAnswers)
         && question.correctAnswers.every((answer) => typeof answer === 'boolean')
      ))
       && typeof question.points === 'number'
    ));
}

function isTeacherExamSessionGrade(value: unknown): value is TeacherExamSessionGrade {
  return isRecord(value)
     && isRecord(value.questionScores)
     && Object.values(value.questionScores).every((score) => typeof score === 'number')
     && isRecord(value.questionFeedback)
     && Object.values(value.questionFeedback).every((feedback) => typeof feedback === 'string')
     && typeof value.totalScore === 'number'
     && typeof value.teacherFeedback === 'string'
     && Array.isArray(value.evidenceFiles)
     && value.evidenceFiles.every((file) => (
      isRecord(file)
       && typeof file.id === 'string'
       && typeof file.questionId === 'string'
       && typeof file.name === 'string'
       && typeof file.mediaType === 'string'
       && typeof file.sizeBytes === 'number'
    ))
     && typeof value.gradedAt === 'string'
     && (typeof value.publishedAt === 'string' || value.publishedAt === null);
}

export async function getTeacherExamRoomGrading(
  roomId: string,
): Promise<{ room: TeacherExamGradingRoom; students: TeacherExamGradingStudent[] }> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/grading`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isTeacherExamGradingRoom(body.room)
    || !Array.isArray(body.students)
    || !body.students.every(isTeacherExamGradingStudent)) {
    throw new Error('Phản hồi dữ liệu chấm bài thi không đúng định dạng.');
  }
  return {
    room: body.room,
    students: body.students,
  };
}

export async function saveTeacherExamSessionGrade(
  roomId: string,
  sessionId: string,
  input: {
    questionScores: Record<string, number>;
    questionFeedback: Record<string, string>;
    teacherFeedback: string;
    evidenceFiles: Array<{ questionId: string; file: File }>;
    deletedEvidenceIds: string[];
  },
): Promise<TeacherExamSessionGrade> {
  const formData = new FormData();
  formData.append('questionScores', JSON.stringify(input.questionScores));
  formData.append('questionFeedback', JSON.stringify(input.questionFeedback));
  formData.append('teacherFeedback', input.teacherFeedback);
  formData.append('deletedEvidenceIds', JSON.stringify(input.deletedEvidenceIds));
  input.evidenceFiles.forEach(({ questionId, file }) => {
    formData.append('evidenceQuestionIds', questionId);
    formData.append('evidenceFiles', file);
  });
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/grade`,
    {
      method: 'PUT',
      body: formData,
    },
  );
  const body = await readResponse(response);
  if (!isTeacherExamSessionGrade(body.grade)) {
    throw new Error('Phản hồi lưu điểm thi không đúng định dạng.');
  }
  return body.grade;
}

export async function publishTeacherExamRoomGrades(
  roomId: string,
): Promise<{ publishedCount: number; totalPublishedCount: number; publishedAt: string }> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/publish-grades`,
    { method: 'POST' },
  );
  const body = await readResponse(response);
  if (!isRecord(body.publication)
    || typeof body.publication.publishedCount !== 'number'
    || !Number.isInteger(body.publication.publishedCount)
    || typeof body.publication.totalPublishedCount !== 'number'
    || !Number.isInteger(body.publication.totalPublishedCount)
    || typeof body.publication.publishedAt !== 'string') {
    throw new Error('Phản hồi công bố điểm thi không đúng định dạng.');
  }
  return {
    publishedCount: body.publication.publishedCount,
    totalPublishedCount: body.publication.totalPublishedCount,
    publishedAt: body.publication.publishedAt,
  };
}

export async function downloadTeacherExamSubmissionFile(
  roomId: string,
  sessionId: string,
  fileId: string,
): Promise<Blob> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(fileId)}`,
    { method: 'GET' },
  );
  if (!response.ok) await readResponse(response);
  return response.blob();
}

export async function downloadTeacherExamGradeEvidenceFile(
  roomId: string,
  sessionId: string,
  fileId: string,
): Promise<Blob> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}/sessions/${encodeURIComponent(sessionId)}/grade-files/${encodeURIComponent(fileId)}`,
    { method: 'GET' },
  );
  if (!response.ok) await readResponse(response);
  return response.blob();
}

export async function saveTeacherExamRoom<T extends { id: string }>(room: T, isUpdate = false): Promise<T> {
  const response = await authenticatedFetch(
    isUpdate ? `/api/teacher/exam-rooms/${encodeURIComponent(room.id)}` : '/api/teacher/exam-rooms',
    {
      method: isUpdate ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(room),
    },
  );
  const body = await readResponse(response);
  if (!isRecord(body.room) || typeof body.room.id !== 'string') {
    throw new Error('Phản hồi lưu phòng thi không đúng định dạng.');
  }
  return body.room as T;
}

export async function deleteTeacherExamRoom(roomId: string): Promise<void> {
  const response = await authenticatedFetch(
    `/api/teacher/exam-rooms/${encodeURIComponent(roomId)}`,
    { method: 'DELETE' },
  );
  await readResponse(response);
}

export type StudentExamEventType =
  | 'tab-hidden'
  | 'window-blur'
  | 'fullscreen-exit'
  | 'connection-lost'
  | 'connection-restored';

export interface StudentExamQuestion {
  id: string;
  type: 'multiple-choice' | 'true-false' | 'short-answer' | 'essay';
  question: string;
  options: string[];
  illustration?: {
    dataUrl: string;
    alt: string;
  };
  points: number;
  sectionId: string;
  sectionTitle: string;
  sectionDescription: string;
}

export interface StudentExamRoom {
  id: string;
  classIds: string[];
  code: string;
  title: string;
  subject: string;
  startsAt: string;
  durationMinutes: number;
  inProgressCount: number;
  hasSubmitted: boolean;
  hasTerminated: boolean;
  status: 'scheduled' | 'open' | 'closed' | 'completed';
  instructions: string;
  settings: {
    shuffleQuestions: boolean;
    allowBackNavigation: boolean;
    allowEarlySubmit: boolean;
    requireCamera: boolean;
    requireMicrophone: boolean;
    monitorFace: boolean;
    monitorSpeech: boolean;
    monitorObjectCheck: boolean;
    monitorTabSwitch: boolean;
    monitorConnection: boolean;
    warningThreshold: number;
  };
  examSnapshot: {
    sections: Array<{
      id: string;
      title: string;
      description: string;
      questionIds: string[];
    }>;
    questions: StudentExamQuestion[];
  };
}

function isStudentExamRoom(value: unknown): value is StudentExamRoom {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.code !== 'string'
    || !Array.isArray(value.classIds) || !value.classIds.every((id) => typeof id === 'string')
    || typeof value.title !== 'string' || typeof value.subject !== 'string'
    || typeof value.startsAt !== 'string' || typeof value.durationMinutes !== 'number'
    || !Number.isInteger(value.inProgressCount) || typeof value.hasSubmitted !== 'boolean'
    || typeof value.hasTerminated !== 'boolean'
    || typeof value.instructions !== 'string' || !isRecord(value.settings)
    || !isRecord(value.examSnapshot) || !Array.isArray(value.examSnapshot.questions)) {
    return false;
  }
  const settings = value.settings;
  return ['shuffleQuestions', 'allowBackNavigation', 'allowEarlySubmit', 'requireCamera', 'requireMicrophone',
    'monitorFace', 'monitorSpeech', 'monitorObjectCheck',
    'monitorTabSwitch', 'monitorConnection'].every((key) => typeof settings[key] === 'boolean')
     && Number.isInteger(settings.warningThreshold)
     && ['scheduled', 'open', 'closed', 'completed'].includes(String(value.status))
     && value.examSnapshot.questions.every((question) => isRecord(question)
       && typeof question.id === 'string'
       && ['multiple-choice', 'true-false', 'short-answer', 'essay'].includes(String(question.type))
       && typeof question.question === 'string'
       && Array.isArray(question.options)
       && question.options.every((option) => typeof option === 'string')
       && typeof question.points === 'number'
       && (question.illustration === undefined || isQuestionIllustration(question.illustration))
       && typeof question.sectionId === 'string'
       && typeof question.sectionTitle === 'string'
       && typeof question.sectionDescription === 'string')
     && Array.isArray(value.examSnapshot.sections)
     && value.examSnapshot.sections.every((section) => isRecord(section)
       && typeof section.id === 'string'
       && typeof section.title === 'string'
       && typeof section.description === 'string'
       && Array.isArray(section.questionIds)
       && section.questionIds.every((id) => typeof id === 'string'));
}

export async function listStudentExamRooms(): Promise<StudentExamRoom[]> {
  const response = await authenticatedFetch('/api/student/exam-rooms', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.rooms) || !body.rooms.every(isStudentExamRoom)) {
    throw new Error('Phản hồi danh sách phòng thi không đúng định dạng.');
  }
  return body.rooms;
}

export interface StudentExamReviewQuestion {
  id: string;
  type: 'multiple-choice' | 'true-false' | 'short-answer' | 'essay';
  question: string;
  options: string[];
  correctIndex: number;
  correctAnswer: string;
  correctAnswers?: boolean[];
  explanation: string;
  points: number;
  sectionId: string;
  sectionTitle: string;
  sectionDescription: string;
}

export interface StudentExamResult {
  sessionId: string;
  roomId: string;
  roomCode: string;
  title: string;
  subject: string;
  classId: string;
  className: string;
  academicYear: string;
  startsAt: string;
  semester?: ProgressSemester | null;
  submittedAt: string | null;
  answers: Record<string, string>;
  files: Array<{
    id: string;
    questionNumber: number;
    name: string;
    mediaType: string;
    sizeBytes: number;
  }>;
  questions: StudentExamReviewQuestion[];
  grade: {
    questionScores: Record<string, number>;
    questionFeedback: Record<string, string>;
    totalScore: number;
    teacherFeedback: string;
    evidenceFiles: Array<{
      id: string;
      questionId: string;
      name: string;
      mediaType: string;
      sizeBytes: number;
    }>;
    gradedAt: string;
    isRead: boolean;
  };
}

export interface ExamAppeal {
  id: string;
  sessionId: string;
  examTitle: string;
  subject: string;
  className: string;
  studentName: string | null;
  reason: string;
  status: 'pending' | 'reviewed' | 'rejected';
  teacherResponse: string;
  createdAt: string;
  reviewedAt: string | null;
}

function isExamAppeal(value: unknown): value is ExamAppeal {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.sessionId === 'string'
     && typeof value.examTitle === 'string'
     && typeof value.subject === 'string'
     && typeof value.className === 'string'
     && (typeof value.studentName === 'string' || value.studentName === null)
     && typeof value.reason === 'string'
     && ['pending', 'reviewed', 'rejected'].includes(String(value.status))
     && typeof value.teacherResponse === 'string'
     && typeof value.createdAt === 'string'
     && (typeof value.reviewedAt === 'string' || value.reviewedAt === null);
}

export async function listStudentExamAppeals(): Promise<ExamAppeal[]> {
  const response = await authenticatedFetch('/api/student/exam-appeals', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.appeals) || !body.appeals.every(isExamAppeal)) {
    throw new Error('Phản hồi danh sách yêu cầu phúc khảo không đúng định dạng.');
  }
  return body.appeals;
}

export async function submitStudentExamAppeal(sessionId: string, reason: string): Promise<void> {
  const response = await authenticatedFetch(
    `/api/student/exam-results/${encodeURIComponent(sessionId)}/appeals`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    },
  );
  await readResponse(response);
}

export async function listTeacherExamAppeals(): Promise<ExamAppeal[]> {
  const response = await authenticatedFetch('/api/teacher/exam-appeals', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.appeals) || !body.appeals.every(isExamAppeal)) {
    throw new Error('Phản hồi danh sách yêu cầu phúc khảo không đúng định dạng.');
  }
  return body.appeals;
}

export async function reviewTeacherExamAppeal(
  appealId: string,
  status: 'reviewed' | 'rejected',
  teacherResponse: string,
): Promise<void> {
  const response = await authenticatedFetch(`/api/teacher/exam-appeals/${encodeURIComponent(appealId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, teacherResponse }),
  });
  await readResponse(response);
}

function isStudentExamResult(value: unknown): value is StudentExamResult {
  return isRecord(value)
     && typeof value.sessionId === 'string'
     && typeof value.roomId === 'string'
     && typeof value.roomCode === 'string'
     && typeof value.title === 'string'
     && typeof value.subject === 'string'
     && typeof value.classId === 'string'
     && typeof value.className === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.startsAt === 'string'
     && (value.semester === undefined
      || value.semester === 'Kỳ 1'
      || value.semester === 'Kỳ 2'
      || value.semester === null)
     && (typeof value.submittedAt === 'string' || value.submittedAt === null)
     && isRecord(value.answers)
     && Object.values(value.answers).every((answer) => typeof answer === 'string')
     && Array.isArray(value.files)
     && value.files.every((file) => isRecord(file)
       && typeof file.id === 'string'
       && Number.isInteger(file.questionNumber)
       && typeof file.name === 'string'
       && typeof file.mediaType === 'string'
       && typeof file.sizeBytes === 'number')
     && Array.isArray(value.questions)
     && value.questions.every((question) => isRecord(question)
       && typeof question.id === 'string'
       && ['multiple-choice', 'true-false', 'short-answer', 'essay'].includes(String(question.type))
       && typeof question.question === 'string'
       && Array.isArray(question.options)
       && question.options.every((option) => typeof option === 'string')
       && typeof question.correctIndex === 'number'
       && typeof question.correctAnswer === 'string'
       && (question.correctAnswers === undefined || (
        Array.isArray(question.correctAnswers)
         && question.correctAnswers.every((answer) => typeof answer === 'boolean')
      ))
       && typeof question.explanation === 'string'
       && typeof question.points === 'number'
       && typeof question.sectionId === 'string'
       && typeof question.sectionTitle === 'string'
       && typeof question.sectionDescription === 'string')
     && isRecord(value.grade)
     && isRecord(value.grade.questionScores)
     && Object.values(value.grade.questionScores).every((score) => typeof score === 'number')
     && isRecord(value.grade.questionFeedback)
     && Object.values(value.grade.questionFeedback).every((feedback) => typeof feedback === 'string')
     && typeof value.grade.totalScore === 'number'
     && typeof value.grade.teacherFeedback === 'string'
     && Array.isArray(value.grade.evidenceFiles)
     && value.grade.evidenceFiles.every((file) => isRecord(file)
       && typeof file.id === 'string'
       && typeof file.questionId === 'string'
       && typeof file.name === 'string'
       && typeof file.mediaType === 'string'
       && typeof file.sizeBytes === 'number')
     && typeof value.grade.gradedAt === 'string'
     && typeof value.grade.isRead === 'boolean';
}

export async function listStudentExamResults(): Promise<StudentExamResult[]> {
  const response = await authenticatedFetch('/api/student/exam-results', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.results) || !body.results.every(isStudentExamResult)) {
    throw new Error('Phản hồi danh sách bài thi đã chấm không đúng định dạng.');
  }
  return body.results;
}

export async function markStudentExamResultRead(sessionId: string): Promise<void> {
  const response = await authenticatedFetch(
    `/api/student/exam-results/${encodeURIComponent(sessionId)}/read`,
    { method: 'POST' },
  );
  await readResponse(response);
}

export async function downloadStudentExamResultFile(
  sessionId: string,
  fileId: string,
  gradeEvidence = false,
): Promise<Blob> {
  const fileKind = gradeEvidence ? 'grade-files' : 'files';
  const response = await authenticatedFetch(
    `/api/student/exam-results/${encodeURIComponent(sessionId)}/${fileKind}/${encodeURIComponent(fileId)}`,
    { method: 'GET' },
  );
  if (!response.ok) await readResponse(response);
  return response.blob();
}

export async function startStudentExam(roomId: string): Promise<{ id: string; startedAt: string }> {
  const response = await authenticatedFetch(`/api/student/exam-rooms/${encodeURIComponent(roomId)}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const body = await readResponse(response);
  if (!isRecord(body.session) || typeof body.session.id !== 'string' || typeof body.session.startedAt !== 'string') {
    throw new Error('Phản hồi bắt đầu phiên thi không đúng định dạng.');
  }
  return { id: body.session.id, startedAt: body.session.startedAt };
}

export async function recordStudentExamEvent(
  sessionId: string,
  eventType: StudentExamEventType,
): Promise<{ eventCount: number; needsReview: boolean }> {
  const response = await authenticatedFetch(`/api/student/exam-sessions/${encodeURIComponent(sessionId)}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventType }),
  });
  const body = await readResponse(response);
  if (!Number.isInteger(body.eventCount) || typeof body.needsReview !== 'boolean') {
    throw new Error('Phản hồi ghi nhận sự kiện phòng thi không đúng định dạng.');
  }
  return { eventCount: Number(body.eventCount), needsReview: body.needsReview };
}

export type StudentExamBehaviorEventType =
  | 'tab_hidden'
  | 'face_missing'
  | 'multiple_faces'
  | 'speech_activity';

export interface StudentExamBehaviorEventData {
  event_type: StudentExamBehaviorEventType;
  timestamp: string;
  duration_seconds: number;
}

export async function sendStudentExamBehaviorEvent(
  sessionId: string,
  eventData: StudentExamBehaviorEventData,
): Promise<{ saved: boolean; duplicate: boolean }> {
  const response = await authenticatedFetch(
    `/api/student/exam-sessions/${encodeURIComponent(sessionId)}/behavior-logs`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(eventData),
    },
  );
  const body = await readResponse(response);
  if (typeof body.saved !== 'boolean' || typeof body.duplicate !== 'boolean') {
    throw new Error('Phản hồi ghi nhận hành vi phòng thi không đúng định dạng.');
  }
  return { saved: body.saved, duplicate: body.duplicate };
}

export interface StudentExamObjectCheckInput {
  eventId: string;
  detectedAt: string;
  detection: {
    label: string;
    score: number | null;
    bbox: {
      x: number;
      y: number;
      width: number;
      height: number;
      frameId: string;
      detectionIndex: number;
      frameDetectedCount: number;
      frameQueuedCount: number;
      queuedForCrop: true;
      frameWidth: number;
      frameHeight: number;
      coordinateSpace: 'pixels';
    };
    durationMs: number;
    detectionMs: number;
    cropMs: number;
  };
  image: Blob;
}

export interface StudentExamObjectCheckEvent {
  id: string;
  eventId: string;
  status: 'queued' | 'processing' | 'complete' | 'failed';
  classification: 'PHONE' | 'CALCULATOR' | 'OTHER' | 'UNCERTAIN' | null;
  confidence: number | null;
  reason: string | null;
  reviewStatus: 'PENDING_REVIEW' | 'REVIEWED' | 'NOT_REQUIRED';
  errorCode: string | null;
  sessionStatus?: 'in-progress' | 'review' | 'submitted' | 'terminated';
}

function blobToBase64(blob: Blob) {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  });
}

function isStudentExamObjectCheckEvent(value: unknown): value is StudentExamObjectCheckEvent {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.eventId === 'string'
     && ['queued', 'processing', 'complete', 'failed'].includes(String(value.status))
     && (value.classification === null || ['PHONE', 'CALCULATOR', 'OTHER', 'UNCERTAIN'].includes(String(value.classification)))
     && (value.confidence === null || typeof value.confidence === 'number')
     && (value.reason === null || typeof value.reason === 'string')
     && ['PENDING_REVIEW', 'REVIEWED', 'NOT_REQUIRED'].includes(String(value.reviewStatus))
     && (value.errorCode === null || typeof value.errorCode === 'string')
     && (value.sessionStatus === undefined
      || ['in-progress', 'review', 'submitted', 'terminated'].includes(String(value.sessionStatus)));
}

async function reconcileStudentExamObjectCheck(
  sessionId: string,
  eventId: string,
): Promise<StudentExamObjectCheckEvent> {
  return lookupAmbiguousObjectCheck(eventId, async () => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await authenticatedFetch(
        `/api/student/exam-sessions/${encodeURIComponent(sessionId)}/object-checks/${encodeURIComponent(eventId)}`,
        { signal: controller.signal },
      );
      const body = await readResponse(response);
      if (!isStudentExamObjectCheckEvent(body.event)) {
        throw new Error('Status lookup did not return a valid object-check event.');
      }
      return body.event;
    } finally {
      window.clearTimeout(timeout);
    }
  });
}

export async function getStudentExamObjectCheckStatus(
  sessionId: string,
  eventId: string,
  signal?: AbortSignal,
): Promise<StudentExamObjectCheckEvent> {
  const response = await authenticatedFetch(
    `/api/student/exam-sessions/${encodeURIComponent(sessionId)}/object-checks/${encodeURIComponent(eventId)}`,
    signal ? { signal } : undefined,
  );
  const body = await readResponse(response);
  if (!isStudentExamObjectCheckEvent(body.event) || body.event.eventId !== eventId) {
    throw new Error('Phản hồi trạng thái kiểm tra vật thể không đúng định dạng.');
  }
  return body.event;
}

function cancelledBeforeObjectCheckDelivery() {
  return Object.assign(new Error('Object-check delivery was cancelled before the request was sent.'), {
    code: 'OBJECT_CHECK_CANCELLED_BEFORE_DELIVERY',
  });
}

function linkAbortSignal(controller: AbortController, signal?: AbortSignal) {
  if (!signal) return () => {};
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  return () => signal.removeEventListener('abort', abort);
}

function isAmbiguousObjectCheckFailure(error: unknown, signal: AbortSignal) {
  return signal.aborted
    || !(error instanceof SchoolApiError)
    || error.status >= 500;
}

export async function sendStudentExamObjectCheck(
  sessionId: string,
  input: StudentExamObjectCheckInput,
  requestSignal?: AbortSignal,
): Promise<StudentExamObjectCheckEvent> {
  if (input.image.type !== 'image/jpeg' || input.image.size > 500 * 1024) {
    throw new Error('Ảnh crop cần là JPEG và không vượt quá 500 KiB.');
  }
  if (requestSignal?.aborted) throw cancelledBeforeObjectCheckDelivery();
  const base64 = await blobToBase64(input.image);
  if (requestSignal?.aborted) throw cancelledBeforeObjectCheckDelivery();
  const controller = new AbortController();
  const unlinkAbortSignal = linkAbortSignal(controller, requestSignal);
  const timeoutMs = 75_000;
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  const deadline = Date.now() + timeoutMs;
  let postStarted = false;
  try {
    if (requestSignal?.aborted) throw cancelledBeforeObjectCheckDelivery();
    postStarted = true;
    const response = await authenticatedFetch(
      `/api/student/exam-sessions/${encodeURIComponent(sessionId)}/object-checks`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: input.eventId,
          detectedAt: input.detectedAt,
          detection: input.detection,
          image: { mimeType: input.image.type, base64 },
        }),
        signal: controller.signal,
      },
    );
    const body = await readResponse(response);
    if (!isStudentExamObjectCheckEvent(body.event)) {
      throw new Error('Phản hồi kiểm tra vật thể không đúng định dạng.');
    }
    let event = body.event;
    if (event.eventId !== input.eventId) {
      throw new Error('Phản hồi kiểm tra vật thể không khớp với box nguồn.');
    }
    while (event.status === 'queued' || event.status === 'processing') {
      if (Date.now() >= deadline) throw new Error('Object check timed out before classification completed.');
      await new Promise((resolve) => window.setTimeout(resolve, 500));
      const statusResponse = await authenticatedFetch(
        `/api/student/exam-sessions/${encodeURIComponent(sessionId)}/object-checks/${encodeURIComponent(input.eventId)}`,
        { signal: controller.signal },
      );
      const statusBody = await readResponse(statusResponse);
      if (!isStudentExamObjectCheckEvent(statusBody.event)) {
        throw new Error('Phản hồi trạng thái kiểm tra vật thể không đúng định dạng.');
      }
      event = statusBody.event;
      if (event.eventId !== input.eventId) {
        throw new Error('Trạng thái kiểm tra vật thể không khớp với box nguồn.');
      }
    }
    if (event.status === 'failed') {
      return event;
    }
    return event;
  } catch (error) {
    if (requestSignal?.aborted) {
      if (!postStarted) throw cancelledBeforeObjectCheckDelivery();
      throw error;
    }
    if (!isAmbiguousObjectCheckFailure(error, controller.signal)) throw error;
    try {
      const event = await reconcileStudentExamObjectCheck(sessionId, input.eventId);
      return event;
    } catch (reconciliationError) {
      const originalDetail = error instanceof Error ? error.message : 'unknown request failure';
      const reconciliationDetail = reconciliationError instanceof Error
        ? reconciliationError.message
        : 'unknown status lookup failure';
      throw new Error(
        `Object check delivery is uncertain; one status lookup failed (${reconciliationDetail}). Original request: ${originalDetail}`,
      );
    }
  } finally {
    window.clearTimeout(timeout);
    unlinkAbortSignal();
  }
}

export async function recordStudentExamObjectCropFailure(
  sessionId: string,
  failure: StudentExamObjectCropFailureInput,
  requestSignal?: AbortSignal,
): Promise<StudentExamObjectCheckEvent> {
  if (requestSignal?.aborted) throw cancelledBeforeObjectCheckDelivery();
  const controller = new AbortController();
  const unlinkAbortSignal = linkAbortSignal(controller, requestSignal);
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  let postStarted = false;
  try {
    if (requestSignal?.aborted) throw cancelledBeforeObjectCheckDelivery();
    postStarted = true;
    const response = await authenticatedFetch(
      `/api/student/exam-sessions/${encodeURIComponent(sessionId)}/object-checks/crop-failures`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(failure),
        signal: controller.signal,
      },
    );
    const body = await readResponse(response);
    if (!isStudentExamObjectCheckEvent(body.event)
      || body.event.eventId !== failure.eventId
      || body.event.errorCode !== 'OBJECT_CHECK_CROP_FAILED') {
      throw new Error('Phản hồi ghi nhận crop failure không đúng định dạng.');
    }
    return body.event;
  } catch (error) {
    if (requestSignal?.aborted) {
      if (!postStarted) throw cancelledBeforeObjectCheckDelivery();
      throw error;
    }
    if (!isAmbiguousObjectCheckFailure(error, controller.signal)) throw error;
    try {
      const event = await reconcileStudentExamObjectCheck(sessionId, failure.eventId);
      if (event.errorCode === 'OBJECT_CHECK_CROP_FAILED') return event;
      throw new Error('Status lookup found an event with a different result.');
    } catch (reconciliationError) {
      const originalDetail = error instanceof Error ? error.message : 'unknown request failure';
      const reconciliationDetail = reconciliationError instanceof Error
        ? reconciliationError.message
        : 'unknown status lookup failure';
      throw new Error(
        `Crop failure delivery is uncertain; one status lookup failed (${reconciliationDetail}). Original request: ${originalDetail}`,
      );
    }
  } finally {
    window.clearTimeout(timeout);
    unlinkAbortSignal();
  }
}

export async function createStudentExamMobileUploadSession(
  sessionId: string,
  questionNumber: number,
): Promise<{ token: string; questionNumber: number; expiresAt: string }> {
  const response = await authenticatedFetch(
    `/api/student/exam-sessions/${encodeURIComponent(sessionId)}/mobile-upload-sessions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionNumber }),
    },
  );
  const body = await readResponse(response);
  if (!isRecord(body.uploadSession)
    || typeof body.uploadSession.token !== 'string'
    || body.uploadSession.questionNumber !== questionNumber
    || typeof body.uploadSession.expiresAt !== 'string') {
    throw new Error('Phản hồi tạo mã QR tải ảnh không đúng định dạng.');
  }
  return {
    token: body.uploadSession.token,
    questionNumber,
    expiresAt: body.uploadSession.expiresAt,
  };
}

export async function getStudentExamMobileUploadStatus(
  token: string,
): Promise<{ status: 'pending' } | { status: 'success'; imageUrl: string; name: string }> {
  const response = await authenticatedFetch(
    `/api/check-session?session=${encodeURIComponent(token)}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (body.status === 'pending') return { status: 'pending' };
  if (body.status !== 'success' || typeof body.imageUrl !== 'string' || typeof body.name !== 'string') {
    throw new Error('Phản hồi đồng bộ ảnh điện thoại không đúng định dạng.');
  }
  return { status: 'success', imageUrl: body.imageUrl, name: body.name };
}

export async function deleteStudentExamMobileUpload(sessionId: string, token: string): Promise<void> {
  const response = await authenticatedFetch('/api/delete-temporary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, session: token }),
  });
  await readResponse(response);
}

export async function submitStudentExam(
  sessionId: string,
  answers: Record<number, string>,
  files: Array<{ questionNumber: number; file: File }> = [],
  mobileUploadTokens: string[] = [],
): Promise<{ answered: number; total: number; submittedAt: string }> {
  const headers: Record<string, string> = {};
  let body: BodyInit;
  if (files.length > 0 || mobileUploadTokens.length > 0) {
    const formData = new FormData();
    formData.set('answers', JSON.stringify(answers));
    files.forEach(({ questionNumber, file }) => {
      formData.append('files', file, file.name);
      formData.append('fileQuestionNumbers', String(questionNumber));
    });
    mobileUploadTokens.forEach((token) => formData.append('mobileUploadTokens', token));
    body = formData;
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ answers });
  }
  const response = await authenticatedFetch(`/api/student/exam-sessions/${encodeURIComponent(sessionId)}/submit`, {
    method: 'POST',
    headers,
    body,
  });
  const resultBody = await readResponse(response);
  if (!isRecord(resultBody.result) || !Number.isInteger(resultBody.result.answered)
    || !Number.isInteger(resultBody.result.total) || typeof resultBody.result.submittedAt !== 'string') {
    throw new Error('Phản hồi nộp bài thi không đúng định dạng.');
  }
  return {
    answered: Number(resultBody.result.answered),
    total: Number(resultBody.result.total),
    submittedAt: resultBody.result.submittedAt,
  };
}

export async function getClass(classId: string): Promise<SchoolClass> {
  const response = await authenticatedFetch(`/api/classes/${encodeURIComponent(classId)}`, { method: 'GET' });
  const body = await readResponse(response);
  if (!isSchoolClass(body.class)) {
    throw new Error('Phản hồi chi tiết lớp không đúng định dạng.');
  }
  return body.class;
}

export async function listClassStudents(classId: string): Promise<ClassStudent[]> {
  const response = await authenticatedFetch(`/api/classes/${encodeURIComponent(classId)}/students`, { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.students) || !body.students.every(isClassStudent)) {
    throw new Error('Phản hồi danh sách học sinh không đúng định dạng.');
  }
  return body.students;
}

export async function listClassSubjects(classId: string): Promise<string[]> {
  const response = await authenticatedFetch(`/api/classes/${encodeURIComponent(classId)}/subjects`, { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.subjects) || !body.subjects.every((subject) => typeof subject === 'string')) {
    throw new Error('Phản hồi môn học được phân công không đúng định dạng.');
  }
  return body.subjects;
}

export async function getClassGradebook(
  classId: string,
  academicYear: string,
  semester: string,
  subject: string,
): Promise<GradebookStudent[]> {
  const query = new URLSearchParams({ academicYear, semester, subject });
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/gradebook?${query.toString()}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!Array.isArray(body.students) || !body.students.every(isGradebookStudent)) {
    throw new Error('Phản hồi sổ điểm không đúng định dạng.');
  }
  return body.students;
}

function isClassGradebookSummary(value: unknown): value is ClassGradebookSummary {
  return isRecord(value)
     && (value.average === null || (typeof value.average === 'number'  && Number.isFinite(value.average)))
     && Number.isInteger(value.gradedStudents)
     && Array.isArray(value.concerns)
     && value.concerns.every((concern) => isRecord(concern)
       && typeof concern.studentId === 'string'
       && typeof concern.studentName === 'string'
       && typeof concern.average === 'number'
       && Number.isFinite(concern.average)
       && (concern.previousAverage === null
        || (typeof concern.previousAverage === 'number'  && Number.isFinite(concern.previousAverage)))
       && (concern.kind === 'low' || concern.kind === 'declining'));
}

export async function getClassGradebookSummary(
  classId: string,
  academicYear: string,
  semester: string,
  subject: string,
): Promise<ClassGradebookSummary> {
  const query = new URLSearchParams({ academicYear, semester, subject });
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/gradebook-summary?${query.toString()}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isClassGradebookSummary(body.summary)) {
    throw new Error('Phản hồi tóm tắt sổ điểm không đúng định dạng.');
  }
  return body.summary;
}

function isTeacherProgressAnalysis(value: unknown): value is TeacherProgressAnalysis {
  return isRecord(value)
     && typeof value.classOverview === 'string'
     && typeof value.learningAdvice === 'string'
     && Array.isArray(value.strengths)
     && value.strengths.every((item) => typeof item === 'string')
     && Array.isArray(value.focusAreas)
     && value.focusAreas.every((item) => typeof item === 'string')
     && Array.isArray(value.studentInsights)
     && value.studentInsights.every((item) => isRecord(item)
       && typeof item.studentKey === 'string'
       && ['support', 'steady', 'strong'].includes(String(item.level))
       && typeof item.insight === 'string'
       && Array.isArray(item.evidence)
       && item.evidence.every((evidence) => typeof evidence === 'string'))
     && Array.isArray(value.recommendations)
     && value.recommendations.every((item) => isRecord(item)
       && ['assignment', 'exam', 'review', 'classroom'].includes(String(item.type))
       && typeof item.title === 'string'
       && typeof item.action === 'string'
       && typeof item.reason === 'string')
     && Array.isArray(value.limitations)
     && value.limitations.every((item) => typeof item === 'string');
}

export async function analyzeTeacherClassProgress(
  classId: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<TeacherProgressAnalysisResult> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/progress-analysis`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  const body = await readResponse(response);
  if (!isRecord(body.scope)
    || body.scope.classId !== classId
    || typeof body.scope.className !== 'string'
    || typeof body.scope.academicYear !== 'string'
    || typeof body.scope.semester !== 'string'
    || typeof body.scope.subject !== 'string'
    || typeof body.scope.isHomeroom !== 'boolean'
    || (body.crossSubjectSummary !== null  && (!Array.isArray(body.crossSubjectSummary)
      || !body.crossSubjectSummary.every((item) => isRecord(item)
         && typeof item.subject === 'string'
         && isNumberOrNull(item.classAverage)
         && typeof item.studentsWithGrades === 'number')))
    || !Array.isArray(body.students)
    || !isTeacherProgressAnalysis(body.analysis)) {
    throw new Error('Phản hồi phân tích tiến độ lớp không đúng định dạng.');
  }
  const students = body.students.map((student) => {
    if (!isRecord(student)
      || typeof student.studentId !== 'string'
      || typeof student.fullName !== 'string'
      || typeof student.studentKey !== 'string') {
      throw new Error('Phản hồi danh sách học sinh phân tích không đúng định dạng.');
    }
    return {
      studentId: student.studentId,
      fullName: student.fullName,
      studentKey: student.studentKey,
    };
  });
  return {
    scope: {
      classId,
      className: body.scope.className,
      academicYear: body.scope.academicYear,
      semester: body.scope.semester,
      subject: body.scope.subject,
      isHomeroom: body.scope.isHomeroom,
    },
    crossSubjectSummary: Array.isArray(body.crossSubjectSummary)
      ? body.crossSubjectSummary.map((item) => ({
        subject: String(item.subject),
        classAverage: isNumberOrNull(item.classAverage) ? item.classAverage : null,
        studentsWithGrades: Number(item.studentsWithGrades),
      }))
      : null,
    students,
    analysis: body.analysis,
  };
}

export async function getHomeroomClassGradeSummary(
  classId: string,
  academicYear: string,
  semester: string,
): Promise<HomeroomGradeSummary> {
  const query = new URLSearchParams({ academicYear, semester });
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/homeroom-gradebook?${query.toString()}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isHomeroomGradeSummary(body.summary, classId, academicYear, semester)) {
    throw new Error('Phản hồi tổng hợp điểm lớp chủ nhiệm không đúng định dạng.');
  }
  return body.summary;
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === 'number'  && Number.isFinite(value));
}

function isTermGrades(value: unknown): value is TermGrades {
  return isRecord(value)
     && Array.isArray(value.regular)
     && value.regular.length === 4
     && value.regular.every(isNumberOrNull)
     && isNumberOrNull(value.midterm)
     && isNumberOrNull(value.final);
}

function isGradebookStudent(value: unknown): value is GradebookStudent {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.fullName === 'string'
     && typeof value.email === 'string'
     && (typeof value.grade === 'string' || value.grade === null)
     && (typeof value.studentNumber === 'string' || value.studentNumber === null)
     && isTermGrades(value.grades)
     && isNumberOrNull(value.confirmedAverage)
     && isNumberOrNull(value.previousConfirmedAverage)
     && Array.isArray(value.averageHistory)
     && value.averageHistory.every((snapshot) => isRecord(snapshot)
       && typeof snapshot.average === 'number'
       && Number.isFinite(snapshot.average)
       && typeof snapshot.recordedAt === 'string')
     && isRecord(value.assignments)
     && typeof value.assignments.total === 'number'
     && typeof value.assignments.submitted === 'number'
     && typeof value.assignments.overdueMissing === 'number';
}

async function parseAssignmentResponse(response: Response): Promise<Record<string, unknown>> {
  const body = await readResponse(response);
  return body;
}

function isClassAssignment(value: unknown): value is ClassAssignment {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.title === 'string'
     && typeof value.descriptionPreview === 'string'
     && typeof value.description === 'string'
     && typeof value.subject === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.dueAt === 'string'
     && (value.createdAt === undefined || typeof value.createdAt === 'string')
     && typeof value.studentCount === 'number'
     && typeof value.submittedCount === 'number'
     && Array.isArray(value.students)
     && value.students.every((student) => isRecord(student)
       && typeof student.id === 'string'
       && typeof student.fullName === 'string'
       && (student.submittedAt === null || typeof student.submittedAt === 'string')
       && (student.score === null || (typeof student.score === 'number'  && Number.isFinite(student.score)))
       && (student.gradedAt === null || typeof student.gradedAt === 'string'));
}

function isClassAssignmentSummary(value: unknown): value is ClassAssignmentSummary {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.title === 'string'
     && typeof value.subject === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.dueAt === 'string'
     && (value.createdAt === undefined || typeof value.createdAt === 'string')
     && typeof value.studentCount === 'number'
     && typeof value.submittedCount === 'number'
     && typeof value.gradedCount === 'number'
     && typeof value.ungradedCount === 'number'
     && (value.latestUngradedSubmissionAt === null || typeof value.latestUngradedSubmissionAt === 'string')
     && (value.latestGradedAt === null || typeof value.latestGradedAt === 'string');
}

function isAssignmentSubmission(value: unknown): value is AssignmentSubmission {
  return isRecord(value)
     && typeof value.studentId === 'string'
     && typeof value.studentName === 'string'
     && (value.responseText === null || typeof value.responseText === 'string')
     && Array.isArray(value.files)
     && value.files.every(isAssignmentSubmissionFile)
     && (value.submittedAt === null || typeof value.submittedAt === 'string')
     && (value.score === null || (typeof value.score === 'number'  && Number.isFinite(value.score)))
     && typeof value.teacherFeedback === 'string'
     && isNumberRecord(value.questionScores)
     && isStringRecord(value.questionFeedback)
     && (value.gradedAt === null || typeof value.gradedAt === 'string')
}

function isAssignmentSubmissionSummary(value: unknown): value is AssignmentSubmissionSummary {
  return isRecord(value)
     && typeof value.studentId === 'string'
     && typeof value.studentName === 'string'
     && (value.submittedAt === null || typeof value.submittedAt === 'string')
     && (value.score === null || (typeof value.score === 'number'  && Number.isFinite(value.score)))
     && (value.gradedAt === null || typeof value.gradedAt === 'string');
}

function isAssignmentSubmissionFile(value: unknown): value is AssignmentSubmissionFile {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.name === 'string'
     && typeof value.mediaType === 'string'
     && typeof value.sizeBytes === 'number';
}

function isSubmittedAssignmentResult(value: unknown): value is SubmittedAssignmentResult {
  return isRecord(value)
     && typeof value.assignmentId === 'string'
     && typeof value.responseText === 'string'
     && typeof value.submittedAt === 'string'
     && Array.isArray(value.files)
     && value.files.every(isAssignmentSubmissionFile);
}

export async function saveStudentGrades(
  classId: string,
  studentId: string,
  payload: {
    academicYear: string;
    semester: string;
    subject: string;
    regular: (number | null)[];
    midterm: number | null;
    final: number | null;
  },
): Promise<number | null> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/gradebook/${encodeURIComponent(studentId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  const body = await readResponse(response);
  if (body.average !== null  && (typeof body.average !== 'number' || !Number.isFinite(body.average))) {
    throw new Error('Phản hồi điểm TBM đã lưu không đúng định dạng.');
  }
  return body.average;
}

export async function saveClassGradebook(
  classId: string,
  payload: {
    academicYear: string;
    semester: string;
    subject: string;
    entries: Array<{
      studentId: string;
      regular: (number | null)[];
      midterm: number | null;
      final: number | null;
    }>;
  },
): Promise<Array<{ studentId: string; average: number | null }>> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/gradebook`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  const body = await readResponse(response);
  if (!Array.isArray(body.saved) || !body.saved.every((item) => (
    isRecord(item)
     && typeof item.studentId === 'string'
     && isNumberOrNull(item.average)
  ))) {
    throw new Error('Phản hồi lưu bảng điểm không đúng định dạng.');
  }
  return body.saved;
}

export async function listClassAssignments(
  classId: string,
  academicYear: string,
  semester: string,
  subject: string,
): Promise<ClassAssignment[]> {
  const query = new URLSearchParams({ academicYear, semester, subject });
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments?${query.toString()}`,
    { method: 'GET' },
  );
  const body = await parseAssignmentResponse(response);
  if (!Array.isArray(body.assignments) || !body.assignments.every(isClassAssignment)) {
    throw new Error('Phản hồi danh sách bài tập không đúng định dạng.');
  }
  return body.assignments;
}

export async function listClassAssignmentSummaries(
  classId: string,
  academicYear: string,
  semester: string,
  subject: string,
): Promise<ClassAssignmentSummary[]> {
  const query = new URLSearchParams({ academicYear, semester, subject });
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignment-summaries?${query.toString()}`,
    { method: 'GET' },
  );
  const body = await parseAssignmentResponse(response);
  if (!Array.isArray(body.assignments) || !body.assignments.every(isClassAssignmentSummary)) {
    throw new Error('Phản hồi tóm tắt bài tập không đúng định dạng.');
  }
  return body.assignments;
}

export async function listClassStudentAssignmentSummaries(
  classId: string,
  studentId: string,
  academicYear: string,
  semester: string,
  subject: string,
): Promise<ClassStudentAssignmentSummary[]> {
  const query = new URLSearchParams({ academicYear, semester, subject });
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/students/${encodeURIComponent(studentId)}/assignment-summaries?${query.toString()}`,
    { method: 'GET' },
  );
  const body = await parseAssignmentResponse(response);
  if (!Array.isArray(body.assignments) || !body.assignments.every((assignment) => (
    isRecord(assignment)
     && typeof assignment.id === 'string'
     && typeof assignment.title === 'string'
     && typeof assignment.subject === 'string'
     && typeof assignment.dueAt === 'string'
     && (assignment.submittedAt === null || typeof assignment.submittedAt === 'string')
     && (assignment.score === null || (typeof assignment.score === 'number'  && Number.isFinite(assignment.score)))
     && (assignment.gradedAt === null || typeof assignment.gradedAt === 'string')
  ))) {
    throw new Error('Phản hồi tiến độ bài tập học sinh không đúng định dạng.');
  }
  return body.assignments;
}

export async function getClassAssignmentDescription(classId: string, assignmentId: string): Promise<string> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}/detail`,
    { method: 'GET' },
  );
  const body = await parseAssignmentResponse(response);
  if (!isRecord(body.assignment) || body.assignment.id !== assignmentId
    || typeof body.assignment.description !== 'string') {
    throw new Error('Phản hồi nội dung bài tập không đúng định dạng.');
  }
  return body.assignment.description;
}

export async function listClassAssignmentSubmissions(
  classId: string,
  assignmentId: string,
): Promise<AssignmentSubmission[]> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}/submissions`,
    { method: 'GET' },
  );
  const body = await parseAssignmentResponse(response);
  if (body.assignmentId !== assignmentId
    || !Array.isArray(body.submissions)
    || !body.submissions.every(isAssignmentSubmission)) {
    throw new Error('Phản hồi danh sách bài nộp không đúng định dạng.');
  }
  return body.submissions;
}

export async function listClassAssignmentSubmissionSummaries(
  classId: string,
  assignmentId: string,
): Promise<AssignmentSubmissionSummary[]> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}/submission-summaries`,
    { method: 'GET' },
  );
  const body = await parseAssignmentResponse(response);
  if (body.assignmentId !== assignmentId
    || !Array.isArray(body.submissions)
    || !body.submissions.every(isAssignmentSubmissionSummary)) {
    throw new Error('Phản hồi tóm tắt bài nộp không đúng định dạng.');
  }
  return body.submissions;
}

export async function getClassAssignmentSubmission(
  classId: string,
  assignmentId: string,
  studentId: string,
): Promise<AssignmentSubmission> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}/submissions/${encodeURIComponent(studentId)}`,
    { method: 'GET' },
  );
  const body = await parseAssignmentResponse(response);
  if (!isAssignmentSubmission(body.submission)) {
    throw new Error('Phản hồi bài nộp chi tiết không đúng định dạng.');
  }
  return body.submission;
}

export async function saveClassAssignmentGrade(
  classId: string,
  assignmentId: string,
  studentId: string,
  input: {
    score: number;
    teacherFeedback: string;
    questionScores?: Record<string, number>;
    questionFeedback?: Record<string, string>;
  },
): Promise<{
  score: number;
  teacherFeedback: string;
  questionScores: Record<string, number>;
  questionFeedback: Record<string, string>;
  gradedAt: string;
}> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}`
      + `/submissions/${encodeURIComponent(studentId)}/grade`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  const body = await parseAssignmentResponse(response);
  const grade = body.grade;
  if (!isRecord(grade)
    || typeof grade.score !== 'number'
    || typeof grade.teacherFeedback !== 'string'
    || !isNumberRecord(grade.questionScores)
    || !isStringRecord(grade.questionFeedback)
    || typeof grade.gradedAt !== 'string') {
    throw new Error('Phản hồi lưu điểm không đúng định dạng.');
  }
  return {
    score: grade.score,
    teacherFeedback: grade.teacherFeedback,
    questionScores: grade.questionScores,
    questionFeedback: grade.questionFeedback,
    gradedAt: grade.gradedAt,
  };
}

export async function createClassAssignment(
  classId: string,
  input: {
    academicYear: string;
    semester: string;
    subject: string;
    chapter?: string;
    lesson?: string;
    period?: string | null;
    title: string;
    description: string;
    dueAt: string;
  },
): Promise<void> {
  const response = await authenticatedFetch(`/api/classes/${encodeURIComponent(classId)}/assignments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  await readResponse(response);
}

export async function updateClassAssignment(
  classId: string,
  assignmentId: string,
  input: {
    title: string;
    description: string;
    chapter: string;
    lesson: string;
    period: string | null;
    dueAt: string;
  },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function deleteClassAssignment(
  classId: string,
  assignmentId: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function renameClassAssignmentChapter(
  classId: string,
  chapter: string,
  input: { academicYear: string; semester: string; subject: string; newChapter: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignment-chapters/${encodeURIComponent(chapter)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function deleteClassAssignmentChapter(
  classId: string,
  chapter: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignment-chapters/${encodeURIComponent(chapter)}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function renameClassAssignmentLesson(
  classId: string,
  chapter: string,
  lesson: string,
  input: { academicYear: string; semester: string; subject: string; newLesson: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignment-chapters/${encodeURIComponent(chapter)}`
      + `/lessons/${encodeURIComponent(lesson)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function deleteClassAssignmentLesson(
  classId: string,
  chapter: string,
  lesson: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/assignment-chapters/${encodeURIComponent(chapter)}`
      + `/lessons/${encodeURIComponent(lesson)}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

interface RawClassLearningResource {
  id: string;
  class_id: string;
  subject: string;
  academic_year: string;
  semester: string;
  chapter: string;
  lesson: string;
  period: string | null;
  title: string;
  resource_type: LearningResourceType;
  resource_type_custom: string;
  link_url: string;
  content: string;
  editor_document: LessonEditorDocument | null;
  note: string;
  source_type: LearningResourceSourceType;
  author: string;
  source_url: string;
  license_type: string;
  copyright_status: LearningResourceCopyrightStatus;
  access_scope: LearningResourceAccessScope;
  ai_processing_allowed: boolean;
  rights_notes: string;
  created_at: string;
  files: LearningResourceFile[];
  textbook_metadata?: TextbookMetadataRecord | null;
}

type RawClassLearningResourceSummary = Omit<RawClassLearningResource, 'content' | 'editor_document'>;

function isLearningResourceFile(value: unknown): value is LearningResourceFile {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.name === 'string'
     && typeof value.mediaType === 'string'
     && typeof value.sizeBytes === 'number';
}

function isClassLearningResource(value: unknown): value is RawClassLearningResource {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.class_id === 'string'
     && typeof value.subject === 'string'
     && typeof value.academic_year === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.title === 'string'
     && isLearningResourceType(value.resource_type)
     && typeof value.resource_type_custom === 'string'
     && typeof value.link_url === 'string'
     && typeof value.content === 'string'
     && (value.editor_document === null || isLessonEditorDocument(value.editor_document))
     && typeof value.note === 'string'
     && isLearningResourceRights(value)
     && typeof value.created_at === 'string'
     && Array.isArray(value.files)
     && value.files.every(isLearningResourceFile)
     && (value.textbook_metadata === undefined
      || value.textbook_metadata === null
      || isTextbookMetadataRecord(value.textbook_metadata));
}

function isClassLearningResourceSummary(value: unknown): value is RawClassLearningResourceSummary {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.class_id === 'string'
     && typeof value.subject === 'string'
     && typeof value.academic_year === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.title === 'string'
     && isLearningResourceType(value.resource_type)
     && typeof value.resource_type_custom === 'string'
     && typeof value.link_url === 'string'
     && typeof value.note === 'string'
     && isLearningResourceRights(value)
     && typeof value.created_at === 'string'
     && Array.isArray(value.files)
     && value.files.every(isLearningResourceFile)
     && (value.textbook_metadata === undefined
      || value.textbook_metadata === null
      || isTextbookMetadataRecord(value.textbook_metadata));
}

const textbookFields: TextbookMetadataField[] = [
  'series', 'subject', 'grade', 'volume', 'title', 'author', 'publisher',
];

function isTextbookMetadataEvidence(value: unknown): value is TextbookMetadataEvidence {
  return isRecord(value)
     && (value.extractedValue === null || typeof value.extractedValue === 'string')
     && typeof value.finalValue === 'string'
     && ['pdf_metadata', 'pdf_text', 'ocr', 'teacher', 'none'].includes(String(value.source))
     && typeof value.method === 'string'
     && (value.page === null || (Number.isInteger(value.page)  && Number(value.page) > 0))
     && ['system_found', 'teacher_edited', 'teacher_confirmed', 'unverified'].includes(String(value.status))
     && (value.extractedAt === null || typeof value.extractedAt === 'string')
     && typeof value.extractorVersion === 'string'
     && (value.finalSource === null || typeof value.finalSource === 'string')
     && typeof value.confirmed === 'boolean';
}

function isTextbookMetadataFields(value: unknown): value is TextbookMetadataFields {
  return isRecord(value)  && textbookFields.every((field) => isTextbookMetadataEvidence(value[field]));
}

function isTextbookMetadataPreview(value: unknown): value is TextbookMetadataPreview {
  if (!isRecord(value)
    || !isTextbookMetadataFields(value.fields)
    || !isRecord(value.pdfInfo)
    || typeof value.pageCount !== 'number'
    || !Number.isInteger(value.pageCount)
    || !Array.isArray(value.ocrPages)
    || !value.ocrPages.every((page) => Number.isInteger(page)  && page > 0)
    || typeof value.extractorVersion !== 'string') {
    return false;
  }
  const pdfInfo = value.pdfInfo;
  return ['Title', 'Author', 'Creator', 'Producer', 'CreationDate', 'ModDate', 'Subject', 'Keywords']
    .every((field) => pdfInfo[field] === null || typeof pdfInfo[field] === 'string');
}

function isTextbookMetadataRecord(value: unknown): value is TextbookMetadataRecord {
  return isRecord(value)
     && typeof value.fileId === 'string'
     && isTextbookMetadataPreview(value.metadata);
}

function isLearningResourceRights(value: Record<string, unknown>): boolean {
  const sourceType = value.source_type ?? value.sourceType;
  const sourceUrl = value.source_url ?? value.sourceUrl;
  const licenseType = value.license_type ?? value.licenseType;
  const copyrightStatus = value.copyright_status ?? value.copyrightStatus;
  const accessScope = value.access_scope ?? value.accessScope;
  const aiProcessingAllowed = value.ai_processing_allowed ?? value.aiProcessingAllowed;
  const rightsNotes = value.rights_notes ?? value.rightsNotes;
  return ['unknown', 'self_authored', 'open_license', 'licensed', 'third_party_basis', 'external_link']
    .includes(String(sourceType))
     && typeof value.author === 'string'
     && typeof sourceUrl === 'string'
     && typeof licenseType === 'string'
     && ['unknown', 'teacher_declared'].includes(String(copyrightStatus))
     && ['personal', 'class'].includes(String(accessScope))
     && typeof aiProcessingAllowed === 'boolean'
     && typeof rightsNotes === 'string';
}

function mapClassLearningResource(value: RawClassLearningResource): ClassLearningResource {
  return {
    id: value.id,
    classId: value.class_id,
    subject: value.subject,
    academicYear: value.academic_year,
    semester: value.semester,
    chapter: value.chapter,
    lesson: value.lesson,
    period: value.period,
    title: value.title,
    resourceType: value.resource_type,
    resourceTypeCustom: value.resource_type_custom,
    linkUrl: value.link_url,
    content: value.content,
    editorDocument: value.editor_document,
    note: value.note,
    sourceType: value.source_type,
    author: value.author,
    sourceUrl: value.source_url,
    licenseType: value.license_type,
    copyrightStatus: value.copyright_status,
    accessScope: value.access_scope,
    aiProcessingAllowed: value.ai_processing_allowed,
    rightsNotes: value.rights_notes,
    createdAt: value.created_at,
    files: value.files,
    textbookMetadata: value.textbook_metadata ?? null,
  };
}

function mapClassLearningResourceSummary(value: RawClassLearningResourceSummary): ClassLearningResourceSummary {
  return {
    id: value.id,
    classId: value.class_id,
    subject: value.subject,
    academicYear: value.academic_year,
    semester: value.semester,
    chapter: value.chapter,
    lesson: value.lesson,
    period: value.period,
    title: value.title,
    resourceType: value.resource_type,
    resourceTypeCustom: value.resource_type_custom,
    linkUrl: value.link_url,
    note: value.note,
    sourceType: value.source_type,
    author: value.author,
    sourceUrl: value.source_url,
    licenseType: value.license_type,
    copyrightStatus: value.copyright_status,
    accessScope: value.access_scope,
    aiProcessingAllowed: value.ai_processing_allowed,
    rightsNotes: value.rights_notes,
    createdAt: value.created_at,
    files: value.files,
    textbookMetadata: value.textbook_metadata ?? null,
  };
}

export async function listClassLearningResources(classId: string): Promise<ClassLearningResource[]> {
  const response = await authenticatedFetch(`/api/classes/${encodeURIComponent(classId)}/resources`, { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.resources) || !body.resources.every(isClassLearningResource)) {
    throw new Error('Phản hồi tài liệu lớp không đúng định dạng.');
  }
  return body.resources.map(mapClassLearningResource);
}

export async function listClassLearningResourceSummaries(
  classId: string,
  limit?: number,
): Promise<ClassLearningResourceSummary[]> {
  const query = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`;
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resource-summaries${query}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!Array.isArray(body.resources) || !body.resources.every(isClassLearningResourceSummary)) {
    throw new Error('Phản hồi tóm tắt tài liệu lớp không đúng định dạng.');
  }
  return body.resources.map(mapClassLearningResourceSummary);
}

export async function getClassLearningResource(classId: string, resourceId: string): Promise<ClassLearningResource> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resources/${encodeURIComponent(resourceId)}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isClassLearningResource(body.resource)) {
    throw new Error('Phản hồi tài liệu lớp không đúng định dạng.');
  }
  return mapClassLearningResource(body.resource);
}

export async function previewTextbookMetadata(file: File): Promise<TextbookMetadataPreview> {
  const formData = new FormData();
  formData.set('file', file, file.name);
  const response = await authenticatedFetch(
    '/api/resources/textbook-metadata-preview',
    { method: 'POST', body: formData },
  );
  const body = await readResponse(response);
  if (!isTextbookMetadataPreview(body.metadata)) {
    throw new Error('Phản hồi nhận diện metadata sách giáo khoa không đúng định dạng.');
  }
  return body.metadata;
}

export async function listClassLearningResourceChapters(
  classId: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<string[]> {
  const query = new URLSearchParams(input);
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resource-chapters?${query.toString()}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!Array.isArray(body.chapters)
    || !body.chapters.every((chapter) => typeof chapter === 'string'  && chapter.trim())) {
    throw new Error('Phản hồi danh sách chương lớp không đúng định dạng.');
  }
  return body.chapters;
}

export async function createClassLearningResourceChapter(
  classId: string,
  input: { academicYear: string; semester: string; subject: string; chapter: string },
): Promise<string> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resource-chapters`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  const body = await readResponse(response);
  if (typeof body.chapter !== 'string' || !body.chapter.trim()) {
    throw new Error('Phản hồi lưu chương lớp không đúng định dạng.');
  }
  return body.chapter;
}

export async function renameClassLearningResourceChapter(
  classId: string,
  chapter: string,
  input: { academicYear: string; semester: string; subject: string; newChapter: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resource-chapters/${encodeURIComponent(chapter)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function deleteClassLearningResourceChapter(
  classId: string,
  chapter: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resource-chapters/${encodeURIComponent(chapter)}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function renameClassLearningResourceLesson(
  classId: string,
  chapter: string,
  lesson: string,
  input: { academicYear: string; semester: string; subject: string; newLesson: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resource-chapters/${encodeURIComponent(chapter)}`
      + `/lessons/${encodeURIComponent(lesson)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function deleteClassLearningResourceLesson(
  classId: string,
  chapter: string,
  lesson: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resource-chapters/${encodeURIComponent(chapter)}`
      + `/lessons/${encodeURIComponent(lesson)}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function deleteClassLearningResource(
  classId: string,
  resourceId: string,
  input: { academicYear: string; semester: string; subject: string },
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resources/${encodeURIComponent(resourceId)}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  await readResponse(response);
}

export async function createClassLearningResource(
  classId: string,
  input: {
    academicYear: string;
    semester: string;
    subject: string;
    chapter: string;
    lesson: string;
    period: string | null;
    title: string;
    resourceType: LearningResourceType;
    resourceTypeCustom?: string;
    linkUrl?: string;
    content: string;
    note: string;
    editorDraftId?: string;
  }  & Partial<LearningResourceRightsInput>,
): Promise<void> {
  const response = await authenticatedFetch(`/api/classes/${encodeURIComponent(classId)}/resources`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  await readResponse(response);
}

export interface TeacherLessonDraft {
  id: string;
  title: string;
  editor_document: LessonEditorDocument;
  updated_at: string;
  generation?: {
    runId: string;
    attemptId: string;
    outputId: string;
    revisionId: string;
    manifestHash: string;
  } | null;
}

export interface TeacherLessonDraftGeneration {
  runId: string;
  attemptId: string;
  outputId: string;
  revisionId: string;
}

export interface TeacherLessonDraftContentVersion {
  revisionId: string;
  revisionNo: number;
  title: string;
  editorDocument: LessonEditorDocument;
  createdAt: string;
}

function isTeacherLessonDraft(value: unknown): value is TeacherLessonDraft {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.title === 'string'
     && isLessonEditorDocument(value.editor_document)
     && typeof value.updated_at === 'string'
     && (value.generation === undefined || value.generation === null
      || (isRecord(value.generation)
         && typeof value.generation.runId === 'string'
         && typeof value.generation.attemptId === 'string'
         && typeof value.generation.outputId === 'string'
         && typeof value.generation.revisionId === 'string'
         && typeof value.generation.manifestHash === 'string'));
}

export async function getTeacherLessonDraft(draftId: string): Promise<TeacherLessonDraft> {
  const response = await authenticatedFetch(`/api/teacher/lesson-drafts/${encodeURIComponent(draftId)}`, {
    method: 'GET',
  });
  const body = await readResponse(response);
  if (!isTeacherLessonDraft(body.draft)) throw new Error('Phản hồi tải bản nháp bài giảng không đúng định dạng.');
  return body.draft;
}

export async function listTeacherLessonDraftContentVersions(
  draftId: string,
): Promise<TeacherLessonDraftContentVersion[]> {
  const response = await authenticatedFetch(
    `/api/teacher/lesson-drafts/${encodeURIComponent(draftId)}/versions`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isRecord(body) || !Array.isArray(body.versions)) {
    throw new Error('Phản hồi lịch sử phiên bản bài giảng không hợp lệ.');
  }
  const versions: TeacherLessonDraftContentVersion[] = [];
  for (const version of body.versions) {
    if (!(
      isRecord(version)
       && typeof version.revisionId === 'string'
       && typeof version.revisionNo === 'number'
       && typeof version.title === 'string'
       && isLessonEditorDocument(version.editorDocument)
       && typeof version.createdAt === 'string'
    )) {
      throw new Error('Phản hồi lịch sử phiên bản bài giảng không hợp lệ.');
    }
    versions.push({
      revisionId: version.revisionId,
      revisionNo: version.revisionNo,
      title: version.title,
      editorDocument: version.editorDocument,
      createdAt: version.createdAt,
    });
  }
  return versions;
}

export async function createTeacherLessonDraft(input: {
  title: string;
  editorDocument: LessonEditorDocument;
  generation?: TeacherLessonDraftGeneration;
}): Promise<TeacherLessonDraft> {
  const response = await authenticatedFetch('/api/teacher/lesson-drafts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await readResponse(response);
  if (!isTeacherLessonDraft(body.draft)) throw new Error('Phản hồi lưu bản nháp bài giảng không đúng định dạng.');
  return body.draft;
}

export async function updateTeacherLessonDraft(
  draftId: string,
  input: { title: string; editorDocument: LessonEditorDocument; generation?: TeacherLessonDraftGeneration },
): Promise<TeacherLessonDraft> {
  const response = await authenticatedFetch(`/api/teacher/lesson-drafts/${encodeURIComponent(draftId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await readResponse(response);
  if (!isTeacherLessonDraft(body.draft)) throw new Error('Phản hồi cập nhật bản nháp bài giảng không đúng định dạng.');
  return body.draft;
}

export async function uploadTeacherLessonDraftImage(
  draftId: string,
  file: File,
): Promise<{ id: string; src: string; name: string; mediaType: string; sizeBytes: number }> {
  const uploadFile = await prepareLessonImageUpload(file);
  const formData = new FormData();
  formData.set('file', uploadFile);
  const response = await authenticatedFetch(
    `/api/teacher/lesson-drafts/${encodeURIComponent(draftId)}/assets`,
    { method: 'POST', body: formData },
  );
  const body = await readResponse(response);
  const asset = body.asset;
  if (!isRecord(asset)
    || typeof asset.id !== 'string'
    || typeof asset.src !== 'string'
    || typeof asset.name !== 'string'
    || typeof asset.mediaType !== 'string'
    || typeof asset.sizeBytes !== 'number') {
    throw new Error('Phản hồi tải ảnh bài giảng không đúng định dạng.');
  }
  cacheLessonImagePreview(asset.src, uploadFile);
  return {
    id: asset.id,
    src: asset.src,
    name: asset.name,
    mediaType: asset.mediaType,
    sizeBytes: asset.sizeBytes,
  };
}

export async function updateClassLearningResource(
  classId: string,
  resourceId: string,
  input: {
    academicYear: string;
    semester: string;
    subject: string;
    chapter: string;
    lesson: string;
    period: string | null;
    title: string;
    resourceType: LearningResourceType;
    resourceTypeCustom?: string;
    linkUrl?: string;
    content: string;
    note: string;
    fileName?: string;
    file?: File;
    editorDocument?: LessonEditorDocument;
  }  & Partial<LearningResourceRightsInput>,
): Promise<void> {
  const formData = new FormData();
  formData.set('academicYear', input.academicYear);
  formData.set('semester', input.semester);
  formData.set('subject', input.subject);
  formData.set('chapter', input.chapter);
  formData.set('lesson', input.lesson);
  formData.set('period', input.period ?? '');
  formData.set('title', input.title);
  formData.set('resourceType', input.resourceType);
  formData.set('resourceTypeCustom', input.resourceTypeCustom ?? '');
  formData.set('linkUrl', input.linkUrl ?? '');
  formData.set('content', input.content);
  formData.set('note', input.note);
  formData.set('sourceType', input.sourceType ?? 'unknown');
  formData.set('author', input.author ?? '');
  formData.set('sourceUrl', input.sourceUrl ?? '');
  formData.set('licenseType', input.licenseType ?? '');
  formData.set('copyrightStatus', input.copyrightStatus ?? 'unknown');
  formData.set('accessScope', input.accessScope ?? 'class');
  formData.set('aiProcessingAllowed', String(input.aiProcessingAllowed ?? false));
  formData.set('rightsNotes', input.rightsNotes ?? '');
  if (input.editorDocument) formData.set('editorDocument', JSON.stringify(input.editorDocument));
  if (input.fileName !== undefined) formData.set('fileName', input.fileName);
  if (input.file) formData.set('file', input.file, input.file.name);
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resources/${encodeURIComponent(resourceId)}`,
    {
      method: 'PUT',
      body: formData,
    },
  );
  await readResponse(response);
}

export async function uploadClassLearningResourceImage(
  classId: string,
  resourceId: string,
  file: File,
): Promise<{ id: string; src: string; name: string; mediaType: string; sizeBytes: number }> {
  const uploadFile = await prepareLessonImageUpload(file);
  const formData = new FormData();
  formData.set('file', uploadFile);
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resources/${encodeURIComponent(resourceId)}/assets`,
    { method: 'POST', body: formData },
  );
  const body = await readResponse(response);
  const asset = body.asset;
  if (!isRecord(asset)
    || typeof asset.id !== 'string'
    || typeof asset.src !== 'string'
    || typeof asset.name !== 'string'
    || typeof asset.mediaType !== 'string'
    || typeof asset.sizeBytes !== 'number') {
    throw new Error('Phản hồi tải ảnh bài giảng không đúng định dạng.');
  }
  cacheLessonImagePreview(asset.src, uploadFile);
  return {
    id: asset.id,
    src: asset.src,
    name: asset.name,
    mediaType: asset.mediaType,
    sizeBytes: asset.sizeBytes,
  };
}

export async function uploadClassLearningResource(
  classId: string,
  input: {
    academicYear: string;
    semester: string;
    subject: string;
    chapter: string;
    lesson: string;
    period: string | null;
    title: string;
    resourceType: LearningResourceType;
    resourceTypeCustom?: string;
    linkUrl?: string;
    note: string;
    file: File;
    textbookMetadata?: TextbookMetadataSubmission;
  }  & Partial<LearningResourceRightsInput>,
): Promise<void> {
  const formData = new FormData();
  formData.set('academicYear', input.academicYear);
  formData.set('semester', input.semester);
  formData.set('subject', input.subject);
  formData.set('chapter', input.chapter);
  formData.set('lesson', input.lesson);
  formData.set('period', input.period ?? '');
  formData.set('title', input.title);
  formData.set('resourceType', input.resourceType);
  formData.set('resourceTypeCustom', input.resourceTypeCustom ?? '');
  formData.set('linkUrl', input.linkUrl ?? '');
  formData.set('note', input.note);
  formData.set('sourceType', input.sourceType ?? 'unknown');
  formData.set('author', input.author ?? '');
  formData.set('sourceUrl', input.sourceUrl ?? '');
  formData.set('licenseType', input.licenseType ?? '');
  formData.set('copyrightStatus', input.copyrightStatus ?? 'unknown');
  formData.set('accessScope', input.accessScope ?? 'class');
  formData.set('aiProcessingAllowed', String(input.aiProcessingAllowed ?? false));
  formData.set('rightsNotes', input.rightsNotes ?? '');
  if (input.textbookMetadata) formData.set('textbookMetadata', JSON.stringify(input.textbookMetadata));
  formData.set('file', input.file, input.file.name);
  const response = await authenticatedFetch(`/api/classes/${encodeURIComponent(classId)}/resources/upload`, {
    method: 'POST',
    body: formData,
  });
  const body = await readResponse(response);
  if (input.textbookMetadata
     && (!isRecord(body.resource) || !isTextbookMetadataRecord(body.resource.textbookMetadata))) {
    throw new Error('Phản hồi tải sách giáo khoa thiếu metadata đã lưu.');
  }
}

export async function listClassLearningResourceFileVersions(
  classId: string,
  resourceId: string,
): Promise<LearningResourceFileVersion[]> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resources/${encodeURIComponent(resourceId)}/versions`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isRecord(body) || !Array.isArray(body.versions)) {
    throw new Error('Phản hồi lịch sử phiên bản tài liệu không hợp lệ.');
  }
  return body.versions.filter((version): version is LearningResourceFileVersion => (
    isRecord(version)
     && typeof version.versionNo === 'number'
     && typeof version.changeKind === 'string'
     && typeof version.capturedAt === 'string'
  )) as LearningResourceFileVersion[];
}

export async function listClassLearningResourceContentVersions(
  classId: string,
  resourceId: string,
): Promise<LearningResourceContentVersion[]> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resources/${encodeURIComponent(resourceId)}/content-versions`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isRecord(body) || !Array.isArray(body.versions)) {
    throw new Error('Phản hồi lịch sử nội dung tài liệu không hợp lệ.');
  }
  return body.versions.flatMap((version): LearningResourceContentVersion[] => {
    if (!isRecord(version)
      || typeof version.id !== 'string'
      || typeof version.versionNo !== 'number'
      || typeof version.title !== 'string'
      || typeof version.content !== 'string'
      || typeof version.createdAt !== 'string'
      || (version.editorDocument !== null  && !isLessonEditorDocument(version.editorDocument))) {
      return [];
    }
    return [{
      id: version.id,
      versionNo: version.versionNo,
      title: version.title,
      content: version.content,
      editorDocument: version.editorDocument,
      changeKind: typeof version.changeKind === 'string' ? version.changeKind : 'updated',
      isCurrent: version.isCurrent === true,
      fileId: typeof version.fileId === 'string' ? version.fileId : null,
      fileName: typeof version.fileName === 'string' ? version.fileName : null,
      fileMediaType: typeof version.fileMediaType === 'string' ? version.fileMediaType : null,
      fileSizeBytes: typeof version.fileSizeBytes === 'number' ? version.fileSizeBytes : null,
      createdAt: version.createdAt,
    }];
  });
}

export async function restoreClassLearningResourceContentVersion(
  classId: string,
  resourceId: string,
  snapshotId: string,
): Promise<void> {
  const response = await authenticatedFetch(
    `/api/classes/${encodeURIComponent(classId)}/resources/${encodeURIComponent(resourceId)}/content-versions/${encodeURIComponent(snapshotId)}/restore`,
    { method: 'POST' },
  );
  await readResponse(response);
}

export async function downloadEduFlowPdf(input: {
  kind: 'lesson' | 'quiz' | 'exam';
  title: string;
  examTitle?: string;
  academicYear?: string;
  subject?: string;
  grade?: string;
  durationMinutes?: number;
  code?: string;
  sections?: Array<{ title: string; text: string }>;
  questions?: Array<{
    type?: 'multiple-choice' | 'true-false' | 'short-answer' | 'essay';
    sectionTitle?: string;
    sectionDescription?: string;
    question: string;
    passage?: string;
    passageTitle?: string;
    passageFormat?: 'prose' | 'poetry';
    passageMetadata?: {
      title?: string;
      author?: string;
      source?: string;
      origin?: string;
      position?: string;
    };
    passageNotes?: string;
    points?: number;
    options: string[];
    answer: string;
    explanation: string;
    imageDataUrl?: string;
  }>;
}): Promise<{ blob: Blob; fileName: string }> {
  const response = await authenticatedFetch('/api/exports/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    let message = 'Không thể tạo tệp PDF.';
    try {
      const body: unknown = await response.json();
      if (isRecord(body)  && typeof body.message === 'string') message = body.message;
    } catch {
      // Keep the default export error.
    }
    throw new Error(message);
  }
  const disposition = response.headers.get('content-disposition') || '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
  const fileName = utf8Match?.[1]
    ? decodeURIComponent(utf8Match[1])
    : asciiMatch?.[1] || 'eduflow.pdf';
  return { blob: await response.blob(), fileName };
}

export async function downloadClassLearningResourceFile(resourceId: string, fileId: string): Promise<Blob> {
  const response = await authenticatedFetch(
    `/api/resources/${encodeURIComponent(resourceId)}/files/${encodeURIComponent(fileId)}`,
    { method: 'GET' },
  );
  if (!response.ok) {
    let message = 'Không thể tải tệp tài liệu.';
    try {
      const body: unknown = await response.json();
      if (isRecord(body)  && typeof body.message === 'string') message = body.message;
    } catch {
      throw new Error(message);
    }
    throw new SchoolApiError(message, response.status);
  }
  return response.blob();
}

export async function downloadClassAssignmentSubmissionFile(
  assignmentId: string,
  studentId: string | null,
  fileId: string,
): Promise<Blob> {
  const filePath = studentId
    ? `/api/assignments/${encodeURIComponent(assignmentId)}/submissions/${encodeURIComponent(studentId)}`
      + `/files/${encodeURIComponent(fileId)}`
    : `/api/assignments/${encodeURIComponent(assignmentId)}/submission/files/${encodeURIComponent(fileId)}`;
  const response = await authenticatedFetch(
    filePath,
    { method: 'GET' },
  );
  if (!response.ok) {
    let message = 'Không thể tải tệp bài nộp.';
    try {
      const body: unknown = await response.json();
      if (isRecord(body)  && typeof body.message === 'string') message = body.message;
    } catch {
      throw new Error(message);
    }
    throw new SchoolApiError(message, response.status);
  }
  return response.blob();
}

function isStudentAssignment(value: unknown): value is StudentAssignment {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.title === 'string'
     && typeof value.description === 'string'
     && typeof value.subject === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.dueAt === 'string'
     && (value.createdAt === undefined || typeof value.createdAt === 'string')
     && typeof value.classId === 'string'
     && typeof value.className === 'string'
     && typeof value.classCode === 'string'
     && typeof value.teacherName === 'string'
     && (value.responseText === null || typeof value.responseText === 'string')
     && Array.isArray(value.files)
     && value.files.every(isAssignmentSubmissionFile)
     && (value.submittedAt === null || typeof value.submittedAt === 'string')
     && (value.score === null || (typeof value.score === 'number'  && Number.isFinite(value.score)))
     && typeof value.teacherFeedback === 'string'
     && isNumberRecord(value.questionScores)
     && isStringRecord(value.questionFeedback)
     && (value.gradedAt === null || typeof value.gradedAt === 'string');
}

function isStudentLearningResource(value: unknown): value is StudentLearningResource {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.classId === 'string'
     && typeof value.className === 'string'
     && typeof value.classCode === 'string'
     && typeof value.subject === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.title === 'string'
     && isLearningResourceType(value.resourceType)
     && typeof value.resourceTypeCustom === 'string'
     && typeof value.linkUrl === 'string'
     && typeof value.content === 'string'
     && (value.editorDocument === null || isLessonEditorDocument(value.editorDocument))
     && typeof value.note === 'string'
     && isLearningResourceRights(value)
     && typeof value.createdAt === 'string'
     && typeof value.teacherName === 'string'
     && Array.isArray(value.files)
     && value.files.every(isLearningResourceFile);
}

function isStudentLearningResourceSummary(value: unknown): value is StudentLearningResourceSummary {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.classId === 'string'
     && typeof value.className === 'string'
     && typeof value.classCode === 'string'
     && typeof value.subject === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.title === 'string'
     && isLearningResourceType(value.resourceType)
     && typeof value.resourceTypeCustom === 'string'
     && typeof value.linkUrl === 'string'
     && typeof value.note === 'string'
     && isLearningResourceRights(value)
     && typeof value.createdAt === 'string'
     && typeof value.teacherName === 'string'
     && Array.isArray(value.files)
     && value.files.every(isLearningResourceFile);
}

export async function listStudentLearningResources(): Promise<StudentLearningResource[]> {
  const response = await authenticatedFetch('/api/student/resources', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.resources) || !body.resources.every(isStudentLearningResource)) {
    throw new Error('Phản hồi tài liệu học sinh không đúng định dạng.');
  }
  return body.resources;
}

export async function listStudentLearningResourceSummaries(): Promise<StudentLearningResourceSummary[]> {
  const response = await authenticatedFetch('/api/student/resources/summary', { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.resources) || !body.resources.every(isStudentLearningResourceSummary)) {
    throw new Error('Phản hồi tóm tắt tài liệu học sinh không đúng định dạng.');
  }
  return body.resources;
}

export async function getStudentLearningResource(resourceId: string): Promise<StudentLearningResource> {
  const response = await authenticatedFetch(
    `/api/student/resources/${encodeURIComponent(resourceId)}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  if (!isStudentLearningResource(body.resource)) {
    throw new Error('Phản hồi tài liệu học sinh không đúng định dạng.');
  }
  return body.resource;
}

function isStudentTimetableResponse(value: unknown): value is StudentTimetableResponse {
  return isRecord(value)
     && (value.weekNumber === null || (Number.isInteger(value.weekNumber)  && Number(value.weekNumber) >= 1))
     && (value.classroom === null || (isRecord(value.classroom)
       && typeof value.classroom.id === 'string'
       && typeof value.classroom.code === 'string'
       && typeof value.classroom.name === 'string'
       && typeof value.classroom.academicYear === 'string'))
     && (value.timetable === null || (isRecord(value.timetable)
       && (value.timetable.semester === 'Kỳ 1' || value.timetable.semester === 'Kỳ 2')
       && (value.timetable.session === 'morning' || value.timetable.session === 'afternoon')
       && typeof value.timetable.effectiveFrom === 'string'
       && Number.isInteger(value.timetable.periodCount)
       && Number(value.timetable.periodCount) >= 1
       && Number(value.timetable.periodCount) <= 10
       && Array.isArray(value.timetable.entries)
       && value.timetable.entries.every((entry) => isRecord(entry)
         && Number.isInteger(entry.weekday)
         && Number(entry.weekday) >= 1
         && Number(entry.weekday) <= 6
         && Number.isInteger(entry.period)
         && Number(entry.period) >= 1
         && Number(entry.period) <= 10
         && typeof entry.subject === 'string'
         && (entry.type === undefined || ['lesson', 'makeup', 'homework', 'exam', 'exam_return', 'cancelled'].includes(String(entry.type)))
         && (entry.title === undefined || typeof entry.title === 'string')
         && (entry.topic === undefined || typeof entry.topic === 'string')
         && (entry.dueAt === undefined || entry.dueAt === null || typeof entry.dueAt === 'string')
         && (entry.hasHomework === undefined || typeof entry.hasHomework === 'boolean')
         && (entry.homeworkTitle === undefined || typeof entry.homeworkTitle === 'string')
         && (entry.homeworkDueAt === undefined || entry.homeworkDueAt === null || typeof entry.homeworkDueAt === 'string')
         && (entry.hasExam === undefined || typeof entry.hasExam === 'boolean')
         && (entry.examTitle === undefined || typeof entry.examTitle === 'string')
         && (entry.examStartsAt === undefined || entry.examStartsAt === null || typeof entry.examStartsAt === 'string')
         && (entry.hasExamReturn === undefined || typeof entry.hasExamReturn === 'boolean')
         && (entry.examReturnNote === undefined || typeof entry.examReturnNote === 'string')
         && (entry.examReturnAt === undefined || entry.examReturnAt === null || typeof entry.examReturnAt === 'string'))));
}

export async function getStudentTimetable(
  semester: ProgressSemester,
  weekStart?: string,
): Promise<StudentTimetableResponse> {
  const search = new URLSearchParams({ semester });
  if (weekStart) search.set('weekStart', weekStart);
  const response = await authenticatedFetch(
    `/api/student/timetable?${search.toString()}`,
    { method: 'GET' },
  );
  const body = await readResponse(response);
  const academicYear = isRecord(body.classroom)  && typeof body.classroom.academicYear === 'string'
    ? body.classroom.academicYear
    : '';
  const timetable = isRecord(body.timetable)  && Array.isArray(body.timetable.entries)
    ? { ...body.timetable, entries: body.timetable.entries.map(normalizeTimetableEntry) }
    : body.timetable;
  const result = {
    classroom: body.classroom,
    timetable,
    weekNumber: body.weekNumber === undefined
      ? getAcademicYearWeekNumber(academicYear, weekStart)
      : body.weekNumber,
  };
  if (!isStudentTimetableResponse(result)) {
    throw new Error('Phản hồi thời khóa biểu học sinh không đúng định dạng.');
  }
  return result;
}

export type StudentStudyPreferences = {
  subjectCombination: string;
  dailyStudyMinutes: number | null;
  sessionMinutes: number | null;
  preferredStudyTime: 'morning' | 'afternoon' | 'evening' | 'flexible' | 'custom';
  customStudyTime: string;
  habitNotes: string;
};

export type StudentExternalCommitment = {
  title: string;
  date: string;
  priority: 'high' | 'medium' | 'low';
};

export async function generateStudentTimetableSuggestion(input: {
  semester: ProgressSemester;
  availability: string;
  remainingTimeIsFree: boolean;
  studyPreferences?: StudentStudyPreferences;
  externalCommitments?: StudentExternalCommitment[];
}): Promise<string> {
  const response = await authenticatedFetch('/api/student/timetable/suggestions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await readResponse(response);
  if (typeof body.suggestion !== 'string' || !body.suggestion.trim()) {
    throw new Error('Phản hồi gợi ý thời gian biểu không đúng định dạng.');
  }
  return body.suggestion;
}

function isTeacherTimetableResponse(value: unknown): value is TeacherTimetableResponse {
  const validEntryTypes = ['lesson', 'makeup', 'homework', 'exam', 'exam_return', 'cancelled'];
  return isRecord(value)
     && (value.weekNumber === null || (Number.isInteger(value.weekNumber)  && Number(value.weekNumber) >= 1))
     && Array.isArray(value.classes)
     && value.classes.every((item) => isRecord(item)
       && typeof item.id === 'string'
       && typeof item.code === 'string'
       && typeof item.name === 'string'
       && typeof item.grade === 'string'
       && typeof item.academicYear === 'string'
       && typeof item.isHomeroom === 'boolean'
       && Array.isArray(item.subjects)
       && item.subjects.every((subject) => typeof subject === 'string'))
     && (value.timetable === null || (isRecord(value.timetable)
       && typeof value.timetable.id === 'string'
       && typeof value.timetable.academicYear === 'string'
       && (value.timetable.semester === 'Kỳ 1' || value.timetable.semester === 'Kỳ 2')
       && typeof value.timetable.weekStart === 'string'
       && (value.timetable.session === 'morning' || value.timetable.session === 'afternoon')
       && Number.isInteger(value.timetable.periodCount)
       && (value.timetable.status === 'draft' || value.timetable.status === 'published')
       && typeof value.timetable.isEstimated === 'boolean'
       && typeof value.timetable.isTemplate === 'boolean'
       && typeof value.timetable.dailyNote === 'string'))
     && Array.isArray(value.entries)
     && value.entries.every((entry) => isRecord(entry)
       && Number.isInteger(entry.weekday)
       && Number(entry.weekday) >= 1
       && Number(entry.weekday) <= 6
       && Number.isInteger(entry.period)
       && Number(entry.period) >= 1
       && typeof entry.classId === 'string'
       && typeof entry.classCode === 'string'
       && typeof entry.className === 'string'
       && typeof entry.isHomeroom === 'boolean'
       && typeof entry.subject === 'string'
       && validEntryTypes.includes(String(entry.type))
       && typeof entry.title === 'string'
       && typeof entry.topic === 'string'
       && (entry.dueAt === null || typeof entry.dueAt === 'string')
       && typeof entry.hasHomework === 'boolean'
       && typeof entry.homeworkTitle === 'string'
       && (entry.homeworkDueAt === null || typeof entry.homeworkDueAt === 'string')
       && typeof entry.hasExam === 'boolean'
       && typeof entry.examTitle === 'string'
       && (entry.examStartsAt === null || typeof entry.examStartsAt === 'string')
       && typeof entry.hasExamReturn === 'boolean'
       && typeof entry.examReturnNote === 'string'
       && (entry.examReturnAt === null || typeof entry.examReturnAt === 'string'))
     && Array.isArray(value.upcomingWork)
     && value.upcomingWork.every((item) => isRecord(item)
       && typeof item.id === 'string'
       && typeof item.title === 'string'
       && typeof item.subject === 'string'
       && typeof item.dueAt === 'string'
       && typeof item.classId === 'string'
       && typeof item.classCode === 'string'
       && Number.isInteger(item.submittedCount)
       && Number.isInteger(item.ungradedCount));
}

export async function getTeacherTimetable(
  academicYear: string,
  semester: ProgressSemester,
  weekStart: string,
): Promise<TeacherTimetableResponse> {
  const search = new URLSearchParams({ academicYear, semester, weekStart });
  const response = await authenticatedFetch(`/api/teacher/timetable?${search.toString()}`, { method: 'GET' });
  const body = await readResponse(response);
  const result = {
    weekNumber: body.weekNumber === undefined
      ? getAcademicYearWeekNumber(academicYear, weekStart)
      : body.weekNumber,
    classes: body.classes,
    timetable: body.timetable,
    entries: Array.isArray(body.entries) ? body.entries.map(normalizeTimetableEntry) : body.entries,
    upcomingWork: body.upcomingWork,
  };
  if (!isTeacherTimetableResponse(result)) {
    throw new Error('Phản hồi thời khóa biểu giáo viên không đúng định dạng.');
  }
  return result;
}

export async function saveTeacherTimetable(input: {
  academicYear: string;
  semester: ProgressSemester;
  weekStart: string;
  session: 'morning' | 'afternoon';
  periodCount: number;
  status: 'draft' | 'published';
  dailyNote: string;
  entries: Array<{
    weekday: number;
    period: number;
    classId: string;
    subject: string;
    type: TimetableEntryType;
    title: string;
    topic: string;
    dueAt: string | null;
    hasHomework: boolean;
    homeworkTitle: string;
    homeworkDueAt: string | null;
    hasExam: boolean;
    examTitle: string;
    examStartsAt: string | null;
    hasExamReturn: boolean;
    examReturnNote: string;
    examReturnAt: string | null;
  }>;
}): Promise<TeacherTimetableResponse> {
  const response = await authenticatedFetch('/api/teacher/timetable', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await readResponse(response);
  const result = {
    weekNumber: body.weekNumber === undefined
      ? getAcademicYearWeekNumber(input.academicYear, input.weekStart)
      : body.weekNumber,
    classes: body.classes,
    timetable: body.timetable,
    entries: Array.isArray(body.entries) ? body.entries.map(normalizeTimetableEntry) : body.entries,
    upcomingWork: body.upcomingWork,
  };
  if (!isTeacherTimetableResponse(result)) {
    throw new Error('Phản hồi lưu thời khóa biểu giáo viên không đúng định dạng.');
  }
  return result;
}

export async function generateTeacherTimetableSuggestion(input: {
  academicYear: string;
  semester: ProgressSemester;
  weekStart: string;
  gender?: 'female' | 'male' | 'other' | 'unspecified' | null;
}): Promise<string> {
  const response = await authenticatedFetch('/api/teacher/timetable/suggestions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await readResponse(response);
  if (typeof body.suggestion !== 'string' || !body.suggestion.trim()) {
    throw new Error('Phản hồi gợi ý công việc giáo viên không đúng định dạng.');
  }
  return body.suggestion;
}

export async function listStudentAssignments(): Promise<StudentAssignment[]> {
  const response = await authenticatedFetch('/api/assignments', { method: 'GET' });
  const body = await parseAssignmentResponse(response);
  if (!Array.isArray(body.assignments) || !body.assignments.every(isStudentAssignment)) {
    throw new Error('Phản hồi bài tập học sinh không đúng định dạng.');
  }
  return body.assignments;
}

function isStudentAssignmentSummary(value: unknown): value is StudentAssignmentSummary {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.title === 'string'
     && typeof value.subject === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.semester === 'string'
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && (value.period === null || typeof value.period === 'string')
     && typeof value.dueAt === 'string'
     && (value.createdAt === undefined || typeof value.createdAt === 'string')
     && typeof value.classId === 'string'
     && typeof value.className === 'string'
     && typeof value.classCode === 'string'
     && typeof value.teacherName === 'string'
     && (value.submittedAt === null || typeof value.submittedAt === 'string')
     && (value.score === null || (typeof value.score === 'number'  && Number.isFinite(value.score)))
     && (value.gradedAt === null || typeof value.gradedAt === 'string');
}

export async function listStudentAssignmentSummaries(signal?: AbortSignal): Promise<StudentAssignmentSummary[]> {
  const response = await authenticatedFetch('/api/assignments/summary', { method: 'GET', signal });
  const body = await parseAssignmentResponse(response);
  if (!Array.isArray(body.assignments) || !body.assignments.every(isStudentAssignmentSummary)) {
    throw new Error('Phản hồi tóm tắt bài tập học sinh không đúng định dạng.');
  }
  return body.assignments;
}

export async function getStudentAssignment(assignmentId: string, signal?: AbortSignal): Promise<StudentAssignment> {
  const response = await authenticatedFetch(`/api/assignments/${encodeURIComponent(assignmentId)}`, {
    method: 'GET',
    signal,
  });
  const body = await parseAssignmentResponse(response);
  if (!isStudentAssignment(body.assignment)) {
    throw new Error('Phản hồi chi tiết bài tập học sinh không đúng định dạng.');
  }
  return body.assignment;
}

function isStudentAssignmentNotificationSummary(value: unknown): value is StudentAssignmentNotificationSummary {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.title === 'string'
     && typeof value.subject === 'string'
     && typeof value.classCode === 'string'
     && typeof value.createdAt === 'string'
     && typeof value.dueAt === 'string'
     && (value.submittedAt === null || typeof value.submittedAt === 'string');
}

export async function listStudentAssignmentNotificationSummaries(): Promise<StudentAssignmentNotificationSummary[]> {
  const response = await authenticatedFetch('/api/assignments/notification-summaries', { method: 'GET' });
  const body = await parseAssignmentResponse(response);
  if (!Array.isArray(body.assignments) || !body.assignments.every(isStudentAssignmentNotificationSummary)) {
    throw new Error('Phản hồi tóm tắt thông báo bài tập không đúng định dạng.');
  }
  return body.assignments;
}

function isStudentSubjectAverage(value: unknown): value is StudentSubjectAverage {
  return isRecord(value)
     && typeof value.classId === 'string'
     && typeof value.className === 'string'
     && typeof value.classCode === 'string'
     && typeof value.academicYear === 'string'
     && typeof value.subject === 'string'
     && (value.average === null || (typeof value.average === 'number'  && Number.isFinite(value.average)))
     && (value.regularScores === undefined
      || (Array.isArray(value.regularScores)
         && value.regularScores.length === 4
         && value.regularScores.every(isNumberOrNull)))
     && (value.previousAverage === null
      || (typeof value.previousAverage === 'number'  && Number.isFinite(value.previousAverage)))
     && (value.averageHistory === undefined
      || (Array.isArray(value.averageHistory)  && value.averageHistory.every((snapshot) => (
        isRecord(snapshot)
         && typeof snapshot.average === 'number'
         && Number.isFinite(snapshot.average)
         && typeof snapshot.recordedAt === 'string'
         && !Number.isNaN(Date.parse(snapshot.recordedAt))
      ))));
}

export async function listStudentSubjectAverages(semester: string): Promise<StudentSubjectAverage[]> {
  const query = new URLSearchParams({ semester });
  const response = await authenticatedFetch(`/api/student/subject-averages?${query.toString()}`, { method: 'GET' });
  const body = await readResponse(response);
  if (!Array.isArray(body.averages) || !body.averages.every(isStudentSubjectAverage)) {
    throw new Error('Phản hồi điểm trung bình theo môn không đúng định dạng.');
  }
  return body.averages;
}

function isStudentProgressClass(value: unknown): value is StudentProgressClass {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.name === 'string'
     && typeof value.code === 'string'
     && typeof value.grade === 'string'
     && typeof value.academicYear === 'string'
     && Array.isArray(value.subjects)
     && value.subjects.every((subject) => typeof subject === 'string');
}

function isStudentProgressAverage(value: unknown): value is StudentProgressAverage {
  return isRecord(value)
     && isStudentSubjectAverage(value)
     && (value.semester === 'Kỳ 1' || value.semester === 'Kỳ 2');
}

function isStudentProgressResource(value: unknown): value is StudentProgressResource {
  return isRecord(value)
     && typeof value.id === 'string'
     && typeof value.classId === 'string'
     && typeof value.subject === 'string'
     && typeof value.academicYear === 'string'
     && (value.semester === 'Kỳ 1' || value.semester === 'Kỳ 2')
     && typeof value.chapter === 'string'
     && typeof value.lesson === 'string'
     && typeof value.title === 'string';
}

function isStudentProgressData(value: unknown): value is StudentProgressData {
  return isRecord(value)
     && isRecord(value.scope)
     && (typeof value.scope.classId === 'string' || value.scope.classId === null)
     && (typeof value.scope.academicYear === 'string' || value.scope.academicYear === null)
     && (value.scope.semester === null
      || value.scope.semester === 'Kỳ 1'
      || value.scope.semester === 'Kỳ 2'
      || value.scope.semester === 'Cả năm')
     && (typeof value.scope.subject === 'string' || value.scope.subject === null)
     && Array.isArray(value.classes)
     && value.classes.every(isStudentProgressClass)
     && Array.isArray(value.officialAverages)
     && value.officialAverages.every(isStudentProgressAverage)
     && Array.isArray(value.assignments)
     && value.assignments.every(isStudentAssignment)
     && Array.isArray(value.examResults)
     && value.examResults.every(isStudentExamResult)
     && Array.isArray(value.upcomingExams)
     && value.upcomingExams.every((exam) => isRecord(exam)
       && typeof exam.id === 'string'
       && Array.isArray(exam.classIds)
       && exam.classIds.every((id) => typeof id === 'string')
       && typeof exam.title === 'string'
       && typeof exam.subject === 'string'
       && typeof exam.startsAt === 'string')
     && Array.isArray(value.resources)
     && value.resources.every(isStudentProgressResource)
     && isRecord(value.academicCalendar)
     && value.academicCalendar.available === false
     && typeof value.academicCalendar.message === 'string';
}

function isStudentProgressAnalysis(value: unknown): value is StudentProgressAnalysis {
  const isEvidenceList = (items: unknown) => Array.isArray(items)
     && items.every((id) => typeof id === 'string');
  const isTextEvidenceItem = (item: unknown, fields: string[]) => isRecord(item)
     && fields.every((field) => typeof item[field] === 'string')
     && isEvidenceList(item.evidenceIds);
  return isRecord(value)
     && isRecord(value.overview)
     && typeof value.overview.text === 'string'
     && isEvidenceList(value.overview.evidenceIds)
     && Array.isArray(value.strengths)
     && value.strengths.every((item) => isTextEvidenceItem(item, ['text']))
     && Array.isArray(value.focusAreas)
     && value.focusAreas.every((item) => isTextEvidenceItem(item, ['topic', 'text']))
     && Array.isArray(value.recommendations)
     && value.recommendations.every((item) => isRecord(item)
       && ['high', 'medium', 'low'].includes(String(item.priority))
       && typeof item.action === 'string'
       && isEvidenceList(item.evidenceIds)
       && isEvidenceList(item.resourceIds))
     && Array.isArray(value.roadmap)
     && value.roadmap.every((item) => isTextEvidenceItem(item, ['stage', 'goal', 'evaluation'])
       && Array.isArray(item.actions)
       && item.actions.every((action: unknown) => typeof action === 'string'))
     && Array.isArray(value.limitations)
     && value.limitations.every((item) => typeof item === 'string');
}

export async function getStudentProgress(): Promise<StudentProgressData> {
  const response = await authenticatedFetch('/api/student/progress', { method: 'GET' });
  const body = await readResponse(response);
  if (!isStudentProgressData(body.progress)) {
    throw new Error('Phản hồi phân tích tiến độ học tập không đúng định dạng.');
  }
  return body.progress;
}

export async function analyzeStudentProgress(
  filters: StudentProgressFilters,
): Promise<StudentProgressAnalysisResponse> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 75_000);
  let body: Record<string, unknown>;
  try {
    const response = await authenticatedFetch('/api/student/progress/analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(filters),
      signal: controller.signal,
    });
    body = await readResponse(response);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Phân tích quá thời gian chờ. Vui lòng thử lại sau.');
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
  if (body.status === 'insufficient-data'
     && typeof body.message === 'string'
     && body.analysis === null) {
    return { status: 'insufficient-data', message: body.message, analysis: null };
  }
  if (body.status !== 'analyzed'
    || !isStudentProgressAnalysis(body.analysis)
    || !Array.isArray(body.limitations)
    || !body.limitations.every((item) => typeof item === 'string')) {
    throw new Error('Phản hồi phân tích AI không đúng định dạng.');
  }
  return {
    status: 'analyzed',
    analysis: body.analysis,
    limitations: body.limitations,
  };
}

export async function submitAssignment(
  assignmentId: string,
  responseText: string,
  files: File[] = [],
): Promise<SubmittedAssignmentResult> {
  const formData = new FormData();
  formData.set('responseText', responseText);
  files.forEach((file) => formData.append('files', file, file.name));
  const response = await authenticatedFetch(
    `/api/assignments/${encodeURIComponent(assignmentId)}/submission`,
    {
      method: 'PUT',
      body: formData,
    },
  );
  const body = await readResponse(response);
  const submission = body.submission;
  if (!isSubmittedAssignmentResult(submission) || submission.assignmentId !== assignmentId) {
    throw new Error('Phản hồi bài nộp không đúng định dạng.');
  }
  return submission;
}
