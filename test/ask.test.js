// How the sources of a question across a project are picked and laid out

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callSources, chooseModel, layOutSources, notesForModel, passagesOf } from '../cloudflare/ask.js';
import { searchWords } from '../src/lib/searchWords.ts';

const prose = (chapterTitle, displayText) => ({ type: 'prose', chapterTitle, displayText });

test('the chosen model answers when it has a key, else another one that does', () => {
  const headers = new Headers({ 'x-gemini-key': 'g', 'x-openai-key': 'o' });
  assert.equal(chooseModel(headers, {}, 'openai').provider, 'openai');
  assert.equal(chooseModel(headers, {}, 'openrouter').provider, 'gemini');
  assert.equal(chooseModel(headers, { OPENROUTER_API_KEY: 'r' }, 'openrouter').key, 'r');
  assert.equal(chooseModel(new Headers(), {}, 'gemini'), null);
});

test('words are compared without plurals, capitals and filler', () => {
  assert.deepEqual(searchWords('What do the Force fields of these analyses use?'), ['force', 'field', 'analyse']);
});

test('passages keep their section and the number of their first segment', () => {
  const passages = passagesOf({
    segments: [
      { type: 'heading', chapterTitle: 'Methods', displayText: 'Methods' },
      prose('Methods', 'One.'),
      { type: 'equation', chapterTitle: 'Methods', latex: 'E=mc^2' },
      { type: 'figure', chapterTitle: 'Methods', figureLabel: 'Figure 1', figureCaption: 'A box.' },
      prose('Results', 'Two.'),
      { ...prose('Results', 'Page 3 of 9'), isBoilerplate: true },
    ],
  });
  assert.deepEqual(passages.map((p) => [p.at, p.label]).toSorted((a, b) => a[0] - b[0]), [
    [1, 'Methods'],
    [3, 'Figure 1'],
    [4, 'Results'],
  ]);
  assert.match(passages.find((p) => p.at === 1).text, /One\. \$E=mc\^2\$/);
});

test('an abstract goes along once, and text that was put under its name by mistake is not left out', () => {
  const passages = passagesOf({
    abstract: 'We train a model that plans in the space of its own predictions, and it needs ten times less data.',
    segments: [
      { type: 'heading', chapterTitle: 'Abstract', displayText: 'Abstract' },
      prose('Abstract', 'We train a model that plans in the space of its own predictions, and it needs ten times less data.'),
      prose('Abstract', 'I. INTRODUCTION Direct mode reaches 87.44 percent on the first task and 97.33 on the third.'),
      { type: 'equation', chapterTitle: 'Abstract', displayText: '', latex: 'L = |x - y|' },
    ],
  });
  assert.equal(passages.length, 1);
  assert.match(passages[0].text, /87\.44/);
  assert.match(passages[0].text, /L = \|x - y\|/);
  assert.doesNotMatch(passages[0].text, /ten times less data/);
});

test('of a project too long to send, what fits the question goes along, and something of every paper', () => {
  const paper = (id, special) => ({
    id,
    title: `Paper ${id}`,
    abstract: 'Short.',
    notes: [],
    exchanges: [],
    passages: Array.from({ length: 300 }, (_, i) => ({
      at: i,
      label: i === 299 ? 'Conclusions' : 'Body',
      text: `${i === 150 ? special : 'Ordinary filler text about nothing in particular.'} ${'x'.repeat(800)}`,
    })),
  });
  const papers = [paper('a', 'The dielectric constant is 80.'), paper('b', 'Pressure is held at one bar.')];
  const { text, sources } = layOutSources(papers, 'What dielectric constant do they use?');
  assert.ok(text.length < 130_000);
  assert.match(text, /The dielectric constant is 80/);
  assert.ok(sources.some((s) => s.paperId === 'b' && s.label === 'Conclusions'));
  assert.equal(new Set(sources.map((s) => s.key)).size, sources.length);
});

test('the model gets the notes in the order of the paper, and knows who made them and how', () => {
  const at = (i) => ({ from: [i, 0], to: [i, 4] });
  const text = notesForModel(
    [
      { quote: 'late', note: 'typed', place: at(9) },
      { quote: 'early', note: 'spoken', place: at(1), via: 'voice' },
      { quote: 'open', note: 'found', place: at(4), via: 'call', by: 'ai' },
      { quote: 'marked', note: '', place: at(2) },
      { quote: 'a table', note: 'why?', place: { block: 'table_1' } },
    ],
    4
  );
  assert.deepEqual(text.split('\n'), [
    '- highlighted "early" and said "spoken"',
    '- highlighted "marked"',
    '- (on the passage they are at) the AI noted "found" on "open"',
    '- highlighted "late" and wrote "typed"',
    '- highlighted "a table" and wrote "why?"',
  ]);
});

test('calls go along as thoughts with their answers, and as what the checks found', () => {
  const place = { segmentIndex: 4, label: 'Methods' };
  const call = {
    turns: [
      { id: 'a', role: 'user', text: 'Is the time step too long?', place },
      { id: 'b', role: 'assistant', text: 'It is 20 fs.' },
      { id: 'c', role: 'assistant', text: 'That is usual.' },
      { id: 'd', role: 'user', text: 'Compare with Souza.', noteId: 'n1', place },
      { id: 'e', role: 'assistant', text: 'The check is done.', findingId: 'f' },
    ],
    findings: [
      { status: 'done', request: 'Is 20 fs usual?', headline: 'Yes.', text: 'Most use it [S1, S2].', place },
      { status: 'working', request: 'Another', headline: '', text: '' },
    ],
  };
  const items = callSources(call);
  assert.deepEqual(
    items.map(({ kind, at, text }) => [kind, at, text]),
    [
      ['call', 4, '"Is the time step too long?" Answer then: It is 20 fs. That is usual.'],
      ['check', 4, '"Is 20 fs usual?" Result: Yes. Most use it.'],
    ]
  );
  const paper = { id: 'a', title: 'A', notes: [], exchanges: items, passages: [] };
  const { text, sources } = layOutSources([paper], 'What about the time step?');
  assert.match(text, /\[S1\] Said in a voice call \(Methods\)/);
  assert.deepEqual(sources.map((s) => [s.kind, s.at]), [['call', '4'], ['check', '4']]);
});
