import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { dropFigure, forgetFigures, keepFigure, keptFigure } from './figures.ts';

const DAY_MS = 86_400_000;
const stored = new Map<string, string>();
const working = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};
const use = (storage: object) => ((globalThis as { localStorage?: unknown }).localStorage = storage);
const address = (n: number) => `https://arxiv.org/html/2612.${n}v1/x1.png`;

beforeEach(() => {
  stored.clear();
  use(working);
  mock.timers.enable({ apis: ['Date'], now: 1_000 * DAY_MS });
});
afterEach(() => mock.timers.reset());

test('an address is kept for two weeks', () => {
  keepFigure('2612.1', address(1));
  mock.timers.tick(13 * DAY_MS);
  keepFigure('2612.2', address(2));
  assert.equal(keptFigure('2612.1'), address(1));
  mock.timers.tick(DAY_MS);
  assert.equal(keptFigure('2612.1'), null);
  assert.equal(keptFigure('2612.2'), address(2));
});

test('the newest 300 are kept', () => {
  for (let n = 0; n < 310; n++) {
    mock.timers.tick(1000);
    keepFigure(`2612.${n}`, address(n));
  }
  assert.equal(keptFigure('2612.9'), null);
  assert.equal(keptFigure('2612.10'), address(10));
  assert.equal(keptFigure('2612.309'), address(309));
});

test('one can be dropped, and all forgotten', () => {
  keepFigure('2612.1', address(1));
  keepFigure('2612.2', address(2));
  dropFigure('2612.1');
  assert.equal(keptFigure('2612.1'), null);
  assert.equal(keptFigure('2612.2'), address(2));
  forgetFigures();
  assert.equal(stored.size, 0);
});

test('what can’t be read is passed over, and the next address is kept again', () => {
  keepFigure('2612.1', address(1));
  const [key] = stored.keys();
  for (const broken of ['{"2612.1"', 'null', '7', '"text"', '[null]', '{"2612.1":null}', '{"2612.1":{"figure":"x"}}', `{"2612.1":{"at":${Date.now()},"figure":7}}`]) {
    stored.set(key, broken);
    assert.equal(keptFigure('2612.1'), null, broken);
    keepFigure('2612.2', address(2));
    assert.equal(keptFigure('2612.2'), address(2), broken);
  }
});

test('storage that is full or switched off does no harm', () => {
  const refuse = () => {
    throw new Error('QuotaExceededError');
  };
  keepFigure('2612.1', address(1));
  use({ ...working, setItem: refuse });
  keepFigure('2612.2', address(2));
  dropFigure('2612.1');
  assert.equal(keptFigure('2612.1'), address(1));
  assert.equal(keptFigure('2612.2'), null);
  use({ getItem: refuse, setItem: refuse, removeItem: refuse });
  keepFigure('2612.3', address(3));
  dropFigure('2612.1');
  forgetFigures();
  assert.equal(keptFigure('2612.1'), null);
});
