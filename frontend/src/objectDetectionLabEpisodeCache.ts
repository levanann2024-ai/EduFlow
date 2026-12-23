export interface EpisodeCropBlobInput {
  episodeId: string;
  sampleKey: string;
  frameId: string;
  detectionIndex: number;
  bbox: [number, number, number, number];
  cropBounds: [number, number, number, number];
  image: Blob;
}

export interface EpisodeCropBlob extends EpisodeCropBlobInput {
  createdAt: number;
  expiresAt: number;
}

export interface EpisodeCropBlobCacheStats {
  entries: number;
  bytes: number;
  evictions: number;
  expired: number;
  ttlMs: number;
  maxEntries: number;
  maxBytes: number;
}

export interface EpisodeCropBlobCacheLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxBytes: number;
  ttlMs: number;
}

export const DEFAULT_EPISODE_CROP_CACHE_LIMITS = {
  maxEntries: 20,
  maxEntryBytes: 500 * 1024,
  maxBytes: 10 * 1024 * 1024,
  ttlMs: 5 * 60 * 1000,
} as const;

export class EpisodeCropBlobCache {
  private readonly entriesByEpisode = new Map<string, EpisodeCropBlob>();

  private evictions = 0;

  private expired = 0;

  private readonly limits: EpisodeCropBlobCacheLimits;

  constructor(
    limits: EpisodeCropBlobCacheLimits = DEFAULT_EPISODE_CROP_CACHE_LIMITS,
  ) {
    if (
      !Number.isInteger(limits.maxEntries)
      || limits.maxEntries < 1
      || !Number.isInteger(limits.maxEntryBytes)
      || limits.maxEntryBytes < 1
      || !Number.isInteger(limits.maxBytes)
      || limits.maxBytes < limits.maxEntryBytes
      || !Number.isFinite(limits.ttlMs)
      || limits.ttlMs <= 0
    ) {
      throw new Error('Episode crop cache limits are invalid.');
    }
    this.limits = limits;
  }

  set(input: EpisodeCropBlobInput, now = Date.now()) {
    if (
      !input.episodeId
      || !input.sampleKey
      || !input.frameId
      || !Number.isInteger(input.detectionIndex)
      || !Number.isFinite(now)
      || !(input.image instanceof Blob)
      || input.image.type !== 'image/jpeg'
      || input.bbox.length !== 4
      || input.cropBounds.length !== 4
      || !input.bbox.every(Number.isFinite)
      || !input.cropBounds.every(Number.isFinite)
    ) {
      throw new Error('Episode crop cache entry is invalid.');
    }
    if (input.image.size > this.limits.maxEntryBytes) {
      throw new Error(`Episode crop exceeds the ${this.limits.maxEntryBytes}-byte limit.`);
    }

    this.prune(now);
    this.entriesByEpisode.delete(input.episodeId);
    while (
      this.entriesByEpisode.size >= this.limits.maxEntries
      || this.getBytes() + input.image.size > this.limits.maxBytes
    ) {
      const oldest = this.entriesByEpisode.keys().next().value as string | undefined;
      if (!oldest) break;
      this.entriesByEpisode.delete(oldest);
      this.evictions += 1;
    }

    const entry: EpisodeCropBlob = {
      ...input,
      bbox: [...input.bbox],
      cropBounds: [...input.cropBounds],
      createdAt: now,
      expiresAt: now + this.limits.ttlMs,
    };
    this.entriesByEpisode.set(input.episodeId, entry);
    return {
      ...entry,
      bbox: [...entry.bbox] as EpisodeCropBlob['bbox'],
      cropBounds: [...entry.cropBounds] as EpisodeCropBlob['cropBounds'],
    };
  }

  get(episodeId: string, sampleKey?: string, now = Date.now()) {
    this.prune(now);
    const entry = this.entriesByEpisode.get(episodeId);
    if (!entry || (sampleKey !== undefined  && entry.sampleKey !== sampleKey)) return null;
    return {
      ...entry,
      bbox: [...entry.bbox] as EpisodeCropBlob['bbox'],
      cropBounds: [...entry.cropBounds] as EpisodeCropBlob['cropBounds'],
    };
  }

  remove(episodeId: string) {
    return this.entriesByEpisode.delete(episodeId);
  }

  prune(now = Date.now()) {
    for (const [episodeId, entry] of this.entriesByEpisode) {
      if (entry.expiresAt <= now) {
        this.entriesByEpisode.delete(episodeId);
        this.expired += 1;
      }
    }
  }

  reset() {
    this.entriesByEpisode.clear();
    this.evictions = 0;
    this.expired = 0;
  }

  list(now = Date.now()) {
    this.prune(now);
    return [...this.entriesByEpisode.values()].map((entry) => ({
      ...entry,
      bbox: [...entry.bbox] as EpisodeCropBlob['bbox'],
      cropBounds: [...entry.cropBounds] as EpisodeCropBlob['cropBounds'],
    }));
  }

  getStats(now = Date.now()): EpisodeCropBlobCacheStats {
    this.prune(now);
    return {
      entries: this.entriesByEpisode.size,
      bytes: this.getBytes(),
      evictions: this.evictions,
      expired: this.expired,
      ttlMs: this.limits.ttlMs,
      maxEntries: this.limits.maxEntries,
      maxBytes: this.limits.maxBytes,
    };
  }

  private getBytes() {
    let bytes = 0;
    for (const entry of this.entriesByEpisode.values()) bytes += entry.image.size;
    return bytes;
  }
}
