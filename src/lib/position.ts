/**
 * Where the reader is in a paper, down to the word, and the rules that keep that place safe.
 *
 * The place is written to this device about once a second, so nothing is lost when a phone closes the
 * page without warning or has no signal. It goes to the library on every pause, when the page is left,
 * and now and then while playing. Between two copies, the one that was written last counts.
 */

import type { LeftPlace, PagePlace, PaperDocument, ReadingPosition } from '../types/paper';
import { editionOf } from './again/version.ts';
import { dropKept, readKept, writeKept } from './kept.ts';

const KEY_PREFIX = 'smart_paper_position_';
const DEVICE_EVERY_MS = 1000;
const LIBRARY_EVERY_MS = 20_000;
const LIBRARY_AFTER_MOVE_MS = 1500;
/** A pause of this length ends what the reader was doing. What they do next is something new. */
const NEW_START_AFTER_MS = 5000;
/** Starting to play this recently doesn't count as having moved on from an older place. */
const JUST_STARTED_MS = 15_000;

/** Passages between two places before losing one of them matters */
const FAR = 2;
const isFar = (a: { segmentIndex: number }, b: { segmentIndex: number }) => Math.abs(a.segmentIndex - b.segmentIndex) >= FAR;

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

function readLeftPlace(value: unknown): LeftPlace | null {
  const p = value as Partial<LeftPlace> | null;
  if (!p || typeof p !== 'object' || !isCount(p.segmentIndex) || !isCount(p.word)) return null;
  return { segmentIndex: p.segmentIndex, word: p.word, ...(p.elsewhere === true ? { elsewhere: true } : {}) };
}

export function readPosition(value: unknown): ReadingPosition | null {
  const p = value as Partial<ReadingPosition> | null;
  if (!p || typeof p !== 'object' || !isCount(p.segmentIndex) || !isCount(p.word) || !isCount(p.at)) return null;
  const page = p.page;
  const isPage = page && typeof page.block === 'string' && Number.isFinite(page.offset);
  const sheet = isPage && Array.isArray(page.sheet) && page.sheet.length === 3 && page.sheet.every(Number.isFinite) ? page.sheet : undefined;
  const leftAt = readLeftPlace(p.leftAt);
  return {
    segmentIndex: p.segmentIndex,
    word: p.word,
    at: p.at,
    ...(isPage ? { page: { block: page.block, offset: page.offset, ...(sheet && { sheet }) } } : {}),
    ...(leftAt ? { leftAt } : {}),
    ...(isCount(p.edition) && p.edition > 1 ? { edition: p.edition } : {}),
  };
}

/** This device's own copy, and whether the library may be without it. */
export function deviceCopy(paperId: string): { position: ReadingPosition; unsent: boolean } | null {
  const value = readKept<{ unsent?: unknown } | null>(KEY_PREFIX + paperId, null);
  const position = readPosition(value);
  return position && { position, unsent: value?.unsent === true };
}

export function devicePosition(paperId: string): ReadingPosition | null {
  return deviceCopy(paperId)?.position ?? null;
}

/** `unsent` marks a place that the library may not have yet. */
export function keepOnDevice(paperId: string, position: ReadingPosition, unsent = false): void {
  writeKept(KEY_PREFIX + paperId, unsent ? { ...position, unsent } : position);
}

/** The library has the place that was written at `at` here, and gave it the time `storedAt`. */
export function markSent(paperId: string, at: number, storedAt = at): void {
  const here = deviceCopy(paperId);
  if (here?.position.at === at) keepOnDevice(paperId, { ...here.position, at: storedAt });
}

export function forgetOnDevice(paperId: string): void {
  dropKept(KEY_PREFIX + paperId);
}

/** Calls back with the place that another tab of this browser keeps for the paper. */
export function onOtherTab(paperId: string, onChange: (value: unknown) => void): () => void {
  const listen = (e: StorageEvent) => {
    if (e.key !== KEY_PREFIX + paperId || !e.newValue) return;
    try {
      onChange(JSON.parse(e.newValue));
    } catch {
      // Not written by this app
    }
  };
  window.addEventListener('storage', listen);
  return () => window.removeEventListener('storage', listen);
}

const placeOf = ({ segmentIndex, word }: LeftPlace): LeftPlace => ({ segmentIndex, word });

/** The paper's place as far as this device knows, from the library or from its own copy. */
export function latestPosition(paper: PaperDocument): ReadingPosition {
  const inLibrary = readPosition(paper.position) ?? {
    segmentIndex: paper.progressSegmentIndex || 0,
    word: 0,
    at: 0,
    ...(paper.edition ? { edition: paper.edition } : {}),
  };
  const here = deviceCopy(paper.id);
  // A place in the text from before the paper was read again. The library finds it in the new one (`sendUnsavedPositions`).
  if (!here || editionOf(here.position) !== editionOf(paper)) return inLibrary;
  if (here.position.at > inLibrary.at) return here.position;
  // Read on here without a signal, and then on another device that couldn't know
  if (here.unsent && isFar(here.position, inLibrary)) return { ...inLibrary, leftAt: placeOf(here.position) };
  return inLibrary;
}

/** The paper with its latest place filled in, so that every page shows the same one. */
export function withLatestPosition(paper: PaperDocument): PaperDocument {
  const position = latestPosition(paper);
  if (position.at === 0) return paper;
  // The same object for the same place, so that only what changed is drawn again
  if (paper.progressSegmentIndex === position.segmentIndex && JSON.stringify(position) === JSON.stringify(paper.position)) return paper;
  return { ...paper, position, progressSegmentIndex: position.segmentIndex };
}

interface SpotKeeperOptions {
  /** The place the paper was opened at. It is not written again until the reader moves. */
  opened: ReadingPosition;
  /** The library doesn't have that place yet */
  isUnsent?: boolean;
  toDevice: (position: ReadingPosition) => void;
  toLibrary: (position: ReadingPosition) => void;
  /** The reader was further on, or further back, on another device. They stay here, and can still go there. */
  onElsewhere?: (place: LeftPlace) => void;
  now?: () => number;
}

/** Follows the reader through one open paper and decides when their place is written, and where. */
export class SpotKeeper {
  private position: ReadingPosition;
  private openedAt: number;
  /** When the reader last began to move: to play, to jump or to scroll */
  private startedAt = 0;
  private lastMoveAt = 0;
  /** They began with a jump, so this is where they want to be */
  private choseThis = false;
  /** The last place that the library is known to have, if any */
  private saved: ReadingPosition | null;
  /** The times of the places written here, to know them when they come back from the library */
  private written = new Set<number>();
  /** Later places must carry a later time than any copy seen, even if the clocks disagree */
  private newestSeen = 0;
  private deviceAt = 0;
  private libraryAt = 0;
  private deviceBehind = false;
  private libraryBehind = false;
  private wasPlaying = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private now: () => number;

  private opts: SpotKeeperOptions;

  constructor(opts: SpotKeeperOptions) {
    this.opts = opts;
    this.position = opts.opened;
    this.openedAt = opts.opened.at;
    this.saved = opts.isUnsent ? null : opts.opened;
    this.now = opts.now ?? Date.now;
    this.libraryAt = this.now();
  }

  get current(): ReadingPosition {
    return this.position;
  }

  /** Call on every change of the player. Nothing is written unless the word or the playing changed. */
  follow(segmentIndex: number, word: number, isPlaying: boolean): void {
    const stopped = this.wasPlaying && !isPlaying;
    if (isPlaying && !this.wasPlaying) this.beginAnew();
    this.wasPlaying = isPlaying;
    const spoken = Math.max(0, word);
    if (segmentIndex !== this.position.segmentIndex || spoken !== this.position.word) {
      this.change({ segmentIndex, word: spoken });
    }
    if (stopped) this.write();
    else this.writeWhenDue(isPlaying);
  }

  /** The reader scrolled away from the voice to `page`, or came back to it (null). */
  lookAt(page: PagePlace | null): void {
    const old = this.position.page;
    const isSame = page && old?.block === page.block && Math.abs(old.offset - page.offset) < 0.001 && String(old.sheet) === String(page.sheet);
    if (page ? isSame : !old) return;
    this.change({ page: page ?? undefined });
    this.writeWhenDue(this.wasPlaying);
  }

  /** The place that the reader can go back to changed, or they no longer need it (null). */
  leave(leftAt: LeftPlace | null): void {
    const old = this.position.leftAt;
    if (old?.segmentIndex === leftAt?.segmentIndex && old?.word === leftAt?.word) return;
    this.change({ leftAt: leftAt ?? undefined });
    this.writeWhenDue(this.wasPlaying);
  }

  /** The library has the place that was written here at `at`, and gave it the time `storedAt`. */
  wasSaved(at: number, storedAt = at): void {
    this.written.add(storedAt);
    if (at !== this.position.at) return;
    this.saved = this.position = { ...this.position, at: storedAt };
  }

  /** Writes whatever has not been written yet. Call it when the page may be about to go away. */
  write(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = this.now();
    if (this.deviceBehind) this.writeToDevice(now);
    if (this.libraryBehind) {
      this.libraryBehind = false;
      this.libraryAt = now;
      this.written.add(this.position.at);
      this.opts.toLibrary(this.position);
    }
  }

  /**
   * A place that arrived from the library or another tab. Returns true when it was written on another
   * device after the reader was last here, which means the paper should move there. When the reader has
   * read on here in the meantime they stay, and `onElsewhere` gets the other place.
   */
  offer(theirs: ReadingPosition): boolean {
    if (theirs.at <= Math.max(this.openedAt, this.newestSeen) || this.written.has(theirs.at)) return false;
    this.newestSeen = theirs.at;
    const { position, startedAt } = this;
    const afterUs = theirs.at > position.at;
    // Play is often pressed before a newer place could arrive
    const justStarted = !startedAt || this.now() - startedAt < JUST_STARTED_MS;
    const moves = afterUs ? !this.wasPlaying || justStarted : theirs.at < startedAt && justStarted && !this.choseThis;
    if (!moves) {
      this.opts.onElsewhere?.({ ...placeOf(theirs), elsewhere: true });
      return false;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    // What was read here without a signal is in no library, so the reader keeps a way back to it
    const isLost = (!this.saved || isFar(position, this.saved)) && isFar(position, theirs);
    // While playing on from the new place, everything from here is newer than both copies.
    const at = Math.max(theirs.at, position.at) + (isLost ? 1 : 0);
    this.position = { ...theirs, at, ...(isLost ? { leftAt: placeOf(position) } : {}) };
    this.saved = theirs;
    this.openedAt = at;
    this.startedAt = 0;
    this.libraryBehind = !afterUs || isLost;
    this.deviceBehind = true;
    this.write();
    return true;
  }

  private beginAnew(): void {
    if (this.now() - this.lastMoveAt > NEW_START_AFTER_MS) this.startedAt = 0;
  }

  private change(patch: Partial<ReadingPosition>): void {
    const at = Math.max(this.now(), this.position.at + 1, this.newestSeen + 1);
    if (!this.wasPlaying) this.beginAnew();
    if (!this.startedAt) {
      this.startedAt = at;
      this.choseThis = !this.wasPlaying && 'segmentIndex' in patch;
    }
    this.lastMoveAt = this.now();
    this.position = { ...this.position, ...patch, at };
    if (!this.position.page) delete this.position.page;
    if (!this.position.leftAt) delete this.position.leftAt;
    this.deviceBehind = true;
    this.libraryBehind = true;
  }

  private writeToDevice(now: number): void {
    this.deviceBehind = false;
    this.deviceAt = now;
    this.written.add(this.position.at);
    this.opts.toDevice(this.position);
  }

  private writeWhenDue(isPlaying: boolean): void {
    const now = this.now();
    if (this.deviceBehind && (!isPlaying || now - this.deviceAt >= DEVICE_EVERY_MS)) this.writeToDevice(now);
    if (!this.libraryBehind) return;
    if (isPlaying) {
      if (now - this.libraryAt >= LIBRARY_EVERY_MS) this.write();
      return;
    }
    // Several quick moves while paused, such as dragging along the timeline, are written once.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.write(), LIBRARY_AFTER_MOVE_MS);
  }
}
