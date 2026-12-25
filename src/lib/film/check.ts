import type { PaperDocument, PaperSegment } from '../../types/paper';
import type { Box, Film, FilmBeat, FilmCue, FilmPanel, FilmScene, FilmSource } from '../../types/film.ts';
import { shownText } from '../reader/notes.ts';
import { missingNumbers, readNumbers } from './checkNumbers.ts';
import { bare, findSource, firstSentence } from './checkQuotes.ts';
import { cueWord, wordsOf } from './script.ts';

// What code can tell about a film that an AI wrote: that its quotes and numbers are the paper's, and that whatever
// it points at exists. Slips that have one right answer are mended here, the rest is named. Whether the words mean
// what the paper means is for a second look by an AI, in cloudflare/film.js.

type Paper = Pick<PaperDocument, 'segments' | 'title'> & Partial<Pick<PaperDocument, 'authors' | 'abstract'>>;
type SceneOf<K extends FilmScene['kind']> = Extract<FilmScene, { kind: K }>;

export interface FilmProblem {
  /**
   * What is wrong: a scene by its id, and in it `.beat2`, `.item1`, `.verdict1`, `.part1`, `.panelA`, `.heading`, `.text` or
   * `.parts`. Otherwise `title`, `claim1` or `film`. Numbers start at 1.
   */
  where: string;
  /** `style` is worth another try, but no reason to leave something out */
  kind: 'shape' | 'quote' | 'number' | 'reference' | 'length' | 'figure' | 'judged' | 'style';
  /** For the AI that mends it */
  what: string;
}

export interface Findings {
  problems: FilmProblem[];
  /** What was put right, for whoever wants to know how well the AI writes */
  mended: string[];
}

/** Spoken, about 20 seconds. More is too long for one picture. */
const LONGEST_BEAT = 60;
const FEWEST_WORDS = 120;
/** About 20 minutes */
const MOST_WORDS = 3200;
const FEWEST_BEATS = 5;
const MOST_QUOTE_WORDS = 80;
/** Smaller than this, a panel or a circle can't be seen */
export const SMALLEST_PANEL = 0.004;
const SMALLEST_POINT = 0.0003;
/** Models measure pictures roughly, so a box may stick out a little, and is cut */
const OVERHANG = 0.05;

export const cleanText = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
export const asList = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];

export const isPicture = (segment?: PaperSegment) =>
  Boolean(segment && (segment.type === 'figure' || segment.type === 'table') && segment.assetKey && !segment.isBoilerplate);

/** An equation whose LaTeX was read */
export const isEquation = (segment?: PaperSegment): segment is PaperSegment & { latex: string } =>
  Boolean(segment?.type === 'equation' && segment.latex && segment.latex !== 'undefined');

/** The numbers of the figures that a film has to show. Tables may be left out. */
export const figuresToShow = (paper: Pick<Paper, 'segments'>): number[] =>
  paper.segments.flatMap((s, i) => (isPicture(s) && s.type === 'figure' && !s.table ? [i] : []));

/** "h" of a column "Time (h)", whose cells have only the numbers. Powers of ten are left to the reader. */
const unitOf = (heading: string): string => heading?.match(/[([]([^()[\]\d]+)[)\]]\s*$/)?.[1] ?? '';

/** What a passage says, for looking up numbers */
function textOf(segment?: PaperSegment): string {
  if (!segment) return '';
  const { rows = [], headers = [], notes = '' } = segment.table ?? {};
  let units: string[] = [];
  const cells = rows
    .map((row, r) => {
      if (headers.includes(r)) units = row.map(unitOf);
      return row.map((cell, c) => (units[c] && !headers.includes(r) && /\d\s*$/.test(cell) ? `${cell} ${units[c]}` : cell)).join(' ; ');
    })
    .join('\n');
  return [shownText(segment), segment.type === 'equation' && segment.spokenText, cells, notes].filter(Boolean).join('\n');
}

/** A box inside its picture, cut where it sticks out a little. Null when it isn't one. */
export function cleanBox(value: unknown, smallest = 0): Box | null {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) return null;
  const [x, y, w, h] = value as Box;
  if (w <= 0 || h <= 0 || x < -OVERHANG || y < -OVERHANG || x + w > 1 + OVERHANG || y + h > 1 + OVERHANG) return null;
  const [left, top, right, bottom] = [Math.max(0, x), Math.max(0, y), Math.min(1, x + w), Math.min(1, y + h)];
  const box: Box = [left, top, right - left, bottom - top];
  return box[2] > 0 && box[3] > 0 && box[2] * box[3] >= smallest ? (box.map((n) => Math.round(n * 1e4) / 1e4) as Box) : null;
}

const plainTex = (latex: string) => latex.replace(/\\(?:left|right|displaystyle|[,;:! ])|\\(?:label|tag)\{[^}]*\}|[\s{}$]/g, '').replace(/[.,;]+$/, '');

function isBalanced(latex: string): boolean {
  let depth = 0;
  for (const c of latex.replace(/\\[{}]/g, '')) {
    if (c === '{') depth++;
    if (c === '}' && --depth < 0) return false;
  }
  return depth === 0 && (latex.match(/\\left(?![a-z])/g)?.length ?? 0) === (latex.match(/\\right(?![a-z])/g)?.length ?? 0);
}

/** The words of a beat that come nearest to those of a cue, for a cue that has them slightly wrong */
function nearestWords(say: string, at: string): string | undefined {
  const words = wordsOf(at);
  for (let length = words.length; length > 0; length--) {
    for (let from = 0; from + length <= words.length; from++) {
      const some = words.slice(from, from + length).join(' ');
      if ((length > 1 || some.length > 4) && cueWord(say, some) >= 0) return some;
    }
  }
  return undefined;
}

/** The voice says units and signs best as words. */
const spoken = (say: string) =>
  cleanText(say)
    .replace(/(?:\*\*|__|`)/g, '')
    .replace(/\s*(?:\[\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\]|\[S?\d+\])/g, '')
    .replace(/\bfig(s?)\.\s*(?=\d)/gi, 'Figure$1 ')
    .replace(/[~∼≈]\s*(?=\d)/g, 'about ')
    .replace(/\s*±\s*(?=\d)/g, ' plus or minus ')
    .replace(/(\d)\s*%/g, '$1 percent')
    .replace(/(\d)\s*(?:Å|A\u030a)/g, '$1 angstroms');

/** The longest run of words that a beat shares with what it quotes, if it is a long one */
function copiedWords(say: string, sources: FilmSource[]): string {
  const said = wordsOf(say);
  const own = said.map(bare);
  const quotes = sources.map((s) => ` ${wordsOf(s.quote).map(bare).join(' ')} `);
  for (let from = 0; from + MOST_COPIED < own.length + 1; from++) {
    if (quotes.some((q) => q.includes(` ${own.slice(from, from + MOST_COPIED).join(' ')} `))) return said.slice(from, from + MOST_COPIED).join(' ');
  }
  return '';
}

/** What a colleague wouldn't say */
const CHATTER = /\b(?:let[’']s|dive in|deep dive|fascinating|crucially|game[- ]chang\w+|groundbreaking|revolutionary|remarkabl[ey]|stay tuned|buckle up|imagine|not just)\b/i;
/** What the narrator would only say to somebody who makes the film */
const BACKSTAGE = /\b(?:verdicts?|(?:the|this) board|in the (?:yes|no) direction|(?:\w+) item (?:now |is |gets|receives|finds)|this (?:film|scene|chapter)|awkward(?:ly)?)\b/i;
/** The narrator is none of the authors. In capitals, WE is short for something. */
const WE = /\b(?:[Ww]e|[Oo]urs?|OURS?)\b/;
/** So many words in a row that are the paper's own aren't told, but read out */
const MOST_COPIED = 12;
const LONGEST_STATEMENT = 18;
const UNSPEAKABLE = /[$\\{}^_=<>|#*~≈≤≥±×√∑∫]/;
/** "Figure 3", and lists where they are announced: "In Figure 2, 40 cells" names one */
const MENTION = /\b(?:(?:figure|fig\.?|table)\s+(?:[A-Z]\.?)?\d+|(?:figures|figs\.?|tables)\s+(?:[A-Z]?\d+[a-z]?(?:\s*,\s*|\s*[–-]\s*))*[A-Z]?\d+[a-z]?(?:,?\s+(?:and|to)\s+[A-Z]?\d+)?)/gi;

/** The figures or tables that a text names, as "f3" and "t1", with those in lists and ranges: "Figs. 2, 4 and 6-8" */
export function namedIn(text: string): Set<string> {
  const names = new Set<string>();
  for (const { 1: kind, 2: list } of text.matchAll(/\b(fig|tab)(?:ure|le)?s?\b\.?((?:[\s\d.,()–-]|and\b|to\b|[A-Za-z](?![a-z]))*)/gi)) {
    let before: { number: number; end: number } | null = null;
    for (const { 0: number, index } of list.matchAll(/(?:[A-Z]\.?)?\d+(?:\.\d+)*/gi)) {
      const isRange = before && /^[A-Z]?\s*(?:–|-|to)\s*$/.test(list.slice(before.end, index)) && Number(number) - before.number < 20;
      if (isRange) for (let n = before!.number + 1; n < Number(number); n++) names.add(`${kind[0]}${n}`.toLowerCase());
      names.add(`${kind[0]}${number}`.toLowerCase());
      before = { number: Number(number), end: index + number.length };
    }
  }
  return names;
}

class Checker implements Findings {
  problems: FilmProblem[] = [];
  mended: string[] = [];
  private paper: Paper;
  private text?: string;
  private labels: Set<string>;

  constructor(paper: Paper) {
    this.paper = paper;
    this.labels = new Set(paper.segments.flatMap((s) => (s.type === 'figure' || s.type === 'table' ? [...namedIn(`${s.figureLabel ?? ''} ${shownText(s).slice(0, 40)}`)] : [])));
  }

  fail(where: string, kind: FilmProblem['kind'], what: string) {
    this.problems.push({ where, kind, what });
  }

  mend(where: string, what: string) {
    this.mended.push(`${where}: ${what}`);
  }

  /** The whole paper, letters and digits only. It takes a while in a long one, and few films need it. */
  private whole(): string {
    const { title, authors = '', abstract = '', segments } = this.paper;
    return (this.text ??= bare([title, authors, abstract, ...segments.map(textOf)].join(' ')));
  }

  numbers(where: string, said: string, sources: FilmSource[]) {
    const texts = [...new Set(sources.map((s) => s.segment))].map((i) => textOf(this.paper.segments[i]));
    const checker = this;
    const missing = missingNumbers(said, texts, { includes: (name: string) => checker.whole().includes(name) });
    if (missing.length) this.fail(where, 'number', `"${missing.join('", "')}" is not in the passages that are named as sources`);
    for (const [mention] of said.matchAll(MENTION)) {
      if ([...namedIn(mention)].some((name) => !this.labels.has(name))) this.fail(where, 'reference', `the paper has no ${mention}`);
    }
  }

  sources(where: string, raw: unknown): FilmSource[] {
    const wanted = asList(raw);
    const found: FilmSource[] = [];
    const lost: string[] = [];
    for (const item of wanted) {
      const source = { segment: Number(item.segment), quote: cleanText(item.quote) };
      const placed = findSource(this.paper.segments, source);
      if (!placed || wordsOf(placed.quote).length > MOST_QUOTE_WORDS) {
        lost.push(`"${source.quote}" is not in passage ${source.segment}`);
        continue;
      }
      if (placed.segment !== source.segment) this.mend(where, `the quote is from passage ${placed.segment}, not ${source.segment}`);
      else if (placed.quote !== source.quote) this.mend(where, 'the quote was not word for word');
      found.push(placed);
    }
    if (lost.length && !found.length) this.fail(where, 'quote', lost.join(', '));
    else for (const what of lost) this.mend(where, `left out a source: ${what}`);
    return found;
  }

  cue(where: string, scene: FilmScene, raw: Record<string, unknown>, say: string): FilmCue[] {
    const lose = (why: string) => (this.mend(where, `left out a cue: ${why}`), []);
    const said = cleanText(raw.at);
    const at = said && (cueWord(say, said) >= 0 ? said : nearestWords(say, said));
    if (said && at !== said) this.mend(where, `"${said}" is not said there, ${at ? `so the cue is at "${at}"` : 'so the cue is at the start'}`);
    const when = at ? { at } : {};
    const isItem = (n: unknown) => (scene.kind === 'board' || scene.kind === 'numbers') && Number.isInteger(n) && Boolean(scene.items[n as number]);
    const panel = (id: unknown) => (scene.kind === 'figure' ? scene.panels.find((p) => p.id.toLowerCase() === String(id).trim().toLowerCase())?.id : undefined);
    switch (raw.do) {
      case 'show':
        return isItem(raw.item) ? [{ do: 'show', item: raw.item as number, ...when }] : lose('there is no such item');
      case 'verdict': {
        const is = (['yes', 'no', 'partly', 'open'] as const).find((v) => v === raw.is);
        return isItem(raw.item) && is && scene.kind === 'board' && scene.style === 'questions' ? [{ do: 'verdict', item: raw.item as number, is, ...when }] : lose('there is no such verdict');
      }
      case 'focus': {
        if (scene.kind !== 'figure') return lose('there is no figure');
        const wanted = Array.isArray(raw.panels) ? raw.panels : [];
        const panels = wanted.flatMap((id) => panel(id) ?? []);
        return wanted.length && !panels.length ? lose(`there is no panel ${wanted.join(', ')}`) : [{ do: 'focus', panels, ...when }];
      }
      case 'point': {
        const id = panel(raw.panel);
        const box = cleanBox(raw.box, SMALLEST_POINT);
        const label = cleanText(raw.label);
        return id && box ? [{ do: 'point', panel: id, box, ...(label && { label }), ...when }] : lose('it points at nothing');
      }
      case 'part':
        return scene.kind === 'equation' && scene.parts[raw.part as number] ? [{ do: 'part', part: raw.part as number, ...when }] : lose('the equation has no such part');
      default:
        return lose(`"${raw.do}" is unknown`);
    }
  }

  beat(where: string, scene: FilmScene, raw: Record<string, unknown>): FilmBeat {
    const say = spoken(cleanText(raw.say));
    let sources = this.sources(where, raw.sources);
    if (!asList(raw.sources).length && 'segment' in scene) {
      sources = [findSource(this.paper.segments, { segment: scene.segment, quote: '' })].flatMap((s) => s ?? []);
      if (sources.length) this.mend(where, 'named the figure itself as the source');
    }
    if (UNSPEAKABLE.test(say)) this.fail(where, 'shape', `"${say.match(UNSPEAKABLE)![0]}" can't be said: write every sign and formula in words`);
    if (CHATTER.test(say)) this.fail(where, 'style', `"${say.match(CHATTER)![0]}" is chatter: say what was found, in plain words`);
    if (WE.test(say)) this.fail(where, 'shape', `"${say.match(WE)![0]}" sounds as if the narrator had done the work: say "the authors"`);
    if (BACKSTAGE.test(say)) this.fail(where, 'style', `"${say.match(BACKSTAGE)![0]}" speaks of the film and not of the paper: say what became of the idea itself`);
    if (scene.kind === 'title' && bare(say).includes(bare(this.paper.title))) this.fail(where, 'style', 'the title is on the stage and is not read out: say what is puzzling');
    const copied = scene.kind === 'quote' ? '' : copiedWords(say, sources);
    if (copied) this.fail(where, 'style', `"${copied}" is the paper's own wording: tell it in plain spoken words`);
    const length = wordsOf(say).length;
    if (length > LONGEST_BEAT) this.fail(where, 'length', `${length} words are too many for one beat: keep to ${LONGEST_BEAT - 15}`);
    this.numbers(where, say, sources);
    const cues = asList(raw.cues).flatMap((cue) => this.cue(where, scene, cue, say));
    for (const cue of cues) if (cue.do === 'point' && cue.label) this.numbers(where, cue.label, sources);
    cues.sort((a, b) => cueWord(say, a.at) - cueWord(say, b.at));
    return { say, sources, ...(cues.length ? { cues } : {}) };
  }

  /** What a scene shows, without its beats. Null when it can't be shown. */
  stage(where: string, raw: Record<string, unknown>, boards: Map<string, SceneOf<'board'>>): FilmScene | null {
    const base = { id: where, chapter: cleanText(raw.chapter), ...(Number.isInteger(raw.claim) ? { claim: raw.claim as number } : {}), beats: [] as FilmBeat[] };
    const refuse = (what: string) => (this.fail(where, 'shape', what), null);
    /** What can't be shown is said over the words of the paper that prove it */
    const over = (why: string): FilmScene | null => {
      const proof = asList(raw.beats).flatMap((beat) => asList(beat.sources)).map((s) => findSource(this.paper.segments, { segment: Number(s.segment), quote: cleanText(s.quote) }));
      const source = proof.find((s) => s && this.paper.segments[s.segment].type === 'prose');
      return source ? (this.mend(where, `${why}, so it shows what it quotes`), { ...base, kind: 'quote', source }) : refuse(why);
    };
    const heading = cleanText(raw.heading);
    const segment = Number(raw.segment);
    const passage = this.paper.segments[segment];
    switch (raw.kind) {
      case 'title':
        return { ...base, kind: 'title' };
      case 'statement': {
        const text = spoken(cleanText(raw.text));
        const strong = (Array.isArray(raw.strong) ? raw.strong : []).map(cleanText).filter((s) => s && text.includes(s));
        if (wordsOf(text).length > LONGEST_STATEMENT) this.fail(`${where}.text`, 'style', `${wordsOf(text).length} words are too many to fill the stage: one sentence of at most 14`);
        return text ? { ...base, kind: 'statement', text, ...(strong.length ? { strong } : {}) } : over('the statement had no text');
      }
      case 'board': {
        const board = cleanText(raw.board) || where;
        const before = boards.get(board);
        if (before) return { ...before, ...base };
        const style = (['questions', 'steps', 'points'] as const).find((s) => s === raw.style) ?? 'points';
        const items = asList(raw.items).flatMap((item) => {
          const [title, text] = [cleanText(item.title), cleanText(item.text)];
          return title || text ? [{ title: title || text, ...(title && text ? { text } : {}) }] : [];
        });
        if (!items.length) return over('the board had no items');
        const scene: SceneOf<'board'> = { ...base, kind: 'board', board, style, heading, items };
        boards.set(board, scene);
        return scene;
      }
      case 'figure': {
        if (!isPicture(passage)) return refuse(`passage ${raw.segment} is no figure or table with a picture`);
        const panels: FilmPanel[] = [];
        for (const item of asList(raw.panels)) {
          const id = String(item.id ?? '').trim();
          const box = cleanBox(item.box, SMALLEST_PANEL);
          if (id && box && !panels.some((p) => p.id.toLowerCase() === id.toLowerCase())) panels.push({ id, box, name: cleanText(item.name) });
          else this.mend(where, `left out panel ${id || 'without a name'}, which has no place in the picture`);
        }
        if (!panels.length) panels.push({ id: '1', box: [0, 0, 1, 1], name: '' });
        return { ...base, kind: 'figure', segment, heading, panels };
      }
      case 'equation': {
        if (!isEquation(passage)) return over(`passage ${raw.segment} is no equation`);
        const parts = asList(raw.parts).flatMap((p) => (cleanText(p.latex) ? [{ latex: cleanText(p.latex), meaning: cleanText(p.meaning) || null }] : []));
        const isWhole = plainTex(parts.map((p) => p.latex).join('')) === plainTex(passage.latex) && parts.every((p) => isBalanced(p.latex));
        if (!isWhole) this.fail(`${where}.parts`, 'shape', `the parts must give exactly ${passage.latex} when joined, and each must be a formula by itself, with its braces closed`);
        return { ...base, kind: 'equation', segment, heading, parts: isWhole ? parts : [{ latex: passage.latex, meaning: null }] };
      }
      case 'numbers': {
        const items = asList(raw.items).flatMap((item) => {
          const text = cleanText(item.text);
          const printed = readNumbers(text)[0]?.value;
          return text && printed !== undefined ? [{ value: printed, text, label: cleanText(item.label) }] : [];
        });
        return items.length ? { ...base, kind: 'numbers', heading, items } : over('there were no numbers');
      }
      case 'quote': {
        const [wanted] = asList([raw.source]);
        const source = wanted && findSource(this.paper.segments, { segment: Number(wanted.segment), quote: cleanText(wanted.quote) });
        return source ? { ...base, kind: 'quote', source } : over('the quote is not in the paper');
      }
      default:
        return refuse(`"${raw.kind}" is no kind of scene`);
    }
  }

  /** The words a scene shows, which need the same proof as those that are said */
  shownTexts(scene: FilmScene) {
    const own = 'segment' in scene ? [{ segment: scene.segment, quote: '' }] : [];
    const sources = [...own, ...scene.beats.flatMap((b) => b.sources)];
    const look = (part: string, text?: string | null) => text && this.numbers(`${scene.id}.${part}`, text, sources);
    if ('heading' in scene) look('heading', scene.heading);
    if (scene.kind === 'statement') look('text', scene.text);
    if (scene.kind === 'board') scene.items.forEach((item, i) => look(`item${i + 1}`, `${item.title}. ${item.text ?? ''}`));
    if (scene.kind === 'numbers') scene.items.forEach((item, i) => look(`item${i + 1}`, `${item.text}. ${item.label}`));
    if (scene.kind === 'equation') scene.parts.forEach((part, i) => look(`part${i + 1}`, part.meaning));
    if (scene.kind === 'figure') scene.panels.forEach((panel) => look(`panel${panel.id}`, panel.name));
  }

  scenes(raw: unknown, boards: Map<string, SceneOf<'board'>>): FilmScene[] {
    const ids = new Set<string>();
    return asList(raw).flatMap((item, i) => {
      let id = cleanText(item.id) || `scene${i + 1}`;
      while (ids.has(id)) id += '+';
      ids.add(id);
      const isKnown = boards.has(cleanText(item.board));
      const scene = this.stage(id, item, boards);
      if (!scene) return [];
      const beats = asList(item.beats).filter((beat) => cleanText(beat.say));
      scene.beats = beats.map((beat, b) => this.beat(`${id}.beat${b + 1}`, scene, beat));
      if (!scene.beats.length) return (this.fail(id, 'shape', 'nothing is said in this scene'), []);
      if (!isKnown) this.shownTexts(scene);
      return [scene];
    });
  }

  claims(raw: unknown): Film['claims'] {
    return asList(raw).flatMap((item, i) => {
      const text = spoken(cleanText(item.text));
      const where = `claim${i + 1}`;
      const sources = this.sources(where, item.sources);
      if (!text || !sources.length) return (text && !asList(item.sources).length && this.fail(where, 'quote', 'a claim needs a source'), [{ text, sources }]);
      this.numbers(where, text, sources);
      return [{ text, sources }];
    });
  }
}

const findings = ({ problems, mended }: Checker): Findings => ({ problems, mended });

/** Checks scenes on their own, while the rest of a film isn't written yet. `boards` has those of earlier scenes, and gets the new ones. */
export function checkScenes(raw: unknown, paper: Paper, boards = new Map<string, SceneOf<'board'>>()): Findings & { scenes: FilmScene[] } {
  const checker = new Checker(paper);
  return { scenes: checker.scenes(raw, boards), ...findings(checker) };
}

export function checkClaims(raw: unknown, paper: Paper): Findings & { claims: Film['claims'] } {
  const checker = new Checker(paper);
  return { claims: checker.claims(raw), ...findings(checker) };
}

/**
 * Checks a whole film. `leftOut` are the figures that it leaves out for a reason. The film that comes back has what
 * could be mended; what is in `problems` still has to go, see withoutFailed.
 */
export function checkFilm(raw: unknown, paper: Paper & Pick<PaperDocument, 'id'>, leftOut: number[] = []): Findings & { film: Film } {
  const checker = new Checker(paper);
  const { title, claims, scenes, model, madeAt } = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Film, unknown>>;
  const film: Film = {
    version: 1,
    paperId: paper.id,
    title: cleanText(title),
    claims: checker.claims(claims),
    scenes: checker.scenes(scenes, new Map()),
    model: cleanText(model),
    madeAt: Number(madeAt) || 0,
  };
  const everything = film.claims.flatMap((c) => c.sources).concat(film.scenes.flatMap((s) => s.beats.flatMap((b) => b.sources)));
  if (film.title) checker.numbers('title', film.title, everything);
  else checker.fail('title', 'shape', 'the film needs the question it answers');
  for (const scene of film.scenes) if (scene.claim !== undefined && !film.claims[scene.claim]) delete scene.claim;

  const beats = film.scenes.flatMap((s) => s.beats);
  const words = beats.reduce((sum, b) => sum + wordsOf(b.say).length, 0);
  if (words < FEWEST_WORDS || beats.length < FEWEST_BEATS) checker.fail('film', 'length', `${words} words in ${beats.length} beats are too few for a film`);
  if (words > MOST_WORDS) checker.fail('film', 'length', `${words} words are too many for a film`);
  const heard = new Set<string>();
  for (const scene of film.scenes) {
    scene.beats.forEach((beat, i) => {
      const same = bare(beat.say);
      if (heard.has(same)) checker.fail(`${scene.id}.beat${i + 1}`, 'shape', 'the film has said this before, word for word');
      heard.add(same);
    });
  }
  const shown = new Set(film.scenes.flatMap((s) => (s.kind === 'figure' ? [s.segment] : [])));
  for (const at of figuresToShow(paper)) {
    if (!shown.has(at) && !leftOut.includes(at)) checker.fail('film', 'figure', `${paper.segments[at].figureLabel || 'A figure'} (passage ${at}) is not shown, and nothing says why`);
  }
  return { film, ...findings(checker) };
}

/** What a panel or figure is called where its own words had to go */
const labelOf = (paper: Paper, segment: number) => paper.segments[segment]?.figureLabel || paper.segments[segment]?.equationLabel || '';

/** The film without what failed. What stands around it is kept wherever it still makes sense. */
export function withoutFailed(film: Film, problems: Pick<FilmProblem, 'where' | 'kind'>[], paper: Paper): Film {
  const failed = new Set(problems.filter((p) => p.kind !== 'style').map((p) => p.where));
  if (!failed.size) return film;
  const itemsOf = new Map<string, number[]>();
  /** The items of a board or of numbers that stay. A board that comes back loses the same ones. */
  const kept = (scene: SceneOf<'board'> | SceneOf<'numbers'>) => {
    const key = scene.kind === 'board' ? `board ${scene.board}` : scene.id;
    const own = scene.items.flatMap((_, i) => (failed.has(`${scene.id}.item${i + 1}`) ? [] : [i]));
    if (!itemsOf.has(key)) itemsOf.set(key, own);
    return itemsOf.get(key)!;
  };
  const claimsKept = film.claims.flatMap((c, i) => (failed.has(`claim${i + 1}`) || !c.text || !c.sources.length ? [] : [i]));

  const scenes = film.scenes.flatMap((scene): FilmScene[] => {
    const has = (part: string) => failed.has(`${scene.id}.${part}`);
    // While the narrator answers it, the question can stand there. A film without its last scene has no end.
    const asks = scene.kind === 'statement' && has('text') && !failed.has('title') && film.title;
    if (failed.has(scene.id) || (has('text') && !asks)) return [];
    let beats = scene.beats.filter((_, i) => !has(`beat${i + 1}`));
    const next = { ...scene, ...(asks ? { text: asks, strong: [] } : {}), claim: scene.claim === undefined ? -1 : claimsKept.indexOf(scene.claim) } as FilmScene;
    if (next.claim! < 0) delete next.claim;
    if ('heading' in next && has('heading')) next.heading = 'segment' in next ? labelOf(paper, next.segment) : '';
    if (next.kind === 'board' || next.kind === 'numbers') {
      const items = kept(next);
      if (!items.length) return [];
      beats = beats.map((beat) => withCues(beat, (cue) => (cue.do === 'verdict' && has(`verdict${cue.item + 1}`) ? null : cue)));
      next.items = items.map((i) => next.items[i]) as typeof next.items;
      beats = beats.map((beat) => withCues(beat, (cue) => ('item' in cue ? (items.includes(cue.item) ? { ...cue, item: items.indexOf(cue.item) } : null) : cue)));
    }
    if (next.kind === 'equation') {
      next.parts = next.parts.map((part, i) => (has(`part${i + 1}`) ? { ...part, meaning: null } : part));
      const { parts } = next;
      beats = beats.map((beat) => withCues(beat, (cue) => (cue.do === 'part' && !parts[cue.part]?.meaning ? null : cue)));
    }
    if (next.kind === 'figure') next.panels = next.panels.map((panel) => (has(`panel${panel.id}`) ? { ...panel, name: '' } : panel));
    return beats.length ? [{ ...next, beats }] : [];
  });
  return { ...film, title: failed.has('title') ? paper.title : film.title, claims: claimsKept.map((i) => film.claims[i]), scenes };
}

function withCues(beat: FilmBeat, change: (cue: FilmCue) => FilmCue | null): FilmBeat {
  const { cues, ...rest } = beat;
  const next = (cues ?? []).flatMap((cue) => change(cue) ?? []);
  return next.length ? { ...rest, cues: next } : rest;
}

/** A scene that can't be wrong, for a figure of which nothing else was left: the start of its caption, read out */
export function captionScene(paper: Paper, segment: number, base: { id: string; chapter: string; panels?: FilmPanel[] }): FilmScene | null {
  const passage = paper.segments[segment];
  if (!isPicture(passage)) return null;
  const caption = spoken(firstSentence(passage.spokenText || ''));
  const sources = [{ segment, quote: firstSentence(shownText(passage)) }];
  const scene: FilmScene = {
    id: base.id,
    chapter: base.chapter,
    kind: 'figure',
    segment,
    heading: labelOf(paper, segment),
    panels: base.panels?.length ? base.panels : [{ id: '1', box: [0, 0, 1, 1], name: '' }],
    beats: [],
  };
  const checker = new Checker(paper);
  checker.beat(scene.id, scene, { say: caption, sources });
  const isSayable = caption && checker.problems.every((p) => p.kind === 'style');
  scene.beats = [{ say: isSayable ? caption : `This is ${scene.heading || 'a figure of the paper'}.`, sources }];
  return scene;
}
