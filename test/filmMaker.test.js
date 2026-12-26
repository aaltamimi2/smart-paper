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

test('a film that was deleted while it was made is not begun anew', async () => {
  film = null;
  const maker = new FilmMaker('p');
  maker.make();
  assert.equal(maker.getStatus().stage, 'making');
  await new Promise((done) => setTimeout(done, 600));
  assert.deepEqual([maker.getStatus().stage, asked], ['none', 1]);
});

test('the AI hears of no passage that is gone since the paper was read again', () => {
  const scene = { chapter: 'Start', kind: 'figure', segment: -1, heading: 'Salt', panels: [], beats: [{ say: 'Salt matters.', sources: [{ segment: -1, quote: 'salt matters' }] }] };
  const player = { subscribe() {}, getSnapshot: () => ({ segmentIndex: 0, wordIndex: 0 }) };
  const words = new FilmGuide({ title: 'Does salt matter?', scenes: [scene] }, { segments: [] }, player).describe();
  assert.match(words, /the picture, under the heading "Salt"/);
  assert.match(words, /rests on "salt matters"/);
  assert(!/passage/.test(words), words);
});

test('the AI hears of the same panels as the stage shows', () => {
  const panels = ['A', 'B', 'C'].map((id) => ({ id, name: `gel ${id}`, box: [0, 0, 1, 1] }));
  const figure = { chapter: 'Start', kind: 'figure', segment: 0, heading: 'Salt', panels };
  const cues = [{ do: 'focus', panels: ['A', 'B'] }, { do: 'point', panel: 'A', box: [0, 0, 0.5, 0.5], label: 'here' }];
  const scenes = [
    { ...figure, beats: [{ say: 'Salt matters.', sources: [], cues }] },
    // The camera stays where it is until the voice comes to its word
    { ...figure, beats: [{ say: 'And without it?', sources: [], cues: [{ do: 'focus', panels: ['C'], at: 'without' }] }] },
  ];
  const inView = (segmentIndex) => {
    const player = { subscribe() {}, getSnapshot: () => ({ segmentIndex, wordIndex: 0 }) };
    return new FilmGuide({ title: '', scenes }, { segments: [{ figureLabel: 'Figure 1' }] }, player).describe().match(/In view now: (.*)/)[1];
  };
  assert.equal(inView(0), 'A, B, where "here" is circled');
  assert.equal(inView(1), 'A, B, where "here" is circled');
});
