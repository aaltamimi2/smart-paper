import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../../types/paper.ts';
import { bindMediaSession } from './mediaSession.ts';
import type { PaperPlayer } from './PaperPlayer.ts';

const PASSAGE_MS = 14_000;
const PASSAGES = 60;
const paper = {
  title: 'All about drops',
  authors: 'Ann Lee',
  segments: Array.from({ length: PASSAGES }, (_, i) => ({ chapterTitle: `Part ${Math.floor(i / 20) + 1}` })),
} as PaperDocument;

/** A player that is moved by hand, on a clock that is too, and what the lock screen was told */
function listen() {
  const told = { places: [] as { position: number; duration: number; playbackRate: number }[], names: [] as string[], states: [] as string[] };
  const session = {
    set metadata(m: { artist: string } | null) {
      if (m) told.names.push(m.artist);
    },
    set playbackState(state: string) {
      told.states.push(state);
    },
    setPositionState: (p: (typeof told.places)[number]) => told.places.push(p),
    setActionHandler: () => {},
  };
  let now = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaSession: session, userAgent: '', platform: '', maxTouchPoints: 0 } });
  Object.defineProperty(globalThis, 'MediaMetadata', { configurable: true, value: class { constructor(about: object) { Object.assign(this, about); } } });
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => now } });
  const state = { ms: 0, totalMs: PASSAGES * PASSAGE_MS, isPlaying: false, isBuffering: false };
  let tell = () => {};
  const player = {
    rate: 1,
    getSnapshot: () => ({ ...state, segmentIndex: Math.floor(state.ms / PASSAGE_MS) }),
    getTimeline: () => ({ currentMs: state.ms, totalMs: state.totalMs }),
    subscribe: (fn: () => void) => ((tell = fn), () => {}),
  };
  const audio = new EventTarget();
  const letGo = bindMediaSession(player as unknown as PaperPlayer, audio as HTMLAudioElement, paper);
  const change = (patch: Partial<typeof state>) => {
    Object.assign(state, patch);
    tell();
  };
  /** Time goes by, with news from the player four times a second. `pace`: how fast the voice gets on. */
  const wait = (ms: number, pace = player.rate) => {
    for (let t = 0; t < ms; t += 250) {
      now += 250;
      change({ ms: state.ms + (state.isPlaying && !state.isBuffering ? 250 * pace : 0) });
    }
  };
  return { told, player, audio, change, wait, letGo, state };
}

test('ten minutes of listening tell the lock screen next to nothing', () => {
  const { told, change, wait } = listen();
  change({ isPlaying: true });
  wait(10 * 60_000);
  assert.equal(told.places.length, 2, 'the place before and at the start');
  assert.deepEqual(told.names, ['Part 1', 'Part 2', 'Part 3'], 'the name of each section, once');
  assert.deepEqual(told.states, ['paused', 'playing']);
});

test('it hears at once of a pause, and within a second of a jump and another speed', () => {
  const { told, player, change, wait, state } = listen();
  change({ isPlaying: true });
  wait(60_000);
  const last = () => told.places[told.places.length - 1];
  change({ isPlaying: false });
  assert.equal(last().position, 60);
  assert.equal(told.states.at(-1), 'paused');
  // While it is paused too
  change({ ms: 100_000 });
  assert.equal(last().position, 100);
  change({ isPlaying: true });
  wait(5000);
  change({ ms: state.ms + 15_000 });
  wait(1000);
  assert.ok(Math.abs(last().position - state.ms / 1000) <= 1, `${last().position} is not ${state.ms / 1000}`);
  player.rate = 1.5;
  change({});
  assert.equal(last().playbackRate, 1.5);
  const before = told.places.length;
  wait(60_000);
  assert.equal(told.places.length, before, 'its clock runs at the new speed');
});

test('its clock is set right when the voice waits, or is slower than was thought', () => {
  const { told, change, wait, state } = listen();
  change({ isPlaying: true, isBuffering: true });
  const start = told.places.length;
  wait(30_000);
  assert.ok(told.places.length - start <= 3, 'not every second while it waits');
  change({ isBuffering: false });
  wait(1250);
  assert.ok(Math.abs(told.places.at(-1)!.position - state.ms / 1000) <= 1.5);
  const before = told.places.length;
  wait(60_000, 0.9);
  assert.ok(told.places.length > before && told.places.length - before <= 3, `${told.places.length - before} times`);
});

test('the length is told again when it has changed enough to see', () => {
  const { told, change, wait } = listen();
  change({ isPlaying: true });
  wait(2000);
  const before = told.places.length;
  for (let i = 1; i <= 20; i++) {
    change({ totalMs: PASSAGES * PASSAGE_MS + i * 1000 });
    wait(1000);
  }
  assert.equal(told.places.length, before + 1);
});

test('a phone is told all of it again with a new file', () => {
  const { told, audio, change, wait } = listen();
  change({ isPlaying: true });
  wait(5000);
  const [places, names] = [told.places.length, told.names.length];
  audio.dispatchEvent(new Event('playing'));
  assert.deepEqual([told.places.length, told.names.length], [places + 1, names + 1]);
});
