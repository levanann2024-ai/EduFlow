export type ObjectBoundingBox = [number, number, number, number];

export interface ObjectDetectionPrediction {
  sourceIndex: number;
  className: string;
  confidence: number | null;
  bbox: ObjectBoundingBox | null;
  boundingBoxValid: boolean;
}

export function filterCellPhonePredictions(
  predictions: ObjectDetectionPrediction[],
): ObjectDetectionPrediction[] {
  return predictions.filter((prediction) => prediction.className === 'cell phone');
}

interface RawCocoSsdDetection {
  bbox: ObjectBoundingBox;
  class: string;
  score: number;
}

export interface ObjectDetectionTrack {
  id: string;
  bbox: ObjectBoundingBox;
  startedAt: number;
  lastSeenAt: number;
}

interface RawObjectDetection {
  categories?: Array<{ categoryName?: string; score?: number }>;
  boundingBox?: {
    originX: number;
    originY: number;
    width: number;
    height: number;
  };
}

export function mapObjectDetections(
  detections: RawObjectDetection[],
  frameWidth: number,
  frameHeight: number,
): ObjectDetectionPrediction[] {
  return detections.map((detection, sourceIndex) => {
    const category = detection.categories?.[0];
    const box = detection.boundingBox;
    const bbox: ObjectBoundingBox | null = box
      ? [box.originX, box.originY, box.width, box.height]
      : null;
    const boundingBoxValid = bbox !== null
       && bbox.every(Number.isFinite)
       && bbox[0] >= 0
       && bbox[1] >= 0
       && bbox[2] > 0
       && bbox[3] > 0
       && bbox[0] + bbox[2] <= frameWidth
       && bbox[1] + bbox[3] <= frameHeight;

    return {
      sourceIndex,
      className: typeof category?.categoryName === 'string'  && category.categoryName.length > 0
        ? category.categoryName
        : 'unknown',
      confidence: typeof category?.score === 'number'  && Number.isFinite(category.score)
        ? category.score
        : null,
      bbox,
      boundingBoxValid,
    };
  });
}

export function mapCocoSsdDetections(
  detections: RawCocoSsdDetection[],
  frameWidth: number,
  frameHeight: number,
): ObjectDetectionPrediction[] {
  return detections.map((detection, sourceIndex) => {
    const bbox: ObjectBoundingBox = [...detection.bbox];
    const boundingBoxValid = bbox.every(Number.isFinite)
       && bbox[0] >= 0
       && bbox[1] >= 0
       && bbox[2] > 0
       && bbox[3] > 0
       && bbox[0] + bbox[2] <= frameWidth
       && bbox[1] + bbox[3] <= frameHeight;

    return {
      sourceIndex,
      className: detection.class,
      confidence: detection.score,
      bbox,
      boundingBoxValid,
    };
  });
}

export function getSubmittableDetectionAssignments<T extends { prediction: ObjectDetectionPrediction }>(
  assignments: T[],
): T[] {
  return assignments.filter(({ prediction }) => (
    prediction.boundingBoxValid  && prediction.bbox !== null
  ));
}

export function createBoundedTaskQueue(
  concurrency: number,
  onError: (error: unknown) => void,
  maxOutstanding = concurrency * 4,
  onChange: () => void = () => {},
  maxBlockedWaiters = maxOutstanding,
) {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error('Queue concurrency must be a positive integer.');
  }
  if (!Number.isInteger(maxOutstanding) || maxOutstanding < concurrency) {
    throw new Error('Queue capacity must be an integer greater than or equal to concurrency.');
  }
  if (!Number.isInteger(maxBlockedWaiters) || maxBlockedWaiters < 0) {
    throw new Error('Queue waiter capacity must be a non-negative integer.');
  }
  type QueueTask = {
    run: (signal: AbortSignal) => Promise<void>;
    onCancel: (started: boolean) => void;
    controller: AbortController;
    resolveAdmission: (admitted: boolean) => void;
    state: 'pending' | 'blocked' | 'active';
    cancelNotified: boolean;
  };
  const pending: QueueTask[] = [];
  const blocked: QueueTask[] = [];
  const capacityWaiters: Array<{ limit: number; resolve: () => void }> = [];
  const idleWaiters: Array<() => void> = [];
  const activeTasks = new Set<QueueTask>();
  let active = 0;
  let accepting = true;

  const isIdle = () => pending.length === 0  && blocked.length === 0  && active === 0;
  const notifyCancelled = (task: QueueTask, started: boolean) => {
    if (task.cancelNotified) return;
    task.cancelNotified = true;
    try {
      task.onCancel(started);
    } catch (error: unknown) {
      onError(error);
    }
  };
  const resolveIdleWaiters = () => {
    if (!isIdle()) return;
    for (const resolve of idleWaiters.splice(0)) resolve();
  };
  const notifyCapacityWaiters = () => {
    const outstanding = active + pending.length;
    for (let index = capacityWaiters.length - 1; index >= 0; index -= 1) {
      if (outstanding <= capacityWaiters[index].limit) {
        capacityWaiters.splice(index, 1)[0].resolve();
      }
    }
  };
  const promoteBlockedTasks = () => {
    while (active + pending.length < maxOutstanding  && blocked.length > 0) {
      const next = blocked.shift();
      if (!next) continue;
      next.state = 'pending';
      pending.push(next);
      next.resolveAdmission(true);
    }
  };
  const notify = () => {
    onChange();
    notifyCapacityWaiters();
    resolveIdleWaiters();
  };
  const pump = () => {
    while (active < concurrency  && pending.length > 0) {
      const task = pending.shift();
      if (!task) continue;
      active += 1;
      activeTasks.add(task);
      task.state = 'active';
      onChange();
      const aborted = new Promise<void>((resolve) => {
        if (task.controller.signal.aborted) resolve();
        else task.controller.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      const work = Promise.resolve().then(() => task.run(task.controller.signal));
      void Promise.race([work, aborted])
        .catch((error: unknown) => {
          if (!task.controller.signal.aborted) onError(error);
        })
        .finally(() => {
          active -= 1;
          activeTasks.delete(task);
          promoteBlockedTasks();
          pump();
          notify();
        });
    }
  };
  const drain = () => {
    if (isIdle()) return Promise.resolve();
    return new Promise<void>((resolve) => idleWaiters.push(resolve));
  };

  return {
    enqueue(task: (signal: AbortSignal) => Promise<void>, onCancel: (started: boolean) => void = () => {}) {
      return new Promise<boolean>((resolve, reject) => {
        if (!accepting) {
          reject(new Error('Object detection queue is closed.'));
          return;
        }
        if (active + pending.length >= maxOutstanding  && blocked.length >= maxBlockedWaiters) {
          const error = new Error('Object detection queue waiter capacity was reached; this detection was not admitted.');
          Object.assign(error, { code: 'OBJECT_DETECTION_QUEUE_WAIT_LIMIT' });
          reject(error);
          return;
        }
        const queueTask: QueueTask = {
          run: task,
          onCancel,
          controller: new AbortController(),
          resolveAdmission: resolve,
          state: 'pending',
          cancelNotified: false,
        };
        if (active + pending.length < maxOutstanding) {
          pending.push(queueTask);
          resolve(true);
          pump();
        } else {
          queueTask.state = 'blocked';
          blocked.push(queueTask);
        }
        notify();
      });
    },
    drain,
    close() {
      accepting = false;
      notify();
    },
    async closeAndDrain(timeoutMs: number) {
      if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
        throw new Error('Queue drain timeout must be a non-negative number.');
      }
      accepting = false;
      notify();
      if (isIdle()) return { drained: true, cancelled: 0 };

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const drained = await Promise.race([
        drain().then(() => true),
        new Promise<boolean>((resolve) => {
          timeoutId = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (drained) return { drained: true, cancelled: 0 };

      const unstarted = pending.splice(0).concat(blocked.splice(0));
      for (const task of unstarted) {
        task.controller.abort();
        notifyCancelled(task, false);
        if (task.state === 'blocked') task.resolveAdmission(false);
      }
      for (const task of activeTasks) {
        task.controller.abort();
        notifyCancelled(task, true);
      }
      notify();
      return { drained: false, cancelled: unstarted.length + activeTasks.size };
    },
    waitForOutstandingAtMost(limit: number) {
      if (!Number.isInteger(limit) || limit < 0 || limit > maxOutstanding) {
        throw new Error('Queue wait limit must be between zero and queue capacity.');
      }
      if (active + pending.length <= limit) return Promise.resolve();
      return new Promise<void>((resolve) => {
        capacityWaiters.push({ limit, resolve });
      });
    },
    get pendingCount() {
      return pending.length;
    },
    get activeCount() {
      return active;
    },
    get blockedCount() {
      return blocked.length;
    },
    get outstandingCount() {
      return active + pending.length;
    },
    get maxOutstanding() {
      return maxOutstanding;
    },
    get isAccepting() {
      return accepting;
    },
  };
}

export function intersectionOverUnion(first: ObjectBoundingBox, second: ObjectBoundingBox) {
  const left = Math.max(first[0], second[0]);
  const top = Math.max(first[1], second[1]);
  const right = Math.min(first[0] + first[2], second[0] + second[2]);
  const bottom = Math.min(first[1] + first[3], second[1] + second[3]);
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top);
  const union = first[2] * first[3] + second[2] * second[3] - intersection;
  return union > 0 ? intersection / union : 0;
}

export function updateObjectTracks(
  previousTracks: ObjectDetectionTrack[],
  predictions: ObjectDetectionPrediction[],
  now: number,
  createId: () => string,
  maxTrackGapMs = 1_200,
  iouThreshold = 0.3,
) {
  const activeTracks = previousTracks.filter((track) => now - track.lastSeenAt <= maxTrackGapMs);
  const matchedTrackIds = new Set<string>();
  const assignments = predictions.map((prediction) => {
    const bbox = prediction.bbox;
    if (!prediction.boundingBoxValid || !bbox) {
      return { prediction, track: null, isNew: true };
    }

    const match = activeTracks
      .filter((track) => !matchedTrackIds.has(track.id))
      .map((track) => ({ track, overlap: intersectionOverUnion(track.bbox, bbox) }))
      .sort((left, right) => right.overlap - left.overlap)[0];

    if (match  && match.overlap >= iouThreshold) {
      matchedTrackIds.add(match.track.id);
      const track = {
        ...match.track,
        bbox,
        lastSeenAt: now,
      };
      return { prediction, track, isNew: false };
    }

    const track = {
      id: createId(),
      bbox,
      startedAt: now,
      lastSeenAt: now,
    };
    matchedTrackIds.add(track.id);
    return { prediction, track, isNew: true };
  });

  const updatedById = new Map(
    assignments.flatMap(({ track }) => track ? [[track.id, track] as const] : []),
  );
  const tracks = [
    ...activeTracks.filter((track) => !matchedTrackIds.has(track.id)),
    ...updatedById.values(),
  ];

  return { assignments, tracks };
}

export type ExactCropResult =
  | { ok: true; rect: { x: number; y: number; width: number; height: number } }
  | { ok: false; reason: string };

export function getExactCropRect(
  bbox: ObjectBoundingBox,
  frameWidth: number,
  frameHeight: number,
  minEdge = 8,
): ExactCropResult {
  if (!Number.isInteger(frameWidth) || !Number.isInteger(frameHeight)
    || frameWidth <= 0 || frameHeight <= 0) {
    return { ok: false, reason: 'frame-not-ready' };
  }
  if (!bbox.every(Number.isFinite)
    || bbox[0] < 0 || bbox[1] < 0
    || bbox[2] <= 0 || bbox[3] <= 0
    || bbox[0] + bbox[2] > frameWidth
    || bbox[1] + bbox[3] > frameHeight) {
    return { ok: false, reason: 'bounding-box-out-of-frame' };
  }
  if (bbox[2] < minEdge || bbox[3] < minEdge) {
    return { ok: false, reason: 'bounding-box-too-small' };
  }
  return {
    ok: true,
    rect: { x: bbox[0], y: bbox[1], width: bbox[2], height: bbox[3] },
  };
}

export const MIN_CLASSIFIABLE_CROP_EDGE = 32;
export const MIN_CLASSIFIABLE_CROP_QUALITY = 0.35;

export function getPhoneCropRejectionReason(
  bbox: ObjectBoundingBox,
  frameWidth: number,
  frameHeight: number,
  quality: number,
) {
  const crop = getExactCropRect(bbox, frameWidth, frameHeight);
  if (!crop.ok) return `Ảnh crop không hợp lệ: ${crop.reason}.`;

  const minimumEdge = Math.min(crop.rect.width, crop.rect.height);
  if (minimumEdge < MIN_CLASSIFIABLE_CROP_EDGE) {
    return `Ảnh crop quá nhỏ (${Math.round(minimumEdge)} px; cần ít nhất ${MIN_CLASSIFIABLE_CROP_EDGE} px).`;
  }
  if (!Number.isFinite(quality) || quality < MIN_CLASSIFIABLE_CROP_QUALITY) {
    return `Chất lượng ảnh crop thấp (${Number.isFinite(quality) ? quality.toFixed(2) : 'không xác định'}; ngưỡng ${MIN_CLASSIFIABLE_CROP_QUALITY}).`;
  }
  return null;
}

export function reportInvalidDetectionBoxes<T extends { prediction: ObjectDetectionPrediction }>(
  assignments: T[],
  frameWidth: number,
  frameHeight: number,
  report: (prediction: ObjectDetectionPrediction, reason: string) => void,
) {
  let reported = 0;
  for (const { prediction } of assignments) {
    if (prediction.boundingBoxValid  && prediction.bbox) continue;
    let reason = 'missing-bounding-box';
    if (prediction.bbox) {
      const crop = getExactCropRect(prediction.bbox, frameWidth, frameHeight);
      reason = crop.ok ? 'invalid-bounding-box' : crop.reason;
    }
    report(prediction, reason);
    reported += 1;
  }
  return reported;
}

export function drawExactCrop(
  context: Pick<CanvasRenderingContext2D, 'drawImage'>,
  source: CanvasImageSource,
  rect: { x: number; y: number; width: number; height: number },
  destinationWidth: number,
  destinationHeight: number,
) {
  context.drawImage(
    source,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    0,
    0,
    destinationWidth,
    destinationHeight,
  );
}
