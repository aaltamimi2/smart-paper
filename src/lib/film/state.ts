import type { Box, Film, FilmBeat, FilmCue, FilmPanel, FilmScene, FilmSource } from '../../types/film.ts';
import { beatsOf, cueWord, wordsOf, type PlacedBeat } from './script.ts';

export type Verdict = 'yes' | 'no' | 'partly' | 'open';

/** A circled spot of a figure */
export interface StagePoint {
  panel: string;
  /** Where it is in the whole picture */
  box: Box;
  label?: string;
}

/** What the cues so far have done to one thing on the stage */
export interface Shown {
  /** Items brought in, in their order in the list */
  items: number[];
  verdicts: Record<number, Verdict>;
  /** The item the voice is about, if this scene has come to one */
  now: number | null;
  /** The panels in focus. None is the whole figure. */
  panels: string[];
  points: StagePoint[];
  /** The part of the equation that is lit */
  part: number | null;
}

/** One thing on the stage. Scenes about the same thing share its key, so it stays when the scene changes. */
export interface StageThing {
  key: string;
  scene: FilmScene;
  shown: Shown;
}

export interface StageState extends StageThing {
  sceneIndex: number;
  beat: FilmBeat;
  /** The beat's place in the scene */
  inScene: number;
  /** What the story isn't done with, kept small at the side */
  docked: StageThing | null;
}

const EMPTY: Shown = { items: [], verdicts: {}, now: null, panels: [], points: [], part: null };

/** Boards are known by name, figures and equations by their passage. Anything else belongs to its scene alone. */
export function thingOf(scene: FilmScene, sceneIndex: number): string {
  if (scene.kind === 'board') return `board:${scene.board}`;
  if (scene.kind === 'figure' || scene.kind === 'equation') return `${scene.kind}:${scene.segment}`;
  return `scene:${sceneIndex}`;
}

const findPanel = (scene: FilmScene, id: string): FilmPanel | undefined =>
  scene.kind === 'figure' ? scene.panels?.find((p) => p.id.toLowerCase() === String(id).toLowerCase()) : undefined;

/** The place in a picture of a box that is measured in one of its panels */
export const within = ([x, y, w, h]: Box, [px, py, pw, ph]: Box): Box => [x + px * w, y + py * h, pw * w, ph * h];

/** Applies a cue. One that names something the scene doesn't have changes nothing. */
function act(shown: Shown, scene: FilmScene, cue: FilmCue): Shown {
  const hasItem = (item: number) => (scene.kind === 'board' || scene.kind === 'numbers') && Boolean(scene.items[item]);
  const withItem = (item: number) => (shown.items.includes(item) ? shown.items : [...shown.items, item].sort((a, b) => a - b));
  switch (cue.do) {
    case 'show':
      return hasItem(cue.item) ? { ...shown, items: withItem(cue.item), now: cue.item } : shown;
    case 'verdict':
      return hasItem(cue.item) ? { ...shown, items: withItem(cue.item), now: cue.item, verdicts: { ...shown.verdicts, [cue.item]: cue.is } } : shown;
    case 'focus': {
      const panels = (cue.panels ?? []).flatMap((id) => findPanel(scene, id)?.id ?? []);
      return scene.kind !== 'figure' || (cue.panels?.length && !panels.length) ? shown : { ...shown, panels, points: [] };
    }
    case 'point': {
      const panel = findPanel(scene, cue.panel);
      if (!panel || !Array.isArray(cue.box) || cue.box.length !== 4) return shown;
      const point = { panel: panel.id, box: within(panel.box, cue.box), label: cue.label };
      // A spot in a panel that isn't in focus brings its panel into focus
      return shown.panels.includes(panel.id) ? { ...shown, points: [...shown.points, point] } : { ...shown, panels: [panel.id], points: [point] };
    }
    case 'part':
      return scene.kind === 'equation' && scene.parts[cue.part] ? { ...shown, part: cue.part } : shown;
    default:
      return shown;
  }
}

interface Script {
  beats: PlacedBeat[];
  keys: string[];
  /** For every beat, its cues with the word each comes at */
  cues: { cue: FilmCue; word: number }[][];
  /** What is there from the start, for every thing: the items that no cue ever brings in */
  start: Map<string, Shown>;
}

const scripts = new WeakMap<Film, Script>();

function scriptOf(film: Film): Script {
  const known = scripts.get(film);
  if (known) return known;
  const beats = beatsOf(film);
  const keys = film.scenes.map(thingOf);
  // A cue whose words aren't said comes at the start, so what it shows is never missed
  const cues = beats.map(({ beat }) =>
    (beat.cues ?? []).map((cue) => ({ cue, word: Math.max(0, cueWord(beat.say, cue.at)) })).sort((a, b) => a.word - b.word)
  );
  const start = new Map<string, Shown>();
  film.scenes.forEach((scene, i) => {
    if (scene.kind !== 'board' && scene.kind !== 'numbers') return;
    const cued = new Set(cues.flatMap((list, b) => (keys[beats[b].sceneIndex] === keys[i] ? list.map(({ cue }) => ('item' in cue ? cue.item : -1)) : [])));
    start.set(keys[i], { ...EMPTY, items: scene.items.flatMap((_, item) => (cued.has(item) ? [] : item)) });
  });
  const script = { beats, keys, cues, start };
  scripts.set(film, script);
  return script;
}

/** What is on the stage while the voice is at this word of this beat of the film. Null only for a film without beats. */
export function stageAt(film: Film, beat: number, word: number): StageState | null {
  const { beats, keys, cues, start } = scriptOf(film);
  if (!beats.length) return null;
  const now = Math.max(0, Math.min(beats.length - 1, Math.trunc(beat) || 0));
  const things = new Map<string, Shown>();
  for (let b = 0; b <= now; b++) {
    const { scene, sceneIndex, inScene } = beats[b];
    const key = keys[sceneIndex];
    let shown = things.get(key) ?? start.get(key) ?? EMPTY;
    if (inScene === 0) {
      // The camera waits where it is when the next scene is about the same figure and soon moves it on
      const moves = keys[sceneIndex - 1] === key && cues[b].some(({ cue }) => cue.do === 'focus' || cue.do === 'point' || cue.do === 'part');
      shown = moves ? { ...shown, now: null } : { ...shown, now: null, panels: [], points: [], part: null };
    }
    for (const cue of cues[b]) if (b < now || cue.word <= Math.max(0, word)) shown = act(shown, scene, cue.cue);
    things.set(key, shown);
  }
  const { scene, sceneIndex, inScene, beat: said } = beats[now];
  const key = keys[sceneIndex];
  const thing = dockedAt(film.scenes, keys, sceneIndex);
  const docked = thing === null ? null : { key: keys[thing], scene: film.scenes[thing], shown: things.get(keys[thing]) ?? start.get(keys[thing]) ?? EMPTY };
  return { key, scene, shown: things.get(key)!, sceneIndex, inScene, beat: said, docked };
}

/** How many scenes an equation stays at the side */
const EQUATION_STAYS = 2;

/**
 * The scene whose subject is kept at the side: an equation that the next scenes of its chapter build on, the
 * figure that numbers were read from, or a board that comes back later.
 */
function dockedAt(scenes: FilmScene[], keys: string[], at: number): number | null {
  const { kind, chapter } = scenes[at];
  if (kind !== 'figure' && kind !== 'numbers') return null;
  for (let i = at - 1; i >= Math.max(0, at - EQUATION_STAYS) && scenes[i].chapter === chapter; i--) if (scenes[i].kind === 'equation') return i;
  const last = scenes[at - 1];
  if (kind === 'numbers' && last?.kind === 'figure' && last.chapter === chapter) return at - 1;
  for (let i = at - 1; i >= 0; i--) if (scenes[i].kind === 'board' && keys.includes(keys[i], at)) return i;
  return null;
}

export interface FilmChapter {
  name: string;
  /** How much of the film it takes, 0 to 1, and how much came before it */
  length: number;
  from: number;
  /** The first beat of it */
  beat: number;
}

/** The film's chapters, with their lengths by the number of words */
export function chaptersOf(film: Film): FilmChapter[] {
  const beats = beatsOf(film);
  const total = beats.reduce((sum, { beat }) => sum + wordsOf(beat.say).length, 0) || 1;
  const chapters: FilmChapter[] = [];
  let said = 0;
  beats.forEach(({ scene, beat }, i) => {
    const length = wordsOf(beat.say).length / total;
    const last = chapters[chapters.length - 1];
    if (last?.name === scene.chapter) last.length += length;
    else chapters.push({ name: scene.chapter, length, from: said, beat: i });
    said += length;
  });
  return chapters;
}

/** How far the film is, 0 to 1 */
export function progressAt(film: Film, beat: number, word: number): number {
  let said = 0;
  let total = 0;
  beatsOf(film).forEach(({ beat: { say } }, i) => {
    const words = wordsOf(say).length;
    total += words;
    said += i < beat ? words : i === beat ? Math.max(0, Math.min(words, word + 1)) : 0;
  });
  return total ? said / total : 0;
}

/** What each claim of the film is by now: not begun, being told, told so far, or done */
export function claimsAt(film: Film, sceneIndex: number): ('ahead' | 'now' | 'begun' | 'done')[] {
  return film.claims.map((_, claim) => {
    const at = film.scenes.flatMap((scene, i) => (scene.claim === claim ? i : []));
    if (at.includes(sceneIndex)) return 'now';
    if (!at.length || at[0] > sceneIndex) return 'ahead';
    return at[at.length - 1] < sceneIndex ? 'done' : 'begun';
  });
}

/** The source to name while a beat is said. A figure speaks for itself where the beat names none. */
export function sourceAt({ scene, beat }: Pick<StageState, 'scene' | 'beat'>): FilmSource | null {
  if (scene.kind === 'quote') return scene.source;
  const own = 'segment' in scene ? beat.sources?.find((s) => s.segment === scene.segment) : undefined;
  return own ?? beat.sources?.[0] ?? ('segment' in scene ? { segment: scene.segment, quote: '' } : null);
}
