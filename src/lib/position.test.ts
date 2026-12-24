import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { PaperDocument, ReadingPosition } from '../types/paper.ts';
import { keepOnDevice, latestPosition, readPosition, SpotKeeper, withLatestPosition } from './position.ts';

const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};

let clock = 0;
let device: ReadingPosition[] = [];
let library: ReadingPosition[] = [];
beforeEach(() => {
  stored.clear();
  clock = 1_000_000;
  device = [];
  library = [];
});

const keep = (opened: ReadingPosition = { segmentIndex: 3, word: 7, at: 500 }) =>
  new SpotKeeper({
    opened,
    toDevice: (p) => device.push(p),
    toLibrary: (p) => library.push(p),
    now: () => clock,
  });
const paper = (fields: Partial<PaperDocument>) =>
  ({ id: 'p', progressSegmentIndex: 0, segments: [], ...fields }) as unknown as PaperDocument;

test('opening a paper and closing it again writes nothing', () => {
  const k = keep();
  k.follow(3, 7, false);
  k.lookAt(null);
  k.write();
  assert.deepEqual([device, library], [[], []]);
});

test('a pause is written to the device and the library at once, with the exact word', () => {
  const k = keep();
  k.follow(3, 7, true);
  clock += 400;
  k.follow(3, 8, true);
  k.follow(3, 8, false);
  assert.deepEqual(device.at(-1), { segmentIndex: 3, word: 8, at: clock });
  assert.deepEqual(library, [{ segmentIndex: 3, word: 8, at: clock }]);
});

test('while playing, the device is a second behind at most and the library is written now and then', () => {
  const k = keep();
  k.follow(3, 7, true);
  for (let i = 0; i < 400; i++) {
    clock += 300;
    k.follow(3, 8 + i, true);
    assert.ok(8 + i - (device.at(-1)?.word ?? 0) <= 4);
  }
  assert.ok(library.length >= 4 && library.length <= 6, `${library.length} library writes in two minutes`);
});

test('a place from another device is taken over when it is newer and nothing plays here', () => {
  const k = keep();
  assert.equal(k.offer({ segmentIndex: 9, word: 2, at: 400 }), false);
  assert.equal(k.offer({ segmentIndex: 9, word: 2, at: 900 }), true);
  assert.deepEqual(k.current, { segmentIndex: 9, word: 2, at: 900 });
  assert.equal(k.offer({ segmentIndex: 9, word: 2, at: 900 }), false);
});

test('playing on for long keeps the place here, and the next write is later than the other device', () => {
  const k = keep();
  k.follow(3, 8, true);
  clock += 60_000;
  k.follow(4, 1, true);
  assert.equal(k.offer({ segmentIndex: 9, word: 2, at: clock + 5000 }), false);
  k.follow(4, 2, false);
  assert.ok(library.at(-1)!.at > clock + 5000);
});

test('play pressed just before the other device’s place arrives does not lose that place', () => {
  const k = keep();
  k.follow(3, 7, true);
  clock += 2000;
  k.follow(3, 12, true);
  assert.equal(k.offer({ segmentIndex: 9, word: 2, at: 999_000 }), true);
  assert.equal(library.at(-1)?.segmentIndex, 9);
  assert.ok(library.at(-1)!.at >= clock);
});

test('its own writes coming back from the library move nothing', () => {
  const k = keep();
  k.follow(3, 7, true);
  clock += 1000;
  k.follow(3, 9, false);
  const saved = library.at(-1)!;
  clock += 1000;
  k.follow(3, 11, true);
  assert.equal(k.offer(saved), false);
});

test('a clock that runs behind the other device still wins once the reader moves here', () => {
  const k = keep({ segmentIndex: 3, word: 7, at: 9_000_000 });
  k.follow(3, 8, true);
  k.follow(3, 8, false);
  assert.ok(library[0].at > 9_000_000);
});

test('the place on the page is kept beside the voice’s place', () => {
  const k = keep();
  k.lookAt({ block: 'seg_40', offset: 0.25 });
  k.write();
  assert.deepEqual(library, [{ segmentIndex: 3, word: 7, at: clock, page: { block: 'seg_40', offset: 0.25 } }]);
  k.lookAt(null);
  k.write();
  assert.equal('page' in library[1], false);
});

test('the later of the two copies counts, and older papers start at their passage', () => {
  assert.deepEqual(latestPosition(paper({ progressSegmentIndex: 5 })), { segmentIndex: 5, word: 0, at: 0 });
  keepOnDevice('p', { segmentIndex: 6, word: 3, at: 100 });
  assert.equal(latestPosition(paper({ progressSegmentIndex: 5 })).segmentIndex, 6);
  const newer = paper({ progressSegmentIndex: 8, position: { segmentIndex: 8, word: 1, at: 200 } });
  assert.equal(latestPosition(newer).segmentIndex, 8);
  assert.equal(withLatestPosition(paper({ progressSegmentIndex: 5 })).progressSegmentIndex, 6);
});

test('damaged copies are ignored', () => {
  for (const bad of [null, 3, {}, { segmentIndex: 1, word: -1, at: 1 }, { segmentIndex: 1.5, word: 0, at: 1 }]) {
    assert.equal(readPosition(bad), null);
  }
  stored.set('smart_paper_position_p', '{"segm');
  assert.equal(latestPosition(paper({ progressSegmentIndex: 5 })).segmentIndex, 5);
});
