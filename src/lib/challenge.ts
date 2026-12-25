import type { PaperDocument } from '../types/paper';
import { formatDay, toDay } from './shelves.ts';

/** Challenges that began before their January 1. They run from this day to the end of their year. */
const EARLY_STARTS: Record<number, string> = { 2027: '2026-12-24' };

/** The first day that counts toward a year's challenge, as YYYY-MM-DD. */
export function challengeStart(year: number): string {
  return EARLY_STARTS[year] ?? `${year}-01-01`;
}

/** The one year's challenge that a finishing day counts toward. */
export function challengeOf(day: string): number {
  const year = Number(day.slice(0, 4));
  return day >= challengeStart(year + 1) ? year + 1 : year;
}

/** Papers on the Read shelf that count toward a year's challenge, latest first. */
export function readForYear(papers: PaperDocument[], year: number): PaperDocument[] {
  return papers
    .filter((p) => p.shelf === 'read' && p.finishedOn && challengeOf(p.finishedOn) === year)
    .sort((a, b) => (b.finishedOn as string).localeCompare(a.finishedOn as string));
}

/** The year whose challenge to show. In December without a goal, next year is the one worth planning. */
export function challengeYear(goals: Record<number, number>, today: Date): number {
  const year = challengeOf(toDay(today));
  return today.getMonth() === 11 && year === today.getFullYear() && !goals[year] ? year + 1 : year;
}

export interface ChallengeStatus {
  percent: number;
  daysLeft: number;
  /** Papers read beyond (or short of) an even pace through the challenge */
  ahead: number;
  /** 0..1 of the challenge that has passed */
  yearFraction: number;
  headline: string;
  hint: string;
}

function dayNumber(day: string): number {
  return Math.round(Date.parse(day) / 86_400_000);
}

const papersWord = (n: number) => `${n} paper${n === 1 ? '' : 's'}`;

/** How a year's goal is going, once its challenge has started. */
export function challengeStatus(year: number, target: number, read: number, today: Date): ChallengeStatus {
  const start = dayNumber(challengeStart(year));
  const days = dayNumber(`${year + 1}-01-01`) - start;
  const day = dayNumber(toDay(today)) - start + 1;
  const daysLeft = days - day;
  const ahead = read - Math.floor((target * day) / days);
  const toGo = Math.max(0, target - read);
  return {
    percent: Math.min(100, Math.floor((read / target) * 100)),
    daysLeft,
    ahead,
    yearFraction: day / days,
    headline: read === 0 && ahead === 0 ? `Finish your first paper by ${formatDay(firstDue(start, days, target))}` : headlineFor(toGo, ahead),
    hint: toGo ? paceFor(toGo, daysLeft + 1) : '',
  };
}

/** The last day on which a first paper is still in time. Until then an untouched challenge is a start, not a success. */
function firstDue(start: number, days: number, target: number): string {
  return new Date((start + Math.ceil(days / target) - 2) * 86_400_000).toISOString().slice(0, 10);
}

function headlineFor(toGo: number, ahead: number): string {
  if (toGo === 0) return 'You reached your goal!';
  if (ahead > 0) return `${papersWord(ahead)} ahead of schedule`;
  if (ahead < 0) return `${papersWord(-ahead)} behind schedule`;
  return 'On track to meet your goal';
}

function paceFor(toGo: number, daysToRead: number): string {
  if (toGo === 1) return 'One more paper gets you there.';
  const every = Math.floor(daysToRead / toGo);
  if (every === 1) return 'A paper a day gets you there.';
  if (every > 1) return `A paper every ${every} days gets you there.`;
  return `${papersWord(toGo)} to go.`;
}
