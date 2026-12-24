// Explainer films: a paper told by its figures, in the format of src/types/film.ts. The AI plans the film, looks at the
// figures, writes it chapter by chapter, and then checks as a sceptic what it wrote. Code checks what code can, in
// src/lib/film/check.ts. The app asks for one step after another, and every step is kept, so a phone that is locked
// in between loses nothing.

import { captionOf, isTable, tableForModel } from '../server/tableText.js';
import { captionScene, checkClaims, checkFilm, checkScenes, cleanBox, figuresToShow, isPicture, withoutFailed } from '../src/lib/film/check.ts';
import { wordsOf } from '../src/lib/film/script.ts';
import { hasPages } from '../src/lib/paperView.ts';
import { askModel, chooseModel } from './ask.js';
import { FIND, LOOK, MEND, PLAN, REVIEW, WRITE } from './filmPrompts.js';
import { numbered } from './labs.js';
import { StoreError } from './store.js';

/** Cloudflare gives up on a request after 100 seconds, so an answer has to be there before */
const LONGEST_ANSWER_MS = 80_000;
/** After this long a turn is taken to be lost */
const LONGEST_TURN_MS = 110_000;
/** How long a request waits for the one that has the turn, and how often it looks */
const WAIT = { most: 25_000, every: 1500 };
const AT_ONCE = 4;
/** Tries for an answer that can't be read or doesn't come, before the reader is told */
const MOST_TRIES = 3;
/** In characters, about four to a token. The plan needs all of a paper, and the rest only what it is about in very long ones. */
const PLAN_LENGTH = 600_000;
const WRITE_LENGTH = 160_000;
/** Passages before and after one that a chapter is about */
const AROUND = 8;
const MOST_CLAIMS = 5;
const MOST_CHAPTERS = 9;
/** A chapter with more scenes than these is written in parts */
const SCENES_AT_ONCE = 4;
const MOST_MARKS = 5;
const MOST_PICTURE_BYTES = 8 * 1024 * 1024;
const KINDS = ['title', 'statement', 'board', 'figure', 'equation', 'numbers', 'quote'];

const cleanText = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const asList = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
/** A number as the model gives it: 75, "75" or "[75]" */
const numberOf = (value) => (typeof value === 'number' ? value : Number(String(value ?? '').match(/^\W*(\d+)\W*$/)?.[1] ?? NaN));
/** "A" of "A", "(A)" and "Panel A" */
const letterOf = (value) => cleanText(String(value ?? '')).replace(/^panel\s+/i, '').replace(/[().]/g, '');
const labelOf = (paper, at) => paper.segments[at]?.figureLabel || `passage ${at}`;

/* ------------------------------------------------------------ Asking */

/** LaTeX that begins like an escape of JSON, as "\theta" does with its "\t" */
const TEX_ESCAPES = /^(?:n(?:u|eq?|abla|ot|onumber|i|mid|leq|geq)|t(?:heta|au|ext\w*|imes|ilde|o|op|frac|riangle\w*)|r(?:ho|ight\w*|angle|m|ceil|floor)|b(?:eta|ar|ig\w*|f|inom|oldsymbol|egin|ullet|mod)|f(?:rac|orall|lat))(?![a-zA-Z])/;

/** The JSON of an answer. Models put it in code blocks and forget to double the backslashes of LaTeX. */
export function readJson(answer) {
  // JSON has no line breaks within strings, and outside of them they mean nothing
  const text = answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1).replace(/[\u0000-\u001f]+/g, ' ');
  const mended = text.replace(/\\(?:\\|"|\/|u[0-9a-fA-F]{4}|([^]))/g, (whole, sign, at) => {
    if (sign === undefined) return whole;
    const isEscape = 'nrtbf'.includes(sign) && !TEX_ESCAPES.test(text.slice(at + 1, at + 20));
    return isEscape ? whole : `\\\\${sign}`;
  });
  // The second try is without commas before a closing bracket
  for (const json of [mended, mended.replace(/,\s*(?=[}\]])/g, '')]) {
    try {
      return JSON.parse(json);
    } catch {
      // Told below, as an answer without any JSON is
    }
  }
  throw unreadable();
}

/** The next try may go better, so the reader isn't told of the first ones */
const unreadable = () => Object.assign(new StoreError(502, 'The AI answered in a way that could not be read. Try again.'), { isChance: true });

async function ask({ model, tries }, instructions, text, { pictures = [], most = 12_000, effort = 'low', within = LONGEST_ANSWER_MS } = {}) {
  // One that took too long or got lost in thought gets less to think about
  const options = { asJson: true, most, effort: tries ? 'low' : effort, within };
  return readJson(await askModel(model, instructions, [{ role: 'reader', text, pictures }], options));
}

/* --------------------------------------------------------- The paper */

/** One passage as the model reads it, with its section */
function passage(paper, at) {
  const s = paper.segments[at];
  const text = isTable(s) ? tableForModel(s) : s.type === 'figure' ? captionOf(s) : s.type === 'equation' && s.latex ? `$${s.latex}$` : s.displayText;
  const kind = s.type === 'figure' || isTable(s) ? `caption of ${labelOf(paper, at)}` : `section "${s.chapterTitle || 'none'}"`;
  return `[${at}] (${kind}) ${text}`;
}

/** The figures or tables that a text names, as "f3" and "t1", with those in lists and ranges: "Figs. 2, 4 and 6-8" */
export function namedIn(text) {
  const names = new Set();
  for (const { 1: kind, 2: list } of text.matchAll(/\b(fig|tab)\w*\.?((?:[\s\d.,()–-]|and\b|to\b|[A-Za-z](?![a-z]))*)/gi)) {
    let before = null;
    for (const { 0: number, index } of list.matchAll(/[A-Z]?\d+(?:\.\d+)*/g)) {
      const isRange = before && /^[A-Z]?\s*(?:–|-|to)\s*$/.test(list.slice(before.end, index)) && Number(number) - before.number < 20;
      if (isRange) for (let n = before.number + 1; n < Number(number); n++) names.add(`${kind[0]}${n}`.toLowerCase());
      names.add(`${kind[0]}${number}`.toLowerCase());
      before = { number: Number(number), end: index + number.length };
    }
  }
  return names;
}

/** The passages that say something about a figure: those that name it, and what follows them */
function mentionsOf(paper, at, most = 10) {
  const [name] = namedIn(paper.segments[at].figureLabel ?? '');
  const found = new Set();
  paper.segments.forEach((s, i) => {
    if (!name || s.type !== 'prose' || s.isBoilerplate || !namedIn(s.displayText).has(name)) return;
    found.add(i);
    const next = paper.segments[i + 1];
    if (next?.type === 'prose' && !next.isBoilerplate && next.chapterTitle === s.chapterTitle) found.add(i + 1);
  });
  return [...found].slice(0, most);
}

/** The paper for the writer: all of it, or of a very long one what the chapter is about */
function paperFor(paper, passages) {
  const whole = numbered(paper, WRITE_LENGTH + 1);
  if (whole.length <= WRITE_LENGTH) return whole;
  const near = (i) => passages.some((p) => Math.abs(p - i) <= AROUND);
  return `${numbered(paper, WRITE_LENGTH, (i) => near(i) || paper.segments[i].type === 'heading')}\n(The paper is long. These are its headings, and the passages around those that this chapter is about.)`;
}

/** The picture of a figure or table for the model, or null when it isn't there */
async function pictureOf({ store, ownerId, paper }, at) {
  const { assetKey } = paper.segments[at];
  const found = await store.getAssetBinary(ownerId, paper.id, assetKey);
  if (!found || found.buffer.byteLength > MOST_PICTURE_BYTES) return null;
  return {
    name: `The picture of ${labelOf(paper, at)}, passage ${at}:`,
    mimeType: found.mimeType,
    base64: Buffer.from(found.buffer).toString('base64'),
    width: Number(found.meta?.width) || 0,
    height: Number(found.meta?.height) || 0,
  };
}

/* ---------------------------------------------------------- The plan */

async function plan(job) {
  const { paper, work } = job;
  const figures = figuresToShow(paper).map((i) => `${labelOf(paper, i)} is passage ${i}`);
  const text = `THE PAPER\n\n${numbered(paper, PLAN_LENGTH)}\n\nITS FIGURES\n${figures.join('\n') || '(none)'}`;
  work.plan = cleanPlan(await ask(job, PLAN, text, { effort: 'medium' }), paper, work.caught);
  work.chapters = work.plan.chapters.map(() => ({ stage: 'write', draft: [], problems: [], failed: [] }));
}

/** A plan that can be followed: with real quotes and passages, and a place for every figure */
export function cleanPlan(raw, paper, caught = []) {
  const { claims: found, problems } = checkClaims(asList(raw.claims).slice(0, MOST_CLAIMS).map(withPassages), paper);
  caught.push(...problems.map((p) => ({ step: 'plan', ...p })));
  const wrong = new Set(problems.map((p) => p.where));
  const kept = found.flatMap((c, i) => (wrong.has(`claim${i + 1}`) || !c.text || !c.sources.length ? [] : [i]));
  const claimAt = (n) => {
    const at = kept.indexOf(Number(n) - 1);
    return n && at >= 0 ? at : null;
  };

  let chapters = asList(raw.chapters).slice(0, MOST_CHAPTERS).map((chapter, i) => ({
    name: cleanText(chapter.name).split(' ').slice(0, 5).join(' ') || `Part ${i + 1}`,
    tells: cleanText(chapter.tells),
    claim: claimAt(chapter.claim),
    scenes: asList(chapter.scenes).flatMap((scene) => {
      const { kind } = scene;
      const at = numberOf(scene.passage);
      if (!KINDS.includes(kind) || (kind === 'figure' && !isPicture(paper.segments[at])) || (kind === 'equation' && paper.segments[at]?.type !== 'equation')) return [];
      return [{ kind, tells: cleanText(scene.tells), ...(kind === 'figure' || kind === 'equation' ? { passage: at } : {}), ...(cleanText(scene.board) ? { board: cleanText(scene.board) } : {}) }];
    }),
  }));
  chapters = chapters.filter((c) => c.scenes.length);
  if (!cleanText(raw.question) || !kept.length || !chapters.length) throw unreadable();
  if (chapters[0].scenes[0].kind !== 'title') chapters[0].scenes.unshift({ kind: 'title', tells: 'The puzzle, in one or two sentences.' });

  const used = new Set(chapters.flatMap((c) => c.scenes.flatMap((s) => (s.kind === 'figure' ? [s.passage] : []))));
  const leftOut = asList(raw.leftOut)
    .map((item) => ({ passage: numberOf(item.passage), why: cleanText(item.why) }))
    .filter((item) => isPicture(paper.segments[item.passage]) && item.why && !used.has(item.passage));
  for (const at of figuresToShow(paper)) {
    if (used.has(at) || leftOut.some((f) => f.passage === at)) continue;
    caught.push({ step: 'plan', where: 'film', kind: 'figure', what: `${labelOf(paper, at)} had no place, and got one` });
    placeFigure(chapters, at);
    used.add(at);
  }

  const figures = asList(raw.figures)
    .map((f) => ({ passage: numberOf(f.passage), finding: cleanText(f.finding), leadsTo: cleanText(f.leadsTo) }))
    .filter((f) => used.has(f.passage));
  // A long chapter is written in parts, which make one chapter by their name
  const parts = chapters.flatMap(({ scenes, ...chapter }) =>
    Array.from({ length: Math.ceil(scenes.length / SCENES_AT_ONCE) }, (_, i) => ({ ...chapter, scenes: scenes.slice(i * SCENES_AT_ONCE, (i + 1) * SCENES_AT_ONCE) }))
  );
  return { question: cleanText(raw.question), claims: kept.map((i) => found[i]), figures, leftOut, chapters: parts };
}

/** Puts a figure that the plan forgot after the one before it in the paper */
function placeFigure(chapters, at) {
  const scene = { kind: 'figure', passage: at, tells: 'Its key finding, by its caption and the passages about it.' };
  let best = { after: -1, scenes: null, i: 0 };
  for (const { scenes } of chapters) {
    scenes.forEach((s, i) => {
      if (s.kind === 'figure' && s.passage < at && s.passage > best.after) best = { after: s.passage, scenes, i };
    });
  }
  if (best.scenes) best.scenes.splice(best.i + 1, 0, scene);
  else chapters[Math.min(1, chapters.length - 1)].scenes.push(scene);
}

/** The model says "passage", the film "segment" */
const withPassages = (item) => ({ ...item, sources: asList(item.sources).map(({ passage: at, quote }) => ({ segment: numberOf(at), quote })) });

/* ------------------------------------------------------- The pictures */

/** The scale a model measured in: thousandths as it was asked to, or fractions, or pixels */
export function scaleOf(boxes, { width, height }) {
  const right = Math.max(0, ...boxes.map((b) => Number(b.right) || 0));
  const bottom = Math.max(0, ...boxes.map((b) => Number(b.bottom) || 0));
  if (right <= 1.05 && bottom <= 1.05) return [1, 1];
  const fills = (most, size) => size > 0 && most <= size * 1.02 && most >= size * 0.8;
  const isInPixels = fills(right, width) && fills(bottom, height) && Math.max(width, height) > 0 && !(right > 950 && right <= 1000 && bottom > 950 && bottom <= 1000);
  return isInPixels || right > 1050 || bottom > 1050 ? [width || right, height || bottom] : [1000, 1000];
}

const boxOf = ({ left, top, right, bottom }, [w, h], smallest) => cleanBox([left / w, top / h, (right - left) / w, (bottom - top) / h], smallest);

const areaOf = ([, , w, h]) => w * h;
function common([ax, ay, aw, ah], [bx, by, bw, bh]) {
  const w = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
  const h = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  return w > 0 && h > 0 ? w * h : 0;
}
function around(a, b) {
  const [x, y] = [Math.min(a[0], b[0]), Math.min(a[1], b[1])];
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
}
const wider = ([x, y, w, h], by) => [x - w * by, y - h * by, w * (1 + 2 * by), h * (1 + 2 * by)];

/** The letters that a caption gives to panels: "(A)", "(D)–(F)", "a," at the start of a sentence */
export function lettersIn(caption) {
  const letters = new Set();
  for (const [, from, to] of caption.matchAll(/\(([A-Za-z])\)?(?:\s*(?:-|–|to|and|,)\s*\(?([A-Za-z]))?\)/g)) {
    letters.add(from.toLowerCase());
    if (!to) continue;
    for (let c = from.toLowerCase().charCodeAt(0); c <= to.toLowerCase().charCodeAt(0); c++) letters.add(String.fromCharCode(c));
  }
  return letters;
}

/**
 * What the model saw in a picture, with the boxes of a second look. Two looks that agree are seldom both wrong:
 * a spot that isn't found again is not pointed at, and a panel becomes as large as both had it.
 */
export function cleanLook(raw, again, size, caption = '') {
  const boxes = [...asList(raw.panels), ...asList(raw.marks)];
  const scale = scaleOf(boxes, size);
  const seenAgain = asList(again?.boxes);
  const scaleAgain = scaleOf(seenAgain, size);
  const second = (id) => {
    const found = seenAgain.find((b) => cleanText(String(b.id)).toLowerCase() === id.toLowerCase());
    return found && found.seen !== false ? boxOf(found, scaleAgain) : null;
  };
  const letters = lettersIn(caption);
  const panels = [];
  asList(raw.panels).forEach((p) => {
    const id = letterOf(p.id);
    const first = boxOf(p, scale, 0.004);
    // A letter that the caption doesn't know is often a label within a panel
    if (!first || !id || panels.some((o) => o.id === id) || (letters.size > 1 && !letters.has(id.toLowerCase()))) return;
    const other = second(`panel ${id}`);
    const same = other ? common(first, other) / (areaOf(first) + areaOf(other) - common(first, other)) : 0;
    const box = same > 0.8 ? first : same > 0.2 ? around(first, other) : null;
    panels.push({ id, box: box ? cleanBox(box) : [0, 0, 1, 1], name: cleanText(p.name), axes: cleanText(p.axes), colours: cleanText(p.colours) });
  });
  if (!panels.length) panels.push({ id: '1', box: [0, 0, 1, 1], name: cleanText(raw.panels?.[0]?.name), axes: cleanText(raw.panels?.[0]?.axes), colours: cleanText(raw.panels?.[0]?.colours) });

  const marks = asList(raw.marks).flatMap((m, i) => {
    const panel = panels.find((p) => p.id.toLowerCase() === letterOf(m.panel).toLowerCase()) ?? (panels.length === 1 ? panels[0] : null);
    const box = boxOf(m, scale);
    const other = second(`spot ${i + 1}`);
    if (!panel || !box || !other || !common(wider(box, 0.25), wider(other, 0.25))) return [];
    const [px, py, pw, ph] = panel.box;
    const inside = cleanBox([(box[0] - px) / pw, (box[1] - py) / ph, box[2] / pw, box[3] / ph]);
    return inside && cleanText(m.label) ? [{ panel: panel.id, box: inside, label: cleanText(m.label).split(' ').slice(0, 4).join(' '), shows: cleanText(m.shows) }] : [];
  });
  return { panels, marks: marks.slice(0, MOST_MARKS), doubts: cleanText(raw.doubts) };
}

async function look(job, at) {
  const { paper, work, tries } = job;
  const picture = tries < MOST_TRIES - 1 ? await pictureOf(job, at) : null;
  if (!picture) {
    work.looks[at] = { panels: [], marks: [], doubts: 'The picture could not be looked at, so show it whole and rest on its caption and the text.' };
    return;
  }
  const finding = work.plan.figures.find((f) => f.passage === at)?.finding || 'its key finding, by the caption and the passages';
  const text = [
    `${labelOf(paper, at)}\nCAPTION\n${passage(paper, at)}`,
    `PASSAGES ABOUT IT\n${mentionsOf(paper, at).map((i) => passage(paper, i)).join('\n') || '(none)'}`,
    `THE FINDING TO SHOW\n${finding}`,
  ].join('\n\n');
  const raw = await ask(job, LOOK, text, { pictures: [picture], most: 8000, within: 48_000 });
  const things = [
    ...asList(raw.panels).map((p) => `- "panel ${letterOf(p.id)}": the panel with this letter or number, which shows ${cleanText(p.name) || 'a part of the figure'}`),
    ...asList(raw.marks).map((m, i) => `- "spot ${i + 1}": in panel ${letterOf(m.panel)}, ${cleanText(m.label)}: ${cleanText(m.shows)}`),
  ];
  const again = things.length ? await ask(job, FIND, `WHAT TO FIND\n${things.join('\n')}`, { pictures: [picture], most: 5000, within: 38_000 }) : null;
  const seen = cleanLook(raw, again, picture, captionOf(paper.segments[at]));
  const lost = asList(raw.marks).length - seen.marks.length;
  if (lost > 0) work.caught.push({ step: 'look', where: labelOf(paper, at), kind: 'figure', what: `${lost} of ${asList(raw.marks).length} spots were not found again` });
  work.looks[at] = seen;
}

/* -------------------------------------------------------- The chapters */

const figuresOf = (chapter) => [...new Set(chapter.scenes.flatMap((s) => (s.kind === 'figure' ? [s.passage] : [])))];

/** What was seen in a figure, for the writer */
function describeLook(paper, look, at) {
  const { panels, marks, doubts } = look ?? { panels: [], marks: [] };
  return [
    `${labelOf(paper, at)}, passage ${at}`,
    ...panels.map((p) => [`- panel ${p.id}: ${p.name}`, p.axes, p.colours && `Colours: ${p.colours}`].filter(Boolean).join('. ')),
    ...marks.map((m, i) => `- mark ${i + 1}, in panel ${m.panel}, "${m.label}": ${m.shows}`),
    !marks.length && '- no marks, so only focus on panels',
    doubts && `- Careful: ${doubts}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function describePlan({ question, claims, chapters }, here) {
  const told = (c, i) => `${i + 1}. "${c.name}"${i === here ? ' (THIS ONE)' : ''}: ${c.tells}`;
  return `The question: ${question}\nThe claims:\n${claims.map((c, i) => `${i + 1}. ${c.text}`).join('\n')}\nThe chapters:\n${chapters.map(told).join('\n')}`;
}

/** The boards that chapters before this one brought in */
function boardsBefore(work, here) {
  const boards = new Map();
  for (const chapter of work.chapters.slice(0, here)) {
    for (const scene of chapter.draft) if (scene.kind === 'board' && scene.items?.length && !boards.has(scene.board)) boards.set(scene.board, scene);
  }
  return boards;
}

/** Everything said before this chapter, and the boards that can come back */
function storySoFar(work, here) {
  const said = work.chapters.slice(0, here).flatMap((c, i) => [`"${work.plan.chapters[i].name}"`, ...c.draft.flatMap((s) => s.beats.map((b) => b.say))]);
  const boards = [...boardsBefore(work, here).values()].map((b) => `Board "${b.board}", "${b.heading}": ${b.items.map((item, i) => `${i + 1}. ${item.title}`).join('; ')}`);
  return { said: said.join('\n'), boards: boards.join('\n') };
}

/** Scenes from the model with ids, and without what has no words */
function draftOf(raw, here, from = 1) {
  return asList(raw).map((scene, i) => ({
    ...scene,
    id: `c${here + 1}s${from + i}`,
    ...(scene.passage !== undefined ? { passage: numberOf(scene.passage) } : {}),
    ...(scene.kind === 'board' ? { board: cleanText(scene.board).toLowerCase() || `board ${here + 1}` } : {}),
    ...(scene.items ? { items: asList(scene.items).filter((item) => cleanText(item.title) || cleanText(item.text)) } : {}),
    beats: asList(scene.beats).filter((beat) => cleanText(beat.say)),
  }));
}

/** A scene as the model writes it, as one of the film: marks become circles, and counting starts at 0 */
function sceneOf(draft, work, here) {
  const { name, claim } = work.plan.chapters[here];
  const at = draft.passage;
  const { panels = [], marks = [] } = (draft.kind === 'figure' && work.looks[at]) || {};
  const cuesOf = (beat) =>
    asList(beat.cues).map((cue) => ({
      ...cue,
      ...Object.fromEntries(['item', 'part', 'mark'].flatMap((key) => (cue[key] !== undefined ? [[key, numberOf(cue[key])]] : []))),
      ...(cue.panels !== undefined ? { panels: [cue.panels].flat().map(letterOf).filter(Boolean) } : {}),
    }));
  const cues = draft.beats.flatMap(cuesOf);
  // Some models count from 0 all the same
  const first = (key) => (cues.some((c) => c[key] === 0) ? 0 : 1);
  const [item, part, mark] = ['item', 'part', 'mark'].map(first);
  const change = (cue) => {
    if (cue.do === 'point') {
      const spot = marks[cue.mark - mark];
      return spot ? [{ do: 'point', panel: spot.panel, box: spot.box, label: spot.label, at: cue.at }] : [];
    }
    return [{ ...cue, ...(Number.isInteger(cue.item) ? { item: cue.item - item } : {}), ...(Number.isInteger(cue.part) ? { part: cue.part - part } : {}) }];
  };
  return {
    ...draft,
    chapter: name,
    ...(claim !== null ? { claim } : {}),
    segment: at,
    panels: panels.map(({ id, box, name: shows }) => ({ id, box, name: shows })),
    ...(draft.source ? { source: { segment: numberOf(draft.source.passage), quote: draft.source.quote } } : {}),
    beats: draft.beats.map((beat) => ({ ...withPassages(beat), cues: cuesOf(beat).flatMap(change) })),
  };
}

const scenesOf = (work, here) => work.chapters[here].draft.map((scene) => sceneOf(scene, work, here));

/** What code finds wrong in a chapter, figures that it leaves out included */
function checkChapter(paper, work, here) {
  const { draft } = work.chapters[here];
  const boards = new Map([...boardsBefore(work, here)].map(([name, b]) => [name, { kind: 'board', board: name, style: b.style, heading: cleanText(b.heading), items: b.items }]));
  const { scenes, problems, mended } = checkScenes(scenesOf(work, here), paper, boards);
  const shown = new Set(draft.flatMap((s) => (s.kind === 'figure' ? [s.passage] : [])));
  figuresOf(work.plan.chapters[here])
    .filter((at) => !shown.has(at))
    .forEach((at, i) => problems.push({ where: `c${here + 1}s${draft.length + 1 + i}`, kind: 'figure', what: `${labelOf(paper, at)} (passage ${at}) belongs in this chapter and is missing: write its scene` }));
  return { scenes, problems, mended };
}

const catching = (work, step, problems, scenes = []) => {
  const said = (where) => {
    const [id, part] = where.split('.');
    const scene = scenes.find((s) => s.id === id);
    return scene?.beats[Number(part?.slice(4)) - 1]?.say;
  };
  work.caught.push(...problems.map((p) => ({ step, ...p, ...(said(p.where) ? { said: said(p.where) } : {}) })));
};

const NARRATED = { figure: 75, table: 60 };

async function write(job, here) {
  const { paper, work } = job;
  const chapter = work.plan.chapters[here];
  const figures = figuresOf(chapter);
  const findings = work.plan.figures.filter((f) => figures.includes(f.passage));
  const { said, boards } = storySoFar(work, here);
  const about = [...figures, ...chapter.scenes.flatMap((s) => s.passage ?? []), ...figures.flatMap((at) => mentionsOf(paper, at)), ...work.plan.claims.flatMap((c) => c.sources.map((s) => s.segment))];
  const words = chapter.scenes.reduce((sum, s) => sum + (NARRATED[s.kind] ?? 35), 0);
  const text = [
    `THE PAPER\n\n${paperFor(paper, about)}`,
    `THE PLAN\n${describePlan(work.plan, here)}`,
    figures.length && `WHAT IS SEEN IN THE FIGURES OF THIS CHAPTER\n${figures.map((at) => describeLook(paper, work.looks[at], at)).join('\n\n')}`,
    findings.length && `THEIR FINDINGS\n${findings.map((f) => `- passage ${f.passage}: ${f.finding}${f.leadsTo ? ` Leads to: ${f.leadsTo}` : ''}`).join('\n')}`,
    said ? `SAID SO FAR, which is not repeated\n${said}` : 'This is the first chapter, so nothing was said yet.',
    boards && `BOARDS THAT CAN COME BACK, by their name and without "items"\n${boards}`,
    `WRITE CHAPTER ${here + 1}, "${chapter.name}": ${chapter.tells}\nIts scenes, in this order:\n${chapter.scenes
      .map((s, i) => `${i + 1}. ${s.kind}${s.passage !== undefined ? `, passage ${s.passage}` : ''}${s.board ? `, board "${s.board.toLowerCase()}"` : ''}: ${s.tells}`)
      .join('\n')}\nIn about ${words} spoken words.${here === work.plan.chapters.length - 1 ? ' It is the last chapter, so it ends with the answer to the question.' : ''}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const raw = await ask(job, WRITE, text);
  const draft = draftOf(raw.scenes, here).filter((s) => KINDS.includes(s.kind) && s.beats.length);
  if (!draft.length) throw unreadable();
  const { scenes, problems, mended } = put(work, here, { draft, stage: 'review' }, paper);
  catching(work, 'write', problems, scenes);
  work.mended += mended.length;
}

/** Changes a chapter, and says what code thinks of it now */
function put(work, here, change, paper) {
  Object.assign(work.chapters[here], change);
  const checked = checkChapter(paper, work, here);
  work.chapters[here].problems = checked.problems;
  return checked;
}

/* --------------------------------------------------------- The sceptic */

/** What is judged in a chapter, by its id. The film's question and claims go with the first one. */
function judged(work, here, scenes) {
  const things = new Map();
  const quoted = (sources) => sources.map((s) => `  source: passage ${s.segment}, "${s.quote}"`).join('\n') || '  no source';
  if (here === 0) {
    things.set('title', `The film's question: "${work.plan.question}"\n${work.plan.claims.flatMap((c) => c.sources).map((s) => quoted([s])).join('\n')}`);
    work.plan.claims.forEach((c, i) => things.set(`claim${i + 1}`, `A claim of the authors, as the film has it: "${c.text}"\n${quoted(c.sources)}`));
  }
  const boards = boardsBefore(work, here);
  for (const scene of scenes) {
    const add = (part, text) => text && things.set(`${scene.id}.${part}`, text);
    const own = 'segment' in scene ? ` (passage ${scene.segment})` : '';
    if ('heading' in scene && !boards.has(scene.board)) add('heading', scene.heading && `Heading of the scene${own}: "${scene.heading}"`);
    if (scene.kind === 'statement') add('text', `Fills the stage: "${scene.text}"`);
    if (scene.kind === 'board' && !boards.has(scene.board)) {
      boards.set(scene.board, scene);
      scene.items.forEach((item, i) => add(`item${i + 1}`, `On the board: "${item.title}"${item.text ? `, "${item.text}"` : ''}`));
    }
    if (scene.kind === 'numbers') scene.items.forEach((item, i) => add(`item${i + 1}`, `A number on the stage: "${item.text}", ${item.label}`));
    if (scene.kind === 'equation') scene.parts.forEach((p, i) => add(`part${i + 1}`, p.meaning && `Of the equation in passage ${scene.segment}, ${p.latex} is explained as "${p.meaning}"`));
    if (scene.kind === 'figure') scene.panels.forEach((p) => add(`panel${p.id}`, p.name && `Panel ${p.id} of passage ${scene.segment} is called "${p.name}"`));
    scene.beats.forEach((beat, i) => add(`beat${i + 1}`, `The narrator says: "${beat.say}"\n${stageDuring(scene, beat)}${quoted(beat.sources)}${closerLook(beat)}`));
  }
  return things;
}

const HEDGE = /\b(?:suggest\w*|may|might|could|likely|possibl[ey]|perhaps|potentially|probabl[ey]|appears?|seems?|slight(?:ly)?|subtl[ey]|somewhat|partly|partially|presumably|consistent with|hypothesi\w*|speculat\w*|propos\w*)\b/gi;
const CAUSE = /\b(?:so|because|causes?|caused|leads? to|led to|therefore|thus|explains?|due to|that is why|hence|results? in|makes?|prevents?)\b/gi;
const wordsLike = (pattern, text) => [...new Set((text.match(pattern) ?? []).map((w) => w.toLowerCase()))];

/** What the sceptic should not read over: a hedge that went missing, or a cause that came in */
export function closerLook({ say, sources }) {
  const quotes = sources.map((s) => s.quote).join(' ');
  if (!quotes) return '';
  const hedges = wordsLike(HEDGE, quotes);
  // "So" at the start of a sentence mostly sums up
  const causes = wordsLike(CAUSE, say.replace(/(^|[.?!]\s+)So\b/g, '$1'));
  const notes = [
    hedges.length && !wordsLike(HEDGE, say).length && `the source says "${hedges.join('", "')}", and the narrator has no such word`,
    causes.length && !wordsLike(CAUSE, quotes).length && `the narrator says "${causes.join('", "')}", and the quotes have no such word`,
  ].filter(Boolean);
  return notes.length ? `\n  look closely: ${notes.join('; ')}` : '';
}

function stageDuring(scene, beat) {
  const seen = (beat.cues ?? []).map((cue) => {
    const when = cue.at ? ` at "${cue.at}"` : '';
    if (cue.do === 'show') return `shows "${scene.items[cue.item].title || scene.items[cue.item].text}"${when}`;
    if (cue.do === 'verdict') return `marks "${scene.items[cue.item].title}" with "${cue.is}"${when}`;
    if (cue.do === 'focus') return `goes to ${cue.panels.length ? `panel ${cue.panels.join(', ')}` : 'the whole figure'}${when}`;
    if (cue.do === 'point') return `circles a spot of panel ${cue.panel}${cue.label ? ` with the label "${cue.label}"` : ''}${when}`;
    return `lights up ${scene.parts[cue.part].latex}${when}`;
  });
  const thing = scene.kind === 'figure' ? `the figure of passage ${scene.segment}` : scene.kind === 'equation' ? `the equation of passage ${scene.segment}` : `a ${scene.kind} scene`;
  return `  stage: ${[thing, ...seen].join('; ')}\n`;
}

/** Lets the model judge a chapter, or the parts of it in `only`. Gives what failed and what it said nothing about. */
async function judge(job, here, only = null) {
  const { paper, work } = job;
  const { scenes } = checkChapter(paper, work, here);
  const things = new Map([...judged(work, here, scenes)].filter(([id]) => !only || only.includes(id)));
  if (!things.size) return { faults: [], open: [], scenes };
  const about = scenes.filter((s) => [...things.keys()].some((id) => id.startsWith(`${s.id}.`)));
  const claimSources = things.has('title') || things.has('claim1') ? work.plan.claims.flatMap((c) => c.sources) : [];
  const passages = new Set([...claimSources.map((s) => s.segment), ...about.flatMap((s) => [...('segment' in s ? [s.segment] : []), ...s.beats.flatMap((b) => b.sources.map((x) => x.segment))])]);
  const shown = [...new Set(about.flatMap((s) => (s.kind === 'figure' ? [s.segment] : [])))];
  const pictures = (await Promise.all(shown.map((at) => pictureOf(job, at)))).filter(Boolean);
  const text = `THE PASSAGES\n\n${[...passages].sort((a, b) => a - b).map((at) => passage(paper, at)).join('\n')}\n\nTO JUDGE: ${things.size} entries\n\n${[...things].map(([id, what]) => `${id}\n  ${what}`).join('\n')}`;
  const verdicts = new Map(asList((await ask(job, REVIEW, text, { pictures, effort: 'medium' })).verdicts).map((v) => [cleanText(v.id).toLowerCase().replace(/^\W+|\W+$/g, ''), v]));
  const faults = [];
  const open = [];
  for (const id of things.keys()) {
    const found = verdicts.get(id.toLowerCase());
    const verdict = cleanText(found?.verdict).toLowerCase();
    if (!verdict) open.push(id);
    else if (!/^(?:ok|okay|supported|correct)$/.test(verdict)) faults.push({ where: id, kind: 'judged', what: `${verdict}: ${cleanText(found.why) || 'the sources do not say this'}` });
  }
  return { faults, open, scenes };
}

async function review(job, here) {
  const { work } = job;
  const chapter = work.chapters[here];
  const { faults, open, scenes } = await judge(job, here);
  catching(work, 'review', faults, scenes);
  chapter.problems.push(...faults);
  chapter.open = open;
  chapter.stage = chapter.problems.length ? 'mend' : open.length ? 'again' : 'done';
}

/** Puts what the model changed into a chapter. Gives the ids of everything that is new. */
export function applyChanges(work, here, changes, asked, paper) {
  const chapter = work.chapters[here];
  const changed = [];
  const drop = new Set();
  for (const change of asList(changes)) {
    const id = cleanText(change.id);
    // It is told to leave the rest alone, and what it changes unasked would need another check
    if (!asked.has(id)) continue;
    if (change.drop) {
      drop.add(id);
      continue;
    }
    changed.push(id);
    const [sceneId, part = ''] = id.split('.');
    const [, kind, number] = part.match(/^([a-z]+?)(\d+)$/) ?? [];
    const claim = id.match(/^claim(\d+)$/)?.[1];
    if (claim) {
      const next = checkClaims([withPassages(change)], paper).claims[0];
      if (next?.text) work.plan.claims[claim - 1] = next;
      continue;
    }
    if (id === 'title') {
      work.plan.question = cleanText(change.text) || work.plan.question;
      continue;
    }
    const scene = chapter.draft.find((s) => s.id === sceneId);
    if (!part) {
      const [next] = draftOf([change.scene], here).filter((s) => KINDS.includes(s.kind) && s.beats.length);
      if (!next) continue;
      next.id = sceneId;
      if (scene) chapter.draft[chapter.draft.indexOf(scene)] = next;
      else insertScene(chapter.draft, next, work.plan.chapters[here].scenes);
      changed.push(...partsOf(next));
    } else if (!scene) continue;
    else if (kind === 'beat' && cleanText(change.say)) scene.beats[number - 1] = { say: change.say, sources: change.sources, cues: change.cues };
    else if (kind === 'item' && scene.items?.[number - 1]) {
      const { title, text, label } = change;
      scene.items[number - 1] = scene.kind === 'numbers' ? { text, label } : { title, ...(cleanText(text) ? { text } : {}) };
    } else if (kind === 'part' && scene.parts?.[number - 1]) scene.parts[number - 1].meaning = cleanText(change.text) || null;
    else if (part === 'parts') {
      scene.parts = asList(change.parts);
      changed.push(...scene.parts.map((_, i) => `${sceneId}.part${i + 1}`));
    } else if (part === 'heading' || part === 'text') scene[part] = cleanText(change.text);
    else if (part.startsWith('panel')) {
      const panel = work.looks[scene.passage]?.panels.find((p) => `panel${p.id}` === part);
      if (panel) panel.name = cleanText(change.text);
    }
  }
  return { changed, dropped: [...drop] };
}

/** Everything in a scene that is judged, for one that is new */
const partsOf = ({ id, beats, items = [], parts = [] }) => [
  ...['heading', 'text'].map((part) => `${id}.${part}`),
  ...beats.map((_, i) => `${id}.beat${i + 1}`),
  ...items.map((_, i) => `${id}.item${i + 1}`),
  ...parts.map((_, i) => `${id}.part${i + 1}`),
];

/** Puts a figure's scene before the first one that comes later in the plan */
function insertScene(draft, scene, planned) {
  const order = (s) => planned.findIndex((p) => p.passage === s.passage && p.kind === s.kind);
  const at = draft.findIndex((s) => order(s) > order(scene));
  draft.splice(at < 0 ? draft.length : at, 0, scene);
}

async function mend(job, here) {
  const { paper, work } = job;
  const chapter = work.chapters[here];
  const planned = work.plan.chapters[here];
  const figures = figuresOf(planned);
  const asked = new Set(chapter.problems.map((p) => p.where));
  const { said, boards } = storySoFar(work, here);
  const named = chapter.draft.flatMap((s) => [s.passage, ...s.beats.flatMap((b) => asList(b.sources).map((x) => numberOf(x.passage)))]).filter(Number.isInteger);
  // Without the ids of beats and items a model would have to count
  const listed = chapter.draft.map((s) => ({
    ...s,
    beats: s.beats.map((b, i) => ({ id: `${s.id}.beat${i + 1}`, ...b })),
    ...(s.items ? { items: s.items.map((item, i) => ({ id: `${s.id}.item${i + 1}`, ...item })) } : {}),
  }));
  const claims = here === 0 ? work.plan.claims.map((c, i) => `claim${i + 1}: ${c.text} (${c.sources.map((x) => `passage ${x.segment}, "${x.quote}"`).join('; ')})`).join('\n') : '';
  const text = [
    `THE PAPER\n\n${paperFor(paper, [...figures, ...figures.flatMap((at) => mentionsOf(paper, at)), ...named])}`,
    `THE PLAN\n${describePlan(work.plan, here)}`,
    figures.length && `WHAT IS SEEN IN THE FIGURES OF THIS CHAPTER\n${figures.map((at) => describeLook(paper, work.looks[at], at)).join('\n\n')}`,
    said && `SAID BEFORE THIS CHAPTER\n${said}`,
    boards && `BOARDS THAT CAN COME BACK, by their name and without "items"\n${boards}`,
    claims && `THE FILM'S QUESTION, its id is title: ${work.plan.question}\nTHE CLAIMS\n${claims}`,
    `THE CHAPTER "${planned.name}" AS IT IS\n${JSON.stringify({ scenes: listed })}`,
    `ITS FAULTS\n${chapter.problems.map((p) => `- ${p.where}: ${p.what}`).join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const { changes } = await ask(job, MEND, text);
  if (!Array.isArray(changes)) throw unreadable();
  const { changed, dropped } = applyChanges(work, here, changes, asked, paper);
  const untouched = chapter.problems.filter((p) => p.kind !== 'style' && !changed.includes(p.where)).map((p) => p.where);
  const open = [...new Set([...changed, ...(chapter.open ?? [])])];
  const { scenes, problems } = put(work, here, { stage: 'again', open, failed: [...new Set([...dropped, ...untouched])] }, paper);
  catching(work, 'mend', problems, scenes);
}

/** The last look at a chapter. What still fails, or wasn't judged, is left out of the film. */
async function reviewAgain(job, here) {
  const { work } = job;
  const chapter = work.chapters[here];
  const { faults, open, scenes } = await judge(job, here, chapter.open);
  catching(work, 'again', faults, scenes);
  const wrong = chapter.problems.filter((p) => p.kind !== 'style').map((p) => p.where);
  chapter.failed = [...new Set([...chapter.failed, ...wrong, ...faults.map((p) => p.where), ...open])];
  chapter.stage = 'done';
}

/* ------------------------------------------------------ The whole film */

/** Puts the film together from what held up. Throws when that is too little. */
export function finishFilm(paper, work) {
  const { plan } = work;
  const leftOut = plan.leftOut.map((f) => f.passage);
  const raw = { title: plan.question, claims: plan.claims, scenes: work.chapters.flatMap((_, i) => scenesOf(work, i)), model: work.model, madeAt: Date.now() };
  let { film, problems } = checkFilm(raw, paper, leftOut);
  problems.push(...work.chapters.flatMap((c) => c.failed).map((where) => ({ where, kind: 'judged' })));
  for (let round = 0; round < 4; round++) {
    const missing = problems.filter((p) => p.kind === 'figure' && p.where === 'film').length > 0;
    const isClean = problems.every((p) => p.kind === 'style');
    if (isClean) return film;
    film = withoutFailed(film, problems, paper);
    if (round > 0 && missing) film = withCaptions(film, paper, work, leftOut);
    ({ film, problems } = checkFilm(film, paper, leftOut));
    if (!film.claims.length) break;
  }
  throw new StoreError(502, 'Too little of this film held up when it was checked against the paper. Try again, and it is written anew.');
}

/** Gives every figure whose scene is gone a short one with its caption */
function withCaptions(film, paper, work, leftOut) {
  const scenes = [...film.scenes];
  const chapterOf = (scene) => Number(scene.id.match(/^c(\d+)/)?.[1]) - 1;
  for (const at of figuresToShow(paper)) {
    if (leftOut.includes(at) || scenes.some((s) => s.kind === 'figure' && s.segment === at)) continue;
    const here = Math.max(0, work.plan.chapters.findIndex((c) => figuresOf(c).includes(at)));
    const panels = work.looks[at]?.panels.map(({ id, box, name }) => ({ id, box, name }));
    const scene = captionScene(paper, at, { id: `c${here + 1}caption${at}`, chapter: work.plan.chapters[here].name, panels });
    if (!scene) {
      leftOut.push(at);
      continue;
    }
    let place = scenes.findIndex((s) => chapterOf(s) > here);
    if (place < 0) place = scenes.length;
    // The board that sums a chapter up stays its end
    if (place > 0 && scenes[place - 1].kind !== 'figure' && chapterOf(scenes[place - 1]) === here && scenes[place - 1].kind !== 'title') place--;
    scenes.splice(place, 0, scene);
  }
  return { ...film, scenes };
}

/* ----------------------------------------------------------- The steps */

const DO = { plan, look, write, review, mend, again: reviewAgain };

/** What can be done next, all at the same time */
export function nextTasks(work) {
  if (!work.plan) return [{ step: 'plan', doing: 'Reading the paper' }];
  const unseen = [...new Set(work.plan.chapters.flatMap(figuresOf))].filter((at) => !work.looks[at]);
  if (unseen.length) return unseen.map((at) => ({ step: 'look', at, doing: `Looking at ${work.labels[at] || 'a figure'}` }));
  const name = (i) => `“${work.plan.chapters[i].name}”`;
  // The next chapter is written while the ones before it are checked
  const writing = work.chapters.findIndex((c) => c.stage === 'write');
  const doing = { write: 'Writing', review: 'Checking', mend: 'Correcting', again: 'Checking' };
  return work.chapters.flatMap(({ stage }, i) => (stage === 'done' || (stage === 'write' && i !== writing) ? [] : [{ step: stage, at: i, doing: `${doing[stage]} ${name(i)}` }]));
}

const STAGES = { write: 0, review: 0.5, mend: 0.7, again: 0.85, done: 1 };

export function progressOf(work) {
  const [first] = nextTasks(work).toSorted((a, b) => Number(b.step === 'write') - Number(a.step === 'write'));
  const doing = first?.doing ?? 'Checking the whole film';
  if (!work.plan) return { done: 0.02, doing };
  const figures = [...new Set(work.plan.chapters.flatMap(figuresOf))];
  const seen = figures.length ? figures.filter((at) => work.looks[at]).length / figures.length : 1;
  const written = work.chapters.reduce((sum, c) => sum + STAGES[c.stage], 0) / work.chapters.length;
  return { done: Math.round((0.15 + 0.2 * seen + 0.63 * written) * 100) / 100, doing };
}

const stateOf = ({ film, work }) => (work ? { film: null, progress: progressOf(work) } : { film, progress: null });

/** Goes up when steps that were kept can't be gone on with any more */
const FORMAT = 1;

const newWork = (paper, model) => ({
  format: FORMAT,
  model: model.name,
  passages: paper.segments.length,
  labels: Object.fromEntries(paper.segments.flatMap((s, i) => (isPicture(s) ? [[i, s.figureLabel || 'a figure']] : []))),
  plan: null,
  looks: {},
  chapters: [],
  tries: {},
  /** What the checks found, for whoever wants to know how well the model writes */
  caught: [],
  mended: 0,
});

/** The film of a paper, or how far the one that is being made is */
export async function getFilm({ store, ownerId, paperId }) {
  return stateOf(await store.getFilm(ownerId, paperId));
}

function modelFor(headers, env, wanted) {
  const model = chooseModel(headers, env, wanted);
  if (model) return model;
  const isPreview = String(env?.AGENT_PREVIEW_HOST || '').toLowerCase() === 'true';
  throw new StoreError(
    400,
    isPreview
      ? 'Making a film needs an AI key, and this preview has none on purpose. Make the film on the main site, and it shows here too.'
      : 'Making a film needs an AI key. Add an OpenRouter, Gemini or OpenAI key in Settings.'
  );
}

/** Another request is at it, so this one waits for what comes of that */
async function waitForOthers({ store, ownerId, paperId, wait }) {
  const end = Date.now() + wait.most;
  for (;;) {
    const now = await store.getFilm(ownerId, paperId);
    if (!now.isBusy || Date.now() >= end) return now.film || now.work ? stateOf(now) : { film: null, progress: progressOf({ plan: null }) };
    await new Promise((resolve) => setTimeout(resolve, wait.every));
  }
}

/** Does the next step of a film, and says how far it is. The app sends this again until there is a film. */
export async function takeFilmStep({ store, ownerId, paperId, headers, env, body, wait = WAIT }) {
  const before = await store.getFilm(ownerId, paperId);
  if (before.film && !before.work && body?.again !== true) return stateOf(before);
  const model = modelFor(headers, env, body?.provider);
  const [paper] = await store.getPapersById(ownerId, [paperId]);
  if (!paper) throw new StoreError(404, 'Paper not found in your library.');
  // The app asks the reader first, and says that it did
  if (!before.work && !hasPages(paper) && body?.ownDocument !== true) {
    throw new StoreError(403, 'This is your own document. It is sent to an AI only when you say so.');
  }
  const turn = await store.beginFilmTurn(ownerId, paper.id, LONGEST_TURN_MS);
  if (!turn) return waitForOthers({ store, ownerId, paperId, wait });

  let film = null;
  try {
    // Another device may have finished it a moment ago
    if (turn.film && !turn.work && !before.film) return stateOf(turn);
    const isUsable = turn.work?.format === FORMAT && turn.work.passages === paper.segments.length;
    const work = isUsable ? turn.work : newWork(paper, model);
    const isOurs = await takeSteps({ store, ownerId, paper, model, work, turn: turn.turn });
    if (!isOurs) return stateOf(await store.getFilm(ownerId, paper.id));
    if (nextTasks(work).length) return stateOf({ work });
    try {
      film = finishFilm(paper, work);
    } catch (err) {
      work.chapters = work.chapters.map(() => ({ stage: 'write', draft: [], problems: [], failed: [] }));
      await store.saveFilmWork(ownerId, paper.id, turn.turn, work);
      throw err;
    }
    return { film, progress: null };
  } finally {
    await store.endFilmTurn(ownerId, paper.id, turn.turn, film).catch((err) => {
      // A film that can't be kept must not look finished
      if (film) throw err;
    });
  }
}

/** Does what can be done now, and keeps each result as it comes. False when the turn was lost in the meantime. */
async function takeSteps({ store, ownerId, paper, model, work, turn }) {
  let isOurs = true;
  let saving = Promise.resolve();
  const save = () => (saving = saving.then(async () => (isOurs &&= await store.saveFilmWork(ownerId, paper.id, turn, work))));
  const tasks = nextTasks(work).slice(0, AT_ONCE);
  const done = await Promise.allSettled(
    tasks.map(async ({ step, at }) => {
      const key = `${step} ${at ?? ''}`.trim();
      try {
        await DO[step]({ store, ownerId, paper, model, work, tries: work.tries[key] ?? 0 }, at);
      } catch (err) {
        if (!err.isChance) throw err;
        const tries = (work.tries[key] ?? 0) + 1;
        if (tries < MOST_TRIES) work.tries[key] = tries;
        else delete work.tries[key];
        await save();
        if (tries >= MOST_TRIES) throw err;
        return;
      }
      delete work.tries[key];
      await save();
    })
  );
  await saving;
  const failure = done.find((d) => d.status === 'rejected');
  // What another step came to is kept, and the one that failed is tried again with the next request
  if (failure && done.every((d) => d.status === 'rejected')) throw failure.reason;
  return isOurs;
}
