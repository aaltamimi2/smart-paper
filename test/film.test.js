// Films made through the worker, with an AI that writes well, badly, or lies

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { cleanLook, cleanPlan, closerLook, lettersIn, namedIn, readJson, takeFilmStep } from '../cloudflare/film.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { filmAi, gelAnswers, gelPaper } from './support/gel.js';

const SCHEMA = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const KEY = { 'x-openrouter-key': 'stand-in' };
const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';

const realFetch = globalThis.fetch;
let env, ai, requests, hold;

beforeEach(() => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const statement = (sql, bound = []) => ({
    bind: (...args) => statement(sql, args),
    first: async () => sqlite.prepare(sql).get(...bound) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bound) }),
    run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...bound).changes } }),
  });
  const kept = new Map();
  env = {
    DB: { prepare: (sql) => statement(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) },
    BLOBS: { get: async (key) => kept.get(key) ?? null, put: async (key, value) => void kept.set(key, value), delete: async (key) => void kept.delete(key) },
  };
  ai = filmAi();
  requests = [];
  hold = null;
  globalThis.fetch = async (_url, { body }) => {
    const request = JSON.parse(body);
    requests.push(request);
    await hold;
    const answer = ai(request.messages);
    return answer instanceof Response ? answer : Response.json({ choices: [{ message: { content: answer } }] });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const handler = createWorkerHandler({
  verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who') ?? 'me@x.y' } }),
  filmWait: { most: 300, every: 10 },
});
async function api(path, method = 'GET', body = undefined, headers = KEY) {
  const response = await handler(new Request(`http://localhost/api/${path}`, { method, headers, body: body && JSON.stringify(body) }), env);
  return { status: response.status, ...(await response.json()) };
}
const film = (method, body, headers) => api('papers/gel/film', method, body, headers);
const step = (body = {}) => film('POST', { provider: 'openrouter', ...body });

async function addPaper(more) {
  await api('papers', 'POST', { paper: gelPaper('gel', more) });
  for (const key of ['figure_1', 'figure_2']) await api(`papers/gel/assets/${key}`, 'PUT', { kind: 'figure', width: 900, height: 500, dataUrl: PICTURE });
}

/** Sends the request again until there is a film */
async function make(body) {
  const progress = [];
  for (let i = 0; i < 30; i++) {
    const answer = await step(i ? {} : body);
    assert.equal(answer.status, 200, answer.error);
    if (answer.film) return { film: answer.film, progress };
    progress.push(answer.progress);
  }
  throw new Error(`No film after 30 steps: ${JSON.stringify(progress.at(-1))}`);
}

const saysOf = (made) => made.scenes.flatMap((s) => s.beats.map((b) => b.say));
const stepsOf = (name) => ai.steps.filter((s) => s.step === name);

test('a film is made step by step, and stays with its paper until one of them is deleted', async () => {
  await addPaper();
  assert.deepEqual(await film('GET', undefined, {}), { status: 200, film: null, progress: null });
  const made = await make();
  assert.deepEqual(made.film.scenes.map((s) => s.kind), ['title', 'board', 'figure', 'board', 'figure', 'numbers', 'statement']);
  assert.deepEqual([made.film.paperId, made.film.model, made.film.title], ['gel', 'meta/muse-ember-1.1', 'Why does a gel hold its shape longer in salt water?']);
  assert.ok(made.progress.every((p, i) => p.done < 1 && p.doing && (!i || p.done >= made.progress[i - 1].done)), 'it only goes forward');
  assert.equal(stepsOf('look')[0].pictures, 1);
  assert.deepEqual(stepsOf('review').map((s) => s.pictures).sort(), [0, 1, 1]);
  assert.match(stepsOf('look')[0].text, /\[10\].*indistinguishable/, 'with the passages about the figure');
  assert.equal(stepsOf('mend').length, 0);

  // The board that comes back is the same one, and the circle is where it was seen
  const [, board, plot, back] = made.film.scenes;
  assert.deepEqual(back.items, board.items);
  assert.deepEqual(plot.beats[1].cues[0], { do: 'point', panel: 'A', box: [0.1, 0.1, 0.4, 0.4], label: 'together', at: 'the two curves' });

  const { film: saved, progress } = await film('GET', undefined, {});
  assert.deepEqual([saved, progress], [made.film, null]);
  const asked = requests.length;
  assert.deepEqual((await step()).film, made.film, 'what is there is not made again');
  assert.equal(requests.length, asked);
  assert.equal((await film('GET', undefined, { 'x-who': 'other@x.y' })).status, 404);

  assert.deepEqual(await film('DELETE'), { status: 200, deleted: true });
  assert.equal((await film('GET')).film, null);
  await make();
  assert.equal((await api('papers/gel', 'DELETE')).deleted, true);
  assert.equal(Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM paper_films').first()).n), 0);
});

test('without a key nothing is asked, and the preview says why it has none', async () => {
  await addPaper();
  const refused = await film('POST', {}, {});
  assert.equal(refused.status, 400);
  assert.match(refused.error, /needs an AI key/);
  const store = { getFilm: async () => ({ film: null, work: null }) };
  await assert.rejects(takeFilmStep({ store, headers: new Headers(), env: { AGENT_PREVIEW_HOST: 'true' } }), { status: 400, message: /none on purpose/ });
  assert.equal(requests.length, 0);
});

test('the reader’s own document goes to an AI only when they said so', async () => {
  await addPaper({ sourceRef: 'draft.docx' });
  const refused = await step();
  assert.equal(refused.status, 403);
  assert.equal(requests.length, 0);
  assert.equal((await step({ ownDocument: true })).status, 200);
  assert.equal((await step()).status, 200, 'it was said once');
});

test('two devices never pay twice, and the second one waits for the first', async () => {
  await addPaper();
  let release;
  hold = new Promise((resolve) => (release = resolve));
  const first = step();
  while (!requests.length) await new Promise((resolve) => setTimeout(resolve, 2));
  const tired = await step();
  const second = step();
  assert.deepEqual([tired.film, tired.progress.doing], [null, 'Reading the paper'], 'it answers before the request gets too long');
  release();
  assert.deepEqual((await first).progress, (await second).progress);
  assert.equal(requests.length, 1);
});

test('a step that fails can be tried again, and finished ones are kept', async () => {
  await addPaper();
  await step();
  // One of the two pictures gets no answer
  const good = filmAi();
  ai = Object.assign((messages) => (good(messages), good.steps.at(-1).step === 'look' && good.steps.at(-1).at === 14 ? new Response('', { status: 402 }) : filmAi()(messages)), { steps: good.steps });
  assert.equal((await step()).status, 200, 'the other one came to something');
  const failed = await step();
  assert.equal(failed.status, 502);
  assert.match(failed.error, /no credit/);
  assert.equal((await film('GET')).progress.doing, 'Looking at Figure 2');
  ai = filmAi();
  await make();
  assert.deepEqual(ai.steps.filter((s) => s.step === 'plan' || s.step === 'look').map((s) => s.at), [14]);
});

test('an answer that can’t be read is asked for again, and the reader hears of it only in the end', async () => {
  await addPaper();
  let failures = 2;
  ai = filmAi({ before: ({ step: name }) => (name === 'plan' && failures-- > 0 ? 'Sure! Here is your film: {"question": "Why' : undefined) });
  await make();
  assert.equal(stepsOf('plan').length, 3);
  await film('DELETE');
  ai = filmAi({ before: () => 'I would rather chat.' });
  assert.deepEqual([(await step()).status, (await step()).status, (await step()).status], [200, 200, 502]);
  assert.equal((await film('GET')).progress.doing, 'Reading the paper');
});

test('a film that is made again takes the place of the old one only when it is done', async () => {
  await addPaper();
  const { film: old } = await make();
  ai = filmAi({ before: () => new Response('', { status: 401 }) });
  assert.equal((await step({ again: true })).status, 502);
  assert.deepEqual((await film('GET')).film, old, 'the first step failed, so nothing has changed');
  ai = filmAi();
  assert.equal((await step({ again: true })).film, null);
  assert.equal((await step({ again: true })).progress.done > 0.3, true, 'sent twice, it goes on and doesn’t start anew');
  const { film: next } = await make();
  assert.ok(next.madeAt > old.madeAt);
});

test('a film deleted while it is made does not come back', async () => {
  await addPaper();
  let release;
  hold = new Promise((resolve) => (release = resolve));
  const working = step();
  while (!requests.length) await new Promise((resolve) => setTimeout(resolve, 2));
  await film('DELETE');
  release();
  assert.deepEqual(await working, { status: 200, film: null, progress: null });
  assert.equal((await film('GET')).progress, null);
});

/** What is said when one beat is replaced, and what the correction then is */
async function withLie({ lie, sources, verdicts, change }) {
  await addPaper();
  const answers = gelAnswers();
  const beat = answers.chapters[1][0].beats[1];
  beat.say = lie;
  if (sources) beat.sources = sources;
  ai = filmAi({ answers, verdicts, changes: change ? { 'c2s1.beat2': change } : {} });
  const made = await make();
  return { said: saysOf(made.film), film: made.film };
}
const TRUE_SOURCES = [{ passage: 10, quote: 'the salted gels remain slightly heavier' }];

test('a wrong number is found by code, and corrected', async () => {
  const good = { say: 'After the first 20 hours, the salted gels stay slightly heavier.', sources: [{ passage: 10, quote: 'during the first 20 h, after which the salted gels remain slightly heavier' }] };
  const { said } = await withLie({ lie: 'After 30 hours, the salted gels stay slightly heavier.', change: good });
  assert.deepEqual(stepsOf('mend')[0].faults, [['c2s1.beat2', '"30 hours" is not in the passages that are named as sources']]);
  assert.ok(said.includes(good.say));
  assert.ok(!said.some((s) => s.includes('30 hours')));
  assert.deepEqual(stepsOf('review').at(-1).ids, ['c2s1.beat2'], 'only what is new is judged again');
});

test('an invented quote goes, when the correction is no better', async () => {
  const invented = [{ passage: 10, quote: 'salt makes every gel dry at exactly half the speed' }];
  const lie = 'With salt, every gel dries more slowly.';
  const { said, film: made } = await withLie({ lie, sources: invented, change: { say: lie, sources: invented } });
  assert.ok(!said.includes(lie));
  assert.equal(made.scenes[2].beats.length, 1, 'the rest of the scene stays');
});

test('a swapped direction is found by the sceptic, and corrected or dropped', async () => {
  const lie = 'After that, the gels without salt stay slightly heavier.';
  const verdicts = (id, what) => (what.includes('without salt stay') ? 'reversed: the salted gels are the heavier ones' : null);
  const good = { say: 'After that, the salted gels stay slightly heavier.', sources: TRUE_SOURCES };
  const { said } = await withLie({ lie, verdicts, change: good });
  assert.deepEqual(stepsOf('mend')[0].faults, [['c2s1.beat2', 'reversed: the salted gels are the heavier ones']]);
  assert.ok(said.includes(good.say) && !said.includes(lie));

  await api('papers/gel', 'DELETE');
  const stubborn = await withLie({ lie, verdicts, change: { say: lie, sources: TRUE_SOURCES } });
  assert.ok(!stubborn.said.includes(lie));
});

test('a beat that the sceptic doesn’t mention counts as not checked', async () => {
  await addPaper();
  ai = filmAi({
    before: (asked) =>
      asked.step === 'review' ? { verdicts: asked.ids.filter((id) => id !== 'c2s1.beat2').map((id) => ({ id, verdict: 'ok' })) } : undefined,
  });
  const { film: made } = await make();
  assert.equal(made.scenes[2].beats.length, 1);
});

test('a figure that lost all its beats is shown with its caption, and one that the plan forgot gets a place', async () => {
  await addPaper();
  const answers = gelAnswers();
  answers.plan.chapters[2].scenes.shift();
  answers.plan.leftOut = [{ passage: 14, why: '' }];
  ai = filmAi({ answers, verdicts: (id) => (id.startsWith('c2s1.beat') ? 'unsupported: no' : null) });
  const { film: made } = await make();
  assert.match(stepsOf('write')[1].text, /Its scenes, in this order:\n1\. figure, passage 11.*\n2\. figure, passage 14/);
  const plot = made.scenes.find((s) => s.segment === 11);
  assert.deepEqual([plot.beats.length, plot.panels.length], [1, 2]);
  assert.match(plot.beats[0].say, /^Figure 1/);
});

test('a chapter without one of its figures is sent back for it', async () => {
  await addPaper();
  const answers = gelAnswers();
  const [missing] = answers.chapters[2].splice(0, 1);
  ai = filmAi({ answers, changes: { c3s3: { scene: missing } } });
  const { film: made } = await make();
  assert.deepEqual(stepsOf('mend')[0].faults.map(([id]) => id), ['c3s3']);
  assert.deepEqual(made.scenes.slice(-3).map((s) => s.kind), ['figure', 'numbers', 'statement']);
  assert.ok(stepsOf('review').at(-1).ids.includes('c3s3.beat1'), 'and is judged like the others');
});

test('when hardly anything holds, there is no film, and it is written anew', async () => {
  await addPaper();
  ai = filmAi({ verdicts: () => 'unsupported: no' });
  await assert.rejects(make(), /held up/);
  ai = filmAi();
  await make();
  assert.equal(stepsOf('plan').length, 0, 'the plan is kept');
});

test('LaTeX that the model forgot to escape is read', () => {
  const read = readJson('```json\n{"a": "$\\theta = \\frac{1}{2}$ and \\"so\\"", "b": "\\\\nu \\nu \\{x\\}", "c": "one\\ntwo"}\n```');
  assert.deepEqual(read, { a: '$\\theta = \\frac{1}{2}$ and "so"', b: '\\nu \\nu \\{x\\}', c: 'one\ntwo' });
  assert.deepEqual(readJson('{"list": [1, 2,],\n "text": "over two\nlines",}'), { list: [1, 2], text: 'over two lines' });
  assert.throws(() => readJson('no'), { status: 502 });
});

test('numbers in quotation marks, panels by their full names and counting from 0 do no harm', async () => {
  await addPaper();
  const answers = gelAnswers();
  const [plot, board] = answers.chapters[1];
  plot.passage = '[11]';
  plot.beats[0].cues = [{ do: 'focus', panels: 'Panel A', at: 'This plot' }];
  plot.beats[1].cues = [{ do: 'point', mark: '0', at: 'the two curves' }, { do: 'point', mark: '1', at: 'After that' }];
  plot.beats[1].sources[0].passage = '10';
  board.beats[0].cues[0].item = '0';
  answers.plan.chapters[1].scenes[0].passage = '11';
  ai = filmAi({ answers });
  const { film: made } = await make();
  const clean = filmAi();
  ai = clean;
  await film('DELETE');
  const { film: usual } = await make();
  assert.deepEqual(made.scenes, usual.scenes);
});

test('the sceptic is told of hedges that went missing and causes that came in', () => {
  const look = (say, quote) => closerLook({ say, sources: [{ segment: 1, quote }] });
  assert.match(look('Salt binds the strands.', 'salt may bind the strands'), /the source says "may"/);
  assert.match(look('Salt binds, so the gel holds.', 'salt binds and the gel holds'), /the narrator says "so"/);
  assert.equal(look('Salt may bind the strands.', 'this suggests that salt binds the strands'), '');
});

test('boxes are read as thousandths, fractions or pixels', () => {
  const look = (left, top, right, bottom, size) => cleanLook({ panels: [{ id: 'A', left, top, right, bottom, name: 'x' }] }, { boxes: [{ id: 'panel A', left, top, right, bottom }] }, size).panels[0].box;
  const size = { width: 700, height: 500 };
  assert.deepEqual(look(0, 0, 500, 1000, size), [0, 0, 0.5, 1]);
  assert.deepEqual(look(0, 0, 0.5, 1, size), [0, 0, 0.5, 1]);
  assert.deepEqual(look(70, 0, 700, 500, size), [0.1, 0, 0.9, 1]);
  assert.deepEqual(look(0, 0, 1400, 900, { width: 1400, height: 900 }), [0, 0, 1, 1]);
});

test('a spot that isn’t found again is not pointed at, and a panel is as large as both looks had it', () => {
  const at = (left, top, right, bottom) => ({ left, top, right, bottom });
  const raw = {
    panels: [{ id: '(A)', ...at(0, 0, 500, 1000) }, { id: 'B', ...at(500, 0, 1000, 1000) }, { id: 'x', ...at(100, 100, 200, 200) }],
    marks: [{ panel: 'A', ...at(100, 100, 200, 200), label: 'peak' }, { panel: 'A', ...at(100, 600, 200, 700), label: 'dip' }, { panel: 'B', ...at(600, 100, 700, 200), label: 'gap' }],
  };
  const again = { boxes: [{ id: 'panel A', ...at(0, 0, 400, 900) }, { id: 'panel B', ...at(0, 0, 100, 100) }, { id: 'spot 1', ...at(120, 90, 210, 190) }, { id: 'spot 2', ...at(800, 100, 900, 200) }, { id: 'spot 3', seen: false }] };
  const { panels, marks } = cleanLook(raw, again, { width: 1000, height: 800 }, '(A) One. (B) Two.');
  assert.deepEqual(panels.map((p) => [p.id, p.box]), [['A', [0, 0, 0.5, 1]], ['B', [0, 0, 1, 1]]]);
  assert.deepEqual(marks.map((m) => m.label), ['peak']);
  assert.deepEqual([...lettersIn('(A and B) Maps. (D)–(F) Cells (blue).')].sort(), ['a', 'b', 'd', 'e', 'f']);
});

test('a plan without proof for its claims is no plan', () => {
  const { plan } = gelAnswers();
  plan.claims.forEach((c) => (c.sources = [{ passage: 1, quote: 'salt cures everything in the world' }]));
  assert.throws(() => cleanPlan(plan, gelPaper()), { status: 502 });
});

test('the passages about a figure are found by every way to name it', () => {
  const named = (text) => [...namedIn(text)];
  assert.deepEqual(named('Fig. 4, A and B shows the distributions, and Fig. 4C the difference.'), ['f4']);
  assert.deepEqual(named('See Figs. 2, 4 and 6–8, Table 1 and Figure S3a.'), ['f2', 'f4', 'f6', 'f7', 'f8', 't1', 'fs3']);
  assert.deepEqual(named('Figure 12 shows 3 cells, a figure of speech.'), ['f12']);
});
