import type { LabState, PaperNote } from '../../types/paper';
import type { LabId } from './roster.ts';

/** A note with what was answered to it, oldest first */
export interface NoteThread<T extends PaperNote = PaperNote> {
  root: T;
  replies: T[];
}

/** How often the labs may answer in a row before the reader says something: among themselves, and where the reader takes part */
const AMONG_LABS = 3;
const WITH_READER = 4;
/** Of these, how many can be from the same lab */
const PER_LAB = 2;

/** Written by the person whose library this is */
export const isOwn = (note: PaperNote) => !note.by;

/** Notes with their answers, in the order given. An answer whose note is gone stands by itself. */
export function threadsOf<T extends PaperNote>(notes: T[]): NoteThread<T>[] {
  const ids = new Set(notes.map((n) => n.id));
  const isReply = (n: T) => n.replyTo !== undefined && ids.has(n.replyTo);
  return notes
    .filter((n) => !isReply(n))
    .map((root) => ({
      root,
      replies: notes.filter((n) => n.replyTo === root.id).sort((a, b) => a.createdAt - b.createdAt),
    }));
}

/** The notes to show while only some labs are switched on. A lab's note that the reader has answered stays. */
export function notesWith<T extends PaperNote>(notes: T[], labs: readonly LabId[]): T[] {
  const answered = new Set(notes.filter(isOwn).map((n) => n.replyTo));
  return notes.filter((n) => !n.lab || labs.includes(n.lab) || answered.has(n.id));
}

/**
 * The threads in which a lab has something new to read and may still answer, those with the reader first.
 * `heardAt` is the time of the latest note it has read.
 */
export function openThreads(lab: LabId, notes: PaperNote[], heardAt: number): NoteThread[] {
  const open = threadsOf(notes).filter(({ root, replies }) => {
    const said = [root, ...replies].filter((n) => n.note);
    const last = said.at(-1);
    // Highlights without words, and what the AI noted in a call, are not for the labs
    if (!last || last.lab === lab || (root.by && !root.lab)) return false;
    if (!said.some((n) => n.lab !== lab && n.updatedAt > heardAt)) return false;
    const hasOwn = said.some(isOwn);
    const inARow = said.slice(said.map(isOwn).lastIndexOf(true) + 1).filter((n) => n !== root);
    return (
      inARow.length < (hasOwn ? WITH_READER : AMONG_LABS) && inARow.filter((n) => n.lab === lab).length < PER_LAB
    );
  });
  const hasReader = ({ root, replies }: NoteThread) => [root, ...replies].some(isOwn);
  return [...open.filter(hasReader), ...open.filter((t) => !hasReader(t))];
}

export type LabTask = { lab: LabId; does: 'read' | 'answer' };

/**
 * What the chosen labs have to do now. All of them read the paper at the same time. After that they answer one
 * at a time, so that each sees what the one before said. A lab whose note the reader answered goes first, and
 * after it the one that has waited longest.
 */
export function tasksFor(labs: readonly LabId[], states: LabState[], notes: PaperNote[]): LabTask[] {
  const stateOf = (lab: LabId) => states.find((s) => s.lab === lab);
  const unread = labs.filter((lab) => !stateOf(lab)?.readAt);
  if (unread.length) return unread.map((lab) => ({ lab, does: 'read' }));
  const heardAt = (lab: LabId) => stateOf(lab)?.heardAt ?? 0;
  const waiting = labs
    .map((lab) => ({ lab, open: openThreads(lab, notes, heardAt(lab)) }))
    .filter(({ open }) => open.length > 0)
    .sort((a, b) => heardAt(a.lab) - heardAt(b.lab));
  const isSpokenTo = ({ lab, open }: (typeof waiting)[number]) =>
    open.some(({ root, replies }) => root.lab === lab && replies.some((n) => isOwn(n) && n.updatedAt > heardAt(lab)));
  const next = waiting.find(isSpokenTo) ?? waiting[0];
  return next ? [{ lab: next.lab, does: 'answer' }] : [];
}
