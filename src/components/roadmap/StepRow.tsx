import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { formatListenTime, paperProgress } from '../../lib/paperView';
import { shortName, titleOf, type StepView } from '../../lib/roadmap/steps';
import { Prose } from '../Prose';

/** What it takes to read a step's paper */
function standing({ step, owned, isDone, found }: StepView): string {
  if (step.isSkipped && !isDone) return 'Skipped for now';
  if (owned) {
    const { state, leftMs, totalMs } = paperProgress(owned);
    return !isDone && state === 'started' ? `${formatListenTime(leftMs)} left` : formatListenTime(totalMs);
  }
  if (isDone || !step.isLookedUp) return '';
  if (found.open) return 'Free to add';
  if (found.pmcid) return 'Free at PubMed Central';
  return step.work ? 'PDF from the publisher' : 'Not found in the archives';
}

interface StepRowProps {
  view: StepView;
  isNext: boolean;
  /** Its card is shown */
  isShown: boolean;
  onTick: (view: StepView) => void;
  onShow: (view: StepView) => void;
  /** The picked references of its paper */
  branch?: ReactNode;
  children?: ReactNode;
}

export function StepRow({ view, isNext, isShown, onTick, onShow, branch, children }: StepRowProps) {
  const { step, isDone } = view;
  const title = titleOf(step);
  const state = `${isDone ? ' is-done' : ''}${isNext ? ' is-next' : ''}${isShown ? ' is-shown' : ''}${step.isSkipped && !isDone ? ' is-skipped' : ''}`;
  return (
    <li className={`rm-step${state}`} id={`step-${step.number}`}>
      <button type="button" className="rm-tick" aria-pressed={isDone} aria-label={`${isDone ? 'Read' : 'Mark as read'}: ${title}`} onClick={() => onTick(view)}>
        <span>{isDone ? <Check size={18} /> : step.number}</span>
      </button>
      <button type="button" className="rm-title" aria-expanded={isShown} onClick={() => onShow(view)}>
        <span>
          <Prose text={title} />
        </span>
        <span className="quiet">
          {isNext && <strong>Next up</strong>}
          {[shortName(view), standing(view)].filter(Boolean).join(' · ')}
        </span>
      </button>
      {branch}
      {children}
    </li>
  );
}
