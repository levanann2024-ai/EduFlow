export const FACE_MISSING_REVIEW_THRESHOLD_SECONDS = 10;

interface ExamReviewCandidate {
  status: string;
  eventCount: number;
  hasPendingPhoneDetection?: boolean;
  behaviorLogs?: ReadonlyArray<{
    eventType: string;
    durationSeconds: number;
  }>;
}

export function isFaceMissingLongerThanThreshold(durationSeconds: number) {
  return Number.isFinite(durationSeconds)
     && durationSeconds > FACE_MISSING_REVIEW_THRESHOLD_SECONDS;
}

export function needsTeacherReview(session: ExamReviewCandidate) {
  return session.status === 'review'
    || session.eventCount >= 3
    || session.hasPendingPhoneDetection === true
    || (session.behaviorLogs ?? []).some((log) => (
      log.eventType === 'face_missing'
       && isFaceMissingLongerThanThreshold(log.durationSeconds)
    ));
}
