import type { PaperAudioRecord, PaperSegment, WordTiming } from '../../types/paper';
import { resolveActiveWordIndex } from '../mathSpeech';
import {
  base64ToBytes,
  DEFAULT_SILENCE,
  parseMp3,
  silenceLike,
  type Mp3Clip,
} from './mp3';
import { chunkForSpeech, sentenceStart, splitWords, type SpeechChunk } from './speechChunks';

/** `temporary` means trying again soon may work, as with a lost signal or a busy server. */
export class AudioUnavailableError extends Error {
  constructor(
    message: string,
    readonly temporary: boolean
  ) {
    super(message);
  }
}

export type VoiceSource = 'recorded' | 'browser';

export interface PlayerSnapshot {
  segmentIndex: number;
  segmentId: string;
  /** Index into spokenText split on whitespace, or -1 */
  wordIndex: number;
  elapsedMs: number;
  durationMs: number;
  isPlaying: boolean;
  isBuffering: boolean;
  /** Where the sound for the current passage comes from */
  source: VoiceSource;
  notice: string | null;
}

export interface PlayerOptions {
  segments: PaperSegment[];
  startIndex: number;
  rate: number;
  /** True when passages have, or can be given, recorded audio */
  recorded: boolean;
  /**
   * Makes or fetches a passage's audio. Rejects with an AudioUnavailableError whose message can be
   * shown to the listener.
   */
  loadAudio: (index: number) => Promise<PaperAudioRecord>;
  onSegmentChange?: (index: number) => void;
  /** The last passage was played to its end. Returns true when another paper starts right after it. */
  onFinish?: () => boolean;
}

interface PartEntry {
  index: number;
  startMs: number;
  endMs: number;
}

/** Consecutive passages joined into one audio file */
interface Part {
  url: string;
  entries: PartEntry[];
  /** Where speech stops. Silence follows, so the file never reaches its natural end. */
  speechEndMs: number;
}

const GAP_MS = 250;
const TAIL_MS = 12_000;
const MAX_PART_MS = 15 * 60_000;
const PREFETCH_AHEAD_MS = 5 * 60_000;
const PREFETCH_CONCURRENCY = 2;
const RETRY_AFTER_FAILURE_MS = 60_000;
const RETRY_EVERY_MS = 4000;
const MAX_TRIES = 30;

let silenceUrl: string | null = null;

/** Shared by every player, so that a silence can carry on from one paper into the next. */
function getSilenceUrl(): string {
  if (!silenceUrl) {
    const { frames } = silenceLike(DEFAULT_SILENCE, 10_000);
    silenceUrl = URL.createObjectURL(new Blob([frames as BlobPart], { type: 'audio/mpeg' }));
  }
  return silenceUrl;
}

/**
 * Plays a paper from start to finish through a single <audio> element.
 *
 * iPhones close a web page's audio session when an audio file ends naturally, and a locked phone will
 * not let the page open it again. So this player never lets a file end while the paper is playing:
 * every file is followed by silence, the next file is swapped in during that silence, and a silent
 * loop plays while audio is still being prepared. It works from media events only, because React
 * renders, animation frames and timers are delayed or stopped while the screen is locked.
 *
 * The same goes for the step to the next paper: the element is handed from one player to the next with
 * the silent loop still playing.
 */
export class PaperPlayer {
  private segments: PaperSegment[];
  private opts: PlayerOptions;
  private listeners = new Set<() => void>();
  private snapshot: PlayerSnapshot;
  private detach: Array<() => void> = [];

  private records = new Map<string, PaperAudioRecord>();
  private clips = new Map<string, Mp3Clip | null>();
  private durations = new Map<string, number>();

  private part: Part | null = null;
  private mode: 'idle' | 'part' | 'waiting' | 'speech' | 'handover' = 'idle';
  /** Raised on every start, stop or seek, so late callbacks can tell they are out of date */
  private turn = 0;
  private blockedUntil = 0;
  private inFlight = new Map<number, Promise<AudioUnavailableError | null>>();
  private raf = 0;

  private chunks: SpeechChunk[] = [];
  private chunkPos = 0;
  private chunkStartedAt = 0;
  private chunkWord = 0;
  private speechTimer = 0;
  private hiddenAt = 0;

  constructor(
    private audio: HTMLAudioElement,
    opts: PlayerOptions
  ) {
    this.opts = opts;
    this.segments = opts.segments;
    const segmentIndex = this.clampIndex(opts.startIndex);
    this.snapshot = {
      segmentIndex,
      segmentId: this.segments[segmentIndex]?.id ?? '',
      wordIndex: -1,
      elapsedMs: 0,
      durationMs: this.durationOf(segmentIndex),
      isPlaying: false,
      isBuffering: false,
      source: opts.recorded ? 'recorded' : 'browser',
      notice: null,
    };
    audio.defaultPlaybackRate = opts.rate;
    audio.playbackRate = opts.rate;
    this.on(audio, 'timeupdate', () => this.handleTime());
    this.on(audio, 'ended', () => this.handleEnded());
    this.on(audio, 'pause', () => this.handleOutsidePause());
    this.on(audio, 'error', () => this.handleAudioError());
    this.on(document, 'visibilitychange', () => this.handleVisibility());
  }

  // ---- reading -------------------------------------------------------------------------------

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): PlayerSnapshot => this.snapshot;

  durationOf(index: number): number {
    const seg = this.segments[index];
    if (!seg) return 0;
    return this.durations.get(seg.id) ?? (seg.estimatedDurationMs || 5000);
  }

  /** Exact word times for a passage, when its audio has them */
  wordTimingsOf(index: number): WordTiming[] | undefined {
    return this.records.get(this.segments[index]?.id)?.wordTimings;
  }

  /** Position in the whole paper. Passages without audio yet use their estimated length. */
  getTimeline(): { currentMs: number; totalMs: number } {
    let currentMs = 0;
    let totalMs = 0;
    for (let i = 0; i < this.segments.length; i++) {
      const d = this.durationOf(i);
      if (i < this.snapshot.segmentIndex) currentMs += d;
      totalMs += d;
    }
    return { currentMs: currentMs + this.snapshot.elapsedMs, totalMs };
  }

  // ---- control -------------------------------------------------------------------------------

  play = (): void => {
    if (this.snapshot.isPlaying) return;
    const { segmentIndex, elapsedMs, durationMs } = this.snapshot;
    this.blockedUntil = 0;
    const finished = segmentIndex === this.segments.length - 1 && elapsedMs >= durationMs - 50;
    this.update({ isPlaying: true, notice: null });
    if (finished) this.start(0, 0);
    else if (this.mode === 'part' && this.part) this.startElement();
    else this.start(segmentIndex, elapsedMs);
  };

  pause = (): void => {
    if (!this.snapshot.isPlaying) return;
    this.turn += 1;
    if (this.mode === 'speech') {
      const seg = this.segments[this.snapshot.segmentIndex];
      const word = sentenceStart(seg.spokenText, this.snapshot.wordIndex);
      this.stopSpeech();
      this.setPosition(this.snapshot.segmentIndex, this.wordToMs(this.snapshot.segmentIndex, word));
    }
    if (this.mode !== 'part') this.mode = 'idle';
    this.update({ isPlaying: false, isBuffering: false });
    this.audio.pause();
  };

  toggle = (): void => (this.snapshot.isPlaying ? this.pause() : this.play());

  seekTo = (index: number, elapsedMs = 0): void => {
    const i = this.clampIndex(index);
    const ms = Math.max(0, Math.min(elapsedMs, this.durationOf(i)));
    const entry = this.mode === 'part' ? this.part?.entries.find((e) => e.index === i) : undefined;
    if (entry) {
      this.audio.currentTime = (entry.startMs + ms) / 1000;
      this.setPosition(i, ms);
      this.prefetch();
      return;
    }
    this.turn += 1;
    this.stopSpeech();
    this.mode = 'idle';
    this.setPosition(i, ms);
    if (this.snapshot.isPlaying) this.start(i, ms);
    else this.audio.pause();
  };

  seekToWord = (index: number, wordIndex: number): void => {
    const i = this.clampIndex(index);
    this.seekTo(i, this.wordToMs(i, wordIndex));
  };

  /** Moves through the paper by time, crossing passages when needed. */
  skipBy = (deltaMs: number): void => {
    let index = this.snapshot.segmentIndex;
    let ms = this.snapshot.elapsedMs + deltaMs;
    while (ms < 0 && index > 0) {
      index -= 1;
      ms += this.durationOf(index);
    }
    while (index < this.segments.length - 1 && ms >= this.durationOf(index)) {
      ms -= this.durationOf(index);
      index += 1;
    }
    this.seekTo(index, ms);
  };

  seekToTimeline = (globalMs: number): void => {
    let index = 0;
    let ms = Math.max(0, globalMs);
    while (index < this.segments.length - 1 && ms >= this.durationOf(index)) {
      ms -= this.durationOf(index);
      index += 1;
    }
    this.seekTo(index, ms);
  };

  setRate = (rate: number): void => {
    if (rate === this.opts.rate) return;
    this.opts.rate = rate;
    this.audio.defaultPlaybackRate = rate;
    if (this.mode === 'part') this.audio.playbackRate = rate;
    if (this.mode === 'speech' && this.snapshot.isPlaying) {
      // Browser voices cannot change speed mid-sentence.
      const { segmentIndex, wordIndex } = this.snapshot;
      const word = sentenceStart(this.segments[segmentIndex].spokenText, wordIndex);
      this.start(segmentIndex, this.wordToMs(segmentIndex, word));
    }
    this.refresh();
  };

  get rate(): number {
    return this.opts.rate;
  }

  /** Adds audio made elsewhere, such as passages stored with the paper. */
  addRecords(records: PaperAudioRecord[]): void {
    for (const r of records) this.addRecord(r);
  }

  /** Drops all audio, for example after the voice is changed, and carries on from the same place. */
  resetAudio(recorded: boolean): void {
    this.opts.recorded = recorded;
    this.records = new Map();
    this.clips = new Map();
    this.durations = new Map();
    this.inFlight = new Map();
    this.blockedUntil = 0;
    const { segmentIndex, wordIndex, isPlaying } = this.snapshot;
    this.turn += 1;
    this.stopSpeech();
    this.mode = 'idle';
    this.update({ source: recorded ? 'recorded' : 'browser', notice: null });
    const ms = this.wordToMs(segmentIndex, Math.max(0, wordIndex));
    this.setPosition(segmentIndex, ms);
    if (isPlaying) this.start(segmentIndex, ms);
    else this.audio.pause();
  }

  dismissNotice = (): void => this.update({ notice: null });

  /** Lets go of the audio element. It keeps playing silence when another paper is about to start. */
  destroy(): void {
    const handingOver = this.mode === 'handover';
    this.turn += 1;
    this.stopSpeech();
    cancelAnimationFrame(this.raf);
    this.detach.forEach((fn) => fn());
    if (!handingOver) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    if (this.part) URL.revokeObjectURL(this.part.url);
    this.listeners.clear();
  }

  // ---- recorded audio ------------------------------------------------------------------------

  private start(index: number, ms: number): void {
    const turn = ++this.turn;
    this.stopSpeech();
    this.setPosition(index, ms);
    const seg = this.segments[index];
    if (!seg) return;
    if (this.records.has(seg.id)) {
      this.playPart(index, ms);
      return;
    }
    if (!this.opts.recorded || Date.now() < this.blockedUntil) {
      this.startSpeech(index, ms);
      return;
    }
    this.playSilence();
    this.update({ isBuffering: true });
    void this.waitForAudio(index, ms, turn);
    this.prefetch();
  }

  private async waitForAudio(index: number, ms: number, turn: number): Promise<void> {
    for (let tries = 1; ; tries++) {
      const failure = await this.fetchAudio(index);
      if (turn !== this.turn) return;
      if (!failure) {
        this.update({ notice: null });
        this.playPart(index, Math.min(ms, this.durationOf(index)));
        return;
      }
      if (!failure.temporary || tries >= MAX_TRIES) {
        this.blockedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
        this.update({ notice: `${failure.message} The device voice is reading instead.` });
        this.startSpeech(index, ms);
        return;
      }
      this.update({ notice: `${failure.message} Trying again…` });
      await new Promise((done) => setTimeout(done, RETRY_EVERY_MS));
      if (turn !== this.turn) return;
    }
  }

  private playPart(index: number, ms: number): void {
    const next = this.buildPart(index);
    if (!next) {
      this.startSpeech(index, ms);
      return;
    }
    const old = this.part;
    this.part = next;
    this.mode = 'part';
    this.audio.loop = false;
    this.audio.src = next.url;
    this.audio.playbackRate = this.opts.rate;
    if (ms > 0) this.audio.currentTime = ms / 1000;
    if (old) URL.revokeObjectURL(old.url);
    this.setPosition(index, ms);
    this.update({ source: 'recorded', isBuffering: false });
    this.startElement();
    this.prefetch();
  }

  private startElement(): void {
    const turn = this.turn;
    this.audio.play().catch((err: unknown) => {
      if (turn !== this.turn || (err as DOMException)?.name === 'AbortError') return;
      this.pause();
      this.update({ notice: 'Your phone stopped the audio from starting. Tap play to continue.' });
    });
    this.track();
  }

  /** Keeps the audio session open while the next passage is prepared. */
  private playSilence(): void {
    const url = getSilenceUrl();
    this.mode = 'waiting';
    this.audio.loop = true;
    if (this.audio.src !== url) this.audio.src = url;
    this.startElement();
  }

  /** Joins every passage that already has audio, from `index` onward, into one file. */
  private buildPart(index: number): Part | null {
    const chunks: Uint8Array[] = [];
    const entries: PartEntry[] = [];
    let at = 0;
    let format: string | null = null;
    let last: Mp3Clip | null = null;
    for (let i = index; i < this.segments.length && at < MAX_PART_MS; i++) {
      const seg = this.segments[i];
      const rec = this.records.get(seg.id);
      if (!rec) break;
      const clip = this.clips.get(seg.id);
      if (!clip) {
        if (i > index) break;
        // Not a joinable MP3: play it alone and move on when it ends.
        const blob = new Blob([base64ToBytes(rec.audioBase64) as BlobPart], { type: rec.mimeType });
        const endMs = this.durationOf(i);
        return {
          url: URL.createObjectURL(blob),
          entries: [{ index: i, startMs: 0, endMs }],
          speechEndMs: Infinity,
        };
      }
      if (format && clip.format !== format) break;
      format = clip.format;
      const gap = silenceLike(clip, GAP_MS);
      const endMs = at + clip.durationMs + gap.durationMs;
      chunks.push(clip.frames, gap.frames);
      entries.push({ index: i, startMs: at, endMs });
      at = endMs;
      last = clip;
    }
    if (!last) return null;
    chunks.push(silenceLike(last, TAIL_MS).frames);
    return {
      url: URL.createObjectURL(new Blob(chunks as BlobPart[], { type: 'audio/mpeg' })),
      entries,
      speechEndMs: at,
    };
  }

  private handleTime(): void {
    if (this.mode !== 'part' || !this.part) return;
    const t = this.audio.currentTime * 1000;
    if (t >= this.part.speechEndMs) {
      if (this.snapshot.isPlaying) this.advanceFromPart();
      return;
    }
    const entries = this.part.entries;
    const entry = entries.find((e) => t < e.endMs) ?? entries[entries.length - 1];
    const changed = entry.index !== this.snapshot.segmentIndex;
    this.setPosition(entry.index, Math.max(0, t - entry.startMs));
    if (changed) this.prefetch();
  }

  private advanceFromPart(): void {
    const entries = this.part?.entries ?? [];
    this.advance(entries[entries.length - 1]?.index ?? this.snapshot.segmentIndex);
  }

  private advance(fromIndex: number): void {
    if (fromIndex < this.segments.length - 1) {
      this.start(fromIndex + 1, 0);
      return;
    }
    this.turn += 1;
    this.stopSpeech();
    this.mode = 'idle';
    this.setPosition(fromIndex, this.durationOf(fromIndex));
    if (this.opts.onFinish?.()) {
      // The device voice needs no audio element to be kept awake.
      if (this.opts.recorded) this.playSilence();
      this.mode = 'handover';
      this.update({ isBuffering: true });
      return;
    }
    this.update({ isPlaying: false, isBuffering: false });
    this.audio.pause();
  }

  private handleEnded(): void {
    if (this.mode === 'part' && this.snapshot.isPlaying) this.advanceFromPart();
  }

  /** A call, unplugged headphones or another app can pause the audio without going through us. */
  private handleOutsidePause(): void {
    if (!this.snapshot.isPlaying || !this.audio.paused || this.audio.ended) return;
    if (this.mode === 'part' || this.mode === 'waiting') this.pause();
  }

  private handleAudioError(): void {
    if (this.mode !== 'part' || !this.snapshot.isPlaying) return;
    const { segmentIndex, elapsedMs } = this.snapshot;
    this.turn += 1;
    this.update({ notice: 'This passage’s audio could not be played, so the device voice is reading it.' });
    this.startSpeech(segmentIndex, elapsedMs);
  }

  // ---- preparing audio -----------------------------------------------------------------------

  private addRecord(record: PaperAudioRecord): void {
    if (!record.audioBase64 || this.records.has(record.segmentId)) return;
    const seg = this.segments.find((s) => s.id === record.segmentId);
    if (!seg) return;
    const clip = /mpeg|mp3/i.test(record.mimeType || 'audio/mpeg')
      ? parseMp3(base64ToBytes(record.audioBase64))
      : null;
    this.records.set(record.segmentId, record);
    this.clips.set(record.segmentId, clip);
    this.durations.set(
      record.segmentId,
      clip ? clip.durationMs + silenceLike(clip, GAP_MS).durationMs : record.durationMs
    );
    if (seg === this.segments[this.snapshot.segmentIndex]) {
      this.update({ durationMs: this.durationOf(this.snapshot.segmentIndex) });
    } else {
      this.refresh();
    }
  }

  /** Resolves to null once the passage has audio, or to the reason it does not. */
  private fetchAudio(index: number): Promise<AudioUnavailableError | null> {
    const pending = this.inFlight.get(index);
    if (pending) return pending;
    const { records, inFlight } = this;
    const task = this.opts
      .loadAudio(index)
      .then((rec) => {
        // The voice may have been changed while this was being made.
        if (records === this.records) this.addRecord(rec);
        return null;
      })
      .catch((err: unknown) =>
        err instanceof AudioUnavailableError
          ? err
          : new AudioUnavailableError('The audio could not be loaded.', true)
      )
      .finally(() => inFlight.delete(index));
    inFlight.set(index, task);
    return task;
  }

  /** Prepares the next few minutes, so a weak signal does not interrupt listening. */
  private prefetch(): void {
    if (!this.opts.recorded || !this.snapshot.isPlaying || Date.now() < this.blockedUntil) return;
    let ahead = -this.snapshot.elapsedMs;
    const limit = PREFETCH_AHEAD_MS * Math.max(1, this.opts.rate);
    for (let i = this.snapshot.segmentIndex; i < this.segments.length && ahead < limit; i++) {
      if (this.inFlight.size >= PREFETCH_CONCURRENCY) return;
      ahead += this.durationOf(i);
      if (this.records.has(this.segments[i].id) || this.inFlight.has(i)) continue;
      const records = this.records;
      void this.fetchAudio(i).then((failure) => {
        // After a failure, the next change of passage tries again.
        if (!failure && records === this.records) this.prefetch();
      });
    }
  }

  // ---- device voice --------------------------------------------------------------------------

  private startSpeech(index: number, ms: number): void {
    this.mode = 'speech';
    this.audio.loop = false;
    this.audio.pause();
    this.update({ source: 'browser', isBuffering: false });
    if (!('speechSynthesis' in window)) {
      this.pause();
      this.update({ notice: 'This browser has no built-in voice.' });
      return;
    }
    const seg = this.segments[index];
    this.chunks = chunkForSpeech(seg.spokenText, this.msToWord(index, ms));
    this.chunkPos = 0;
    this.speakChunk();
    this.track();
  }

  private speakChunk(): void {
    const turn = this.turn;
    const index = this.snapshot.segmentIndex;
    const chunk = this.chunks[this.chunkPos];
    if (!chunk) {
      this.advance(index);
      return;
    }
    const next = () => {
      if (turn !== this.turn || this.chunks[this.chunkPos] !== chunk) return;
      window.clearTimeout(this.speechTimer);
      this.chunkPos += 1;
      this.speakChunk();
    };

    const utt = new SpeechSynthesisUtterance(chunk.text);
    utt.lang = 'en-US';
    utt.rate = Math.min(2, Math.max(0.7, this.opts.rate));
    const voices = window.speechSynthesis.getVoices();
    const voice =
      voices.find(
        (v) => /^en[-_](US|GB)/i.test(v.lang) && /natural|samantha|daniel|google/i.test(v.name)
      ) || voices.find((v) => v.lang.startsWith('en'));
    if (voice) utt.voice = voice;
    utt.onstart = () => {
      if (turn === this.turn) this.chunkStartedAt = performance.now();
    };
    utt.onboundary = (e) => {
      if (turn !== this.turn || (e.name && e.name !== 'word')) return;
      this.chunkWord = splitWords(chunk.text.slice(0, e.charIndex)).length;
      this.chunkStartedAt = performance.now();
    };
    utt.onend = next;
    utt.onerror = (e) => {
      if (turn !== this.turn) return;
      if (e.error === 'not-allowed') {
        this.pause();
        this.update({ notice: 'Tap play to start the voice.' });
      }
    };
    this.chunkWord = 0;
    this.chunkStartedAt = performance.now();
    window.speechSynthesis.speak(utt);
    // Some mobile browsers never report the end of a sentence.
    window.clearTimeout(this.speechTimer);
    this.speechTimer = window.setTimeout(
      () => {
        // While locked the sentence may never have been heard, so wait for the screen to return.
        if (!document.hidden) next();
      },
      this.chunkMs(chunk) * 1.6 + 6000
    );
  }

  private chunkMs(chunk: SpeechChunk): number {
    return (chunk.wordCount * this.msPerWord(this.snapshot.segmentIndex)) / this.opts.rate;
  }

  private stopSpeech(): void {
    window.clearTimeout(this.speechTimer);
    if (this.mode === 'speech' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  private readSpeechPosition(): void {
    const chunk = this.chunks[this.chunkPos];
    if (!chunk) return;
    const index = this.snapshot.segmentIndex;
    const perWord = this.msPerWord(index) / this.opts.rate;
    const guessed = this.chunkWord + (performance.now() - this.chunkStartedAt) / perWord;
    const word = chunk.firstWord + Math.min(chunk.wordCount - 0.01, guessed);
    this.setPosition(index, word * this.msPerWord(index));
  }

  private handleVisibility(): void {
    if (document.hidden) {
      this.hiddenAt = performance.now();
      return;
    }
    if (!this.snapshot.isPlaying) return;
    if (this.mode === 'part') this.handleTime();
    if (this.mode === 'speech' && this.hiddenAt) {
      // Phones silence the device voice while locked. Read the interrupted sentence again.
      const chunk = this.chunks[this.chunkPos];
      const stalled =
        chunk && performance.now() - this.chunkStartedAt > this.chunkMs(chunk) + 1500;
      if (stalled || !window.speechSynthesis.speaking) {
        const index = this.snapshot.segmentIndex;
        this.start(index, this.wordToMs(index, chunk?.firstWord ?? 0));
      }
    }
    this.track();
  }

  // ---- position ------------------------------------------------------------------------------

  /** Smooth updates while the page is visible. When it is hidden, `timeupdate` does the work. */
  private track(): void {
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this.snapshot.isPlaying) return;
      if (this.mode === 'part') this.handleTime();
      else if (this.mode === 'speech') this.readSpeechPosition();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private msPerWord(index: number): number {
    const words = splitWords(this.segments[index]?.spokenText ?? '').length;
    return this.durationOf(index) / Math.max(1, words);
  }

  private wordToMs(index: number, word: number): number {
    const seg = this.segments[index];
    const timing = seg && this.records.get(seg.id)?.wordTimings?.[word];
    if (timing) return timing.startMs;
    // Land just inside the word, so converting back gives the same word.
    return word <= 0 ? 0 : (word + 0.01) * this.msPerWord(index);
  }

  private msToWord(index: number, ms: number): number {
    const seg = this.segments[index];
    if (!seg) return 0;
    const timings = this.records.get(seg.id)?.wordTimings;
    return Math.max(
      0,
      resolveActiveWordIndex(seg.spokenText, ms, this.durationOf(index), timings)
    );
  }

  private setPosition(index: number, ms: number): void {
    const changed = index !== this.snapshot.segmentIndex;
    this.update({
      segmentIndex: index,
      segmentId: this.segments[index]?.id ?? '',
      elapsedMs: ms,
      durationMs: this.durationOf(index),
      wordIndex: this.msToWord(index, ms),
    });
    if (changed) this.opts.onSegmentChange?.(index);
  }

  private clampIndex(index: number): number {
    return Math.max(0, Math.min(index, this.segments.length - 1));
  }

  private update(patch: Partial<PlayerSnapshot>): void {
    const keys = Object.keys(patch) as (keyof PlayerSnapshot)[];
    if (keys.every((k) => this.snapshot[k] === patch[k])) return;
    this.snapshot = { ...this.snapshot, ...patch };
    this.emit();
  }

  /** Tells listeners about a change outside the snapshot, such as a passage's exact length. */
  private refresh(): void {
    this.snapshot = { ...this.snapshot };
    this.emit();
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  private on(target: EventTarget, type: string, fn: () => void): void {
    target.addEventListener(type, fn);
    this.detach.push(() => target.removeEventListener(type, fn));
  }
}
