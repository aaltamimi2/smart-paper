import { useState } from 'react';
import { Minus, Plus, Target } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { challengeStatus, readInYear } from '../../lib/challenge';
import { plural } from '../../lib/paperView';
import { go, goBack } from '../../lib/route';
import { datesLine } from '../../lib/shelves';
import { Cover } from './Cover';
import { ErrorNote } from './PageHead';
import { useReading } from './reading';
import { Sheet } from './Sheet';
import { BackTitle } from './ShelfPage';
import { Stars } from './Stars';

const MAX_BARS = 60;
const MAX_TARGET = 1000;

/** The goal as a track: one bar for each paper, filled as they are read. A tick marks today's pace. */
export function GoalTrack({ read, target, pace }: { read: number; target: number; pace?: number }) {
  const bars = Math.min(target, MAX_BARS);
  const filled = read >= target ? bars : Math.floor((read / target) * bars);
  return (
    <div className="goal-track" role="img" aria-label={`${read} of ${plural(target, 'paper')} read`}>
      {Array.from({ length: bars }, (_, i) => (
        <span key={i} className={i < filled ? 'done' : ''} />
      ))}
      {pace !== undefined && read < target && <i style={{ left: `${pace * 100}%` }} />}
    </div>
  );
}

/** This year's goal at a glance, or an invitation to set one. */
export function ChallengeCard({ linked = true }: { linked?: boolean }) {
  const { papers, goals } = useReading();
  const [editing, setEditing] = useState(false);
  const today = new Date();
  const year = today.getFullYear();
  const target = goals[year];
  const read = readInYear(papers, year).length;

  if (!target) {
    return (
      <section className="card challenge challenge-empty">
        <span className="empty-mark">
          <Target size={30} />
        </span>
        <div className="challenge-text">
          <h2>{year} reading challenge</h2>
          <p className="quiet">
            Choose how many papers to read this year. {read > 0 && `You have read ${read} so far.`}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEditing(true)}>
          Set a goal
        </button>
        {editing && <GoalSheet year={year} onClose={() => setEditing(false)} />}
      </section>
    );
  }

  const status = challengeStatus(target, read, today);
  const title = `${year} reading challenge`;
  return (
    <section className="card challenge">
      <div className="challenge-head">
        <h2>
          {linked ? (
            <button type="button" className="cover-link" onClick={() => go({ screen: 'challenge' })}>
              {title}
            </button>
          ) : (
            title
          )}
        </h2>
        {!linked && (
          <button type="button" className="text-btn" onClick={() => setEditing(true)}>
            Edit goal
          </button>
        )}
      </div>
      <div className="challenge-count">
        <strong>{read}</strong>
        <span>of {plural(target, 'paper')} read</span>
      </div>
      <GoalTrack read={read} target={target} pace={status.yearFraction} />
      <div className="challenge-foot">
        <span className="challenge-status">
          <strong>{status.headline}</strong>
          {status.hint && <span className="quiet">{status.hint}</span>}
        </span>
        <span className="quiet">{status.daysLeft === 0 ? 'Last day' : `${plural(status.daysLeft, 'day')} left`}</span>
      </div>
      {editing && <GoalSheet year={year} onClose={() => setEditing(false)} />}
    </section>
  );
}

export function GoalSheet({ year, onClose }: { year: number; onClose: () => void }) {
  const { goals, onSetGoal } = useReading();
  const [typed, setTyped] = useState(String(goals[year] ?? goals[year - 1] ?? 12));
  const target = Number(typed);
  const valid = Number.isInteger(target) && target >= 1 && target <= MAX_TARGET;
  const step = (by: number) =>
    setTyped(String(Math.min(MAX_TARGET, Math.max(1, (Number.isInteger(target) ? target : 0) + by))));
  return (
    <Sheet title={`Your ${year} goal`} onClose={onClose}>
      <form
        className="goal-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onSetGoal(year, target);
          onClose();
        }}
      >
        <div className="goal-stepper">
          <button type="button" className="round-btn" onClick={() => step(-1)} aria-label="One paper fewer">
            <Minus size={22} />
          </button>
          <input
            type="text"
            inputMode="numeric"
            aria-label={`Papers to read in ${year}`}
            value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
          <button type="button" className="round-btn" onClick={() => step(1)} aria-label="One paper more">
            <Plus size={22} />
          </button>
        </div>
        <p className="quiet">
          {valid ? `papers, or about ${paceLabel(target)}` : `Choose a number from 1 to ${MAX_TARGET}.`}
        </p>
        <button type="submit" className="btn btn-primary btn-lg" disabled={!valid}>
          Save goal
        </button>
      </form>
    </Sheet>
  );
}

function paceLabel(target: number): string {
  if (target <= 12) return target === 12 ? 'one a month' : `one every ${Math.round(365 / target)} days`;
  if (target < 52) return `${Math.round(target / 12)} a month`;
  const weekly = Math.round(target / 52);
  return weekly === 1 ? 'one a week' : `${weekly} a week`;
}

interface ChallengePageProps {
  ready: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
}

export function ChallengePage({ ready, errorMessage, onDismissError }: ChallengePageProps) {
  const { papers, goals } = useReading();
  const [planning, setPlanning] = useState(false);
  const today = new Date();
  const year = today.getFullYear();
  const read = readInYear(papers, year);
  const isDecember = today.getMonth() === 11;
  const pastYears = [
    ...new Set([
      ...Object.keys(goals).map(Number),
      ...papers.filter((p) => p.shelf === 'read' && p.finishedOn).map((p) => Number(p.finishedOn?.slice(0, 4))),
    ]),
  ]
    .filter((y) => y < year)
    .sort((a, b) => b - a);

  return (
    <main className="page">
      <BackTitle title="Reading challenge" fallback={() => goBack({ screen: 'home' })} />
      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {!ready ? (
        <div className="card featured skeleton" aria-label="Loading your challenge" />
      ) : (
        <>
          <ChallengeCard linked={false} />

          {isDecember && (
            <div className="next-year">
              <span>
                {goals[year + 1]
                  ? `Your ${year + 1} goal is ${plural(goals[year + 1], 'paper')}.`
                  : `${year + 1} starts soon.`}
              </span>
              <button type="button" className="btn" onClick={() => setPlanning(true)}>
                {goals[year + 1] ? 'Edit' : `Set a ${year + 1} goal`}
              </button>
            </div>
          )}
          {planning && <GoalSheet year={year + 1} onClose={() => setPlanning(false)} />}

          <section className="shelf">
            <h2>Read in {year}</h2>
            {read.length > 0 ? (
              <div className="read-grid">
                {read.map((p) => (
                  <ReadPaper key={p.id} paper={p} />
                ))}
              </div>
            ) : (
              <p className="quiet">Papers you finish this year show up here.</p>
            )}
          </section>

          {pastYears.length > 0 && (
            <section className="shelf">
              <h2>Past years</h2>
              <ul className="past-years">
                {pastYears.map((y) => {
                  const count = readInYear(papers, y).length;
                  return (
                    <li key={y}>
                      <strong>{y}</strong>
                      {goals[y] ? <GoalTrack read={count} target={goals[y]} /> : <span />}
                      <span className="quiet">
                        {goals[y] ? `${count} of ${plural(goals[y], 'paper')}` : plural(count, 'paper')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}

function ReadPaper({ paper }: { paper: PaperDocument }) {
  return (
    <article className="read-paper">
      <Cover paper={paper} />
      <button type="button" className="cover-link" onClick={() => go({ screen: 'paper', paperId: paper.id })}>
        {paper.title}
      </button>
      {paper.rating && <Stars value={paper.rating} size={16} />}
      <span className="quiet">{datesLine(paper)}</span>
    </article>
  );
}
