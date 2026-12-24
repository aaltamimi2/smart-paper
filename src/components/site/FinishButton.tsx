import { CircleCheck } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { shelfOf } from '../../lib/shelves';
import { useReading } from './reading';

/** One tap moves a paper to the Read shelf. After that it says so, and opens the rating and the way back. */
export function FinishButton({ paper: { id }, round }: { paper: PaperDocument; /** Only the icon, among the reader's controls */ round?: boolean }) {
  const { papers, onFinish } = useReading();
  // An open paper doesn't hear of changes to its shelf, but the library does
  const paper = papers.find((p) => p.id === id);
  if (!paper || paper.isSample || !onFinish) return null;
  const isFinished = shelfOf(paper) === 'read';
  const label = isFinished ? 'Finished' : 'Mark as finished';
  const look = `${round ? 'rd-round' : 'btn'} finish-btn${isFinished ? ' is-finished' : ''}`;
  return (
    <button type="button" className={look} aria-label={label} title={round ? label : undefined} aria-haspopup="dialog" onClick={() => onFinish(paper)}>
      <CircleCheck size={round ? 20 : 18} />
      {!round && label}
    </button>
  );
}
