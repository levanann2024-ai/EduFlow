import test from 'node:test';
import assert from 'node:assert/strict';
import { EpisodeCropBlobCache } from '../src/objectDetectionLabEpisodeCache.ts';

function entry(episodeId, size = 10, sampleKey = `${episodeId}:1`) {
  return {
    episodeId,
    sampleKey,
    frameId: `frame-${episodeId}`,
    detectionIndex: 0,
    bbox: [1, 2, 3, 4],
    cropBounds: [0, 1, 5, 6],
    image: new Blob([new Uint8Array(size)], { type: 'image/jpeg' }),
  };
}

test('stores one crop per episode and replaces only when a new best sample is supplied', () => {
  const cache = new EpisodeCropBlobCache({
    maxEntries: 3,
    maxEntryBytes: 100,
    maxBytes: 200,
    ttlMs: 1_000,
  });

  cache.set(entry('episode-a', 10), 100);
  cache.set(entry('episode-a', 20, 'episode-a:2'), 200);

  assert.equal(cache.getStats(200).entries, 1);
  assert.equal(cache.getStats(200).bytes, 20);
  assert.equal(cache.get('episode-a', undefined, 200)?.sampleKey, 'episode-a:2');
});

test('enforces per-entry, total-byte, entry-count limits and TTL', () => {
  const cache = new EpisodeCropBlobCache({
    maxEntries: 2,
    maxEntryBytes: 20,
    maxBytes: 30,
    ttlMs: 100,
  });

  cache.set(entry('episode-a', 15), 100);
  cache.set(entry('episode-b', 15), 110);
  assert.equal(cache.getStats(110).entries, 2);
  assert.equal(cache.getStats(110).bytes, 30);

  cache.set(entry('episode-c', 10), 120);
  assert.equal(cache.get('episode-a', undefined, 120), null);
  assert.equal(cache.getStats(120).evictions, 1);
  assert.equal(cache.getStats(120).bytes, 25);

  assert.throws(() => cache.set(entry('episode-d', 21), 130), /exceeds/);
  assert.equal(cache.getStats(130).entries, 2);

  cache.prune(220);
  assert.equal(cache.getStats(220).entries, 0);
  assert.equal(cache.getStats(220).expired, 2);
});

test('returns isolated bbox metadata and rejects stale sample lookups', () => {
  const cache = new EpisodeCropBlobCache({
    maxEntries: 1,
    maxEntryBytes: 20,
    maxBytes: 20,
    ttlMs: 100,
  });
  cache.set(entry('episode-a'), 100);

  const retrieved = cache.get('episode-a', 'episode-a:old', 100);
  assert.equal(retrieved, null);
  const current = cache.get('episode-a', 'episode-a:1', 100);
  assert.deepEqual(current?.bbox, [1, 2, 3, 4]);
  current?.bbox.reverse();
  assert.deepEqual(cache.get('episode-a', undefined, 100)?.bbox, [1, 2, 3, 4]);
});
