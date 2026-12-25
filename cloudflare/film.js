// Explainer films: a paper told by its figures, in the format of src/types/film.ts. The AI plans the film, looks at the
// figures and writes the whole narration, so that it is one story in one voice. Then it finds the proof for every
// sentence, chapter by chapter, and checks as a sceptic what came out. Code checks what code can, in
// src/lib/film/check.ts. The app asks for one step after another, and every step is kept, so a phone that is locked
// in between loses nothing.

import { captionOf, isTable, tableForModel } from '../server/tableText.js';
import { captionScene, checkClaims, checkFilm, checkScenes, cleanBox, figuresToShow, isEquation, isPicture, withoutFailed } from '../src/lib/film/check.ts';
import { hasPages } from '../src/lib/paperView.ts';
import { askModel, chooseModel } from './ask.js';
import { COVER, EDIT, FIND, GATHER, INSIDE, LOOK, MATCH, MEASURE, MEND, PLAN, REVIEW, STUDY, TELL, WEIGH, WRITE } from './filmPrompts.js';
import { numbered } from './labs.js';
import { StoreError } from './store.js';

/** Cloudflare gives up on a request after 100 seconds, so an answer has to be there before */
const LONGEST_ANSWER_MS = 80_000;
/** After this long a turn is taken to be lost */
const LONGEST_TURN_MS = 110_000;
/** How long a request waits for the one that has the turn, and how often it looks */
const WAIT = { most: 25_000, every: 1500 };
/** Cloudflare allows six connections at once, and one is for saving */
const AT_ONCE = 5;
/** Tries for an answer that can't be read or doesn't come, before the reader is told */
const MOST_TRIES = 3;
/** In characters, about four to a token. The plan needs all of a paper, and the rest only what it is about in very long ones. */
const PLAN_LENGTH = 600_000;
const TELL_LENGTH = 160_000;
const WRITE_LENGTH = 90_000;
const MEND_LENGTH = 60_000;
/** Passages before and after one that a chapter is about, as many as there is room for */
const AROUND = [8, 5, 3, 1, 0];
/** Corrections of a chapter, before what still fails is left out */
const MOST_MENDS = 2;
const MOST_CLAIMS = 5;
const MOST_CHAPTERS = 9;
/** A chapter with more scenes than these is written in parts */
const SCENES_AT_ONCE = 4;
const MOST_MARKS = 6;
const MOST_BOARDS = 4;
const MOST_ITEMS = 5;
const MOST_PICTURE_BYTES = 8 * 1024 * 1024;
/** So many conclusions, limits and words does the narration have to have */
const MOST_NEEDED = { conclusions: 7, limits: 5, words: 8 };
/** Sentences that may come in after the edit. More would turn the story into a list. */
const MOST_ADDED = 6;
const KINDS = ['title', 'statement', 'board', 'figure', 'equation', 'numbers', 'quote'];

/** What a paper can be, and so the shape of its film. Those of the second list weigh ideas, and only their boards have verdicts. */
const PAPERS = ['explanations', 'map', 'method', 'finding', 'structure', 'theory', 'argument', 'review'];
const WEIGHING = ['explanations', 'argument'];
const VERDICTS = ['yes', 'no', 'partly', 'open'];

const cleanText = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const asList = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
/** A number as the model gives it: 75, "75" or "[75]" */
const numberOf = (value) => (typeof value === 'number' ? value : Number(String(value ?? '').match(/^\W*(\d+)\W*$/)?.[1] ?? NaN));
/** "A" of "A", "(A)" and "Panel A" */
const letterOf = (value) => cleanText(String(value ?? '')).replace(/^panel\s+/i, '').replace(/[().]/g, '');
const boardName = (value) => cleanText(value).toLowerCase();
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
  const text = isTable(s) ? tableForModel(s) : s.type === 'figure' ? captionOf(s) : isEquation(s) ? `$${s.latex}$` : s.type === 'equation' ? '(An equation that could not be read.)' : s.displayText;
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
function paperFor(paper, passages, most) {
  const whole = numbered(paper, Infinity);
  if (whole.length <= most) return whole;
  const near = (around, length) => numbered(paper, length, (i) => paper.segments[i].type === 'heading' || passages.some((p) => Math.abs(p - i) <= around));
  const around = AROUND.find((n) => near(n, Infinity).length <= most) ?? 0;
  return `${near(around, most)}\n(The paper is long. These are its headings, and the passages around those that this chapter is about.)`;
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
  work.chapters = work.plan.chapters.map(() => ({ stage: 'write', draft: [], problems: [], failed: [], mends: 0 }));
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
      const at = numberOf(scene.passage);
      // What can't be shown can still be told, over the words of the paper
      const kind = scene.kind === 'equation' && !isEquation(paper.segments[at]) ? 'quote' : scene.kind;
      if (!KINDS.includes(kind) || (kind === 'figure' && !isPicture(paper.segments[at]))) return [];
      const settles = asList(scene.settles).flatMap(({ item, is }) => (VERDICTS.includes(is) ? [{ item: numberOf(item), is }] : []));
      return [
        {
          kind,
          tells: cleanText(scene.tells),
          ...(kind === 'figure' || kind === 'equation' ? { passage: at } : {}),
          ...(kind === 'board' ? { board: boardName(scene.board) || `board ${i + 1}`, ...(settles.length ? { settles } : {}) } : {}),
        },
      ];
    }),
  }));
  chapters = chapters.filter((c) => c.scenes.length);
  for (const chapter of chapters) chapter.scenes = withoutRows(chapter.scenes);
  const kind = PAPERS.includes(cleanText(raw.kind)) ? cleanText(raw.kind) : null;
  const boards = plannedBoards(raw.boards, chapters, !kind || WEIGHING.includes(kind));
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

  const mainPicture = numberOf(raw.mainPicture);
  if (kind === 'map' && used.has(mainPicture)) {
    alongPicture(chapters, mainPicture, Object.keys(boards).filter((name) => boards[name].style === 'steps'));
    chapters = chapters.filter((c) => c.scenes.length);
  }

  const figures = asList(raw.figures)
    .map((f) => ({ passage: numberOf(f.passage), finding: cleanText(f.finding), leadsTo: cleanText(f.leadsTo) }))
    .filter((f) => used.has(f.passage));
  const awkward = asList(raw.awkward).map((a) => ({ passage: numberOf(a.passage), text: cleanText(a.text) })).filter((a) => a.text && paper.segments[a.passage]);
  // A long chapter is written in parts, which make one chapter by their name
  const parts = chapters.flatMap(({ scenes, ...chapter }) =>
    Array.from({ length: Math.ceil(scenes.length / SCENES_AT_ONCE) }, (_, i) => ({ ...chapter, scenes: scenes.slice(i * SCENES_AT_ONCE, (i + 1) * SCENES_AT_ONCE) }))
  );
  return { kind, question: cleanText(raw.question), claims: kept.map((i) => found[i]), figures, leftOut, boards, awkward, chapters: parts };
}

/** Statements in a row are one scene with more to say. Otherwise a film turns into slides. */
const withoutRows = (scenes) =>
  scenes.reduce((kept, scene) => {
    const last = kept.at(-1);
    if (scene.kind === 'statement' && last?.kind === 'statement') last.tells = `${last.tells} ${scene.tells}`;
    else kept.push(scene);
    return kept;
  }, []);

const MOST_RETURNS = 2;

/**
 * A paper that maps something out is told along its map: seen whole at first, then again for a moment after every part
 * that was filled in, though not so often that it tires, and gone through at the end, when all its parts are known.
 */
function alongPicture(chapters, at, steps) {
  if (chapters.length < 2) return;
  const isMap = (s) => s.kind === 'figure' && s.passage === at;
  const planned = chapters.at(-1).scenes.find(isMap)?.tells ?? '';
  // Its stages on a board would be the same thing twice
  const isDouble = (s) => s.kind === 'board' && steps.includes(s.board);
  for (const chapter of chapters) chapter.scenes = chapter.scenes.filter((s) => !isMap(s) && !isDouble(s));
  const map = (role, tells) => ({ kind: 'figure', passage: at, role, tells });
  const [first, ...middle] = chapters.slice(0, -1);
  const last = chapters.at(-1).scenes;
  first.scenes.splice(1, 0, map('whole', 'The authors’ own picture of the answer, whole and only for a moment: what it maps out, and that the film goes through it part by part. No details yet.'));
  for (const { scenes } of middle.filter((c) => c.scenes.some((s) => s.kind === 'figure')).slice(0, MOST_RETURNS)) {
    scenes.push(map('part', 'The map again, for a moment: only the part of it that this chapter has filled in, and what comes next on it.'));
  }
  // What the film comes to is said over the map, and not over a sentence
  const closing = last.at(-1)?.kind === 'statement' ? last.pop().tells : '';
  last.push(map('end', `The map a last time, now that its parts are known: once through it from start to finish. ${planned} It ends the film with the answer to its question, in one or two sentences that don’t go through the parts again. ${closing}`.replace(/\s+/g, ' ').trim()));
}

/** The boards of a plan by their names. In a paper that weighs ideas, each has a scene that settles what no other one does. */
function plannedBoards(raw, chapters, isWeighing) {
  const boards = {};
  for (const board of asList(raw).slice(0, MOST_BOARDS)) {
    const name = boardName(board.name);
    const items = asList(board.items).slice(0, MOST_ITEMS).flatMap((item) => {
      const [title, text] = [cleanText(item.title), cleanText(item.text)];
      return title ? [{ title, ...(text ? { text } : {}) }] : [];
    });
    const scenes = chapters.flatMap((c) => c.scenes).filter((s) => s.board === name);
    if (!name || !items.length || !scenes.length) continue;
    const style = ['questions', 'steps', 'points'].includes(board.style) && (isWeighing || board.style !== 'questions') ? board.style : 'points';
    boards[name] = { style, heading: cleanText(board.heading), items };
    if (style !== 'questions') {
      // Steps, stages and limits are neither right nor wrong
      for (const scene of scenes) delete scene.settles;
      continue;
    }
    for (const scene of scenes) if (scene.settles) scene.settles = scene.settles.filter(({ item }) => items[item - 1]);
    const settled = new Set(scenes.flatMap((s) => s.settles ?? []).map(({ item }) => item));
    const open = items.map((_, i) => i + 1).filter((n) => !settled.has(n));
    if (!open.length) continue;
    const settles = open.map((item) => ({ item }));
    const tells = `Settles what is still open: ${open.map((n) => `${n}. ${items[n - 1].title}`).join('; ')}. The verdict is what the authors' results say, and "open" if they didn't test it.`;
    const last = chapters.at(-1).scenes;
    // The answer is what the verdicts come to, so it stands after them
    if (chapters.length > 1) last.unshift({ kind: 'board', board: name, settles, tells });
    else last.splice(Math.max(1, last.length - 1), 0, { kind: 'board', board: name, settles, tells });
  }
  return boards;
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

/* ------------------------------------------- What the authors conclude */

const CONCLUDING = [/\b(?:conclu\w+|summary|significance)\b/i, /\b(?:discussion|outlook|implications|perspectives?)\b/i];
const CONCLUSIONS_LENGTH = 9000;

/** The abstract and the end of a paper, where its authors say what they make of it */
export function conclusionsOf(paper) {
  const inSection = (pattern) => paper.segments.flatMap((s, i) => (s.type === 'prose' && !s.isBoilerplate && pattern.test(s.chapterTitle ?? '') ? [i] : []));
  const abstract = inSection(/^\W*abstract\b/i);
  let end = CONCLUDING.map(inSection).find((list) => list.length) ?? [];
  const size = (list) => list.reduce((sum, i) => sum + paper.segments[i].displayText.length, 0);
  // A long discussion ends with what it comes to
  while (end.length > 1 && size([...abstract, ...end]) > CONCLUSIONS_LENGTH) end = end.slice(1);
  return [...(abstract.length || !paper.abstract ? [] : [`Abstract: ${paper.abstract}`]), ...[...new Set([...abstract, ...end])].map((i) => passage(paper, i))].join('\n');
}

/** The sources that hold up, of what the model quoted */
const proven = (paper, sources) => checkClaims([{ text: 'x', sources: withPassages({ sources }).sources }], paper).claims[0]?.sources ?? [];

/** Lists what the narration must not leave out */
async function gather(job) {
  const { paper, work } = job;
  const raw = await ask(job, GATHER, `THE PAPER\n\n${numbered(paper, PLAN_LENGTH)}\n\nWHAT THE AUTHORS CONCLUDE, once more\n${conclusionsOf(paper) || '(The paper has no section for it.)'}`, { effort: 'medium' });
  const withProof = (list, most) =>
    asList(list).flatMap(({ on, text, sources }) => {
      const found = proven(paper, sources);
      return cleanText(text) && found.length ? [{ ...(cleanText(on) ? { on: cleanText(on) } : {}), text: cleanText(text), sources: found }] : [];
    }).slice(0, most);
  const conclusions = withProof(raw.conclusions, MOST_NEEDED.conclusions);
  if (!conclusions.length) throw unreadable();
  const words = asList(raw.words).flatMap(({ word, is }) => (cleanText(word) && cleanText(is) ? [{ word: cleanText(word), is: cleanText(is) }] : []));
  work.needed = { conclusions, limits: withProof(raw.limits, MOST_NEEDED.limits), words: words.slice(0, MOST_NEEDED.words) };
}

const describeNeeded = ({ conclusions, limits, words }) =>
  joined([
    `WHAT HAS TO BE SAID\n${conclusions.map((c, i) => `${i + 1}. ${c.text}`).join('\n')}`,
    limits.length && `LIMITS THAT THE AUTHORS SET, each to be said with its result\n${limits.map((l, i) => `${i + 1}. ${l.on ? `On ${l.on}: ` : ''}${l.text}`).join('\n')}`,
    words.length && `WORDS TO EXPLAIN where they first come up, or to replace by plain ones\n${words.map((w) => `- ${w.word}: ${w.is}`).join('\n')}`,
  ]);

/** Has the verdicts of a film decided by what the authors conclude, by an AI that doesn't know what the plan has */
async function weigh(job) {
  const { paper, work } = job;
  const ideas = Object.entries(work.plan.boards).flatMap(([board, { style, heading, items }]) =>
    style === 'questions' ? items.map((item, i) => ({ board, item: i + 1, key: `${board} ${i + 1}`, text: `"${heading}" ${item.title}${item.text ? `, ${item.text}` : ''}` })) : []
  );
  const text = joined([
    `THE PAPER\n\n${numbered(paper, PLAN_LENGTH)}`,
    `WHAT THE AUTHORS CONCLUDE, once more\n${conclusionsOf(paper) || '(The paper has no section for it.)'}`,
    `IDEAS TO JUDGE\n${ideas.map(({ text: idea }, i) => `${i + 1}. ${idea}`).join('\n') || '(none, so "ideas" is empty)'}`,
  ]);
  const raw = await ask(job, WEIGH, text, { effort: 'medium' });
  const weight = proven(paper, raw.weight?.sources);
  work.weight = weight.length ? cleanText(raw.weight.text) : '';
  work.verdicts = {};
  for (const [i, { board, item, key }] of ideas.entries()) {
    const found = asList(raw.ideas).find((x) => numberOf(x.number) === i + 1);
    const said = proven(paper, found?.said);
    // Without their own words it is only an opinion
    if (!VERDICTS.includes(found?.is) || (!said.length && found.is !== 'open')) continue;
    work.verdicts[key] = { is: found.is, say: cleanText(found.say), said };
    for (const scene of work.plan.chapters.flatMap((c) => c.scenes)) {
      for (const s of scene.board === board ? (scene.settles ?? []) : []) {
        if (s.item !== item || s.is === found.is) continue;
        if (s.is) work.caught.push({ step: 'weigh', where: key, kind: 'judged', what: `the plan had "${s.is}", and the authors conclude "${found.is}"` });
        s.is = found.is;
      }
    }
  }
}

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
/** A box of the picture as one of a panel, cut where it sticks out. Null when most of it is outside. */
function withinBox(box, panel) {
  if (common(box, panel) < areaOf(box) / 2) return null;
  const [left, top] = [Math.max(box[0], panel[0]), Math.max(box[1], panel[1])];
  const [right, bottom] = [Math.min(box[0] + box[2], panel[0] + panel[2]), Math.min(box[1] + box[3], panel[1] + panel[3])];
  return cleanBox([(left - panel[0]) / panel[2], (top - panel[1]) / panel[3], (right - left) / panel[2], (bottom - top) / panel[3]]);
}

/** The letters that a caption gives to panels: "(A)", "(D)–(F)", "(A, B and C)" */
export function lettersIn(caption) {
  const letters = new Set();
  for (const [group] of caption.matchAll(/\([A-Za-z](?:\)?\s*(?:-|–|to\b|,?\s*and\b|,)\s*\(?[A-Za-z])*\)/g)) {
    for (const [, from, to = from] of group.toLowerCase().matchAll(/\b([a-z])\b(?:\)?\s*(?:-|–|to\b)\s*\(?([a-z])\b)?/g)) {
      for (let c = from.charCodeAt(0); c <= to.charCodeAt(0); c++) letters.add(String.fromCharCode(c));
    }
  }
  return letters;
}

/**
 * What the model saw in a picture, with the boxes of a second look. Two looks that agree are seldom both wrong:
 * a spot that isn't found again is not pointed at, and a panel that is found elsewhere becomes as large as both had it.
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
  // The first look decides what there is. The second one only measures, and does that better.
  const panels = [];
  asList(raw.panels).forEach((p) => {
    const id = letterOf(p.id);
    const first = boxOf(p, scale, 0.004);
    // A letter that the caption doesn't know is often a label within a panel
    if (!first || !id || panels.some((o) => o.id === id) || (letters.size > 1 && !letters.has(id.toLowerCase()))) return;
    const other = second(`panel ${id}`);
    const same = other ? common(first, other) / (areaOf(first) + areaOf(other) - common(first, other)) : 0;
    const box = same > 0.5 ? other : same > 0.2 ? around(first, other) : null;
    panels.push({ id, box: box ? cleanBox(box) : [0, 0, 1, 1], name: cleanText(p.name), axes: cleanText(p.axes), colours: cleanText(p.colours), of: cleanText(p.of) });
  });
  if (!panels.length) panels.push({ id: '1', box: [0, 0, 1, 1], name: cleanText(raw.panels?.[0]?.name), axes: cleanText(raw.panels?.[0]?.axes), colours: cleanText(raw.panels?.[0]?.colours), of: cleanText(raw.panels?.[0]?.of) });

  const marks = asList(raw.marks).flatMap((m, i) => {
    const panel = panels.find((p) => p.id.toLowerCase() === letterOf(m.panel).toLowerCase()) ?? (panels.length === 1 ? panels[0] : null);
    const box = boxOf(m, scale);
    const other = second(`spot ${i + 1}`);
    // Two looks that don't agree would circle the wrong thing
    if (!panel || !box || !other || common(box, other) < Math.min(areaOf(box), areaOf(other)) / 2) return [];
    const inside = withinBox(other, panel.box);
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
  work.looks[at] = { ...seen, ...(seen.marks.length ? { aim: 'measure' } : {}) };
}

/* ------------------------------------------------------- The circles */

/** White around a panel that the model measures in, as a share of the picture: its box may cut a little off */
const AROUND_PANEL = 0.02;
const MOST_DRAWING = 900_000;
/** A model is off by some hundredths of what it sees. A spot that is small in its panel is measured once more from closer by. */
const SMALL_SPOT = 0.3;
/** So many times its size is seen around it, because the first measure may lie beside it */
const AROUND_SPOT = 4;
const SMALLEST_VIEW = 0.3;

const aimed = (work) => [...new Set(work.plan.chapters.flatMap(figuresOf))].filter((at) => work.looks[at]?.aim);

const cropOf = ([x, y, w, h]) => {
  const [left, top] = [Math.max(0, x - AROUND_PANEL), Math.max(0, y - AROUND_PANEL)];
  return [left, top, Math.min(1, x + w + AROUND_PANEL) - left, Math.min(1, y + h + AROUND_PANEL) - top];
};
const inPicture = ([x, y, w, h], [left, top, width, height]) => [left + x * width, top + y * height, w * width, h * height];

const isSmall = ({ box: [, , w, h] }) => w < SMALL_SPOT && h < SMALL_SPOT;

/** The part of a panel around a spot, in the shape of the panel, both as shares of the panel */
function aroundSpot([x, y, w, h]) {
  const size = Math.min(1, Math.max(SMALLEST_VIEW, AROUND_SPOT * Math.max(w, h)));
  const from = (start, length) => Math.min(1 - size, Math.max(0, start + length / 2 - size / 2));
  return [from(x, w), from(y, h), size, size];
}

/** The parts of a figure that a model measures in, each with the spots to look for there: whole panels first, then what is around each small spot */
function viewsOf({ panels, marks, aim }) {
  if (aim === 'measure') return panels.map((p) => ({ name: `panel ${p.id}`, crop: cropOf(p.box), spots: marks.filter((m) => m.panel === p.id) })).filter((v) => v.spots.length);
  return marks.filter(isSmall).map((m) => ({ name: `spot ${marks.indexOf(m) + 1}`, crop: inPicture(aroundSpot(m.box), panels.find((p) => p.id === m.panel).box), spots: [m] }));
}

/** What has to be drawn for a figure: what is measured in, and then every circle */
function drawingsFor(paper, work, at) {
  const { panels, marks, aim } = work.looks[at];
  const asset = paper.segments[at].assetKey;
  if (aim !== 'circle') return viewsOf(work.looks[at]).map(({ name, crop }) => ({ id: `${at} ${name}`, asset, crop, ring: null }));
  return marks.map((m, i) => {
    const { box } = panels.find((p) => p.id === m.panel);
    return { id: `${at} circle ${i + 1}`, asset, crop: cropOf(box), ring: inPicture(m.box, box) };
  });
}

/** The figures whose drawings can come with the next request, as many as there will be room for */
const nextDrawings = (paper, work) => (work.plan ? aimed(work).slice(0, Math.max(0, AT_ONCE - storyTasks(work).length)).flatMap((at) => drawingsFor(paper, work, at)) : []);

const isDrawn = (paper, work, at, drawn) => drawingsFor(paper, work, at).every(({ id }) => typeof drawn[id] === 'string');

const jpeg = (name, base64) => ({ name, mimeType: 'image/jpeg', base64 });

/** The drawings of a figure as pictures for the model. Null when one could not be made. */
function drawnFor({ paper, work, drawn }, at) {
  const pictures = drawingsFor(paper, work, at).map(({ id }) => drawn[id]);
  return pictures.every((data) => data && data.length < MOST_DRAWING && /^[A-Za-z0-9+/]+=*$/.test(data)) ? pictures : null;
}

/** Looks for each spot again from close by, where a model measures much better: in its panel, and a small one in what is around it */
async function measure(job, at) {
  const { work } = job;
  const look = work.looks[at];
  const pictures = drawnFor(job, at);
  if (!pictures) return void delete look.aim;
  const views = viewsOf(look);
  const viewWith = (m) => views.findIndex((v) => v.spots.includes(m));
  const nameOf = (m) => look.panels.find((p) => p.id === m.panel).name || 'a part of the figure';
  const things = look.marks.map((m, i) => (viewWith(m) < 0 ? '' : `${i + 1}. in picture ${viewWith(m) + 1}: "${m.label}". ${m.shows}`)).filter(Boolean);
  const raw = await ask(job, MEASURE, `THE THINGS\n${things.join('\n')}`, { pictures: views.map((v, i) => jpeg(`Picture ${i + 1}, from panel ${v.spots[0].panel}, ${nameOf(v.spots[0])}:`, pictures[i])), most: 8000 });
  const found = asList(raw.things);
  const scale = scaleOf(found, { width: 0, height: 0 });
  const isFirst = look.aim === 'measure';
  look.marks = look.marks.flatMap((m, i) => {
    const view = views[viewWith(m)];
    if (!view) return [m];
    const thing = found.find((t) => numberOf(t.number) === i + 1);
    // Out of a view that is too narrow, it may still be where it was
    if (thing?.seen === false) return isFirst ? [] : [m];
    const { box: panel } = look.panels.find((p) => p.id === m.panel);
    const close = thing && boxOf(thing, scale);
    const box = close && withinBox(inPicture(close, view.crop), panel);
    return [box ? { ...m, box } : m];
  });
  if (!look.marks.length) delete look.aim;
  else look.aim = isFirst && look.marks.some(isSmall) ? 'closer' : 'circle';
}

/** Has somebody who doesn't know what a circle is for say what is in it, and keeps only the circles that hit */
async function circle(job, at) {
  const { paper, work } = job;
  const look = work.looks[at];
  const pictures = drawnFor(job, at);
  if (!pictures) return void delete look.aim;
  const { marks } = look;
  const seen = asList((await ask(job, INSIDE, 'THE PICTURES', { pictures: pictures.map((data, i) => jpeg(`Picture ${i + 1}:`, data)), most: 8000, within: 45_000 })).pictures);
  const lines = marks.map((m, i) => {
    const { inside, empty } = seen.find((s) => numberOf(s.number) === i + 1) ?? {};
    return `${i + 1}. Meant for: "${m.label}". ${m.shows}\n   Seen inside: ${cleanText(inside) || 'nothing'}${empty !== undefined ? ` (${numberOf(empty)} percent of it is blank)` : ''}`;
  });
  const hits = asList((await ask(job, MATCH, `THE CIRCLES\n${lines.join('\n')}`, { most: 4000, within: 30_000 })).circles);
  const missed = marks.filter((_, i) => cleanText(hits.find((h) => numberOf(h.number) === i + 1)?.hit) === 'no');
  look.marks = marks.filter((m) => !missed.includes(m));
  delete look.aim;
  if (missed.length) work.caught.push({ step: 'circle', where: labelOf(paper, at), kind: 'figure', what: `circles beside what they mean: ${missed.map((m) => `"${m.label}"`).join(', ')}` });
}

/* -------------------------------------------------------- The chapters */

const figuresOf = (chapter) => [...new Set(chapter.scenes.flatMap((s) => (s.kind === 'figure' ? [s.passage] : [])))];

/** Where a panel is, as one says it: "top, on the left". Empty where there is only one. */
export function placeOf(panels, id) {
  const middle = ({ box: [x, y, w, h] }) => ({ x: x + w / 2, y: y + h / 2 });
  const lines = (key, size) =>
    panels
      .toSorted((a, b) => middle(a)[key] - middle(b)[key])
      .reduce((groups, p) => {
        const last = groups.at(-1);
        const isSame = last && middle(p)[key] - middle(last[0])[key] < Math.min(p.box[size], last[0].box[size]) / 2;
        return isSame ? (last.push(p), groups) : [...groups, [p]];
      }, []);
  const rows = lines('y', 3);
  const row = rows.findIndex((r) => r.some((p) => p.id === id));
  if (row < 0) return '';
  const inRow = rows[row].toSorted((a, b) => middle(a).x - middle(b).x);
  const at = inRow.findIndex((p) => p.id === id);
  const down = rows.length === 1 ? '' : row === 0 ? 'top' : row === rows.length - 1 ? 'bottom' : rows.length === 3 ? 'middle row' : `row ${row + 1} of ${rows.length}`;
  const across = inRow.length === 1 ? '' : inRow.length <= 3 ? (at === 0 ? 'on the left' : at === inRow.length - 1 ? 'on the right' : 'in the middle') : `number ${at + 1} of ${inRow.length} from the left`;
  return [down, across].filter(Boolean).join(', ');
}

/** What was seen in a figure, for the writer */
function describeLook(paper, look, at) {
  const { panels, marks, doubts } = look ?? { panels: [], marks: [] };
  return [
    `${labelOf(paper, at)}, passage ${at}`,
    ...panels.map((p) => [`- panel ${p.id}${placeOf(panels, p.id) && ` (${placeOf(panels, p.id)})`}: ${p.name}`, p.of && `It shows: ${p.of}`, p.axes && `Axes: ${p.axes}`, p.colours && `Colours: ${p.colours}`].filter(Boolean).join('. ')),
    ...marks.map((m, i) => `- mark ${i + 1}, in panel ${m.panel}, "${m.label}": ${m.shows}`),
    !marks.length && '- no marks, so only focus on panels',
    doubts && `- Careful: ${doubts}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function describePlan({ kind, question, claims, chapters }, here) {
  const told = (c, i) => `${i + 1}. "${c.name}"${i === here ? ' (THIS ONE)' : ''}: ${c.tells}`;
  return `${kind ? `The kind of paper: ${kind}\n` : ''}The question: ${question}\nThe claims:\n${claims.map((c, i) => `${i + 1}. ${c.text}`).join('\n')}\nThe chapters:\n${chapters.map(told).join('\n')}`;
}

const itemsOf = (items) => items.map((item, i) => `${i + 1}. ${item.title}${item.text ? `, ${item.text}` : ''}`).join('; ');

/** The boards that chapters before this one bring in. They may not be written yet, but the plan has them. */
function boardsBefore(work, here) {
  const boards = new Map();
  work.chapters.slice(0, here).forEach((chapter, i) => {
    for (const scene of chapter.draft) if (scene.kind === 'board' && scene.items?.length && !boards.has(scene.board)) boards.set(scene.board, scene);
    for (const { board } of work.plan.chapters[i].scenes) if (board && work.plan.boards[board] && !boards.has(board)) boards.set(board, { board, ...work.plan.boards[board] });
  });
  return boards;
}

/** The scenes of the plan before a chapter, whose narration stands in the same order */
const scenesBefore = (work, here) => work.plan.chapters.slice(0, here).reduce((sum, c) => sum + c.scenes.length, 0);

/** Everything said before this chapter */
const saidBefore = (work, here) =>
  work.chapters
    .slice(0, here)
    .flatMap((c, i) => {
      const from = scenesBefore(work, i);
      return c.draft.length ? c.draft.flatMap((s) => s.beats.map((b) => b.say)) : work.told.slice(from, from + work.plan.chapters[i].scenes.length).flatMap((t) => t.beats);
    })
    .join('\n');

/** Beats whose cues count items, parts and marks from 1. Some models count from 0 all the same. */
function countedFromOne(beats) {
  const cues = beats.flatMap((b) => asList(b.cues));
  const keys = ['item', 'part', 'mark'].filter((key) => cues.some((c) => numberOf(c[key]) === 0));
  const change = (cue) => ({ ...cue, ...Object.fromEntries(keys.flatMap((key) => (cue[key] !== undefined ? [[key, numberOf(cue[key]) + 1]] : []))) });
  return keys.length ? beats.map((b) => ({ ...b, cues: asList(b.cues).map(change) })) : beats;
}

/** Scenes from the model with ids, and without what has no words. `before` are those of the chapter that they come after. */
function draftOf(raw, here, { plan, verdicts }, before = []) {
  const known = new Set([...plan.chapters.slice(0, here).flatMap((c) => c.scenes), ...before].flatMap((s) => s.board ?? []));
  const scenesOfBoard = (name, chapters) => chapters.flatMap((c) => c.scenes).filter((s) => s.board === name);
  const settledIn = (name, chapters) => scenesOfBoard(name, chapters).flatMap((s) => (s.settles ?? []).map(({ item }) => item));
  const draft = asList(raw).map((scene, i) => ({
    ...scene,
    id: `c${here + 1}s${i + 1}`,
    ...(scene.passage !== undefined ? { passage: numberOf(scene.passage) } : {}),
    ...(scene.items ? { items: asList(scene.items).filter((item) => cleanText(item.title) || cleanText(item.text)) } : {}),
    ...(scene.parts ? { parts: asList(scene.parts).map(({ latex, part, meaning }) => ({ latex: cleanText(latex ?? part).replace(/^\$+|\$+$/g, ''), meaning })) } : {}),
    // The items are the plan's, so that chapters written at the same time have the same ones
    ...(scene.kind === 'board' ? { board: boardName(scene.board) || `board ${here + 1}`, ...plan.boards[boardName(scene.board)] } : {}),
    beats: countedFromOne(asList(scene.beats).filter((beat) => cleanText(beat.say))),
  }));
  return withoutEarlyVerdicts(asConcluded(draft, verdicts), ({ kind, board }) => {
    if (kind !== 'board') return () => false;
    const isNew = !known.has(board) && scenesOfBoard(board, plan.chapters).length > 1;
    known.add(board);
    const [soFar, later] = [settledIn(board, plan.chapters.slice(0, here + 1)), settledIn(board, plan.chapters.slice(here + 1))];
    return (item) => isNew || (later.includes(item) && !soFar.includes(item));
  });
}

/** The verdicts as the authors have them, where their own words decided it, whatever the writer made of them */
const asConcluded = (scenes, verdicts) =>
  scenes.map((scene) => {
    const cues = scene.kind === 'board' ? scene.beats.flatMap((b) => asList(b.cues)) : [];
    if (!cues.some((c) => c.do === 'verdict')) return scene;
    const change = (c) => (c.do === 'verdict' ? { ...c, is: verdicts?.[`${scene.board} ${numberOf(c.item)}`]?.is ?? c.is } : c);
    return { ...scene, beats: scene.beats.map((b) => (b.cues ? { ...b, cues: asList(b.cues).map(change) } : b)) };
  });

/** An idea that only just came in, or whose evidence is still to come, isn't settled yet, whatever the narrator says of it */
const withoutEarlyVerdicts = (scenes, tooEarlyIn) =>
  scenes.map((scene) => {
    const isTooEarly = tooEarlyIn(scene);
    return { ...scene, beats: scene.beats.map((beat) => (beat.cues ? { ...beat, cues: asList(beat.cues).filter((c) => c.do !== 'verdict' || !isTooEarly(numberOf(c.item))) } : beat)) };
  });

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
  const change = (cue) => {
    if (cue.do === 'point') {
      const spot = marks[cue.mark - 1];
      return spot ? [{ do: 'point', panel: spot.panel, box: spot.box, label: spot.label, at: cue.at }] : [];
    }
    return [{ ...cue, ...(Number.isInteger(cue.item) ? { item: cue.item - 1 } : {}), ...(Number.isInteger(cue.part) ? { part: cue.part - 1 } : {}) }];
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
  const settled = new Set(scenes.flatMap((s) => (s.kind === 'board' ? s.beats.flatMap((b) => (b.cues ?? []).flatMap((c) => (c.do === 'verdict' ? [`${s.board} ${c.item + 1}`] : []))) : [])));
  for (const { board, settles = [] } of work.plan.chapters[here].scenes) {
    const open = settles.filter(({ item }) => !settled.has(`${board} ${item}`)).map(({ item }) => item);
    const scene = scenes.findLast((s) => s.kind === 'board' && s.board === board);
    if (open.length && scene) problems.push({ where: scene.id, kind: 'style', what: `item ${open.join(' and ')} of the board gets no verdict here: say what became of it, and add its "verdict" cue` });
  }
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

/* ------------------------------------------------------ The narration */

/** Spoken words for a scene */
const WORDS = { title: 60, statement: 35, figure: 65, equation: 50, numbers: 35, quote: 30 };
const WORDS_OF_ITEM = 22;
/** For the map of a paper, by what it is there for */
const WORDS_OF_MAP = { whole: 35, part: 25, end: 90 };

function wordsFor(plan, { kind, board, passage: at, settles, role }, paper) {
  if (role) return WORDS_OF_MAP[role];
  if (kind === 'figure' && paper.segments[at].type === 'table') return 55;
  if (kind === 'board') return 12 + WORDS_OF_ITEM * (settles?.length || plan.boards[board]?.items.length || 2);
  return WORDS[kind];
}

/** A board that comes in has all its items there, and one that comes back what it settles */
function describeScene({ plan, verdicts = {} }, scene, isBack) {
  const board = scene.board && plan.boards[scene.board];
  const settles = scene.settles
    ?.map(({ item, is }) => {
      const { say, said = [] } = verdicts[`${scene.board} ${item}`] ?? {};
      const quote = said[0] && ` The authors: "${said.map((s) => s.quote).join('" and "')}".`;
      return `item ${item}${is ? `: "${is}"` : ''}.${say ? ` What became of it: ${say}` : ''}${quote || ''}`;
    })
    .join(' ');
  return [
    `${scene.kind}${scene.passage !== undefined ? `, passage ${scene.passage}` : ''}${scene.board ? `, board "${scene.board}"` : ''}: ${scene.tells}`,
    scene.kind === 'figure' && isBack && 'The viewer has seen this picture before.',
    board && (isBack ? 'The board comes back.' : `Its items come in: ${itemsOf(board.items)}.`),
    scene.kind === 'board' && !board && !isBack && 'The plan has no items for it, so choose 2 to 4, and write its "style", "heading" and "items", each with "title" and "text".',
    settles && `It settles ${settles}`,
  ]
    .filter(Boolean)
    .join(' ');
}

const describeFindings = (figures) => figures.map((f) => `- passage ${f.passage}: ${f.finding}${f.leadsTo ? ` Leads to: ${f.leadsTo}` : ''}`).join('\n');

/** What the narration rests on: the paper, the plan, and what was seen in the figures */
function groundFor({ paper, work }) {
  const { plan } = work;
  const figures = [...new Set(plan.chapters.flatMap(figuresOf))];
  return [
    `THE PAPER\n\n${paperFor(paper, [...figures, ...figures.flatMap((at) => mentionsOf(paper, at)), ...plan.claims.flatMap((c) => c.sources.map((s) => s.segment))], TELL_LENGTH)}`,
    plan.kind && `WHAT KIND OF PAPER IT IS\n${plan.kind}${WEIGHING.includes(plan.kind) ? '' : ', so nothing in it gets a verdict'}`,
    `THE QUESTION\n${plan.question}`,
    `THE CLAIMS\n${plan.claims.map((c, i) => `${i + 1}. ${c.text}`).join('\n')}`,
    work.weight && `WHERE THE AUTHORS PUT THE WEIGHT, which the film may not shift\n${work.weight}`,
    figures.length && `WHAT IS SEEN IN THE FIGURES\n${figures.map((at) => describeLook(paper, work.looks[at], at)).join('\n\n')}`,
    plan.figures.length && `THEIR FINDINGS\n${describeFindings(plan.figures)}`,
    plan.awkward.length && `AWKWARD RESULTS, which have to be told\n${plan.awkward.map((a) => `- passage ${a.passage}: ${a.text}`).join('\n')}`,
    work.needed && describeNeeded(work.needed),
  ];
}

/** The scenes of the plan as a list, with how many words each has */
function describeScenes(paper, work) {
  const { plan } = work;
  const known = new Set();
  let number = 0;
  let words = 0;
  const scenes = plan.chapters.flatMap(({ name, tells, scenes: list }, i) => [
    ...(plan.chapters[i - 1]?.name === name ? [] : [`"${name}": ${tells}`]),
    ...list.map((scene) => {
      const isBack = known.has(scene.board ?? scene.passage);
      known.add(scene.board ?? scene.passage);
      const length = wordsFor(plan, scene, paper);
      words += length;
      return `  ${++number}. (about ${length} words) ${describeScene(work, scene, isBack)}`;
    }),
  ]);
  return { scenes: scenes.join('\n'), words, number };
}

const joined = (parts) => parts.filter(Boolean).join('\n\n');

/** Works out what a listener has to be told, before anything is worded */
async function study(job) {
  const { paper, work } = job;
  const { scenes } = describeScenes(paper, work);
  const notes = await ask(job, STUDY, joined([...groundFor(job), `THE SCENES OF THE PLAN\n${scenes}`]), { effort: 'medium' });
  if (!notes || typeof notes !== 'object' || !cleanText(notes.opening?.what)) throw unreadable();
  work.notes = notes;
}

/** The notes as the narrator gets them: what was left empty is left out. With `only`, those on other figures are too. */
function describeNotes(paper, notes, only = null) {
  if (!notes) return '';
  const line = (label, value) => cleanText(value) && `- ${label}: ${cleanText(value)}`;
  const { opening = {} } = notes;
  const figures = asList(notes.figures).flatMap((f) => {
    const at = numberOf(f.passage);
    if (!paper.segments[at] || (only && !only.includes(at))) return [];
    const look = [f.look ?? []].flat().map(cleanText).filter(Boolean).join(' Then: ');
    const lines = [line('asks', f.asks), line('to expect', f.expect), line('how to read it', f.read), line('look', look), line('found', f.found), line('but', f.but), line('means', f.means), line('next one asks', f.next)];
    return [[`${labelOf(paper, at)}, passage ${at}`, ...lines.filter(Boolean)].join('\n')];
  });
  const names = asList(notes.names).flatMap(({ paper: long, say, is }) => (cleanText(say) ? [`- "${cleanText(say)}"${cleanText(long) && ` for "${cleanText(long)}"`}${cleanText(is) && `: ${cleanText(is)}`}`] : []));
  const ideas = asList(notes.ideas).flatMap(({ item, reason }) => (cleanText(reason) ? [`- idea ${numberOf(item) || '?'}: ${cleanText(reason)}`] : []));
  return [
    ['The opening', line('what it is', opening.what), line('why it matters', opening.why), line('the riddle', opening.riddle)].filter(Boolean).join('\n'),
    names.length && `What to call things\n${names.join('\n')}`,
    ideas.length && `Why each idea could be true\n${ideas.join('\n')}`,
    ...figures,
    [line('where it leads', notes.preview), line('the turn', notes.turn), line('not tested', notes.untested), line('the answer', notes.answer)].filter(Boolean).join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function toldOf(raw, number) {
  const scenes = asList(raw.scenes);
  return Array.from({ length: number }, (_, i) => {
    const scene = scenes.find((s) => numberOf(s.scene) === i + 1) ?? {};
    return { heading: cleanText(scene.heading), text: cleanText(scene.text), beats: [scene.beats ?? []].flat().map((b) => cleanText(b?.say ?? b)).filter(Boolean) };
  });
}

/** Writes what is said in the whole film, scene by scene */
async function tell(job) {
  const { paper, work } = job;
  const { scenes, words, number } = describeScenes(paper, work);
  const text = joined([...groundFor(job), `THE NOTES\n${describeNotes(paper, work.notes)}`, `THE SCENES\n${scenes}`, `Tell it in about ${words} spoken words, all ${number} scenes.`]);
  const told = toldOf(await ask(job, TELL, text, { effort: 'medium' }), number);
  if (told.filter((t) => t.beats.length).length < number * 0.7) throw unreadable();
  Object.assign(work, { told, edited: {}, isEdited: false, isCovered: false, added: [] });
}

/** The words that tell a text from others, without their endings */
const stemsOf = (text) => new Set((text.toLowerCase().match(/[a-z]{5,}/g) ?? []).map((w) => w.slice(0, 5)));
/** How much of one text is in another, from 0 to 1 */
function likeness(a, b) {
  const [x, y] = [stemsOf(a), stemsOf(b)];
  return x.size && y.size ? [...x].filter((stem) => y.has(stem)).length / Math.min(x.size, y.size) : 0;
}

/** If a text says what a sentence says, nearly word for word */
function isWithin(sentence, text) {
  const [x, y] = [stemsOf(sentence), stemsOf(text)];
  return x.size > 2 && [...x].filter((stem) => y.has(stem)).length / x.size >= 0.8;
}

const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;
const LONGEST_SENTENCE = 20;
const LONGEST_BEAT = 34;
/** So many sentences of so few words in a row sound like a telegram */
const SHORT_SENTENCE = 7;
const SHORT_IN_A_ROW = 3;
/** Words that make a noun of something that somebody does */
const NOUNY = /\b\w{4,}(?:tions?|ments?|ity|ities|ances?|ences?)\b/gi;
/** A figure that comes in by its plot, and not by what one wants to know */
const PLOT_FIRST = /^(?:(?:here|now|next|in|on|this|these|the)\b\W*){1,3}(?:\w+ ){0,2}(?:plots?|maps?|curves?|figures?|graphs?|panels?|charts?|tables?|images?|diagrams?)\b/i;

/** What can be counted in a narration that reads stiffly, each with the scenes it is about, counted from 1 */
export function stiffSpots(told, kinds) {
  const spots = [];
  const starts = new Map();
  const plotFirst = [];
  told.forEach(({ beats, heading }, i) => {
    const add = (what, k) => spots.push({ scenes: [i + 1], what: `scene ${i + 1}${k === undefined ? '' : `, beat ${k + 1}`}: ${what}` });
    if (heading && wordsIn(heading) > 8) add(`the heading has ${wordsIn(heading)} words`);
    beats.forEach((beat, k) => {
      const sentences = beat.split(/(?<=[.?!])\s+/);
      if (sentences.length >= SHORT_IN_A_ROW && sentences.every((x) => wordsIn(x) <= SHORT_SENTENCE)) add(`${sentences.length} very short sentences and no longer one, "${sentences[0]} ..."`, k);
      for (const sentence of sentences) {
        if (wordsIn(sentence) > LONGEST_SENTENCE) add(`a sentence of ${wordsIn(sentence)} words, "${sentence.split(' ').slice(0, 6).join(' ')} ..."`, k);
        const nouns = [...new Set((sentence.match(NOUNY) ?? []).map((w) => w.toLowerCase()))];
        if (nouns.length > 2) add(`${nouns.length} heavy nouns in one sentence, ${nouns.join(', ')}`, k);
      }
      if (wordsIn(beat) > LONGEST_BEAT) add(`${wordsIn(beat)} words are too many for one beat`, k);
    });
    if (kinds[i] === 'figure' && beats[0]) {
      if (PLOT_FIRST.test(beats[0])) plotFirst.push(i + 1);
      const start = beats[0].toLowerCase().split(/\W+/).slice(0, 2).join(' ');
      starts.set(start, [...(starts.get(start) ?? []), i + 1]);
    }
  });
  if (plotFirst.length > 2) spots.push({ scenes: plotFirst.slice(2), what: `scenes ${plotFirst.join(', ')}: the figure comes in by what it plots, and not by what one wants to know` });
  for (const [start, scenes] of starts) if (scenes.length > 1) spots.push({ scenes: scenes.slice(1), what: `scenes ${scenes.join(', ')}: they all begin with "${start}"` });
  return spots;
}

/** Reads a chapter as a listener would, and writes it again. A beat that the editor loses stays as it was. */
async function edit(job, here) {
  const { paper, work } = job;
  const { plan } = work;
  const chapter = plan.chapters[here];
  const figures = figuresOf(chapter);
  const from = scenesBefore(work, here);
  const isOurs = (i) => i >= from && i < from + chapter.scenes.length;
  const words = chapter.scenes.reduce((sum, scene) => sum + wordsFor(plan, scene, paper), 0);
  const said = wordsIn(work.told.filter((_, i) => isOurs(i)).flatMap((t) => t.beats).join(' '));
  const spots = stiffSpots(work.told, plan.chapters.flatMap((c) => c.scenes.map((s) => s.kind))).filter(({ scenes }) => scenes.some((n) => isOurs(n - 1)));
  const kinds = plan.chapters.flatMap((c) => c.scenes.map((s) => (s.board ? `board "${plan.boards[s.board]?.heading || s.board}"` : s.passage !== undefined ? labelOf(paper, s.passage) : s.kind)));
  const narration = work.told.map(({ heading, text, beats }, i) => [`${i + 1}. [${kinds[i]}]${heading ? ` heading: ${heading}` : ''}${text ? ` text: ${text}` : ''}`, ...beats.map((b) => `   - ${b}`)].join('\n'));
  const text = joined([
    `THE QUESTION\n${plan.question}`,
    figures.length && `WHAT IS SEEN IN THE FIGURES OF THIS CHAPTER\n${figures.map((at) => describeLook(paper, work.looks[at], at)).join('\n\n')}`,
    figures.length && `THEIR FINDINGS\n${describeFindings(plan.figures.filter((f) => figures.includes(f.passage)))}`,
    `THE NOTES\n${describeNotes(paper, work.notes, figures)}`,
    `THE WHOLE NARRATION\n${narration.join('\n')}`,
    `WHAT A MACHINE COUNTED IN THIS CHAPTER\n${spots.length ? spots.map(({ what }) => `- ${what}`).join('\n') : '- nothing'}`,
    `Rewrite chapter ${here + 1}, "${chapter.name}": ${chapter.scenes.length > 1 ? `scenes ${from + 1} to ${from + chapter.scenes.length}` : `scene ${from + 1}`}, and no other scene. This is what it says now:\n${narration.slice(from, from + chapter.scenes.length).join('\n')}\n${said > words * 1.15 ? `It has ${said} words, and about ${Math.max(words, Math.round(said * 0.8))} are enough: leave out whole thoughts that the story doesn't need, and let the rest breathe.` : `Its length is right, about ${said} words.`}`,
  ]);
  const raw = await ask(job, EDIT, text, { effort: 'medium' });
  const better = toldOf(raw, work.told.length);
  if (!better.some((t, i) => isOurs(i) && t.beats.length)) throw unreadable();
  const all = work.told.map((t) => t.beats.join(' '));
  work.edited[here] = better.slice(from, from + chapter.scenes.length).map((t, i) => {
    const was = work.told[from + i];
    // An editor that lost count tells another scene here
    const own = likeness(t.beats.join(' '), all[from + i]);
    const isOther = all.some((other, k) => k !== from + i && likeness(t.beats.join(' '), other) > own + 0.25);
    return t.beats.length && !isOther ? { heading: t.heading || was.heading, text: t.text || was.text, beats: t.beats } : was;
  });
  // Every chapter is edited next to the first version of the others, so the new ones come in together
  if (plan.chapters.every((_, i) => work.edited[i])) Object.assign(work, { told: plan.chapters.flatMap((_, i) => work.edited[i]), isEdited: true });
}

/** Looks for what the narration still leaves out, and puts it where it belongs */
async function cover(job) {
  const { work } = job;
  const { told, needed } = work;
  const beats = told.map((t, i) => t.beats.map((say, k) => `${i + 1}.${k + 1} ${say}`).join('\n')).join('\n');
  const raw = await ask(job, COVER, joined([`THE QUESTION\n${work.plan.question}`, `THE NARRATION\n${beats}`, describeNeeded(needed)]), { effort: 'low', most: 16_000 });
  const all = told.map((t) => t.beats.join(' ')).join(' ');
  // What the model says is there is only believed if it is
  const isThere = (words) => cleanText(words).length > 12 && all.toLowerCase().includes(cleanText(words).toLowerCase().replace(/[.…]+$/, ''));
  const placeOfBeat = (id) => {
    const [, scene, beat] = String(id ?? '').match(/(\d+)\.(\d+)/) ?? [];
    return told[scene - 1]?.beats[beat - 1] ? { scene: scene - 1, beat: beat - 1 } : null;
  };
  const missing = [
    ...asList(raw.conclusions).flatMap((c) => (cleanText(c.say) && (cleanText(c.missing) || !isThere(c.words)) ? [{ at: placeOfBeat(c.beat), say: cleanText(c.say), need: needed.conclusions[numberOf(c.number) - 1] }] : [])),
    ...asList(raw.limits).flatMap((l) => (cleanText(l.say) && !isThere(l.words) ? [{ at: placeOfBeat(l.tells), say: cleanText(l.say), need: needed.limits[numberOf(l.number) - 1] }] : [])),
  ].filter(({ at, need }) => at && need);
  // A beat that only gets a word explained stays the same beat
  for (const { beat, say } of asList(raw.words)) {
    const at = placeOfBeat(beat);
    const was = at && told[at.scene].beats[at.beat];
    if (was && likeness(was, cleanText(say)) > 0.7 && wordsIn(cleanText(say)) < wordsIn(was) + 25) told[at.scene].beats[at.beat] = cleanText(say);
  }
  const added = missing.slice(0, MOST_ADDED);
  // From the end, so that the places of the others stay right
  for (const { at, say } of added.toSorted((a, b) => b.at.scene - a.at.scene || b.at.beat - a.at.beat)) {
    // Most of a conclusion was there: its beat is told again, with the rest of it
    const was = told[at.scene].beats[at.beat];
    const isAgain = likeness(was, say) > 0.6 && wordsIn(say) >= wordsIn(was);
    // Of a beat that stays, a sentence that the new one says again goes
    const kept = isAgain ? [] : was.split(/(?<=[.?!])\s+/).filter((sentence) => !isWithin(sentence, say));
    told[at.scene].beats.splice(at.beat, 1, ...(kept.length ? [kept.join(' ')] : []), say);
  }
  work.added = added.map(({ say, need }) => ({ say, sources: need.sources }));
  work.caught.push(...added.map(({ say, need }) => ({ step: 'cover', where: 'film', kind: 'judged', what: `nobody said: ${need.text}`, said: say })));
  work.isCovered = true;
}

/* ---------------------------------------------------------- The proof */

async function write(job, here) {
  const { paper, work } = job;
  const chapter = work.plan.chapters[here];
  const figures = figuresOf(chapter);
  const findings = work.plan.figures.filter((f) => figures.includes(f.passage));
  const about = [...figures, ...chapter.scenes.flatMap((s) => s.passage ?? []), ...figures.flatMap((at) => mentionsOf(paper, at)), ...work.plan.claims.flatMap((c) => c.sources.map((s) => s.segment))];
  const from = scenesBefore(work, here);
  const told = work.told.slice(from, from + chapter.scenes.length);
  const known = new Set([...boardsBefore(work, here).keys(), ...work.plan.chapters.slice(0, here).flatMap(figuresOf)]);
  const proofOf = (beat) => {
    const { sources } = (work.added ?? []).find((a) => a.say === beat) ?? { sources: [] };
    return sources.length ? ` (its proof: ${sources.map((s) => `passage ${s.segment}, "${s.quote}"`).join('; ')})` : '';
  };
  const scenes = chapter.scenes.map((scene, i) => {
    const { heading, text, beats } = told[i];
    const isBack = known.has(scene.board ?? scene.passage);
    known.add(scene.board ?? scene.passage);
    return [
      `${i + 1}. ${describeScene(work, scene, isBack)}`,
      heading && `   heading: ${heading}`,
      text && scene.kind === 'statement' && `   text: ${text}`,
      ...(beats.length ? beats.map((beat) => `   beat: ${beat}${proofOf(beat)}`) : ['   (Nothing is written for this one yet, so write its beats too.)']),
    ]
      .filter(Boolean)
      .join('\n');
  });
  const text = [
    `THE PAPER\n\n${paperFor(paper, about, WRITE_LENGTH)}`,
    `THE PLAN\n${describePlan(work.plan, here)}`,
    figures.length && `WHAT IS SEEN IN THE FIGURES OF THIS CHAPTER\n${figures.map((at) => describeLook(paper, work.looks[at], at)).join('\n\n')}`,
    findings.length && `THEIR FINDINGS\n${describeFindings(findings)}`,
    from > 0 && `SAID JUST BEFORE\n${work.told[from - 1].beats.join('\n')}`,
    `WRITE CHAPTER ${here + 1}, "${chapter.name}", with these scenes and beats:\n${scenes.join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const raw = await ask(job, WRITE, text);
  const draft = draftOf(raw.scenes, here, work).filter((s) => KINDS.includes(s.kind) && s.beats.length);
  if (!draft.length) throw unreadable();
  const checked = put(work, here, { draft, stage: 'review' }, paper);
  catching(work, 'write', checked.problems, checked.scenes);
  work.mended += checked.mended.length;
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
    const sources = scene.beats.flatMap((b) => b.sources);
    const proof = quoted(sources.filter((s, i) => sources.findIndex((o) => o.segment === s.segment && o.quote === s.quote) === i));
    const add = (part, text) => text && things.set(`${scene.id}.${part}`, `${text}\n${proof}`);
    const own = 'segment' in scene ? ` (passage ${scene.segment})` : '';
    if ('heading' in scene && !boards.has(scene.board)) add('heading', scene.heading && `Heading of the scene${own}: "${scene.heading}"`);
    if (scene.kind === 'statement') add('text', `Fills the stage: "${scene.text}"`);
    if (scene.kind === 'board' && !boards.has(scene.board)) {
      boards.set(scene.board, scene);
      const what = scene.style === 'questions' ? 'A possible explanation, which the board shows as an open question and not as a fact' : 'On the board';
      scene.items.forEach((item, i) => add(`item${i + 1}`, `${what}: "${item.title}"${item.text ? `, "${item.text}"` : ''}`));
    }
    if (scene.kind === 'numbers') scene.items.forEach((item, i) => add(`item${i + 1}`, `A number on the stage: "${item.text}", ${item.label}`));
    if (scene.kind === 'equation') scene.parts.forEach((p, i) => add(`part${i + 1}`, p.meaning && `Of the equation in passage ${scene.segment}, ${p.latex} is explained as "${p.meaning}"`));
    if (scene.kind === 'figure') scene.panels.forEach((p) => add(`panel${p.id}`, p.name && `Panel ${p.id} of passage ${scene.segment} is called "${p.name}"`));
    scene.beats.forEach((beat, i) => things.set(`${scene.id}.beat${i + 1}`, `The narrator says: "${beat.say}"\n${stageDuring(scene, beat, work.looks[scene.segment])}${quoted(beat.sources)}${closerLook(beat)}`));
    for (const cue of scene.beats.flatMap((b) => b.cues ?? [])) {
      // One that rests on the authors' conclusion was judged with care already
      if (cue.do === 'verdict' && work.verdicts?.[`${scene.board} ${cue.item + 1}`]?.is !== cue.is) add(`verdict${cue.item + 1}`, `The board answers "${scene.items[cue.item].title}${scene.items[cue.item].text ? `: ${scene.items[cue.item].text}` : ''}" with "${cue.is}" (${MEANS[cue.is]})`);
    }
  }
  return things;
}

const MEANS = {
  yes: 'the authors conclude or suggest it from their results, all of it',
  no: 'they find no support for it, or speak against it',
  partly: 'they find it only in part, or weakly',
  open: 'the paper doesn’t settle it',
};

const HEDGE = /\b(?:suggest\w*|may|might|could|likely|possibl[ey]|perhaps|potentially|probabl[ey]|appears?|seems?|slight(?:ly)?|subtl[ey]|somewhat|partly|partially|presumably|consistent with|hypothesi\w*|speculat\w*|propos\w*)\b/gi;
const CAUSE = /\b(?:so|because|causes?|caused|leads? to|led to|therefore|thus|explains?|due to|that is why|hence|results? in|makes?|prevents?)\b/gi;
/** What the authors conclude, against what they saw */
const CONCLUDED = /\b(?:we (?:conclude|believe|argue|suspect|interpret|attribute|propose|speculate)|suggest\w*|indicat\w*|support(?:s|ing)? (?:the|our|this) \w+|consistent with|interpret\w*|attribut\w*|presumably)\b/gi;
const ATTRIBUTED = /\b(?:authors?|they|their|paper|suggest\w*|indicat\w*|support\w*|propos\w*|consistent|seems?|may|might|could|likely|probably|presumably)\b/i;
/** Words that narrow what is denied: "no specific attraction" */
const NARROWING = /\b(?:specific(?:ally)?|significant(?:ly)?|direct(?:ly)?|major|strong(?:ly)?|main(?:ly)?|preferential(?:ly)?|necessarily|entirely|substantial(?:ly)?|measurable|systematic(?:ally)?|clear(?:ly)?|statistically)\b/gi;
const DENIAL = /\b(?:no|not|none|never|nor|neither|without|cannot|\w+n[’']t)\b/i;
const wordsLike = (pattern, text) => [...new Set((text.match(pattern) ?? []).map((w) => w.toLowerCase()))];

/** What the sceptic should not read over: a hedge that went missing, or a cause that came in */
export function closerLook({ say, sources }) {
  const quotes = sources.map((s) => s.quote).join(' ');
  if (!quotes) return '';
  const hedges = wordsLike(HEDGE, quotes);
  // "So" at the start of a sentence mostly sums up
  const causes = wordsLike(CAUSE, say.replace(/(^|[.?!]\s+)So\b/g, '$1'));
  const concluded = wordsLike(CONCLUDED, quotes);
  const deniedIn = sources.map((s) => s.quote).filter((q) => DENIAL.test(q)).join(' ');
  const narrowed = DENIAL.test(say) ? wordsLike(NARROWING, deniedIn).filter((w) => !say.toLowerCase().includes(w.slice(0, 6))) : [];
  const notes = [
    hedges.length && !wordsLike(HEDGE, say).length && `the source says "${hedges.join('", "')}", and the narrator has no such word`,
    causes.length && !wordsLike(CAUSE, quotes).length && `the narrator says "${causes.join('", "')}", and the quotes have no such word`,
    concluded.length && !ATTRIBUTED.test(say) && `the source has "${concluded.join('", "')}", and the narrator tells it as a fact`,
    narrowed.length && `the source denies it only with the word "${narrowed.join('", "')}", which the narrator leaves out`,
  ].filter(Boolean);
  return notes.length ? `\n  look closely: ${notes.join('; ')}` : '';
}

function stageDuring(scene, beat, look) {
  const named = (id) => {
    const of = look?.panels.find((p) => p.id === id)?.of;
    const { name } = scene.panels.find((p) => p.id === id);
    return `panel ${id} (${[placeOf(scene.panels, id), name, of && `shows ${of}`].filter(Boolean).join(', ') || 'without a name'})`;
  };
  const seen = (beat.cues ?? []).map((cue) => {
    const when = cue.at ? ` at "${cue.at}"` : '';
    if (cue.do === 'show') return `shows ${scene.style === 'questions' ? 'the open question' : ''} "${scene.items[cue.item].title || `${scene.items[cue.item].text}, ${scene.items[cue.item].label}`}"${when}`;
    if (cue.do === 'verdict') return `marks "${scene.items[cue.item].title}" with "${cue.is}"${when}`;
    if (cue.do === 'focus') return `goes to ${cue.panels.length ? cue.panels.map(named).join(' and ') : 'the whole figure'}${when}`;
    if (cue.do === 'point') return `circles a spot of ${named(cue.panel)}${cue.label ? ` with the label "${cue.label}"` : ''}${when}`;
    return `lights up ${scene.parts[cue.part].latex}${when}`;
  });
  const thing = scene.kind === 'figure' ? `the figure of passage ${scene.segment}` : scene.kind === 'equation' ? `the equation of passage ${scene.segment}` : `a ${scene.kind} scene`;
  const cued = scene.beats.flatMap((b) => (b.cues ?? []).map((c) => c.item));
  const there = scene.kind === 'numbers' ? scene.items.filter((_, i) => !cued.includes(i)).map((item) => `"${item.text}, ${item.label}" is there from the start`) : [];
  return `  stage: ${[thing, ...there, ...seen].join('; ')}\n`;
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
  // A quote often gets its condition or its hedge from the sentence before or after
  for (const at of [...passages]) for (const near of [at - 1, at + 1]) if (paper.segments[near]?.type === 'prose' && !paper.segments[near].isBoilerplate && paper.segments[at].type === 'prose') passages.add(near);
  const shown = [...new Set(about.flatMap((s) => (s.kind === 'figure' ? [s.segment] : [])))];
  const pictures = (await Promise.all(shown.map((at) => pictureOf(job, at)))).filter(Boolean);
  const text = `WHAT THE AUTHORS CONCLUDE\n${[conclusionsOf(paper), work.weight && `In short: ${work.weight}`].filter(Boolean).join('\n') || '(The paper has no section for it.)'}\n\nTHE PASSAGES\n\n${[...passages].sort((a, b) => a - b).map((at) => passage(paper, at)).join('\n')}\n\nTO JUDGE: ${things.size} entries\n\n${[...things].map(([id, what]) => `${id}\n  ${what}`).join('\n')}`;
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
  const isMild = (p) => /\.verdict\d+$/.test(p.where) && p.what.startsWith('too strong') && setVerdict(chapter.draft, p.where, 'partly', 'yes');
  const mild = faults.filter(isMild).map((p) => p.where);
  chapter.problems.push(...faults.filter((p) => !mild.includes(p.where)));
  chapter.open = [...open, ...mild];
  chapter.stage = chapter.problems.length ? 'mend' : chapter.open.length ? 'again' : 'done';
}

/** Changes how the board settles an item, or only when it is settled as `only` says. False when nothing changed. */
function setVerdict(draft, where, is, only) {
  const [id, part] = where.split('.');
  const cues = draft.find((s) => s.id === id)?.beats.flatMap((b) => asList(b.cues)) ?? [];
  const found = cues.filter((c) => c.do === 'verdict' && `verdict${numberOf(c.item)}` === part && c.is !== is && (!only || c.is === only));
  for (const cue of found) cue.is = is;
  return found.length > 0;
}

/** Shows a figure whole during a beat, and points at nothing. False when it isn't one of a figure. */
function showWhole(draft, where) {
  const [id, part] = where.split('.');
  const scene = draft.find((s) => s.id === id);
  const beat = scene?.beats[Number(part.match(/^beat(\d+)$/)?.[1]) - 1];
  if (!beat || scene.kind !== 'figure') return false;
  beat.cues = [{ do: 'focus', panels: [] }];
  return true;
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
      const [next] = draftOf([change.scene], here, work, chapter.draft.slice(0, chapter.draft.indexOf(scene))).filter((s) => KINDS.includes(s.kind) && s.beats.length);
      if (!next) continue;
      next.id = sceneId;
      if (scene) chapter.draft[chapter.draft.indexOf(scene)] = next;
      else insertScene(chapter.draft, next, work.plan.chapters[here].scenes);
      changed.push(...partsOf(next, work.looks[next.passage]?.panels));
    } else if (!scene) continue;
    else if (kind === 'beat' && cleanText(change.say)) {
      const [beat] = countedFromOne([{ say: change.say, sources: change.sources, cues: change.cues }]);
      scene.beats[number - 1] = beat;
      changed.push(...verdictsOf(sceneId, [beat]));
    }
    else if (kind === 'item' && scene.items?.[number - 1]) {
      const { title, text, label } = change;
      scene.items[number - 1] = scene.kind === 'numbers' ? { text, label } : { title, ...(cleanText(text) ? { text } : {}) };
    } else if (kind === 'verdict' && VERDICTS.includes(change.is)) {
      setVerdict(chapter.draft, id, change.is);
      // What is said of it has to fit
      changed.push(...scene.beats.flatMap((b, i) => (verdictsOf(sceneId, [b]).includes(id) ? [`${sceneId}.beat${i + 1}`] : [])));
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

const verdictsOf = (id, beats) => beats.flatMap((b) => asList(b.cues).flatMap((c) => (c.do === 'verdict' ? [`${id}.verdict${numberOf(c.item)}`] : [])));

/** Everything in a scene that is judged, for one that is new */
const partsOf = ({ id, beats, items = [], parts = [] }, panels = []) => [
  ...verdictsOf(id, beats),
  ...['heading', 'text'].map((part) => `${id}.${part}`),
  ...beats.map((_, i) => `${id}.beat${i + 1}`),
  ...items.map((_, i) => `${id}.item${i + 1}`),
  ...parts.map((_, i) => `${id}.part${i + 1}`),
  ...panels.map((p) => `${id}.panel${p.id}`),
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
  const said = saidBefore(work, here);
  const boards = [...boardsBefore(work, here).values()].map((b) => `Board "${b.board}", "${b.heading}": ${itemsOf(b.items)}`).join('\n');
  const named = chapter.draft.flatMap((s) => [s.passage, ...s.beats.flatMap((b) => asList(b.sources).map((x) => numberOf(x.passage)))]).filter(Number.isInteger);
  // Without the ids of beats and items a model would have to count
  const listed = chapter.draft.map((s) => ({
    ...s,
    beats: s.beats.map((b, i) => ({ id: `${s.id}.beat${i + 1}`, ...b })),
    ...(s.items ? { items: s.items.map((item, i) => ({ id: `${s.id}.item${i + 1}`, ...item })) } : {}),
  }));
  const claims = here === 0 ? work.plan.claims.map((c, i) => `claim${i + 1}: ${c.text} (${c.sources.map((x) => `passage ${x.segment}, "${x.quote}"`).join('; ')})`).join('\n') : '';
  const text = [
    `THE PAPER\n\n${paperFor(paper, [...figures, ...figures.flatMap((at) => mentionsOf(paper, at)), ...named], MEND_LENGTH)}`,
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
  const { scenes, problems } = put(work, here, { stage: 'again', open, mends: chapter.mends + 1, failed: [...new Set([...chapter.failed, ...dropped, ...untouched])] }, paper);
  catching(work, 'mend', problems, scenes);
}

/** A look at what was corrected. What fails again gets another try, and what fails then, or wasn't judged, is left out of the film. */
async function reviewAgain(job, here) {
  const { work } = job;
  const chapter = work.chapters[here];
  const { faults, open, scenes } = await judge(job, here, chapter.open);
  catching(work, 'again', faults, scenes);
  const wrong = [...chapter.problems.filter((p) => p.kind !== 'style'), ...faults];
  if (wrong.length && chapter.mends < MOST_MENDS) {
    Object.assign(chapter, { stage: 'mend', problems: wrong, open });
    return;
  }
  // Where only the camera is wrong, what is said can stay
  const unseen = faults.filter((p) => /^(?:wrong picture|not visible)/.test(p.what) && showWhole(chapter.draft, p.where));
  chapter.failed = [...new Set([...chapter.failed, ...wrong.filter((p) => !unseen.includes(p)).map((p) => p.where), ...open])];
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
  for (let round = 0; round < 5; round++) {
    const missing = problems.filter((p) => p.kind === 'figure' && p.where === 'film').length > 0;
    const isClean = problems.every((p) => p.kind === 'style');
    if (isClean) return withoutEmptyStage(withVerdictsAsSaid(film, work));
    film = withoutFailed(film, problems, paper);
    if (round > 0 && missing) film = withCaptions(film, paper, work, leftOut);
    ({ film, problems } = checkFilm(film, paper, leftOut));
    if (!film.claims.length) break;
  }
  throw new StoreError(502, 'Too little of this video held up when it was checked against the paper. Try again, and it is written anew.');
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];
/** What a sentence says became of an idea. Those that deny it are first, since "does not hold" has "hold" in it. */
const SAID = [
  ['no', /\b(?:fails|(?:does|did) ?n[o’']t hold|is ruled out|finds? no support|is not supported|goes the wrong way)\b/i],
  ['partly', /\b(?:in part|partly|partially)\b/i],
  ['open', /\b(?:(?:was|were|is) not (?:tested|measured)|untested|(?:stays|remains) open)\b/i],
  ['yes', /\bholds(?: up)?\b/i],
];

/**
 * A model sometimes says "The second idea also fails" and forgets to mark it on the board. The sentence has passed
 * the check, so the board says the same. A mark that was judged wrong stays away.
 */
function withVerdictsAsSaid(film, work) {
  const judgedWrong = work.chapters.flatMap((c) => c.failed).filter((id) => /\.verdict\d+$/.test(id));
  const boards = new Map();
  for (const scene of film.scenes) if (scene.kind === 'board' && scene.style === 'questions') boards.set(scene.board, [...(boards.get(scene.board) ?? []), scene]);
  const added = new Map();
  for (const [name, scenes] of boards) {
    const [{ items }] = scenes;
    // With an item gone, "the second" may be another one
    if (scenes.length < 2 || items.length !== work.plan.boards[name]?.items.length) continue;
    const marked = new Set(scenes.flatMap((s) => s.beats.flatMap((b) => (b.cues ?? []).flatMap((c) => (c.do === 'verdict' ? [c.item] : [])))));
    const stems = items.map((item) => stemsOf(item.title));
    items.forEach((_, item) => {
      if (marked.has(item) || scenes.some((s) => judgedWrong.includes(`${s.id}.verdict${item + 1}`))) return;
      const ordinal = new RegExp(`\\b${ORDINALS[item]} (?:idea|explanation|hypothesis|possibility)\\b`, 'i');
      const own = [...stems[item]].filter((stem) => stems.every((others, i) => i === item || !others.has(stem)));
      for (const beat of scenes.slice(1).flatMap((s) => s.beats)) {
        const sentence = beat.say.split(/(?<=[.?!])\s+/).find((x) => ordinal.test(x) || own.some((stem) => stemsOf(x).has(stem)));
        const said = sentence && SAID.find(([, words]) => words.test(sentence))?.[0];
        const is = said && (work.verdicts?.[`${name} ${item + 1}`]?.is ?? said);
        if (is) return void added.set(beat, [...(added.get(beat) ?? []), { do: 'verdict', item, is, at: sentence.split(' ').slice(0, 3).join(' ') }]);
      }
    });
  }
  if (!added.size) return film;
  return { ...film, scenes: film.scenes.map((s) => ({ ...s, beats: s.beats.map((b) => (added.has(b) ? { ...b, cues: [...(b.cues ?? []), ...added.get(b)] } : b)) })) };
}

/** Numbers come in one by one, so what is said before the first of them is said while the scene before still stands */
function withoutEmptyStage(film) {
  const scenes = [];
  for (const scene of film.scenes) {
    const from = scene.beats.findIndex((b) => b.cues?.some((c) => c.do === 'show'));
    const before = scenes.at(-1);
    if (scene.kind !== 'numbers' || from <= 0 || !before) scenes.push(scene);
    else scenes.splice(-1, 1, { ...before, beats: [...before.beats, ...scene.beats.slice(0, from)] }, { ...scene, beats: scene.beats.slice(from) });
  }
  return { ...film, scenes };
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

/** These need drawings from the app */
const CIRCLE_STEPS = ['measure', 'closer', 'circle'];
const DO = { plan, gather, weigh, look, study, tell, edit, cover, measure, closer: measure, circle, write, review, mend, again: reviewAgain };

/** What can be done next, all at the same time. The circles need drawings from the app, and are looked at while the story is written. */
export function nextTasks(work) {
  const aims = work.plan ? aimed(work).map((at) => ({ step: work.looks[at].aim, at, doing: `Pointing at ${work.labels[at] || 'a figure'}` })) : [];
  return [...storyTasks(work), ...aims];
}

function storyTasks(work) {
  const list = work.needed ? [] : [{ step: 'gather', doing: 'Reading the paper' }];
  if (!work.plan) return [{ step: 'plan', doing: 'Reading the paper' }, ...list];
  const unseen = [...new Set(work.plan.chapters.flatMap(figuresOf))].filter((at) => !work.looks[at]);
  const looks = unseen.map((at) => ({ step: 'look', at, doing: `Looking at ${work.labels[at] || 'a figure'}` }));
  if (!work.verdicts) looks.unshift({ step: 'weigh', doing: 'Reading what the authors conclude' });
  if (looks.length || list.length) return [...list, ...looks];
  if (!work.notes) return [{ step: 'study', doing: 'Working out how to explain it' }];
  if (!work.told) return [{ step: 'tell', doing: 'Writing the story' }];
  if (!work.isEdited) return work.plan.chapters.flatMap((c, at) => (work.edited[at] ? [] : [{ step: 'edit', at, doing: `Reading “${c.name}” aloud` }]));
  if (!work.isCovered) return [{ step: 'cover', doing: 'Looking for what is still missing' }];
  // The writer has to know what can be pointed at
  if (aimed(work).length) return [];
  const name = (i) => `“${work.plan.chapters[i].name}”`;
  const doing = { write: 'Finding the proof for', review: 'Checking', mend: 'Correcting', again: 'Checking' };
  return work.chapters.flatMap(({ stage }, i) => (stage === 'done' ? [] : [{ step: stage, at: i, doing: `${doing[stage]} ${name(i)}` }]));
}

const STAGES = { write: 0, review: 0.5, mend: 0.7, again: 0.85, done: 1 };

export function progressOf(work) {
  const [first] = nextTasks(work).toSorted((a, b) => Number(b.step === 'write') - Number(a.step === 'write'));
  const doing = first?.doing ?? 'Checking the whole video';
  if (!work.plan) return { done: 0.02, doing };
  const figures = [...new Set(work.plan.chapters.flatMap(figuresOf))];
  const seen = figures.length ? figures.filter((at) => work.looks[at]).length / figures.length : 1;
  const written = work.chapters.reduce((sum, c) => sum + STAGES[c.stage], 0) / work.chapters.length;
  return { done: Math.round((0.08 + 0.15 * seen + (work.notes ? 0.12 : 0) + (work.told ? 0.12 : 0) + (work.isEdited ? 0.12 : 0) + 0.39 * written) * 100) / 100, doing };
}

const stateOf = ({ film, work }) => (work ? { film: null, progress: progressOf(work) } : { film, progress: null });

/** The same for the app that makes the film, with what it has to draw for the next step */
function askingFor(paper, work, drawn) {
  const draw = drawn ? nextDrawings(paper, work) : [];
  return { ...stateOf({ work }), ...(draw.length ? { draw } : {}) };
}

/** Goes up when steps that were kept can't be gone on with any more */
const FORMAT = 4;

const newWork = (paper, model) => ({
  format: FORMAT,
  model: model.name,
  passages: paper.segments.length,
  labels: Object.fromEntries(paper.segments.flatMap((s, i) => (isPicture(s) ? [[i, s.figureLabel || 'a figure']] : []))),
  plan: null,
  looks: {},
  /** What the authors conclude about each idea that the film weighs, by its board and number, and where they put the weight */
  verdicts: null,
  weight: '',
  /** What a listener has to be told, before it is worded */
  notes: null,
  /** What is said, for every scene of the plan */
  told: null,
  /** The chapters of it that were read as a listener would and written again */
  edited: {},
  isEdited: false,
  /** What has to be said in it, and whether somebody looked for that */
  needed: null,
  isCovered: false,
  /** What came in for it, with its sources */
  added: [],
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
      ? 'Making a video needs an AI key, and this preview has none on purpose. Make the video on the main site, and it shows here too.'
      : 'Making a video needs an AI key. Add an OpenRouter, Gemini or OpenAI key in Settings.'
  );
}

/** Another request is at it, so this one waits for what comes of that */
async function waitForOthers({ store, ownerId, paperId, wait }) {
  const end = Date.now() + wait.most;
  for (;;) {
    const now = await store.getFilm(ownerId, paperId);
    // While a film is made again, the old one is still there
    if (!now.isBusy || Date.now() >= end) return now.work || (now.film && !now.isBusy) ? stateOf(now) : { film: null, progress: progressOf({ plan: null }) };
    await new Promise((resolve) => setTimeout(resolve, wait.every));
  }
}

/** Does the next step of a film, and says how far it is. The app sends this again until there is a film. */
export async function takeFilmStep({ store, ownerId, paperId, headers, env, body, wait = WAIT }) {
  const before = await store.getFilm(ownerId, paperId);
  if (before.film && !before.work && !before.isBusy && body?.again !== true) return stateOf(before);
  const model = modelFor(headers, env, body?.provider);
  const [paper] = await store.getPapersById(ownerId, [paperId]);
  if (!paper) throw new StoreError(404, 'Paper not found in your library.');
  // The app asks the reader first, and says that it did
  if (!before.work && !hasPages(paper) && body?.ownDocument !== true) {
    throw new StoreError(403, 'This is your own document. It is sent to an AI only when you say so.');
  }
  const drawn = body?.drawn && typeof body.drawn === 'object' ? body.drawn : null;
  const turn = await store.beginFilmTurn(ownerId, paper.id, LONGEST_TURN_MS);
  if (!turn) return waitForOthers({ store, ownerId, paperId, wait });

  let film = null;
  try {
    // Another device may have finished it a moment ago
    if (turn.film && !turn.work && !before.film) return stateOf(turn);
    const isUsable = turn.work?.format === FORMAT && turn.work.passages === paper.segments.length;
    const work = isUsable ? turn.work : newWork(paper, model);
    const isOurs = await takeSteps({ store, ownerId, paper, model, work, drawn, turn: turn.turn });
    if (!isOurs) return stateOf(await store.getFilm(ownerId, paper.id));
    if (nextTasks(work).length) return askingFor(paper, work, drawn);
    try {
      film = finishFilm(paper, work);
    } catch (err) {
      work.told = null;
      work.chapters = work.chapters.map(() => ({ stage: 'write', draft: [], problems: [], failed: [], mends: 0 }));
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
async function takeSteps({ store, ownerId, paper, model, work, drawn, turn }) {
  let isOurs = true;
  let saving = Promise.resolve();
  const save = () => (saving = saving.then(async () => (isOurs &&= await store.saveFilmWork(ownerId, paper.id, turn, work))));
  // Whoever can't draw, such as an app from before, gets a film whose circles weren't looked at
  if (!drawn) for (const look of Object.values(work.looks)) delete look.aim;
  const tasks = nextTasks(work).filter(({ step, at }) => !CIRCLE_STEPS.includes(step) || isDrawn(paper, work, at, drawn)).slice(0, AT_ONCE);
  const done = await Promise.allSettled(
    tasks.map(async ({ step, at }) => {
      const key = `${step} ${at ?? ''}`.trim();
      try {
        await DO[step]({ store, ownerId, paper, model, work, drawn, tries: work.tries[key] ?? 0 }, at);
      } catch (err) {
        if (!err.isChance) throw err;
        const isCircle = CIRCLE_STEPS.includes(step);
        const tries = (work.tries[key] ?? 0) + 1;
        if (tries < MOST_TRIES) work.tries[key] = tries;
        else delete work.tries[key];
        // No circle is worth a film
        if (isCircle && tries >= MOST_TRIES) Object.assign(work.looks[at], { marks: [], aim: undefined });
        await save();
        if (tries >= MOST_TRIES && !isCircle) throw err;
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
