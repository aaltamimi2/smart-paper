import { createContext, useContext, useMemo } from 'react';
import { ChevronRight, Milestone } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import type { Roadmap } from '../../types/roadmap';
import { nextOf, stepOf, titleOf, viewSteps, type StepView } from '../../lib/roadmap/steps';
import type { Roadmaps } from '../../lib/roadmap/useRoadmaps';
import { go } from '../../lib/route';
import { useReading } from './reading';

const unsigned = () => Promise.reject(new Error('Sign in to make roadmaps.'));

/** The reader's roadmaps, for any screen that shows or changes them. */
export const RoadmapsContext = createContext<Roadmaps>({
  enabled: false,
  status: 'loading',
  roadmaps: [],
  retry: () => {},
  create: unsigned,
  change: unsigned,
  remove: unsigned,
  setStep: () => {},
  lookUp: () => {},
});

export const useAllRoadmaps = () => useContext(RoadmapsContext);

export function useSteps(roadmap: Roadmap): StepView[] {
  const { papers } = useReading();
  return useMemo(() => viewSteps(roadmap, papers), [papers, roadmap]);
}

/** A line that leads to a roadmap */
function RoadmapLine({ roadmap, says }: { roadmap: Roadmap; says: string }) {
  return (
    <button type="button" className="roadmap-line" onClick={() => go({ screen: 'roadmap', roadmapId: roadmap.id })}>
      <Milestone size={18} aria-hidden="true" />
      <span>
        <strong>{says}</strong> {roadmap.name}
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}

/** Where a paper stands on the reader's roadmaps */
export function PaperOnRoadmaps({ paper }: { paper: PaperDocument }) {
  const { roadmaps } = useAllRoadmaps();
  const at = useMemo(() => roadmaps.map((roadmap) => ({ roadmap, step: stepOf(roadmap, paper) })), [paper, roadmaps]);
  return at.map(({ roadmap, step }) => step && <RoadmapLine key={roadmap.id} roadmap={roadmap} says={`Paper ${step.number} of ${roadmap.steps.length}`} />);
}

function ProjectLine({ roadmap }: { roadmap: Roadmap }) {
  const steps = useSteps(roadmap);
  return <RoadmapLine roadmap={roadmap} says={`${steps.filter((s) => s.isDone).length} of ${steps.length} read`} />;
}

/** The roadmaps whose papers go into a project */
export function ProjectRoadmaps({ projectId }: { projectId: string }) {
  const { roadmaps } = useAllRoadmaps();
  return roadmaps.filter((r) => r.projectId === projectId).map((r) => <ProjectLine key={r.id} roadmap={r} />);
}

/** What comes after a paper that was just read, on the roadmap that it is on */
export function NextOnRoadmap({ paper, onGo }: { paper: PaperDocument; onGo: () => void }) {
  const { roadmaps } = useAllRoadmaps();
  const roadmap = useMemo(() => roadmaps.find((r) => stepOf(r, paper)), [paper, roadmaps]);
  return roadmap ? <NextStep roadmap={roadmap} onGo={onGo} /> : null;
}

function NextStep({ roadmap, onGo }: { roadmap: Roadmap; onGo: () => void }) {
  const steps = useSteps(roadmap);
  const next = nextOf(steps);
  return (
    <div className="finish-roadmap">
      <p>
        <span className="quiet">{next ? `Next on your roadmap, ${next.step.number} of ${steps.length}` : 'That was the last one of your roadmap'}</span>
        <br />
        <strong>{next ? titleOf(next.step) : roadmap.name}</strong>
      </p>
      <button
        type="button"
        className="btn"
        onClick={() => {
          onGo();
          go({ screen: 'roadmap', roadmapId: roadmap.id });
        }}
      >
        <Milestone size={18} />
        Back to the roadmap
      </button>
    </div>
  );
}
