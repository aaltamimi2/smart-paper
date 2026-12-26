// Roadmaps: lists of papers to read in order. The reader brings a list, and the archives say where each paper is
// and whether the app can add it by itself.

import { lookUpIds, searchEntry } from '../server/citedWorks.js';
import { askEurope, CROSSREF_GAP_MS, findCopies } from '../server/scholar.js';
import { pauses } from '../server/archives.js';
import { isSameWork } from '../src/lib/research/sameWork.ts';
import { readList } from '../src/lib/roadmap/readList.ts';
import { StoreError } from './store.js';

const LONGEST_LIST = 400_000;
/** Papers that one request looks up. Some need a search of a few seconds each. */
const MOST_AT_ONCE = 6;

export async function startRoadmap({ store, ownerId, body }) {
  const text = String(body?.text ?? '');
  if (text.length > LONGEST_LIST) throw new StoreError(413, 'This list is too long. Split it into several roadmaps.');
  const list = readList(text);
  if (!list.papers.length) throw new StoreError(400, 'No papers were found in this text. Put each paper on a line of its own.');
  return store.createRoadmap(ownerId, { ...list, id: body?.id, name: body?.name || list.name, projectId: body?.projectId });
}

const idOf = ({ doi, arxiv }) => (doi ? `doi:${doi}` : arxiv && `arxiv:${arxiv}`);

/** Lists have wrong numbers in them, above all those that an AI wrote, and then the title tells which paper is meant */
const isMeant = (step, work) => Boolean(work) && (step.isGuess || isSameWork({ title: step.title, authors: undefined }, work));

/** What the archives have on these steps, as a Map by their numbers. A step that they didn't answer for is missing. */
async function findWorks(steps) {
  const found = new Map();
  const ids = steps.flatMap((s) => idOf(s) ?? []);
  const pmcids = steps.filter((s) => !idOf(s) && s.pmcid).map((s) => s.pmcid);
  const [{ works }, filed] = await Promise.all([
    ids.length ? lookUpIds(ids) : { works: new Map() },
    pmcids.length ? askEurope(pmcids.map((id) => `PMCID:${id}`).join(' OR '), { max: pmcids.length }).catch(() => []) : [],
  ]);
  for (const step of steps) {
    const work = works.get(idOf(step)) ?? filed.find((w) => w.pmcid === step.pmcid);
    if (isMeant(step, work)) found.set(step.number, work);
  }
  let asked = 0;
  for (const step of steps.filter((s) => !found.has(s.number))) {
    if (asked++) await pauses.wait(CROSSREF_GAP_MS);
    const work = await searchEntry(step.entry).catch(() => undefined);
    if (work !== undefined) found.set(step.number, work && isMeant(step, work) ? work : null);
  }
  return found;
}

/** Looks up steps by their numbers and answers with those that are known now */
export async function lookAtSteps({ store, ownerId, id, body }) {
  const { steps } = await store.getRoadmap(ownerId, id);
  const wanted = new Set((Array.isArray(body?.numbers) ? body.numbers : []).slice(0, MOST_AT_ONCE));
  const unknown = steps.filter((s) => wanted.has(s.number) && !s.isLookedUp);
  const found = await findWorks(unknown);
  const known = [...found].filter(([, work]) => work);
  const works = await findCopies(known.map(([, { abstract: _, ...work }]) => work));
  const copies = new Map(known.map(([number], i) => [number, works[i]]));
  await store.saveStepWorks(ownerId, id, [...found.keys()].map((number) => ({ number, work: copies.get(number) ?? null })));
  return (await store.getRoadmap(ownerId, id)).steps.filter((s) => wanted.has(s.number));
}
