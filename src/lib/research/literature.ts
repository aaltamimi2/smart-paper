import type { Exchange, PaperDocument, Project } from '../../types/paper';
import type { Research } from '../../types/research';
import type { FoundPapers } from './useFoundPapers';
import type { DeepResearch } from './useResearch';

/** What a chat needs to search the literature, show what was found and add it to the library */
export interface Literature {
  research: DeepResearch;
  found: FoundPapers;
  /** The whole library */
  papers: PaperDocument[];
  /** Whether there is a key for a language model */
  canAsk: boolean;
  onOpenSettings: () => void;
  /** The project that papers of this search go into, null for the library alone */
  projectFor: (run: Research) => Project | null;
  /** Deletes a search, and its question in the chat */
  remove: (id: string) => Promise<void>;
}

/** Where a question looks for its answer: in the paper or project it is asked about, or in the literature */
export type AskMode = 'here' | 'deep';

/** One question of a chat with its answer. A search of the literature is there from its start. */
export interface Turn {
  id: string;
  exchange?: Exchange;
  run?: Research;
}

/** A chat's questions and searches in the order they were asked. A finished search has the id of its question. */
export function turnsOf(exchanges: Exchange[], runs: Research[]): Turn[] {
  const byId = new Map(runs.map((r) => [r.id, r]));
  const asked = new Set(exchanges.map((e) => e.id));
  return [
    ...exchanges.map((e) => ({ id: e.id, at: e.createdAt, exchange: e, run: byId.get(e.id) })),
    ...runs.filter((r) => !asked.has(r.id)).map((r) => ({ id: r.id, at: r.createdAt, run: r })),
  ].sort((a, b) => a.at - b.at);
}

/** What the reader confirms before a search is deleted. One that goes on also stops. */
export const sureToRemove = (run: Pick<Research, 'isDone'>): string =>
  run.isDone ? 'Delete this search? Papers that you added stay in your library.' : 'Stop this search? What it has found so far is not kept.';

/** How many papers a finished search came up with */
export const countFound = ({ run, exchange }: Turn): number => (run?.isDone ? (run.result?.papers.length ?? exchange?.sources?.length ?? 0) : 0);

/**
 * The search that the next question is about: the one the reader chose, with null for none. Before that it is the
 * search at the end of the chat, also when the last question was already about what it found.
 */
export function searchMeant(turns: Turn[], chosen: string | null | undefined): Turn | undefined {
  const searches = turns.filter((t) => countFound(t) > 0);
  if (chosen !== undefined) return searches.find((t) => t.id === chosen);
  const last = turns.at(-1);
  // Those of the open papers have a place in the text
  const named = new Set(last?.exchange?.sources?.filter((s) => s.at === undefined).map((s) => s.title));
  return searches.filter((t) => t === last || (t.run?.result?.papers ?? t.exchange?.sources ?? []).some((p) => named.has(p.title))).at(-1);
}
