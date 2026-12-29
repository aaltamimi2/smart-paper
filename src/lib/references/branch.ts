import type { PaperDocument } from '../../types/paper';
import type { KnownReference, ReferencePick } from '../../types/references';
import { isOwnDocument } from '../paperView.ts';
import { shelfOf } from '../shelves.ts';
import { keyOf, referencesOf, type Reference } from './cited.ts';

/*
 * The branch of a paper: the works from its reference list that the reader picked to read, in the order they chose.
 * A roadmap runs down the page, and the branches of its papers run across.
 */

/** As the paper cites them, or by how much they matter */
export type ReadingOrder = 'rank' | 'cite';

const KEY = 'smart-paper-references-order';
export const keptOrder = (): ReadingOrder => (localStorage.getItem(KEY) === 'cite' ? 'cite' : 'rank');
export const keepOrder = (order: ReadingOrder): void => localStorage.setItem(KEY, order);

/** A work that the reader picked, as their library makes it */
export interface BranchStep {
  entry: Reference;
  key: string;
  pick: ReferencePick;
  owned?: PaperDocument;
  isDone: boolean;
}

/** What the reader said counts. Otherwise a work was read when its paper is on the Read shelf. */
export const wasRead = (pick: Pick<ReferencePick, 'done'> | undefined, owned: PaperDocument | undefined): boolean =>
  pick?.done ?? (owned !== undefined && shelfOf(owned) === 'read');

/** Whether a paper has references that can be looked up. Documents of the reader's own have none. */
export const hasReferences = (paper: PaperDocument): boolean => !paper.isSample && !isOwnDocument(paper) && Boolean(paper.unread?.some((u) => u.kind === 'reference'));

const lists = new WeakMap<object, Map<string, Reference>>();
/** The list of a paper by the keys of its entries. A paper that was read again has a new one. */
function listOf({ unread }: PaperDocument): Map<string, Reference> {
  if (!unread) return new Map();
  let list = lists.get(unread);
  if (!list) lists.set(unread, (list = new Map(referencesOf({ unread }).map((entry) => [keyOf(entry), entry]))));
  return list;
}

type Finder = (entry: Reference, known?: Pick<KnownReference, 'work'>) => PaperDocument | undefined;

/** A paper's branch. A work that has no rank yet comes after the others, as the paper cites them. */
export function branchOf(paper: PaperDocument, picks: ReferencePick[], find: Finder, order: ReadingOrder): BranchStep[] {
  if (!picks.length) return [];
  const list = listOf(paper);
  const steps = picks.flatMap((pick) => {
    const entry = list.get(pick.key);
    if (!entry) return [];
    const owned = find(entry, pick);
    return [{ entry, key: pick.key, pick, owned, isDone: wasRead(pick, owned) }];
  });
  const rankOf = ({ pick }: BranchStep) => (order === 'rank' ? (pick.rank ?? Infinity) : 0);
  return steps.sort((a, b) => (rankOf(a) === rankOf(b) ? 0 : rankOf(a) - rankOf(b)) || a.entry.index - b.entry.index);
}
