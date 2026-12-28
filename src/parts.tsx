import { lazy, type ComponentProps, type ReactNode } from 'react';
import { PartBoundary } from './components/PartBoundary';
import { later } from './lib/later';
import { parseRoute } from './lib/route';

/*
 * The parts of the app that the home page and the library don't need. The first download leaves them out,
 * and `fetchLaterParts` brings them in the background, so they are there by the time they are used.
 * Only `import type` may reach into them from the rest of the app; vite.config.ts checks that.
 */

const reading = later(() => import('./components/reader/ReadingScreen'));
const project = later(() => import('./components/site/ProjectPage'));
const research = later(() => import('./components/research/ResearchPage'));
const roadmap = later(() => import('./components/roadmap/RoadmapScreen'));
const references = later(() => import('./components/references/ReferencesScreen'));
const follow = later(() => import('./components/site/FollowSheet'));
const journals = later(() => import('./components/site/JournalsTab'));
const answer = later(() => import('./components/AnswerText'));
const tex = later(() => import('./lib/tex'));

export const ReadingScreen = lazy(async () => ({ default: (await reading()).ReadingScreen }));
const LazyProjectPage = lazy(async () => ({ default: (await project()).ProjectPage }));
const LazyResearchPage = lazy(async () => ({ default: (await research()).ResearchPage }));
const LazyRoadmapScreen = lazy(async () => ({ default: (await roadmap()).RoadmapScreen }));
const LazyReferencesScreen = lazy(async () => ({ default: (await references()).ReferencesScreen }));
const LazyFollowSheet = lazy(async () => ({ default: (await follow()).FollowSheet }));
const LazyJournalsTab = lazy(async () => ({ default: (await journals()).JournalsTab }));
const LazyAnswerText = lazy(async () => ({ default: (await answer()).AnswerText }));

/** What the reading screen and its play bar go in */
export function ReadingWorkspace({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="watch-workspace">
      <PartBoundary title={title}>{children}</PartBoundary>
    </div>
  );
}

export function ProjectPage(props: ComponentProps<typeof LazyProjectPage>) {
  return (
    <PartBoundary>
      <LazyProjectPage {...props} />
    </PartBoundary>
  );
}

export function ResearchPage(props: ComponentProps<typeof LazyResearchPage>) {
  return (
    <PartBoundary>
      <LazyResearchPage {...props} />
    </PartBoundary>
  );
}

export function RoadmapScreen(props: ComponentProps<typeof LazyRoadmapScreen>) {
  return (
    <PartBoundary>
      <LazyRoadmapScreen {...props} />
    </PartBoundary>
  );
}

export function ReferencesScreen(props: ComponentProps<typeof LazyReferencesScreen>) {
  return (
    <PartBoundary>
      <LazyReferencesScreen {...props} />
    </PartBoundary>
  );
}

export function FollowSheet(props: ComponentProps<typeof LazyFollowSheet>) {
  return (
    <PartBoundary>
      <LazyFollowSheet {...props} />
    </PartBoundary>
  );
}

export function JournalsTab(props: ComponentProps<typeof LazyJournalsTab>) {
  return (
    <PartBoundary>
      <LazyJournalsTab {...props} />
    </PartBoundary>
  );
}

/** For the parts of the app that are there from the start. The others import it as usual. */
export function AnswerText(props: ComponentProps<typeof LazyAnswerText>) {
  return (
    <PartBoundary>
      <LazyAnswerText {...props} />
    </PartBoundary>
  );
}

/** What turns a PDF or a Word file into a paper, with PDF.js */
export const importTools = later(() => import('./lib/importTools'));

/** Call before the first render. A page opened at a paper or a project needs its part before the library has arrived. */
export function fetchFirstPart(): void {
  const { screen } = parseRoute(location.hash);
  if (screen === 'read') reading().catch(() => {});
  if (screen === 'project') project().catch(() => {});
  if (screen === 'research') research().catch(() => {});
  if (screen === 'roadmaps' || screen === 'roadmap') roadmap().catch(() => {});
  if (screen === 'references') references().catch(() => {});
}

let fetching = false;

/** Fetches the rest of the app one part at a time, those needed soonest first. */
export async function fetchLaterParts(canAdd: boolean): Promise<void> {
  if (fetching) return;
  fetching = true;
  try {
    await reading();
    await Promise.all(['500', '700'].map((weight) => document.fonts.load(`${weight} 1em "CMU Serif"`)));
    await tex();
    await project();
    await research();
    await roadmap();
    await references();
    await follow();
    await journals();
    if (canAdd) await importTools();
  } catch {
    // Each part is fetched again when it is needed
  } finally {
    fetching = false;
  }
}
