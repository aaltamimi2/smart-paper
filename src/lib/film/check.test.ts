import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Film, FilmScene } from '../../types/film.ts';
import type { PaperDocument, PaperSegment } from '../../types/paper.ts';
import { captionScene, checkFilm, cleanBox, withoutFailed } from './check.ts';
import { missingNumbers, readNumbers } from './checkNumbers.ts';
import { bare, findSource } from './checkQuotes.ts';

const prose = (displayText: string) => ({ type: 'prose', displayText, spokenText: displayText }) as PaperSegment;
const figure = (n: number, caption: string) =>
  ({ type: 'figure', figureLabel: `Figure ${n}`, figureCaption: caption, displayText: caption, spokenText: caption, assetKey: `figure_${n}` }) as PaperSegment;

const segments = [
  prose('The gel holds 99 $\\text{Na}^{+}$ ions and is kept at $\\theta = 310$ K (12,13). It melts in 5–8 min.'),
  prose('Without salt, the anti-fungal effect was slightly reduced in 87.44% of all well-mixed samples.'),
  figure(1, 'FIGURE 1 (A) Weight with salt (red). (B) Weight without salt (blue).'),
  { type: 'table', figureLabel: 'Table 1', figureCaption: 'Table 1 Times', displayText: 'Table 1 Times', assetKey: 't', table: { rows: [['Gel', 'Time (h)'], ['Salted', '∼ 31.5']], headers: [0] } } as unknown as PaperSegment,
  { type: 'equation', displayText: 'a', latex: 'B=\\frac{k}{\\theta}+c', spokenText: 'B equals k over theta plus c' } as PaperSegment,
  { ...prose('Page 3 of 9, the gel holds ions'), isBoilerplate: true } as PaperSegment,
  prose('Gels that were kept in the dark for some weeks lost none of their water and stayed firm.'),
];
const paper = { id: 'p', title: 'Gels', segments } as PaperDocument;
const sourceOf = (segment: number, quote: string) => findSource(segments, { segment, quote });

test('a quote gets the exact words of the paper, whatever the model did to its spaces, hyphens and TeX', () => {
  assert.deepEqual(sourceOf(0, 'the gel holds 99 Na+ ions'), { segment: 0, quote: 'The gel holds 99 $\\text{Na}^{+}$ ions' });
  assert.equal(sourceOf(0, 'kept at θ = 310 K')?.quote, 'kept at $\\theta = 310$ K');
  assert.equal(sourceOf(1, 'the antifungal effect was slightly reduced')?.quote, 'the anti-fungal effect was slightly reduced');
  assert.equal(sourceOf(1, 'slightly reduced in')?.quote, 'slightly reduced in', 'an exact one stays as it is');
  assert.equal(bare('$\\boldsymbol{\\varepsilon}$'), 'epsilon');
});

test('a quote with a slip is put right, one from another passage finds it, and an invented one is refused', () => {
  assert.equal(sourceOf(1, 'Without the salt, the anti-fungal effect is slightly reduced')?.quote, 'Without salt, the anti-fungal effect was slightly reduced');
  assert.equal(sourceOf(0, 'the anti-fungal effect was slightly reduced')?.segment, 1);
  assert.equal(sourceOf(1, 'Without salt … of all well-mixed samples')?.quote, 'of all well-mixed samples.');
  assert.equal(sourceOf(1, 'salt strongly increases the effect in every sample that was mixed'), null);
  assert.equal(sourceOf(5, 'the gel holds ions'), null, 'page headers are no source');
  assert.equal(sourceOf(77, 'nowhere at all in this paper'), null);
});

test('figures and equations need no exact words, since their numbers stand for all of them', () => {
  assert.equal(sourceOf(2, '')?.quote, 'FIGURE 1 (A) Weight with salt (red).');
  assert.equal(sourceOf(2, 'Figure 1')?.segment, 2);
  assert.equal(sourceOf(4, 'B = k over theta')?.quote, 'B=\\frac{k}{\\theta}+c');
  assert.equal(sourceOf(3, 'Salted ∼31.5')?.quote, 'Salted ∼ 31.5');
});

test('a table is quoted the way a model reads it, also with cells left out', () => {
  assert.equal(sourceOf(3, 'Gel: Salted; Time (h): ~31.5')?.quote, 'Gel: Salted; Time (h): ∼ 31.5');
  const wide = { ...segments[3], table: { rows: [['Gel', 'Runs', 'Time (h)'], ['Salted', '3', '31.5'], ['Plain', '3', '12.5']], headers: [0] } } as unknown as PaperSegment;
  const cells = (quote: string) => findSource([wide], { segment: 0, quote })?.quote;
  assert.equal(cells('Gel: Salted; Time (h): 31.5'), 'Gel: Salted; Time (h): 31.5');
  assert.equal(cells('Gel: Salted; Time (h): 12.5'), undefined, 'cells of two rows prove nothing');
});

test('numbers are read from digits, words and TeX, with their units', () => {
  const read = (text: string) => readNumbers(text).map((n) => [n.value, ...n.units]);
  assert.deepEqual(read('8,352 waters, 2.5 Å and −0.05'), [[8352], [2.5, 'Å'], [-0.05]]);
  assert.deepEqual(read('eight thousand three hundred and fifty-two; two point five angstroms; minus one hundred and five'), [[8352], [2.5, 'Å'], [-105]]);
  assert.deepEqual(read('between ten and fifteen nanoseconds, seven point eight billion'), [[10], [15, 'ns'], [7.8e9]]);
  assert.deepEqual(read('$1.5 \\times 10^{-3}$, $37^{\\circ}$C, 5 $\\mu$s'), [[0.0015], [37, '°C'], [5, 'µs']]);
  assert.deepEqual(read('Figure 3, Eqs. 1 and 2, GPT-4, H2O, 2D, 360°-GEL'), []);
  assert.deepEqual(readNumbers('18µW at 5V').map((n) => n.value), [18, 5]);
  assert.deepEqual(read('$x \\simeq 0.98$, a ratio above unity'), [[0.98], [1]]);
  assert.deepEqual(read('85k steps').at(-1), [85000]);
});

test('a number has to be in the sources, with its unit', () => {
  const missing = (said: string, ...sources: string[]) => missingNumbers(said, sources, 'gpt4');
  const source = 'It melts in 5–8 min at 310 K (28,29), in 87.44% of 7.8 billion samples of a 4:1 mixture.';
  for (const fine of ['eight minutes', '310 kelvin', '87.44 percent', 'about 87 percent', 'nearly eight billion', 'four to one', 'five to eight minutes', 'the two membranes', 'three questions', 'GPT-4'])
    assert.deepEqual(missing(fine, source), [], fine);
  for (const wrong of ['8 hours', '87 percent', '28 samples', 'seven to eight minutes', 'six to one', 'twice as many', 'a third of them', 'nine out of ten', 'GPT-5'])
    assert.notDeepEqual(missing(wrong, source), [], wrong);
});

const sources = [{ segment: 1, quote: 'Without salt, the anti-fungal effect was slightly reduced' }];
const words = 'The authors describe what happens to the gel when there is no salt in the water at all, and they do so again';
const filler = (n: number) => ({ say: `${words}, for the ${['first', 'second', 'third', 'fourth', 'fifth', 'sixth'][n]} time.`, sources });
const film = (more: object[] = []) => ({
  title: 'Does salt matter?',
  claims: [{ text: 'Salt matters slightly.', sources }],
  scenes: [
    { id: 'start', chapter: 'Start', kind: 'title', beats: [filler(0), filler(1), filler(2)] },
    { id: 'fig', chapter: 'Start', kind: 'figure', segment: 2, heading: 'Salt', panels: [{ id: 'A', box: [0, 0, 0.5, 1], name: 'With salt' }], beats: [filler(3), filler(4), filler(5)] },
    ...more,
  ],
});
const check = (raw: unknown, leftOut?: number[]) => checkFilm(raw, paper, leftOut);
const scene = (more: object) => ({ id: 'x', chapter: 'More', kind: 'statement', text: 'Salt.', beats: [{ say: 'Without salt the effect was slightly reduced.', sources }], ...more });

test('a good film passes, and comes back complete', () => {
  const { film: checked, problems, mended } = check(film());
  assert.deepEqual([problems, mended], [[], []]);
  assert.equal(checked.paperId, 'p');
  assert.equal(checked.scenes.length, 2);
});

test('whatever is no film is refused without an error', () => {
  for (const raw of [null, 'film', {}, { scenes: 3 }, { scenes: [null, 4, { kind: 'dance' }], claims: [{}] }]) assert.ok(check(raw).problems.length > 0);
});

test('invented quotes, wrong numbers and signs that nobody can say are found where they are', () => {
  const { problems } = check(
    film([
      scene({
        beats: [
          { say: 'Without salt the effect was stronger.', sources: [{ segment: 1, quote: 'the effect was far stronger in all the samples' }] },
          { say: 'This held for 91 percent.', sources },
          { say: 'So $x > 3$ holds.', sources },
          { say: 'See Figure 9 for more.', sources },
          { say: 'Without salt the effect was slightly reduced.', sources },
        ],
      }),
    ])
  );
  assert.deepEqual(problems.map((p) => [p.where, p.kind]), [['x.beat1', 'quote'], ['x.beat2', 'number'], ['x.beat3', 'shape'], ['x.beat3', 'number'], ['x.beat4', 'reference']]);
});

test('a number from a table has the unit of its column', () => {
  const say = (words: string) => check(film([scene({ beats: [{ say: words, sources: [{ segment: 3, quote: 'Gel: Salted; Time (h): 31.5' }] }] })])).problems.map((p) => p.kind);
  assert.deepEqual(say('The salted gel lasts for 31.5 hours.'), []);
  assert.deepEqual(say('The salted gel lasts for 31.5 days.'), ['number']);
});

test('the narrator is none of the authors, doesn’t read the paper out and doesn’t speak of the film', () => {
  const kinds = (say: string, more = sources) => check(film([scene({ beats: [{ say, sources: more }] })])).problems.map((p) => p.kind);
  assert.deepEqual(kinds('We test the gel without salt.'), ['shape']);
  for (const backstage of ['The second item now gets its verdict.', 'The gel is tested in the no direction.']) assert.deepEqual(kinds(backstage), ['style'], backstage);
  const long = 'Gels that were kept in the dark for some weeks lost none of their water.';
  assert.deepEqual(kinds(long, [{ segment: 6, quote: long }]), ['style']);
  assert.deepEqual(kinds('Take out the salt, and the effect gets slightly weaker.'), []);
});

test('every figure that is named has to be there, also in a list, and every number has to be right', () => {
  const kinds = (say: string) => check(film([scene({ beats: [{ say, sources }] })])).problems.map((p) => p.kind);
  assert.deepEqual(kinds('Figures 1 and 7 show the gel without salt.'), ['reference']);
  assert.deepEqual(kinds('In Figure 1, 87.44 percent of the samples changed.'), [], 'the 87 is no figure');
  assert.deepEqual(kinds('A fifth of the cells lost their shape.'), ['number']);
  assert.deepEqual(kinds('It took a million steps to get there.'), ['number']);
});

test('a scene that can’t be shown is told over the words that it quotes', () => {
  for (const broken of [{ kind: 'statement', text: '' }, { kind: 'numbers', heading: 'x' }, { kind: 'equation', segment: 0 }, { kind: 'board', board: 'new' }, { kind: 'quote', source: 4 }, { kind: 'quote', source: { segment: 1, quote: ['Without'] } }]) {
    const { film: checked, problems } = check(film([scene(broken)]));
    assert.deepEqual([problems, checked.scenes[2].kind], [[], 'quote'], broken.kind);
  }
});

test('cues are put right or left out', () => {
  const beats = [
    {
      say: 'On the left, the weight falls slowly.',
      sources,
      cues: [
        { do: 'point', panel: 'a', box: [0.1, 0.1, 0.2, 0.2], label: 'falls', at: 'the weight drops' },
        { do: 'focus', panels: ['A', 'Z'], at: 'left' },
        { do: 'point', panel: 'Q', box: [0.1, 0.1, 0.2, 0.2] },
        { do: 'point', panel: 'A', box: [0.9, 0.9, 0.8, 0.8] },
        { do: 'show', item: 0 },
        { do: 'explode' },
      ],
    },
  ];
  const { film: checked, problems } = check(film([scene({ kind: 'figure', segment: 2, heading: 'Weight', panels: [{ id: 'A', box: [0, 0, 1.02, 1] }], beats })]));
  assert.deepEqual(problems, []);
  assert.deepEqual(checked.scenes[2].beats[0].cues, [
    { do: 'focus', panels: ['A'], at: 'left' },
    { do: 'point', panel: 'A', box: [0.1, 0.1, 0.2, 0.2], label: 'falls', at: 'the weight' },
  ]);
});

test('an equation has to come out whole, and is shown in one piece if it doesn’t', () => {
  const parts = (...list: string[]) => list.map((latex, i) => ({ latex, meaning: `piece ${'abc'[i]}` }));
  const kept = (list: string[]) => {
    const { film: checked, problems } = check(film([scene({ kind: 'equation', segment: 4, heading: 'Strength', parts: parts(...list) })]));
    return [(checked.scenes[2] as Extract<FilmScene, { kind: 'equation' }>).parts.length, problems.map((p) => p.where)];
  };
  assert.deepEqual(kept(['B = ', '\\frac{k}{\\theta}', '+c']), [3, []]);
  assert.deepEqual(kept(['B=\\frac{k}', '{\\theta}+c']), [2, []], 'each piece has its braces');
  assert.deepEqual(kept(['B=\\frac{k', '}{\\theta}+c']), [1, ['x.parts']]);
  assert.deepEqual(kept(['B=\\frac{\\theta}{k}', '+c']), [1, ['x.parts']]);
});

test('every figure is in the film unless something says why not, and the length is sane', () => {
  const without = { ...film(), scenes: [film().scenes[0], scene({ beats: [filler(3), filler(4), filler(5)] })] };
  assert.deepEqual(check(without).problems.map((p) => p.kind), ['figure']);
  assert.deepEqual(check(without, [2]).problems, []);
  assert.ok(check({ ...film(), scenes: film().scenes.slice(1) }).problems.some((p) => p.kind === 'length'));
  assert.ok(check(film([scene({ beats: [filler(0)] })])).problems.some((p) => p.what.includes('before')), 'nothing is said twice');
});

test('what failed goes, and items, claims and cues still fit', () => {
  const board = {
    kind: 'board',
    board: 'why',
    style: 'questions',
    heading: 'In 77 ways',
    items: [{ title: 'It cools' }, { title: 'It binds 55 ions' }, { title: 'It dries' }],
    beats: [{ say: 'It cools, it binds, it dries.', sources, cues: [{ do: 'show', item: 1, at: 'binds' }, { do: 'show', item: 2, at: 'dries' }] }],
  };
  const back = { id: 'back', chapter: 'End', kind: 'board', board: 'why', claim: 1, beats: [{ say: 'It dries after all.', sources, cues: [{ do: 'verdict', item: 2, is: 'yes' }] }, { say: 'In 66 cases.', sources }] };
  const raw = { ...film([scene(board), back]), claims: [{ text: 'It takes 44 ions.', sources }, { text: 'Salt matters slightly.', sources }] };
  const { film: checked, problems } = check(raw);
  assert.deepEqual(problems.map((p) => p.where), ['claim1', 'x.heading', 'x.item2', 'back.beat2']);
  const kept: Film = withoutFailed(checked, problems, paper);
  const [first, second] = kept.scenes.slice(2) as Extract<FilmScene, { kind: 'board' }>[];
  assert.deepEqual([first.heading, first.items.map((i) => i.title), first.beats[0].cues], ['', ['It cools', 'It dries'], [{ do: 'show', item: 1, at: 'dries' }]]);
  assert.deepEqual([second.claim, second.items.length, second.beats], [0, 2, [{ say: 'It dries after all.', sources, cues: [{ do: 'verdict', item: 1, is: 'yes' }] }]]);
  assert.deepEqual(checkFilm(kept, paper).problems, []);
});

test('boxes stay in their picture', () => {
  assert.deepEqual(cleanBox([-0.01, 0.5, 0.5, 0.52]), [0, 0.5, 0.49, 0.5]);
  for (const wrong of [[0, 0, 0, 1], [0.5, 0, 0.8, 1], [0, 0, 'x', 1], [0, 0, 1], null, [0, 0, 60, 80]]) assert.equal(cleanBox(wrong), null);
});

test('a figure can always be shown with its caption', () => {
  const made = captionScene(paper, 2, { id: 'x', chapter: 'More' });
  assert.match(made!.beats[0].say, /Weight with salt/);
  assert.equal(captionScene(paper, 0, { id: 'x', chapter: 'More' }), null);
});

test('“we” is the authors speaking, and WE in capitals is short for something', () => {
  const saying = (caption: string) => captionScene({ ...paper, segments: [figure(1, caption)] }, 0, { id: 'x', chapter: 'More' })!.beats[0].say;
  assert.equal(saying('Weights of the trajectories in WE simulations.'), 'Weights of the trajectories in WE simulations.');
  assert.equal(saying('What we did.'), 'This is Figure 1.');
});
