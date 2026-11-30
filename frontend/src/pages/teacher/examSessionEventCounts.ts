interface ExamSessionEventSources {
  events: ReadonlyArray<{ label: string }>;
  behaviorLogs?: ReadonlyArray<{ eventType: string }>;
}

const tabSwitchLabels = new Set([
  'Chuyển sang tab khác',
  'Chuyển sang tab hoặc ứng dụng khác',
  'tab-hidden',
]);

export function countStudentTabSwitches(session: ExamSessionEventSources) {
  const behaviorLogCount = (session.behaviorLogs ?? [])
    .filter((log) => log.eventType === 'tab_hidden').length;
  const browserEventCount = session.events
    .filter((event) => tabSwitchLabels.has(event.label)).length;
  return behaviorLogCount + browserEventCount;
}
