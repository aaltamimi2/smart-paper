import type { Film, FilmProgress, FilmState } from '../../types/film.ts';
import { isNoSignal } from '../noSignal';
import { apiJson } from '../paperStore';
import { drawFor } from './drawings';

/**
 * - `loading`: the library hasn't said yet whether there is a film
 * - `unreachable`: it doesn't answer
 * - `none`: no film was asked for
 * - `making`: the AI is at work on it
 * - `failed`: it stopped, and `problem` says why. What is done so far is kept.
 */
type FilmStage = 'loading' | 'unreachable' | 'none' | 'making' | 'failed' | 'ready';

export interface FilmStatus {
  stage: FilmStage;
  film: Film | null;
  progress: FilmProgress | null;
  problem: string;
  /** There is no connection just now, or it broke off again and again. It tries again by itself. */
  isWaiting: boolean;
}

/** Whose key pays, and which model writes */
export interface FilmKeys {
  provider: string;
  headers: Record<string, string>;
}

/** What only the first request says */
interface FirstRequest {
  again?: true;
  ownDocument?: true;
}

const FIRST_WAIT_MS = 4000;
/** iPhones let a request fail after half a minute that is sent the moment the app is looked at again */
const SETTLE_MS = 1000;
const LAST_WAIT_MS = 30_000;
/** Between two requests, so that a server that has nothing new isn't asked without a pause */
const PAUSE_MS = 400;
/** Answers in a row without any progress. The server waits before it gives one, so this is a matter of minutes. */
const MOST_WITHOUT_PROGRESS = 20;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function describe(err: unknown): string {
  const message = err instanceof Error ? err.message : '';
  // The words of our own server are written for the reader
  return !message || /^Request failed/.test(message) ? 'The server did not answer in time. What is done so far is kept.' : message;
}

/**
 * The film of one paper: whether there is one, and the making of it, one step after another. It goes on while the reader
 * is anywhere in the app, and after a reload once the paper is open again.
 */
export class FilmMaker {
  private listeners = new Set<() => void>();
  private status: FilmStatus = { stage: 'loading', film: null, progress: null, problem: '', isWaiting: false };
  private isBusy = false;
  /** The edition of the paper's text that the film's places are in */
  private edition = 1;
  /** Goes with every request until one gets an answer */
  private first: FirstRequest = {};
  /** What the server wanted to see, for the next request. That it is there at all says that this app can draw. */
  private drawn: Record<string, string> = {};
  /** Ends the wait for a connection */
  private hurry = () => {};
  /** The latest from Settings */
  keys: FilmKeys = { provider: 'openrouter', headers: {} };

  constructor(private readonly paperId: string) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getStatus = (): FilmStatus => this.status;

  private update(patch: Partial<FilmStatus>): void {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private async ask(method: 'GET' | 'POST'): Promise<FilmState> {
    const { edition } = this;
    const { provider, headers } = this.keys;
    const body = JSON.stringify({ provider, ...this.first, drawn: this.drawn });
    const answer = await apiJson<FilmState>(`/api/papers/${encodeURIComponent(this.paperId)}/film`, method === 'POST' ? { method, headers, body } : undefined);
    // The paper was read again in the meantime, so the film may have moved
    return edition === this.edition ? answer : this.ask('GET');
  }

  /** Resolves when the signal is back, a moment after the phone is unlocked, or when `ms` have passed. A phone with one bar says it is online all the time. */
  private comeBack(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        window.clearTimeout(timer);
        window.removeEventListener('online', done);
        document.removeEventListener('visibilitychange', look);
        resolve();
      };
      const look = () => {
        if (document.hidden) return;
        window.clearTimeout(timer);
        timer = window.setTimeout(done, SETTLE_MS);
      };
      let timer = window.setTimeout(done, ms);
      window.addEventListener('online', done);
      document.addEventListener('visibilitychange', look);
      this.hurry = done;
    });
  }

  /** Tries again what went wrong: at once, if it is waiting to do so by itself. */
  retry = (): void => {
    if (this.isBusy) this.hurry();
    else if (this.status.stage === 'failed') this.make();
    else void this.load();
  };

  /** Asks the library for the film of this edition of the paper. One that was begun is finished. */
  load = async (edition = this.edition): Promise<void> => {
    if (edition !== this.edition) {
      this.edition = edition;
      if (this.status.film) this.update({ stage: 'loading', film: null });
    }
    if (this.isBusy || this.status.film) return;
    this.isBusy = true;
    if (this.status.stage === 'unreachable') this.update({ stage: 'loading' });
    for (let waitMs = FIRST_WAIT_MS; ; waitMs = Math.min(waitMs * 2, LAST_WAIT_MS)) {
      try {
        const { film, progress } = await this.ask('GET');
        this.isBusy = false;
        if (film) this.finish(film);
        else if (progress) this.make({}, progress);
        else this.update({ stage: 'none', isWaiting: false });
        return;
      } catch (err) {
        this.update({ stage: 'unreachable', problem: isNoSignal(err) ? '' : describe(err), isWaiting: true });
      }
      await this.comeBack(waitMs);
    }
  };

  /** Has the AI make the film, or finish it. Asked for once, it goes on until there is a film or something is wrong. */
  make = (first: FirstRequest = {}, progress: FilmProgress | null = this.status.progress): void => {
    if (this.isBusy) return;
    this.isBusy = true;
    this.first = { ...this.first, ...first };
    this.update({ stage: 'making', film: null, progress, problem: '', isWaiting: false });
    void this.work().finally(() => (this.isBusy = false));
  };

  private async work(): Promise<void> {
    let waitMs = FIRST_WAIT_MS;
    let sameAnswers = 0;
    let breaks = 0;
    for (;;) {
      try {
        const { film, progress, draw } = await this.ask('POST');
        this.first = {};
        this.drawn = {};
        waitMs = FIRST_WAIT_MS;
        breaks = 0;
        if (film) return this.finish(film);
        sameAnswers = progress && progress.done === this.status.progress?.done ? sameAnswers + 1 : 0;
        if (sameAnswers >= MOST_WITHOUT_PROGRESS) throw new Error('It takes much longer than it should. What is done so far is kept.');
        this.update({ progress: progress ?? this.status.progress, isWaiting: false });
        if (draw?.length) this.drawn = await drawFor(this.paperId, draw);
        else await wait(PAUSE_MS);
      } catch (err) {
        if (!isNoSignal(err)) return this.update({ stage: 'failed', problem: describe(err), isWaiting: false });
        // A phone breaks requests off, too, when it is locked or shows another app. So one alone is no reason to worry the reader.
        breaks += 1;
        this.update({ isWaiting: !navigator.onLine || breaks > 1 });
        await this.comeBack(waitMs);
        this.update({ isWaiting: false });
        waitMs = Math.min(waitMs * 2, LAST_WAIT_MS);
      }
    }
  }

  private finish(film: Film): void {
    this.update({ stage: 'ready', film, progress: null, problem: '', isWaiting: false });
  }
}

const makers = new Map<string, FilmMaker>();

/** The one that looks after a paper's film. It outlives the screen that asked for it. */
export function filmMakerFor(paperId: string): FilmMaker {
  const maker = makers.get(paperId) ?? new FilmMaker(paperId);
  makers.set(paperId, maker);
  return maker;
}
