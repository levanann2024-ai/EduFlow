import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  associateShadowPredictions,
  DEFAULT_SHADOW_ASSOCIATION_CONFIG,
} from '../src/objectDetectionLabShadow.ts';

function prediction(sourceIndex, bbox, className = 'cell phone') {
  return {
    sourceIndex,
    className,
    confidence: 0.75,
    bbox,
    boundingBoxValid: true,
  };
}

function handLandmarks(offsetX = 0, offsetY = 0) {
  return Array.from({ length: 21 }, (_, index) => ({
    x: 0.4 + (index % 5) * 0.05 + offsetX,
    y: 0.4 + Math.floor(index / 5) * 0.04 + offsetY,
  }));
}

function associate(predictions, landmarkSets, frameNumber, tracks = [], nextTrackId = 1, config = DEFAULT_SHADOW_ASSOCIATION_CONFIG) {
  return associateShadowPredictions(
    predictions,
    landmarkSets,
    1000,
    1000,
    frameNumber,
    tracks,
    nextTrackId,
    config,
  );
}

test('shadow association labels near, far, ambiguous, and no-hand without dropping raw boxes', () => {
  const raw = [
    prediction(0, [440, 450, 100, 100]),
    prediction(1, [20, 20, 80, 80], 'bottle'),
    prediction(2, [760, 450, 100, 100], 'cup'),
  ];
  const original = JSON.stringify(raw);
  const withHand = associate(raw, [handLandmarks()], 1);

  assert.deepEqual(withHand.associations.map(({ status }) => status), [
    'BOX_OVERLAPS_HAND',
    'FAR_FROM_HAND',
    'AMBIGUOUS',
  ]);
  assert.deepEqual(withHand.associations.map(({ sourceIndex }) => sourceIndex), [0, 1, 2]);
  assert.equal(withHand.hands.length, 1);
  assert.equal(JSON.stringify(raw), original);

  const withoutHand = associate(raw, [], 2);
  assert.ok(withoutHand.associations.every(({ status }) => status === 'NO_HAND'));
  assert.equal(withoutHand.associations.length, raw.length);
});

test('a large phone box overlapping the hand landmark hull is not classified far', () => {
  const raw = [prediction(0, [250, 200, 500, 500])];
  const result = associate(raw, [handLandmarks()], 1);

  assert.equal(result.associations[0].status, 'BOX_OVERLAPS_HAND');
  assert.equal(result.associations[0].overlapRatio, 1);
  assert.equal(result.associations.length, raw.length);
});

test('a box near the tight landmark bounds but outside the hand hull is NEAR_HAND', () => {
  const result = associate(
    [prediction(0, [610, 430, 80, 80])],
    [handLandmarks()],
    1,
  );

  assert.equal(result.associations[0].status, 'NEAR_HAND');
  assert.equal(result.associations[0].overlapRatio, 0);
});

test('a far box overlapping a hand-associated prediction remains ambiguous as a possible duplicate', () => {
  const config = {
    ...DEFAULT_SHADOW_ASSOCIATION_CONFIG,
    nearDistanceRatio: 0.01,
    farDistanceRatio: 0.05,
  };
  const result = associate(
    [
      prediction(0, [605, 420, 200, 120]),
      prediction(1, [700, 420, 200, 120]),
    ],
    [handLandmarks()],
    1,
    [],
    1,
    config,
  );

  assert.equal(result.associations[0].status, 'NEAR_HAND');
  assert.equal(result.associations[1].status, 'AMBIGUOUS');
  assert.match(result.associations[1].reason, /may be another box for the same object/);
  assert.equal(result.associations.length, 2);
});

test('persistent proximity alone does not become possible interaction', () => {
  let tracks = [];
  let nextTrackId = 1;
  let result;
  for (let frameNumber = 1; frameNumber <= 5; frameNumber += 1) {
    result = associate([prediction(0, [610, 430, 80, 80])], [handLandmarks()], frameNumber, tracks, nextTrackId);
    tracks = result.tracks;
    nextTrackId = result.nextTrackId;
  }

  assert.equal(result.associations[0].status, 'NEAR_HAND');
  assert.equal(result.associations[0].nearFrames, 5);
  assert.equal(result.associations[0].coMotionFrames, 0);
});

test('multi-frame co-motion is labeled possible interaction while retaining the raw prediction', () => {
  let tracks = [];
  let nextTrackId = 1;
  let result;
  for (let frameNumber = 1; frameNumber <= 4; frameNumber += 1) {
    const offset = (frameNumber - 1) * 0.03;
    result = associate(
      [prediction(0, [440 + offset * 1000, 450 + offset * 1000, 100, 100])],
      [handLandmarks(offset, offset)],
      frameNumber,
      tracks,
      nextTrackId,
    );
    tracks = result.tracks;
    nextTrackId = result.nextTrackId;
  }

  assert.equal(result.associations.length, 1);
  assert.equal(result.associations[0].status, 'POSSIBLE_INTERACTION');
  assert.ok(result.associations[0].nearFrames >= DEFAULT_SHADOW_ASSOCIATION_CONFIG.interactionFrames);
  assert.ok(result.associations[0].coMotionFrames >= DEFAULT_SHADOW_ASSOCIATION_CONFIG.coMotionFrames);
});
