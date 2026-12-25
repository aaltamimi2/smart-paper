import { useState } from 'react';
import { Minus, Plus, Target } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { challengeOf, challengeStart, challengeStatus, challengeYear, readForYear } from '../../lib/challenge';
import { plural } from '../../lib/paperView';
import { go, goBack } from '../../lib/route';
import { datesLine, formatDay, toDay } from '../../lib/shelves';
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
  // The first paper always shows, also when a bar stands for more than one
  const filled = read >= target ? bars : Math.max(Math.min(read, 1), Math.floor((read / target) * bars));
  return (
    <div className="goal-track" role="img" aria-label={`${read} of ${plural(target, 'paper')} read`}>
      {Array.from({ length: bars }, (_, i) => (
        <span key={i} className={i < filled ? 'done' : ''} />
      ))}
      {pace !== undefined && read < target && <i style={{ left: `${pace * 100}%` }} />}
    </div>
  );
}

function useChallenge() {
  const { papers, goals } = useReading();
  const today = new Date();
  const year = challengeYear(goals, today);
  return { year, target: goals[year], read: readForYear(papers, year).length, upcoming: toDay(today) < challengeStart(year) };
}

/** The challenge as a ring that fills up, for the top of Home on phones */
export function ChallengeRing() {
  const { year, target, read } = useChallenge();
  const [editing, setEditing] = useState(false);
  const name = `${year} reading challenge`;
  return (
    <>
      <button
        type="button"
        className="round-btn challenge-ring"
        aria-label={target ? `${name}, ${read} of ${plural(target, 'paper')} read` : `${name}, set a goal`}
        onClick={() => (target ? go({ screen: 'challenge' }) : setEditing(true))}
      >
        {target ? (
          <>
            <svg className="ring" viewBox="0 0 44 44" aria-hidden="true">
              <circle cx="22" cy="22" r="19.5" />
              {read > 0 && <circle className="done" cx="22" cy="22" r="19.5" pathLength={1} strokeDasharray={`${Math.min(1, read / target)} 1`} />}
            </svg>
            <span aria-hidden="true">{read}</span>
          </>
        ) : (
          <Target size={20} aria-hidden="true" />
        )}
      </button>
      {editing && <GoalSheet year={year} onClose={() => setEditing(false)} />}
    </>
  );
}

/** The challenge in one line, for Home on wider screens. It opens the challenge, or asks for a goal when there is none. */
export function ChallengeBar() {
  const { year, target, read, upcoming } = useChallenge();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <button
        type="button"
        className="challenge-bar"
        onClick={() => (target ? go({ screen: 'challenge' }) : setEditing(true))}
      >
        <Target size={22} aria-hidden="true" />
        <span className="challenge-bar-title">{year} reading challenge</span>
        {!target && <span className="challenge-bar-end">Set a goal</span>}
        {target && upcoming && <span className="quiet">{plural(target, 'paper')}, starts Jan 1</span>}
        {target && !upcoming && (
          <>
            <GoalTrack read={read} target={target} />
            <span className="quiet">
              {read} of {target}
            </span>
          </>
        )}
      </button>
      {editing && <GoalSheet year={year} onClose={() => setEditing(false)} />}
    </>
  );
}

/** The goal in full, or an invitation to set one. */
function ChallengeCard() {
  const { papers, goals } = useReading();
  const [editing, setEditing] = useState(false);
  const today = new Date();
  const year = challengeYear(goals, today);
  const target = goals[year];
  const read = readForYear(papers, year).length;
  const upcoming = toDay(today) < challengeStart(year);
  const startedEarly = challengeStart(year) < `${year}-01-01`;
  const sheet = editing && <GoalSheet year={year} onClose={() => setEditing(false)} />;

  if (!target || upcoming) {
    return (
      <section className="card challenge challenge-empty">
        <span className="empty-mark">
          <Target size={30} />
        </span>
        <div className="challenge-text">
          <h2>{year} reading challenge</h2>
          <p className="quiet">
            {target
              ? `Your goal is ${plural(target, 'paper')}. Counting starts on January 1.`
              : `Choose how many papers to read in ${year}.`}
            {!upcoming && read > 0 && ` You have read ${read} so far.`}
          </p>
        </div>
        <button type="button" className={`btn ${target ? '' : 'btn-primary'}`} onClick={() => setEditing(true)}>
          {target ? 'Edit goal' : 'Set a goal'}
        </button>
        {sheet}
      </section>
    );
  }

  const status = challengeStatus(year, target, read, today);
  return (
    <section className="card challenge">
      <div className="challenge-head">
        <h2>{year} reading challenge</h2>
        <button type="button" className="text-btn" onClick={() => setEditing(true)}>
          Edit goal
        </button>
      </div>
      <div className="challenge-count">
        <strong>{read}</strong>
        <span>of {plural(target, 'paper')} read</span>
      </div>
      <GoalTrack read={read} target={target} pace={status.yearFraction} />
      {startedEarly && <p className="quiet">Counts papers you finish from {formatDay(challengeStart(year))}.</p>}
      <div className="challenge-foot">
        <span className="challenge-status">
          <strong>{status.headline}</strong>
          {status.hint && <span className="quiet">{status.hint}</span>}
        </span>
        <span className="quiet">{status.daysLeft === 0 ? 'Last day' : `${plural(status.daysLeft, 'day')} left`}</span>
      </div>
      {sheet}
    </section>
  );
}

function GoalSheet({ year, onClose }: { year: number; onClose: () => void }) {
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
  const year = challengeYear(goals, today);
  const upcoming = toDay(today) < challengeStart(year);
  const read = readForYear(papers, year);
  const offerNext = today.getMonth() === 11 && year === today.getFullYear();
  const earlierYears = [
    ...new Set([
      ...Object.keys(goals).map(Number),
      ...papers.filter((p) => p.shelf === 'read' && p.finishedOn).map((p) => challengeOf(p.finishedOn as string)),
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
          <ChallengeCard />

          {offerNext && (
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
            <h2>Read for {year}</h2>
            {read.length > 0 ? (
              <div className="read-grid">
                {read.map((p) => (
                  <ReadPaper key={p.id} paper={p} />
                ))}
              </div>
            ) : (
              <p className="quiet">Papers you finish{upcoming && ' from January 1'} show up here.</p>
            )}
          </section>

          {earlierYears.length > 0 && (
            <section className="shelf">
              <h2>Earlier years</h2>
              <ul className="past-years">
                {earlierYears.map((y) => {
                  const count = readForYear(papers, y).length;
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
