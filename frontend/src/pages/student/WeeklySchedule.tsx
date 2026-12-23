import { useState } from 'react';
import { Star } from 'lucide-react';
import type { TimetableEntryType } from '@/api/schoolApi';
import { useAppLanguage } from '@/i18n/AppLanguageContext';
import { localizeStudentSubject, studentLocale, t } from '@/i18n/i18n';

export interface ScheduleGridEntry {
  weekday: number;
  period: number;
  subject: string;
  type: TimetableEntryType;
  title?: string;
  topic?: string;
  classCode?: string;
  isHomeroom?: boolean;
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
  roomExamTitle?: string;
}

interface WeeklyScheduleProps {
  entries: ScheduleGridEntry[];
  weekDays: Array<{ label: string; date: Date }>;
  periodCount: number;
  sessionLabel: string;
  editable?: boolean;
  onSelectCell?: (weekday: number, period: number, entry?: ScheduleGridEntry) => void;
}

function entryStyle(entry: ScheduleGridEntry) {
  if (entry.type === 'cancelled') {
    return 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200';
  }
  if (entry.hasHomework || entry.hasExam || entry.hasExamReturn
    || entry.type === 'homework' || entry.type === 'exam' || entry.type === 'exam_return') {
    return 'border-rose-200 bg-rose-50 text-rose-950 hover:bg-rose-100';
  }
  if (entry.type === 'makeup') {
    return 'border-amber-200 bg-amber-50 text-amber-950 hover:bg-amber-100';
  }
  return 'border-sky-200 bg-sky-50 text-sky-950 hover:bg-sky-100';
}

export function WeeklySchedule({
  entries,
  weekDays,
  periodCount,
  sessionLabel,
  editable = false,
  onSelectCell,
}: WeeklyScheduleProps) {
  const language = useAppLanguage();
  const entryMap = new Map(entries.map((entry) => [`${entry.weekday}:${entry.period}`, entry]));
  const [selectedDayIndex, setSelectedDayIndex] = useState(() => {
    const todayIndex = new Date().getDay() - 1;
    return todayIndex >= 0  && todayIndex < weekDays.length ? todayIndex : 0;
  });
  const activeDayIndex = Math.min(selectedDayIndex, Math.max(weekDays.length - 1, 0));
  const selectedDay = weekDays[activeDayIndex];

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" data-guide-target={editable ? 'teacher-schedule-grid' : 'student-schedule-week'} data-guide-large-target={editable ? '' : undefined}>
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <h2 className="font-semibold text-slate-900">{sessionLabel}</h2>
        <span className="text-xs font-medium text-slate-500">{t(language, 'weeklySchedule.period.count', { count: periodCount })}</span>
      </div>
      <div className="md:hidden">
        <div role="tablist" aria-label={t(language, 'weeklySchedule.days.select')} className="flex gap-2 overflow-x-auto border-b border-slate-100 px-3 py-3">
          {weekDays.map((day, index) => (
            <button
              key={day.label}
              type="button"
              role="tab"
              aria-selected={activeDayIndex === index}
              onClick={() => setSelectedDayIndex(index)}
              className={`min-w-[68px] rounded-lg border px-2 py-2 text-center ${
                activeDayIndex === index
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              <span className="block text-xs font-semibold">{day.label}</span>
              <span className="mt-0.5 block text-[0.6875rem]">{day.date.toLocaleDateString(studentLocale(language), { day: '2-digit', month: '2-digit' })}</span>
            </button>
          ))}
        </div>
        <div role="tabpanel" aria-label={selectedDay?.label} className="divide-y divide-slate-100 px-3">
          {Array.from({ length: periodCount }, (_, index) => {
            const period = index + 1;
            const weekday = activeDayIndex + 1;
            const entry = entryMap.get(`${weekday}:${period}`);
            const cellClass = `w-full rounded-xl border p-3 text-left ${
              entry ? entryStyle(entry) : editable
                ? 'border-dashed border-slate-200 bg-white text-slate-400'
                : 'border-transparent bg-slate-50/70 text-slate-400'
            }`;
            const content = entry ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {entry.classCode  && <div className="truncate text-[0.6875rem] font-bold uppercase tracking-wide opacity-75">{entry.classCode}</div>}
                    <div className="mt-0.5 break-words text-sm font-semibold">{localizeStudentSubject(entry.subject, language)}</div>
                  </div>
                  {entry.isHomeroom  && <Star aria-label={t(language, 'weeklySchedule.homeroom')} className="mt-0.5 h-4 w-4 shrink-0 fill-amber-400 text-amber-500" />}
                </div>
                {entry.type === 'cancelled'  && <p className="mt-1 text-xs font-semibold">{t(language, 'weeklySchedule.cancelled')}</p>}
                {entry.topic  && entry.type !== 'cancelled'  && <p className="mt-1 break-words text-xs"><span className="font-semibold">{t(language, 'weeklySchedule.resource')}</span> {entry.topic}</p>}
                {entry.title  && entry.type !== 'cancelled'
                   && entry.title !== entry.homeworkTitle  && entry.title !== entry.examTitle
                   && <p className="mt-1 break-words text-xs"><span className="font-semibold">{t(language, 'weeklySchedule.other')}</span> {entry.title}</p>}
                {entry.hasHomework  && <p className="mt-1 break-words text-xs font-medium">{t(language, 'weeklySchedule.homework')}{entry.homeworkTitle ? `: ${entry.homeworkTitle}` : ''}</p>}
                {entry.hasExam  && <p className="mt-1 break-words text-xs font-medium">{t(language, 'weeklySchedule.exam')}{entry.examTitle ? `: ${entry.examTitle}` : ''}</p>}
                {entry.roomExamTitle  && <p className="mt-1 break-words text-xs font-medium">{t(language, 'weeklySchedule.examRoom')} {entry.roomExamTitle}</p>}
                {entry.hasExamReturn  && (
                  <p className="mt-1 break-words text-xs font-medium">
                    {t(language, 'weeklySchedule.return')}{entry.examReturnNote ? `: ${entry.examReturnNote}` : ''}
                    {entry.examReturnAt  && ` · ${new Date(entry.examReturnAt).toLocaleDateString(studentLocale(language), { day: '2-digit', month: '2-digit' })}`}
                  </p>
                )}
              </>
            ) : <span className="text-xs">{editable ? t(language, 'weeklySchedule.addPeriod') : t(language, 'weeklySchedule.empty')}</span>;
            return (
              <div key={period} className="flex gap-3 py-2.5">
                <div className="w-12 shrink-0 pt-3 text-center text-xs font-semibold text-slate-500">{t(language, 'weeklySchedule.period')} {period}</div>
                {editable ? (
                  <button
                    type="button"
                    className={cellClass}
                    onClick={() => onSelectCell?.(weekday, period, entry)}
                    data-guide-target={editable  && period === 1 ? 'teacher-schedule-grid-next' : undefined}
                    aria-label={t(language, entry ? 'weeklySchedule.cell.edit' : 'weeklySchedule.cell.add', { period, day: selectedDay?.label ?? '' })}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={cellClass}>{content}</div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="hidden overflow-x-auto md:block">
        <div className="min-w-[760px]">
          <div className="grid grid-cols-[64px_repeat(6,minmax(110px,1fr))] border-b border-slate-200 bg-slate-50">
            <div className="px-2 py-3 text-center text-xs font-semibold uppercase tracking-wide text-slate-500">{t(language, 'weeklySchedule.period')}</div>
            {weekDays.map((day) => (
              <div key={day.label} className="border-l border-slate-200 px-2 py-2 text-center">
                <div className="text-xs font-semibold text-slate-700">{day.label}</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {day.date.toLocaleDateString(studentLocale(language), { day: '2-digit', month: '2-digit' })}
                </div>
              </div>
            ))}
          </div>
          {Array.from({ length: periodCount }, (_, index) => {
            const period = index + 1;
            return (
              <div key={period} className="grid min-h-[92px] grid-cols-[64px_repeat(6,minmax(110px,1fr))] border-b border-slate-100 last:border-b-0">
                <div className="flex items-center justify-center bg-slate-50/70 text-sm font-semibold text-slate-600">{period}</div>
                {weekDays.map((_, dayIndex) => {
                  const weekday = dayIndex + 1;
                  const entry = entryMap.get(`${weekday}:${period}`);
                  const content = entry ? (
                    <>
                      <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          {entry.classCode  && <div className="truncate text-[0.6875rem] font-bold uppercase tracking-wide opacity-75">{entry.classCode}</div>}
                          <div className="mt-0.5 line-clamp-2 text-sm font-semibold">{localizeStudentSubject(entry.subject, language)}</div>
                        </div>
                        {entry.isHomeroom  && <Star aria-label={t(language, 'weeklySchedule.homeroom')} className="mt-0.5 h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" />}
                      </div>
                      {entry.type === 'cancelled'  && <div className="mt-1 text-xs font-semibold">{t(language, 'weeklySchedule.cancelled')}</div>}
                      {entry.topic  && entry.type !== 'cancelled'  && (
                        <div className="mt-1 rounded border-l-2 border-blue-500 bg-blue-50 px-1.5 py-1 text-xs leading-4 text-blue-950">
                          <span className="font-semibold">{t(language, 'weeklySchedule.resource')}</span> {entry.topic}
                        </div>
                      )}
                      {entry.title  && entry.type !== 'cancelled'
                         && entry.title !== entry.homeworkTitle  && entry.title !== entry.examTitle  && (
                          <div className="mt-1 rounded border-l-2 border-slate-400 bg-slate-50 px-1.5 py-1 text-xs leading-4 text-slate-800">
                            <span className="font-semibold">{t(language, 'weeklySchedule.other')}</span> {entry.title}
                          </div>
                      )}
                      {entry.hasHomework  && (
                        <div className="mt-1 rounded border-l-2 border-red-500 bg-red-50 px-1.5 py-1 text-xs leading-4 text-red-950">
                          <span className="font-semibold">{t(language, 'weeklySchedule.homework')}:</span>{entry.homeworkTitle ? ` ${entry.homeworkTitle}` : ''}
                        </div>
                      )}
                      {entry.hasExam  && (
                        <div className="mt-1 rounded border-l-2 border-green-500 bg-green-50 px-1.5 py-1 text-xs leading-4 text-green-950">
                          <span className="font-semibold">{t(language, 'weeklySchedule.exam')}:</span>{entry.examTitle ? ` ${entry.examTitle}` : ''}
                        </div>
                      )}
                      {entry.roomExamTitle  && (
                        <div className="mt-1 rounded border-l-2 border-green-500 bg-green-50 px-1.5 py-1 text-xs leading-4 text-green-950">
                          <span className="font-semibold">{t(language, 'weeklySchedule.examRoom')}</span> {entry.roomExamTitle}
                        </div>
                      )}
                      {entry.hasExamReturn  && (
                        <div className="mt-1 rounded border-l-2 border-emerald-500 bg-emerald-50 px-1.5 py-1 text-xs leading-4 text-emerald-950">
                          <span className="font-semibold">{t(language, 'weeklySchedule.return')}:</span>{entry.examReturnNote ? ` ${entry.examReturnNote}` : ''}
                          {entry.examReturnAt  && (
                            <span className="block text-[0.6875rem] opacity-80">
                              {new Date(entry.examReturnAt).toLocaleDateString(studentLocale(language), { day: '2-digit', month: '2-digit' })}
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-xs text-slate-300">{editable ? t(language, 'weeklySchedule.add') : ''}</span>
                  );
                  const cellClass = `h-full min-h-[92px] w-full rounded-lg border p-2 text-left transition ${
                    entry ? entryStyle(entry) : editable
                      ? 'border-dashed border-slate-200 bg-white text-slate-400 hover:border-blue-300 hover:bg-blue-50'
                      : 'border-transparent bg-white'
                  }`;

                  return (
                    <div key={weekday} className="border-l border-slate-100 p-1.5">
                      {editable ? (
                        <button
                          type="button"
                          className={cellClass}
                          onClick={() => onSelectCell?.(weekday, period, entry)}
                          data-guide-target={editable  && weekday === 1  && period === 1 ? 'teacher-schedule-grid-next' : undefined}
                          aria-label={t(language, entry ? 'weeklySchedule.cell.edit' : 'weeklySchedule.cell.add', { period, day: weekDays[dayIndex].label })}
                        >
                          {content}
                        </button>
                      ) : (
                        <div className={cellClass}>{content}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
