import { CircleCheck } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { shelfOf } from '../../lib/shelves';
import { useReading } from './reading';

/** `bar` and `row` are for the controls of an open paper: a short word beside the icon, or a line of its menu. */
type FinishLook = 'button' | 'bar' | 'row';
const LOOKS: Record<FinishLook, string> = { button: 'btn', bar: 'rd-round rd-worded', row: 'vd-row' };

/** One tap moves a paper to the Read shelf. After that it says so, and opens the rating and the way back. */
export function FinishButton({ paper: { id }, look = 'button' }: { paper: PaperDocument; look?: FinishLook }) {
  const { papers, onFinish } = useReading();
  // An open paper doesn't hear of changes to its shelf, but the library does
  const paper = papers.find((p) => p.id === id);
  if (!paper || paper.isSample || !onFinish) return null;
  const isFinished = shelfOf(paper) === 'read';
  const label = isFinished ? 'Finished' : 'Mark as finished';
  return (
    <button
      type="button"
      className={`${LOOKS[look]} finish-btn${isFinished ? ' is-finished' : ''}`}
      aria-label={label}
      title={look === 'bar' ? label : undefined}
      aria-haspopup="dialog"
      onClick={() => onFinish(paper)}
    >
      <CircleCheck size={18} />
      {look === 'bar' && !isFinished ? 'Finish' : label}
    </button>
  );
}
