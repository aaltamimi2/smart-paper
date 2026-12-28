import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperSegment } from '../../types/paper.ts';
import { layOutMap, linesToDraw, nearest, placeNames } from './layout.ts';
import { orderByCounts, placesOf, readOrder, sentenceAt } from './order.ts';

test('the places of an entry are the passages that name it, without headings and equations', () => {
  const segments = [
    ['heading', 'See [1]'],
    ['prose', 'As in [1] and again [1], unlike [2].'],
    ['equation', '[2]'],
    ['prose', 'So it was [2].'],
  ].map(([type, displayText]) => ({ type, displayText })) as PaperSegment[];
  const spansIn = (text: string) => [...text.matchAll(/\[(\d)\]/g)].map((m) => ({ from: m.index, to: m.index + 3, refs: [Number(m[1]) - 1], group: [] }));
  assert.deepEqual([...placesOf(segments, { spansIn })], [[0, [1]], [1, [1, 3]]]);
});

test('the sentence that names a work is cut out of its passage', () => {
  const text = 'Lipids mix. They bend, as Lee et al. showed [4]. Drops do not.^12 Oil floats';
  assert.equal(sentenceAt(text, text.indexOf('[4]')), 'They bend, as Lee et al. showed [4].');
  assert.equal(sentenceAt(text, text.indexOf('^12')), 'Drops do not.^12');
  assert.equal(sentenceAt(text, text.length - 1), 'Oil floats');
});

test('counts put a landmark first, then what the others build on, and leave equal ones as the paper has them', () => {
  const plain = { places: 1, citedHere: 0 };
  assert.deepEqual(orderByCounts([plain, plain, { places: 1, citedHere: 9 }, { stars: 2, places: 1, citedHere: 0, citations: 900 }]), [3, 2, 0, 1]);
});

test('an answer of the AI is read as far as it makes sense, and what it left out follows by counts', () => {
  const answer = { order: [[3, ' Began \n it all '], [3, 'twice'], 1, [99, 'not there'], 'x', [2]] };
  assert.deepEqual(readOrder(answer, [4, 3, 2, 1, 0]), [{ at: 2, why: 'Began it all' }, { at: 0 }, { at: 1 }, { at: 4 }, { at: 3 }]);
  assert.deepEqual(readOrder(null, [1, 0]), [{ at: 1 }, { at: 0 }]);
});

const reversed = (count: number) => Array.from({ length: count }, (_, i) => count - 1 - i);
const far = ({ x, y }: { x: number; y: number }) => Math.hypot(x, y);

for (const count of [1, 2, 48, 302]) {
  test(`a map of ${count} works has none on another or on the paper, and all in the picture`, () => {
    const { points, reach, middle } = layOutMap(reversed(count));
    points.forEach((p, i) => {
      assert.ok(far(p) >= middle + p.size - 0.5 && far(p) + p.size <= reach, `work ${i} is ${far(p)} from the middle`);
      for (const other of points.slice(i + 1)) assert.ok(Math.hypot(p.x - other.x, p.y - other.y) > (p.size + other.size) * 0.85, `work ${i} lies on another`);
    });
  });
}

test('on the map the list goes around like a clock, and what matters most is nearest', () => {
  const { points } = layOutMap(reversed(40));
  assert.ok(points[0].x > 0 && points[0].y < 0, 'the first is right after twelve');
  assert.ok(points[10].x > 0 && points[10].y > 0 && points[30].x < 0 && points[30].y < 0);
  assert.ok(far(points[39]) < far(points[20]) && far(points[20]) < far(points[0]));
});

test('a tap means the nearest work within a fingertip', () => {
  const points = [{ x: 0, y: 0, size: 5 }, { x: 40, y: 0, size: 5 }];
  assert.equal(nearest(points, 28, 3, 20), 1);
  assert.equal(nearest(points, 100, 100, 20), null);
});

test('the chosen work always has its name, and no other name covers anything', () => {
  const layout = layOutMap(reversed(302));
  const names = placeNames(layout, reversed(302).map((at) => ({ at, text: 'Vandermeersch 1985' })), 14);
  assert.equal(names[0].at, 301);
  assert.ok(names.length > 1 && names.length < 150, `${names.length} names`);
  const half = ('Vandermeersch 1985'.length * 14 * 0.55) / 2;
  for (const { at, x, y } of names.slice(1)) {
    const covered = layout.points.findIndex((p, i) => i !== at && Math.abs(p.x - x) < half && p.y > y - 10 && p.y < y);
    assert.equal(covered, -1, `the name of ${at} covers ${covered}`);
  }
});

test('a long list draws the lines among its first works alone', () => {
  const ranks = Array.from({ length: 300 }, (_, i) => i);
  const links = ranks.slice(1).map((i): [number, number] => [i, i - 1]);
  assert.equal(linesToDraw(links, ranks).length, 39);
  assert.equal(linesToDraw(links.slice(0, 100), ranks).length, 100);
});
