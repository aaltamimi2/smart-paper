import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Film, FilmBeat, FilmCue, FilmScene } from '../../types/film.ts';
import { chaptersOf, claimsAt, progressAt, sourceAt, stageAt } from './state.ts';

const beat = (say: string, ...cues: FilmCue[]): FilmBeat => ({ say, sources: [{ segment: 3, quote: 'measured' }], cues });
const base = (chapter: string, ...beats: FilmBeat[]) => ({ id: chapter, chapter, beats });
const film = (...scenes: FilmScene[]): Film => ({ version: 1, paperId: 'p', title: 'Does it hold?', claims: [{ text: 'It holds', sources: [] }, { text: 'It grows', sources: [] }], scenes, model: 'm', madeAt: 0 });

const items = [{ title: 'Heat' }, { title: 'Load' }];
const board = (chapter: string, ...beats: FilmBeat[]): FilmScene => ({ kind: 'board', board: 'why', style: 'questions', heading: 'Why?', items, ...base(chapter, ...beats) });
const figure = (chapter: string, ...beats: FilmBeat[]): FilmScene => ({
  kind: 'figure',
  segment: 9,
  heading: 'Creep',
  panels: [
    { id: 'A', box: [0, 0, 0.5, 1], name: 'Strain' },
    { id: 'B', box: [0.5, 0, 0.5, 1], name: 'Rate' },
  ],
  ...base(chapter, ...beats),
});

test('a cue has happened once the voice is at its word', () => {
  const f = film(board('Why', beat('Either the heat did it, or the load.', { do: 'show', item: 0, at: 'heat' }, { do: 'show', item: 1, at: 'the load' })));
  assert.deepEqual(stageAt(f, 0, 1)!.shown.items, []);
  assert.deepEqual(stageAt(f, 0, 2)!.shown.items, [0]);
  assert.deepEqual(stageAt(f, 0, 7)!.shown, { items: [0, 1], verdicts: {}, now: 1, panels: [], points: [], part: null });
});

test('a board comes back as it was left, and stands at the side in between', () => {
  const f = film(
    board('Why', beat('Heat or load?', { do: 'show', item: 0 }, { do: 'show', item: 1, at: 'load' })),
    figure('Test', beat('Here is the strain.')),
    board('Why', beat('Not the heat.', { do: 'verdict', item: 0, is: 'no', at: 'heat' })),
    figure('End', beat('Load it is.'))
  );
  assert.equal(stageAt(f, 1, 0)!.docked?.key, 'board:why');
  assert.deepEqual(stageAt(f, 1, 0)!.docked?.shown.items, [0, 1]);
  assert.deepEqual(stageAt(f, 2, 0)!.shown.items, [0, 1]);
  assert.equal(stageAt(f, 2, 0)!.shown.now, null);
  assert.deepEqual(stageAt(f, 2, 2)!.shown.verdicts, { 0: 'no' });
  assert.equal(stageAt(f, 3, 0)!.docked, null, 'it does not come back any more');
});

test('items that no cue brings in are there from the start', () => {
  const f = film(board('Why', beat('Heat or load?', { do: 'show', item: 1, at: 'load' })));
  assert.deepEqual(stageAt(f, 0, 0)!.shown.items, [0]);
});

test('the camera goes to panels, circles spots in them, and forgets the spots when it moves on', () => {
  const f = film(figure('Test', beat('The strain rises, then the rate falls.', { do: 'focus', panels: ['a'] }, { do: 'point', panel: 'A', box: [0.5, 0, 0.2, 0.5], at: 'rises' }, { do: 'focus', panels: ['B'], at: 'the rate' })));
  assert.deepEqual(stageAt(f, 0, 0)!.shown.panels, ['A']);
  assert.deepEqual(stageAt(f, 0, 2)!.shown.points, [{ panel: 'A', box: [0.25, 0, 0.1, 0.5], label: undefined }]);
  assert.deepEqual([stageAt(f, 0, 5)!.shown.panels, stageAt(f, 0, 5)!.shown.points], [['B'], []]);
});

test('a spot in a panel out of focus brings that panel into focus', () => {
  const f = film(figure('Test', beat('Look here.', { do: 'point', panel: 'B', box: [0, 0, 1, 1] })));
  assert.deepEqual(stageAt(f, 0, 0)!.shown.panels, ['B']);
});

test('the camera only stays over a change of scene when the next one moves it on', () => {
  const start = figure('Test', beat('The strain.', { do: 'focus', panels: ['A'] }));
  const moving = film(start, figure('Test', beat('And now the rate.', { do: 'focus', panels: ['B'], at: 'rate' })));
  assert.deepEqual(stageAt(moving, 1, 0)!.shown.panels, ['A']);
  const whole = film(start, figure('Test', beat('Taken together.')));
  assert.deepEqual(stageAt(whole, 1, 0)!.shown.panels, []);
});

test('cues that make no sense change nothing, and lost words come at the start', () => {
  const f = film(
    figure('Test', beat('The strain.', { do: 'focus', panels: ['Z'] }, { do: 'point', panel: 'Q', box: [0, 0, 1, 1] }, { do: 'show', item: 4 }, { do: 'part', part: 2 }, { do: 'spin' } as unknown as FilmCue, { do: 'focus', panels: ['A'], at: 'words nobody says' }))
  );
  assert.deepEqual(stageAt(f, 0, 0)!.shown.panels, ['A']);
  assert.equal(stageAt(film(), 0, 0), null);
  assert.equal(stageAt(f, 99, 99)!.sceneIndex, 0);
  assert.equal(stageAt(f, NaN, -1)!.sceneIndex, 0);
});

test('an equation stays beside the next scenes of its chapter', () => {
  const equation: FilmScene = { kind: 'equation', segment: 5, heading: 'Law', parts: [{ latex: 'a', meaning: 'rate' }], ...base('Law', beat('The rate.', { do: 'part', part: 0 })) };
  const f = film(equation, figure('Law', beat('Drawn here.')), figure('Next', beat('And on.')));
  assert.equal(stageAt(f, 0, 0)!.shown.part, 0);
  assert.equal(stageAt(f, 1, 0)!.docked?.key, 'equation:5');
  assert.equal(stageAt(f, 2, 0)!.docked, null);
});

test('chapters, claims and progress follow the words', () => {
  const f = film({ ...figure('One', beat('a b')), claim: 1 }, { ...figure('Two', beat('c d')), claim: 0 }, { ...figure('Two', beat('e f g h')), claim: 1 });
  assert.deepEqual(chaptersOf(f), [
    { name: 'One', length: 0.25, from: 0, beat: 0 },
    { name: 'Two', length: 0.75, from: 0.25, beat: 1 },
  ]);
  assert.equal(progressAt(f, 1, 1), 0.5);
  assert.deepEqual(claimsAt(f, 1), ['now', 'begun']);
  assert.deepEqual(claimsAt(f, 2), ['done', 'now']);
});

test('the source is the figure itself where the beat names it, and the figure where the beat names nothing', () => {
  const scene = figure('Test', { say: 'Look.', sources: [] });
  assert.deepEqual(sourceAt({ scene, beat: scene.beats[0] }), { segment: 9, quote: '' });
  const both = { say: 'Look.', sources: [{ segment: 3, quote: 'text' }, { segment: 9, quote: 'caption' }] };
  assert.equal(sourceAt({ scene, beat: both })!.segment, 9);
});
