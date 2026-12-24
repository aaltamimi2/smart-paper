import type { PaperDocument } from '../types/paper';

/** Papers on the Read shelf that were finished in a year, latest first. */
export function readInYear(papers: PaperDocument[], year: number): PaperDocument[] {
  return papers
    .filter((p) => p.shelf === 'read' && p.finishedOn?.startsWith(`${year}-`))
    .sort((a, b) => (b.finishedOn as string).localeCompare(a.finishedOn as string));
}

/** The year whose challenge to show. In December without a goal, next year is the one worth planning. */
export function challengeYear(goals: Record<number, number>, today: Date): number {
  const year = today.getFullYear();
  return today.getMonth() === 11 && !goals[year] ? year + 1 : year;
}

export interface ChallengeStatus {
  percent: number;
  daysLeft: number;
  /** Papers read beyond (or short of) an even pace through the year */
  ahead: number;
  /** 0..1 of the year that has passed */
  yearFraction: number;
  headline: string;
  hint: string;
}

function dayNumber(year: number, month: number, day: number): number {
  return Math.round(Date.UTC(year, month, day) / 86_400_000);
}

const papersWord = (n: number) => `${n} paper${n === 1 ? '' : 's'}`;

/** How a year's goal is going, for the current year. */
export function challengeStatus(target: number, read: number, today: Date): ChallengeStatus {
  const year = today.getFullYear();
  const start = dayNumber(year, 0, 1);
  const days = dayNumber(year + 1, 0, 1) - start;
  const day = dayNumber(year, today.getMonth(), today.getDate()) - start + 1;
  const daysLeft = days - day;
  const ahead = read - Math.floor((target * day) / days);
  const toGo = Math.max(0, target - read);
  return {
    percent: Math.min(100, Math.floor((read / target) * 100)),
    daysLeft,
    ahead,
    yearFraction: day / days,
    headline: headlineFor(toGo, ahead),
    hint: toGo ? paceFor(toGo, daysLeft + 1) : '',
  };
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
