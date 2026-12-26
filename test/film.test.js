// Films made step by step, with an AI that writes well, badly, or lies. How the app has one made is in filmRoom.test.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { readJson } from '../cloudflare/ask.js';
import { cleanLook, cleanPlan, closerLook, lettersIn, placeOf, stiffSpots, takeFilmStep } from '../cloudflare/film.js';
import { createCloudflareStore } from '../cloudflare/store.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { guideAsCode } from '../scripts/film-guide.mjs';
import { namedIn } from '../src/lib/film/check.ts';
import { filmAi, gelAnswers, gelPaper } from './support/gel.js';
import { createBlobs, createDatabase } from './support/storage.js';

const KEY = { 'x-openrouter-key': 'stand-in' };
const PICTURE = Buffer.from('iVBORw0KGgo=', 'base64');

const realFetch = globalThis.fetch;
let env, ai, requests, hold;

beforeEach(() => {
  env = { DB: createDatabase().DB, BLOBS: createBlobs() };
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
});
async function api(path, method = 'GET', body = undefined, headers = KEY) {
  const response = await handler(new Request(`http://localhost/api/${path}`, { method, headers, body: body && JSON.stringify(body) }), env);
  return { status: response.status, ...(await response.json()) };
}
const film = (method, body, headers) => api('papers/gel/film', method, body, headers);
const deleteFilm = () => env.DB.prepare('DELETE FROM paper_films').run();
/** The next step, as the film's room takes it, and as the answer that the app gets */
const step = (options = {}) =>
  takeFilmStep({ store: createCloudflareStore(env), ownerId: 'me@x.y', paperId: 'gel', model: { provider: 'openrouter', maker: 'OpenRouter', name: 'meta/muse-ember-1.1', key: 'stand-in' }, wait: { most: 300, every: 10 }, ...options }).then(
    (state) => ({ status: 200, ...state }),
    ({ status, message }) => ({ status, error: message })
  );

async function addPaper(more) {
  await api('papers', 'POST', { paper: gelPaper(more) });
  const headers = { 'Content-Type': 'image/png', 'X-Asset-Width': '900', 'X-Asset-Height': '500' };
  for (const key of ['figure_1', 'figure_2']) await handler(new Request(`http://localhost/api/papers/gel/assets/${key}`, { method: 'PUT', headers, body: PICTURE }), env);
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
  assert.deepEqual(made.film.scenes.map((s) => s.kind), ['title', 'board', 'figure', 'board', 'figure', 'numbers', 'board', 'statement']);
  assert.deepEqual([made.film.paperId, made.film.model, made.film.title], ['gel', 'meta/muse-ember-1.1', 'Why does a gel hold its shape longer in salt water?']);
  assert.ok(made.progress.every((p, i) => p.done < 1 && p.doing && (!i || p.done >= made.progress[i - 1].done)), 'it only goes forward');
  assert.equal(stepsOf('look')[0].pictures, 1);
  assert.deepEqual(stepsOf('review').map((s) => s.pictures).sort(), [0, 1, 1]);
  assert.match(stepsOf('look')[0].text, /\[10\].*indistinguishable/, 'with the passages about the figure');
  assert.deepEqual(stepsOf('mend').flatMap((s) => s.faults), []);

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

  await deleteFilm();
  assert.equal((await film('GET')).film, null);
  await make();
  assert.equal((await api('papers/gel', 'DELETE')).deleted, true);
  assert.equal(Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM paper_films').first()).n), 0);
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
  assert.deepEqual(ai.steps.map((s) => s.step), ['plan', 'gather']);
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
  await deleteFilm();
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
  assert.equal((await step({ again: true })).progress.done > 0.2, true, 'sent twice, it goes on and doesn’t start anew');
  const { film: next } = await make();
  assert.ok(next.madeAt > old.madeAt);
});

test('a film deleted while it is made does not come back', async () => {
  await addPaper();
  let release;
  hold = new Promise((resolve) => (release = resolve));
  const working = step();
  while (!requests.length) await new Promise((resolve) => setTimeout(resolve, 2));
  await deleteFilm();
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
  assert.match(stepsOf('write')[1].text, /scenes and beats:\n1\. figure, passage 11.*\n(?: .*\n)*2\. figure, passage 14/);
  const plot = made.scenes.find((s) => s.segment === 11);
  assert.deepEqual([plot.beats.length, plot.panels.length], [1, 2]);
  assert.match(plot.beats[0].say, /^Figure 1/);
});

test('a chapter without one of its figures is sent back for it', async () => {
  await addPaper();
  const answers = gelAnswers();
  const [missing] = answers.chapters[2].splice(0, 1);
  ai = filmAi({ answers, changes: { c3s4: { scene: missing } } });
  const { film: made } = await make();
  assert.deepEqual(stepsOf('mend')[0].faults.map(([id]) => id), ['c3s4']);
  assert.deepEqual(made.scenes.slice(-4).map((s) => s.kind), ['figure', 'numbers', 'board', 'statement']);
  assert.ok(stepsOf('review').at(-1).ids.includes('c3s4.beat1'), 'and is judged like the others');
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
  await deleteFilm();
  const { film: usual } = await make();
  assert.deepEqual(made.scenes, usual.scenes);
});

test('the sceptic is told of hedges that went missing and causes that came in', () => {
  const look = (say, quote) => closerLook({ say, sources: [{ segment: 1, quote }] });
  assert.match(look('Salt binds the strands.', 'salt may bind the strands'), /the source says "may"/);
  assert.match(look('Salt binds, so the gel holds.', 'salt binds and the gel holds'), /the narrator says "so"/);
  assert.match(look('Salt binds the strands.', 'we conclude that salt binds the strands'), /tells it as a fact/);
  assert.equal(look('The authors conclude that salt binds.', 'we conclude that salt binds the strands'), '');
  assert.match(look('There is no attraction.', 'we see no specific attraction'), /only with the word "specific"/);
  assert.equal(look('There is no specific attraction.', 'we see no specific attraction'), '');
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

test('a spot that isn’t found again is not pointed at, and the second look says where things are', () => {
  const at = (left, top, right, bottom) => ({ left, top, right, bottom });
  const raw = {
    panels: [{ id: '(A)', ...at(0, 0, 500, 1000) }, { id: 'B', ...at(500, 0, 1000, 1000) }, { id: 'x', ...at(100, 100, 200, 200) }],
    marks: [{ panel: 'A', ...at(100, 100, 200, 200), label: 'peak' }, { panel: 'A', ...at(100, 600, 200, 700), label: 'dip' }, { panel: 'B', ...at(600, 100, 700, 200), label: 'gap' }, { panel: 'A', ...at(300, 300, 340, 400), label: 'end' }],
  };
  const again = { boxes: [{ id: 'panel A', ...at(0, 0, 400, 900) }, { id: 'panel B', ...at(0, 0, 100, 100) }, { id: 'spot 1', ...at(120, 90, 210, 190) }, { id: 'spot 2', ...at(800, 100, 900, 200) }, { id: 'spot 3', seen: false }, { id: 'spot 4', ...at(330, 300, 380, 400) }] };
  const { panels, marks } = cleanLook(raw, again, { width: 1000, height: 800 }, '(A) One. (B) Two.');
  assert.deepEqual(panels.map((p) => [p.id, p.box]), [['A', [0, 0, 0.4, 0.9]], ['B', [0, 0, 1, 1]]]);
  assert.deepEqual(marks.map((m) => [m.label, m.box]), [['peak', [0.3, 0.1, 0.225, 0.1111]]]);
  assert.deepEqual([...lettersIn('(A and B) Maps. (D)–(F) Cells (blue).')].sort(), ['a', 'b', 'd', 'e', 'f']);
});

/** Makes a film with a stand-in for its drawings, and notes what was to be drawn at which step */
async function makeDrawing(data = () => 'QUJD') {
  const asked = [];
  const draw = (picture, parts) => (asked.push({ width: picture.meta.width, parts }), data() && parts.map(data));
  for (let i = 0; i < 30; i++) {
    const answer = await step({ draw });
    assert.equal(answer.status, 200, answer.error);
    if (answer.film) return { film: answer.film, asked };
  }
  throw new Error('No film after 30 steps');
}
const pointsOf = (made) => made.scenes.filter((s) => s.kind === 'figure').map((s) => s.beats.flatMap((b) => (b.cues ?? []).filter((c) => c.do === 'point')));

test('every circle is measured from close by, and one that misses goes', async () => {
  await addPaper();
  ai = filmAi({ answers: { ...gelAnswers(), hits: { 2: 'no' } } });
  const { film: made, asked } = await makeDrawing();
  const [[panel], spots, circles] = asked.map((d) => d.parts).filter((parts) => parts[0].crop[2] < 0.7);
  assert.equal(asked[0].width, 900, 'the stored picture');
  assert.deepEqual([panel.ring, panel.crop.map((n) => Math.round(n * 100))], [null, [0, 0, 62, 100]], 'with a little of what is around it');
  assert.ok(circles[0].ring[0] > 0.06 && circles[0].ring[0] < 0.063, 'the box is one of the whole picture');
  assert.equal(spots.length, 1, 'only a small one is measured twice');
  assert.match(stepsOf('measure').find((s) => s.pictures === 1 && !s.text.includes('1. in')).text, /^THE THINGS\n2\. in picture 1: /);
  const [x, y, w] = spots[0].crop;
  const { ring: found } = circles[1];
  assert.ok(Math.abs(found[0] - (x + 0.7 * w)) < 0.001 && w < 0.5 && y > 0, 'its place in there is one in the picture');
  const [first, second] = pointsOf(made);
  assert.deepEqual(first.map((c) => [c.label, c.box.map((n) => Math.round(n * 100))]), [['together', [10, 10, 31, 40]]]);
  assert.equal(second.length, 1);
  assert.doesNotMatch(stepsOf('inside').map((s) => s.text).join(), /together|heavier/, 'whoever looks isn’t told what it should be');
  assert.doesNotMatch(stepsOf('write').map((s) => s.text).join(), /slightly heavier": /, 'the writer can’t point there any more');
});

test('a film doesn’t wait for circles that nobody can draw', async () => {
  await addPaper();
  const { film: made } = await makeDrawing(() => null);
  assert.deepEqual(pointsOf(made).map((p) => p.length), [2, 1]);
  assert.equal(stepsOf('measure').length + stepsOf('inside').length, 0);

  await deleteFilm();
  ai = filmAi({ before: (asked) => (asked.step === 'inside' ? 'no idea' : undefined) });
  assert.deepEqual(pointsOf((await makeDrawing()).film).map((p) => p.length), [0, 0], 'and one that can’t be judged isn’t shown');
});

test('a slow answer holds up only what needs it', async () => {
  await addPaper();
  let release;
  const slow = new Promise((resolve) => (release = resolve));
  const answer = globalThis.fetch;
  let isHeld = false;
  globalThis.fetch = async (...request) => {
    const response = await answer(...request);
    if (ai.steps.at(-1).step === 'measure' && !isHeld) {
      isHeld = true;
      await slow;
    }
    return response;
  };
  const heard = [];
  const making = step({ draw: (_, parts) => parts.map(() => 'QUJD'), goesOn: () => true, tell: ({ progress }) => heard.push(progress.done) });
  const written = () => stepsOf('write').map((s) => s.text.match(/WRITE CHAPTER (\d)/)[1]).sort();
  for (let i = 0; i < 400 && stepsOf('review').length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  // One picture has no circles yet, so its chapter waits. The others are written and checked.
  assert.deepEqual([written(), stepsOf('review').length], [['1', '3'], 2]);
  release();
  const { film: made } = await making;
  assert.equal(made.scenes.length, 8);
  assert.deepEqual(written(), ['1', '2', '3']);
  assert.ok(heard.length > 10, 'it says how far it is after every answer');
});

test('no more than five questions are out at once', async () => {
  await addPaper();
  const answer = globalThis.fetch;
  let [now, most] = [0, 0];
  globalThis.fetch = async (...request) => {
    most = Math.max(most, ++now);
    await new Promise((resolve) => setTimeout(resolve, 3));
    now--;
    return answer(...request);
  };
  assert.ok((await step({ draw: (_, parts) => parts.map(() => 'QUJD'), goesOn: () => true })).film);
  assert.ok(most > 2 && most <= 5, `${most} at once`);
});

test('a film that takes long keeps its turn for as long as results come', async () => {
  await addPaper();
  const store = createCloudflareStore(env);
  const { turn } = await store.beginFilmTurn('me@x.y', 'gel', 20);
  const next = await store.saveFilmWork('me@x.y', 'gel', turn, {}, 60_000);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(await store.beginFilmTurn('me@x.y', 'gel', 20), null, 'nobody else may go on with it');
  assert.equal(await store.saveFilmWork('me@x.y', 'gel', turn, {}, 60_000), null, 'the old turn is over');
  await store.endFilmTurn('me@x.y', 'gel', next);
  assert.ok(await store.beginFilmTurn('me@x.y', 'gel', 20));
});

test('the narration is written as a whole, and every chapter gets its own part of it', async () => {
  await addPaper();
  await make();
  assert.deepEqual(ai.steps.map((s) => s.step).slice(0, 16), ['plan', 'gather', 'weigh', 'look', 'look', 'find', 'find', 'study', 'tell', 'edit', 'edit', 'edit', 'cover', 'write', 'write', 'write']);
  const [{ text }] = stepsOf('tell');
  assert.match(text, /Colours: blue with salt, grey without/, 'with what the pictures show');
  assert.match(text, /board "why": The two explanations\. Its items come in: 1\. It slows the water; 2\. It binds the strands/);
  assert.match(text, /board "why": The first is settled: no\. The board comes back\. It settles item 1: "no"/);
  const [first, second] = stepsOf('write').map((s) => s.text.split('WRITE CHAPTER')[1]);
  assert.match(first, /beat: The authors cast 24 gels/);
  assert.match(second, /beat: For the first 20 hours/);
  assert.doesNotMatch(second, /24 gels/);
});

test('the narrator tells it from notes, and every chapter is read aloud and written again', async () => {
  await addPaper();
  const better = 'Take the water first. If salt slowed it, salted gels should lose weight more slowly.';
  const edits = (change) => (asked) => {
    if (asked.step !== 'edit' || asked.at !== 1) return undefined;
    return { scenes: change(gelAnswers().chapters[1].map((s, i) => ({ scene: i + 3, heading: s.heading, beats: s.beats.map((b) => ({ trouble: 'none', say: b.say })) }))) };
  };
  ai = filmAi({ before: edits(([figure, board]) => [{ ...figure, beats: [{ trouble: 'Why this?', say: better }, figure.beats[1]] }, board]) });
  await make();
  const [{ text: told }] = stepsOf('tell');
  assert.match(told, /What to call things\n- "salted gels" for "gels prepared in saline"/);
  assert.match(told, /asks: Does the water leave more slowly\?/);
  assert.match(told, /look: the two curves Then: where they part/);
  assert.doesNotMatch(told, /to expect/, 'what was left empty is left out');
  const edited = stepsOf('edit').find((s) => s.at === 1).text;
  assert.match(edited, /Rewrite chapter 2, .*scenes 3 to 4, and no other scene/);
  assert.match(stepsOf('write')[1].text, new RegExp(`beat: ${better}`));

  // An editor that lost count, or lost a scene, changes nothing there
  await deleteFilm();
  ai = filmAi({ before: edits(([, board]) => [{ ...board, scene: 3 }]) });
  await make();
  const [, second] = stepsOf('write').map((s) => s.text.split('WRITE CHAPTER')[1]);
  assert.match(second, /beat: If salt slowed the water, salted gels should lose weight/);
  assert.match(second, /beat: So the water can account/);
});

test('what the authors conclude decides a verdict, and not what the plan made of it', async () => {
  await addPaper();
  const answers = gelAnswers();
  answers.plan.chapters[1].scenes[1].settles[0].is = 'yes';
  answers.weighed.ideas[1].said = [{ passage: 18, quote: 'salt is the only cause of everything we saw' }];
  answers.weighed.ideas[1].is = 'no';
  ai = filmAi({ answers });
  await make();
  const [{ text }] = stepsOf('tell');
  assert.match(text, /settles item 1: "no"\. What became of it: The water explains a small part at most\. The authors: "Water transport can/);
  assert.match(text, /settles item 2: "partly"\.$/m, 'a verdict without their words changes nothing');
  assert.doesNotMatch(stepsOf('weigh')[0].text, /The first is settled/, 'it isn’t told what the plan says');
  assert.match(stepsOf('review')[0].text, /^WHAT THE AUTHORS CONCLUDE\n\[18\]/);
  assert.match(text, /WHERE THE AUTHORS PUT THE WEIGHT/);
});

test('a conclusion that nobody says comes in where its evidence was shown, with its proof', async () => {
  await addPaper();
  const answers = gelAnswers();
  answers.needed.conclusions[1] = { text: 'New bonds sit along the strands.', sources: [{ passage: 13, quote: 'The additional bonds in the presence of salt are located along the strands.' }] };
  answers.cover.conclusions[1] = { number: 2, words: 'the bonds are along the strands', missing: '', beat: '5.1', say: 'So the new bonds sit along the strands, and nowhere else.' };
  answers.cover.limits[0].say = 'This is there already.';
  answers.cover.words = [
    { word: 'strands', beat: '2.1', say: answers.chapters[0][1].beats[0].say.replace('the strands', 'the strands, the long molecules of the gel,') },
    { word: 'gel', beat: '1.1', say: 'Something else altogether, which would lose the opening.' },
  ];
  ai = filmAi({ answers });
  await make();
  const [first, , third] = stepsOf('write').map((s) => s.text.split('WRITE CHAPTER')[1]);
  assert.match(third, /they lie along the strands\.\n {3}beat: So the new bonds sit along the strands, and nowhere else\. \(its proof: passage 13, "The additional bonds/);
  assert.doesNotMatch(third, /This is there already/);
  assert.match(first, /the strands, the long molecules of the gel,/);
  assert.match(first, /beat: With salt in the water, a gel keeps its shape/, 'a beat is only explained, never replaced');
  assert.match(stepsOf('tell')[0].text, /WHAT HAS TO BE SAID\n1\. Salt seems to act/);
});

test('a beat that says most of a conclusion is told again with the rest of it', async () => {
  await addPaper();
  const answers = gelAnswers();
  const was = answers.chapters[2][0].beats[0].say;
  answers.cover.conclusions[0] = { number: 1, words: 'salt binds', missing: 'that it was measured', beat: '5.1', say: `${was} Nobody measured it.` };
  ai = filmAi({ answers });
  await make();
  const third = stepsOf('write')[2].text.split('WRITE CHAPTER')[1];
  assert.equal(third.split(was.slice(0, 30)).length, 2, 'it is told once');
  assert.match(third, /Nobody measured it\. \(its proof: passage 18/);
});

test('what comes in doesn’t say a sentence twice in a row', async () => {
  await addPaper();
  const answers = gelAnswers();
  const [beat] = answers.chapters[2][0].beats;
  const [first, ...rest] = beat.say.split(/(?<=[.?!])\s+/);
  answers.cover.conclusions[0] = { number: 1, words: 'salt binds', missing: 'more', beat: '5.1', say: `${first.replace(/[.?!]$/, '')}, and nobody measured it.` };
  ai = filmAi({ answers });
  await make();
  const third = stepsOf('write')[2].text.split('WRITE CHAPTER')[1];
  assert.equal(third.split(first.replace(/[.?!]$/, '')).length, 2);
  assert.ok(third.includes(rest.join(' ')));
});

test('what makes a narration stiff is counted', () => {
  const scene = (...beats) => ({ heading: '', text: '', beats });
  const found = (told, kinds = told.map(() => 'board')) => stiffSpots(told, kinds).map(({ scenes, what }) => [scenes, what]);
  assert.deepEqual(found([scene('Take a gel made in salt water, and it keeps its shape for days. There is no such peak.')]), []);
  assert.match(found([scene('Limited evaporation causes a retardation of the deformation.')])[0][1], /3 heavy nouns/);
  assert.match(found([scene('Salt is there. It binds. The gel stands.')])[0][1], /3 very short sentences/);
  assert.match(found([scene(`${'word '.repeat(24)}ends.`)])[0][1], /a sentence of 25 words/);
  const figures = ['This plot shows weight.', 'This map shows bonds.', 'The curves show time.', 'So where are the bonds?'].map((x) => scene(x));
  assert.deepEqual(found(figures, figures.map(() => 'figure')), [[[3], 'scenes 1, 2, 3: the figure comes in by what it plots, and not by what one wants to know']]);
});

test('an idea isn’t settled when it only just came in', async () => {
  await addPaper();
  const answers = gelAnswers();
  answers.chapters[0][1].beats[0].cues.push({ do: 'verdict', item: 2, is: 'partly', at: 'bind the strands' });
  answers.chapters[1][1].beats[0].cues.push({ do: 'verdict', item: 2, is: 'open', at: 'of the effect' });
  ai = filmAi({ answers });
  const { film: made } = await make();
  assert.deepEqual(made.scenes[1].beats[0].cues.map((c) => c.do), ['show', 'show']);
  assert.deepEqual(made.scenes[3].beats[0].cues.map((c) => c.item), [0], 'the evidence for the other one is still to come');
  assert.equal(made.scenes.at(-2).beats[0].cues[0].do, 'verdict');
});

test('the last scene keeps its narrator when only the sentence on the stage is wrong', async () => {
  await addPaper();
  ai = filmAi({ changes: { 'c3s4.text': { text: 'Salt binds the strands.' } }, verdicts: (id) => (id === 'c3s4.text' ? 'too strong: they suggest it' : null) });
  const { film: made } = await make();
  assert.equal(made.scenes.at(-1).kind, 'statement');
  assert.equal(made.scenes.at(-1).text, gelAnswers().plan.question);
  assert.match(made.scenes.at(-1).beats[0].say, /The authors suggest/);
});

test('numbers don’t leave the stage empty while nothing has come in', async () => {
  await addPaper();
  const answers = gelAnswers();
  const [figure, numbers] = answers.chapters[2];
  numbers.beats.unshift({ say: 'They also waited until every gel had sagged.', sources: numbers.beats[0].sources });
  ai = filmAi({ answers });
  const { film: made } = await make();
  const at = made.scenes.findIndex((s) => s.kind === 'numbers');
  assert.equal(made.scenes[at].beats.length, 1);
  assert.deepEqual([made.scenes[at - 1].kind, made.scenes[at - 1].beats.length], ['figure', figure.beats.length + 1]);
});

test('the guides that the model gets are the ones in film-guide', () => {
  assert.equal(fs.readFileSync(new URL('../cloudflare/filmGuide.js', import.meta.url), 'utf8'), guideAsCode(), 'run npm run film:guide');
});

test('an explanation that the plan never settles gets a scene for its verdict, and other boards get none', () => {
  const { plan } = gelAnswers();
  plan.chapters[2].scenes.splice(2, 1);
  const { chapters } = cleanPlan(plan, gelPaper());
  assert.deepEqual([chapters[2].scenes[0].board, chapters[2].scenes[0].settles], ['why', [{ item: 2 }]]);
  assert.match(chapters[2].scenes[0].tells, /It binds the strands/);

  const { plan: steps } = gelAnswers();
  steps.boards[0].style = 'steps';
  assert.ok(cleanPlan(steps, gelPaper()).chapters.every((c) => c.scenes.every((x) => !x.settles)), 'steps have no verdicts');
});

test('a paper that maps something out begins and ends with its map, and nothing in it gets a verdict', () => {
  const { plan } = gelAnswers();
  Object.assign(plan, { kind: 'map', mainPicture: 14 });
  const { kind, boards, chapters } = cleanPlan(plan, gelPaper());
  assert.equal(kind, 'map');
  assert.equal(boards.why.style, 'points');
  const { plan: staged } = gelAnswers();
  Object.assign(staged, { kind: 'map', mainPicture: 14 });
  staged.boards[0].style = 'steps';
  assert.ok(cleanPlan(staged, gelPaper()).chapters.every((c) => c.scenes.every((x) => x.kind !== 'board')), 'its stages aren’t listed next to it');
  assert.ok(chapters.every((c) => c.scenes.every((x) => !x.settles)));
  const roles = chapters.map((c) => c.scenes.filter((x) => x.passage === 14).map((x) => x.role));
  assert.deepEqual(roles, [['whole'], ['part'], ['end']]);
  assert.equal(chapters[0].scenes[1].role, 'whole');
  assert.equal(chapters.at(-1).scenes.at(-1).role, 'end');
  assert.match(chapters.at(-1).scenes.at(-1).tells, /The answer\.$/, 'the closing sentence is said over the map');

  const { plan: other } = gelAnswers();
  Object.assign(other, { kind: 'finding', mainPicture: 14 });
  assert.equal(cleanPlan(other, gelPaper()).chapters[0].scenes.length, 2, 'other papers keep their order');
});

test('statements in a row are one scene, and an equation that wasn’t read is none', () => {
  const { plan } = gelAnswers();
  plan.chapters[2].scenes.push({ kind: 'statement', tells: 'One limit.' }, { kind: 'equation', passage: 5, tells: 'The strength.' });
  const scenes = cleanPlan(plan, gelPaper()).chapters.flatMap((c) => c.scenes);
  assert.deepEqual([scenes.at(-1).kind, scenes.at(-2).kind], ['quote', 'statement']);
  assert.equal(scenes.at(-2).tells, 'The answer. One limit.');
});

test('a board without its verdict is sent back, and a verdict is judged and can be weakened', async () => {
  await addPaper();
  // Nothing that the authors say decides them
  const answers = { ...gelAnswers(), weighed: { ideas: [] } };
  const beat = answers.chapters[2][2].beats[0];
  beat.cues = [];
  const back = { ...answers.chapters[2][2], beats: [{ ...beat, cues: [{ do: 'verdict', item: 2, is: 'yes' }] }] };
  ai = filmAi({ answers, changes: { c3s3: { scene: back } }, verdicts: (id, what) => (id === 'c3s3.verdict2' && /with "yes"/.test(what) ? 'too strong: one part was not measured' : null) });
  const { film: made } = await make();
  assert.match(stepsOf('mend')[0].faults[0].join(), /c3s3,item 2 of the board gets no verdict/);
  assert.equal(made.scenes.at(-2).beats[0].cues, undefined, 'a verdict that still fails goes');

  await deleteFilm();
  const strong = { ...gelAnswers(), weighed: { ideas: [] } };
  strong.chapters[2][2].beats[0].cues[0].is = 'yes';
  ai = filmAi({ answers: strong, verdicts: (id, what) => (id === 'c3s3.verdict2' && /with "yes"/.test(what) ? 'too strong: one part was not measured' : null) });
  const { film: next } = await make();
  assert.equal(next.scenes.at(-2).beats[0].cues[0].is, 'partly');
  assert.equal(stepsOf('mend').length, 0);
  assert.deepEqual(stepsOf('review').at(-1).ids, ['c3s3.verdict2']);

  await deleteFilm();
  const concluded = gelAnswers();
  concluded.chapters[2][2].beats[0].cues[0].is = 'yes';
  ai = filmAi({ answers: concluded });
  const { film: last } = await make();
  assert.equal(last.scenes.at(-2).beats[0].cues[0].is, 'partly', 'the authors’ conclusion stands above what the writer made of it');
  assert.ok(stepsOf('review').every((x) => !x.ids.includes('c3s3.verdict2')), 'and needs no second opinion');
});

test('a board says what a checked sentence says of an idea, unless that mark was judged wrong', async () => {
  await addPaper();
  const say = 'The second idea holds in part, since nobody measured the binding itself.';
  const answers = { ...gelAnswers(), weighed: { ideas: [] } };
  const beat = answers.chapters[2][2].beats[0];
  Object.assign(beat, { say, cues: [] });
  // The model is asked for the mark, and forgets it again
  ai = filmAi({ answers, changes: { c3s3: { scene: answers.chapters[2][2] } } });
  const { film: made } = await make();
  const told = made.scenes.flatMap((s) => s.beats).find((b) => b.say === say);
  assert.deepEqual(told.cues, [{ do: 'verdict', item: 1, is: 'partly', at: 'The second idea' }]);

  await deleteFilm();
  beat.cues = [{ do: 'verdict', item: 2, is: 'partly' }];
  ai = filmAi({ answers, verdicts: (id) => (id === 'c3s3.verdict2' ? 'unsupported: nothing says so' : null) });
  const { film: next } = await make();
  assert.equal(next.scenes.flatMap((s) => s.beats).find((b) => b.say === say).cues, undefined);
});

test('what still fails after a correction gets one more, and a picture that never fits is shown whole', async () => {
  await addPaper();
  let left = 2;
  const again = { say: 'After that, the salted gels stay slightly heavier than the grey ones.', sources: TRUE_SOURCES };
  ai = filmAi({ changes: { 'c2s1.beat2': again }, verdicts: (id) => (id === 'c2s1.beat2' && left-- > 0 ? 'too strong: one word is missing' : null) });
  const { film: made } = await make();
  assert.equal(stepsOf('mend').length, 2);
  assert.match(JSON.stringify(made.scenes), /stay slightly heavier/);

  await deleteFilm();
  ai = filmAi({ changes: { 'c2s1.beat2': again }, verdicts: (id) => (id === 'c2s1.beat2' ? 'wrong picture: the circle is beside the curve' : null) });
  const { film: next } = await make();
  const beat = next.scenes.flatMap((s) => s.beats).find((b) => /stay slightly heavier/.test(b.say));
  assert.deepEqual(beat.cues, [{ do: 'focus', panels: [] }]);
});

test('panels are found by where they are', () => {
  const panels = [['A', 0, 0], ['B', 0.34, 0.02], ['C', 0.67, 0], ['D', 0, 0.5], ['E', 0.5, 0.5]].map(([id, x, y]) => ({ id, box: [x, y, 0.33, 0.45] }));
  assert.deepEqual(panels.map((p) => placeOf(panels, p.id)), ['top, on the left', 'top, in the middle', 'top, on the right', 'bottom, on the left', 'bottom, on the right']);
  assert.equal(placeOf(panels.slice(0, 1), 'A'), '');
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

test('for a paper that is too long, the writer of a chapter gets the passages that it is about', async () => {
  const { segments } = gelPaper();
  const long = 'The history of gels is told here at great length. '.repeat(2000);
  await addPaper({ segments: segments.map((s, i) => (i === 1 ? { ...s, displayText: `${s.displayText} ${long}` } : s)) });
  await make();
  const { text } = stepsOf('write')[1];
  assert.match(text, /\n\[10\] The two curves are indistinguishable/);
  assert.match(text, /The paper is long\. These are its headings/);
  assert.doesNotMatch(text, /history of gels/);
});

test('a figure whose caption says “our” is named instead of read out, and the film is made', async () => {
  const { segments } = gelPaper();
  const caption = 'Overview of our gels and their weight over time.';
  await addPaper({ segments: segments.map((s, i) => (i === 11 ? { ...s, displayText: `FIGURE 1 ${caption}`, figureCaption: `FIGURE 1 ${caption}`, spokenText: caption } : s)) });
  const sources = [{ passage: 11, quote: caption }];
  const answers = gelAnswers();
  answers.chapters[1][0].beats = [{ say: 'The gels get lighter over time.', sources }];
  ai = filmAi({ answers, verdicts: (id) => (id.startsWith('c2s1.beat') ? 'unsupported: no' : null) });
  const { film: made } = await make();
  assert.equal(made.scenes.find((s) => s.segment === 11).beats[0].say, 'This is Figure 1.');
});

test('all letters in a bracket of a caption are panels', () => {
  assert.equal([...lettersIn('(A, B, C) Maps. (D) Cells. (e–g) Time (blue).')].sort().join(''), 'abcdefg');
  assert.equal([...lettersIn('(A, B and D) Maps. (F, and G) Cells.')].sort().join(''), 'abdfg');
});

test('a verdict stays when its scene is sent back in the chapter that brings in the board', async () => {
  await addPaper();
  const answers = gelAnswers();
  // The board comes in and is settled in one chapter
  const [first, second] = answers.plan.chapters;
  second.scenes.unshift(first.scenes.pop());
  answers.chapters[1].unshift(answers.chapters[0].pop());
  const [, , settling] = answers.chapters[1];
  const good = structuredClone(settling);
  settling.beats[0].cues = [];
  ai = filmAi({ answers, changes: { c2s3: { scene: good } } });
  const { film: made } = await make();
  assert.match(stepsOf('mend')[0].faults[0][1], /item 1 of the board gets no verdict/);
  assert.deepEqual(made.scenes.find((s) => s.id === 'c2s3').beats[0].cues, [{ do: 'verdict', item: 0, is: 'no', at: 'at most' }]);
});

test('a verdict that is too strong is weakened for its own idea, also when the model counts from 0', async () => {
  await addPaper();
  const answers = gelAnswers();
  answers.weighed.ideas = [];
  const [settling] = answers.chapters[2].filter((s) => s.kind === 'board');
  answers.chapters[1].pop();
  answers.plan.chapters[1].scenes.pop();
  answers.plan.chapters[2].scenes[2].settles = [{ item: 1, is: 'yes' }, { item: 2, is: 'yes' }];
  settling.beats[0].cues = [{ do: 'verdict', item: 0, is: 'yes' }, { do: 'verdict', item: 1, is: 'yes' }];
  ai = filmAi({ answers, verdicts: (id, what) => (id === 'c3s3.verdict1' && what.includes('"yes"') ? 'too strong: only a small part' : null) });
  const { film: made } = await make();
  const cues = made.scenes.find((s) => s.id === 'c3s3').beats.flatMap((b) => b.cues);
  assert.deepEqual(cues.map((c) => [c.item, c.is]), [[0, 'partly'], [1, 'yes']]);
});

test('the names of panels are judged in a scene that a correction brings in', async () => {
  await addPaper();
  const answers = gelAnswers();
  const [missing] = answers.chapters[1].splice(0, 1);
  ai = filmAi({ answers, changes: { c2s2: { scene: missing } } });
  await make();
  const ids = stepsOf('review').flatMap((s) => s.ids);
  assert.ok(ids.includes('c2s2.panelA') && ids.includes('c2s2.panelB'));
});

test('while a film is made again, a second request doesn’t take the old one for the new one', async () => {
  await addPaper();
  await make();
  let release;
  hold = new Promise((resolve) => (release = resolve));
  requests = [];
  const first = step({ again: true });
  while (!requests.length) await new Promise((resolve) => setTimeout(resolve, 2));
  for (const body of [{ again: true }, {}]) {
    const { film: made, progress } = await step(body);
    assert.deepEqual([made, progress.doing], [null, 'Reading the paper']);
  }
  release();
  await first;
});
