import type { PhoneDetectionDebugPrediction } from './pages/student/exams/phoneDetectionPrototype';

export type ShadowAssociationStatus =
  | 'BOX_OVERLAPS_HAND'
  | 'NEAR_HAND'
  | 'POSSIBLE_INTERACTION'
  | 'FAR_FROM_HAND'
  | 'NO_HAND'
  | 'AMBIGUOUS';

export interface ShadowPoint {
  x: number;
  y: number;
}

export interface ShadowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ShadowHandRegion {
  handIndex: number;
  bounds: ShadowRect;
  roi: ShadowRect;
  hull: ShadowPoint[];
  landmarks: Array<ShadowPoint | null>;
  palmCenter: ShadowPoint;
}

export interface ShadowAssociation {
  sourceIndex: number;
  status: ShadowAssociationStatus;
  reason: string;
  distancePx: number | null;
  distanceRatio: number | null;
  overlapRatio: number | null;
  handIndex: number | null;
  trackId: number | null;
  nearFrames: number;
  coMotionFrames: number;
}

export interface ShadowAssociationTrack {
  id: number;
  className: string;
  bbox: [number, number, number, number];
  frameNumber: number;
  objectCenter: ShadowPoint;
  handCenter: ShadowPoint | null;
  nearFrames: number;
  coMotionFrames: number;
}

export interface ShadowAssociationConfig {
  roiPaddingRatio: number;
  nearDistanceRatio: number;
  farDistanceRatio: number;
  minOverlapRatio: number;
  trackIouThreshold: number;
  trackCenterDistanceRatio: number;
  interactionFrames: number;
  coMotionFrames: number;
  minMotionRatio: number;
  maxRelativeDistanceDeltaRatio: number;
  minMotionCosine: number;
}

export const DEFAULT_SHADOW_ASSOCIATION_CONFIG: ShadowAssociationConfig = {
  roiPaddingRatio: 0.35,
  nearDistanceRatio: 0.035,
  farDistanceRatio: 0.15,
  minOverlapRatio: 0.12,
  trackIouThreshold: 0.25,
  trackCenterDistanceRatio: 0.08,
  interactionFrames: 3,
  coMotionFrames: 2,
  minMotionRatio: 0.015,
  maxRelativeDistanceDeltaRatio: 0.04,
  minMotionCosine: 0.65,
};

interface HandGeometry {
  hands: ShadowHandRegion[];
  reportedHandCount: number;
}

interface BoxRelation {
  distancePx: number;
  distanceRatio: number;
  overlapRatio: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function pointDistance(first: ShadowPoint, second: ShadowPoint) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function getCenter(bbox: [number, number, number, number]): ShadowPoint {
  return { x: bbox[0] + bbox[2] / 2, y: bbox[1] + bbox[3] / 2 };
}

function cross(origin: ShadowPoint, first: ShadowPoint, second: ShadowPoint) {
  return (first.x - origin.x) * (second.y - origin.y)
    - (first.y - origin.y) * (second.x - origin.x);
}

function convexHull(points: ShadowPoint[]) {
  const sorted = [...points].sort((first, second) => first.x - second.x || first.y - second.y);
  if (sorted.length <= 2) return sorted;

  const lower: ShadowPoint[] = [];
  for (const point of sorted) {
    while (lower.length >= 2  && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }

  const upper: ShadowPoint[] = [];
  for (const point of [...sorted].reverse()) {
    while (upper.length >= 2  && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }

  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function polygonArea(polygon: ShadowPoint[]) {
  if (polygon.length < 3) return 0;
  let twiceArea = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Math.abs(twiceArea) / 2;
}

function clipPolygon(
  polygon: ShadowPoint[],
  isInside: (point: ShadowPoint) => boolean,
  intersection: (start: ShadowPoint, end: ShadowPoint) => ShadowPoint,
) {
  if (polygon.length === 0) return [];
  const clipped: ShadowPoint[] = [];
  let previous = polygon[polygon.length - 1];
  let previousInside = isInside(previous);
  for (const current of polygon) {
    const currentInside = isInside(current);
    if (currentInside) {
      if (!previousInside) clipped.push(intersection(previous, current));
      clipped.push(current);
    } else if (previousInside) {
      clipped.push(intersection(previous, current));
    }
    previous = current;
    previousInside = currentInside;
  }
  return clipped;
}

function polygonRectIntersectionArea(polygon: ShadowPoint[], rect: ShadowRect) {
  let clipped = polygon;
  const clipX = (boundary: number, keepGreater: boolean) => {
    clipped = clipPolygon(
      clipped,
      (point) => (keepGreater ? point.x >= boundary : point.x <= boundary),
      (start, end) => {
        const ratio = (boundary - start.x) / (end.x - start.x);
        return { x: boundary, y: start.y + ratio * (end.y - start.y) };
      },
    );
  };
  const clipY = (boundary: number, keepGreater: boolean) => {
    clipped = clipPolygon(
      clipped,
      (point) => (keepGreater ? point.y >= boundary : point.y <= boundary),
      (start, end) => {
        const ratio = (boundary - start.y) / (end.y - start.y);
        return { x: start.x + ratio * (end.x - start.x), y: boundary };
      },
    );
  };
  clipX(rect.x, true);
  clipX(rect.x + rect.width, false);
  clipY(rect.y, true);
  clipY(rect.y + rect.height, false);
  return polygonArea(clipped);
}

function getHandGeometry(
  landmarkSets: Array<Array<{ x: number; y: number }>>,
  frameWidth: number,
  frameHeight: number,
  paddingRatio: number,
): HandGeometry {
  const hands: ShadowHandRegion[] = [];
  landmarkSets.forEach((landmarkSet, handIndex) => {
    const landmarks = landmarkSet.map((point) => (
      Number.isFinite(point.x)  && Number.isFinite(point.y)
        ? {
          x: clamp(point.x, 0, 1) * frameWidth,
          y: clamp(point.y, 0, 1) * frameHeight,
        }
        : null
    ));
    const validPoints = landmarks.filter((point): point is ShadowPoint => point !== null);
    if (validPoints.length < 10) return;

    const left = Math.min(...validPoints.map(({ x }) => x));
    const top = Math.min(...validPoints.map(({ y }) => y));
    const right = Math.max(...validPoints.map(({ x }) => x));
    const bottom = Math.max(...validPoints.map(({ y }) => y));
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0) return;

    const bounds = { x: left, y: top, width, height };
    const paddingX = width * paddingRatio;
    const paddingY = height * paddingRatio;
    const palmPoints = [0, 5, 9, 13, 17]
      .map((index) => landmarks[index])
      .filter((point): point is ShadowPoint => point !== null  && point !== undefined);
    const palmCenter = palmPoints.length > 0
      ? {
        x: palmPoints.reduce((sum, point) => sum + point.x, 0) / palmPoints.length,
        y: palmPoints.reduce((sum, point) => sum + point.y, 0) / palmPoints.length,
      }
      : { x: (left + right) / 2, y: (top + bottom) / 2 };

    hands.push({
      handIndex,
      bounds,
      roi: {
        x: clamp(left - paddingX, 0, frameWidth),
        y: clamp(top - paddingY, 0, frameHeight),
        width: clamp(right + paddingX, 0, frameWidth) - clamp(left - paddingX, 0, frameWidth),
        height: clamp(bottom + paddingY, 0, frameHeight) - clamp(top - paddingY, 0, frameHeight),
      },
      hull: convexHull(validPoints),
      landmarks,
      palmCenter,
    });
  });
  return { hands, reportedHandCount: landmarkSets.length };
}

function getBoxRelation(
  bbox: [number, number, number, number],
  hand: ShadowHandRegion,
  frameDiagonal: number,
): BoxRelation {
  const right = bbox[0] + bbox[2];
  const bottom = bbox[1] + bbox[3];
  const intersectionArea = polygonRectIntersectionArea(hand.hull, {
    x: bbox[0],
    y: bbox[1],
    width: bbox[2],
    height: bbox[3],
  });
  const handArea = polygonArea(hand.hull);
  const overlapRatio = handArea > 0 ? intersectionArea / handArea : 0;
  const handRight = hand.bounds.x + hand.bounds.width;
  const handBottom = hand.bounds.y + hand.bounds.height;
  const gapX = Math.max(hand.bounds.x - right, bbox[0] - handRight, 0);
  const gapY = Math.max(hand.bounds.y - bottom, bbox[1] - handBottom, 0);
  const distancePx = Math.hypot(gapX, gapY);
  return {
    distancePx,
    distanceRatio: frameDiagonal > 0 ? distancePx / frameDiagonal : 1,
    overlapRatio,
  };
}

function boxesMayBeSameObject(
  first: [number, number, number, number],
  second: [number, number, number, number],
) {
  const intersectionWidth = Math.max(
    0,
    Math.min(first[0] + first[2], second[0] + second[2]) - Math.max(first[0], second[0]),
  );
  const intersectionHeight = Math.max(
    0,
    Math.min(first[1] + first[3], second[1] + second[3]) - Math.max(first[1], second[1]),
  );
  const intersectionArea = intersectionWidth * intersectionHeight;
  const firstArea = first[2] * first[3];
  const secondArea = second[2] * second[3];
  const unionArea = firstArea + secondArea - intersectionArea;
  const iou = unionArea > 0 ? intersectionArea / unionArea : 0;
  const containment = Math.min(firstArea, secondArea) > 0
    ? intersectionArea / Math.min(firstArea, secondArea)
    : 0;
  return iou >= 0.25 || containment >= 0.65;
}

function intersectionOverUnion(
  first: [number, number, number, number],
  second: [number, number, number, number],
) {
  const width = Math.max(0, Math.min(first[0] + first[2], second[0] + second[2]) - Math.max(first[0], second[0]));
  const height = Math.max(0, Math.min(first[1] + first[3], second[1] + second[3]) - Math.max(first[1], second[1]));
  const intersection = width * height;
  const union = first[2] * first[3] + second[2] * second[3] - intersection;
  return union > 0 ? intersection / union : 0;
}

function matchTrack(
  prediction: PhoneDetectionDebugPrediction,
  tracks: ShadowAssociationTrack[],
  usedTrackIds: Set<number>,
  frameNumber: number,
  frameDiagonal: number,
  config: ShadowAssociationConfig,
) {
  if (!prediction.bbox) return null;
  const center = getCenter(prediction.bbox);
  let best: { track: ShadowAssociationTrack; score: number } | null = null;
  for (const track of tracks) {
    if (usedTrackIds.has(track.id) || track.frameNumber !== frameNumber - 1) continue;
    const sameClass = track.className === prediction.className;
    const iou = intersectionOverUnion(track.bbox, prediction.bbox);
    const centerDistanceRatio = frameDiagonal > 0
      ? pointDistance(track.objectCenter, center) / frameDiagonal
      : 1;
    const minIou = sameClass ? config.trackIouThreshold : Math.max(0.45, config.trackIouThreshold);
    const maxCenterDistance = sameClass ? config.trackCenterDistanceRatio : 0.025;
    if (iou < minIou  && centerDistanceRatio > maxCenterDistance) continue;
    const score = iou + (sameClass ? 0.05 : 0) - centerDistanceRatio;
    if (!best || score > best.score) best = { track, score };
  }
  return best?.track ?? null;
}

function hasCoMotion(
  previous: ShadowAssociationTrack,
  objectCenter: ShadowPoint,
  handCenter: ShadowPoint,
  frameDiagonal: number,
  config: ShadowAssociationConfig,
) {
  if (!previous.handCenter || frameDiagonal <= 0) return false;
  const objectDx = objectCenter.x - previous.objectCenter.x;
  const objectDy = objectCenter.y - previous.objectCenter.y;
  const handDx = handCenter.x - previous.handCenter.x;
  const handDy = handCenter.y - previous.handCenter.y;
  const objectMovement = Math.hypot(objectDx, objectDy);
  const handMovement = Math.hypot(handDx, handDy);
  if (
    objectMovement < frameDiagonal * config.minMotionRatio
    || handMovement < frameDiagonal * config.minMotionRatio
  ) return false;
  const cosine = (objectDx * handDx + objectDy * handDy) / (objectMovement * handMovement);
  const previousRelativeDistance = pointDistance(previous.objectCenter, previous.handCenter);
  const currentRelativeDistance = pointDistance(objectCenter, handCenter);
  return cosine >= config.minMotionCosine
     && Math.abs(currentRelativeDistance - previousRelativeDistance)
      <= frameDiagonal * config.maxRelativeDistanceDeltaRatio;
}

export function associateShadowPredictions(
  predictions: PhoneDetectionDebugPrediction[],
  landmarkSets: Array<Array<{ x: number; y: number }>>,
  frameWidth: number,
  frameHeight: number,
  frameNumber: number,
  previousTracks: ShadowAssociationTrack[],
  nextTrackId: number,
  config: ShadowAssociationConfig,
) {
  const { hands, reportedHandCount } = getHandGeometry(
    landmarkSets,
    frameWidth,
    frameHeight,
    config.roiPaddingRatio,
  );
  const frameDiagonal = Math.hypot(frameWidth, frameHeight);
  const usedTrackIds = new Set<number>();
  const tracks: ShadowAssociationTrack[] = [];
  const associations = predictions.map((prediction): ShadowAssociation => {
    const match = matchTrack(prediction, previousTracks, usedTrackIds, frameNumber, frameDiagonal, config);
    if (match) usedTrackIds.add(match.id);
    const trackId = match?.id ?? nextTrackId++;
    const bbox = prediction.bbox;
    const objectCenter = bbox ? getCenter(bbox) : null;
    let nearest: { hand: ShadowHandRegion; relation: BoxRelation } | null = null;
    if (bbox) {
      for (const hand of hands) {
        const relation = getBoxRelation(bbox, hand, frameDiagonal);
        if (!nearest || relation.distanceRatio < nearest.relation.distanceRatio) {
          nearest = { hand, relation };
        }
      }
    }

    let status: ShadowAssociationStatus;
    let reason: string;
    let nearFrames = 0;
    let coMotionFrames = 0;
    let selectedHandCenter: ShadowPoint | null = null;
    if (reportedHandCount === 0) {
      status = 'NO_HAND';
      reason = 'No hand landmarks detected in this frame.';
    } else if (hands.length === 0 || !bbox || !prediction.boundingBoxValid || !objectCenter) {
      status = 'AMBIGUOUS';
      reason = 'Hand ROI or detection box is unavailable/invalid.';
    } else if (!nearest) {
      status = 'AMBIGUOUS';
      reason = 'No usable hand ROI for spatial comparison.';
    } else {
      const { hand, relation } = nearest;
      const overlapsHand = relation.overlapRatio >= config.minOverlapRatio;
      const near = overlapsHand || relation.distanceRatio <= config.nearDistanceRatio;
      selectedHandCenter = hand.palmCenter;
      if (near) {
        const continuingNearTrack = match?.frameNumber === frameNumber - 1  && match.nearFrames > 0;
        nearFrames = continuingNearTrack ? match.nearFrames + 1 : 1;
        const coMoved = continuingNearTrack  && objectCenter  && match
          ? hasCoMotion(match, objectCenter, hand.palmCenter, frameDiagonal, config)
          : false;
        coMotionFrames = coMoved  && match ? match.coMotionFrames + 1 : 0;
        if (nearFrames >= config.interactionFrames  && coMotionFrames >= config.coMotionFrames) {
          status = 'POSSIBLE_INTERACTION';
          reason = `Near for ${nearFrames} frames with ${coMotionFrames} co-motion intervals; not proof of holding.`;
        } else if (overlapsHand) {
          status = 'BOX_OVERLAPS_HAND';
          reason = `Box covers ${(relation.overlapRatio * 100).toFixed(1)}% of the hand-landmark hull; this is geometric overlap, not proof of holding.`;
        } else {
          status = 'NEAR_HAND';
          reason = 'Detection box is near the tight hand-landmark bounds but does not sufficiently overlap the hand hull.';
        }
      } else if (relation.distanceRatio >= config.farDistanceRatio) {
        status = 'FAR_FROM_HAND';
        reason = 'Detection is beyond the far-hand distance.';
      } else {
        status = 'AMBIGUOUS';
        reason = 'Detection is between the near and far distance thresholds.';
      }
      const updatedTrack: ShadowAssociationTrack = {
        id: trackId,
        className: prediction.className,
        bbox: [...bbox],
        frameNumber,
        objectCenter,
        handCenter: near ? selectedHandCenter : null,
        nearFrames,
        coMotionFrames,
      };
      tracks.push(updatedTrack);
      return {
        sourceIndex: prediction.sourceIndex,
        status,
        reason,
        distancePx: relation.distancePx,
        distanceRatio: relation.distanceRatio,
        overlapRatio: relation.overlapRatio,
        handIndex: hand.handIndex,
        trackId,
        nearFrames,
        coMotionFrames,
      };
    }

    if (bbox  && objectCenter) {
      tracks.push({
        id: trackId,
        className: prediction.className,
        bbox: [...bbox],
        frameNumber,
        objectCenter,
        handCenter: null,
        nearFrames: 0,
        coMotionFrames: 0,
      });
    }
    return {
      sourceIndex: prediction.sourceIndex,
      status,
      reason,
      distancePx: nearest?.relation.distancePx ?? null,
      distanceRatio: nearest?.relation.distanceRatio ?? null,
      overlapRatio: nearest?.relation.overlapRatio ?? null,
      handIndex: nearest?.hand.handIndex ?? null,
      trackId: bbox ? trackId : null,
      nearFrames,
      coMotionFrames,
    };
  });

  const associationBySourceIndex = new Map(
    associations.map((association) => [association.sourceIndex, association]),
  );
  const predictionBySourceIndex = new Map(
    predictions.map((prediction) => [prediction.sourceIndex, prediction]),
  );
  const protectedAssociations = associations.map((association) => {
    if (association.status !== 'FAR_FROM_HAND') return association;
    const prediction = predictionBySourceIndex.get(association.sourceIndex);
    const predictionBbox = prediction?.bbox;
    if (!predictionBbox) return association;

    const related = predictions.find((other) => {
      const otherBbox = other.bbox;
      if (other.sourceIndex === association.sourceIndex || !otherBbox) return false;
      const otherAssociation = associationBySourceIndex.get(other.sourceIndex);
      if (
        !otherAssociation
        || !['BOX_OVERLAPS_HAND', 'NEAR_HAND', 'POSSIBLE_INTERACTION'].includes(otherAssociation.status)
      ) return false;
      return boxesMayBeSameObject(predictionBbox, otherBbox);
    });
    if (!related) return association;
    return {
      ...association,
      status: 'AMBIGUOUS' as const,
      reason: `Overlaps detection #${related.sourceIndex}, which is associated with a hand; this may be another box for the same object.`,
    };
  });

  return { hands, associations: protectedAssociations, tracks, nextTrackId };
}

export function makeAmbiguousShadowAssociations(
  predictions: PhoneDetectionDebugPrediction[],
  reason: string,
): ShadowAssociation[] {
  return predictions.map(({ sourceIndex }) => ({
    sourceIndex,
    status: 'AMBIGUOUS',
    reason,
    distancePx: null,
    distanceRatio: null,
    overlapRatio: null,
    handIndex: null,
    trackId: null,
    nearFrames: 0,
    coMotionFrames: 0,
  }));
}
