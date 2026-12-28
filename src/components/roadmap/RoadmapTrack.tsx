import type { RoadmapPart } from '../../types/roadmap';
import type { StepView } from '../../lib/roadmap/steps';

/** How much of a roadmap was read, with a bar for each of its parts */
export function RoadmapTrack({ parts, steps, more }: { parts: RoadmapPart[]; steps: StepView[]; more?: string }) {
  const read = steps.filter((s) => s.isDone).length;
  const bars = [undefined, ...parts.keys()].map((part) => steps.filter((s) => s.step.part === part)).filter((inside) => inside.length > 0);
  return (
    <div className="rm-track">
      <p>
        <strong>
          {read} of {steps.length}
        </strong>{' '}
        read{more && ` · ${more}`}
      </p>
      <div className="rm-bars" aria-hidden="true">
        {bars.map((inside, i) => (
          <span key={i} style={{ flexGrow: inside.length }}>
            <i style={{ width: `${(inside.filter((s) => s.isDone).length / inside.length) * 100}%` }} />
          </span>
        ))}
      </div>
    </div>
  );
}
