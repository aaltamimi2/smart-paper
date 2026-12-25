// The film of a paper that is read again, as the app follows it, with a pretend server.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { appModules } from './support/module.js';

const { FilmGuide, FilmMaker } = await appModules('lib/film/FilmMaker.ts', 'lib/film/FilmGuide.ts');

/** What the server has just now */
let film, asked, isHeld;
beforeEach(() => {
  [film, asked, isHeld] = [{ madeAt: 1, title: 'first' }, 0, Promise.resolve()];
});
globalThis.fetch = async () => {
  asked += 1;
  const answer = Response.json({ status: 'ready', film, progress: null });
  await isHeld;
  return answer;
};

const titles = (maker) => maker.getStatus().film?.title;

test('the film of a paper that was read again is asked for again', async () => {
  const maker = new FilmMaker('p');
  await maker.load(1);
  await maker.load(1);
  assert.deepEqual([titles(maker), asked], ['first', 1]);

  film = { madeAt: 1, title: 'moved' };
  await maker.load(2);
  assert.deepEqual([titles(maker), maker.getStatus().stage], ['moved', 'ready']);
});

test('an answer that was on its way when the paper was read again doesn’t count', async () => {
  let answer;
  isHeld = new Promise((done) => (answer = done));
  const maker = new FilmMaker('p');
  const loaded = maker.load(1);
  await new Promise((done) => setTimeout(done));
  film = { madeAt: 1, title: 'moved' };
  void maker.load(2);
  answer();
  await loaded;
  assert.equal(titles(maker), 'moved');
});

test('the AI hears of no passage that is gone since the paper was read again', () => {
  const scene = { chapter: 'Start', kind: 'figure', segment: -1, heading: 'Salt', panels: [], beats: [{ say: 'Salt matters.', sources: [{ segment: -1, quote: 'salt matters' }] }] };
  const player = { subscribe() {}, getSnapshot: () => ({ segmentIndex: 0, wordIndex: 0 }) };
  const words = new FilmGuide({ title: 'Does salt matter?', scenes: [scene] }, { segments: [] }, player).describe();
  assert.match(words, /the picture, under the heading "Salt"/);
  assert.match(words, /rests on "salt matters"/);
  assert(!/passage/.test(words), words);
});
