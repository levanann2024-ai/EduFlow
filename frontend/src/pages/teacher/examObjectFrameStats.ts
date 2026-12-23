export interface ExamObjectFrameEvent {
  status: string;
  errorCode: string | null;
  bbox: {
    frameId?: string;
    frameDetectedCount?: number;
    frameQueuedCount?: number;
    queuedForCrop?: boolean;
  };
}

export function getObjectCheckFrameStats(events: ExamObjectFrameEvent[]) {
  const grouped = new Map<string, {
    frameId: string;
    client_reported_detected: number;
    client_reported_queued: number;
    server_events_saved: number;
    server_confirmed_queued: number;
    server_processing: number;
    crop_failed: number;
    gemini_succeeded: number;
    gemini_failed: number;
    processing_failed: number;
  }>();
  for (const event of events) {
    const frameId = event.bbox.frameId;
    if (!frameId) continue;
    const stats = grouped.get(frameId) ?? {
      frameId,
      client_reported_detected: 0,
      client_reported_queued: 0,
      server_events_saved: 0,
      server_confirmed_queued: 0,
      server_processing: 0,
      crop_failed: 0,
      gemini_succeeded: 0,
      gemini_failed: 0,
      processing_failed: 0,
    };
    stats.client_reported_detected = Math.max(stats.client_reported_detected, event.bbox.frameDetectedCount ?? 0);
    stats.client_reported_queued = Math.max(stats.client_reported_queued, event.bbox.frameQueuedCount ?? 0);
    stats.server_events_saved += 1;
    if (event.bbox.queuedForCrop === true) stats.server_confirmed_queued += 1;
    if (event.errorCode === 'OBJECT_CHECK_CROP_FAILED') {
      stats.crop_failed += 1;
    } else if (event.status === 'complete') stats.gemini_succeeded += 1;
    else if (event.status === 'failed'  && event.errorCode?.startsWith('GEMINI')) stats.gemini_failed += 1;
    else if (event.status === 'failed') stats.processing_failed += 1;
    else if (event.bbox.queuedForCrop === true  && ['queued', 'processing'].includes(event.status)) {
      stats.server_processing += 1;
    }
    grouped.set(frameId, stats);
  }
  return [...grouped.values()];
}
