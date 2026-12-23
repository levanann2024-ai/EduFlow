export interface SpeechActivitySegment {
  startedAt: number;
  durationSeconds: number;
}

export class SpeechActivityTracker {
  private readonly minimumDurationMs: number;

  private readonly silenceGapMs: number;

  private startedAt: number | null = null;

  private lastVoiceAt: number | null = null;

  constructor(minimumDurationMs = 1_500, silenceGapMs = 300) {
    if (!Number.isFinite(minimumDurationMs) || minimumDurationMs < 0
      || !Number.isFinite(silenceGapMs) || silenceGapMs < 0) {
      throw new Error('Speech activity thresholds must be non-negative finite numbers.');
    }
    this.minimumDurationMs = minimumDurationMs;
    this.silenceGapMs = silenceGapMs;
  }

  observe(isVoice: boolean, timestamp: number): SpeechActivitySegment | null {
    if (!Number.isFinite(timestamp)) throw new Error('Speech activity timestamp must be finite.');

    const completed = this.startedAt !== null
       && this.lastVoiceAt !== null
       && timestamp - this.lastVoiceAt > this.silenceGapMs
      ? this.finish()
      : null;

    if (isVoice) {
      this.startedAt ??= timestamp;
      this.lastVoiceAt = timestamp;
    }

    return completed;
  }

  flush(): SpeechActivitySegment | null {
    return this.finish();
  }

  reset() {
    this.startedAt = null;
    this.lastVoiceAt = null;
  }

  private finish(): SpeechActivitySegment | null {
    const startedAt = this.startedAt;
    const lastVoiceAt = this.lastVoiceAt;
    this.reset();
    if (startedAt === null || lastVoiceAt === null) return null;

    const durationMs = Math.max(0, lastVoiceAt - startedAt);
    if (durationMs < this.minimumDurationMs) return null;
    return { startedAt, durationSeconds: durationMs / 1_000 };
  }
}
