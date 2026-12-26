import type { PaperDocument } from '../types/paper';

/** A heading of a paper, with the passages under it */
export interface Section {
  /** Its first passage */
  index: number;
  /** The passage after its last one, which can belong to a part of it */
  end: number;
  /** 0 for a section, 1 for a part of it, and so on */
  depth: number;
  /** "5.3.1", where the paper numbers its headings */
  number: string;
  title: string;
}

export interface MainSection extends Section {
  parts: Section[];
}

/** A number has a point, or a capital after it, so that "3 models compared" keeps its 3 */
const NUMBERED = /^(?:(?:[A-Z]\.)?\d+(?:\.\d+)*\.\s+|(?:[A-Z]|\d+)(?:\.\d+)+\s+|\d+\s+(?=\p{Lu}))/u;

/** Journals set these in capitals. Other words can be abbreviations, so a heading with one stays as it is. */
const COMMON_WORDS = new Set(
  'a abstract acknowledgements acknowledgment acknowledgments and analysis appendix associated author availability background computational conclusion conclusions content data details discussion experimental experiments future information introduction limitations materials method methods model models of outlook references related results section significance simulation simulations statement summary supporting the theory work'.split(' ')
);

/** The paper's headings in order: each section with its parts. */
export function outlineOf({ segments, chapters }: Pick<PaperDocument, 'segments' | 'chapters'>): MainSection[] {
  const levels = new Map<number, { level: number; text: string }>();
  // A paper that starts without a heading, such as an abstract on its own, still has a chapter there
  for (const c of chapters) levels.set(c.startSegmentIndex, { level: 1, text: c.title });
  segments.forEach((s, index) => {
    if (s.type === 'heading') levels.set(index, { level: s.headingLevel ?? 1, text: s.displayText });
  });

  const above: number[] = [];
  const all = [...levels.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, { level, text }]): Section => {
      while (above.length && above[above.length - 1] >= level) above.pop();
      above.push(level);
      return { index, end: segments.length, depth: above.length - 1, ...readHeading(text) };
    });
  all.forEach((section, i) => {
    section.end = all.slice(i + 1).find((next) => next.depth <= section.depth)?.index ?? segments.length;
  });

  const outline: MainSection[] = [];
  for (const section of all) {
    if (section.depth === 0) outline.push({ ...section, parts: [] });
    else outline[outline.length - 1].parts.push(section);
  }
  return outline;
}

export function readHeading(text: string): { number: string; title: string } {
  const number = text.match(NUMBERED)?.[0] ?? '';
  const title = text.slice(number.length).trim().replace(/\.$/, '');
  return { number: number.trim().replace(/\.$/, ''), title: withoutCapitals(title) };
}

const SMALL_WORDS = /^(?:a|and|of|the)$/;

function withoutCapitals(title: string): string {
  const words = title.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (title !== title.toUpperCase() || !words.every((word) => COMMON_WORDS.has(word))) return title;
  return title.toLowerCase().replace(/\p{L}+/gu, (word, at) => (at > 0 && SMALL_WORDS.test(word) ? word : word[0].toUpperCase() + word.slice(1)));
}
