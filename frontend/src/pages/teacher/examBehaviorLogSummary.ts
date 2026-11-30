import type { ExamBehaviorLog } from './examRoomDemoData';

export interface ExamBehaviorLogSummary {
  eventType: ExamBehaviorLog['eventType'];
  count: number;
  latestAt: string;
  logs: ExamBehaviorLog[];
}

export function summarizeExamBehaviorLogs(logs: ExamBehaviorLog[]): ExamBehaviorLogSummary[] {
  const grouped = new Map<ExamBehaviorLog['eventType'], ExamBehaviorLog[]>();
  for (const log of logs) {
    const entries = grouped.get(log.eventType) ?? [];
    entries.push(log);
    grouped.set(log.eventType, entries);
  }
  return [...grouped.entries()]
    .map(([eventType, entries]) => {
      const sortedEntries = [...entries].sort(
        (left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt),
      );
      return {
        eventType,
        count: entries.length,
        latestAt: sortedEntries[0].occurredAt,
        logs: sortedEntries,
      };
    })
    .sort((left, right) => Date.parse(right.latestAt) - Date.parse(left.latestAt));
}
