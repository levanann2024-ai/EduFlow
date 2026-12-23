export interface PhoneClassificationResult {
  eventId: string;
  status: string;
  classification: string | null;
}

export interface PhoneReviewHistoryItem extends PhoneClassificationResult {
  detectedAt: string;
  reviewStatus: string;
}

export function nextPhoneClassificationStreak(
  currentEventIds: string[],
  event: PhoneClassificationResult,
): { eventIds: string[]; shouldPause: boolean } {
  if (event.status !== 'complete' || !event.classification) {
    return { eventIds: currentEventIds, shouldPause: false };
  }
  if (event.classification !== 'PHONE') {
    return { eventIds: [], shouldPause: false };
  }
  const eventIds = [...currentEventIds, event.eventId].slice(-2);
  return { eventIds, shouldPause: eventIds.length === 2 };
}

export function findPendingConsecutivePhoneAlert(
  events: PhoneReviewHistoryItem[],
): PhoneReviewHistoryItem | null {
  const ordered = events
    .filter((event) => event.status === 'complete'  && event.classification !== null)
    .sort((left, right) => Date.parse(left.detectedAt) - Date.parse(right.detectedAt));
  let pendingPhoneRun: PhoneReviewHistoryItem[] = [];
  let latestAlert: PhoneReviewHistoryItem | null = null;
  for (const event of ordered) {
    if (event.classification === 'PHONE'  && event.reviewStatus === 'PENDING_REVIEW') {
      pendingPhoneRun = [...pendingPhoneRun, event];
      if (pendingPhoneRun.length >= 2) latestAlert = event;
    } else {
      pendingPhoneRun = [];
    }
  }
  return latestAlert;
}
