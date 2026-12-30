import type { PaperDocument, PaperSegment } from '../types/paper';
import { splitWords } from './playback/speechChunks.ts';

/** What a stretch of a paper's audio contains. */
type TrackKind = 'words' | 'equation' | 'figure';

export interface TrackBar {
  kind: TrackKind;
  /** 0..1 */
  height: number;
  segmentIndex: number;
}

const ARXIV_INPUT =
  /^\s*(?:https?:\/\/)?(?:www\.|export\.)?(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)(?:\.pdf)?(?:[?#].*)?\s*$/i;

/** The arXiv ID in a pasted link or ID, or null when the text is a search. */
export function readArxivId(text: string): string | null {
  return text.match(ARXIV_INPUT)?.[1] ?? null;
}

/** The same IDs inside a longer text. Safari before 16.4 knows no lookbehind, so the character before is matched too. */
const ARXIV_IN_TEXT = /(?:^|[^\d.])(\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}(?:v\d+)?)(?!\d)|(?:^|[^\w.-])([a-z-]+(?:\.[a-z]{2})?\/\d{7}(?:v\d+)?)(?!\d)/gi;

/** Every arXiv ID in a pasted link, ID or list of them. Words around a single one make the text a search. */
export function readArxivIds(text: string): string[] {
  const only = readArxivId(text);
  if (only) return [only];
  const found = [...text.matchAll(ARXIV_IN_TEXT)].map((m) => m[1] ?? m[2]);
  return found.length > 1 ? found.filter((id, i) => found.findIndex((other) => withoutVersion(other) === withoutVersion(id)) === i) : [];
}

/** An arXiv ID without its version. Other references are left as they are. */
export const withoutVersion = (ref: string) => ref.replace(/(\d)v\d+$/, '$1');

/**
 * The paper in the library that an arXiv reference names. A reference with a version only names that version,
 * or a paper whose version is not known.
 */
export function ownedCopy(papers: PaperDocument[], ref: string): PaperDocument | undefined {
  const id = withoutVersion(ref);
  const hasVersion = (r: string) => withoutVersion(r) !== r;
  const same = papers.filter((p) => p.sourceType === 'arxiv' && withoutVersion(p.sourceRef) === id);
  return same.find((p) => p.sourceRef === ref) ?? same.find((p) => !hasVersion(ref) || !hasVersion(p.sourceRef));
}

/** The page of the ChemRxiv paper in a pasted link or DOI, or null when it is something else. */
export function readChemrxivLink(text: string): string | null {
  const doi = text.match(/10\.26434\/chemrxiv[-.\w]*\w/i)?.[0];
  if (doi) return `https://doi.org/${doi}`;
  const path = text.trim().match(/^(?:https?:\/\/)?(?:www\.)?chemrxiv\.org(\/[^\s?#]*)?/i);
  return path ? `https://chemrxiv.org${path[1] ?? ''}` : null;
}

function trackKind(segment: PaperSegment): TrackKind {
  if (segment.type === 'equation') return 'equation';
  if (segment.type === 'figure' || segment.type === 'table') return 'figure';
  return 'words';
}

export function durationBetween(paper: PaperDocument, from: number, to: number): number {
  return paper.segments.slice(from, to).reduce((sum, s) => sum + (s.estimatedDurationMs || 0), 0);
}

export function formatListenTime(ms: number): string {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return '1 min';
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`;
}

export interface PaperProgress {
  index: number;
  fraction: number;
  leftMs: number;
  totalMs: number;
  state: 'new' | 'started' | 'finished';
  chapterTitle: string;
}

export function paperProgress(paper: PaperDocument, index = paper.progressSegmentIndex): PaperProgress {
  const last = Math.max(0, paper.segments.length - 1);
  const at = Math.min(Math.max(0, index || 0), last);
  const totalMs = durationBetween(paper, 0, paper.segments.length);
  const leftMs = durationBetween(paper, at, paper.segments.length);
  return {
    index: at,
    fraction: totalMs > 0 ? (totalMs - leftMs) / totalMs : 0,
    leftMs,
    totalMs,
    state: at === 0 ? 'new' : at >= last && !stopsBeforeEnd(paper, last) ? 'finished' : 'started',
    chapterTitle: paper.segments[at]?.chapterTitle || '',
  };
}

/** Whether the reader stopped inside the last passage. Older papers only kept the passage. */
function stopsBeforeEnd({ position, segments }: PaperDocument, last: number): boolean {
  return position?.segmentIndex === last && position.word < splitWords(segments[last].spokenText).length - 1;
}

export function countKinds(paper: PaperDocument): { equations: number; figures: number; tables: number } {
  const counts = { equations: 0, figures: 0, tables: 0 };
  for (const s of paper.segments) {
    if (s.type === 'equation') counts.equations += 1;
    else if (s.type === 'figure') counts.figures += 1;
    else if (s.type === 'table') counts.tables += 1;
  }
  return counts;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** "Ashish Vaswani, Noam Shazeer +6", so a long author list fits on a card. */
export function shortAuthors(authors: string, keep = 2): string {
  const names = authors.split(/,\s*|\s+and\s+/).map((n) => n.trim()).filter(Boolean);
  if (names.length <= keep + 1) return names.join(', ');
  return `${names.slice(0, keep).join(', ')} +${names.length - keep}`;
}

/**
 * The paper as a strip of equal time slices. A slice holding an equation or a
 * figure stands tall in its own colour. Plain text is as tall as its passage is long.
 */
export function buildTrack(paper: PaperDocument, count: number): TrackBar[] {
  const segments = paper.segments;
  const total = durationBetween(paper, 0, segments.length);
  if (!total) return [];
  const longest = Math.max(...segments.map((s) => s.estimatedDurationMs || 0));
  const step = total / count;
  const bars: TrackBar[] = [];
  let first = 0;
  let firstStart = 0;
  for (let i = 0; i < count; i += 1) {
    const from = i * step;
    const to = from + step;
    while (first < segments.length - 1 && firstStart + segments[first].estimatedDurationMs <= from + 0.5) {
      firstStart += segments[first].estimatedDurationMs;
      first += 1;
    }
    let pick = first;
    let start = firstStart;
    for (let s = first; s < segments.length && start < to - 0.5; s += 1) {
      if (rank(segments[s]) > rank(segments[pick])) pick = s;
      start += segments[s].estimatedDurationMs;
    }
    const kind = trackKind(segments[pick]);
    const words = 0.22 + 0.36 * ((segments[pick].estimatedDurationMs || 0) / longest);
    bars.push({
      kind,
      height: kind === 'figure' ? 1 : kind === 'equation' ? 0.8 : words,
      segmentIndex: pick,
    });
  }
  return bars;
}

function rank(segment: PaperSegment): number {
  return { words: 0, equation: 1, figure: 2 }[trackKind(segment)];
}

type Source = Pick<PaperDocument, 'sourceType' | 'sourceRef'>;

/** An article that was added by its link, which is its reference then */
export const isWebPage = ({ sourceType, sourceRef }: Source): boolean => sourceType === 'pdf' && /^https?:\/\//i.test(sourceRef);

/** The reader's own work, which may not be out yet: a Word file. What it says goes to no archive, and to an AI only when they ask. */
export const isOwnDocument = (paper: Source): boolean => paper.sourceType !== 'arxiv' && !isWebPage(paper) && /\.do[ct][xm]?$/i.test(paper.sourceRef);

/** Whether a paper has page numbers. Word lays out its pages only when it opens a file, and a web page is one long one. */
export const hasPages = (paper: Source): boolean => !isOwnDocument(paper) && !isWebPage(paper);

/** Papers whose title, authors, venue or tags hold every word typed, or null when nothing was typed. */
export function searchPapers(papers: PaperDocument[], query: string): PaperDocument[] | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0 || readArxivIds(query).length > 0 || /^\s*https?:\/\/\S+\s*$/i.test(query)) return null;
  return papers.filter((paper) => {
    const text = `${paper.title} ${paper.authors} ${paper.venue} ${(paper.tags ?? []).join(' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
