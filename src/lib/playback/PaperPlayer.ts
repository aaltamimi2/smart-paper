import { isHomeScreenApp } from '../homeScreen';
import type { PagePlace, PaperAudioRecord, PaperSegment, ReadingPosition, WordTiming } from '../../types/paper';
import { resolveActiveWordIndex } from '../mathSpeech';
import {
  base64ToBytes,
  DEFAULT_SILENCE,
  parseMp3,
  silenceLike,
  type Mp3Clip,
} from './mp3';
import { isAppleMobile } from './appleMobile';
import { chunkForSpeech, fitTimings, splitWords, wordAt, type SpeechChunk } from './speechChunks';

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
  /** The part of the page the reader scrolled to, away from the voice */
  page: PagePlace | null;
  /** Where the reader was before a jump to a distant part of the paper */
  leftAt: { segmentIndex: number; word: number } | null;
}

export interface PlayerOptions {
  segments: PaperSegment[];
  /** Where the reader left the paper */
  start: ReadingPosition;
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
/** Long enough for a browser to take on a sentence, and too short for it to be done with one */
const VOICE_TAKEN_MS = 250;
/** Audio that is on the device starts well within this time. */
const STALL_MS = 3000;
/** How far a browser's audio time can be off from the time it was set to */
const ROUNDING_MS = 2;
/** Moving further than this in one step is a jump, and the reader is offered the way back. */
const JUMP_MS = 30_000;
/** Listening on for this many passages means the reader meant to stay. */
const STAYS_AFTER_PASSAGES = 8;

/** How long the device voice takes for a word, compared to the estimate. Learned as it speaks. */
let devicePace = 1;

/** The device voice has been used in a tap, so an iPhone lets it speak outside one as well. */
let voiceIsUnlocked = false;

/**
 * Until the device voice was used in a tap, iPhones ignore it without an error. It can be needed long after
 * the tap, when recorded audio turns out to be unavailable, so every tap on play uses it for a moment.
 */
function unlockVoice(): void {
  if (voiceIsUnlocked || !isAppleMobile() || !('speechSynthesis' in window)) return;
  if (navigator.userActivation && !navigator.userActivation.isActive) return;
  voiceIsUnlocked = true;
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
}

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
  /** Saved audio whose sound has not been fetched yet */
  private saved = new Map<string, PaperAudioRecord>();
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
  /** This voice says when each word starts, so there is no need to guess */
  private hearsWords = false;
  /** The last word the device voice is known to have reached */
  private heardWord = 0;
  private speechRetries = 0;
  private speechTimer = 0;
  private hiddenAt = 0;
  /** The page was out of sight since the audio element last got a file */
  private wasHidden = false;
  private stallTimer = 0;
  /** The element was given its file again because the sound stood still */
  private triedAgain = false;
  /** Where a file that is still loading must start, in seconds */
  private landing: number | null = null;
  private passagesSinceJump = 0;
  readonly openedAt: ReadingPosition;

  constructor(
    private audio: HTMLAudioElement,
    opts: PlayerOptions
  ) {
    this.opts = opts;
    this.segments = opts.segments;
    this.openedAt = opts.start;
    const segmentIndex = this.clampIndex(opts.start.segmentIndex);
    const word = segmentIndex === opts.start.segmentIndex ? this.clampWord(segmentIndex, opts.start.word) : 0;
    this.snapshot = {
      segmentIndex,
      segmentId: this.segments[segmentIndex]?.id ?? '',
      // Before the first word nothing is marked
      wordIndex: segmentIndex === 0 && word === 0 ? -1 : word,
      elapsedMs: this.placeToMs(segmentIndex, word),
      durationMs: this.durationOf(segmentIndex),
      isPlaying: false,
      isBuffering: false,
      source: opts.recorded ? 'recorded' : 'browser',
      notice: null,
      page: opts.start.page ?? null,
      leftAt: null,
    };
    audio.defaultPlaybackRate = opts.rate;
    audio.playbackRate = opts.rate;
    this.on(audio, 'timeupdate', () => this.handleTime());
    this.on(audio, 'ended', () => this.handleEnded());
    this.on(audio, 'pause', () => this.handleOutsidePause());
    this.on(audio, 'error', () => this.handleAudioError());
    this.on(audio, 'loadedmetadata', () => this.handleLoaded());
    this.on(document, 'visibilitychange', () => this.handleVisibility());
    this.on(window, 'pagehide', () => this.readSpeechPosition());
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
    const id = this.segments[index]?.id;
    return (this.records.get(id) ?? this.saved.get(id))?.wordTimings;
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
    const { segmentIndex, elapsedMs, durationMs, wordIndex } = this.snapshot;
    this.blockedUntil = 0;
    this.speechRetries = 0;
    this.triedAgain = false;
    const finished = segmentIndex === this.segments.length - 1 && elapsedMs >= durationMs - 50;
    this.update({ isPlaying: true, notice: null });
    unlockVoice();
    if (finished) this.start(0, 0);
    else if (this.mode === 'part' && this.part && !this.audio.error && !this.mustReload()) this.startElement();
    else this.start(segmentIndex, elapsedMs, wordIndex);
  };

  /**
   * On iOS 26, a Home Screen app that was out of sight can start its audio again without any sound
   * (bugs.webkit.org/show_bug.cgi?id=295518). Giving the element its file anew in the same tap avoids that.
   * A locked phone would refuse the new file, and there the old one still plays.
   */
  private mustReload(): boolean {
    return isHomeScreenApp && this.wasHidden && !document.hidden;
  }

  pause = (): void => {
    if (!this.snapshot.isPlaying) return;
    this.turn += 1;
    // The device voice can't stop inside a sentence and carry on, but it can start again at any word.
    this.readSpeechPosition();
    this.stopSpeech();
    if (this.mode !== 'part') this.mode = 'idle';
    this.update({ isPlaying: false, isBuffering: false });
    this.audio.pause();
  };

  toggle = (): void => (this.snapshot.isPlaying ? this.pause() : this.play());

  seekTo = (index: number, elapsedMs = 0): void => {
    const i = this.clampIndex(index);
    this.rememberJump(i, elapsedMs);
    this.moveTo(i, elapsedMs);
  };

  private moveTo(i: number, elapsedMs: number, word?: number): void {
    const ms = Math.max(0, Math.min(elapsedMs, this.durationOf(i)));
    const entry = this.mode === 'part' ? this.part?.entries.find((e) => e.index === i) : undefined;
    if (entry) {
      this.audio.currentTime = (entry.startMs + ms) / 1000;
      if (this.landing !== null) this.landing = this.audio.currentTime;
      this.setPosition(i, ms, word);
      this.prefetch();
      return;
    }
    this.turn += 1;
    this.stopSpeech();
    this.mode = 'idle';
    this.setPosition(i, ms, word);
    if (this.snapshot.isPlaying) this.start(i, ms, word);
    else this.audio.pause();
  }

  seekToWord = (index: number, wordIndex: number): void => {
    const i = this.clampIndex(index);
    const word = this.clampWord(i, wordIndex);
    const ms = this.wordToMs(i, word);
    this.rememberJump(i, ms);
    this.moveTo(i, ms, word);
  };

  /**
   * Plays the words from `word` up to `end`, such as a sentence that was tapped, and on from there.
   * When the voice was paused among those words, it carries on from the word it had reached.
   */
  playFrom = (index: number, word: number, end: number): void => {
    const now = this.snapshot;
    const isHere = !now.isPlaying && now.segmentIndex === index && word <= now.wordIndex && now.wordIndex < end;
    if (!isHere) this.seekToWord(index, word);
    this.play();
  };

  /** Goes to a place kept earlier or on another device, without offering a way back. */
  goTo = (place: Pick<ReadingPosition, 'segmentIndex' | 'word' | 'page'>): void => {
    const i = this.clampIndex(place.segmentIndex);
    const word = i === place.segmentIndex ? this.clampWord(i, place.word) : 0;
    this.moveTo(i, this.placeToMs(i, word), word);
    this.update({ page: place.page ?? null, leftAt: null });
  };

  /** Returns to where the reader was before a jump. */
  goBack = (): void => {
    if (this.snapshot.leftAt) this.goTo(this.snapshot.leftAt);
  };

  forgetJump = (): void => this.update({ leftAt: null });

  /** The reader scrolled to another part of the page, or is back with the voice (null). */
  lookAt = (page: PagePlace | null): void => this.update({ page });

  private rememberJump(index: number, ms: number): void {
    const { segmentIndex, wordIndex, leftAt } = this.snapshot;
    const isFar = (from: number, word: number) =>
      Math.abs(from - index) > 1 && Math.abs(this.timeAt(from, this.wordToMs(from, word)) - this.timeAt(index, ms)) > JUMP_MS;
    if (leftAt) {
      this.passagesSinceJump = 0;
      if (!isFar(leftAt.segmentIndex, leftAt.word)) this.forgetJump();
      return;
    }
    const word = Math.max(0, wordIndex);
    if ((segmentIndex === 0 && word === 0) || !isFar(segmentIndex, word)) return;
    this.passagesSinceJump = 0;
    this.update({ leftAt: { segmentIndex, word } });
  }

  private timeAt(index: number, ms: number): number {
    let at = ms;
    for (let i = 0; i < index; i++) at += this.durationOf(i);
    return at;
  }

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
      // The device voice only takes a new speed when it starts, so it starts again at this word.
      this.readSpeechPosition();
      const { segmentIndex, elapsedMs, wordIndex } = this.snapshot;
      this.start(segmentIndex, elapsedMs, wordIndex);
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
    this.readSpeechPosition();
    this.records = new Map();
    this.saved = new Map();
    this.clips = new Map();
    this.durations = new Map();
    this.inFlight = new Map();
    this.blockedUntil = 0;
    const { segmentIndex, wordIndex, isPlaying } = this.snapshot;
    this.turn += 1;
    this.stopSpeech();
    this.mode = 'idle';
    this.update({ source: recorded ? 'recorded' : 'browser', notice: null });
    const ms = this.wordToMs(segmentIndex, wordIndex);
    this.setPosition(segmentIndex, ms, wordIndex);
    if (isPlaying) this.start(segmentIndex, ms, wordIndex);
    else this.audio.pause();
  }

  dismissNotice = (): void => this.update({ notice: null });

  /** Lets go of the audio element. It keeps playing silence when another paper is about to start. */
  destroy(): void {
    const handingOver = this.mode === 'handover';
    this.turn += 1;
    this.stopSpeech();
    window.clearTimeout(this.stallTimer);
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

  private start(index: number, ms: number, word?: number): void {
    const turn = ++this.turn;
    this.stopSpeech();
    this.setPosition(index, ms, word);
    const seg = this.segments[index];
    if (!seg) return;
    if (this.records.has(seg.id)) {
      this.playPart(index, ms);
      return;
    }
    if (!this.canHaveAudio(seg) || Date.now() < this.blockedUntil) {
      this.startSpeech(index);
      this.prefetch();
      return;
    }
    this.playSilence();
    this.update({ isBuffering: true });
    void this.waitForAudio(index, turn);
    this.prefetch();
  }

  /** Saved audio can be played even when no more can be made. */
  private canHaveAudio(segment: PaperSegment): boolean {
    return this.opts.recorded || this.saved.has(segment.id);
  }

  private async waitForAudio(index: number, turn: number): Promise<void> {
    for (let tries = 1; ; tries++) {
      const failure = await this.fetchAudio(index);
      if (turn !== this.turn) return;
      if (!failure) {
        this.update({ notice: null });
        // The real length is known now, and addRecord has moved the place to the same word in it.
        this.playPart(index, this.snapshot.elapsedMs);
        return;
      }
      if (!failure.temporary || tries >= MAX_TRIES) {
        this.blockedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
        this.update({ notice: `${failure.message} The device voice is reading instead.` });
        this.startSpeech(index);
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
      this.startSpeech(index);
      return;
    }
    const old = this.part;
    this.part = next;
    this.mode = 'part';
    this.audio.loop = false;
    this.audio.src = next.url;
    this.wasHidden = document.hidden;
    this.audio.playbackRate = this.opts.rate;
    this.landing = null;
    if (ms > 0) {
      this.audio.currentTime = ms / 1000;
      this.landing = ms / 1000;
    }
    if (old) URL.revokeObjectURL(old.url);
    this.update({ source: 'recorded', isBuffering: false });
    this.startElement();
    this.prefetch();
  }

  private startElement(): void {
    const turn = this.turn;
    this.audio.play().catch((err: unknown) => {
      if (turn !== this.turn || (err as DOMException)?.name === 'AbortError') return;
      this.pause();
      // A file the browser let go of, perhaps days ago, is made again on the next try.
      if ((err as DOMException)?.name !== 'NotAllowedError') this.mode = 'idle';
      this.update({ notice: 'Your phone stopped the audio from starting. Tap play to continue.' });
    });
    this.track();
    this.watchForStall();
  }

  /** The other face of the bug in `mustReload`: the element says that it plays, but its time stands still. */
  private watchForStall(): void {
    window.clearTimeout(this.stallTimer);
    if (!isHomeScreenApp || this.mode !== 'part') return;
    const { turn } = this;
    const from = this.audio.currentTime;
    this.stallTimer = window.setTimeout(() => {
      const stands = !this.audio.paused && !this.audio.seeking && this.audio.currentTime === from;
      if (turn !== this.turn || !this.snapshot.isPlaying || document.hidden || !stands) return;
      const { segmentIndex, elapsedMs, wordIndex } = this.snapshot;
      if (!this.triedAgain) {
        this.triedAgain = true;
        this.start(segmentIndex, elapsedMs, wordIndex);
        return;
      }
      this.pause();
      this.mode = 'idle';
      this.update({ notice: 'Your phone isn’t letting the sound through. Close Smart Paper completely and open it again. Your spot is kept.' });
    }, STALL_MS);
  }

  /** Keeps the audio session open while the next passage is prepared. */
  private playSilence(): void {
    this.mode = 'waiting';
    this.loopSilence();
    this.startElement();
  }

  private loopSilence(): void {
    const url = getSilenceUrl();
    this.audio.loop = true;
    if (this.audio.src !== url) this.audio.src = url;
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

  /** Some browsers forget a start time that was set before the file was loaded. */
  private handleLoaded(): void {
    const { landing } = this;
    this.landing = null;
    if (this.mode !== 'part' || landing === null) return;
    if (Math.abs(this.audio.currentTime - landing) > 0.2) this.audio.currentTime = landing;
  }

  private handleTime(): void {
    if (this.mode !== 'part' || !this.part || this.landing !== null) return;
    const t = this.audio.currentTime * 1000;
    if (t >= this.part.speechEndMs) {
      if (this.snapshot.isPlaying) this.advanceFromPart();
      return;
    }
    const entries = this.part.entries;
    // Browsers round the time they are given, so the start of a passage can read as just before it.
    const entry = entries.find((e) => t + ROUNDING_MS < e.endMs) ?? entries[entries.length - 1];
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
    this.setPosition(fromIndex, this.durationOf(fromIndex), splitWords(this.segments[fromIndex].spokenText).length - 1);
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
    const { segmentIndex } = this.snapshot;
    this.turn += 1;
    this.update({ notice: 'This passage’s audio could not be played, so the device voice is reading it.' });
    this.startSpeech(segmentIndex);
  }

  // ---- preparing audio -----------------------------------------------------------------------

  private addRecord(record: PaperAudioRecord): void {
    const hasSound = Boolean(record.audioBase64);
    if (this.records.has(record.segmentId) || (!hasSound && this.saved.has(record.segmentId))) return;
    const seg = this.segments.find((s) => s.id === record.segmentId);
    if (!seg) return;
    const isMp3 = /mpeg|mp3/i.test(record.mimeType || 'audio/mpeg');
    const clip = hasSound && isMp3 ? parseMp3(base64ToBytes(record.audioBase64)) : null;
    const { segmentIndex, wordIndex, elapsedMs, durationMs } = this.snapshot;
    const wordTimings = fitTimings(seg.spokenText, record.wordTimings);
    if (hasSound) {
      this.records.set(record.segmentId, { ...record, wordTimings });
      this.clips.set(record.segmentId, clip);
    } else {
      this.saved.set(record.segmentId, { ...record, wordTimings });
    }
    const gapMs = clip ? silenceLike(clip, GAP_MS).durationMs : !hasSound && isMp3 ? GAP_MS : 0;
    this.durations.set(record.segmentId, (clip?.durationMs ?? record.durationMs) + gapMs);
    if (seg === this.segments[segmentIndex]) {
      // The estimate gives way to the real length. The word stays, so the time has to change.
      const atEnd = elapsedMs >= durationMs - 50;
      const ms = atEnd ? this.durationOf(segmentIndex) : this.wordToMs(segmentIndex, wordIndex);
      this.setPosition(segmentIndex, ms, wordIndex);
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
    if (!this.snapshot.isPlaying || Date.now() < this.blockedUntil) return;
    let ahead = -this.snapshot.elapsedMs;
    const limit = PREFETCH_AHEAD_MS * Math.max(1, this.opts.rate);
    for (let i = this.snapshot.segmentIndex; i < this.segments.length && ahead < limit; i++) {
      if (this.inFlight.size >= PREFETCH_CONCURRENCY) return;
      ahead += this.durationOf(i);
      const seg = this.segments[i];
      if (this.records.has(seg.id) || this.inFlight.has(i) || !this.canHaveAudio(seg)) continue;
      const records = this.records;
      void this.fetchAudio(i).then((failure) => {
        // After a failure, the next change of passage tries again.
        if (!failure && records === this.records) this.prefetch();
      });
    }
  }

  // ---- device voice --------------------------------------------------------------------------

  private startSpeech(index: number): void {
    this.mode = 'speech';
    if (!isAppleMobile()) {
      this.audio.loop = false;
      this.audio.pause();
    }
    this.update({ source: 'browser', isBuffering: false });
    if (!('speechSynthesis' in window)) {
      this.pause();
      this.update({ notice: 'This browser has no built-in voice.' });
      return;
    }
    const seg = this.segments[index];
    this.heardWord = Math.max(0, this.snapshot.wordIndex);
    this.chunks = chunkForSpeech(seg.spokenText, this.heardWord);
    this.chunkPos = 0;
    this.speakChunk();
    this.track();
  }

  /**
   * An iPhone on silent mutes the device voice, but not a page that is playing an audio file, even a silent one.
   * Starting to speak can stop the file, so this runs again for every sentence.
   */
  private soundOnSilent(): void {
    if (!isAppleMobile()) return;
    this.loopSilence();
    if (this.audio.paused) this.audio.play().catch(() => {});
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
    let startedAt = 0;
    let reportsWords = false;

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
      if (turn !== this.turn) return;
      this.chunkStartedAt = startedAt = performance.now();
      this.heardWord = chunk.firstWord;
      this.readSpeechPosition();
    };
    utt.onboundary = (e) => {
      if (turn !== this.turn || (e.name && e.name !== 'word')) return;
      this.hearsWords = reportsWords = true;
      this.chunkWord = Math.min(chunk.wordCount - 1, wordAt(chunk.text, e.charIndex));
      this.chunkStartedAt = performance.now();
      this.heardWord = chunk.firstWord + this.chunkWord;
      this.readSpeechPosition();
    };
    utt.onend = () => {
      if (turn === this.turn && startedAt) {
        this.hearsWords = reportsWords;
        this.speechRetries = 0;
        if (!document.hidden) this.learnPace(chunk, performance.now() - startedAt);
      }
      next();
    };
    utt.onerror = (e) => {
      if (turn !== this.turn || this.chunks[this.chunkPos] !== chunk) return;
      if (e.error === 'not-allowed') {
        this.pause();
        this.update({ notice: 'Tap play to start the voice.' });
        return;
      }
      // Going on to the next sentence would skip words that were never heard.
      const { segmentIndex, elapsedMs, wordIndex } = this.snapshot;
      if (this.speechRetries++ < 1) {
        this.start(segmentIndex, elapsedMs, wordIndex);
        return;
      }
      this.pause();
      this.update({ notice: 'The device voice stopped. Tap play to continue from here.' });
    };
    this.chunkWord = 0;
    this.chunkStartedAt = performance.now();
    this.soundOnSilent();
    window.speechSynthesis.speak(utt);
    window.setTimeout(() => {
      const { speaking, pending } = window.speechSynthesis;
      if (turn !== this.turn || this.chunks[this.chunkPos] !== chunk || startedAt || speaking || pending || document.hidden) return;
      // The browser ignored the sentence. The place must not move on through words that nobody hears.
      this.pause();
      this.setPosition(index, this.wordToMs(index, chunk.firstWord), chunk.firstWord);
      this.update({ notice: 'Tap play to start the voice.' });
    }, VOICE_TAKEN_MS);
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
    return chunk.wordCount * this.spokenMsPerWord();
  }

  /** How long the device voice needs for a word at the chosen speed */
  private spokenMsPerWord(): number {
    return (this.msPerWord(this.snapshot.segmentIndex) * devicePace) / this.opts.rate;
  }

  private learnPace(chunk: SpeechChunk, tookMs: number): void {
    if (chunk.wordCount < 5) return;
    const pace = (devicePace * tookMs) / this.chunkMs(chunk);
    devicePace = Math.min(3, Math.max(0.4, (devicePace + pace) / 2));
  }

  private stopSpeech(): void {
    window.clearTimeout(this.speechTimer);
    if (this.mode === 'speech' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  private readSpeechPosition(): void {
    const chunk = this.chunks[this.chunkPos];
    if (this.mode !== 'speech' || !chunk) return;
    const index = this.snapshot.segmentIndex;
    // A locked phone may have silenced the voice, so without news of it the place stays put.
    const now = document.hidden ? this.hiddenAt : performance.now();
    const within = Math.max(0, now - this.chunkStartedAt) / this.spokenMsPerWord();
    // Where the voice reports its words, the place never runs ahead of it.
    const guessed = this.chunkWord + (this.hearsWords ? Math.min(0.98, within) : within);
    const word = chunk.firstWord + Math.min(chunk.wordCount - 0.02, guessed);
    const whole = Math.floor(word);
    this.setPosition(index, this.wordToMs(index, whole, word - whole), whole);
  }

  private handleVisibility(): void {
    if (document.hidden) {
      this.wasHidden = true;
      this.hiddenAt = performance.now();
      this.readSpeechPosition();
      if (this.mode === 'speech') this.heardWord = Math.max(0, this.snapshot.wordIndex);
      return;
    }
    if (!this.snapshot.isPlaying) return;
    if (this.mode === 'part') this.handleTime();
    if (this.mode === 'speech' && this.hiddenAt) {
      // Phones silence the device voice while locked. Carry on from the last word it is known to have said.
      const chunk = this.chunks[this.chunkPos];
      const stalled =
        chunk && performance.now() - this.chunkStartedAt > this.chunkMs(chunk) + 1500;
      if (stalled || !window.speechSynthesis.speaking) {
        const index = this.snapshot.segmentIndex;
        this.start(index, this.wordToMs(index, this.heardWord), this.heardWord);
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
    return Math.max(1000, this.durationOf(index)) / Math.max(1, words);
  }

  /** A paper left at its very last word was heard to the end. */
  private placeToMs(index: number, word: number): number {
    const isEnd = index === this.segments.length - 1 && word > 0 && word === this.clampWord(index, Infinity);
    return isEnd ? this.durationOf(index) : this.wordToMs(index, word);
  }

  /** The time at which a word is said, or the given part of the way through it. */
  private wordToMs(index: number, word: number, part = 0): number {
    if (word <= 0 && !part) return 0;
    const seg = this.segments[index];
    const timing = seg && this.records.get(seg.id)?.wordTimings?.[word];
    if (timing) return timing.startMs + part * Math.max(0, timing.endMs - timing.startMs);
    // Land just inside the word, so converting back gives the same word.
    return (word + Math.max(0.01, part)) * this.msPerWord(index);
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

  private clampWord(index: number, word: number): number {
    return Math.max(0, Math.min(word, splitWords(this.segments[index]?.spokenText ?? '').length - 1));
  }

  /** `word` is given where it is known, because a time can only stand for it approximately. */
  private setPosition(index: number, ms: number, word?: number): void {
    const changed = index !== this.snapshot.segmentIndex;
    if (changed && this.snapshot.leftAt && index === this.snapshot.segmentIndex + 1) {
      this.passagesSinceJump += 1;
      if (this.passagesSinceJump >= STAYS_AFTER_PASSAGES) this.forgetJump();
    }
    this.update({
      segmentIndex: index,
      segmentId: this.segments[index]?.id ?? '',
      elapsedMs: ms,
      durationMs: this.durationOf(index),
      wordIndex: word ?? this.msToWord(index, ms),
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
