import type { PaperDocument, ReadingPatch, Shelf } from '../types/paper';
import { formatPublished, publishedOf } from './published.ts';

export const SHELVES: { id: Shelf; label: string; empty: string }[] = [
  { id: 'want', label: 'Want to read', empty: 'Papers you add wait here until you start them.' },
  { id: 'reading', label: 'Reading', empty: 'A paper moves here when you start listening.' },
  { id: 'read', label: 'Read', empty: 'Papers you finish are kept here, with your rating and dates.' },
  { id: 'dropped', label: 'Did not finish', empty: 'Move a paper here when it isn’t worth finishing.' },
];

export function shelfLabel(shelf: Shelf): string {
  return SHELVES.find((s) => s.id === shelf)?.label ?? '';
}

/** Papers never shelved by hand sit where their listening progress puts them. */
export function shelfOf(paper: PaperDocument): Shelf {
  return paper.shelf ?? (paper.progressSegmentIndex > 0 ? 'reading' : 'want');
}

/** A local calendar day as YYYY-MM-DD, so a paper finished late at night keeps that day everywhere. */
export function toDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

// Made once, since making one takes far longer than writing a date with it
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const DAY_AND_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function formatDay(day: string, withYear = true): string {
  const [y, m, d] = day.split('-').map(Number);
  return (withYear ? DAY_AND_YEAR : DAY).format(new Date(y, m - 1, d));
}

/** What moving a paper to a shelf changes. Dates that no longer apply are removed. */
export function moveToShelf(paper: PaperDocument, shelf: Shelf, today: string): ReadingPatch {
  if (shelf === 'want') return { shelf, startedOn: null, finishedOn: null };
  if (shelf === 'reading') return { shelf, startedOn: paper.startedOn ?? today, finishedOn: null };
  if (shelf === 'read') return { shelf, finishedOn: paper.finishedOn ?? today };
  return { shelf, finishedOn: null };
}

/** "Read Dec 19 to Dec 22, 2026" */
export function datesLine(paper: PaperDocument): string {
  const { startedOn, finishedOn } = paper;
  if (shelfOf(paper) === 'read' && finishedOn) {
    if (!startedOn || startedOn === finishedOn) return `Read ${formatDay(finishedOn)}`;
    const sameYear = startedOn.slice(0, 4) === finishedOn.slice(0, 4);
    return `Read ${formatDay(startedOn, !sameYear)} to ${formatDay(finishedOn)}`;
  }
  return startedOn ? `Started ${formatDay(startedOn)}` : '';
}

/** When the reader last had the paper open. Reading kept a time before opening did. */
export function lastOpened({ openedAt = 0, position }: PaperDocument): number | undefined {
  return Math.max(openedAt, position?.at ?? 0) || undefined;
}

export type PaperSort = 'added' | 'opened' | 'published' | 'finished' | 'rating' | 'title';

export const SORT_LABELS: Record<PaperSort, string> = {
  added: 'Date added',
  opened: 'Last opened',
  published: 'Date published',
  finished: 'Date read',
  rating: 'Your rating',
  title: 'Title',
};

/** What the whole library and a project can be sorted by */
export const ALL_SORTS: readonly PaperSort[] = ['added', 'opened', 'published', 'finished', 'rating', 'title'];

const SHELF_SORTS: Record<Shelf, readonly PaperSort[]> = {
  want: ['added', 'opened', 'published', 'title'],
  reading: ['added', 'opened', 'published', 'rating', 'title'],
  read: ['finished', 'added', 'opened', 'published', 'rating', 'title'],
  dropped: ['added', 'opened', 'published', 'rating', 'title'],
};

export const sortsOf = (shelf?: Shelf) => (shelf ? SHELF_SORTS[shelf] : ALL_SORTS);

/** When papers were added to what is being sorted, if that isn't the library itself, by their ids */
export type AddedAt = Record<string, number>;

const whenAdded = (paper: PaperDocument, addedAt?: AddedAt) => addedAt?.[paper.id] ?? paper.createdAt;

/** Newest or highest first, titles A to Z. Papers without the value come last either way. */
export function sortPapers(papers: PaperDocument[], sort: PaperSort, reversed: boolean, addedAt?: AddedAt): PaperDocument[] {
  const value = (p: PaperDocument): string | number | undefined => {
    if (sort === 'added') return whenAdded(p, addedAt);
    if (sort === 'opened') return lastOpened(p);
    if (sort === 'published') return publishedOf(p);
    if (sort === 'finished') return p.finishedOn;
    return sort === 'rating' ? p.rating : p.title.toLowerCase();
  };
  const direction = (sort === 'title' ? 1 : -1) * (reversed ? -1 : 1);
  return [...papers].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined) || b.createdAt - a.createdAt;
    return x === y ? b.createdAt - a.createdAt : (x < y ? -1 : 1) * direction;
  });
}

/** What a list says about a paper to show why it stands where it does */
export function sortLine(paper: PaperDocument, sort: PaperSort, addedAt?: AddedAt): string {
  const dayOf = (at: number) => formatDay(toDay(new Date(at)));
  if (sort === 'added') return `Added ${dayOf(whenAdded(paper, addedAt))}`;
  if (sort === 'opened') {
    const at = lastOpened(paper);
    // Papers from before this was kept may have been opened
    return at ? `Opened ${dayOf(at)}` : 'No opening date';
  }
  if (sort === 'published') {
    const on = publishedOf(paper);
    return on ? `Published ${formatPublished(on)}` : 'No publication date';
  }
  if (sort === 'finished') {
    if (paper.finishedOn) return `Read ${formatDay(paper.finishedOn)}`;
    return shelfOf(paper) === 'read' ? 'No finish date' : 'Not finished';
  }
  if (sort === 'rating') return paper.rating ? `Your rating: ${paper.rating}` : 'Not rated';
  return '';
}

export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 40;

/** Every tag in use, A to Z, with how many papers carry it. */
export function allTags(papers: PaperDocument[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const tag of papers.flatMap((p) => p.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => a.tag.localeCompare(b.tag));
}

/** Adds a typed tag, reusing the spelling of one that already exists. */
export function addTag(tags: string[], typed: string, known: string[]): string[] {
  const clean = typed.replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH);
  if (!clean || tags.length >= MAX_TAGS) return tags;
  const same = (t: string) => t.toLowerCase() === clean.toLowerCase();
  return tags.some(same) ? tags : [...tags, known.find(same) ?? clean];
}
