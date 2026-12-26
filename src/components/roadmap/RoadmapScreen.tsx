import { useState } from 'react';
import { Milestone, Plus } from 'lucide-react';
import type { Roadmap } from '../../types/roadmap';
import type { FoundPapers } from '../../lib/research/useFoundPapers';
import { nextOf, titleOf } from '../../lib/roadmap/steps';
import { go, type Route } from '../../lib/route';
import { Prose } from '../Prose';
import { BackTitle, ErrorNote } from '../site/PageHead';
import { LoadFailed } from '../site/projects';
import { useAllRoadmaps, useSteps } from '../site/roadmaps';
import { NewRoadmapSheet } from './NewRoadmapSheet';
import { RoadmapPage } from './RoadmapPage';
import { RoadmapTrack } from './RoadmapTrack';
import './roadmap.css';

interface RoadmapScreenProps {
  /** Null for the list of all of them */
  roadmapId: string | null;
  ready: boolean;
  found: FoundPapers;
}

const ROADMAPS: Route = { screen: 'roadmaps' };

/** All roadmaps, or one of them */
export function RoadmapScreen({ roadmapId, ready, found }: RoadmapScreenProps) {
  const { status, roadmaps, retry } = useAllRoadmaps();
  const isLoaded = ready && status === 'ready';
  if (roadmapId === null) return <RoadmapList roadmaps={roadmaps} isLoaded={isLoaded} hasFailed={status === 'error'} onRetry={retry} />;
  const roadmap = roadmaps.find((r) => r.id === roadmapId);
  if (roadmap && ready) return <RoadmapPage roadmap={roadmap} found={found} />;
  return (
    <main className="page">
      <BackTitle title={roadmap?.name ?? 'Roadmap'} fallback={ROADMAPS} />
      <ErrorNote />
      {status === 'error' ? (
        <LoadFailed what="This roadmap" onRetry={retry} />
      ) : isLoaded ? (
        <div className="empty">
          <span className="empty-mark">
            <Milestone size={34} />
          </span>
          <h2>This roadmap doesn’t exist any more</h2>
          <p className="quiet">The papers that you added from it are still in your library.</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => go(ROADMAPS)}>
            See all roadmaps
          </button>
        </div>
      ) : (
        <div className="card featured skeleton" aria-label="Loading the roadmap" />
      )}
    </main>
  );
}

interface RoadmapListProps {
  roadmaps: Roadmap[];
  isLoaded: boolean;
  hasFailed: boolean;
  onRetry: () => void;
}

function RoadmapList({ roadmaps, isLoaded, hasFailed, onRetry }: RoadmapListProps) {
  const [isAdding, setAdding] = useState(false);
  return (
    <main className="page">
      <BackTitle title="Roadmaps" fallback={{ screen: 'library' }}>
        {isLoaded && roadmaps.length > 0 && (
          <button type="button" className="btn btn-primary" aria-label="New roadmap" onClick={() => setAdding(true)}>
            <Plus size={18} />
            <span>
              New<span className="only-wide"> roadmap</span>
            </span>
          </button>
        )}
      </BackTitle>
      <ErrorNote />
      {hasFailed ? (
        <LoadFailed what="Your roadmaps" onRetry={onRetry} />
      ) : !isLoaded ? (
        <div className="card featured skeleton" aria-label="Loading your roadmaps" />
      ) : roadmaps.length > 0 ? (
        <div className="rm-cards">
          {roadmaps.map((r) => (
            <RoadmapCard key={r.id} roadmap={r} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <span className="empty-mark">
            <Milestone size={34} />
          </span>
          <h2>No roadmaps yet</h2>
          <p className="quiet">A roadmap takes you through a list of papers in order, such as the 50 most important ones of a field, and shows how far you are.</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setAdding(true)}>
            New roadmap
          </button>
        </div>
      )}
      {isAdding && <NewRoadmapSheet onClose={() => setAdding(false)} onMade={({ id }) => go({ screen: 'roadmap', roadmapId: id })} />}
    </main>
  );
}

function RoadmapCard({ roadmap }: { roadmap: Roadmap }) {
  const steps = useSteps(roadmap);
  const next = nextOf(steps);
  return (
    <article className="card rm-tile">
      <h2>
        <button type="button" className="cover-link" onClick={() => go({ screen: 'roadmap', roadmapId: roadmap.id })}>
          {roadmap.name}
        </button>
      </h2>
      <RoadmapTrack parts={roadmap.parts} steps={steps} />
      <p className="quiet">
        {next ? (
          <>
            Next, number {next.step.number}: <Prose text={titleOf(next.step)} />
          </>
        ) : (
          'You read all of it.'
        )}
      </p>
    </article>
  );
}
