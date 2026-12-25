import { isHomeScreenApp } from '../homeScreen';
import type { LeftPlace, PagePlace, PaperAudioRecord, PaperSegment, ReadingPosition } from '../../types/paper';
import { nextWordAt, resolveActiveWordIndex } from '../speechTime';
import {
  base64ToBytes,
  DEFAULT_SILENCE,
  parseMp3,
  silenceLike,
  type Mp3Clip,
} from './mp3';
import { isAppleMobile } from './appleMobile';
import { cancelVoice, msSinceCancel } from './deviceVoice';
import { chunkForSpeech, fitTimings, splitWords, wordAt, type SpeechChunk } from './speechChunks';
import { withinSpeeds } from './speeds';

/** `temporary` means trying again soon may work, as with a lost signal or a busy server. */
export class AudioUnavailableError extends Error {
  constructor(
    message: string,
    readonly temporary: boolean
  ) {
    super(message);
  }
}

type VoiceSource = 'recorded' | 'browser';

export interface PlayerSnapshot {
  segmentIndex: number;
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
  /** The passage the reader has before them, while the voice's is out of view */
  inView: number | null;
  /** Where the reader was before a jump to a distant part of the paper, or how far they were on another device */
  leftAt: LeftPlace | null;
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
   * shown to the listener. `isAwaited`: the voice is silent until it arrives.
   */
  loadAudio: (index: number, isAwaited: boolean) => Promise<PaperAudioRecord>;
  onSegmentChange: (index: number) => void;
  /** The passage at a place on the page, if there is one */
  passageAt: (page: PagePlace) => number | null;
  /** The last passage was played to its end. Returns true when another paper starts right after it. */
  onFinish: () => boolean;
  /** How far ahead of the voice audio is made */
  aheadMs?: number;
}

/** What calls, voice notes and the chat need of a voice. A film's voice gives its places in the paper. */
export type Reading = Pick<PaperPlayer, 'getSnapshot' | 'subscribe' | 'play' | 'pause' | 'seekTo'>;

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
/**
 * A saved passage that is waited for has the connection to itself for this long at most, and only when it then plays
 * long enough for the next one to arrive meanwhile.
 */
const ALONE_MS = 5000;
const NEXT_ARRIVES_MS = 10_000;
const RETRY_AFTER_FAILURE_MS = 60_000;
const RETRY_EVERY_MS = 4000;
/** While the reader looks on, the device voice soon steps in. Behind a locked screen it can't, so there it's worth waiting. */
const MAX_TRIES = 3;
const MAX_TRIES_LOCKED = 30;
/** A studio voice that takes longer than this is not worth more silence */
const SLOW_AUDIO_MS = 20_000;
/** A request that got no answer by now never will */
const LOST_AUDIO_MS = 90_000;
/** Audio that is on the device starts well within this time. */
const STALL_MS = 3000;
/** Audio that stands still again sooner than this is not coming back. */
const TRY_AGAIN_EVERY_MS = 30_000;
const WATCH_EVERY_MS = 250;
/** The place is read again when the next word is due, and between these times apart */
const LOOK_AFTER_MS = { least: 8, most: 250 };
/** Long enough for a browser to take on a sentence, and too short for it to be done with one */
const VOICE_TAKEN_MS = 250;
/** A voice that has taken on a sentence starts it well within this time. */
const VOICE_STARTS_MS = 3000;
/** iPhones send no news of a sentence that follows a cancelled one at once (bugs.webkit.org/show_bug.cgi?id=238189). */
const AFTER_CANCEL_MS = 150;
/** The silent file starts within this time, or it is not waited for */
const SILENCE_STARTS_MS = 400;
/** How often a sentence is tried before the voice goes on with the one after it, and how often in a row before it gives up */
const TRIES_PER_SENTENCE = 2;
const MAX_VOICE_STALLS = 4;
/** After so many stalls in the middle of a sentence, the silent file is taken to be what cuts the voice off. */
const MAX_CUTS_WITH_SILENCE = 3;
/** How far a browser's audio time can be off from the time it was set to */
const ROUNDING_MS = 2;
/** Moving further than this in one step is a jump, and the reader is offered the way back. */
const JUMP_MS = 30_000;
/** After this much listening, the place of a jump is where the reader is, and no longer a stop on the way */
const LISTENED_MS = 10_000;
/** Listening on for this many passages means the reader meant to stay. */
const STAYS_AFTER_PASSAGES = 8;

/** How long the device voice takes for a word, compared to the estimate. Learned as it speaks. */
let devicePace = 1;

/** The device voice has answered on this page, so an iPhone lets it speak outside a tap as well. */
let voiceIsUnlocked = false;

/**
 * Until the device voice was used in a tap, iPhones ignore it without an error. It can be needed long after
 * the tap, when recorded audio turns out to be unavailable, so every tap that starts a paper uses it for a moment.
 * Call it in the tap itself: a moment later the page still counts as touched, but the voice is ignored.
 */
export function unlockVoice(): void {
  if (voiceIsUnlocked || !isAppleMobile() || !('speechSynthesis' in window)) return;
  if (navigator.userActivation && !navigator.userActivation.isActive) return;
  const nothing = new SpeechSynthesisUtterance('');
  nothing.onstart = nothing.onend = () => {
    voiceIsUnlocked = true;
  };
  window.speechSynthesis.speak(nothing);
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The longest that a voice can take from the start of a word to the next one. Numbers and formulas take long. */
function longestQuiet(words: string[]): number {
  const text = words.join('');
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return 2500 + letters * 100 + (text.length - letters) * 400;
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
 * What the paper's text and the Watch view need from a player. A saved video shows that view with a stand-in
 * (`FilmClock`), so anything they use must be listed here, and then the stand-in has to have it too.
 */
export type ShownPlayer = Pick<
  PaperPlayer,
  | 'dismissNotice'
  | 'durationOf'
  | 'getSnapshot'
  | 'getTimeline'
  | 'goBack'
  | 'lookAt'
  | 'playFrom'
  | 'rate'
  | 'seekToTimeline'
  | 'sees'
  | 'skipBy'
  | 'subscribe'
  | 'toggle'
>;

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
  private saved = new Set<string>();
  private clips = new Map<string, Mp3Clip | null>();
  private durations = new Map<string, number>();

  private part: Part | null = null;
  private mode: 'idle' | 'part' | 'waiting' | 'speech' | 'handover' = 'idle';
  /** Raised on every start, stop or seek, so late callbacks can tell they are out of date */
  private turn = 0;
  private blockedUntil = 0;
  /** The turn in which the passage that is waited for has the connection to itself */
  private aloneTurn = 0;
  private inFlight = new Map<number, Promise<AudioUnavailableError | null>>();
  private lookTimer = 0;

  private chunks: SpeechChunk[] = [];
  private chunkPos = 0;
  private chunkStartedAt = 0;
  private chunkWord = 0;
  /** This voice says when each word starts, so there is no need to guess */
  private hearsWords = false;
  /** The last word the device voice is known to have reached */
  private heardWord = 0;
  private speechRetries = 0;
  /** The sentence at the voice now. Browsers can drop one that nobody holds on to, and then never report its end. */
  private saying: { utterance: SpeechSynthesisUtterance; startedAt: number; reportsWords: boolean } | null = null;
  /** The last sign of life from the sound: a word, a start, or audio time that moved on */
  private lastSign = 0;
  private lastTime = -1;
  /** Stalls of the device voice since it last finished a sentence, and where the first of them was */
  private stalls = 0;
  private stalledAt: { index: number; word: number } | null = null;
  /** How often the voice was cut off within a sentence while the silent file played, since the tap on play */
  private cutsWithSilence = 0;
  private watchTimer = 0;
  private hiddenAt = 0;
  /** The page was out of sight since the audio element last got a file */
  private wasHidden = false;
  /** When the element was given its file again because the sound stood still */
  private triedAgainAt = -Infinity;
  /** Where a file that is still loading must start, in seconds */
  private landing: number | null = null;
  private passagesSinceJump = 0;
  /** Where on the timeline the last jump ended. A place that was open before is one the reader already knows. */
  private landedMs = -Infinity;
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
      // Before the first word nothing is marked
      wordIndex: segmentIndex === 0 && word === 0 ? -1 : word,
      elapsedMs: this.placeToMs(segmentIndex, word),
      durationMs: this.durationOf(segmentIndex),
      isPlaying: false,
      isBuffering: false,
      source: opts.recorded ? 'recorded' : 'browser',
      notice: null,
      page: opts.start.page ?? null,
      inView: null,
      leftAt: null,
    };
    this.snapshot.leftAt = this.ifFar(opts.start.leftAt);
    audio.defaultPlaybackRate = opts.rate;
    audio.playbackRate = opts.rate;
    this.on(audio, 'timeupdate', () => this.handleTime());
    this.on(audio, 'ended', () => this.handleEnded());
    this.on(audio, 'pause', () => this.handleOutsidePause());
    this.on(audio, 'error', () => this.handleAudioError());
    this.on(audio, 'loadedmetadata', () => this.handleLoaded());
    this.on(document, 'visibilitychange', () => this.handleVisibility());
    this.on(window, 'pagehide', () => this.readSpeechPosition());
    this.on(window, 'online', () => this.handleSignal());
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

  /** Whether all was heard, up to the last word. Pressing play then starts over. */
  isFinished(): boolean {
    const { segmentIndex, elapsedMs, durationMs } = this.snapshot;
    return segmentIndex === this.segments.length - 1 && elapsedMs >= durationMs - 50;
  }

  // ---- control -------------------------------------------------------------------------------

  play = (): void => {
    if (this.snapshot.isPlaying) return;
    this.startAtPage();
    const { segmentIndex, elapsedMs, wordIndex } = this.snapshot;
    this.blockedUntil = 0;
    this.speechRetries = 0;
    this.stalls = 0;
    this.cutsWithSilence = 0;
    this.triedAgainAt = -Infinity;
    const finished = this.isFinished();
    this.update({ isPlaying: true, notice: null });
    unlockVoice();
    if (finished) this.start(0, 0);
    else if (this.mode === 'part' && this.part && !this.audio.error && !this.mustReload()) this.startElement();
    else this.start(segmentIndex, elapsedMs, wordIndex);
  };

  /** Someone who has only been reading by eye so far wants to listen from there, not from the title. */
  private startAtPage(): void {
    const { segmentIndex, wordIndex, page } = this.snapshot;
    if (!page || segmentIndex > 0 || wordIndex > 0) return;
    const index = this.opts.passageAt(page);
    if (!index) return;
    this.moveTo(this.clampIndex(index), 0, 0);
    this.offerPlace({ segmentIndex: 0, word: 0 });
  }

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

  /** Goes to a place kept earlier or on another device. The only way back offered is the one that came with it. */
  goTo = (place: Pick<ReadingPosition, 'segmentIndex' | 'word' | 'page' | 'leftAt'>): void => {
    const i = this.clampIndex(place.segmentIndex);
    const word = i === place.segmentIndex ? this.clampWord(i, place.word) : 0;
    this.moveTo(i, this.placeToMs(i, word), word);
    this.passagesSinceJump = 0;
    this.landedMs = -Infinity;
    this.update({ page: place.page ?? null, leftAt: this.ifFar(place.leftAt) });
  };

  /** Offers a place the reader can go to, while they stay where they are. */
  offerPlace = (place: LeftPlace): void => {
    const leftAt = this.ifFar(place);
    if (!leftAt) return;
    this.passagesSinceJump = 0;
    this.update({ leftAt });
  };

  /** Returns to where the reader was before a jump. */
  goBack = (): void => {
    const { leftAt } = this.snapshot;
    if (leftAt) this.goTo({ segmentIndex: leftAt.segmentIndex, word: leftAt.word });
  };

  forgetJump = (): void => this.update({ leftAt: null });

  /** The reader scrolled to another part of the page, or is back with the voice (null). */
  lookAt = (page: PagePlace | null): void => this.update({ page });

  /** What the page shows while the voice's passage is out of view, or null when that is in view. */
  sees = (page: PagePlace | null): void => {
    const inView = page && (this.opts.passageAt(page));
    if (inView !== this.snapshot.inView) this.update({ inView });
  };

  /**
   * Keeps the place that a jump leaves. Of several jumps in a row it is the first one's, since the others only
   * passed through, unless the reader has listened for a while in between.
   */
  private rememberJump(index: number, ms: number): void {
    const { segmentIndex, elapsedMs, wordIndex, leftAt } = this.snapshot;
    const here = { segmentIndex, word: Math.max(0, wordIndex) };
    const isStart = (place: LeftPlace) => place.segmentIndex === 0 && place.word === 0;
    const isJump = !isStart(here) && this.isFar(here, index, ms);
    const hasListened = this.timeAt(segmentIndex, elapsedMs) - this.landedMs >= LISTENED_MS;
    if (isJump) this.landedMs = this.timeAt(index, ms);
    if (leftAt) this.passagesSinceJump = 0;
    if (leftAt && !(isJump && (hasListened || isStart(leftAt)))) {
      if (!this.isFar(leftAt, index, ms)) this.forgetJump();
      return;
    }
    if (!isJump) return;
    this.passagesSinceJump = 0;
    this.update({ leftAt: here });
  }

  private isFar(from: LeftPlace, index: number, ms: number): boolean {
    const fromMs = this.timeAt(from.segmentIndex, this.wordToMs(from.segmentIndex, from.word));
    return Math.abs(from.segmentIndex - index) > 1 && Math.abs(fromMs - this.timeAt(index, ms)) > JUMP_MS;
  }

  /** A place to go back to is worth offering only when it is far from here. */
  private ifFar(place: LeftPlace | null | undefined): LeftPlace | null {
    const { segmentIndex, elapsedMs } = this.snapshot;
    return place && place.segmentIndex < this.segments.length && this.isFar(place, segmentIndex, elapsedMs) ? place : null;
  }

  private timeAt(index: number, ms: number): number {
    let at = ms;
    for (let i = 0; i < index; i++) at += this.durationOf(i);
    return at;
  }

  /** Moves through the paper by time, crossing passages when needed. */
  skipBy = (deltaMs: number): void => this.seekToTimeline(this.getTimeline().currentMs + deltaMs);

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
    this.look();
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
    this.saved = new Set();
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
    window.clearInterval(this.watchTimer);
    window.clearTimeout(this.lookTimer);
    this.detach.forEach((fn) => fn());
    if (!handingOver) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    if (this.part) URL.revokeObjectURL(this.part.url);
    // A passage still on its way is saved with its paper, but must not have this player order the one after it:
    // that would be a passage of the paper that is open now.
    this.records = new Map();
    this.clips = new Map();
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
    // One that is still to be made mostly waits for the voice, not for the connection.
    if (this.saved.has(seg.id) && (this.durationOf(index) - ms) / this.opts.rate > NEXT_ARRIVES_MS) {
      this.aloneTurn = turn;
      void wait(ALONE_MS).then(() => this.endAlone(turn));
    }
    void this.waitForAudio(index, turn);
    this.prefetch();
  }

  /** Saved audio can be played even when no more can be made. */
  private canHaveAudio(segment: PaperSegment): boolean {
    return this.opts.recorded || this.saved.has(segment.id);
  }

  /** Lets the passages after this one download too */
  private endAlone(turn: number): void {
    if (this.aloneTurn !== turn) return;
    this.aloneTurn = 0;
    if (turn === this.turn) this.prefetch();
  }

  private async waitForAudio(index: number, turn: number): Promise<void> {
    for (let tries = 1; ; tries++) {
      const audio = this.fetchAudio(index, true);
      let failure = await Promise.race([audio, wait(SLOW_AUDIO_MS).then(() => 'slow' as const)]);
      if (turn !== this.turn) return;
      if (failure === 'slow') {
        // Asking again would cost credit, so the same request goes on and serves the passage later.
        failure = document.hidden ? await audio : new AudioUnavailableError('The studio voice is taking too long.', false);
        if (turn !== this.turn) return;
      }
      if (!failure) {
        this.aloneTurn = 0;
        this.update({ notice: null });
        // The real length is known now, and addRecord has moved the place to the same word in it.
        this.playPart(index, this.snapshot.elapsedMs);
        return;
      }
      if (!failure.temporary || tries >= (document.hidden ? MAX_TRIES_LOCKED : MAX_TRIES)) {
        this.endAlone(turn);
        this.blockedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
        this.update({ notice: `${failure.message} The device voice is reading instead.` });
        this.startSpeech(index);
        return;
      }
      this.update({ notice: `${failure.message} Trying again…` });
      await wait(RETRY_EVERY_MS);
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
    this.look();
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
    if (this.opts.onFinish()) {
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
    if (hasSound) {
      // The clip is the same sound, and a third smaller
      const audioBase64 = clip ? '' : record.audioBase64;
      this.records.set(record.segmentId, { ...record, audioBase64, wordTimings: fitTimings(seg.spokenText, record.wordTimings) });
      this.clips.set(record.segmentId, clip);
    } else {
      this.saved.add(record.segmentId);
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
  private fetchAudio(index: number, isAwaited = false): Promise<AudioUnavailableError | null> {
    const pending = this.inFlight.get(index);
    if (pending) return pending;
    const { records, inFlight } = this;
    // One that comes after it was given up for lost is still added.
    const audio = this.opts.loadAudio(index, isAwaited).then((rec) => {
      // The voice may have been changed while this was being made.
      if (records === this.records) this.addRecord(rec);
      return null;
    });
    let timer = 0;
    const lost = new Promise<never>((_, giveUp) => {
      timer = window.setTimeout(() => giveUp(new AudioUnavailableError('The studio voice does not answer.', true)), LOST_AUDIO_MS);
    });
    const task = Promise.race([audio, lost])
      .catch((err: unknown) =>
        err instanceof AudioUnavailableError
          ? err
          : new AudioUnavailableError('The audio could not be loaded.', true)
      )
      .finally(() => {
        // The timer would hold on to this player and all its sound
        window.clearTimeout(timer);
        inFlight.delete(index);
      });
    inFlight.set(index, task);
    return task;
  }

  /** The studio voice was given up for a while. With the signal back it reads again from the next passage. */
  private handleSignal(): void {
    if (Date.now() >= this.blockedUntil) return;
    this.blockedUntil = 0;
    this.update({ notice: null });
    this.prefetch();
  }

  /** Has the passage at the voice's place ready before play is pressed. */
  prepare = (): void => {
    const { segmentIndex } = this.snapshot;
    const seg = this.segments[segmentIndex];
    if (seg && this.canHaveAudio(seg) && !this.records.has(seg.id) && Date.now() >= this.blockedUntil) void this.fetchAudio(segmentIndex);
  };

  /** Prepares the next few minutes, so a weak signal does not interrupt listening. */
  private prefetch(): void {
    if (!this.snapshot.isPlaying || Date.now() < this.blockedUntil || this.aloneTurn === this.turn) return;
    let ahead = -this.snapshot.elapsedMs;
    const limit = (this.opts.aheadMs ?? PREFETCH_AHEAD_MS) * Math.max(1, this.opts.rate);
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
   * Starting to speak can stop the file, so this runs again for every sentence. Resolves when the file plays.
   */
  private soundOnSilent(): Promise<void> | null {
    if (!isAppleMobile() || this.cutsWithSilence >= MAX_CUTS_WITH_SILENCE) return null;
    this.loopSilence();
    return this.audio.paused ? this.audio.play().catch(() => {}) : null;
  }

  /**
   * What the voice has to wait for before a sentence, or null when it can speak at once. An audio file that starts
   * while the voice speaks can cut it off on an iPhone, so the silence comes first and the voice after it.
   */
  private voiceIsClear(): Promise<unknown> | null {
    const { speaking, pending } = window.speechSynthesis;
    // Behind a sentence that is stuck, no other is ever said.
    if (speaking || pending) cancelVoice();
    const rest = AFTER_CANCEL_MS - msSinceCancel();
    const silence = this.soundOnSilent();
    if (rest <= 0 && !silence) return null;
    return Promise.all([wait(Math.max(0, rest)), silence && Promise.race([silence, wait(SILENCE_STARTS_MS)])]);
  }

  private speakChunk(): void {
    const { turn } = this;
    // Nothing to say, and some voices never come back from it
    while (this.chunks[this.chunkPos] && !/[\p{L}\p{N}]/u.test(this.chunks[this.chunkPos].text)) this.chunkPos += 1;
    const chunk = this.chunks[this.chunkPos];
    if (!chunk) {
      this.advance(this.snapshot.segmentIndex);
      return;
    }
    this.saying = null;
    this.chunkWord = 0;
    this.heardWord = chunk.firstWord;
    const clear = this.voiceIsClear();
    if (!clear) this.say(chunk);
    else {
      void clear.then(() => {
        if (turn === this.turn && this.chunks[this.chunkPos] === chunk) this.say(chunk);
      });
    }
  }

  private say(chunk: SpeechChunk): void {
    const { turn } = this;
    const utt = new SpeechSynthesisUtterance(chunk.text);
    const saying = { utterance: utt, startedAt: 0, reportsWords: false };
    const isOver = () => turn !== this.turn || this.saying !== saying;
    utt.lang = 'en-US';
    utt.rate = withinSpeeds(this.opts.rate);
    const voices = window.speechSynthesis.getVoices();
    const voice =
      voices.find(
        (v) => /^en[-_](US|GB)/i.test(v.lang) && /natural|samantha|daniel|google/i.test(v.name)
      ) || voices.find((v) => v.lang.startsWith('en'));
    if (voice) utt.voice = voice;
    utt.onstart = () => {
      voiceIsUnlocked = true;
      if (isOver()) return;
      this.lastSign = this.chunkStartedAt = saying.startedAt = performance.now();
      this.readSpeechPosition();
    };
    utt.onboundary = (e) => {
      if (isOver() || (e.name && e.name !== 'word')) return;
      saying.startedAt ||= performance.now();
      this.hearsWords = saying.reportsWords = true;
      this.chunkWord = Math.min(chunk.wordCount - 1, wordAt(chunk.text, e.charIndex));
      this.lastSign = this.chunkStartedAt = performance.now();
      this.heardWord = chunk.firstWord + this.chunkWord;
      this.readSpeechPosition();
    };
    utt.onend = () => {
      if (!isOver()) this.handleSaid(chunk);
    };
    utt.onerror = (e) => {
      if (isOver()) return;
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
    this.saying = saying;
    this.lastSign = this.chunkStartedAt = performance.now();
    window.speechSynthesis.speak(utt);
  }

  /** The voice says it is done with a sentence. An iPhone also says so when something cut it off. */
  private handleSaid(chunk: SpeechChunk): void {
    const { saying } = this;
    if (!saying) return;
    const tookMs = performance.now() - saying.startedAt;
    // A heading of one word is at its last word from the start
    const isShort = this.chunkWord < Math.min(chunk.wordCount / 2, chunk.wordCount - 1);
    const wasCut = !saying.startedAt || (saying.reportsWords && isShort && tookMs < this.chunkMs(chunk) / 2);
    if (wasCut && !document.hidden) {
      this.handleVoiceStall();
      return;
    }
    this.hearsWords = saying.reportsWords;
    this.speechRetries = 0;
    this.stalls = 0;
    if (!document.hidden) this.learnPace(chunk, tookMs);
    this.nextChunk();
  }

  private nextChunk(): void {
    this.chunkPos += 1;
    this.speakChunk();
  }

  // ---- sound that stops without a word -------------------------------------------------------

  /** Phones can stop the voice or an audio file without telling the page. Runs all the time while playing. */
  private watch(): void {
    window.clearInterval(this.watchTimer);
    this.lastSign = performance.now();
    this.lastTime = -1;
    this.watchTimer = window.setInterval(() => {
      if (!this.snapshot.isPlaying) window.clearInterval(this.watchTimer);
      // While locked, timers run late and the voice is silent anyway. handleVisibility looks after the return.
      else if (document.hidden) this.lastSign = performance.now();
      else if (this.mode === 'part') this.checkAudio();
      else if (this.mode === 'speech') this.checkVoice();
    }, WATCH_EVERY_MS);
  }

  /** The other face of the bug in `mustReload`: the element says that it plays, but its time stands still. */
  private checkAudio(): void {
    const { currentTime, seeking } = this.audio;
    const now = performance.now();
    if (seeking || currentTime !== this.lastTime) {
      this.lastTime = currentTime;
      this.lastSign = now;
      return;
    }
    if (now - this.lastSign < STALL_MS) return;
    const { segmentIndex, elapsedMs, wordIndex } = this.snapshot;
    if (now - this.triedAgainAt > TRY_AGAIN_EVERY_MS) {
      this.triedAgainAt = now;
      this.start(segmentIndex, elapsedMs, wordIndex);
      return;
    }
    this.pause();
    this.mode = 'idle';
    this.update({
      notice: isHomeScreenApp
        ? 'Your phone isn’t letting the sound through. Close Smart Paper completely and open it again. Your spot is kept.'
        : 'The sound stopped. Tap play to go on from here.',
    });
  }

  private checkVoice(): void {
    const { saying } = this;
    const chunk = this.chunks[this.chunkPos];
    if (!saying || !chunk) return;
    const { speaking, pending } = window.speechSynthesis;
    const now = performance.now();
    const quiet = now - this.lastSign;
    if (!saying.startedAt) {
      if (quiet > (speaking || pending ? VOICE_STARTS_MS : VOICE_TAKEN_MS)) this.handleVoiceStall();
      return;
    }
    if (!speaking && !pending) {
      // Done, but the end was not reported
      if (quiet > VOICE_TAKEN_MS * 2) this.handleSaid(chunk);
      return;
    }
    if (saying.reportsWords || this.hearsWords) {
      const words = splitWords(chunk.text).slice(this.chunkWord, this.chunkWord + 2);
      if (quiet > longestQuiet(words)) this.handleVoiceStall();
    } else if (now - saying.startedAt > this.chunkMs(chunk) * 1.6 + 6000) {
      // This voice gives no news of its words. It had more than enough time for all of them.
      this.nextChunk();
    }
  }

  /** The voice fell silent. It starts again at the word it had reached, and leaves out only what it can't get past. */
  private handleVoiceStall(): void {
    const index = this.snapshot.segmentIndex;
    const wasHeard = Boolean(this.saying?.startedAt);
    const word = this.heardWord;
    if (this.stalls === 0) this.stalledAt = { index, word };
    this.stalls += 1;
    let notice: string | null = null;
    if (wasHeard && isAppleMobile() && ++this.cutsWithSilence === MAX_CUTS_WITH_SILENCE) {
      this.audio.pause();
      notice = 'Your phone keeps cutting off the voice. If it goes quiet now, turn silent mode off.';
    }
    if (this.stalls >= MAX_VOICE_STALLS) {
      const at = this.stalledAt ?? { index, word };
      this.pause();
      this.setPosition(at.index, this.wordToMs(at.index, at.word), at.word);
      this.update({ notice: wasHeard ? 'The device voice stopped. Tap play to continue from here.' : 'Tap play to start the voice.' });
      return;
    }
    if (this.stalls <= TRIES_PER_SENTENCE) this.start(index, this.wordToMs(index, word), word);
    else this.nextChunk();
    if (notice) this.update({ notice });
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
    this.saying = null;
    if (this.mode === 'speech') cancelVoice();
  }

  private readSpeechPosition(): void {
    const chunk = this.chunks[this.chunkPos];
    if (this.mode !== 'speech' || !chunk) return;
    const index = this.snapshot.segmentIndex;
    // A locked phone may have silenced the voice, so without news of it the place stays put.
    const now = document.hidden ? this.hiddenAt : performance.now();
    const within = this.saying?.startedAt ? Math.max(0, now - this.chunkStartedAt) / this.spokenMsPerWord() : 0;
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
    this.look();
  }

  // ---- position ------------------------------------------------------------------------------

  private track(): void {
    this.lookAtNextWord();
    this.watch();
  }

  /**
   * Reads the place again at the moment the next word starts. In between nothing changes that can be seen, and
   * looking at every frame kept phones warm. When the page is hidden, `timeupdate` does the work.
   */
  private lookAtNextWord(): void {
    window.clearTimeout(this.lookTimer);
    if (!this.snapshot.isPlaying || document.hidden) return;
    const { least, most } = LOOK_AFTER_MS;
    this.lookTimer = window.setTimeout(this.look, Math.min(most, Math.max(least, this.msToNextWord())));
  }

  /** Reads the place now. Where it may be from a while ago, the next word can't be timed by it. */
  private look = (): void => {
    window.clearTimeout(this.lookTimer);
    if (!this.snapshot.isPlaying || document.hidden) return;
    // Goes on looking also when there is no place to read yet
    this.lookTimer = window.setTimeout(this.look, LOOK_AFTER_MS.most);
    if (this.mode === 'part') this.handleTime();
    else if (this.mode === 'speech') this.readSpeechPosition();
  };

  /** How long it takes until the next word or passage starts, or Infinity when only the voice can tell */
  private msToNextWord(): number {
    const { segmentIndex, wordIndex, elapsedMs, durationMs } = this.snapshot;
    const segment = this.segments[segmentIndex];
    if (this.mode === 'part' && segment) {
      const next = nextWordAt(segment.spokenText, wordIndex, durationMs, this.records.get(segment.id)?.wordTimings);
      // A file can be a little longer than it was said to be
      const end = durationMs > elapsedMs ? durationMs : Infinity;
      return (Math.min(next, end) - elapsedMs) / this.opts.rate;
    }
    const chunk = this.chunks[this.chunkPos];
    const isLast = !chunk || wordIndex >= chunk.firstWord + chunk.wordCount - 1;
    if (this.mode !== 'speech' || this.hearsWords || isLast || !this.saying?.startedAt) return Infinity;
    // Counted from the word that shows, so one that came due just now is late and not skipped
    const dueAt = this.chunkStartedAt + (wordIndex + 1 - chunk.firstWord - this.chunkWord) * this.spokenMsPerWord();
    return dueAt - performance.now();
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
    // With the phone in a pocket the offer hasn't been seen yet
    if (changed && this.snapshot.leftAt && index === this.snapshot.segmentIndex + 1 && !document.hidden) {
      this.passagesSinceJump += 1;
      if (this.passagesSinceJump >= STAYS_AFTER_PASSAGES) this.forgetJump();
    }
    this.update({
      segmentIndex: index,
      elapsedMs: ms,
      durationMs: this.durationOf(index),
      wordIndex: word ?? this.msToWord(index, ms),
    });
    this.lookAtNextWord();
    if (changed) this.opts.onSegmentChange(index);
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
