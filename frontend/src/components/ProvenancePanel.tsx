import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MathText } from '@/components/MathText';
import {
  getTeacherAssessmentProvenance,
  getTeacherLessonDraftProvenance,
  listTeacherAssessmentContentVersions,
  listTeacherLessonDraftContentVersions,
  listTeacherLessonDraftProvenanceRevisions,
  type TeacherAssessmentContentVersion,
  type ProvenanceSource,
  type TeacherAssessmentKind,
  type TeacherAssessmentProvenance,
  type TeacherLessonDraftContentVersion,
  type TeacherLessonDraftProvenance,
  type TeacherLessonDraftRevisionHistory,
} from '@/api/schoolApi';
import {
  formatProvenanceDate,
  provenanceChangeKindLabel,
  provenanceOriginLabel,
  provenanceSourceHost,
  provenanceResourceSourceTypeLabel,
  provenanceSourceKindLabel,
  provenanceSourcesEmptyLabel,
  safeProvenanceSourceUrl,
  provenanceTimelineLabel,
} from '@/utils/provenancePresentation';

type ProvenanceTarget =
  | { type: 'draft'; draftId: string }
  | { type: 'assessment'; kind: TeacherAssessmentKind; clientId: string };

function Sources({
  sources,
  emptyMessage = 'Chưa có nguồn được ghi nhận.',
  showLicense = true,
}: {
  sources: ProvenanceSource[];
  emptyMessage?: string;
  showLicense?: boolean;
}) {
  if (sources.length === 0) return <p className="mt-1 text-sm text-slate-500">{emptyMessage}</p>;
  return (
    <ul className="mt-2 space-y-2">
      {sources.map((source, index) => {
        const hiddenResource = source.sourceKind === 'library_resource'
           && (!source.resource || source.currentRights?.status === 'unavailable');
        const sourceUrl = safeProvenanceSourceUrl(source.sourceUrl);
        const resource = source.resource;
        const resourceTitle = typeof resource?.title === 'string' ? resource.title : null;
        const resourceAuthor = typeof resource?.author === 'string' ? resource.author : null;
        const resourceUrl = typeof resource?.sourceUrl === 'string' ? resource.sourceUrl : null;
        const resourceLicense = typeof resource?.licenseType === 'string' ? resource.licenseType : null;
        const resourceSourceType = typeof resource?.sourceType === 'string'
          ? provenanceResourceSourceTypeLabel(resource.sourceType)
          : null;
        const title = source.title?.trim() || resourceTitle?.trim() || provenanceSourceKindLabel(source.sourceKind);
        if (source.sourceKind === 'google_search_grounding') {
          const linkLabel = provenanceSourceHost(sourceUrl) ?? title;
          return (
            <li key={source.sourceClaimId ?? `${source.sourceKind}-${index}`} className="text-sm">
              {sourceUrl ? (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Mở nguồn ${linkLabel}`}
                  className="text-blue-700 underline"
                >
                  {linkLabel}
                </a>
              ) : (
                <span className="text-slate-700">{linkLabel}</span>
              )}
            </li>
          );
        }
        return (
          <li key={source.sourceClaimId ?? `${source.sourceKind}-${index}`} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
            {hiddenResource ? (
              <p className="text-slate-600">Nguồn tài liệu hiện không khả dụng hoặc không còn quyền truy cập; thông tin chi tiết đã được ẩn.</p>
            ) : (
              <>
                <p className="font-medium text-slate-800">{title}</p>
                <p className="mt-1 text-slate-600">
                  Loại nguồn: {provenanceSourceKindLabel(source.sourceKind)}
                  {resourceSourceType ? ` · ${resourceSourceType}` : ''}
                </p>
                {source.citation  && (
                  <p className="mt-1 text-slate-600">Nội dung được tham chiếu: {source.citation}</p>
                )}
                {(source.author || resourceAuthor)  && <p className="mt-1 text-slate-600">Tác giả: {source.author ?? resourceAuthor}</p>}
                {showLicense  && (source.licenseType || resourceLicense)  && (
                  <p className="mt-1 text-slate-600">Giấy phép khai báo: {source.licenseType ?? resourceLicense}</p>
                )}
                {(sourceUrl || resourceUrl)  && (
                  <a
                    href={sourceUrl ?? safeProvenanceSourceUrl(resourceUrl) ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-block text-blue-700 underline"
                  >
                    {source.sourceKind === 'library_resource' ? 'Mở học liệu' : 'Mở nguồn tài liệu'}
                  </a>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function assessmentSources(
  questions: TeacherAssessmentProvenance['membership']['questions'],
) {
  const seen = new Set<string>();
  const sources: ProvenanceSource[] = [];
  for (const question of questions) {
    for (const source of question.sources) {
      const resourceSourceUrl = typeof source.resource?.sourceUrl === 'string'
        ? source.resource.sourceUrl
        : null;
      const sourceUrl = safeProvenanceSourceUrl(source.sourceUrl ?? resourceSourceUrl);
      const key = source.sourceKind === 'google_search_grounding'  && sourceUrl
        ? `grounding:${provenanceSourceHost(sourceUrl) ?? sourceUrl}`
        : sourceUrl ?? source.sourceClaimId
        ?? `${source.sourceKind}:${source.resource?.id ?? source.title ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sources.push(source);
      if (sources.length === 3) return sources;
    }
  }
  return sources;
}

function questionOriginLabel(
  question: TeacherAssessmentProvenance['membership']['questions'][number],
) {
  if (!question.generation) return provenanceChangeKindLabel(question.changeKind);
  const hasWebSource = question.generation.sourceStatus === 'grounded'
    || question.sources.some((source) => source.sourceKind === 'google_search_grounding');
  const searchedWithoutSources = question.generation.sourceStatus === 'no_grounded_sources';
  const hasLibrarySource = question.sources.some((source) => source.sourceKind === 'library_resource');
  const origin = hasWebSource
    ? 'AI tạo có tra cứu web'
    : searchedWithoutSources
      ? 'AI tạo sau khi tra cứu web (không ghi nhận được nguồn)'
    : hasLibrarySource
      ? 'AI tạo dựa trên học liệu đã chọn'
      : 'AI tự tạo';
  return question.changeKind === 'user_edited'
    ? `${origin} · giáo viên đã chỉnh sửa`
    : origin;
}

function questionRevisionLabel(
  version: TeacherAssessmentProvenance['membership']['questions'][number]['readyVersions'][number],
  hasGeneration: boolean,
) {
  if (version.changeKind === 'user_edited') {
    return hasGeneration
      ? 'Giáo viên chỉnh sửa câu hỏi AI'
      : version.revisionNo === 1
        ? 'Giáo viên soạn ban đầu'
        : 'Giáo viên chỉnh sửa';
  }
  if (version.changeKind === 'copied'  && hasGeneration) return 'AI tạo nội dung ban đầu';
  return provenanceChangeKindLabel(version.changeKind);
}

function QuestionVersionContent({ content }: { content: Record<string, unknown> }) {
  const options = Array.isArray(content.options)
    ? content.options.filter((option): option is string => typeof option === 'string')
    : [];
  const answer = typeof content.correctAnswer === 'string'
    ? content.correctAnswer
    : Array.isArray(content.correctAnswers)
      ? content.correctAnswers.map((value) => value ? 'Đúng' : 'Sai').join(', ')
      : '';
  return (
    <div className="mt-2 space-y-1 text-sm text-slate-700">
      {typeof content.question === 'string'  && <MathText compact text={content.question} />}
      {options.length > 0  && (
        <ol className="list-inside list-[upper-alpha] space-y-0.5">
          {options.map((option, index) => (
            <li key={`${index}-${option}`}><MathText compact text={option} /></li>
          ))}
        </ol>
      )}
      {answer  && (
        <div className="flex flex-wrap items-baseline gap-1">
          <span className="font-medium">Đáp án:</span>
          <MathText compact text={answer} />
        </div>
      )}
      {typeof content.explanation === 'string'  && content.explanation  && (
        <div>
          <span className="font-medium">Giải thích:</span>
          <MathText compact text={content.explanation} />
        </div>
      )}
    </div>
  );
}

export function ProvenancePanel({
  target,
  onRestoreDraft,
  onRestoreAssessment,
}: {
  target: ProvenanceTarget;
  onRestoreDraft?: (version: TeacherLessonDraftContentVersion) => Promise<void>;
  onRestoreAssessment?: (snapshotId: string) => Promise<void>;
}) {
  const targetKey = target.type === 'draft'
    ? `draft:${target.draftId}`
    : `assessment:${target.kind}:${target.clientId}`;
  const requestId = useRef(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const dialogTitleId = useId();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<TeacherLessonDraftProvenance | null>(null);
  const [draftHistory, setDraftHistory] = useState<TeacherLessonDraftRevisionHistory | null>(null);
  const [draftContentVersions, setDraftContentVersions] = useState<TeacherLessonDraftContentVersion[]>([]);
  const [restoringDraftRevisionId, setRestoringDraftRevisionId] = useState<string | null>(null);
  const [assessment, setAssessment] = useState<TeacherAssessmentProvenance | null>(null);
  const [assessmentContentVersions, setAssessmentContentVersions] = useState<TeacherAssessmentContentVersion[]>([]);
  const [restoringAssessmentVersionId, setRestoringAssessmentVersionId] = useState<string | null>(null);

  useEffect(() => {
    requestId.current += 1;
    setOpen(false);
    setLoading(false);
    setPageLoading(false);
    setError('');
    setLoaded(false);
    setDraft(null);
    setDraftHistory(null);
    setDraftContentVersions([]);
    setAssessment(null);
    setAssessmentContentVersions([]);
  }, [targetKey]);

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    closeButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const loadInitial = async () => {
    if (loading) return;
    const currentRequestId = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      if (target.type === 'draft') {
        const [summary, history, versions] = await Promise.all([
          getTeacherLessonDraftProvenance(target.draftId),
          listTeacherLessonDraftProvenanceRevisions(target.draftId, { limit: 25 }),
          listTeacherLessonDraftContentVersions(target.draftId),
        ]);
        if (requestId.current !== currentRequestId) return;
        setDraft(summary);
        setDraftHistory(history);
        setDraftContentVersions(versions);
      } else {
        const [result, versions] = await Promise.all([
          getTeacherAssessmentProvenance(target.kind, target.clientId, { questionsLimit: 100 }),
          listTeacherAssessmentContentVersions(target.kind, target.clientId),
        ]);
        if (requestId.current !== currentRequestId) return;
        setAssessment(result);
        setAssessmentContentVersions(versions);
      }
      setLoaded(true);
    } catch (loadError) {
      if (requestId.current === currentRequestId) {
        setError(loadError instanceof Error ? loadError.message : 'Không thể tải thông tin nguồn gốc.');
        setLoaded(true);
      }
    } finally {
      if (requestId.current === currentRequestId) setLoading(false);
    }
  };

  const loadMoreDraftRevisions = async () => {
    if (target.type !== 'draft'
      || draftHistory?.nextBeforeRevisionNo === null
      || draftHistory?.nextBeforeRevisionNo === undefined
      || pageLoading) return;
    const currentRequestId = requestId.current;
    setPageLoading(true);
    setError('');
    try {
      const page = await listTeacherLessonDraftProvenanceRevisions(target.draftId, {
        beforeRevisionNo: draftHistory.nextBeforeRevisionNo,
        limit: 25,
      });
      if (requestId.current !== currentRequestId) return;
      setDraftHistory((current) => current ? {
        ...page,
        revisions: [...current.revisions, ...page.revisions],
      } : page);
    } catch (loadError) {
      if (requestId.current === currentRequestId) {
        setError(loadError instanceof Error ? loadError.message : 'Không thể tải thêm lịch sử phiên bản.');
      }
    } finally {
      if (requestId.current === currentRequestId) setPageLoading(false);
    }
  };

  const loadMoreQuestions = async () => {
    if (target.type !== 'assessment'
      || assessment?.membership.nextAfterPosition === null
      || assessment?.membership.nextAfterPosition === undefined
      || pageLoading) return;
    const currentRequestId = requestId.current;
    setPageLoading(true);
    setError('');
    try {
      const page = await getTeacherAssessmentProvenance(target.kind, target.clientId, {
        questionsAfterPosition: assessment.membership.nextAfterPosition,
        questionsLimit: 500,
      });
      if (requestId.current !== currentRequestId) return;
      if (page.assessment.currentRevisionId !== assessment.assessment.currentRevisionId) {
        setError('Bài kiểm tra đã thay đổi trong lúc tải câu hỏi. Hãy làm mới thông tin nguồn gốc trước khi xem tiếp.');
        return;
      }
      setAssessment((current) => current ? {
        ...page,
        membership: {
          ...page.membership,
          questions: [...current.membership.questions, ...page.membership.questions],
        },
      } : page);
    } catch (loadError) {
      if (requestId.current === currentRequestId) {
        setError(loadError instanceof Error ? loadError.message : 'Không thể tải thêm câu hỏi.');
      }
    } finally {
      if (requestId.current === currentRequestId) setPageLoading(false);
    }
  };

  const openPanel = () => {
    setOpen(true);
    if (!loaded  && !loading) void loadInitial();
  };
  const closePanel = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const currentDraftRevision = draft?.currentRevision ?? null;
  const draftRevisionMap = new Map((draftHistory?.revisions ?? []).map((revision) => [revision.id, revision]));
  if (currentDraftRevision) draftRevisionMap.set(currentDraftRevision.id, currentDraftRevision);
  const draftTimelineRevisions = [...draftRevisionMap.values()]
    .sort((left, right) => left.revisionNo - right.revisionNo);
  const draftGeneration = draft?.generation
    ?? currentDraftRevision?.generation
    ?? draftTimelineRevisions.find((revision) => revision.generation)?.generation
    ?? null;
  const draftHasAiOrigin = Boolean(draftGeneration);
  const firstDraftRevision = draftTimelineRevisions.find((revision) => revision.revisionNo === 1);
  const draftOrigin = provenanceOriginLabel(draftHasAiOrigin, firstDraftRevision?.changeKind);
  const draftTimeline = [
    ...(draftGeneration  && !draftTimelineRevisions.some((revision) => revision.changeKind === 'ai_generated')
      ? [{
        key: 'ai-origin',
        label: 'AI tạo nội dung ban đầu',
        actor: 'AI hỗ trợ',
        createdAt: draftGeneration.generatedAt,
      }]
      : []),
    ...draftTimelineRevisions.map((revision) => ({
      key: revision.id,
      label: provenanceTimelineLabel(revision.changeKind, revision.revisionNo, draftHasAiOrigin),
      actor: revision.changeKind === 'ai_generated'
        ? 'AI hỗ trợ'
        : revision.createdBy
          ? 'Bạn (giáo viên)'
          : 'Không xác định',
      createdAt: revision.createdAt,
    })),
  ];
  const assessmentQuestions = assessment?.membership.questions ?? [];
  const assessmentSourceList = assessmentSources(assessmentQuestions);
  const assessmentHasGeneration = assessmentQuestions.some((question) => question.generation);
  const assessmentHasWebGrounding = assessmentQuestions.some((question) => (
    question.generation?.sourceStatus === 'grounded'
    || question.sources.some((source) => source.sourceKind === 'google_search_grounding')
  ));
  const assessmentSearchedWithoutSources = assessmentQuestions.some((question) => (
    question.generation?.sourceStatus === 'no_grounded_sources'
  ));
  const assessmentHasLibrarySource = assessmentQuestions.some((question) => (
    question.sources.some((source) => source.sourceKind === 'library_resource')
  ));
  const assessmentHasManualQuestions = assessmentQuestions.some((question) => !question.generation);
  const assessmentHasEditedQuestions = assessmentQuestions.some((question) => (
    question.generation  && question.changeKind === 'user_edited'
  ));
  const assessmentOrigin = assessmentHasGeneration
    ? [
      assessmentHasWebGrounding
        ? 'AI tạo có tra cứu web'
        : assessmentSearchedWithoutSources
          ? 'AI tạo sau khi tra cứu web (không ghi nhận được nguồn)'
        : assessmentHasLibrarySource
          ? 'AI tạo dựa trên học liệu đã chọn'
          : 'AI tự tạo',
      assessmentHasEditedQuestions ? 'có câu đã được giáo viên chỉnh sửa' : '',
      assessmentHasManualQuestions ? 'có câu do giáo viên tự soạn' : '',
    ].filter(Boolean).join(' · ')
    : assessmentQuestions.length > 0
      ? assessmentQuestions.every((question) => question.changeKind === 'copied')
        ? 'Sao chép từ nguồn'
        : 'Giáo viên tự soạn'
      : provenanceChangeKindLabel(assessment?.assessment.changeKind);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        onClick={openPanel}
        className="w-full cursor-pointer px-4 py-3 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        Nguồn gốc & lịch sử
      </button>
      {open  && createPortal(
        <div className="fixed inset-0 z-[120] bg-slate-950/50">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            className="flex h-[100dvh] w-full flex-col bg-white"
          >
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
              <h2 id={dialogTitleId} className="text-base font-semibold text-slate-900">
                Nguồn gốc & lịch sử
              </h2>
              <div className="flex items-center gap-2">
                {loaded  && !loading  && (
                  <button
                    type="button"
                    onClick={() => void loadInitial()}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Làm mới
                  </button>
                )}
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closePanel}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  Đóng
                </button>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6">
        {loading  && <p role="status" className="text-sm text-slate-500">Đang tải nguồn gốc và lịch sử...</p>}
        {error  && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <span>{error}</span>
            <button type="button" onClick={() => { setLoaded(false); void loadInitial(); }} className="font-semibold underline">Thử lại</button>
          </div>
        )}
        {draft  && (
          <section aria-label="Nguồn gốc và lịch sử bài giảng" className="space-y-4">
            {draft.rights.reviewRequired  && (
              <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Cần giáo viên xem xét lại thông tin quyền sử dụng nguồn.
              </p>
            )}
            <section className="rounded-lg border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-800">Nguồn tạo</h3>
              <p className="mt-1 text-sm text-slate-700">{draftOrigin}</p>
              {draftHasAiOrigin  && (
                <p className="mt-1 text-xs text-slate-500">
                  Generation AI được liên kết với nội dung này; liên kết đó không xác minh quyền tác giả.
                </p>
              )}
            </section>
            <section>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-800">Lịch sử chỉnh sửa</h3>
                <span className="text-xs text-slate-500">
                  {currentDraftRevision?.revisionNo ?? draftTimelineRevisions.length} phiên bản
                </span>
              </div>
              {draftTimeline.length === 0 ? (
                <p className="mt-1 text-sm text-slate-500">Chưa có lần tạo hoặc chỉnh sửa nào được ghi nhận.</p>
              ) : (
                <ol className="mt-3 space-y-0 border-l border-slate-200">
                  {draftTimeline.map((event) => (
                    <li key={event.key} className="relative pb-4 pl-4 last:pb-0">
                      <span aria-hidden="true" className="absolute -left-1 top-1 h-2 w-2 rounded-full bg-blue-500" />
                      <p className="text-sm font-medium text-slate-800">{event.label}</p>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {event.actor} · {formatProvenanceDate(event.createdAt)}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
              {draftHistory?.nextBeforeRevisionNo !== null  && draftHistory?.nextBeforeRevisionNo !== undefined  && (
                <button type="button" disabled={pageLoading} onClick={() => void loadMoreDraftRevisions()} className="mt-3 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  {pageLoading ? 'Đang tải...' : 'Tải các lần lưu cũ hơn'}
                </button>
              )}
            </section>
            <section>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-800">Phiên bản nội dung có thể khôi phục</h3>
                <span className="text-xs text-slate-500">{draftContentVersions.length}/3 phiên bản</span>
              </div>
              {draftContentVersions.length === 0 ? (
                <p className="mt-1 text-sm text-slate-500">Chưa có phiên bản nội dung có thể khôi phục.</p>
              ) : (
                <ol className="mt-2 space-y-2">
                  {draftContentVersions.map((version) => (
                    <li key={version.revisionId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
                      <div>
                        <p className="text-sm font-medium text-slate-800">
                          Phiên bản {version.revisionNo} · {version.title}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">{formatProvenanceDate(version.createdAt)}</p>
                      </div>
                      {onRestoreDraft  && (
                        <button
                          type="button"
                          disabled={restoringDraftRevisionId !== null}
                          onClick={async () => {
                            if (!window.confirm(`Khôi phục phiên bản ${version.revisionNo}? Nội dung đang mở sẽ được thay thế.`)) {
                              return;
                            }
                            setRestoringDraftRevisionId(version.revisionId);
                            setError('');
                            try {
                              await onRestoreDraft(version);
                              await loadInitial();
                            } catch (restoreError) {
                              setError(restoreError instanceof Error
                                ? restoreError.message
                                : 'Không thể khôi phục phiên bản nội dung.');
                            } finally {
                              setRestoringDraftRevisionId(null);
                            }
                          }}
                          className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {restoringDraftRevisionId === version.revisionId ? 'Đang khôi phục...' : 'Khôi phục'}
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section>
              <h3 className="text-sm font-semibold text-slate-800">Nguồn tài liệu</h3>
              <Sources
                sources={draft.sources}
                emptyMessage={provenanceSourcesEmptyLabel(draft.generation?.manifestHash)}
                showLicense={false}
              />
              {draft.sources.length === 0
                 && draft.generation?.sourceStatus === 'no_grounded_sources'  && (
                  <p className="mt-1 text-sm text-slate-500">
                    Google Search grounding không trả về trang web cụ thể để trích dẫn.
                  </p>
              )}
            </section>
          </section>
        )}
        {assessment  && (
          <section aria-label="Nguồn gốc bài kiểm tra" className="space-y-3">
            {assessment.artifact.rights.reviewRequired  && (
              <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Cần giáo viên xem xét lại thông tin quyền sử dụng nguồn.
              </p>
            )}
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-800">Phiên bản nội dung có thể khôi phục</h3>
                <span className="text-xs text-slate-500">{assessmentContentVersions.length}/3 phiên bản</span>
              </div>
              {assessmentContentVersions.length === 0 ? (
                <p className="mt-1 text-sm text-slate-500">Chưa có phiên bản nội dung có thể khôi phục.</p>
              ) : (
                <ol className="mt-2 space-y-2">
                  {assessmentContentVersions.map((version) => (
                    <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
                      <div>
                        <p className="text-sm font-medium text-slate-800">
                          Phiên bản {version.revisionNo} · {version.title}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">{formatProvenanceDate(version.createdAt)}</p>
                      </div>
                      {onRestoreAssessment  && (
                        <button
                          type="button"
                          disabled={restoringAssessmentVersionId !== null}
                          onClick={async () => {
                            if (!window.confirm(`Khôi phục phiên bản ${version.revisionNo}? Nội dung đang mở sẽ được thay thế.`)) {
                              return;
                            }
                            setRestoringAssessmentVersionId(version.id);
                            setError('');
                            try {
                              await onRestoreAssessment(version.id);
                              await loadInitial();
                            } catch (restoreError) {
                              setError(restoreError instanceof Error
                                ? restoreError.message
                                : 'Không thể khôi phục phiên bản nội dung.');
                            } finally {
                              setRestoringAssessmentVersionId(null);
                            }
                          }}
                          className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {restoringAssessmentVersionId === version.id ? 'Đang khôi phục...' : 'Khôi phục'}
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-800">Nguồn tạo</h3>
              <p className="mt-1 text-sm text-slate-700">{assessmentOrigin}</p>
              <p className="mt-1 text-xs text-slate-500">
                Cập nhật {formatProvenanceDate(assessment.artifact.updatedAt)}
              </p>
              <p className="mt-2 text-sm font-medium text-slate-800">Nguồn tham khảo (tối đa 3 link)</p>
              <Sources
                sources={assessmentSourceList}
                showLicense={false}
                emptyMessage={assessmentSearchedWithoutSources
                  ? 'Đã yêu cầu tra cứu web nhưng không có link nguồn được ghi nhận.'
                  : assessmentHasGeneration
                  ? 'AI tự tạo theo nội dung/chủ đề đã cung cấp; không có link web được ghi nhận.'
                  : 'Chưa có nguồn tham khảo được ghi nhận.'}
              />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-800">Lịch sử chỉnh sửa câu hỏi ({assessment.membership.total})</h3>
              {assessment.membership.questions.length === 0
                ? <p className="mt-1 text-sm text-slate-500">Chưa có câu hỏi được ghi nhận.</p>
                : <ol className="mt-2 space-y-2">
                  {assessment.membership.questions.map((question) => (
                    <li key={`${question.position}-${question.revisionId}`} className="rounded-lg border border-slate-200 bg-white p-3">
                      <p className="font-semibold text-slate-800">Câu hỏi {question.position}</p>
                      <p className="mt-1 text-sm text-slate-700">
                        {questionOriginLabel(question)}
                      </p>
                      {question.pendingReady  && (
                        <p className="mt-1 text-xs text-amber-700">
                          Có thay đổi chưa ghi thành phiên bản sẵn sàng; chỉ lưu lịch sử khi giáo viên xác nhận sẵn sàng sử dụng.
                        </p>
                      )}
                      {question.readyVersions.length > 0 ? (
                        <section className="mt-3">
                          <h4 className="text-sm font-semibold text-slate-800">
                            Các phiên bản sẵn sàng ({question.readyVersions.length}/3)
                          </h4>
                          <ol className="mt-2 space-y-2">
                            {question.readyVersions.map((version) => (
                              <li key={version.revisionId} className="rounded-md border border-slate-200 bg-white p-2">
                                <p className="text-sm font-medium text-slate-800">
                                  {version.readyVersionNo === null
                                    ? 'Bản sẵn sàng hiện tại'
                                    : `Phiên bản sẵn sàng ${version.readyVersionNo}`}
                                  {' · '}
                                  {questionRevisionLabel(version, Boolean(question.generation))}
                                </p>
                                <p className="mt-0.5 text-xs text-slate-500">
                                  {formatProvenanceDate(version.createdAt)}
                                </p>
                                <QuestionVersionContent content={version.content} />
                              </li>
                            ))}
                          </ol>
                        </section>
                      ) : (
                        <p className="mt-1 text-xs text-slate-500">
                          Chưa có phiên bản sẵn sàng được lưu. Xác nhận đề sẵn sàng để bắt đầu ghi lịch sử.
                        </p>
                      )}
                    </li>
                  ))}
                </ol>}
              {assessment.membership.nextAfterPosition !== null  && (
                <button type="button" disabled={pageLoading} onClick={() => void loadMoreQuestions()} className="mt-3 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  {pageLoading ? 'Đang tải...' : 'Tải câu hỏi tiếp theo'}
                </button>
              )}
            </div>
          </section>
        )}
        {loaded  && !loading  && !draft  && !assessment  && !error  && (
          <p className="text-sm text-slate-500">Chưa có thông tin nguồn gốc để hiển thị.</p>
        )}
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
