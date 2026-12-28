import type { PaperDocument } from '../../types/paper';
import type { FoundPaper, Research } from '../../types/research';
import type { Roadmap, RoadmapStep } from '../../types/roadmap';
import { linkOf, ownedAs } from '../research/found.ts';
import { findInLibrary } from '../research/sameWork.ts';
import { shelfOf } from '../shelves.ts';

/*
 * A roadmap beside the reader's library: which of its papers are there, which were read, and which comes next.
 * It stands in for a search of the literature, so that its papers are added in the same way as found ones.
 */

const LIST = 'roadmap ';

/** The roadmap that an id of such a stand-in means */
export const roadmapIn = (runId: string): string | undefined => (runId.startsWith(LIST) ? runId.slice(LIST.length) : undefined);

/** What is known of a step's paper: the record of the archives, or before there is one the words of the list */
export function foundOf(step: RoadmapStep): FoundPaper {
  const { title, authors, year, venue, doi, arxiv, pmcid, work } = step;
  return { ...(work ?? { title, authors, year, venue, doi, arxiv, pmcid }), key: String(step.number), role: 'related', why: '' };
}

export const asRun = (roadmap: Roadmap): Research => ({
  id: LIST + roadmap.id,
  question: roadmap.name,
  projectId: roadmap.projectId,
  createdAt: roadmap.createdAt,
  result: { answer: '', papers: roadmap.steps.map(foundOf), looked: 0, missed: [] },
  isDone: true,
  added: Object.fromEntries(roadmap.steps.flatMap((s) => (s.paperId ? [[String(s.number), s.paperId]] : []))),
});

/** A step as the reader's library makes it */
export interface StepView {
  step: RoadmapStep;
  found: FoundPaper;
  /** The paper of the library that it is */
  owned?: PaperDocument;
  isDone: boolean;
}

/** What the reader said counts. Otherwise it was read when its paper is on the Read shelf. */
export function viewSteps(roadmap: Roadmap, papers: PaperDocument[]): StepView[] {
  const run = asRun(roadmap);
  return roadmap.steps.map((step, i) => {
    const found = run.result!.papers[i];
    const owned = ownedAs(papers, run, found);
    return { step, found, owned, isDone: step.done ?? (owned !== undefined && shelfOf(owned) === 'read') };
  });
}

/** The steps of a shorter way through the list, in its order. Without one, all of them. */
export function stepsOn(roadmap: Roadmap, views: StepView[], path: number | null): StepView[] {
  const numbers = path === null ? undefined : roadmap.paths[path]?.numbers;
  return numbers ? numbers.flatMap((n) => views.find((v) => v.step.number === n) ?? []) : views;
}

/** The first that is neither read nor skipped. Skipped ones come back at the end. */
export const nextOf = (views: StepView[]): StepView | undefined => views.find((v) => !v.isDone && !v.step.isSkipped) ?? views.find((v) => !v.isDone);

/** A title that was guessed from the words around it gives way to the archives' own */
export const titleOf = ({ title, isGuess, work }: RoadmapStep): string => (isGuess && work ? work.title : title);

/** Where a step's paper is found on the web */
export function linkOfStep({ step, found }: StepView): { url: string; label: string } {
  if (found.doi || found.arxiv || found.pmcid || found.epmc) return linkOf(found);
  return { url: `https://scholar.google.com/scholar?q=${encodeURIComponent(step.entry.slice(0, 300))}`, label: 'Search in Google Scholar' };
}

/** The step that a paper of the library is */
export const stepOf = ({ steps }: Roadmap, paper: PaperDocument): RoadmapStep | undefined =>
  steps.find((s) => s.paperId === paper.id) ?? steps.find((s) => findInLibrary([paper], foundOf(s)));

const INITIALS = /^(?:\p{Lu}[.\s-]*){1,4}$/u;

/** "Marrink 2007", from names in any of the usual forms */
export function nameAndYear(authors = '', year?: number): string {
  const first = authors.split(/;|&|\band\b|\bet al\b/)[0];
  const [name = '', initials = ''] = first.split(',').map((part) => part.trim());
  const words = name.split(/\s+/).filter((w) => !INITIALS.test(w));
  const surname = INITIALS.test(initials) ? words.join(' ') : words.at(-1);
  return [surname, year].filter(Boolean).join(' ');
}

export const shortName = ({ step, found }: StepView): string => nameAndYear(step.authors ?? found.authors, step.year ?? found.year);

/** The authors, as "S. J. Marrink, D. P. Tieleman" also where the list has "Marrink, S. J.; Tieleman, D. P." */
export function authorsOf({ step, found }: StepView): string {
  const names = found.authors ?? step.authors ?? '';
  if (!/;|^[^,]+,[^,]*$/.test(names)) return names;
  return names
    .split(/;|&/)
    .map((name) => {
      const [surname, first = ''] = name.split(',').map((part) => part.trim());
      return INITIALS.test(first) ? `${first} ${surname}` : name.trim();
    })
    .filter(Boolean)
    .join(', ');
}
