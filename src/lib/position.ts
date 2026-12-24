/**
 * Where the reader is in a paper, down to the word, and the rules that keep that place safe.
 *
 * The place is written to this device about once a second, so nothing is lost when a phone closes the
 * page without warning or has no signal. It goes to the library on every pause, when the page is left,
 * and now and then while playing. Between two copies, the one that was written last counts.
 */

import type { PagePlace, PaperDocument, ReadingPosition } from '../types/paper';

const KEY_PREFIX = 'smart_paper_position_';
const DEVICE_EVERY_MS = 1000;
const LIBRARY_EVERY_MS = 20_000;
const LIBRARY_AFTER_MOVE_MS = 1500;
/** Starting to play this recently doesn't count as having moved on from an older place. */
const JUST_STARTED_MS = 15_000;

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

export function readPosition(value: unknown): ReadingPosition | null {
  const p = value as Partial<ReadingPosition> | null;
  if (!p || typeof p !== 'object' || !isCount(p.segmentIndex) || !isCount(p.word) || !isCount(p.at)) return null;
  const page = p.page;
  const isPage = page && typeof page.block === 'string' && Number.isFinite(page.offset);
  return {
    segmentIndex: p.segmentIndex,
    word: p.word,
    at: p.at,
    ...(isPage ? { page: { block: page.block, offset: page.offset } } : {}),
  };
}

export function devicePosition(paperId: string): ReadingPosition | null {
  try {
    return readPosition(JSON.parse(localStorage.getItem(KEY_PREFIX + paperId) ?? 'null'));
  } catch {
    return null;
  }
}

export function keepOnDevice(paperId: string, position: ReadingPosition): void {
  try {
    localStorage.setItem(KEY_PREFIX + paperId, JSON.stringify(position));
  } catch {
    // Storage is full or turned off. The library still has the place.
  }
}

export function forgetOnDevice(paperId: string): void {
  try {
    localStorage.removeItem(KEY_PREFIX + paperId);
  } catch {
    // Storage is turned off, so there is nothing to remove.
  }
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

/** The paper's place as far as this device knows, from the library or from its own copy. */
export function latestPosition(paper: PaperDocument): ReadingPosition {
  const inLibrary = readPosition(paper.position) ?? {
    segmentIndex: paper.progressSegmentIndex || 0,
    word: 0,
    at: 0,
  };
  const here = devicePosition(paper.id);
  return here && here.at > inLibrary.at ? here : inLibrary;
}

/** The paper with its latest place filled in, so that every page shows the same one. */
export function withLatestPosition(paper: PaperDocument): PaperDocument {
  const position = latestPosition(paper);
  if (position === paper.position || position.at === 0) return paper;
  return { ...paper, position, progressSegmentIndex: position.segmentIndex };
}

interface SpotKeeperOptions {
  /** The place the paper was opened at. It is not written again until the reader moves. */
  opened: ReadingPosition;
  toDevice: (position: ReadingPosition) => void;
  toLibrary: (position: ReadingPosition) => void;
  now?: () => number;
}

/** Follows the reader through one open paper and decides when their place is written, and where. */
export class SpotKeeper {
  private position: ReadingPosition;
  private openedAt: number;
  private firstMoveAt = 0;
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
    this.now = opts.now ?? Date.now;
    this.libraryAt = this.now();
  }

  get current(): ReadingPosition {
    return this.position;
  }

  /** Call on every change of the player. Nothing is written unless the word or the playing changed. */
  follow(segmentIndex: number, word: number, isPlaying: boolean): void {
    const stopped = this.wasPlaying && !isPlaying;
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
    if (page ? old && old.block === page.block && Math.abs(old.offset - page.offset) < 0.001 : !old) return;
    this.change({ page: page ?? undefined });
    this.writeWhenDue(this.wasPlaying);
  }

  /** Writes whatever has not been written yet. Call it when the page may be about to go away. */
  write(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = this.now();
    if (this.deviceBehind) {
      this.deviceBehind = false;
      this.deviceAt = now;
      this.opts.toDevice(this.position);
    }
    if (this.libraryBehind) {
      this.libraryBehind = false;
      this.libraryAt = now;
      this.opts.toLibrary(this.position);
    }
  }

  /**
   * A place that arrived from the library or another tab. Returns true when it was written on another
   * device after the reader was last here, which means the paper should move there.
   */
  offer(theirs: ReadingPosition): boolean {
    if (theirs.at <= this.openedAt) return false;
    const afterUs = theirs.at > this.position.at;
    this.newestSeen = Math.max(this.newestSeen, theirs.at);
    const beforeUs = this.firstMoveAt > 0 && theirs.at < this.firstMoveAt;
    const justStarted = this.now() - this.firstMoveAt < JUST_STARTED_MS;
    const moves = afterUs ? !this.wasPlaying || justStarted : beforeUs && justStarted;
    if (!moves) return false;
    clearTimeout(this.timer);
    this.timer = undefined;
    // While playing on from the new place, everything from here is newer than both copies.
    const at = Math.max(theirs.at, this.position.at);
    this.position = { ...theirs, at };
    this.openedAt = at;
    this.firstMoveAt = 0;
    this.libraryBehind = !afterUs;
    this.deviceBehind = true;
    this.write();
    return true;
  }

  private change(patch: Partial<ReadingPosition>): void {
    const at = Math.max(this.now(), this.position.at + 1, this.newestSeen + 1);
    this.position = { ...this.position, ...patch, at };
    if (!this.position.page) delete this.position.page;
    this.firstMoveAt ||= at;
    this.deviceBehind = true;
    this.libraryBehind = true;
  }

  private writeWhenDue(isPlaying: boolean): void {
    const now = this.now();
    if (this.deviceBehind && (!isPlaying || now - this.deviceAt >= DEVICE_EVERY_MS)) {
      this.deviceBehind = false;
      this.deviceAt = now;
      this.opts.toDevice(this.position);
    }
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
