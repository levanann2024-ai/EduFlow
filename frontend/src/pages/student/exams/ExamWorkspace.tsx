import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Clock3,
  Mic,
  Smartphone,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { rehypeInlineMathLayout } from '@/utils/rehypeInlineMathLayout';
import { MathText as SharedMathText } from '@/components/MathText';
import type { ExamQuestion } from './examQuestions';
import { authenticatedFetch } from '@/auth/authApi';
import type { AppLanguage } from '@/settings/userSettings';
import { studentLocale, t } from '@/i18n/i18n';
import {
  createStudentExamMobileUploadSession,
  deleteStudentExamMobileUpload,
  getStudentExamObjectCheckStatus,
  getStudentExamMobileUploadStatus,
  recordStudentExamObjectCropFailure,
  SchoolApiError,
  sendStudentExamObjectCheck,
  sendStudentExamBehaviorEvent,
  type StudentExamBehaviorEventData,
  type StudentExamObjectCheckEvent,
  type StudentExamEventType,
  type StudentExamRoom,
} from '@/api/schoolApi';
import type {
  PhoneDetectionExclusionReason,
  PhoneDetectionPrototypeControls,
  PhoneDetectionPrototypeDebug,
  PhoneDetectionFrameStats,
  PhoneDetectionPrototypeMetrics,
  PhoneDetectionPrototypeStatus,
} from './phoneDetectionPrototype';
import type { ObjectEpisodeRuntimeTelemetry } from './objectEpisodeManager';
import { nextPhoneClassificationStreak } from '@/utils/phoneReviewPause';

type QuestionLayout = 'vertical' | 'horizontal';

interface PhoneReviewPauseState {
  eventId: string | null;
  storageError: string;
}

function readPhoneReviewPause(storageKey: string): PhoneReviewPauseState {
  try {
    return { eventId: window.localStorage.getItem(storageKey), storageError: '' };
  } catch (error) {
    console.error('Không thể khôi phục trạng thái chờ giáo viên xác nhận PHONE.', error);
    return {
      eventId: null,
      storageError: error instanceof Error ? error.message : String(error),
    };
  }
}

function fallbackSectionLabels(
  language: AppLanguage,
  questionCount: number,
): Record<ExamQuestion['kind'], { title: string; instruction: string }> {
  return {
    choice: {
      title: t(language, 'examWorkspace.multipleChoice'),
      instruction: t(language, 'examWorkspace.multipleChoiceInstruction', { count: questionCount }),
    },
    'true-false': {
      title: t(language, 'examWorkspace.trueFalse'),
      instruction: t(language, 'examWorkspace.trueFalseInstruction', { count: questionCount }),
    },
    short: {
      title: t(language, 'examWorkspace.shortQuestion'),
      instruction: t(language, 'examWorkspace.shortQuestionInstruction', { count: questionCount }),
    },
    essay: {
      title: t(language, 'examWorkspace.essay'),
      instruction: t(language, 'examWorkspace.essayInstruction', { count: questionCount }),
    },
  };
}

const phoneDetectionDebugReasonLabels: Record<PhoneDetectionExclusionReason, string> = {
  'no-predictions': 'Không có candidate class cell phone; class khác không được crop/gửi',
  'all-boxes-queued': 'Mọi box class cell phone hợp lệ trong frame đã vào hàng đợi xử lý',
  'invalid-boxes-reported': 'Box lỗi đã được báo rõ, không bị bỏ qua âm thầm',
  'shadow-only': 'Chỉ tính candidate cục bộ; không gửi backend/Gemini',
  'episode-managed': 'Episode manager chọn một crop tốt nhất để gửi',
};

function behaviorSignalLabel(eventType: StudentExamBehaviorEventData['event_type'], language: AppLanguage) {
  const keys: Record<StudentExamBehaviorEventData['event_type'], string> = {
    tab_hidden: 'examWorkspace.signal.tabHidden',
    face_missing: 'examWorkspace.signal.faceMissing',
    multiple_faces: 'examWorkspace.signal.multipleFaces',
    speech_activity: 'examWorkspace.signal.speechActivity',
  };
  return t(language, keys[eventType]);
}

function formatPoints(points: number) {
  return Number(points.toFixed(2)).toString();
}

interface ExamWorkspaceProps {
  language: AppLanguage;
  examTitle: string;
  subject: string;
  roomCode: string;
  questions: ExamQuestion[];
  durationMinutes: number;
  startedAt: string;
  roomStartsAt: string;
  sessionId: string;
  settings: StudentExamRoom['settings'];
  stream: MediaStream;
  onEvent: (eventType: StudentExamEventType) => Promise<void>;
  onSubmit: (summary: ExamSubmissionSummary) => Promise<void>;
  onExit: () => void;
}

export interface ExamSubmissionSummary {
  answered: number;
  total: number;
  correct?: number;
  wrong?: number;
  answers: Record<number, string>;
  images: Record<number, EssayImageAttachment[]>;
  files: Array<{ questionNumber: number; file: File }>;
  mobileUploadTokens: string[];
  durationSeconds: number;
  submittedAt: string;
  submitReason: string;
  offscreenViolations: number;
  totalOffscreenSeconds: number;
  auditSaved: boolean;
}

export interface EssayImageAttachment {
  name: string;
  dataUrl: string;
}

interface LocalEssayImage extends EssayImageAttachment {
  id: string;
  file: File | null;
  uploadToken?: string;
}

interface ActiveMobileUpload {
  token: string;
  questionNumber: number;
  expiresAt: string;
}

const examAuditStorageKey = 'eduflow-exam-security-audit';
const maxEssayImages = 5;
const maxEssayImageBytes = 10 * 1024 * 1024;

function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return [hours, minutes, remainingSeconds].map((part) => String(part).padStart(2, '0')).join(':');
}

function readImageAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error(`Không thể đọc ảnh ${file.name}.`));
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Không thể đọc ảnh ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function createLocalImageId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `essay-image-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function readImageUrlAsDataUrl(imageUrl: string, name: string) {
  const response = await fetch(imageUrl, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Không thể tải ảnh điện thoại để hoàn tất bài nộp.');
  const blob = await response.blob();
  return readImageAsDataUrl(new File([blob], name, { type: blob.type }));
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
    <span className={className}>
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeInlineMathLayout, rehypeKatex]}
        components={{ p: ({ children }) => <span className="block">{children}</span> }}
      >
        {normalizeMathDelimiters(text)}
      </ReactMarkdown>
    </span>
  );
}

function AnswerPreview({ text }: { text: string }) {
  return (
    <MathText
      className="block w-full whitespace-pre-wrap leading-6"
      text={text.replace(/\r\n?/g, '\n').replace(/\n/g, '  \n')}
      enableGfm
    />
  );
}

function normalizeMathDelimiters(value: string) {
  return value
    .replace(/\\\$/g, '$')
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula: string) => `$${formula}$`)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, formula: string) => `$$${formula}$$`);
}

function getMobileUploadUrl(token: string) {
  const { protocol, hostname, port } = window.location;
  const origin = `${protocol}//${hostname}${port ? `:${port}` : ''}`;
  const url = new URL('/upload-mobile', origin);
  url.searchParams.set('session', token);
  return url.toString();
}

export function ExamWorkspace({
  language,
  examTitle,
  subject,
  roomCode,
  questions,
  durationMinutes,
  startedAt,
  roomStartsAt,
  sessionId,
  settings,
  stream,
  onEvent,
  onSubmit,
  onExit,
}: ExamWorkspaceProps) {
  const sessionEndAt = new Date(startedAt).getTime() + durationMinutes * 60_000;
  const scheduledEndAt = new Date(roomStartsAt).getTime() + durationMinutes * 60_000;
  const examEndAt = Number.isFinite(scheduledEndAt) ? Math.min(sessionEndAt, scheduledEndAt) : sessionEndAt;
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [questionLayout, setQuestionLayout] = useState<QuestionLayout>(settings.allowBackNavigation ? 'vertical' : 'horizontal');
  const [secondsLeft, setSecondsLeft] = useState(() => Math.max(0, Math.ceil((examEndAt - Date.now()) / 1000)));
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [securityAlert, setSecurityAlert] = useState('');
  const [examTerminated, setExamTerminated] = useState(false);
  const [behaviorWarnings, setBehaviorWarnings] = useState<Array<{
    id: string;
    message: string;
    timestamp: string;
    durationSeconds: number;
  }>>([]);
  const [behaviorMonitorStatus, setBehaviorMonitorStatus] = useState<'starting' | 'active' | 'disabled' | 'error'>('starting');
  const [submissionError, setSubmissionError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [essayImages, setEssayImages] = useState<Record<number, LocalEssayImage[]>>({});
  const [cameraQuestionId, setCameraQuestionId] = useState<number | null>(null);
  const [mobileQrSession, setMobileQrSession] = useState<ActiveMobileUpload | null>(null);
  const [mobileQrStatus, setMobileQrStatus] = useState<'inactive' | 'checking' | 'pending'>('inactive');
  const [mobileQrLoading, setMobileQrLoading] = useState(false);
  const [mobileQrError, setMobileQrError] = useState('');
  const [phoneDetectionEnabled, setPhoneDetectionEnabled] = useState(false);
  const [phoneDetectionStatus, setPhoneDetectionStatus] = useState<PhoneDetectionPrototypeStatus>('off');
  const [phoneDetectionError, setPhoneDetectionError] = useState('');
  const [phoneDetectionConfidence, setPhoneDetectionConfidence] = useState<number | null>(null);
  const [phoneDetectionMetrics, setPhoneDetectionMetrics] = useState<PhoneDetectionPrototypeMetrics>({
    modelLoadMs: null,
    lastInferenceMs: null,
    inferenceCount: 0,
    backend: null,
  });
  const [phoneDetectionDebug, setPhoneDetectionDebug] = useState<PhoneDetectionPrototypeDebug | null>(null);
  const [phoneDetectionFrameStats, setPhoneDetectionFrameStats] = useState<PhoneDetectionFrameStats[]>([]);
  const [phoneEpisodeTelemetry, setPhoneEpisodeTelemetry] = useState<ObjectEpisodeRuntimeTelemetry | null>(null);
  const [phoneDetectionCopyStatus, setPhoneDetectionCopyStatus] = useState('');
  const [phoneCheckNotice, setPhoneCheckNotice] = useState('');
  const [phoneDetectionControlsReady, setPhoneDetectionControlsReady] = useState(false);
  const phoneReviewPauseStorageKey = `eduflow:exam-phone-review:${sessionId}`;
  const [phoneReviewPause, setPhoneReviewPause] = useState<PhoneReviewPauseState>(
    () => readPhoneReviewPause(phoneReviewPauseStorageKey),
  );
  const [cameraError, setCameraError] = useState('');
  const [selectedEssayImage, setSelectedEssayImage] = useState<LocalEssayImage | null>(null);
  const [editingEssay, setEditingEssay] = useState<Record<number, boolean>>({});
  const [formattingQuestionId, setFormattingQuestionId] = useState<number | null>(null);
  const [formatErrors, setFormatErrors] = useState<Record<number, string>>({});
  const [imageStatus, setImageStatus] = useState<Record<number, string>>({});
  const essayTextareaRef = useRef<HTMLTextAreaElement>(null);
  const gradeNumber = examTitle.match(/khối\s*(\d+)/i)?.[1] ?? '11';
  const gradeLabel = t(language, 'examWorkspace.grade', { number: gradeNumber });
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const mobileQrSessionRef = useRef(mobileQrSession);
  const mobileQrStatusRef = useRef(mobileQrStatus);
  const phoneDetectionEnabledRef = useRef(false);
  const phoneDetectionControlsRef = useRef<PhoneDetectionPrototypeControls | null>(null);
  const phoneReviewPauseRef = useRef(phoneReviewPause.eventId);
  const phoneReviewPauseStorageErrorRef = useRef(phoneReviewPause.storageError);
  const phoneClassificationStreakRef = useRef<string[]>([]);
  const processedPhoneClassificationIdsRef = useRef(new Set<string>());
  const mobileUploadTokensRef = useRef(new Set<string>());
  const essayImagesRef = useRef(essayImages);
  const wasFullscreen = useRef(Boolean(document.fullscreenElement));
  const offscreenStartedAt = useRef<number | null>(null);
  const totalOffscreenSeconds = useRef(0);
  const offscreenViolationCount = useRef(0);
  const filePickerOpen = useRef(false);
  const filePickerFocusResetTimer = useRef<number | null>(null);
  const submitted = useRef(false);
  const examTerminatedRef = useRef(false);
  const submissionInProgress = useRef(false);
  const onEventRef = useRef(onEvent);
  const stopBehaviorMonitorRef = useRef<(() => void) | null>(null);
  onEventRef.current = onEvent;
  const syncPhoneDetectionPauses = useCallback(() => {
    const activeQrSession = mobileQrSessionRef.current;
    const qrStatus = mobileQrStatusRef.current;
    const expiresAt = activeQrSession  && qrStatus !== 'inactive'
       && Date.parse(activeQrSession.expiresAt) > Date.now()
      ? activeQrSession.expiresAt
      : null;
    phoneDetectionControlsRef.current?.setQrUploadExpiry(expiresAt);
    phoneDetectionControlsRef.current?.setEssayCameraActive(cameraStreamRef.current?.active === true);
  }, []);
  const updatePhoneReviewPause = useCallback((eventId: string | null) => {
    let storageError = '';
    try {
      if (eventId) window.localStorage.setItem(phoneReviewPauseStorageKey, eventId);
      else window.localStorage.removeItem(phoneReviewPauseStorageKey);
    } catch (error) {
      storageError = error instanceof Error ? error.message : String(error);
      console.error('Không thể lưu trạng thái chờ giáo viên xác nhận PHONE.', error);
    }
    phoneReviewPauseRef.current = eventId;
    phoneReviewPauseStorageErrorRef.current = storageError;
    setPhoneReviewPause({ eventId, storageError });
    if (storageError) {
      setPhoneCheckNotice('Không lưu được trạng thái chờ xác nhận; detector sẽ giữ tắt trong tab này.');
    }
  }, [phoneReviewPauseStorageKey]);
  const pausePhoneDetectionForTeacherReview = useCallback((eventId: string) => {
    if (phoneReviewPauseRef.current) return;
    updatePhoneReviewPause(eventId);
    phoneClassificationStreakRef.current = [];
    phoneDetectionControlsRef.current?.setEnabled(false);
    phoneDetectionEnabledRef.current = false;
    setPhoneDetectionEnabled(false);
    setPhoneCheckNotice('Hai kết quả PHONE liên tiếp. Detector đã dừng và chỉ tiếp tục sau khi giáo viên xác nhận.');
  }, [updatePhoneReviewPause]);
  const recordPhoneClassification = useCallback((event: StudentExamObjectCheckEvent) => {
    if (event.status !== 'complete' || !event.classification
      || processedPhoneClassificationIdsRef.current.has(event.eventId)) return;
    processedPhoneClassificationIdsRef.current.add(event.eventId);
    if (processedPhoneClassificationIdsRef.current.size > 128) {
      const oldestId = processedPhoneClassificationIdsRef.current.values().next().value;
      if (oldestId) processedPhoneClassificationIdsRef.current.delete(oldestId);
    }
    const nextStreak = nextPhoneClassificationStreak(phoneClassificationStreakRef.current, event);
    phoneClassificationStreakRef.current = nextStreak.eventIds;
    if (nextStreak.shouldPause) pausePhoneDetectionForTeacherReview(event.eventId);
  }, [pausePhoneDetectionForTeacherReview]);
  const updateMobileQrSession = useCallback((
    session: ActiveMobileUpload | null,
    status: 'inactive' | 'checking' | 'pending',
  ) => {
    mobileQrSessionRef.current = session;
    mobileQrStatusRef.current = status;
    setMobileQrSession(session);
    setMobileQrStatus(status);
    syncPhoneDetectionPauses();
  }, [syncPhoneDetectionPauses]);

  useEffect(() => {
    mobileQrSessionRef.current = mobileQrSession;
    mobileQrStatusRef.current = mobileQrStatus;
    syncPhoneDetectionPauses();
  }, [mobileQrSession, mobileQrStatus, syncPhoneDetectionPauses]);
  useEffect(() => {
    syncPhoneDetectionPauses();
  }, [cameraQuestionId, syncPhoneDetectionPauses]);

  useEffect(() => {
    const eventId = phoneReviewPause.eventId;
    if (!eventId) return undefined;
    let active = true;
    let checking = false;
    const controller = new AbortController();
    const checkReviewStatus = async () => {
      if (!active || checking) return;
      checking = true;
      try {
        const event = await getStudentExamObjectCheckStatus(sessionId, eventId, controller.signal);
        if (!active) return;
        if (event.sessionStatus === 'terminated') {
          if (!examTerminatedRef.current) {
            examTerminatedRef.current = true;
            setExamTerminated(true);
            updatePhoneReviewPause(null);
            phoneDetectionControlsRef.current?.setEnabled(false);
            phoneDetectionEnabledRef.current = false;
            setPhoneDetectionEnabled(false);
            setPhoneDetectionStatus('off');
            stopBehaviorMonitorRef.current?.();
            stopBehaviorMonitorRef.current = null;
            stream.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current = null;
            setCameraQuestionId(null);
            setBehaviorMonitorStatus('disabled');
            setPhoneCheckNotice('');
          }
          return;
        }
        if (!active || event.classification !== 'PHONE' || event.reviewStatus !== 'REVIEWED') return;
        phoneClassificationStreakRef.current = [];
        updatePhoneReviewPause(null);
        setPhoneCheckNotice('Giáo viên đã xác nhận; detector được tiếp tục.');
        phoneDetectionControlsRef.current?.setEnabled(true);
        phoneDetectionEnabledRef.current = true;
        setPhoneDetectionEnabled(true);
        syncPhoneDetectionPauses();
      } catch (error) {
        if (active  && !controller.signal.aborted) {
          setPhoneCheckNotice(
            `Detector vẫn dừng, chưa xác minh được phản hồi giáo viên: ${
              error instanceof Error ? error.message : 'lỗi không xác định'
            }`,
          );
        }
      } finally {
        checking = false;
      }
    };
    void checkReviewStatus();
    const timer = window.setInterval(() => { void checkReviewStatus(); }, 2_500);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [phoneReviewPause.eventId, sessionId, stream, syncPhoneDetectionPauses, updatePhoneReviewPause]);

  useEffect(() => {
    let active = true;
    const objectCheckFeatureFlag = import.meta.env.VITE_EXAM_OBJECT_CHECK_ENABLED === 'true';
    const objectEpisodeShadowEnabled = import.meta.env.DEV
       && import.meta.env.VITE_EXAM_OBJECT_EPISODE_SHADOW_ENABLED === 'true'
       && settings.monitorObjectCheck;
    const objectCheckEnabled = objectCheckFeatureFlag
       && settings.monitorObjectCheck
       && !objectEpisodeShadowEnabled;
    const objectDetectionEnabled = objectCheckEnabled || objectEpisodeShadowEnabled;
    if (settings.monitorObjectCheck  && !objectCheckFeatureFlag  && !objectEpisodeShadowEnabled) {
      setPhoneDetectionStatus('off');
      setPhoneDetectionError(
        'Detector đang tắt. Bật object-check flag cho live mode hoặc VITE_EXAM_OBJECT_EPISODE_SHADOW_ENABLED=true khi chạy Vite development để chỉ đo shadow.',
      );
    } else if (objectDetectionEnabled) {
      setPhoneDetectionError('');
    }
    setPhoneEpisodeTelemetry(null);
    if (!settings.monitorTabSwitch  && !settings.monitorFace  && !settings.monitorSpeech  && !objectDetectionEnabled) {
      setBehaviorMonitorStatus('disabled');
      return undefined;
    }
    setBehaviorMonitorStatus('starting');
    void import('./examBehaviorMonitor').then(({ startExamBehaviorMonitor }) => {
      if (!active) return undefined;
      return startExamBehaviorMonitor({
        sessionId,
        stream,
        monitorTabSwitch: settings.monitorTabSwitch,
        monitorFace: settings.monitorFace,
        monitorSpeech: settings.monitorSpeech,
        sendEventToBackend: (eventData) => sendStudentExamBehaviorEvent(sessionId, eventData),
        phoneDetectionMode: objectEpisodeShadowEnabled
          ? 'episode-shadow'
          : objectCheckEnabled ? 'episode-live' : 'live',
        phoneDetectionPrototype: objectDetectionEnabled ? {
          onControls: (controls) => {
            phoneDetectionControlsRef.current = controls;
            if (!active) return;
            setPhoneDetectionControlsReady(Boolean(controls));
            if (controls) {
              syncPhoneDetectionPauses();
              const reviewBlocked = Boolean(
                phoneReviewPauseRef.current || phoneReviewPauseStorageErrorRef.current,
              );
              phoneDetectionEnabledRef.current = !reviewBlocked;
              setPhoneDetectionEnabled(!reviewBlocked);
              controls.setEnabled(!reviewBlocked);
            } else {
              phoneDetectionEnabledRef.current = false;
              setPhoneDetectionEnabled(false);
            }
          },
          onStatus: (status, error) => {
            if (!active) return;
            setPhoneDetectionStatus(status);
            setPhoneDetectionError(error ?? '');
            if (status === 'error' || status === 'off') {
              phoneDetectionEnabledRef.current = false;
              setPhoneDetectionEnabled(false);
            }
          },
          onCandidate: (confidence) => {
            if (active) setPhoneDetectionConfidence(confidence);
          },
          onObject: async (candidate) => {
            if (objectEpisodeShadowEnabled) {
              throw new Error('Episode shadow mode must never call the object-check API.');
            }
            const event = await sendStudentExamObjectCheck(sessionId, {
              eventId: candidate.eventId,
              detectedAt: candidate.detectedAt,
              detection: {
                label: candidate.label,
                score: candidate.score,
                bbox: {
                  ...candidate.bbox,
                  frameId: candidate.frameId,
                  detectionIndex: candidate.detectionIndex,
                  frameDetectedCount: candidate.frameDetectedCount,
                  frameQueuedCount: candidate.frameQueuedCount,
                  queuedForCrop: true,
                  frameWidth: candidate.frameWidth,
                  frameHeight: candidate.frameHeight,
                  coordinateSpace: 'pixels',
                },
                durationMs: candidate.durationMs,
                detectionMs: candidate.detectionMs,
                cropMs: candidate.cropMs,
              },
              image: candidate.image,
            }, candidate.signal);
            if (event.status === 'queued' || event.status === 'processing') {
              if (active) setPhoneCheckNotice(`Backend đã lưu event ${event.eventId} và vẫn đang xử lý; chưa có kết quả Gemini cuối cùng.`);
              return { status: 'server_pending' };
            }
            if (event.status === 'complete'  && event.classification === 'CALCULATOR') {
              if (active) setPhoneCheckNotice('Gemini phân loại vật thể là CALCULATOR; ảnh không được lưu và không tạo cảnh báo.');
            } else if (event.status === 'complete'  && event.classification === 'OTHER') {
              if (active) setPhoneCheckNotice(event.errorCode
                ? `Gemini phân loại OTHER; ảnh preview tạm thời không khả dụng (${event.errorCode}).`
                : 'Gemini phân loại OTHER; ảnh chỉ được giữ tạm trong bộ nhớ khi phiên thi còn hoạt động.');
            } else if (event.status === 'complete') {
              if (active) setPhoneCheckNotice(`Gemini phân loại ${event.classification}; đây chỉ là tín hiệu cần giáo viên xem xét, không phải kết luận vi phạm.`);
            } else {
              if (active) setPhoneCheckNotice(`Không thể phân loại box (${event.errorCode ?? 'UNKNOWN'}); không có kết luận nào được tạo.`);
            }
            if (event.status === 'complete'  && event.classification) {
              if (active) recordPhoneClassification(event);
              return { status: 'complete', classification: event.classification };
            }
            if (event.status === 'complete') {
              if (active) setPhoneCheckNotice('Backend hoàn tất nhưng không trả nhãn phân loại hợp lệ.');
              return { status: 'processing_failed' };
            }
            return {
              status: event.errorCode?.startsWith('GEMINI') ? 'gemini_failed' : 'processing_failed',
            };
          },
          onCropError: async (failure, signal) => {
            if (objectEpisodeShadowEnabled) {
              throw new Error('Episode shadow mode must never persist crop failures.');
            }
            const event = await recordStudentExamObjectCropFailure(sessionId, {
              eventId: failure.eventId,
              detectedAt: failure.detectedAt,
              label: failure.label,
              score: failure.score,
              bbox: failure.bbox,
              frameId: failure.frameId,
              detectionIndex: failure.detectionIndex,
              frameDetectedCount: failure.frameDetectedCount,
              frameQueuedCount: failure.frameQueuedCount,
              wasQueued: failure.wasQueued,
              frameWidth: failure.frameWidth,
              frameHeight: failure.frameHeight,
              durationMs: failure.durationMs,
              detectionMs: failure.detectionMs,
              reason: failure.reason,
            }, signal);
            if (active) {
              setPhoneCheckNotice(`Không thể crop detector box #${failure.detectionIndex}; đã ghi nhận cho giáo viên (${event.errorCode}).`);
            }
          },
          onEventError: (error) => {
            if (active) setPhoneDetectionError(error);
          },
          onMetrics: (metrics) => {
            if (active) setPhoneDetectionMetrics(metrics);
          },
          onDebug: (debug) => {
            if (active) setPhoneDetectionDebug(debug);
          },
          onFrameStats: (stats) => {
            if (active) setPhoneDetectionFrameStats(stats);
          },
          onEpisodeTelemetry: (telemetry) => {
            if (active) setPhoneEpisodeTelemetry(telemetry);
          },
        } : undefined,
        onDetection: (eventData) => {
          const message = behaviorSignalLabel(eventData.event_type, language);
          setBehaviorWarnings((current) => [...current, {
            id: `${eventData.event_type}:${eventData.timestamp}`,
            message,
            timestamp: eventData.timestamp,
            durationSeconds: eventData.duration_seconds,
          }]);
          setSecurityAlert(`Hệ thống vừa phát hiện tín hiệu: ${message.toLocaleLowerCase('vi')}. Tín hiệu được gửi cho giáo viên xem xét; đây không phải kết luận vi phạm.`);
        },
        onReady: () => {
          if (active) setBehaviorMonitorStatus('active');
        },
        onError: (error) => {
          console.error('Lỗi giám sát hành vi phòng thi trên thiết bị.', error);
          if (active) {
            setBehaviorMonitorStatus('error');
            setSecurityAlert(`Không thể ghi nhận hành vi phòng thi: ${error.message}`);
          }
        },
      });
    }).then((stop) => {
      if (!stop) return;
      if (active) stopBehaviorMonitorRef.current = stop;
      else stop();
    }).catch((error: unknown) => {
      console.error('Không thể khởi động giám sát hành vi phòng thi.', error);
      if (active) {
        const detail = error instanceof Error ? error.message : 'Không thể khởi động giám sát hành vi phòng thi.';
        setBehaviorMonitorStatus('error');
        setPhoneDetectionControlsReady(false);
        phoneDetectionEnabledRef.current = false;
        setPhoneDetectionEnabled(false);
        setPhoneDetectionStatus('error');
        setPhoneDetectionError(detail);
        setSecurityAlert(`Không thể khởi động giám sát hành vi phòng thi: ${detail}`);
      }
    });
    return () => {
      active = false;
      stopBehaviorMonitorRef.current?.();
      stopBehaviorMonitorRef.current = null;
    };
  }, [language, recordPhoneClassification, sessionId, settings.monitorFace, settings.monitorObjectCheck, settings.monitorSpeech, settings.monitorTabSwitch, stream, syncPhoneDetectionPauses]);

  const setPhonePrototypeEnabled = (enabled: boolean) => {
    if (enabled  && (
      phoneReviewPauseRef.current || phoneReviewPauseStorageErrorRef.current
    )) return;
    phoneDetectionEnabledRef.current = enabled;
    setPhoneDetectionEnabled(enabled);
    phoneDetectionControlsRef.current?.setEnabled(enabled);
  };

  const copyPhoneDetectionDebug = async () => {
    if (!phoneDetectionDebug) return;
    if (!navigator.clipboard?.writeText) {
      setPhoneDetectionCopyStatus('Trình duyệt không cấp quyền clipboard cho trang này.');
      return;
    }

    const formatConfidence = (confidence: number | null) => confidence === null
      ? 'none'
      : `${(confidence * 100).toFixed(1)}%`;
    const debugText = [
      `Backend: ${phoneDetectionMetrics.backend ?? 'unknown'}`,
      `Model load: ${phoneDetectionMetrics.modelLoadMs === null ? 'unknown' : `${phoneDetectionMetrics.modelLoadMs.toFixed(0)} ms`}`,
      `Inference: ${phoneDetectionMetrics.lastInferenceMs === null ? 'unknown' : `${phoneDetectionMetrics.lastInferenceMs.toFixed(1)} ms`}`,
      `Inference count: ${phoneDetectionMetrics.inferenceCount}`,
      `Frame: ${phoneDetectionDebug.frameWidth}x${phoneDetectionDebug.frameHeight}, readyState=${phoneDetectionDebug.frameReadyState}, currentTime=${phoneDetectionDebug.frameCurrentTime.toFixed(2)}s`,
      `Raw COCO predictions: ${phoneDetectionDebug.rawPredictionCount}`,
      `Cell phone candidates: ${phoneDetectionDebug.predictionCount}`,
      ...phoneDetectionFrameStats.map((stats) => (
        `Frame ${stats.frameId}: detected=${stats.detected}, queued=${stats.queued}, crop_failed_detected=${stats.crop_failed_detected}, crop_failed_enqueued=${stats.crop_failed_enqueued}, crop_failed_persisted=${stats.crop_failed_persisted}, crop_failed_unconfirmed=${stats.crop_failed_unconfirmed}, gemini_succeeded=${stats.gemini_succeeded}, gemini_failed=${stats.gemini_failed}, processing_failed=${stats.processing_failed}, server_pending=${stats.server_pending}, delivery_unconfirmed=${stats.delivery_unconfirmed}, cancelled_before_delivery=${stats.cancelled_before_delivery}, pending=${stats.pending}`
      )),
      `Submission queue: active=${phoneDetectionDebug.queueStats.active}, pending=${phoneDetectionDebug.queueStats.pending}, producer_waiting=${phoneDetectionDebug.queueStats.waiting}, outstanding=${phoneDetectionDebug.queueStats.outstanding}/${phoneDetectionDebug.queueStats.capacity}, backpressure_paused=${phoneDetectionDebug.queueStats.backpressure_paused}, pauses=${phoneDetectionDebug.queueStats.backpressure_pause_count}`,
      `Reason: ${phoneDetectionDebugReasonLabels[phoneDetectionDebug.exclusionReason]}`,
      `Scheduler skips: Face Mesh busy=${phoneDetectionDebug.faceBusySkipCount}, inference busy=${phoneDetectionDebug.inferenceBusySkipCount}, stale=${phoneDetectionDebug.staleResultDiscardCount}`,
      ...(phoneEpisodeTelemetry ? [
        `Episode telemetry: raw=${phoneEpisodeTelemetry.rawDetections}, raw_total=${phoneEpisodeTelemetry.rawDetectionsTotal}, tracks=${phoneEpisodeTelemetry.uniqueObjectTracks}, episodes=${phoneEpisodeTelemetry.objectEpisodes}, planned=${phoneEpisodeTelemetry.shadowPlannedRequests}, actual_gemini_requests=${phoneEpisodeTelemetry.geminiRequests}`,
        `Shadow association counts: ${JSON.stringify(phoneEpisodeTelemetry.associationCounts)}`,
        `Latency ms: COCO=${phoneEpisodeTelemetry.cocoInferenceMs ?? 'unknown'}, Hand=${phoneEpisodeTelemetry.handInferenceMs ?? 'unknown'}, pipeline=${phoneEpisodeTelemetry.pipelineLatencyMs ?? 'unknown'}`,
        ...(phoneDetectionDebug.episodes ?? []).map((episode) => (
          `${episode.id} ${episode.state} detector=${episode.detectorClass} best_frame=${episode.bestSample.frameId} detection_index=${episode.bestSample.sourceIndex} association=${episode.bestSample.association} planned=${episode.shadowPlanned}`
        )),
      ] : []),
      ...phoneDetectionDebug.predictions.map((prediction) => (
        `${prediction.className} ${formatConfidence(prediction.confidence)} bbox=${prediction.bbox ? `[${prediction.bbox.map((value) => value.toFixed(1)).join(', ')}]` : 'missing'} valid=${prediction.boundingBoxValid} association=${phoneDetectionDebug.associations?.find((item) => item.sourceIndex === prediction.sourceIndex)?.status ?? 'not available'}`
      )),
    ].join('\n');

    try {
      await navigator.clipboard.writeText(debugText);
      setPhoneDetectionCopyStatus('Đã sao chép dữ liệu debug (không gồm ảnh/video).');
    } catch (error) {
      console.error('Không thể sao chép dữ liệu debug Phone Detection.', error);
      const detail = error instanceof Error ? error.message : String(error);
      setPhoneDetectionCopyStatus(`Không thể sao chép dữ liệu debug: ${detail}`);
    }
  };

  useEffect(() => {
    essayImagesRef.current = essayImages;
  }, [essayImages]);
  const attemptQuestions = useMemo(() => {
    const groups = new Map<string, ExamQuestion[]>();
    for (const question of questions) {
      const sectionId = question.sectionId ?? question.sectionTitle ?? `legacy-${question.kind}`;
      groups.set(sectionId, [...(groups.get(sectionId) ?? []), question]);
    }
    return [...groups.entries()].flatMap(([sectionId, sectionQuestions]) => {
      const source = [...sectionQuestions];
      if (settings.shuffleQuestions) {
        for (let index = source.length - 1; index > 0; index -= 1) {
          const swapIndex = Math.floor(Math.random() * (index + 1));
          [source[index], source[swapIndex]] = [source[swapIndex], source[index]];
        }
      }
      const labels = fallbackSectionLabels(language, source.length)[source[0].kind];
      return source.map((question, index) => ({
        ...question,
        sectionId,
        displayNumber: index + 1,
        sectionTitle: question.sectionTitle ?? t(language, 'examWorkspace.section', { number: index + 1, title: labels.title }),
        sectionInstruction: question.sectionInstruction ?? labels.instruction,
      }));
    });
  }, [language, questions, settings.shuffleQuestions]);
  const answeredCount = new Set([
    ...Object.keys(answers),
    ...Object.entries(essayImages).filter(([, images]) => images.length > 0).map(([questionId]) => questionId),
  ]).size;
  const isTimeLow = secondsLeft < 5 * 60;
  const editingQuestionId = Object.keys(editingEssay).find((key) => editingEssay[Number(key)]);

  const scheduleFilePickerClose = useCallback(() => {
    if (filePickerFocusResetTimer.current !== null) {
      window.clearTimeout(filePickerFocusResetTimer.current);
    }
    filePickerFocusResetTimer.current = window.setTimeout(() => {
      filePickerOpen.current = false;
      filePickerFocusResetTimer.current = null;
    }, 2000);
  }, []);

  const answeredQuestions = useMemo(
    () => new Set([
      ...Object.keys(answers),
      ...Object.entries(essayImages).filter(([, images]) => images.length > 0).map(([questionId]) => questionId),
    ].map(Number)),
    [answers, essayImages],
  );

  const submitExam = useCallback(async (submitReason = 'Học sinh chủ động nộp bài') => {
    if (submitted.current || submissionInProgress.current) return;
    if (!settings.allowEarlySubmit  && secondsLeft > 0) {
      setSubmissionError('Phòng thi chỉ cho phép nộp bài khi hết thời gian.');
      return;
    }
    submissionInProgress.current = true;
    stopBehaviorMonitorRef.current?.();
    stopBehaviorMonitorRef.current = null;
    setIsSubmitting(true);
    setSubmissionError('');
    const submittedAt = new Date().toISOString();
    const offscreenSeconds = totalOffscreenSeconds.current + (
      offscreenStartedAt.current === null ? 0 : Math.floor((Date.now() - offscreenStartedAt.current) / 1000)
    );
    const audit = {
      examTitle,
      submittedAt,
      reason: submitReason,
      offscreenViolations: offscreenViolationCount.current,
      totalOffscreenSeconds: offscreenSeconds,
    };
    let auditSaved = true;
    try {
      const previous = JSON.parse(localStorage.getItem(examAuditStorageKey) ?? '[]') as unknown;
      const records = Array.isArray(previous) ? previous : [];
      localStorage.setItem(examAuditStorageKey, JSON.stringify([...records.slice(-49), audit]));
    } catch (error) {
      auditSaved = false;
      console.error('Không thể lưu nhật ký vi phạm bài thi vào bộ nhớ trình duyệt.', error);
    }
    try {
      const mobileUploadTokens = Object.values(essayImages).flatMap((images) => (
        images.flatMap((image) => image.uploadToken ? [image.uploadToken] : [])
      ));
      const attachedTokens = new Set(mobileUploadTokens);
      for (const token of mobileUploadTokensRef.current) {
        if (!attachedTokens.has(token)) await deleteStudentExamMobileUpload(sessionId, token);
      }
      const imageEntries = await Promise.all(Object.entries(essayImages).map(async ([questionNumber, images]) => [
        questionNumber,
        await Promise.all(images.filter((image) => image.dataUrl).map(async (image) => ({
          name: image.name,
          dataUrl: image.uploadToken || image.dataUrl.startsWith('blob:')
            ? await readImageUrlAsDataUrl(image.dataUrl, image.name)
            : image.dataUrl,
        }))),
      ] as const));
      const summary: ExamSubmissionSummary = {
        answered: answeredCount,
        total: questions.length,
        answers,
        images: Object.fromEntries(imageEntries),
        files: Object.entries(essayImages).flatMap(([questionNumber, images]) => (
          images.flatMap((image) => image.file
            ? [{ questionNumber: Number(questionNumber), file: image.file }]
            : [])
        )),
        mobileUploadTokens,
        durationSeconds: Math.min(durationMinutes * 60, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000)),
        submittedAt,
        submitReason,
        offscreenViolations: offscreenViolationCount.current,
        totalOffscreenSeconds: offscreenSeconds,
        auditSaved,
      };
      await onSubmit(summary);
      submitted.current = true;
      mobileUploadTokensRef.current.clear();
    } catch (error) {
      console.error('Không thể lưu bài nộp phòng thi.', error);
      setSubmissionError(error instanceof Error ? error.message : 'Không thể lưu bài nộp. Hãy thử nộp lại.');
    } finally {
      submissionInProgress.current = false;
      setIsSubmitting(false);
    }
  }, [answeredCount, answers, durationMinutes, essayImages, examTitle, onSubmit, questions.length, secondsLeft, sessionId, settings.allowEarlySubmit, startedAt]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    if (cameraVideoRef.current  && cameraStreamRef.current) {
      cameraVideoRef.current.srcObject = cameraStreamRef.current;
    }
  }, [cameraQuestionId]);

  useEffect(() => {
    if (!mobileQrSession) return undefined;
    const activeUpload = mobileQrSession;
    let active = true;
    let terminal = false;
    let retryDelay = 2_000;
    let timeoutId = 0;
    const expiresAt = Date.parse(activeUpload.expiresAt);

    const finishQrSession = (expired: boolean) => {
      if (terminal) return;
      terminal = true;
      updateMobileQrSession(null, 'inactive');
      setMobileQrError('');
      if (expired) {
        setImageStatus((current) => ({
          ...current,
          [activeUpload.questionNumber]: 'Mã QR đã hết hạn. Hãy tạo mã mới để tải ảnh.',
        }));
      }
    };

    async function checkForMobilePhoto() {
      if (!active || terminal) return;
      if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) {
        finishQrSession(true);
        return;
      }
      try {
        const status = await getStudentExamMobileUploadStatus(activeUpload.token);
        if (!active || terminal) return;
        if (status.status === 'success') {
          terminal = true;
          mobileUploadTokensRef.current.add(activeUpload.token);
          const image: LocalEssayImage = {
            id: createLocalImageId(),
            name: status.name,
            dataUrl: status.imageUrl,
            file: null,
            uploadToken: activeUpload.token,
          };
          setEssayImages((current) => ({
            ...current,
            [activeUpload.questionNumber]: [
              ...(current[activeUpload.questionNumber] ?? []),
              image,
            ],
          }));
          updateMobileQrSession(null, 'inactive');
          setMobileQrError('');
          setImageStatus((current) => ({
            ...current,
            [activeUpload.questionNumber]: 'Ảnh đã đồng bộ. Bạn có thể xem lại hoặc xóa trước khi nộp bài.',
          }));
        } else {
          updateMobileQrSession(activeUpload, 'pending');
          setMobileQrError('');
          retryDelay = 2_000;
        }
      } catch (error: unknown) {
        if (!active || terminal) return;
        if (error instanceof SchoolApiError
           && (error.status === 410 || error.code === 'SCHOOL_MOBILE_UPLOAD_SESSION_EXPIRED')) {
          finishQrSession(true);
          return;
        }
        setMobileQrError(error instanceof Error ? error.message : 'Không thể kiểm tra ảnh từ điện thoại.');
        retryDelay = Math.min(retryDelay * 2, 15_000);
      }
      if (!active || terminal) return;
      const remainingMs = expiresAt - Date.now();
      if (remainingMs <= 0) {
        finishQrSession(true);
        return;
      }
      timeoutId = window.setTimeout(() => { void checkForMobilePhoto(); }, Math.min(retryDelay, remainingMs));
    }
    void checkForMobilePhoto();
    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [mobileQrSession, updateMobileQrSession]);

  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    if (!submitted.current) {
      mobileUploadTokensRef.current.forEach((token) => {
        void deleteStudentExamMobileUpload(sessionId, token).catch((error: unknown) => {
          console.error('Không thể xóa ảnh QR tạm khi đóng bài thi.', error);
        });
      });
    }
    Object.values(essayImagesRef.current).flat().forEach((image) => {
      if (image.dataUrl.startsWith('blob:')) URL.revokeObjectURL(image.dataUrl);
    });
  }, [sessionId]);

  useLayoutEffect(() => {
    const textarea = essayTextareaRef.current;
    if (!editingQuestionId || !textarea) return;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, [editingQuestionId]);

  useEffect(() => {
    const updateRemainingTime = () => {
      const remaining = Math.max(0, Math.ceil((examEndAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      return remaining;
    };
    if (updateRemainingTime() === 0) return undefined;
    const timer = window.setInterval(() => {
      if (updateRemainingTime() === 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [examEndAt]);

  useEffect(() => {
    if (!selectedEssayImage) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedEssayImage(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedEssayImage]);

  useEffect(() => {
    if (secondsLeft === 0) submitExam('Hết thời gian làm bài');
  }, [secondsLeft, submitExam]);

  useEffect(() => {
    const recordOffscreenEvent = (reason: string, eventType: StudentExamEventType) => {
      if (import.meta.env.DEV || submitted.current || offscreenStartedAt.current !== null || !settings.monitorTabSwitch) return;
      offscreenStartedAt.current = Date.now();
      offscreenViolationCount.current += 1;
      let savedLocally = true;
      try {
        const previous: unknown = JSON.parse(localStorage.getItem(examAuditStorageKey) ?? '[]');
        if (!Array.isArray(previous)) throw new Error('Nhật ký bài thi không đúng định dạng.');
        localStorage.setItem(examAuditStorageKey, JSON.stringify([
          ...previous.slice(-49),
          { examTitle, occurredAt: new Date().toISOString(), reason, type: 'event' },
        ]));
      } catch (error) {
        savedLocally = false;
        console.error('Không thể lưu sự kiện bài thi trên thiết bị.', error);
      }
      void onEventRef.current(eventType).then(() => {
        setSecurityAlert(`${reason}. Bài thi vẫn tiếp tục; sự kiện đã được lưu để giáo viên xem xét.`);
      }).catch((error: unknown) => {
        console.error('Không thể gửi sự kiện phòng thi lên máy chủ.', error);
        setSecurityAlert(`${reason}. Bài thi vẫn tiếp tục. ${savedLocally ? 'Đã lưu cục bộ; không thể gửi lên máy chủ.' : 'Không thể lưu nhật ký trên thiết bị hoặc gửi lên máy chủ.'}`);
      });
    };
    const handleVisibility = () => {
      if (document.hidden  && !filePickerOpen.current) {
        recordOffscreenEvent('Chuyển sang tab hoặc ứng dụng khác', 'tab-hidden');
      }
    };
    const handleBlur = () => {
      if (!filePickerOpen.current) {
        recordOffscreenEvent('Rời khỏi cửa sổ bài thi', 'window-blur');
      }
    };
    const handleFocus = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      if (filePickerOpen.current) scheduleFilePickerClose();
      if (offscreenStartedAt.current !== null) {
        totalOffscreenSeconds.current += Math.floor((Date.now() - offscreenStartedAt.current) / 1000);
        offscreenStartedAt.current = null;
      }
    };
    const handleFullscreenChange = () => {
      if (document.fullscreenElement) {
        wasFullscreen.current = true;
        setIsFullscreen(true);
        return;
      }
      if (filePickerOpen.current) {
        wasFullscreen.current = false;
        setIsFullscreen(false);
        return;
      }
      if (!wasFullscreen.current) return;
      wasFullscreen.current = false;
      setIsFullscreen(false);
      recordOffscreenEvent('Thoát chế độ toàn màn hình', 'fullscreen-exit');
    };
    const handleShortcut = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey)  && ['a', 'c', 'v', 'x'].includes(key)) event.preventDefault();
      if ((event.shiftKey  && key === 'insert') || (event.ctrlKey  && key === 'insert') || key === 'contextmenu') event.preventDefault();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('keydown', handleShortcut, true);
    return () => {
      if (filePickerFocusResetTimer.current !== null) {
        window.clearTimeout(filePickerFocusResetTimer.current);
        filePickerFocusResetTimer.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('keydown', handleShortcut, true);
    };
  }, [examTitle, scheduleFilePickerClose, settings.monitorTabSwitch, submitExam]);

  useEffect(() => {
    if (!settings.monitorConnection) return;
    const handleOffline = () => {
      void onEventRef.current('connection-lost').catch((error: unknown) => {
        console.error('Không thể ghi nhận mất kết nối phòng thi.', error);
      });
    };
    const handleOnline = () => {
      void onEventRef.current('connection-restored').catch((error: unknown) => {
        console.error('Không thể ghi nhận khôi phục kết nối phòng thi.', error);
      });
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [settings.monitorConnection]);

  function setAnswer(questionId: number, value: string) {
    setAnswers((current) => ({ ...current, [questionId]: value }));
  }

  function setTrueFalse(questionId: number, statementIndex: number, value: 'Đúng' | 'Sai') {
    const current = answers[questionId] ? JSON.parse(answers[questionId]) as Record<number, string> : {};
    setAnswer(questionId, JSON.stringify({ ...current, [statementIndex]: value }));
  }

  function stopCamera() {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    setCameraQuestionId(null);
  }

  async function openWebcam(questionId: number) {
    if (Object.values(essayImages).reduce((total, items) => total + items.length, 0) >= maxEssayImages) {
      setImageStatus((current) => ({ ...current, [questionId]: `Mỗi bài thi được đính kèm tối đa ${maxEssayImages} ảnh.` }));
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setImageStatus((current) => ({
        ...current,
        [questionId]: window.isSecureContext
          ? 'Trình duyệt này không hỗ trợ mở camera. Hãy chọn ảnh có sẵn hoặc dùng điện thoại.'
          : 'Trình duyệt đang chặn webcam vì trang được mở bằng HTTP qua IP nội bộ. Hãy dùng HTTPS hoặc mở trên localhost; bạn vẫn có thể chụp bằng điện thoại qua mã QR.',
      }));
      return;
    }
    setCameraError('');
    filePickerOpen.current = true;
    try {
      const cameraStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      cameraStreamRef.current = cameraStream;
      setCameraQuestionId(questionId);
      scheduleFilePickerClose();
    } catch (error: unknown) {
      filePickerOpen.current = false;
      setImageStatus((current) => ({
        ...current,
        [questionId]: error instanceof Error ? `Không thể mở webcam: ${error.message}` : 'Không thể mở webcam.',
      }));
    }
  }

  async function captureWebcamImage() {
    const video = cameraVideoRef.current;
    const questionId = cameraQuestionId;
    if (!video || !questionId || !video.videoWidth || !video.videoHeight) {
      setCameraError('Camera chưa sẵn sàng. Hãy đợi hình ảnh hiển thị rồi thử lại.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('Không thể chụp ảnh từ camera trên trình duyệt này.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob || blob.size === 0 || blob.size > maxEssayImageBytes) {
      setCameraError('Ảnh chụp không hợp lệ hoặc vượt quá 10 MB.');
      return;
    }
    const file = new File([blob], `bai-lam-cau-${questionId}.jpg`, { type: 'image/jpeg' });
    const image: LocalEssayImage = {
      id: createLocalImageId(),
      name: file.name,
      dataUrl: URL.createObjectURL(blob),
      file,
    };
    setEssayImages((current) => ({
      ...current,
      [questionId]: [...(current[questionId] ?? []), image],
    }));
    setImageStatus((current) => ({ ...current, [questionId]: '' }));
    setCameraError('');
    stopCamera();
  }

  async function openMobileQr(questionId: number) {
    const attachedCount = Object.values(essayImages).reduce((total, images) => total + images.length, 0);
    if (attachedCount >= maxEssayImages || mobileQrLoading) {
      setImageStatus((current) => ({ ...current, [questionId]: `Mỗi bài thi được đính kèm tối đa ${maxEssayImages} ảnh.` }));
      return;
    }
    setMobileQrLoading(true);
    setMobileQrError('');
    try {
      const uploadSession = await createStudentExamMobileUploadSession(sessionId, questionId);
      if (!Number.isFinite(Date.parse(uploadSession.expiresAt))
        || Date.parse(uploadSession.expiresAt) <= Date.now()) {
        throw new Error('Phiên tải ảnh QR đã hết hạn trước khi có thể mở.');
      }
      mobileUploadTokensRef.current.add(uploadSession.token);
      updateMobileQrSession(uploadSession, 'checking');
    } catch (error: unknown) {
      setImageStatus((current) => ({
        ...current,
        [questionId]: error instanceof Error ? error.message : 'Không thể tạo mã QR tải ảnh.',
      }));
    } finally {
      setMobileQrLoading(false);
    }
  }

  async function closeMobileQr() {
    if (!mobileQrSession) return;
    try {
      await deleteStudentExamMobileUpload(sessionId, mobileQrSession.token);
      mobileUploadTokensRef.current.delete(mobileQrSession.token);
      updateMobileQrSession(null, 'inactive');
      setMobileQrError('');
    } catch (error: unknown) {
      if (error instanceof SchoolApiError
         && (error.status === 410 || error.code === 'SCHOOL_MOBILE_UPLOAD_SESSION_EXPIRED')) {
        mobileUploadTokensRef.current.delete(mobileQrSession.token);
        updateMobileQrSession(null, 'inactive');
        setMobileQrError('');
        return;
      }
      setMobileQrError(error instanceof Error ? error.message : 'Không thể xóa phiên tải ảnh tạm.');
    }
  }

  async function removeEssayImage(questionId: number, image: LocalEssayImage) {
    if (image.uploadToken) {
      try {
        await deleteStudentExamMobileUpload(sessionId, image.uploadToken);
        mobileUploadTokensRef.current.delete(image.uploadToken);
      } catch (error: unknown) {
        setImageStatus((current) => ({
          ...current,
          [questionId]: error instanceof Error ? error.message : 'Không thể xóa ảnh tạm trên máy chủ.',
        }));
        return;
      }
    }
    if (image.dataUrl.startsWith('blob:')) URL.revokeObjectURL(image.dataUrl);
    setEssayImages((current) => ({
      ...current,
      [questionId]: (current[questionId] ?? []).filter((item) => item.id !== image.id),
    }));
    setSelectedEssayImage((current) => current?.id === image.id ? null : current);
  }

  async function formatEssayAnswer(questionId: number) {
    const answer = answers[questionId]?.trim();
    if (!answer || formattingQuestionId !== null) return;
    setFormattingQuestionId(questionId);
    setFormatErrors((current) => ({ ...current, [questionId]: '' }));
    try {
      const response = await authenticatedFetch('/api/ai/format-answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: answer }),
      });
      const result: unknown = await response.json();
      const payload = result  && typeof result === 'object'  && !Array.isArray(result)
        ? result as Record<string, unknown>
        : {};
      const data = payload.data  && typeof payload.data === 'object'  && !Array.isArray(payload.data)
        ? payload.data as Record<string, unknown>
        : {};
      if (!response.ok || payload.success !== true
        || typeof data.formattedText !== 'string' || !data.formattedText.trim()) {
        throw new Error(typeof payload.message === 'string'
          ? payload.message
          : 'Không thể chuẩn hóa ký hiệu trong câu trả lời.');
      }
      setAnswer(questionId, data.formattedText.trim());
      setEditingEssay((current) => ({ ...current, [questionId]: false }));
    } catch (error) {
      setFormatErrors((current) => ({
        ...current,
        [questionId]: error instanceof Error ? error.message : 'Không thể chuẩn hóa ký hiệu trong câu trả lời.',
      }));
    } finally {
      setFormattingQuestionId(null);
    }
  }

  return createPortal(
    <main
      className="fixed inset-0 z-[2147483000] flex min-h-0 select-none flex-col overflow-hidden bg-slate-100"
      onContextMenu={(event) => event.preventDefault()}
      onCopy={(event) => event.preventDefault()}
      onCut={(event) => event.preventDefault()}
      onPaste={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-5" data-guide-target="student-exam-workspace">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white"><BookIcon /></span>
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-blue-700">EduFlow</p>
            <p className="max-w-[70vw] text-sm font-semibold leading-5 text-slate-800 sm:max-w-[calc(100vw-220px)] sm:text-base">{subject} - {examTitle} - {gradeLabel} - {t(language, 'examWorkspace.roomCode', { code: roomCode })}</p>
          </div>
        </div>
        <button type="button" onClick={onExit} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" /><span className="hidden sm:inline">{t(language, 'examWorkspace.exit')}</span>
        </button>
      </header>

      {!isFullscreen  && (
        <div role="status" className="flex shrink-0 items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {t(language, 'examWorkspace.notFullscreen')}
        </div>
      )}
      <div
        role="status"
        className={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-xs font-medium ${
          behaviorMonitorStatus === 'error'
            ? 'border-rose-300 bg-rose-50 text-rose-900'
            : behaviorMonitorStatus === 'disabled'
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-blue-200 bg-blue-50 text-blue-900'
        }`}
      >
        <span>
          Webcam: {settings.monitorFace
            ? behaviorMonitorStatus === 'active' ? t(language, 'examWorkspace.monitoring') : behaviorMonitorStatus === 'error' ? t(language, 'examWorkspace.monitorError') : t(language, 'examWorkspace.monitorStarting')
            : t(language, 'examWorkspace.monitorDisabled')}
        </span>
        <span>
          Micro: {settings.monitorSpeech
            ? behaviorMonitorStatus === 'active' ? t(language, 'examWorkspace.monitoring') : behaviorMonitorStatus === 'error' ? t(language, 'examWorkspace.monitorError') : t(language, 'examWorkspace.monitorStarting')
            : t(language, 'examWorkspace.monitorDisabled')}
        </span>
        {settings.monitorObjectCheck  && (
          <span>
            Vật thể: {phoneReviewPause.eventId || phoneReviewPause.storageError ? 'tạm dừng chờ giáo viên'
              : phoneDetectionStatus === 'active' ? 'đang giám sát'
              : phoneDetectionStatus === 'loading' ? 'đang tải model'
                : phoneDetectionStatus === 'paused-qr' ? 'tạm dừng khi tạo QR'
                  : phoneDetectionStatus === 'paused-camera' ? 'tạm dừng khi chụp ảnh'
                    : phoneDetectionStatus === 'error' ? 'không khả dụng' : 'đang tắt'}
          </span>
        )}
        {behaviorMonitorStatus === 'disabled'  && <span>{t(language, 'examWorkspace.monitorDisabledHint')}</span>}
      </div>
      {settings.monitorObjectCheck  && (
        <section aria-label="Kiểm tra vật thể nghi vấn" className="shrink-0 border-b border-violet-200 bg-violet-50 px-4 py-2 text-xs text-violet-950">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {import.meta.env.DEV ? (
              <label className="inline-flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={phoneDetectionEnabled}
                  disabled={!phoneDetectionControlsReady
                    || behaviorMonitorStatus === 'error'
                    || Boolean(phoneReviewPause.eventId || phoneReviewPause.storageError)}
                  onChange={(event) => setPhonePrototypeEnabled(event.currentTarget.checked)}
                />
                Bật detector (chỉ môi trường phát triển)
              </label>
            ) : <span className="font-semibold">Kiểm tra vật thể</span>}
            <span role="status" aria-live="polite">
              {phoneDetectionStatus === 'off' ? 'OFF'
                : phoneDetectionStatus === 'loading' ? 'Đang tải model'
                  : phoneDetectionStatus === 'active' ? 'Đang hoạt động'
                    : phoneDetectionStatus === 'paused-qr' ? 'Tạm dừng do QR upload'
                      : phoneDetectionStatus === 'paused-camera' ? 'Tạm dừng khi chụp ảnh'
                        : 'Lỗi'}
            </span>
            {phoneDetectionConfidence !== null  && phoneDetectionStatus === 'active'  && (
              <span className="font-semibold">
                Confidence của box ({Math.round(phoneDetectionConfidence * 100)}%)
              </span>
            )}
            <span>
              Tải model: {phoneDetectionMetrics.modelLoadMs === null ? '—' : `${phoneDetectionMetrics.modelLoadMs.toFixed(0)} ms`}
              {' · '}Inference gần nhất: {phoneDetectionMetrics.lastInferenceMs === null ? '—' : `${phoneDetectionMetrics.lastInferenceMs.toFixed(0)} ms`}
              {' · '}Số mẫu: {phoneDetectionMetrics.inferenceCount}
              {' · '}Backend: {phoneDetectionMetrics.backend ?? '—'}
            </span>
          </div>
          {(phoneReviewPause.eventId || phoneReviewPause.storageError)  && (
            <div role="alert" aria-live="assertive" className="mt-2 rounded-lg border-2 border-red-500 bg-red-700 p-3 font-semibold text-white">
              <p>Detector đã dừng sau hai kết quả PHONE liên tiếp.</p>
              <p className="mt-1 text-xs font-medium">
                Chỉ tiếp tục sau khi giáo viên xác nhận trên Exam Monitor. Không có phản hồi thì detector vẫn dừng.
              </p>
              {phoneReviewPause.storageError  && (
                <p className="mt-1 text-xs">Không thể lưu trạng thái chờ xác nhận: {phoneReviewPause.storageError}</p>
              )}
            </div>
          )}
          {phoneDetectionError  && <p role="alert" className="mt-1 text-rose-800">{phoneDetectionError}</p>}
          {phoneCheckNotice  && <p role="status" aria-live="polite" className="mt-1">{phoneCheckNotice}</p>}
          {import.meta.env.DEV  && phoneDetectionDebug  && (
            <div className="mt-2 max-h-36 overflow-y-auto rounded border border-violet-200 bg-white/80 p-2 font-mono text-[11px] leading-5">
              <div className="flex items-start justify-between gap-2">
                <p>
                  Frame: {phoneDetectionDebug.frameWidth}x{phoneDetectionDebug.frameHeight}
                  {' · '}readyState: {phoneDetectionDebug.frameReadyState}
                  {' · '}t={phoneDetectionDebug.frameCurrentTime.toFixed(2)}s
                </p>
                <button
                  type="button"
                  onClick={() => { void copyPhoneDetectionDebug(); }}
                  className="shrink-0 rounded border border-violet-300 bg-white px-2 py-1 font-sans font-semibold hover:bg-violet-100"
                >
                  Copy debug
                </button>
              </div>
              <p>
                COCO outputs: {phoneDetectionDebug.rawPredictionCount}
                {' · '}cell phone candidates: {phoneDetectionDebug.predictionCount}
                {' · '}reason: {phoneDetectionDebugReasonLabels[phoneDetectionDebug.exclusionReason]}
              </p>
              {phoneEpisodeTelemetry  && (
                <section aria-label="Object episode telemetry" className="my-1 rounded border border-amber-300 bg-amber-50 p-2 text-amber-950">
                  <p className="font-bold">
                    {phoneDetectionDebug.exclusionReason === 'shadow-only'
                      ? 'SHADOW ONLY — không gọi Gemini/API và không gửi frame/video.'
                      : 'Episode live — chỉ gửi JPEG crop tốt nhất; không gửi frame/video.'}
                  </p>
                  <p>
                    Raw detections hiện tại/tổng: {phoneEpisodeTelemetry.rawDetections}/{phoneEpisodeTelemetry.rawDetectionsTotal}
                    {' · '}unique tracks: {phoneEpisodeTelemetry.uniqueObjectTracks}
                    {' · '}episodes: {phoneEpisodeTelemetry.objectEpisodes}
                    {' · '}NEW/CANDIDATE/COOLDOWN/ENDED: {phoneEpisodeTelemetry.newEpisodes}/{phoneEpisodeTelemetry.candidateEpisodes}/{phoneEpisodeTelemetry.cooldownEpisodes}/{phoneEpisodeTelemetry.endedEpisodes}
                  </p>
                  <p>
                    Gemini actual requests/success/failure: {phoneEpisodeTelemetry.geminiRequests}/{phoneEpisodeTelemetry.geminiSuccesses}/{phoneEpisodeTelemetry.geminiFailures}
                    {' · '}shadow planned (not sent): {phoneEpisodeTelemetry.shadowPlannedRequests}
                    {' · '}duplicate raw boxes grouped: {phoneEpisodeTelemetry.duplicateDetectionsSuppressed}
                  </p>
                  <p>
                    Request blocks — duplicate/rate/exam/budget/concurrency: {phoneEpisodeTelemetry.requestsSuppressedAsDuplicate}/{phoneEpisodeTelemetry.requestsBlockedByRateLimit}/{phoneEpisodeTelemetry.requestsBlockedByExamLimit}/{phoneEpisodeTelemetry.requestsBlockedByBudget}/{phoneEpisodeTelemetry.requestsBlockedByRoomConcurrency}
                    {' · '}projected budget units: {phoneEpisodeTelemetry.budgetUnitsUsed}
                  </p>
                  <p>
                    Hand count: {phoneEpisodeTelemetry.handCount ?? 'unknown'}
                    {' · '}COCO latency: {phoneEpisodeTelemetry.cocoInferenceMs === null ? '—' : `${phoneEpisodeTelemetry.cocoInferenceMs.toFixed(1)} ms`}
                    {' · '}Hand latency: {phoneEpisodeTelemetry.handInferenceMs === null ? '—' : `${phoneEpisodeTelemetry.handInferenceMs.toFixed(1)} ms`}
                    {' · '}pipeline: {phoneEpisodeTelemetry.pipelineLatencyMs === null ? '—' : `${phoneEpisodeTelemetry.pipelineLatencyMs.toFixed(1)} ms`}
                    {' · '}Hand model load: {phoneEpisodeTelemetry.handModelLoadMs === null ? '—' : `${phoneEpisodeTelemetry.handModelLoadMs.toFixed(0)} ms`}
                  </p>
                  <p>
                    Association — overlap/near/possible/far/ambiguous/no hand: {phoneEpisodeTelemetry.associationCounts.BOX_OVERLAPS_HAND}/{phoneEpisodeTelemetry.associationCounts.NEAR_HAND}/{phoneEpisodeTelemetry.associationCounts.POSSIBLE_INTERACTION}/{phoneEpisodeTelemetry.associationCounts.FAR_FROM_HAND}/{phoneEpisodeTelemetry.associationCounts.AMBIGUOUS}/{phoneEpisodeTelemetry.associationCounts.NO_HAND}
                  </p>
                  {(phoneDetectionDebug.episodes ?? []).map((episode) => (
                    <p key={episode.id}>
                      {episode.id} · {episode.state} · {episode.detectorClass}
                      {' · '}best frame {episode.bestSample.frameId}, detectionIndex {episode.bestSample.sourceIndex}
                      {' · '}{episode.bestSample.association}
                      {' · '}shadow planned {episode.shadowPlanned ? 'yes' : 'no'}
                    </p>
                  ))}
                </section>
              )}
              {phoneDetectionFrameStats.map((stats) => (
                <p key={stats.frameId}>
                  Frame {stats.frameId}: detected {stats.detected} · queued {stats.queued}
                  {' · '}crop_failed_detected {stats.crop_failed_detected}
                  {' · '}crop_failed_enqueued {stats.crop_failed_enqueued}
                  {' · '}crop_failed_persisted {stats.crop_failed_persisted}
                  {' · '}crop_failed_unconfirmed {stats.crop_failed_unconfirmed}
                  {' · '}gemini_succeeded {stats.gemini_succeeded} · gemini_failed {stats.gemini_failed}
                  {' · '}processing_failed {stats.processing_failed} · server_pending {stats.server_pending}
                  {' · '}delivery_unconfirmed {stats.delivery_unconfirmed}
                  {' · '}cancelled_before_delivery {stats.cancelled_before_delivery} · pending {stats.pending}
                </p>
              ))}
              <p>
                Submission queue: active {phoneDetectionDebug.queueStats.active}
                {' · '}pending {phoneDetectionDebug.queueStats.pending}
                {' · '}producer waiting {phoneDetectionDebug.queueStats.waiting}
                {' · '}outstanding {phoneDetectionDebug.queueStats.outstanding}/{phoneDetectionDebug.queueStats.capacity}
                {' · '}backpressure paused {phoneDetectionDebug.queueStats.backpressure_paused ? 'yes' : 'no'}
                {' · '}pause count {phoneDetectionDebug.queueStats.backpressure_pause_count}
              </p>
              <p>
                detected/queued/pending are client counters; success/failure/server_pending count server replies.
                delivery_unconfirmed means no saved event was confirmed (including a failed one-shot lookup); POST is not retried.
              </p>
              <p>
                Skipped Face Mesh busy: {phoneDetectionDebug.faceBusySkipCount}
                {' · '}inference busy: {phoneDetectionDebug.inferenceBusySkipCount}
                {' · '}stale results discarded: {phoneDetectionDebug.staleResultDiscardCount}
              </p>
              {phoneDetectionDebug.predictions.length === 0
                ? <p>COCO-SSD Lite không trả về detector box.</p>
                : phoneDetectionDebug.predictions.map((prediction, index) => (
                  <p key={`${prediction.className}-${index}`}>
                    {prediction.className} {prediction.confidence === null ? 'confidence unavailable' : `${(prediction.confidence * 100).toFixed(1)}%`}
                    {' · '}bbox {prediction.bbox ? `[${prediction.bbox.map((value) => value.toFixed(0)).join(', ')}]` : 'missing'}
                    {' · '}{prediction.boundingBoxValid ? 'box OK' : 'box invalid'}
                    {phoneDetectionDebug.associations?.find((item) => item.sourceIndex === prediction.sourceIndex)
                       && ` · ${phoneDetectionDebug.associations.find((item) => item.sourceIndex === prediction.sourceIndex)?.status}`}
                  </p>
                ))}
            </div>
          )}
          {phoneDetectionCopyStatus  && <p role="status" className="mt-1 text-violet-800">{phoneDetectionCopyStatus}</p>}
        </section>
      )}
      {behaviorWarnings.length > 0  && (
        <section role="status" aria-live="polite" className="max-h-28 shrink-0 overflow-y-auto border-b border-amber-400 bg-amber-50 px-4 py-2 text-xs text-amber-950">
          <p className="font-bold">{t(language, 'examWorkspace.signalsRecorded')}</p>
          <ul className="mt-1 space-y-0.5">
            {behaviorWarnings.map((warning) => (
              <li key={warning.id}>
                {warning.message}
                {warning.durationSeconds > 0  && ` - ${warning.durationSeconds.toFixed(1)} ${t(language, 'examWorkspace.seconds')}`}
                {' - '}
                {new Intl.DateTimeFormat(studentLocale(language), { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(warning.timestamp))}
              </li>
            ))}
          </ul>
        </section>
      )}
      {securityAlert  && (
        <div className="fixed inset-0 z-[2147483001] flex h-dvh w-screen items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]" role="presentation">
          <section role="alertdialog" aria-modal="true" aria-labelledby="exam-security-alert-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><AlertTriangle className="h-5 w-5" /></span>
            </div>
            <h2 id="exam-security-alert-title" className="mt-3 text-lg font-bold text-slate-900">{t(language, 'examWorkspace.securityTitle')}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">{securityAlert}</p>
            <button type="button" autoFocus onClick={() => setSecurityAlert('')} className="mt-5 w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700">{t(language, 'examWorkspace.understood')}</button>
          </section>
        </div>
      )}
      {cameraQuestionId !== null  && (
        <div className="fixed inset-0 z-[2147483002] flex items-center justify-center bg-slate-950/75 p-4">
          <section role="dialog" aria-modal="true" aria-label={t(language, 'examWorkspace.webcamCapture')} className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="font-bold text-slate-900">{t(language, 'examWorkspace.captureQuestion', { number: cameraQuestionId })}</h2>
              <button
                type="button"
                onClick={() => { stopCamera(); setCameraError(''); }}
                aria-label={t(language, 'examWorkspace.closeCamera')}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </header>
            <div className="space-y-3 p-4">
              <video ref={cameraVideoRef} autoPlay playsInline muted className="max-h-[60vh] w-full rounded-xl bg-slate-950 object-contain" />
              {cameraError  && <p role="alert" className="text-sm text-rose-700">{cameraError}</p>}
              <button
                type="button"
                onClick={() => void captureWebcamImage()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 font-bold text-white hover:bg-blue-800"
              >
                <Camera className="h-5 w-5" />
                {t(language, 'examWorkspace.capture')}
              </button>
            </div>
          </section>
        </div>
      )}
      {mobileQrSession  && (
        <div className="fixed inset-0 z-[2147483002] flex items-center justify-center bg-slate-950/75 p-4">
          <section role="dialog" aria-modal="true" aria-label={t(language, 'examWorkspace.phoneCapture')} className="w-full max-w-md rounded-2xl bg-white p-5 text-center shadow-2xl">
            <div className="flex items-center justify-between gap-3 text-left">
              <div>
                <h2 className="font-bold text-slate-900">{t(language, 'examWorkspace.phoneCapture')}</h2>
                <p className="mt-1 text-xs text-slate-500">{t(language, 'examWorkspace.question', { number: mobileQrSession.questionNumber })}</p>
              </div>
              <button
                type="button"
                onClick={() => void closeMobileQr()}
                aria-label={t(language, 'examWorkspace.closeQr')}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mx-auto mt-4 inline-flex rounded-xl border border-slate-200 bg-white p-3">
              <QRCodeSVG
                value={getMobileUploadUrl(mobileQrSession.token)}
                size={224}
                level="M"
                includeMargin
              />
            </div>
            <p role="status" className="mt-3 text-sm text-slate-600">{t(language, 'examWorkspace.scanQr')}</p>
            <p className="mt-1 text-xs text-slate-500">
              {t(language, 'examWorkspace.qrExpires', { time: new Intl.DateTimeFormat(studentLocale(language), { hour: '2-digit', minute: '2-digit' }).format(new Date(mobileQrSession.expiresAt)) })}
            </p>
            {mobileQrError  && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{mobileQrError}</p>}
            <button type="button" onClick={() => void closeMobileQr()} className="mt-4 w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              {t(language, 'examWorkspace.cancelQr')}
            </button>
          </section>
        </div>
      )}
      {selectedEssayImage?.dataUrl  && (
        <div
          className="fixed inset-0 z-[2147483002] flex items-center justify-center bg-slate-950/75 p-4"
          role="presentation"
          onClick={() => setSelectedEssayImage(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`Xem ảnh ${selectedEssayImage.name}`}
            onClick={(event) => event.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
          >
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <h2 className="min-w-0 truncate text-sm font-semibold text-slate-800">{selectedEssayImage.name}</h2>
              <button
                type="button"
                onClick={() => setSelectedEssayImage(null)}
                aria-label="Đóng ảnh"
                className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </header>
            <div className="flex min-h-48 flex-1 items-center justify-center overflow-auto bg-slate-100 p-4">
              <img src={selectedEssayImage.dataUrl} alt={selectedEssayImage.name} className="max-h-[78vh] max-w-full object-contain" />
            </div>
          </section>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_320px] lg:overflow-hidden">
        <section className="min-w-0 space-y-4 p-3 sm:p-5 lg:overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <p className="text-sm font-semibold text-slate-700">{t(language, 'examWorkspace.questionLayout')}</p>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
              <button type="button" onClick={() => setQuestionLayout('vertical')} aria-pressed={questionLayout === 'vertical'} className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${questionLayout === 'vertical' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white'}`}>{t(language, 'examWorkspace.vertical')}</button>
              <button type="button" onClick={() => setQuestionLayout('horizontal')} aria-pressed={questionLayout === 'horizontal'} className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${questionLayout === 'horizontal' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white'}`}>{t(language, 'examWorkspace.horizontal')}</button>
            </div>
          </div>

          {(questionLayout === 'vertical' ? attemptQuestions : [attemptQuestions[currentIndex]]).map((item) => {
            const answerState = item.kind === 'true-false'  && answers[item.id]
              ? JSON.parse(answers[item.id]) as Record<number, string>
              : {};
            const firstInSection = item.displayNumber === 1;
            const sectionPoints = questions
              .filter((question) => (question.sectionId ?? question.sectionTitle ?? `legacy-${question.kind}`) === item.sectionId)
              .reduce((total, question) => total + question.points, 0);
            const questionsInSection = attemptQuestions.filter((question) => question.sectionId === item.sectionId);
            const firstQuestionPoints = questionsInSection[0]?.points;
            const hasSameQuestionPoints = questionsInSection.every((question) => question.points === firstQuestionPoints);
            const sectionPointLabel = hasSameQuestionPoints  && item.kind !== 'true-false'
              ? t(language, 'examWorkspace.pointsPerQuestion', { points: formatPoints(firstQuestionPoints ?? 0) })
              : t(language, 'examWorkspace.sectionPoints', { points: formatPoints(sectionPoints) });
            return (
              <article id={`exam-question-${item.id}`} key={item.id} className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
                {firstInSection  && (
                  <header className="mb-5 rounded-xl border border-blue-100 bg-blue-50/70 p-4">
                    <h2 className="font-extrabold tracking-tight text-slate-900">{item.sectionTitle} <span className="whitespace-nowrap">({formatPoints(sectionPoints)} {t(language, 'examWorkspace.points')})</span></h2>
                    <p className="mt-2 text-sm leading-6 text-slate-800">
                      <strong>
                        {item.sectionInstruction} {sectionPointLabel}
                      </strong>
                    </p>
                  </header>
                )}
                <div className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-slate-100 pb-4">
                  <h2 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">{t(language, 'examWorkspace.question', { number: item.displayNumber })}</h2>
                  <span className="text-sm font-medium text-slate-800">({formatPoints(item.points)} {t(language, 'examWorkspace.points')})</span>
                </div>

                <h3 className="mb-5 text-lg font-semibold leading-8 text-slate-900 sm:text-xl"><MathText text={item.prompt} enableGfm /></h3>
                {item.illustration  && (
                  <img
                    src={item.illustration.dataUrl}
                    alt={item.illustration.alt}
                    className="mx-auto mb-5 max-h-80 max-w-full rounded-xl object-contain"
                  />
                )}

                {item.kind === 'choice'  && (
                  <div className="grid gap-3">
                    {item.options?.map((option, index) => {
                      const selected = answers[item.id] === String(index);
                      return (
                        <button key={option} type="button" onClick={() => setAnswer(item.id, String(index))} className={`flex min-h-12 items-center gap-3 rounded-xl border px-4 py-3 text-left text-base transition ${selected ? 'border-blue-400 bg-blue-50 text-blue-900 ring-2 ring-blue-100' : 'border-slate-200 hover:border-blue-300 hover:bg-slate-50'}`}>
                          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 text-slate-600'}`}>{String.fromCharCode(65 + index)}</span>
                          <MathText text={option} className="flex-1" enableGfm />
                          {selected  && <Check className="h-5 w-5 text-blue-700" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {item.kind === 'true-false'  && (
                  <div className="space-y-3">
                    {item.statements?.map((statement, index) => (
                      <div key={statement} className="grid gap-3 rounded-xl border border-slate-100 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
                        <p className="text-base leading-7 text-slate-700"><strong className="mr-2 text-slate-900">{String.fromCharCode(97 + index)}.</strong><MathText text={statement} enableGfm /></p>
                        <div className="flex gap-2">
                          {(['Đúng', 'Sai'] as const).map((value) => (
                            <button key={value} type="button" onClick={() => setTrueFalse(item.id, index, value)} aria-pressed={answerState[index] === value} className={`min-w-20 rounded-lg border px-4 py-2 text-sm font-semibold transition ${answerState[index] === value ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>{t(language, value === 'Đúng' ? 'examWorkspace.true' : 'examWorkspace.false')}</button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {item.kind === 'short'  && (
                  <div>
                    <label className="block">
                      <span className="text-sm font-medium text-slate-700">{t(language, 'examWorkspace.shortAnswer')}</span>
                      <input
                        value={answers[item.id] ?? ''}
                        onChange={(event) => setAnswer(item.id, event.target.value)}
                        placeholder={t(language, 'examWorkspace.answerPlaceholder')}
                        className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-base outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                      />
                    </label>
                  </div>
                )}

                {item.kind === 'essay'  && (
                  <div className="space-y-3">
                    <p className="text-sm text-slate-500">{t(language, 'examWorkspace.essayHint')}</p>
                    <div
                      className="space-y-3"
                      onBlurCapture={(event) => {
                        if (!(event.relatedTarget instanceof Node)
                          || !event.currentTarget.contains(event.relatedTarget)) {
                          const editor = event.currentTarget;
                          window.requestAnimationFrame(() => {
                            if (!editor.contains(document.activeElement)) {
                              setEditingEssay((current) => ({ ...current, [item.id]: false }));
                            }
                          });
                        }
                      }}
                    >
                      <span className="text-sm font-medium text-slate-700">{t(language, 'examWorkspace.yourWork')}</span>
                      {answers[item.id]?.trim()  && !editingEssay[item.id] ? (
                        <button
                          type="button"
                          onClick={() => setEditingEssay((current) => ({ ...current, [item.id]: true }))}
                          title={t(language, 'examWorkspace.editAnswer')}
                          className="mt-2 flex min-h-32 w-full flex-col items-start justify-start select-text whitespace-pre-wrap rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-base font-normal leading-7 text-slate-800 hover:border-blue-300 hover:bg-blue-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        >
                          <AnswerPreview text={answers[item.id]} />
                        </button>
                      ) : (
                        <div className="mt-2">
                          <textarea
                            ref={editingEssay[item.id] ? essayTextareaRef : undefined}
                            value={answers[item.id] ?? ''}
                            onChange={(event) => setAnswer(item.id, event.target.value)}
                            rows={6}
                            aria-label={t(language, 'examWorkspace.essayLabel')}
                            placeholder={t(language, 'examWorkspace.essayPlaceholder')}
                            className="block min-h-32 w-full resize-y rounded-xl border border-slate-200 px-4 py-3 text-left align-top text-base leading-6 outline-none [align-content:start] transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                          />
                        </div>
                      )}
                    {essayImages[item.id]?.length ? (
                      <div className="mt-3 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3" aria-label={t(language, 'examWorkspace.attachments')}>
                        {essayImages[item.id].map((image) => (
                          <div key={image.id} className="flex min-w-0 items-start gap-2">
                            <button
                              type="button"
                              disabled={!image.dataUrl}
                              onClick={() => setSelectedEssayImage(image)}
                              aria-label={t(language, 'examWorkspace.viewImage', { name: image.name })}
                              className="block h-24 w-28 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white disabled:cursor-wait"
                            >
                              {image.dataUrl ? (
                                <img src={image.dataUrl} alt={image.name} className="h-full w-full object-contain" />
                              ) : (
                                <span className="flex h-full items-center justify-center text-xs text-slate-400">{t(language, 'examWorkspace.loading')}</span>
                              )}
                            </button>
                            <div className="min-w-0 pt-1">
                              <p className="max-w-48 truncate text-xs font-semibold text-slate-700">{image.name}</p>
                              <p className="mt-1 text-[0.6875rem] text-emerald-700">{t(language, 'examWorkspace.attached')}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void removeEssayImage(item.id, image)}
                              aria-label={t(language, 'examWorkspace.removeImage')}
                              title={t(language, 'examWorkspace.removeImage')}
                              className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-100 hover:text-rose-700"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      disabled={!answers[item.id]?.trim() || formattingQuestionId !== null}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void formatEssayAnswer(item.id)}
                      className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-blue-200 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Sparkles className="h-4 w-4" />
                      {formattingQuestionId === item.id ? t(language, 'examWorkspace.normalizeLoading') : t(language, 'examWorkspace.normalize')}
                    </button>
                    {formatErrors[item.id]  && <p role="alert" className="text-sm text-rose-700">{formatErrors[item.id]}</p>}
                    {!essayImages[item.id]?.length  && (
                      <>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={Object.values(essayImages).reduce((total, items) => total + items.length, 0) >= maxEssayImages}
                            onClick={() => void openWebcam(item.id)}
                            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-xs font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Camera className="h-4 w-4" /> {t(language, 'examWorkspace.webcamButton')}
                          </button>
                          <button
                            type="button"
                            disabled={Object.values(essayImages).reduce((total, items) => total + items.length, 0) >= maxEssayImages || mobileQrLoading}
                            onClick={() => void openMobileQr(item.id)}
                            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Smartphone className="h-4 w-4" />
                            {mobileQrLoading ? t(language, 'examWorkspace.qrLoading') : t(language, 'examWorkspace.phoneCapture')}
                          </button>
                        </div>
                        <p className="text-xs text-slate-500">{t(language, 'examWorkspace.imageLimit')}</p>
                      </>
                    )}
                    {imageStatus[item.id]  && <p role="status" className="text-sm text-blue-700">{imageStatus[item.id]}</p>}
                  </div>
                  </div>
                )}

                {questionLayout === 'horizontal'  && (
                  <footer className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
                    <button type="button" disabled={currentIndex === 0 || !settings.allowBackNavigation} onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40">
                      <ArrowLeft className="h-4 w-4" /> {t(language, 'examWorkspace.previous')}
                    </button>
                    <button type="button" onClick={() => currentIndex === attemptQuestions.length - 1 ? setConfirmSubmit(true) : setCurrentIndex((index) => index + 1)} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700">
                      {t(language, currentIndex === attemptQuestions.length - 1 ? 'examWorkspace.finish' : 'examWorkspace.next')} <ArrowRight className="h-4 w-4" />
                    </button>
                  </footer>
                )}
              </article>
            );
          })}
        </section>

        <aside className="min-w-0 space-y-3 border-t border-slate-200 bg-white p-3 sm:p-4 lg:overflow-y-auto lg:border-l lg:border-t-0">
          <section className={`rounded-xl border p-3 ${isTimeLow ? 'border-rose-200 bg-rose-50' : 'border-blue-100 bg-blue-50'}`}>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><Clock3 className="h-4 w-4" /> {t(language, 'examWorkspace.timeRemaining')}</p>
            <p className={`mt-1 text-2xl font-extrabold tabular-nums ${isTimeLow ? 'text-rose-700' : 'text-blue-800'}`}>{formatDuration(secondsLeft)}</p>
          </section>

          <section className="rounded-xl border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-800">{t(language, 'examWorkspace.questionMatrix')}</h2>
            </div>
            <div className="mt-3 grid grid-cols-6 gap-1.5">
              {attemptQuestions.map((item, index) => (
                <button key={item.id} type="button" disabled={!settings.allowBackNavigation  && index < currentIndex} onClick={() => {
                  setCurrentIndex(index);
                  if (questionLayout === 'vertical') document.getElementById(`exam-question-${item.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }} aria-label={t(language, 'examWorkspace.goToQuestion', { section: item.sectionTitle, number: item.displayNumber })} aria-current={currentIndex === index ? 'step' : undefined} className={`flex aspect-square items-center justify-center rounded-md text-xs font-bold transition ${currentIndex === index ? 'bg-blue-600 text-white ring-2 ring-blue-200' : answeredQuestions.has(item.id) ? 'bg-emerald-500 text-white hover:bg-emerald-600' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                  {item.displayNumber}
                </button>
              ))}
            </div>
          </section>

          {settings.requireCamera  && (
            <section className="overflow-hidden rounded-xl border border-slate-200">
              <div className="flex items-center justify-between px-3 py-2">
                <h2 className="text-xs font-bold text-slate-800">Webcam</h2>
                <span className="inline-flex items-center gap-1 text-[0.625rem] font-semibold text-emerald-700"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" /> {t(language, 'examWorkspace.deviceActive')}</span>
              </div>
              <video ref={videoRef} autoPlay muted playsInline className="aspect-video w-full bg-slate-950 object-cover" />
              <p className="px-3 py-2 text-[0.625rem] text-slate-500">{t(language, 'examWorkspace.videoLocalOnly')}</p>
            </section>
          )}
          {settings.requireMicrophone  && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
              <Mic className="h-4 w-4 text-emerald-700" /> {t(language, 'examWorkspace.microphoneChecked')}
            </div>
          )}

          <button type="button" onClick={() => setConfirmSubmit(true)} disabled={!settings.allowEarlySubmit  && secondsLeft > 0} data-guide-target={settings.allowEarlySubmit || secondsLeft <= 0 ? 'student-exam-submit' : undefined} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50">
            <Send className="h-4 w-4" /> {t(language, 'examWorkspace.submit')}
          </button>
          {!settings.allowEarlySubmit  && secondsLeft > 0  && <p className="text-xs text-slate-500">{t(language, 'examWorkspace.submitAtEndOnly')}</p>}
          {submissionError  && (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-800">
              <p>{submissionError}</p>
              <button type="button" onClick={() => void submitExam('Nộp lại bài thi')} className="mt-2 font-bold underline">{t(language, 'examWorkspace.retrySave')}</button>
            </div>
          )}
        </aside>
      </div>

      {confirmSubmit  && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/50 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="submit-exam-title" className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><AlertTriangle className="h-5 w-5" /></span>
            <h2 id="submit-exam-title" className="mt-3 text-lg font-bold text-slate-900">{t(language, 'examWorkspace.confirmSubmit')}</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">{t(language, 'examWorkspace.submitConfirmation', { answered: answeredCount, total: questions.length })}</p>
            {isSubmitting  && <p role="status" className="mt-2 text-sm text-blue-700">{t(language, 'examWorkspace.saving')}</p>}
            {!settings.allowEarlySubmit  && secondsLeft > 0  && <p className="mt-2 text-sm text-amber-800">{t(language, 'examWorkspace.submitAtEndTeacher')}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmSubmit(false)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">{t(language, 'examWorkspace.continue')}</button>
              <button type="button" disabled={isSubmitting || (!settings.allowEarlySubmit  && secondsLeft > 0)} onClick={() => void submitExam()} className="rounded-lg bg-rose-600 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50">{isSubmitting ? t(language, 'examWorkspace.savingShort') : t(language, 'examWorkspace.submit')}</button>
            </div>
          </section>
        </div>
      )}
      {examTerminated  && (
        <div className="fixed inset-0 z-[2147483003] flex items-center justify-center bg-slate-950/80 p-4">
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="exam-terminated-title"
            className="w-full max-w-lg rounded-2xl border-2 border-rose-200 bg-white p-6 shadow-2xl"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
              <X className="h-6 w-6" />
            </span>
            <h2 id="exam-terminated-title" className="mt-4 text-xl font-black text-slate-950">
              Phiên thi đã kết thúc
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-700">
              Giáo viên đã kết thúc lượt làm bài. Bạn không thể vào lại phiên thi này.
            </p>
            <button
              type="button"
              autoFocus
              onClick={onExit}
              className="mt-5 min-h-11 w-full rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-800"
            >
              Quay lại danh sách phòng thi
            </button>
          </section>
        </div>
      )}
    </main>,
    document.body,
  );
}

function BookIcon() {
  return <CheckCircle2 className="h-4 w-4" />;
}
