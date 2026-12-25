// A made-up paper about gels, and an AI that writes a film about it. Tests change single answers of this AI to see
// what becomes of a mistake.

const prose = (chapterTitle, displayText) => ({ type: 'prose', chapterTitle, displayText, spokenText: displayText });
const heading = (displayText) => ({ type: 'heading', chapterTitle: displayText, displayText, spokenText: displayText });
const figure = (n, chapterTitle, text) => ({
  type: 'figure',
  chapterTitle,
  figureLabel: `Figure ${n}`,
  figureCaption: `FIGURE ${n} ${text}`,
  displayText: `FIGURE ${n} ${text}`,
  spokenText: `Figure ${n}. ${text}`,
  assetKey: `figure_${n}`,
});

const SEGMENTS = [
  heading('Introduction'),
  prose('Introduction', 'Gels made in salt water hold their shape for longer than gels made in pure water, and nobody knows why (1–3).'),
  prose('Introduction', 'Two explanations have been proposed: 1) salt slows the water that leaves the gel, or 2) salt binds the strands to each other.'),
  heading('Methods'),
  prose('Methods', 'We cast 24 gels at 20 °C in 150 mM $\\text{NaCl}$ and followed their weight for 48 h with a resolution of 0.5 mg.'),
  prose('Methods', 'The binding strength is given by'),
  { type: 'equation', chapterTitle: 'Methods', displayText: 'B=\\frac{k}{\\theta}+c', latex: 'B=\\frac{k}{\\theta}+c', spokenText: 'B equals k over theta plus c.' },
  prose('Methods', 'where $k$ is the stiffness and $\\theta$ is the temperature.'),
  heading('Results'),
  prose('Results', 'If salt acts by retarding water transport, salted gels are expected to lose weight more slowly. Fig. 1 A shows the weight over time.'),
  prose('Results', 'The two curves are indistinguishable during the first 20 h, after which the salted gels remain slightly heavier.'),
  figure(1, 'Results', '(A) Weight of gels with (blue) and without (grey) salt over time. (B) Photograph of a gel after 48 h.'),
  prose('Results', 'Water transport can therefore account for at most a small part of the effect.'),
  prose('Results', 'Fig. 2 shows where bonds form. The additional bonds in the presence of salt are located along the strands.'),
  figure(2, 'Results', 'Difference in the number of bonds (no salt − salt). Negative values are red.'),
  prose('Results', 'Salted gels kept their shape for 31.5 h and gels without salt for 12.5 h (Table 1).'),
  {
    type: 'table',
    chapterTitle: 'Results',
    figureLabel: 'Table 1',
    figureCaption: 'TABLE 1 Time until the shape is lost',
    displayText: 'TABLE 1 Time until the shape is lost',
    spokenText: 'Table 1. Time until the shape is lost.',
    assetKey: 'table_1',
    table: { rows: [['Gel', 'Time (h)'], ['Salt', '31.5'], ['No salt', '12.5']], headers: [0] },
  },
  heading('Conclusions'),
  prose('Conclusions', 'Our results suggest that salt acts by binding the strands, although binding was not measured directly.'),
  prose('Conclusions', 'All gels were small, which may exaggerate the role of the surface.'),
  { ...prose('References', '1. A. Author, On gels.'), isBoilerplate: true },
];

export const gelPaper = (id = 'gel', more = {}) => ({
  id,
  title: 'Why salted gels hold their shape',
  authors: 'A. Author, B. Author',
  venue: '',
  abstract: '',
  sourceType: 'pdf',
  sourceRef: 'gels.pdf',
  pageCount: 5,
  status: 'ready',
  mathMode: 'professor',
  figureInterludes: false,
  chapters: [{ id: 'c', title: 'Introduction', startSegmentIndex: 0, endSegmentIndex: SEGMENTS.length - 1 }],
  symbolRegistry: [],
  pronunciationGlossary: [],
  segments: SEGMENTS.map((s, index) => ({ id: `s${index}`, index, chapterId: 'c', pageNumber: 1, estimatedDurationMs: 5000, ...s })),
  estimatedDurationMs: 100_000,
  progressSegmentIndex: 0,
  createdAt: 1,
  updatedAt: 1,
  ...more,
});

const from = (passage, quote) => ({ passage, quote });
const box = (left, top, right, bottom) => ({ left, top, right, bottom });

/** What the AI answers at each step when it makes no mistakes. Every call gives a new copy to change. */
export const gelAnswers = () => ({
  plan: {
    question: 'Why does a gel hold its shape longer in salt water?',
    claims: [
      { text: 'Salt seems to act by binding the strands of the gel.', sources: [from(18, 'Our results suggest that salt acts by binding the strands')] },
      { text: 'Slower water explains at most a small part of the effect.', sources: [from(12, 'Water transport can therefore account for at most a small part of the effect')] },
    ],
    figures: [
      { passage: 11, finding: 'Both gels dry at the same rate for 20 hours.', leadsTo: 'Then what does salt do?' },
      { passage: 14, finding: 'Salt adds bonds along the strands. No salt minus salt, red is negative.', leadsTo: 'Is that enough?' },
    ],
    leftOut: [],
    boards: [
      {
        name: 'Why',
        style: 'questions',
        heading: 'What could salt do?',
        items: [{ title: 'It slows the water' }, { title: 'It binds the strands' }],
      },
    ],
    awkward: [],
    chapters: [
      {
        name: 'The question',
        tells: 'Two explanations.',
        claim: null,
        scenes: [{ kind: 'title', tells: 'The puzzle.' }, { kind: 'board', board: 'why', tells: 'The two explanations.' }],
      },
      {
        name: 'Is it the water?',
        tells: 'It is not the water.',
        claim: 2,
        scenes: [{ kind: 'figure', passage: 11, tells: 'Same rate.' }, { kind: 'board', board: 'why', settles: [{ item: 1, is: 'no' }], tells: 'The first is settled: no.' }],
      },
      {
        name: 'The answer',
        tells: 'Bonds along the strands.',
        claim: 1,
        scenes: [
          { kind: 'figure', passage: 14, tells: 'More bonds.' },
          { kind: 'numbers', tells: 'The times.' },
          { kind: 'board', board: 'why', settles: [{ item: 2, is: 'partly' }], tells: 'The second holds in part.' },
          { kind: 'statement', tells: 'The answer.' },
        ],
      },
    ],
  },
  needed: {
    conclusions: [
      { text: 'Salt seems to act by binding the strands.', sources: [from(18, 'Our results suggest that salt acts by binding the strands')] },
      { text: 'Water explains a small part at most.', sources: [from(12, 'Water transport can therefore account for at most a small part of the effect')] },
    ],
    limits: [{ on: 'the surface', text: 'The gels were small, so the surface may look too important.', sources: [from(19, 'All gels were small, which may exaggerate the role of the surface.')] }],
    words: [{ word: 'strands', is: 'the long molecules that make up the gel' }],
  },
  cover: {
    conclusions: [{ number: 1, words: 'The authors suggest that salt binds the strands', missing: '', after: '', say: '' }, { number: 2, words: 'at most a small part of the effect', missing: '', after: '', say: '' }],
    limits: [{ number: 1, tells: '8.1', words: 'All their gels were small', say: '' }],
    words: [],
  },
  weighed: {
    weight: { text: 'They build on the strands, and leave the water a small part.', sources: [from(18, 'Our results suggest that salt acts by binding the strands')] },
    ideas: [
      { number: 1, said: [from(12, 'Water transport can therefore account for at most a small part of the effect')], is: 'no', say: 'The water explains a small part at most.' },
      { number: 2, said: [from(18, 'Our results suggest that salt acts by binding the strands, although binding was not measured directly.')], is: 'partly', say: 'They suggest the strands, but nobody measured the binding.' },
    ],
  },
  notes: {
    opening: { what: 'A gel is a net of strands that holds water.', why: '', riddle: 'With salt it keeps its shape, and without salt it sags.' },
    names: [{ paper: 'gels prepared in saline', say: 'salted gels', is: 'gels made in salt water' }],
    ideas: [{ item: 1, reason: 'Salt could hold the water back.' }],
    preview: 'It leads to the strands.',
    figures: [{ passage: 11, asks: 'Does the water leave more slowly?', expect: '', read: 'Each curve is one gel getting lighter.', look: ['the two curves', 'where they part'], found: 'They lose water alike for 20 hours.', but: '', means: 'Water explains little.', next: 'What about the strands?' }],
    turn: '',
    untested: 'The binding itself was not measured.',
    answer: 'Salt seems to bind the strands.',
  },
  looks: {
    11: {
      panels: [
        { id: 'A', ...box(0, 0, 600, 1000), name: 'Weight over time', axes: 'time along the bottom, weight going up', colours: 'blue with salt, grey without' },
        { id: 'B', ...box(620, 0, 1000, 1000), name: 'A gel after 48 hours', axes: '', colours: '' },
      ],
      marks: [
        { panel: 'A', ...box(60, 100, 300, 500), label: 'together', shows: 'The curves lie on each other.' },
        { panel: 'A', ...box(450, 500, 590, 700), label: 'slightly heavier', shows: 'The blue curve is above the grey one.' },
      ],
      doubts: '',
    },
    14: { panels: [{ id: '1', ...box(0, 0, 1000, 1000), name: 'Difference in bonds', axes: '', colours: 'red: more bonds with salt' }], marks: [{ panel: '1', ...box(400, 400, 600, 600), label: 'more with salt', shows: 'Red along a strand.' }], doubts: '' },
  },
  measured: { things: [{ number: 1, where: 'at the left', seen: true, ...box(100, 100, 400, 500) }, { number: 2, where: 'at the right', seen: true, ...box(700, 400, 900, 600) }] },
  chapters: [
    [
      {
        kind: 'title',
        beats: [
          { say: 'With salt in the water, a gel keeps its shape for longer. This paper asks why.', sources: [from(1, 'Gels made in salt water hold their shape for longer than gels made in pure water, and nobody knows why')] },
          { say: 'The authors cast 24 gels, with and without salt, and weighed them for 48 hours.', sources: [from(4, 'We cast 24 gels')] },
        ],
      },
      {
        kind: 'board',
        board: 'why',
        beats: [
          {
            say: 'Two explanations have been proposed. Salt could slow the water that leaves the gel, or it could bind the strands to each other.',
            sources: [from(2, 'Two explanations have been proposed: 1) salt slows the water that leaves the gel, or 2) salt binds the strands to each other')],
            cues: [{ do: 'show', item: 1, at: 'Salt could slow' }, { do: 'show', item: 2, at: 'or it could bind' }],
          },
        ],
      },
    ],
    [
      {
        kind: 'figure',
        passage: 11,
        heading: 'Water leaves at the same rate',
        beats: [
          {
            say: 'If salt slowed the water, salted gels should lose weight more slowly. This plot follows the weight. Blue is with salt, grey is without.',
            sources: [from(9, 'salted gels are expected to lose weight more slowly'), from(11, 'Weight of gels with (blue) and without (grey) salt over time')],
            cues: [{ do: 'focus', panels: ['A'], at: 'This plot' }],
          },
          {
            say: 'For the first 20 hours the two curves can’t be told apart. After that, the salted gels stay slightly heavier.',
            sources: [from(10, 'The two curves are indistinguishable during the first 20 h, after which the salted gels remain slightly heavier')],
            cues: [{ do: 'point', mark: 1, at: 'the two curves' }, { do: 'point', mark: 2, at: 'After that' }],
          },
        ],
      },
      {
        kind: 'board',
        board: 'why',
        beats: [
          {
            say: 'So the water can account for at most a small part of the effect.',
            sources: [from(12, 'Water transport can therefore account for at most a small part of the effect')],
            cues: [{ do: 'verdict', item: 1, is: 'no', at: 'at most' }],
          },
        ],
      },
    ],
    [
      {
        kind: 'figure',
        passage: 14,
        heading: 'More bonds where there is salt',
        beats: [
          {
            say: 'This map is a difference: bonds without salt minus bonds with salt. Red therefore means more bonds with salt, and they lie along the strands.',
            sources: [from(14, 'Difference in the number of bonds (no salt − salt). Negative values are red.'), from(13, 'The additional bonds in the presence of salt are located along the strands.')],
            cues: [{ do: 'point', mark: 1, at: 'Red' }],
          },
        ],
      },
      {
        kind: 'numbers',
        heading: 'Salted gels last longer',
        items: [{ text: '31.5 h', label: 'with salt' }, { text: '12.5 h', label: 'without salt' }],
        beats: [
          {
            say: 'Salted gels kept their shape for 31.5 hours, and gels without salt for twelve point five.',
            sources: [from(15, 'Salted gels kept their shape for 31.5 h and gels without salt for 12.5 h')],
            cues: [{ do: 'show', item: 1, at: '31.5 hours' }, { do: 'show', item: 2, at: 'twelve point' }],
          },
        ],
      },
      {
        kind: 'board',
        board: 'why',
        beats: [
          {
            say: 'That speaks for the strands, but only in part, since nobody measured the binding itself.',
            sources: [from(18, 'although binding was not measured directly')],
            cues: [{ do: 'verdict', item: 2, is: 'partly', at: 'only in part' }],
          },
        ],
      },
      {
        kind: 'statement',
        text: 'Salt may hold a gel together by binding its strands.',
        strong: ['binding its strands'],
        beats: [
          { say: 'The authors suggest that salt binds the strands, though they did not measure the binding directly.', sources: [from(18, 'Our results suggest that salt acts by binding the strands, although binding was not measured directly.')] },
          { say: 'They add a limit. All their gels were small, which may exaggerate the role of the surface.', sources: [from(19, 'All gels were small, which may exaggerate the role of the surface.')] },
        ],
      },
    ],
  ],
});

/** Which step a request to the AI is for, and which passage or chapter it is about */
export function filmStepOf([system, user]) {
  const text = typeof user.content === 'string' ? user.content : user.content[0].text;
  const pictures = typeof user.content === 'string' ? 0 : user.content.filter((c) => c.type === 'image_url').length;
  const is = (words) => system.content.includes(words);
  if (is('You plan such a film')) return { step: 'plan', text, pictures };
  if (is('list what a film about it must not leave out')) return { step: 'gather', text, pictures };
  if (is('You read the finished narration')) return { step: 'cover', text, pictures };
  if (is('what its authors make of their own results')) return { step: 'weigh', text, pictures };
  if (is('You look at one figure')) return { step: 'look', at: Number(text.match(/CAPTION\n\[(\d+)\]/)[1]), text, pictures };
  if (is('You measure where things are in a picture')) return { step: 'find', at: Number(user.content[1].text.match(/passage (\d+)/)[1]), text, pictures };
  if (is('so that a circle can be drawn around')) return { step: 'measure', text, pictures };
  if (is('a pink ellipse was drawn')) return { step: 'inside', text, pictures };
  if (is('Did the circles hit?')) return { step: 'match', numbers: [...text.matchAll(/^(\d+)\. Meant for/gm)].map((m) => Number(m[1])), text, pictures };
  if (is('You study the paper for the narrator')) return { step: 'study', text, pictures };
  if (is('You are the editor of such a film')) return { step: 'edit', at: Number(text.match(/Rewrite chapter (\d+)/)[1]) - 1, text, pictures };
  if (is('You write all that the narrator says')) return { step: 'tell', text, pictures };
  if (is('You write one chapter')) return { step: 'write', at: Number(text.match(/WRITE CHAPTER (\d+)/)[1]) - 1, text, pictures };
  if (is('You check the script')) return { step: 'review', ids: [...text.split('TO JUDGE')[1].matchAll(/^(title|claim\d+|c\d+s\w+\.\w+)$/gm)].map((m) => m[1]), text, pictures };
  if (is('You correct a chapter')) return { step: 'mend', faults: [...text.split('ITS FAULTS')[1].matchAll(/^- (\S+): (.*)$/gm)].map((m) => [m[1], m[2]]), text, pictures };
  return null;
}

/**
 * An AI for `answers`, as gelAnswers gives them. `verdicts` gets the id of a beat and what is said of it, and gives a
 * fault such as "reversed: it is the other one" for one that the sceptic refuses. `changes` are its corrections by id.
 * `before` can answer in its place, with a Response where the service fails. `steps` has what it was asked.
 */
export function filmAi({ answers = gelAnswers(), verdicts = () => null, changes = {}, before = () => undefined } = {}) {
  const ai = (messages) => {
    const asked = filmStepOf(messages);
    ai.steps.push(asked);
    const other = before(asked, ai.steps);
    if (other !== undefined) return typeof other === 'string' || other instanceof Response ? other : JSON.stringify(other);
    const answer = {
      plan: () => answers.plan,
      gather: () => answers.needed,
      cover: () => answers.cover,
      weigh: () => answers.weighed,
      look: () => answers.looks[asked.at],
      find: () => {
        const { panels, marks } = answers.looks[asked.at];
        const named = [...panels.map((p) => [`panel ${p.id}`, p]), ...marks.map((m, i) => [`spot ${i + 1}`, m])];
        return { boxes: named.map(([id, { left, top, right, bottom }]) => ({ id, seen: true, left, top, right, bottom })) };
      },
      measure: () => answers.measured,
      inside: () => ({ pictures: Array.from({ length: asked.pictures }, (_, i) => ({ number: i + 1, inside: 'Two curves on top of each other.', empty: 20 })) }),
      match: () => ({ circles: asked.numbers.map((number) => ({ number, why: '', hit: answers.hits?.[number] ?? 'yes' })) }),
      study: () => answers.notes,
      edit: () => {
        const first = answers.chapters.slice(0, asked.at).flat().length;
        return { scenes: answers.chapters[asked.at].map((s, i) => ({ scene: first + i + 1, heading: s.heading, text: s.text, beats: s.beats.map((b) => ({ trouble: 'none', say: b.say })) })) };
      },
      tell: () => ({ scenes: answers.chapters.flat().map((s, i) => ({ scene: i + 1, heading: s.heading, text: s.text, beats: s.beats.map((b) => b.say) })) }),
      write: () => ({ scenes: answers.chapters[asked.at] }),
      review: () => ({
        verdicts: asked.ids.map((id) => {
          const what = asked.text.split(`\n${id}\n`)[1].split(/\n(?:title|claim\d+|c\d+s\w+\.\w+)\n/)[0];
          const why = verdicts(id, what);
          return why ? { id, proof: '', verdict: why.split(': ')[0], why: why.split(': ')[1] } : { id, proof: 'It is there.', verdict: 'ok', why: '' };
        }),
      }),
      mend: () => ({ changes: asked.faults.map(([id]) => ({ id, ...(changes[id] ?? { drop: true }) })) }),
    }[asked.step]();
    return JSON.stringify(answer);
  };
  ai.steps = [];
  return ai;
}
