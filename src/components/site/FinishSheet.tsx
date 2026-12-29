import type { PaperDocument, ReadingPatch } from '../../types/paper';
import { challengeOf, challengeStatus, readForYear } from '../../lib/challenge';
import { isOwnDocument, plural } from '../../lib/paperView';
import { isReadingUnsent } from '../../lib/paperStore';
import { moveToShelf, toDay } from '../../lib/shelves';
import { GoalTrack } from './Challenge';
import { ReferencesButton } from './picks';
import { useReading } from './reading';
import { NextOnRoadmap } from './roadmaps';
import { Sheet } from './Sheet';
import { StarInput } from './Stars';

/** Shown when a paper has been heard to its end or marked as finished, and is on the Read shelf. */
export function FinishSheet({
  paper,
  next,
  undo,
  onClose,
}: {
  paper: PaperDocument;
  /** The paper from the queue that started when this one ended */
  next: PaperDocument | null;
  /** Puts the paper back where it was before it was marked by hand */
  undo?: ReadingPatch;
  onClose: () => void;
}) {
  const { papers, goals, onChange } = useReading();
  const isWaiting = isReadingUnsent(paper.id);
  const today = new Date();
  const year = challengeOf(toDay(today));
  const target = goals[year];
  const read = readForYear(papers, year).length;
  const status = target ? challengeStatus(year, target, read, today) : null;
  return (
    <Sheet title="You finished this paper" onClose={onClose}>
      <div className="finish">
        <p className="finish-title">{paper.title}</p>
        <StarInput value={paper.rating} onRate={(rating) => onChange(paper, { rating })} size={40} />
        {status ? (
          <div className="finish-goal">
            <GoalTrack read={read} target={target} />
            <p>
              <strong>
                {read} of {plural(target, 'paper')} for {year}.
              </strong>{' '}
              <span className="quiet">{status.ahead < 0 ? status.hint : status.headline}</span>
            </p>
          </div>
        ) : (
          !isWaiting && <p className="quiet">It’s on your Read shelf.</p>
        )}
        {isWaiting && <p className="quiet">No connection right now. It’s kept here, and joins your Read shelf when there is one.</p>}
        {next && (
          <p>
            <span className="quiet">Next from your queue</span>
            <br />
            <strong>{next.title}</strong>
          </p>
        )}
        <NextOnRoadmap paper={paper} onGo={onClose} />
        {!isOwnDocument(paper) && <ReferencesButton paper={paper} onGo={onClose} />}
        <button type="button" className="btn btn-primary btn-lg" onClick={onClose}>
          Done
        </button>
        <button
          type="button"
          className="text-btn"
          onClick={() => {
            onChange(paper, undo ?? moveToShelf(paper, 'reading', toDay(today)));
            onClose();
          }}
        >
          I haven’t finished it yet
        </button>
      </div>
    </Sheet>
  );
}
