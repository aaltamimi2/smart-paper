import { useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ListPlus, Pencil, Trash2, Trophy } from 'lucide-react';
import type { Roadmap, RoadmapPart } from '../../types/roadmap';
import type { FoundPapers } from '../../lib/research/useFoundPapers';
import { asRun, nextOf, stepsOn, type StepView } from '../../lib/roadmap/steps';
import { plural } from '../../lib/paperView';
import { branchOf, keptOrder } from '../../lib/references/branch';
import { libraryFinder } from '../../lib/references/shelf';
import { goBack, useLeftView, type Route } from '../../lib/route';
import { shelfOf } from '../../lib/shelves';
import { AnswerText } from '../AnswerText';
import { Prose } from '../Prose';
import { Destination } from '../research/Destination';
import { LooseArrivals } from '../research/LooseArrivals';
import { MoreMenu } from '../site/MoreMenu';
import { BackTitle, ErrorContext, ErrorNote } from '../site/PageHead';
import { useAllPicks } from '../site/picks';
import { ProjectNameForm, useAllProjects } from '../site/projects';
import { useQueue } from '../site/queue';
import { useReading } from '../site/reading';
import { useAllRoadmaps, useSteps } from '../site/roadmaps';
import { Sheet } from '../site/Sheet';
import { Branch } from './Branch';
import { LONGEST_NAME } from './NewRoadmapSheet';
import { RoadmapTrack } from './RoadmapTrack';
import { StepCard, type StepActions } from './StepCard';
import { StepRow } from './StepRow';

const ROADMAPS: Route = { screen: 'roadmaps' };
/** Where the card stands beside the list, as in roadmap.css */
const WIDE = '(min-width: 1081px)';

/** What a reader comes back to from a paper */
interface LeftView {
  chosen: number | null;
  opened: number | null;
  folded: Record<number, boolean>;
  page: number;
}

/** The way through a roadmap that the reader is on, kept on this device */
function usePath({ id, paths }: Roadmap) {
  const key = `smart-paper-roadmap-path-${id}`;
  const [path, setPath] = useState<number | null>(() => {
    const kept = localStorage.getItem(key);
    return kept !== null && paths[Number(kept)] ? Number(kept) : null;
  });
  const choose = (next: number | null) => {
    setPath(next);
    if (next === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(next));
  };
  return [path, choose] as const;
}

/** "Sprint A" of "Sprint A — Designing a study", for a button */
const shortPath = (name: string) => name.split(/\s+[—–-]\s+|:\s/)[0];

export function RoadmapPage({ roadmap, found }: { roadmap: Roadmap; found: FoundPapers }) {
  const { change, remove, setStep, lookUp } = useAllRoadmaps();
  const { projects } = useAllProjects();
  const { papers, onFinish } = useReading();
  const picks = useAllPicks();
  const { tell } = useContext(ErrorContext);
  const queue = useQueue();
  const [path, setPath] = usePath(roadmap);
  const all = useSteps(roadmap);
  const steps = useMemo(() => stepsOn(roadmap, all, path), [all, path, roadmap]);
  const next = nextOf(steps);

  const { reload } = picks;
  // The archives may know more of them since they were picked
  useEffect(() => reload(), [reload]);
  /** The picked references of the papers, by their steps */
  const branches = useMemo(() => {
    const find = libraryFinder(papers);
    const order = keptOrder();
    return new Map(
      steps.flatMap(({ step, owned }) => {
        const branch = owned ? branchOf(owned, picks.of(owned.id), find, order) : [];
        return branch.length ? [[step.number, branch] as const] : [];
      })
    );
  }, [papers, picks, steps]);
  const along = [...branches.values()].flat();

  const left: LeftView | null = useLeftView<LeftView>((): LeftView => ({ chosen, opened, folded, page: window.scrollY }));
  /** The step in the card at the top. Null follows the next one. */
  const [chosen, setChosen] = useState<number | null>(left?.chosen ?? null);
  /** The step whose card is open in the list, on a phone */
  const [opened, setOpened] = useState<number | null>(left?.opened ?? null);
  /** A part that is read to its end stays open until the reader comes back, so that the page doesn't jump */
  const [folded, setFolded] = useState<Record<number, boolean>>(
    () => left?.folded ?? Object.fromEntries([...roadmap.parts.keys()].map((part) => [part, all.every((s) => s.step.part !== part || s.isDone)]))
  );
  const [isNaming, setNaming] = useState(false);
  useLayoutEffect(() => {
    if (left) window.scrollTo(0, left.page);
  }, [left]);

  const nextNumber = next?.step.number ?? 1;
  useEffect(() => lookUp(roadmap, nextNumber), [lookUp, nextNumber, roadmap]);

  const run = useMemo(() => asRun(roadmap), [roadmap]);
  const project = projects.find((p) => p.id === roadmap.projectId) ?? null;
  const shown = steps.find((s) => s.step.number === chosen) ?? next;
  const at = shown ? steps.indexOf(shown) : -1;
  const show = (view: StepView | undefined) => setChosen(!view || view === next ? null : view.step.number);

  const actions: StepActions = {
    run,
    project,
    found,
    onTick: ({ step, owned, isDone }) => {
      if (isDone) return setStep(roadmap.id, step.number, { done: false });
      if (!owned || !onFinish) return setStep(roadmap.id, step.number, { done: true });
      // Its shelf tells from now on
      if (step.done === false) setStep(roadmap.id, step.number, { done: null });
      if (shelfOf(owned) !== 'read') onFinish(owned);
    },
    onSkip: ({ step }, isSkipped) => setStep(roadmap.id, step.number, { isSkipped }),
  };

  const failed = () => tell('That change to your roadmap could not be saved. Check your connection and try again.');
  const handleRemove = () => {
    if (!window.confirm(`Delete the roadmap “${roadmap.name}” and what you marked on it? Its papers stay in your library.`)) return;
    remove(roadmap.id).then(() => goBack(ROADMAPS), () => tell('This roadmap could not be deleted. Check your connection and try again.'));
  };
  const waiting = steps.flatMap(({ owned, isDone, step }) => (owned && !isDone && !step.isSkipped && !queue.has(owned.id) ? [owned] : []));
  const queueRest = () => {
    waiting.forEach(queue.toggle);
    queue.openSheet();
  };

  const row = (view: StepView) => {
    const { number } = view.step;
    const isOpened = opened === number;
    return (
      <StepRow
        key={number}
        view={view}
        isNext={view === next}
        isShown={isOpened || view === shown}
        onTick={actions.onTick}
        branch={view.owned && branches.has(number) && <Branch paper={view.owned} steps={branches.get(number)!} />}
        onShow={() => (window.matchMedia(WIDE).matches ? show(view) : setOpened(isOpened ? null : number))}
      >
        {isOpened && (
          <div className="rm-opened">
            <StepCard view={view} eyebrow={null} {...actions} />
          </div>
        )}
      </StepRow>
    );
  };

  return (
    <main className="page rm-page">
      <BackTitle title={roadmap.name} fallback={ROADMAPS}>
        <MoreMenu
          actions={[
            ...(waiting.length ? [{ label: 'Queue the unread papers', icon: ListPlus, onClick: queueRest }] : []),
            { label: 'Rename roadmap', icon: Pencil, onClick: () => setNaming(true) },
            { label: 'Delete roadmap', icon: Trash2, onClick: handleRemove, isDanger: true },
          ]}
        />
      </BackTitle>
      <ErrorNote />
      <RoadmapTrack parts={roadmap.parts} steps={steps} more={along.length > 0 ? `${along.filter((s) => s.isDone).length} of ${plural(along.length, 'picked reference')}` : undefined} />
      {roadmap.paths.length > 0 && (
        <div className="rm-paths">
          <div className="tag-list" role="group" aria-label="Way through the list">
            {[null, ...roadmap.paths.keys()].map((i) => (
              <button
                key={i ?? 'all'}
                type="button"
                className="tag"
                aria-pressed={path === i}
                onClick={() => {
                  setPath(i);
                  setChosen(null);
                  setOpened(null);
                }}
              >
                {i === null ? `All ${all.length}` : shortPath(roadmap.paths[i].name)}
              </button>
            ))}
          </div>
          {path !== null && shortPath(roadmap.paths[path].name) !== roadmap.paths[path].name && <p className="quiet">{roadmap.paths[path].name}</p>}
        </div>
      )}

      <div className="rm-columns">
        <section className="rm-now" aria-label="Paper to read">
          {shown ? (
            <StepCard
              view={shown}
              eyebrow={
                <>
                  <span>
                    {shown === next ? <strong>Next up</strong> : <strong>Paper {shown.step.number}</strong>}
                    <span className="quiet">{shown === next || path !== null ? `${at + 1} of ${steps.length}` : `of ${steps.length}`}</span>
                  </span>
                  {shown !== next && next && (
                    <button type="button" className="text-btn" onClick={() => setChosen(null)}>
                      Go to next up
                    </button>
                  )}
                  <button type="button" className="round-btn" aria-label="Paper before" disabled={at <= 0} onClick={() => show(steps[at - 1])}>
                    <ChevronLeft size={20} />
                  </button>
                  <button type="button" className="round-btn" aria-label="Paper after" disabled={at >= steps.length - 1} onClick={() => show(steps[at + 1])}>
                    <ChevronRight size={20} />
                  </button>
                </>
              }
              {...actions}
            />
          ) : (
            <div className="card rm-card rm-finished">
              <Trophy size={34} />
              <h2>You read all {steps.length} papers</h2>
              {path !== null && steps.length < all.length && <p className="quiet">There are {all.filter((s) => !s.isDone).length} more to read on the whole roadmap.</p>}
            </div>
          )}
          <Destination project={project} onChange={(projectId) => void change(roadmap.id, { projectId }).catch(failed)}>
            <p className="quiet only-wide">You can drop PDFs anywhere on this page, several at once. Each finds its place on the roadmap.</p>
          </Destination>
          <LooseArrivals run={run} found={found} />
          {roadmap.about && (
            <details className="rm-about">
              <summary>About this list</summary>
              <AnswerText answer={roadmap.about} />
            </details>
          )}
        </section>

        <div className="rm-list">
          {path === null && roadmap.parts.length > 0 ? (
            [undefined, ...roadmap.parts.keys()].map((part) => {
              const inside = steps.filter((s) => s.step.part === part);
              if (!inside.length) return null;
              if (part === undefined) return <ol key="first">{inside.map(row)}</ol>;
              const isFolded = folded[part];
              return (
                <PartSection key={part} part={roadmap.parts[part]} steps={inside} isFolded={isFolded} onFold={() => setFolded((now) => ({ ...now, [part]: !isFolded }))}>
                  {inside.map(row)}
                </PartSection>
              );
            })
          ) : (
            <ol>{steps.map(row)}</ol>
          )}
        </div>
      </div>

      {isNaming && (
        <Sheet title="Rename roadmap" onClose={() => setNaming(false)}>
          <ProjectNameForm label="Roadmap name" name={roadmap.name} longest={LONGEST_NAME} onSave={async (name) => (await change(roadmap.id, { name }), setNaming(false))} />
        </Sheet>
      )}
    </main>
  );
}

interface PartSectionProps {
  part: RoadmapPart;
  steps: StepView[];
  isFolded: boolean;
  onFold: () => void;
  children: React.ReactNode;
}

function PartSection({ part: { name, note, goal, pace }, steps, isFolded, onFold, children }: PartSectionProps) {
  const facts = [`${steps.filter((s) => s.isDone).length} of ${steps.length} read`, pace];
  return (
    <section className="rm-part">
      <h2>
        <button type="button" aria-expanded={!isFolded} onClick={onFold}>
          <span>
            <Prose text={name} />
            <span className="quiet">{facts.filter(Boolean).join(' · ')}</span>
          </span>
          <ChevronDown size={20} aria-hidden="true" />
        </button>
      </h2>
      {!isFolded && (
        <>
          {(goal || note) && (
            <div className="rm-goal">
              <AnswerText answer={goal ? `**Goal:** ${goal}` : note!} />
            </div>
          )}
          <ol>{children}</ol>
        </>
      )}
    </section>
  );
}
