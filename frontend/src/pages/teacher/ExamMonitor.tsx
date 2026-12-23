import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  acknowledgeTeacherExamObjectCheck,
  getTeacherExamObjectEvidence,
  listTeacherExamObjectChecks,
  terminateTeacherExamSessionForPhoneAlert,
  type TeacherExamObjectCheck,
} from '@/api/schoolApi';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CalendarClock,
  Check,
  Clock3,
  Eye,
  FileText,
  Play,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { defaultAssessmentSections } from './assessmentStorage';
import { summarizeExamBehaviorLogs } from './examBehaviorLogSummary';
import { countStudentTabSwitches } from './examSessionEventCounts';
import { needsTeacherReview } from '@/utils/examReviewCriteria';
import { findPendingConsecutivePhoneAlert } from '@/utils/phoneReviewPause';
import {
  demoCalculatorObjectCheckEventId,
  demoPhoneObjectCheckEventId,
  type ExamBehaviorLog,
  type ExamRoomRecord,
  type ExamRoomStatus,
  type ExamSessionStatus,
} from './examRoomDemoData';
import { sortByVietnameseName } from './studentSorting';

const roomStatusLabels: Record<ExamRoomStatus, string> = {
  draft: 'Bản nháp',
  scheduled: 'Sắp diễn ra',
  open: 'Đang mở',
  closed: 'Kết thúc',
  completed: 'Kết thúc',
};

const sessionStatusLabels: Record<ExamSessionStatus, string> = {
  'not-started': 'Chưa vào',
  'in-progress': 'Đang làm',
  submitted: 'Đã nộp',
  disconnected: 'Mất kết nối',
  review: 'Cần xem xét',
  terminated: 'Đã kết thúc',
};

const sessionStatusStyles: Record<ExamSessionStatus, string> = {
  'not-started': 'bg-slate-100 text-slate-700',
  'in-progress': 'bg-emerald-50 text-emerald-800',
  submitted: 'bg-blue-50 text-blue-800',
  disconnected: 'bg-amber-50 text-amber-800',
  review: 'bg-rose-50 text-rose-800',
  terminated: 'bg-slate-200 text-slate-800',
};

const roomStatusTextStyles: Record<ExamRoomStatus, string> = {
  draft: 'text-slate-600',
  scheduled: 'text-amber-700',
  open: 'text-emerald-700',
  closed: 'text-slate-600',
  completed: 'text-slate-600',
};

const roomScheduleCardStyles: Record<ExamRoomStatus, string> = {
  draft: 'border-slate-200 bg-slate-50 text-slate-800',
  scheduled: 'border-amber-200 bg-amber-50 text-amber-950',
  open: 'border-emerald-200 bg-emerald-50 text-emerald-950',
  closed: 'border-slate-200 bg-slate-100 text-slate-800',
  completed: 'border-indigo-200 bg-indigo-50 text-indigo-950',
};

type DetailTab = 'overview' | 'monitor' | 'events';
type SessionFilter = 'all' | ExamSessionStatus;

function examFormat(room: ExamRoomRecord) {
  const sections = room.examSnapshot.sections ?? defaultAssessmentSections(room.examSnapshot.questions);
  return sections.map((section) => ({
    ...section,
    questionCount: section.questionIds.filter((id) => room.examSnapshot.questions.some((question) => question.id === id)).length,
  }));
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value));
}

function effectiveRoomStatus(room: ExamRoomRecord, now: number): ExamRoomStatus {
  if (!['scheduled', 'open'].includes(room.status)) return room.status;
  const startsAt = new Date(room.startsAt).getTime();
  if (!Number.isFinite(startsAt)) return room.status;
  if (now >= startsAt + room.durationMinutes * 60_000) return 'completed';
  if (now < startsAt  && (room.status === 'scheduled' || room.status === 'open')) return 'scheduled';
  return room.status === 'scheduled' ? 'open' : room.status;
}

function examTimeRange(startsAt: string, durationMinutes: number) {
  const startDate = new Date(startsAt);
  if (!Number.isFinite(startDate.getTime())) return '';
  const endDate = new Date(startDate.getTime() + durationMinutes * 60_000);
  const formatTime = (date: Date) => new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatTime(startDate)} - ${formatTime(endDate)}`;
}

function countdownLabel(targetTime: number, now: number) {
  const totalSeconds = Math.max(0, Math.ceil((targetTime - now) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':');
}

function roomCode(room: ExamRoomRecord) {
  return room.code?.trim() || room.id.toLocaleUpperCase('en').replace(/[^A-Z0-9]/g, '').slice(-6).padStart(6, '0');
}

function countStatus(room: ExamRoomRecord, status: ExamSessionStatus) {
  return room.sessions.filter((session) => session.status === status).length;
}

function sortSessionsByStudentName(sessions: ExamRoomRecord['sessions']) {
  return sortByVietnameseName(sessions, (session) => session.studentName);
}

const behaviorLogLabels: Record<ExamBehaviorLog['eventType'], string> = {
  tab_hidden: 'Rời trang thi hoặc chuyển tab',
  face_missing: 'Không thấy khuôn mặt',
  multiple_faces: 'Có nhiều khuôn mặt',
  speech_activity: 'Có âm thanh trong phòng',
};

const objectClassificationLabels = {
  PHONE: 'Điện thoại',
  CALCULATOR: 'Máy tính',
  OTHER: 'Vật khác',
  UNCERTAIN: 'Chưa rõ',
} as const;

function logTimestamp(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(date)
    : 'Không rõ thời gian';
}

function behaviorLogDuration(seconds: number) {
  return `${Number(seconds.toFixed(1))} giây`;
}

export function ExamMonitor({
  rooms,
  onEditDraft,
  onUpdateRoom,
  onDeleteRoom,
  onCreateRoom,
  openRoomId,
}: {
  rooms: ExamRoomRecord[];
  onEditDraft: (room: ExamRoomRecord) => void;
  onUpdateRoom: (room: ExamRoomRecord) => void;
  onDeleteRoom: (roomId: string) => void;
  onCreateRoom: () => void;
  openRoomId: string | null;
}) {
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const [roomFilter, setRoomFilter] = useState<'all' | ExamRoomStatus>('all');
  const [roomSearch, setRoomSearch] = useState('');
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>('all');
  const [studentLogClassFilter, setStudentLogClassFilter] = useState('all');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [objectChecks, setObjectChecks] = useState<TeacherExamObjectCheck[]>([]);
  const [objectCheckError, setObjectCheckError] = useState('');
  const [reviewingObjectCheckId, setReviewingObjectCheckId] = useState<string | null>(null);
  const [selectedEvidence, setSelectedEvidence] = useState<{
    eventId: string;
    url: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [evidenceLoadingId, setEvidenceLoadingId] = useState<string | null>(null);
  const evidenceRequestId = useRef(0);
  const [now, setNow] = useState(Date.now);
  const effectiveRooms = useMemo(
    () => rooms.map((room) => ({ ...room, status: effectiveRoomStatus(room, now) })),
    [now, rooms],
  );
  const selectedRoom = effectiveRooms.find((room) => room.id === selectedRoomId);
  const selectedSession = selectedRoom?.sessions.find((session) => session.id === selectedSessionId);
  const selectedObjectCheckRoomId = selectedRoom?.id;
  const selectedRoomIsDemo = selectedRoom?.isDemo;
  const selectedDemoObjectChecks = selectedRoomIsDemo ? selectedSession?.objectChecks : undefined;
  const selectedBehaviorLogGroups = useMemo(
    () => summarizeExamBehaviorLogs(selectedSession?.behaviorLogs ?? []),
    [selectedSession?.behaviorLogs],
  );
  const activePhoneAlert = useMemo(() => findPendingConsecutivePhoneAlert(objectChecks), [objectChecks]);
  const visibleObjectChecks = useMemo(
    () => objectChecks.filter((event) => event.errorCode !== 'OBJECT_CHECK_CROP_FAILED'),
    [objectChecks],
  );
  const objectCheckSummary = useMemo(() => {
    const summary = {
      phone: 0,
      calculator: 0,
      other: 0,
      uncertain: 0,
      pending: 0,
      failed: 0,
    };
    for (const event of visibleObjectChecks) {
      if (event.classification === 'PHONE') summary.phone += 1;
      else if (event.classification === 'CALCULATOR') summary.calculator += 1;
      else if (event.classification === 'OTHER') summary.other += 1;
      else if (event.classification === 'UNCERTAIN') summary.uncertain += 1;
      if (event.reviewStatus === 'PENDING_REVIEW') summary.pending += 1;
      if (event.status === 'failed') summary.failed += 1;
    }
    return summary;
  }, [visibleObjectChecks]);
  const filteredRooms = useMemo(() => {
    const normalizedQuery = roomSearch.trim().toLocaleLowerCase('vi');
    return effectiveRooms.filter((room) => {
      const matchesStatus = roomFilter === 'all'
        || (roomFilter === 'closed' ? room.status === 'closed' || room.status === 'completed' : room.status === roomFilter);
      const matchesSearch = !normalizedQuery
        || room.title.toLocaleLowerCase('vi').includes(normalizedQuery)
        || room.code.toLocaleLowerCase('vi').includes(normalizedQuery);
      return matchesStatus  && matchesSearch;
    });
  }, [effectiveRooms, roomFilter, roomSearch]);
  const roomStatusCounts = {
    open: effectiveRooms.filter((room) => room.status === 'open').length,
    scheduled: effectiveRooms.filter((room) => room.status === 'scheduled').length,
    closed: effectiveRooms.filter((room) => room.status === 'closed' || room.status === 'completed').length,
    all: effectiveRooms.length,
  };
  const visibleSessions = selectedRoom?.sessions.filter((session) => sessionFilter === 'all' || session.status === sessionFilter) ?? [];
  const sessionsByStudentName = selectedRoom ? sortSessionsByStudentName(selectedRoom.sessions) : [];
  const studentLogClasses = useMemo(
    () => [...new Set((selectedRoom?.sessions ?? []).map((session) => session.className.trim()).filter(Boolean))]
      .sort((first, second) => first.localeCompare(second, 'vi')),
    [selectedRoom?.sessions],
  );
  const visibleStudentLogSessions = sessionsByStudentName.filter(
    (session) => studentLogClassFilter === 'all' || session.className.trim() === studentLogClassFilter,
  );

  useLayoutEffect(() => {
    if (openRoomId) {
      evidenceRequestId.current += 1;
      setEvidenceLoadingId(null);
      setSelectedEvidence(null);
      setSelectedRoomId(openRoomId);
      setStudentLogClassFilter('all');
      setDetailTab('overview');
      setSelectedSessionId(null);
    }
  }, [openRoomId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedObjectCheckRoomId || !selectedSessionId) {
      setObjectChecks([]);
      setObjectCheckError('');
      return undefined;
    }
    if (selectedRoomIsDemo) {
      setObjectChecks(selectedDemoObjectChecks ?? []);
      setObjectCheckError('');
      return undefined;
    }
    let active = true;
    const refresh = async () => {
      try {
        const events = await listTeacherExamObjectChecks(selectedObjectCheckRoomId, selectedSessionId);
        if (active) {
          setObjectChecks(events);
          setObjectCheckError('');
        }
      } catch (error) {
        if (active) {
          setObjectCheckError(error instanceof Error ? error.message : 'Không thể tải sự kiện vật thể.');
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedDemoObjectChecks, selectedObjectCheckRoomId, selectedRoomIsDemo, selectedSessionId]);

  useEffect(() => () => {
    if (selectedEvidence?.url?.startsWith('blob:')) URL.revokeObjectURL(selectedEvidence.url);
  }, [selectedEvidence?.url]);

  useEffect(() => () => {
    evidenceRequestId.current += 1;
  }, []);

  const updateStatus = (room: ExamRoomRecord, status: ExamRoomStatus) => {
    onUpdateRoom({ ...room, status });
  };

  const acknowledgePhoneAlert = async (eventId: string) => {
    if (!selectedRoom || !selectedSession) return;
    setReviewingObjectCheckId(eventId);
    try {
      const reviewedEventIds = await acknowledgeTeacherExamObjectCheck(
        selectedRoom.id,
        selectedSession.id,
        eventId,
      );
      const reviewed = new Set(reviewedEventIds);
      setObjectChecks((current) => current.map((event) => (
        reviewed.has(event.eventId) ? { ...event, reviewStatus: 'REVIEWED' } : event
      )));
      setObjectCheckError('');
    } catch (error) {
      setObjectCheckError(error instanceof Error ? error.message : 'Không thể xác nhận cảnh báo PHONE.');
    } finally {
      setReviewingObjectCheckId(null);
    }
  };

  const terminatePhoneAlert = async (eventId: string) => {
    if (!selectedRoom || !selectedSession) return;
    const confirmed = window.confirm(
      `Kết thúc phiên thi của ${selectedSession.studentName} và chặn vào lại phòng thi này? Bài làm chưa nộp sẽ không được tiếp tục.`,
    );
    if (!confirmed) return;
    setReviewingObjectCheckId(eventId);
    try {
      const result = await terminateTeacherExamSessionForPhoneAlert(
        selectedRoom.id,
        selectedSession.id,
        eventId,
      );
      const reviewed = new Set(result.eventIds);
      setObjectChecks((current) => current.map((event) => (
        reviewed.has(event.eventId) ? { ...event, reviewStatus: 'REVIEWED' } : event
      )));
      onUpdateRoom({
        ...selectedRoom,
        sessions: selectedRoom.sessions.map((session) => (
          session.id === selectedSession.id
            ? { ...session, status: 'terminated', hasPendingPhoneDetection: false, remainingMinutes: null }
            : session
        )),
      });
      setObjectCheckError('');
    } catch (error) {
      setObjectCheckError(error instanceof Error ? error.message : 'Không thể kết thúc phiên thi.');
    } finally {
      setReviewingObjectCheckId(null);
    }
  };

  const deleteRoom = (room: ExamRoomRecord) => {
    if (!window.confirm(`Xác nhận xóa phòng "${room.title}"?`)) return;
    if (!window.confirm(`Xác nhận lần cuối: xóa phòng "${room.title}"? Thao tác này không thể hoàn tác.`)) return;
    onDeleteRoom(room.id);
  };

  const openObjectEvidence = async (roomId: string, sessionId: string, eventId: string) => {
    if (selectedRoom?.isDemo) {
      setSelectedEvidence({
        eventId,
        url: '/demo-phone-evidence.png',
        loading: false,
        error: null,
      });
      return;
    }
    const requestId = evidenceRequestId.current + 1;
    evidenceRequestId.current = requestId;
    setEvidenceLoadingId(eventId);
    setSelectedEvidence({ eventId, url: null, loading: true, error: null });
    try {
      const blob = await getTeacherExamObjectEvidence(roomId, sessionId, eventId);
      if (blob.size === 0 || blob.type !== 'image/jpeg') {
        throw new Error('Phản hồi ảnh evidence không hợp lệ.');
      }
      if (evidenceRequestId.current !== requestId) return;
      setSelectedEvidence({ eventId, url: URL.createObjectURL(blob), loading: false, error: null });
    } catch (error) {
      if (evidenceRequestId.current !== requestId) return;
      setSelectedEvidence({
        eventId,
        url: null,
        loading: false,
        error: error instanceof Error ? error.message : 'Không thể tải ảnh evidence.',
      });
    } finally {
      if (evidenceRequestId.current === requestId) setEvidenceLoadingId(null);
    }
  };

  const closeObjectEvidence = () => {
    evidenceRequestId.current += 1;
    setEvidenceLoadingId(null);
    setSelectedEvidence(null);
  };

  const renderObjectCheck = (event: TeacherExamObjectCheck) => {
    const title = event.classification
      ? objectClassificationLabels[event.classification]
      : event.status === 'failed' ? 'Chưa xử lý được' : 'Đang kiểm tra ảnh';
    const tone = event.status === 'failed'
      ? 'border-l-rose-600 bg-rose-50'
      : event.classification === 'PHONE' || event.classification === 'UNCERTAIN'
        ? 'border-l-amber-500 bg-amber-50'
        : 'border-l-blue-500 bg-blue-50';
    const reviewStatusLabel = event.reviewStatus === 'PENDING_REVIEW'
      ? 'Cần giáo viên xem'
      : event.reviewStatus === 'REVIEWED' ? 'Đã xem' : 'Không cần xem';

    return (
      <article
        key={event.id}
        data-guide-target={selectedRoom?.isDemo
          ? event.eventId === demoPhoneObjectCheckEventId
            ? 'teacher-exam-monitor-phone-demo-result'
            : event.eventId === demoCalculatorObjectCheckEventId
              ? 'teacher-exam-monitor-calculator-demo-result'
              : undefined
          : undefined}
        className={`rounded-xl border border-slate-200 border-l-4 ${tone} p-4 text-base`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="font-bold text-slate-950">
              {title}
              {event.classification  && event.confidence !== null
                ? ` · ${Math.round(event.confidence * 100)}%`
                : ''}
            </h4>
            <p className="mt-1 text-sm text-slate-700">{logTimestamp(event.detectedAt)}</p>
          </div>
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${
            event.reviewStatus === 'PENDING_REVIEW'
              ? 'bg-amber-200 text-amber-950'
              : 'bg-white text-slate-700'
          }`}>
            {reviewStatusLabel}
          </span>
        </div>
        {event.reason  && (
          <details open={selectedRoom?.isDemo} className="mt-3 rounded-lg bg-white/80 p-3">
            <summary className="cursor-pointer font-semibold text-slate-800">Nhận xét</summary>
            <p className="mt-2 text-sm leading-6 text-slate-700">{event.reason}</p>
          </details>
        )}
        {event.hasEvidence  && selectedRoom  && selectedSession  && (
          <button
            type="button"
            disabled={evidenceLoadingId !== null}
            onClick={() => void openObjectEvidence(selectedRoom.id, selectedSession.id, event.eventId)}
            data-guide-target={event.hasEvidence ? 'teacher-exam-monitor-object-evidence-open' : undefined}
            className="mt-3 min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-900 hover:bg-slate-100 disabled:opacity-50"
          >
            {evidenceLoadingId === event.eventId
              ? 'Đang mở ảnh…'
              : event.classification === 'OTHER' ? 'Xem ảnh xem trước' : 'Mở ảnh crop'}
          </button>
        )}
      </article>
    );
  };

  if (selectedRoom) {
    const formatSections = examFormat(selectedRoom);
    const tabs: { id: DetailTab; label: string }[] = [
      { id: 'overview', label: 'Tổng quan' },
      ...(['open', 'closed', 'completed'].includes(selectedRoom.status)
        ? [{ id: 'monitor' as const, label: selectedRoom.status === 'open' ? 'Sự cố đang diễn ra' : 'Phiên thi' }]
        : []),
      { id: 'events', label: 'Nhật ký học sinh' },
    ];
    const canStart = selectedRoom.status === 'scheduled';
    return (
      <main className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => { setSelectedRoomId(null); setSelectedSessionId(null); }} className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900"><ArrowLeft className="h-4 w-4" /> Danh sách phòng</button>
          <div className="flex flex-wrap gap-2">
            {selectedRoom.status === 'draft'  && <button type="button" onClick={() => onEditDraft(selectedRoom)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-white">Tiếp tục cấu hình</button>}
            {canStart  && <button type="button" onClick={() => updateStatus(selectedRoom, 'open')} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700"><Play className="h-4 w-4" /> Mở phòng</button>}
          </div>
        </div>
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <header data-guide-target="teacher-exam-monitor-room" className="border-b border-blue-100 bg-gradient-to-r from-blue-50 via-white to-indigo-50 p-5 sm:p-6">
            <div className="min-w-0">
              <div className="flex items-start gap-3">
                <div className="min-w-0">
                  <h1 className="text-xl font-bold text-slate-950 sm:text-2xl">{selectedRoom.title}</h1>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-600">
                    <span>Mã phòng: <strong className="font-extrabold tracking-wide text-blue-800">{roomCode(selectedRoom)}</strong> - {selectedRoom.classNames.join(', ')}</span>
                  </p>
                </div>
              </div>
            </div>
          </header>
          <nav data-guide-target="teacher-exam-monitor-tabs" data-guide-active-tab={detailTab} className="flex flex-wrap gap-1 border-b border-slate-100 px-3 pt-2">
            {tabs.map((tab) => <button key={tab.id} type="button" onClick={() => setDetailTab(tab.id)} data-guide-target={tab.id === 'events' ? 'teacher-exam-monitor-events-tab' : undefined} className={`rounded-t-lg border-b-2 px-3 py-2.5 text-sm font-semibold ${detailTab === tab.id ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{tab.label}</button>)}
          </nav>

          {detailTab === 'overview'  && (
            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <article className="rounded-xl border border-blue-100 bg-blue-50/70 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-blue-800"><Users className="h-4 w-4" /> Học sinh tham gia</div><p className="mt-2 text-2xl font-black text-slate-950">{selectedRoom.sessions.filter((session) => session.status !== 'not-started').length}<span className="text-base font-semibold text-slate-500"> / {selectedRoom.studentCount}</span></p></article>
                <article className="rounded-xl border border-indigo-100 bg-indigo-50/70 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-indigo-800"><Check className="h-4 w-4" /> Đã nộp</div><p className="mt-2 text-2xl font-black text-slate-950">{countStatus(selectedRoom, 'submitted')}<span className="text-base font-semibold text-slate-500"> / {selectedRoom.studentCount}</span></p></article>
                <article className="rounded-xl border border-amber-100 bg-amber-50/70 p-4"><div className="flex items-center gap-2 text-sm font-semibold text-amber-800"><AlertTriangle className="h-4 w-4" /> Cần xem</div><p className="mt-2 text-2xl font-black text-slate-950">{selectedRoom.sessions.filter(needsTeacherReview).length}<span className="text-base font-semibold text-slate-500"> / {selectedRoom.studentCount}</span></p></article>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <article data-guide-target="teacher-exam-monitor-schedule-card" data-guide-large-target className="flex h-full flex-col rounded-xl border border-slate-200 border-t-4 border-t-blue-500 bg-white p-5 md:min-h-[440px]">
                  <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><CalendarClock className="h-5 w-5 text-blue-600" /> Lịch thi</h2>
                  <dl className="mt-4 flex flex-1 flex-col gap-3">
                    <div className="flex flex-1 flex-col justify-center rounded-xl border border-blue-100 bg-gradient-to-br from-blue-50 to-indigo-100 p-5">
                      <dt className="text-sm font-semibold text-blue-800">Ngày bắt đầu</dt>
                      <dd className="mt-2 text-2xl font-black text-slate-950 sm:text-3xl">{dateLabel(selectedRoom.startsAt)}</dd>
                    </div>
                    <div className="grid flex-1 gap-3 sm:grid-cols-2">
                      <div className="flex flex-col justify-center rounded-xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-teal-100 p-5">
                        <dt className="flex items-center gap-2 text-sm font-semibold text-emerald-800"><Clock3 className="h-4 w-4" /> Thời gian làm bài</dt>
                        <dd className="mt-3 text-2xl font-black text-slate-950">{selectedRoom.durationMinutes} phút</dd>
                        <p className="mt-1 text-sm leading-5 text-emerald-900/75">Mỗi học sinh</p>
                      </div>
                      <div className="flex flex-col justify-center rounded-xl border border-violet-100 bg-gradient-to-br from-violet-50 to-purple-100 p-5">
                        <dt className="flex items-center gap-2 text-sm font-semibold text-violet-800"><CalendarClock className="h-4 w-4" /> Khung giờ dự kiến</dt>
                        <dd className="mt-3 text-xl font-black text-slate-950">{examTimeRange(selectedRoom.startsAt, selectedRoom.durationMinutes)}</dd>
                      </div>
                    </div>
                    <div className={`flex flex-1 items-center justify-between gap-3 rounded-xl border p-5 ${roomScheduleCardStyles[selectedRoom.status]}`}>
                      <div>
                        <dt className="text-sm font-semibold opacity-80">Trạng thái phòng</dt>
                        <dd className="mt-2 text-xl font-black">
                          {selectedRoom.status === 'open' ? 'Đang mở' : roomStatusLabels[selectedRoom.status]}
                        </dd>
                      </div>
                      <span className="rounded-full bg-white/80 p-3">
                        <CalendarClock className="h-6 w-6" aria-hidden="true" />
                      </span>
                    </div>
                  </dl>
                </article>
                <article data-guide-target="teacher-exam-monitor-exam-card" data-guide-large-target className="rounded-xl border border-slate-200 border-t-4 border-t-indigo-500 bg-white p-5">
                  <h2 className="flex items-center gap-2 font-bold text-slate-900"><FileText className="h-4 w-4 text-indigo-600" /> Đề thi</h2>
                  <p className="mt-3 text-lg font-bold leading-7 text-slate-950">{selectedRoom.examSnapshot.title}</p>
                  <div className="mt-4">
                    <h3 className="text-sm font-semibold text-slate-600">Cấu trúc đề</h3>
                    {formatSections.length > 0 ? (
                      <ul className="mt-2 space-y-3">
                        {formatSections.map((section) => (
                          <li key={section.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <span className="font-semibold leading-6 text-slate-900">{section.title}</span>
                              <span className="shrink-0 rounded-full bg-white px-3 py-1 text-sm font-semibold text-slate-700">{section.questionCount} câu</span>
                            </div>
                            {section.description  && <p className="mt-2 text-sm leading-6 text-slate-600">{section.description}</p>}
                          </li>
                        ))}
                      </ul>
                    ) : <p className="mt-2 text-sm leading-6 text-slate-600">Chưa có phần thi.</p>}
                  </div>
                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <h3 className="text-sm font-semibold text-slate-600">Hướng dẫn</h3>
                    <p className="mt-2 rounded-xl bg-indigo-50/70 p-4 text-sm leading-6 text-slate-700">{selectedRoom.instructions || 'Chưa có hướng dẫn.'}</p>
                  </div>
                </article>
              </div>
              <article data-guide-target="teacher-exam-monitor-students" data-guide-large-target className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-100 px-4 py-3">
                  <h2 className="font-bold text-slate-900">Danh sách học sinh trong lớp</h2>
                </div>
                {selectedRoom.sessions.length === 0 ? (
                  <p className="p-4 text-sm text-slate-500">Chưa có học sinh trong lớp được giao.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs text-slate-500">
                        <tr><th className="px-4 py-2.5">Học sinh</th><th className="px-4 py-2.5">Lớp</th><th className="px-4 py-2.5">Trạng thái</th><th className="px-4 py-2.5">Thời điểm nộp</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedRoom.sessions.map((session) => (
                          <tr key={session.id}>
                            <td className="px-4 py-3 font-semibold text-slate-900">{session.studentName}</td>
                            <td className="px-4 py-3 text-slate-600">{session.className}</td>
                            <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${sessionStatusStyles[session.status]}`}>{sessionStatusLabels[session.status]}</span></td>
                            <td className="px-4 py-3 text-slate-600">{session.submittedAt ? new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(session.submittedAt)) : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </article>
            </div>
          )}

          {detailTab === 'monitor'  && (
            <section className="p-4">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-slate-900">Danh sách phiên</h2><select value={sessionFilter} onChange={(event) => setSessionFilter(event.target.value as SessionFilter)} className="input-field w-auto"><option value="all">Mọi trạng thái</option>{Object.entries(sessionStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
              {visibleSessions.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">Chưa có phiên ở trạng thái này.</p> : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Học sinh</th>
                        <th className="px-4 py-3">Trạng thái</th>
                        <th className="px-4 py-3">Còn lại</th>
                        <th className="px-4 py-3">Lần chuyển tab</th>
                        <th className="px-4 py-3">Ghi nhận sự kiện</th>
                        <th className="px-4 py-3">Cảnh báo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleSessions.map((session) => (
                        <tr key={session.id}>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900">{session.studentName}</p>
                            <p className="text-xs text-slate-500">{session.className}</p>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${sessionStatusStyles[session.status]}`}>
                              {sessionStatusLabels[session.status]}
                            </span>
                          </td>
                          <td className="px-4 py-3">{session.remainingMinutes === null ? '—' : `${session.remainingMinutes} phút`}</td>
                          <td className="px-4 py-3 font-semibold">{countStudentTabSwitches(session)}</td>
                          <td className="px-4 py-3 font-semibold">{session.behaviorLogCount ?? session.behaviorLogs?.length ?? 0}</td>
                          <td className="px-4 py-3">
                            {needsTeacherReview(session)
                              ? <span className="font-semibold text-rose-700">Cần xem</span>
                              : session.eventCount > 0
                                ? <span className="font-semibold text-amber-700">Cần kiểm tra</span>
                                : <span className="text-slate-500">Không có</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-3 rounded-lg bg-blue-50 p-3 text-xs leading-5 text-blue-900">
                Webcam: {selectedRoom.settings.monitorFace ? 'đang bật' : 'đang tắt'} - Micro: {selectedRoom.settings.monitorSpeech ? 'đang bật' : 'đang tắt'}.
                {selectedRoom.settings.monitorFace || selectedRoom.settings.monitorSpeech
                  ? ' Dữ liệu hình ảnh/âm thanh được phân tích trên thiết bị; nhật ký chỉ lưu loại sự kiện, thời điểm và thời lượng.'
                  : ' Muốn ghi nhận log webcam/micro, hãy bật các mục tương ứng khi tạo phòng thi.'}
              </p>
            </section>
          )}

          {detailTab === 'events'  && (
            <section className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 data-guide-target="teacher-exam-monitor-review" className="font-semibold text-slate-900">Nhật ký học sinh</h2>
                <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                  <span>Lọc theo lớp</span>
                  <select
                    value={studentLogClassFilter}
                    onChange={(event) => setStudentLogClassFilter(event.target.value)}
                    className="input-field w-auto min-w-36"
                  >
                    <option value="all">Tất cả lớp</option>
                    {studentLogClasses.map((className) => (
                      <option key={className} value={className}>{className}</option>
                    ))}
                  </select>
                </label>
              </div>
              {sessionsByStudentName.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">Chưa có học sinh trong lớp.</p>
              ) : visibleStudentLogSessions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">Không có học sinh trong lớp đã chọn.</p>
              ) : (
                <ol data-guide-target="teacher-exam-monitor-events" data-guide-large-target className="space-y-2">
                  {visibleStudentLogSessions.map((session) => {
                    const behaviorLogs = session.behaviorLogs ?? [];
                    const hasLogs = behaviorLogs.length > 0;
                    const hasAlerts = session.eventCount > 0;
                    const requiresReview = needsTeacherReview(session);
                    return (
                      <li
                        key={session.id}
                        className={`rounded-xl border p-3 ${
                          requiresReview
                            ? 'border-rose-300 bg-rose-50 text-rose-950'
                            : hasLogs
                            ? 'border-amber-300 bg-amber-50 text-amber-950'
                            : hasAlerts
                              ? 'border-amber-300 bg-amber-50 text-amber-950'
                              : 'border-slate-200 bg-white text-slate-900'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold">
                            {session.studentName} - {session.className} (
                            <span className={session.status === 'submitted' ? 'text-emerald-700' : 'text-current'}>
                              {sessionStatusLabels[session.status]}
                            </span>
                            )
                          </p>
                          <div className="ml-auto text-right">
                            <span className={`text-sm font-semibold ${requiresReview ? 'text-rose-800' : 'text-current'}`}>
                              {requiresReview
                                ? 'CẦN GIÁO VIÊN XEM XÉT'
                                : hasLogs ? `${behaviorLogs.length} log phát hiện` : hasAlerts ? `${session.eventCount} sự kiện trình duyệt` : 'Chưa có log'}
                            </span>
                          </div>
                        </div>
                        {behaviorLogs.length > 0  && (
                          <ul className="mt-2 space-y-1 border-t border-current/10 pt-2 text-sm">
                            {summarizeExamBehaviorLogs(behaviorLogs).map((summary) => (
                              <li key={summary.eventType} className="flex flex-wrap justify-between gap-2">
                                <span>{behaviorLogLabels[summary.eventType]} · {summary.count} lần</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {session.events.length > 0  && (
                          <details className="mt-2 border-t border-current/10 pt-2 text-sm">
                            <summary className="cursor-pointer font-semibold">Sự kiện khác · {session.events.length}</summary>
                            <ul className="mt-2 space-y-2">
                              {session.events.map((event) => (
                                <li key={event.id} className="flex flex-wrap justify-between gap-2">
                                  <span>{event.label}</span>
                                  <time className="text-sm opacity-75">{event.at}</time>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {session.status !== 'not-started'  && (hasLogs || hasAlerts || requiresReview)  && (
                          <div className="mt-3 flex justify-end">
                            <button
                              type="button"
                              onClick={() => setSelectedSessionId(session.id)}
                              aria-label={`Xem chi tiết nhật ký của ${session.studentName}`}
                              data-guide-target={
                                !selectedRoom.isDemo || (session.objectChecks?.length ?? 0) > 0
                                  ? 'teacher-exam-monitor-session-details'
                                  : undefined
                              }
                              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-800 shadow-sm transition hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
                            >
                              <Eye className="h-4 w-4" aria-hidden="true" />
                              Xem chi tiết
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          )}
        </section>

        {selectedSession  && (
          <div className="fixed inset-0 z-[75] flex justify-end bg-slate-950/35" onClick={() => setSelectedSessionId(null)}>
            <aside role="dialog" aria-modal="true" aria-label={`Nhật ký học sinh của ${selectedSession.studentName}`} onClick={(event) => event.stopPropagation()} className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
              <header className="flex items-start justify-between gap-4 border-b border-slate-100 p-5">
                <h2 className="min-w-0 text-xl font-extrabold text-slate-950 sm:text-2xl">
                  {selectedSession.studentName} - {selectedSession.className}
                </h2>
                <button type="button" onClick={() => setSelectedSessionId(null)} aria-label="Đóng chi tiết" className="shrink-0 rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
              </header>
              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                <section data-guide-target="teacher-exam-monitor-selected-session-activity" aria-label="Nhật ký hoạt động" className="space-y-3">
                  <h3 className="text-lg font-bold text-slate-950">Nhật ký hoạt động</h3>
                  {selectedBehaviorLogGroups.length > 0 ? (
                    <ul className="space-y-3">
                      {selectedBehaviorLogGroups.map((group) => (
                        <li key={group.eventType} className={`rounded-xl border p-4 ${
                          group.eventType === 'speech_activity'
                            ? 'border-blue-200 bg-blue-50'
                            : 'border-amber-200 bg-amber-50'
                        }`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-base font-bold text-slate-950">{behaviorLogLabels[group.eventType]}</h4>
                            <span className="rounded-full bg-white px-3 py-1 text-sm font-bold text-slate-800">{group.count} lần</span>
                          </div>
                          <details className="mt-2 border-t border-slate-200 pt-2">
                            <summary className="cursor-pointer py-1 text-sm font-semibold text-blue-800">
                              Xem từng lần ghi nhận
                            </summary>
                            <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto">
                              {group.logs.map((log) => (
                                <li key={log.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-white p-2 text-sm text-slate-800">
                                  <span>{behaviorLogLabels[log.eventType]}{log.durationSeconds > 0 ? ` · ${behaviorLogDuration(log.durationSeconds)}` : ''}</span>
                                  <time>{logTimestamp(log.occurredAt)}</time>
                                </li>
                              ))}
                            </ul>
                          </details>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="rounded-xl border border-dashed border-slate-300 p-4 text-base text-slate-600">Chưa ghi nhận hoạt động bất thường.</p>}
                  {selectedSession.events.length > 0  && (
                    <details className="rounded-xl border border-slate-200 bg-white p-4">
                      <summary className="cursor-pointer text-base font-semibold text-slate-800">
                        Sự kiện khác · {selectedSession.events.length}
                      </summary>
                      <ul className="mt-3 space-y-2">
                        {selectedSession.events.map((event) => (
                          <li key={event.id} className={`rounded-lg p-3 text-sm leading-6 ${
                            event.kind === 'warning' ? 'bg-amber-50 text-amber-950' : 'bg-slate-50 text-slate-800'
                          }`}>
                            <time className="mr-2 font-semibold">{event.at}</time>{event.label}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </section>
                <section data-guide-target="teacher-exam-monitor-object-checks" data-guide-large-target aria-label="Kết quả kiểm tra vật thể" className="space-y-3">
                  <div>
                    <h3 className="text-lg font-bold text-slate-950">Kiểm tra vật thể</h3>
                    <p className="mt-1 text-sm leading-6 text-slate-600">Thông tin hỗ trợ giáo viên xem xét, không phải kết luận vi phạm.</p>
                  </div>
                  {activePhoneAlert  && (
                    <div role="alert" aria-live="assertive" className="rounded-xl border-4 border-red-500 bg-red-700 p-4 text-white shadow-lg">
                      <p className="text-base font-black tracking-wide">
                        CẢNH BÁO: Hai lần phân loại liên tiếp là PHONE
                      </p>
                      <p className="mt-1 text-sm">
                        Detector của học sinh đang tạm dừng. Đây là tín hiệu cần giáo viên kiểm tra, không phải kết luận vi phạm.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={reviewingObjectCheckId !== null}
                          onClick={() => void acknowledgePhoneAlert(activePhoneAlert.eventId)}
                          className="rounded-lg bg-white px-3 py-2 text-sm font-bold text-red-800 hover:bg-red-50 disabled:cursor-wait disabled:opacity-70"
                        >
                          {reviewingObjectCheckId === activePhoneAlert.eventId
                            ? 'Đang xác nhận…'
                            : 'Chấp nhận — cho phép detector tiếp tục'}
                        </button>
                        <button
                          type="button"
                          disabled={reviewingObjectCheckId !== null}
                          onClick={() => void terminatePhoneAlert(activePhoneAlert.eventId)}
                          className="rounded-lg border border-white/80 bg-red-950 px-3 py-2 text-sm font-bold text-white hover:bg-black disabled:cursor-wait disabled:opacity-70"
                        >
                          {reviewingObjectCheckId === activePhoneAlert.eventId
                            ? 'Đang kết thúc phiên…'
                            : 'Từ chối — kết thúc và chặn vào lại'}
                        </button>
                      </div>
                    </div>
                  )}
                  {objectCheckError  && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{objectCheckError}</p>}
                  {visibleObjectChecks.length > 0  && (
                    <div className="flex flex-wrap gap-2" aria-label="Tổng hợp kết quả">
                      {([
                        ['Điện thoại', objectCheckSummary.phone, 'bg-rose-100 text-rose-900'],
                        ['Máy tính', objectCheckSummary.calculator, 'bg-emerald-100 text-emerald-900'],
                        ['Khác', objectCheckSummary.other, 'bg-slate-100 text-slate-800'],
                        ['Chưa rõ', objectCheckSummary.uncertain, 'bg-amber-100 text-amber-950'],
                        ['Cần xem', objectCheckSummary.pending, 'bg-orange-100 text-orange-950'],
                        ['Lỗi xử lý', objectCheckSummary.failed, 'bg-red-100 text-red-900'],
                      ] as const).map(([label, count, tone]) => (
                        <span key={label} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${tone}`}>
                          {label}: {count}
                        </span>
                      ))}
                    </div>
                  )}
                  {visibleObjectChecks.length === 0
                    ? <p className="rounded-xl border border-dashed border-slate-300 p-4 text-base text-slate-600">Chưa có kết quả kiểm tra vật thể.</p>
                    : (
                      <div className="space-y-3">
                        {visibleObjectChecks.slice(0, 5).map(renderObjectCheck)}
                      </div>
                    )}
                  {selectedRoom.isDemo  && visibleObjectChecks.length > 0  && (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                      Kết quả và ảnh trong phòng mẫu chỉ để minh họa, không phải dữ liệu của học sinh.
                    </p>
                  )}
                </section>
              </div>
            </aside>
          </div>
        )}
        {selectedEvidence  && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/80 p-4" role="dialog" aria-modal="true" aria-labelledby="object-evidence-title">
            <section className="max-h-[90vh] w-full max-w-4xl overflow-auto rounded-xl bg-white p-4 shadow-2xl">
              <header className="mb-3 flex items-center justify-between gap-3">
                <h2 id="object-evidence-title" className="font-semibold text-slate-950">
                  {selectedRoom?.isDemo ? 'Ảnh điện thoại minh họa' : 'Ảnh crop đã gửi Gemini'}
                </h2>
              <button type="button" onClick={closeObjectEvidence} className="rounded-md p-2 text-slate-600 hover:bg-slate-100" aria-label="Đóng ảnh evidence">
                  <X className="h-5 w-5" />
                </button>
              </header>
            {selectedEvidence.loading  && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Đang tải ảnh crop…</p>}
            {selectedEvidence.error  && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{selectedEvidence.error}</p>}
            {selectedEvidence.url  && (
              <>
                <img
                  src={selectedEvidence.url}
                  alt={selectedRoom?.isDemo ? 'Ảnh điện thoại minh họa cho dữ liệu mẫu' : 'Ảnh crop đã gửi Gemini'}
                  data-guide-target="teacher-exam-monitor-object-evidence-image"
                  data-guide-large-target
                  onError={() => setSelectedEvidence((current) => current?.eventId === selectedEvidence.eventId
                    ? { ...current, error: 'Ảnh đã tải nhưng trình duyệt không hiển thị được ảnh crop.' }
                    : current)}
                  className="max-h-[72vh] w-full rounded-lg border border-slate-200 bg-slate-50 object-contain"
                />
                {selectedRoom?.isDemo  && <p className="mt-2 text-sm text-slate-600">Ảnh minh họa, không phải ảnh của học sinh.</p>}
                <a href={selectedEvidence.url} download={selectedRoom?.isDemo ? 'demo-phone-evidence.png' : `exam-object-${selectedEvidence.eventId}.jpg`} className="mt-3 inline-flex rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800">
                  Tải ảnh crop
                </a>
              </>
            )}
            </section>
          </div>
        )}
      </main>
    );
  }

  const openRoom = (room: ExamRoomRecord) => {
    setSelectedRoomId(room.id);
    setStudentLogClassFilter('all');
    setDetailTab('overview');
    setSessionFilter('all');
  };

  return (
    <main className="space-y-3">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative block w-full max-w-xl">
            <span className="sr-only">Tìm phòng theo tên hoặc mã</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={roomSearch} onChange={(event) => setRoomSearch(event.target.value)} placeholder="Tìm theo tên hoặc mã phòng..." className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
          </label>
          <button
            type="button"
            onClick={onCreateRoom}
            data-guide-target="teacher-exam-monitor-create"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-300 focus:ring-offset-2"
          >
            <Plus className="h-4 w-4" />
            Tạo phòng thi
          </button>
        </div>
        <div role="group" aria-label="Lọc phòng theo trạng thái" className="flex flex-wrap gap-2">
          {([
            { id: 'open', label: 'Đang mở' },
            { id: 'scheduled', label: 'Sắp diễn ra' },
            { id: 'closed', label: 'Đã kết thúc' },
            { id: 'all', label: 'Tất cả' },
          ] as const).map(({ id, label }) => {
            const active = roomFilter === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setRoomFilter(id)}
                aria-pressed={active}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${active ? 'bg-blue-600 text-white shadow-sm' : 'border border-slate-200 bg-white text-slate-600 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700'}`}
              >
                {label}
                <span className={`rounded-full px-1.5 py-0.5 text-[0.625rem] ${active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'}`}>{roomStatusCounts[id]}</span>
              </button>
            );
          })}
        </div>
        {filteredRooms.length === 0 ? <div data-guide-target="teacher-exam-monitor-list" className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center"><BookOpenCheck className="mx-auto h-8 w-8 text-slate-300" /><h2 className="mt-3 font-semibold text-slate-800">{effectiveRooms.length ? 'Không tìm thấy phòng phù hợp' : 'Chưa có phòng thi nào'}</h2><p className="mt-1 text-sm text-slate-500">{effectiveRooms.length ? 'Thử đổi tên, mã phòng hoặc trạng thái lọc.' : 'Tạo phòng thi từ mục Đề thi đã lưu.'}</p></div> : (
          <div data-guide-target="teacher-exam-monitor-list" data-guide-large-target className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filteredRooms.map((room) => {
              const submittedCount = countStatus(room, 'submitted');
              const activeCount = countStatus(room, 'in-progress');
              const flaggedCount = room.sessions.filter((session) => (
                needsTeacherReview(session) || session.status === 'disconnected'
              )).length;
              const ended = room.status === 'completed' || room.status === 'closed';
              const active = room.status === 'open';
              const startsAt = new Date(room.startsAt).getTime();
              const hasStarted = Number.isFinite(startsAt)  && now >= startsAt;
              const countdownTarget = !ended
                ? hasStarted ? startsAt + room.durationMinutes * 60_000 : startsAt
                : null;
              return <article key={room.id} className="group relative flex h-full min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-lg">
                <div className="flex items-center justify-between gap-2 pr-1">
                  <span className="min-w-0 text-xl font-black leading-7 text-slate-950 sm:text-2xl">{room.examSnapshot.subject}</span>
                  <button type="button" aria-label={`Xóa phòng ${room.title}`} onClick={() => deleteRoom(room)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 group-hover:opacity-100 sm:opacity-0"><Trash2 className="h-4 w-4" /></button>
                </div>
                <h3 className="mt-2 line-clamp-2 text-base font-extrabold leading-5 text-slate-900">{room.title}</h3>
                <p className="mt-1 text-xs text-slate-600">Mã phòng: <strong className="text-sm font-extrabold tracking-wide text-slate-900">{roomCode(room)}</strong></p>
                <div className="mt-2 flex min-h-[108px] flex-col justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-600">
                  <div className="flex items-center justify-between gap-2"><span className={`inline-flex min-w-0 items-center gap-1.5 text-sm font-bold ${roomStatusTextStyles[room.status]}`}><CalendarClock className="h-4 w-4 shrink-0" />{room.status === 'open' ? 'Đang mở' : roomStatusLabels[room.status]}</span><span className="shrink-0 text-sm font-extrabold text-slate-800">{dateLabel(room.startsAt)}</span></div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span><Clock3 className="mr-1 inline h-3.5 w-3.5" />{room.durationMinutes} phút ({examTimeRange(room.startsAt, room.durationMinutes)})</span>
                    <span><Users className="mr-1 inline h-3.5 w-3.5" />{activeCount} đang làm - {submittedCount}/{room.studentCount} nộp</span>
                  </div>
                  {countdownTarget !== null  && Number.isFinite(countdownTarget)  && (
                    <div className="rounded-lg border border-blue-100 bg-white px-3 py-2 text-center">
                      <p className={`text-xs font-semibold ${hasStarted ? 'text-emerald-700' : 'text-blue-700'}`}>
                        {hasStarted ? 'Thời gian làm bài còn' : 'Mở phòng sau'}
                      </p>
                      <p aria-label={`${hasStarted ? 'Thời gian làm bài còn' : 'Mở phòng sau'} ${countdownLabel(countdownTarget, now)}`} className={`mt-0.5 font-mono text-2xl font-black leading-tight tabular-nums sm:text-3xl ${hasStarted ? 'text-emerald-600' : 'text-blue-700'}`}>
                        {countdownLabel(countdownTarget, now)}
                      </p>
                    </div>
                  )}
                  <div className="min-h-4">
                    <span className={`font-medium ${flaggedCount > 0 ? 'text-amber-700' : 'text-slate-400'}`}><AlertTriangle className="mr-1 inline h-3.5 w-3.5" />{flaggedCount} cần xem</span>
                  </div>
                </div>
                <div className="mt-auto pt-3">
                  <button
                    type="button"
                    onClick={() => room.status === 'scheduled' || room.status === 'draft' ? onEditDraft(room) : openRoom(room)}
                    data-guide-target={active || ended ? 'teacher-exam-monitor-list-open' : undefined}
                    className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${active ? 'bg-blue-600 text-white hover:bg-blue-700' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
                  >
                    {active ? <Eye className="h-4 w-4" /> : null}
                    {active ? 'Xem phòng' : ended ? 'Kiểm tra thông tin phòng' : 'Cài đặt phòng'}
                  </button>
                </div>
              </article>;
            })}
          </div>
        )}
      </section>
    </main>
  );
}
