import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Box } from '../../../types/film.ts';
import { fitToInk, lookAt, placeOf, sound, tour, union, type Ink } from './camera.ts';
import { layoutStage, type Rect } from './layout.ts';
import { captionLines } from '../../../lib/video/subtitles.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test('the camera centers what it looks at, as large as fits', () => {
  const window = { w: 400, h: 300 };
  const view = lookAt([0.5, 0, 0.5, 1], { w: 1000, h: 400 }, window, 5);
  const place = placeOf([0.5, 0, 0.5, 1], { w: 1000, h: 400 }, view);
  near(place.h, 300);
  near(place.x + place.w / 2, 200);
  near(place.y + place.h / 2, 150);
});

test('boxes are cut to the picture, and nonsense is the whole of it', () => {
  assert.deepEqual(sound([0.5, 0.5, 2, 0.25]), [0.5, 0.5, 0.5, 0.25]);
  assert.deepEqual(sound([0.2, 0.2, 0, 0]), [0, 0, 1, 1]);
  assert.deepEqual(sound([NaN, 0, 1, 1]), [0, 0, 1, 1]);
  assert.deepEqual(union([[0, 0, 0.25, 0.5], [0.5, 0.25, 0.25, 0.5]]), [0, 0, 0.75, 0.75]);
});

test('on a phone the camera goes through a figure that is too small to read', () => {
  const panels: { box: Box }[] = [{ box: [0, 0, 0.25, 1] }, { box: [0.375, 0, 0.25, 1] }, { box: [0.75, 0, 0.25, 1] }];
  const picture = { w: 1270, h: 380 };
  const at = (word: number, words = 24) => tour(panels, picture, { w: 360, h: 360 }, word, words);
  assert.equal(at(0), null);
  assert.deepEqual(at(6), panels[0].box);
  assert.deepEqual(at(23), panels[2].box);
  assert.equal(at(5, 8), null, 'there is no time for it');
  assert.equal(tour(panels, picture, { w: 1300, h: 700 }, 20, 24), null, 'it can be read as it is');
});

test('a panel takes in the number that its edge cuts through', () => {
  const cols = 100;
  const at = new Array(cols * 10).fill(0);
  for (const c of [49, 50]) at[5 * cols + c] = 1;
  const ink: Ink = { cols, rows: 10, at, busy: at };
  const [x, , w] = fitToInk([0.1, 0, 0.4, 1], ink, []);
  near(x, 0.1);
  near(x + w, 0.52);
  assert.deepEqual(fitToInk([0.1, 0, 0.35, 1], ink, []), [0.1, 0, 0.35, 1]);
});

test('captions hold no more than fits, and end at a comma where they can', () => {
  const words = 'The strain rises at first, but it levels off after about ten hours of heating.'.split(' ');
  const lines = captionLines(words, 40);
  assert.deepEqual(lines[0], [0, 5]);
  assert.equal(lines[lines.length - 1][1], words.length);
  for (const [from, to] of lines) assert.ok(words.slice(from, to).join(' ').length <= 40);
  assert.deepEqual(captionLines(['Pneumonoultramicroscopic'], 5), [[0, 1]]);
});

test('nothing on the stage lies over anything else, at any size', () => {
  const apart = (a: Rect, b: Rect) => a.x + a.w <= b.x + 1 || b.x + b.w <= a.x + 1 || a.y + a.h <= b.y + 1 || b.y + b.h <= a.y + 1;
  for (const [w, h] of [[390, 700], [320, 480], [430, 860], [750, 340], [660, 300], [1180, 720], [1920, 1080], [820, 1100], [900, 700]])
    for (const docked of [null, 'board', 'equation', 'figure'] as const) {
      const l = layoutStage(w, h, docked, true);
      const parts = { rail: l.rail, side: l.side, window: l.window, caption: l.caption, ...(docked && { dock: l.dock }), ...(l.under && { under: l.under }) };
      const names = Object.keys(parts) as (keyof typeof parts)[];
      for (const a of names) {
        const box = parts[a]!;
        assert.ok(box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && box.x + box.w <= w + 1 && box.y + box.h <= h + 1, `${a} in ${w}x${h}`);
        for (const b of names) if (a < b) assert.ok(apart(box, parts[b]!), `${a} over ${b} in ${w}x${h}`);
      }
      assert.ok(l.window.h > h * 0.28, `the figure has room in ${w}x${h} beside ${docked}`);
    }
});
