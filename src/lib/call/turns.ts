// Tells speech from background noise by loudness, and finds where someone starts and stops talking.

export const FRAME_MS = 20;

const START_WINDOW = 14;
/** Loud frames among the last START_WINDOW that count as talking */
const START_FRAMES = 8;
/** With a voice playing, a short sound is more likely the end of an echo */
const START_FRAMES_OVER_VOICE = 11;
const ABOVE_NOISE_DB = 11;
const OVER_VOICE_DB = 7;
const STILL_TALKING_DB = 6;
const QUIETEST_DB = -58;
/** Thinking aloud has pauses. A turn ends after this much silence. */
const END_SILENCE_MS = 1100;
/** Shorter sounds are coughs and clicks */
const SHORTEST_MS = 240;
const MAX_CAUTION_DB = 14;

export type TurnEvent = 'start' | 'end' | 'dropped' | null;

/** Loudness of a frame, in decibels below the loudest possible */
export function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return 10 * Math.log10(sum / Math.max(1, samples.length) + 1e-10);
}

export class TurnDetector {
  private noiseDb = -50;
  private recent: boolean[] = [];
  private talking = false;
  private loudFrames = 0;
  private quietMs = 0;
  /** Raised after sounds that turned out not to be the reader */
  private cautionDb = 0;
  /** The paper or the model is being heard, which a microphone can pick up */
  overVoice = false;

  /** Takes the loudness of the next 20 ms. */
  next(db: number): TurnEvent {
    this.followNoise(db);
    const margin = ABOVE_NOISE_DB + (this.overVoice ? OVER_VOICE_DB + this.cautionDb : 0);
    if (!this.talking) {
      this.recent.push(db > Math.max(QUIETEST_DB, this.noiseDb + margin));
      if (this.recent.length > START_WINDOW) this.recent.shift();
      const loud = this.recent.filter(Boolean).length;
      if (loud < (this.overVoice ? START_FRAMES_OVER_VOICE : START_FRAMES)) return null;
      this.talking = true;
      this.loudFrames = loud;
      this.quietMs = 0;
      return 'start';
    }
    if (db > Math.max(QUIETEST_DB, this.noiseDb + STILL_TALKING_DB)) {
      this.loudFrames += 1;
      this.quietMs = 0;
      return null;
    }
    this.quietMs += FRAME_MS;
    if (this.quietMs < END_SILENCE_MS) return null;
    const wasShort = this.loudFrames * FRAME_MS < SHORTEST_MS;
    this.reset();
    return wasShort ? 'dropped' : 'end';
  }

  get isTalking(): boolean {
    return this.talking;
  }

  /** What was heard was the paper's own voice, or nothing. Asks for a louder sound next time. */
  distrust(): void {
    this.cautionDb = Math.min(MAX_CAUTION_DB, this.cautionDb + 4);
  }

  trust(): void {
    this.cautionDb = Math.max(0, this.cautionDb - 2);
  }

  reset(): void {
    this.talking = false;
    this.recent = [];
    this.loudFrames = 0;
    this.quietMs = 0;
  }

  /** Falls to quiet at once and rises slowly, more slowly still while someone talks. */
  private followNoise(db: number): void {
    const step = db < this.noiseDb ? 0.2 : this.talking ? 0.0006 : 0.006;
    this.noiseDb = Math.max(-75, Math.min(-25, this.noiseDb + (db - this.noiseDb) * step));
  }
}
