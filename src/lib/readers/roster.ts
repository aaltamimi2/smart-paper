import type { PaperNote } from '../../types/paper.ts';

/**
 * The readers that come with the app: AIs that each read a paper with the eyes of one lab, write in its margin
 * and argue with each other. How they think is in cloudflare/personas.js. The rest are described by the person
 * whose library this is, and saved there.
 */
export const LABS = [
  { id: 'vanlehn', name: 'Van Lehn lab', pen: 0, about: 'Molecular simulation of membranes, soft materials and solvents' },
  { id: 'dft', name: 'DFT lab', pen: 1, about: 'Electronic structure only: DFT, CCSD(T) and what they were compared with' },
  { id: 'ai', name: 'AI lab', pen: 2, about: 'Foundation models: pretraining, data, scaling and fair evaluation' },
] as const;

/** One of LABS, or a reader's own */
export type LabId = string;

export interface AiReader {
  id: LabId;
  name: string;
  /** In a line, for lists */
  about: string;
  /** Who it is and what it asks, in Markdown. The model gets it as it stands. */
  persona: string;
  /** Which of PENS it writes with */
  pen: number;
  /** Came with the app */
  isBuiltIn?: boolean;
  /** Came with the app and was changed since */
  isChanged?: boolean;
  /** Its notes are hidden, and it can be brought back */
  isRemoved?: boolean;
}

export const MOST_READERS = 12;
/** What a paper costs about when this many read it */
export function costOf(readers: number): string {
  const cents = Math.max(1, Math.round(readers / 3));
  return cents === 1 ? '1 cent' : `${cents} cents`;
}
/** The longest a name, a line about a reader, a persona, and the words one is made from may be */
export const READER_LIMITS = { name: 40, about: 120, persona: 6000, description: 3000 };

/**
 * Colours on a light page and on a dark one, away from the teal of the person's own pen and the yellow of the voice.
 * The first ones are those of LABS.
 */
export const PENS: readonly (readonly [string, string])[] = [
  ['#a3182c', '#f59aa3'],
  ['#0a559c', '#8fc1f5'],
  ['#7d2a93', '#dba6ea'],
  ['#9a4600', '#f2b07a'],
  ['#4b43b5', '#b6b1fa'],
  ['#5a6300', '#cbd56f'],
  ['#b0155e', '#f9a0c8'],
  ['#6b4a34', '#d8b79d'],
  ['#475a70', '#b5c5da'],
];

/** Who wrote a note. The name is kept with it, since the reader can be renamed or removed. */
export const labName = ({ lab, labName: kept }: Pick<PaperNote, 'lab' | 'labName'>): string =>
  kept ?? LABS.find((l) => l.id === lab)?.name ?? 'AI reader';
