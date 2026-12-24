import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperNote } from '../../types/paper.ts';
import type { LabId } from './roster.ts';
import { notesWith, openThreads, tasksFor, threadsOf } from './threads.ts';

let clock = 0;
/** A note by a lab, or by the reader when `lab` is null */
const says = (id: string, lab: LabId | null, replyTo?: string): PaperNote => {
  clock += 1;
  return { id, paperId: 'p', quote: '', note: id, ...(lab ? { by: 'ai', lab } : {}), replyTo, createdAt: clock, updatedAt: clock };
};
const ids = (threads: { root: PaperNote }[]) => threads.map((t) => t.root.id);

test('answers stand under their note, oldest first', () => {
  const notes = [says('a', 'dft'), says('b', null), says('a1', 'ai', 'a'), says('a2', null, 'a'), says('lost', null, 'gone')];
  assert.deepEqual(threadsOf([...notes].reverse()).map((t) => [t.root.id, t.replies.map((r) => r.id)]), [
    ['lost', []],
    ['b', []],
    ['a', ['a1', 'a2']],
  ]);
});

test('labs that are switched off disappear, except where the reader answered them', () => {
  const notes = [says('a', 'dft'), says('b', 'ai'), says('mine', null, 'b'), says('b2', 'dft', 'b'), says('c', null)];
  assert.deepEqual(notesWith(notes, ['dft']).map((n) => n.id), ['a', 'b', 'mine', 'b2', 'c']);
  assert.deepEqual(notesWith(notes, []).map((n) => n.id), ['b', 'mine', 'c']);
});

test('a lab answers what is new to it, the reader first, and never itself', () => {
  const notes = [says('own', 'dft'), says('other', 'ai'), says('mine', null), { ...says('plain highlight', null), note: '' }];
  assert.deepEqual(ids(openThreads('dft', notes, 0)), ['mine', 'other']);
  assert.deepEqual(ids(openThreads('dft', notes, notes[2].updatedAt)), []);
  const fromCall: PaperNote = { ...says('call', null), by: 'ai' };
  assert.deepEqual(openThreads('dft', [fromCall], 0), []);
});

/** Lets every lab answer everything it may, for as long as there is something to do */
function argue(notes: PaperNote[], labs: LabId[]) {
  const states = labs.map((lab) => ({ lab, readAt: 1, heardAt: 0 }));
  for (let turns = 0; ; turns++) {
    assert(turns < 100, 'the labs never stop');
    const [task] = tasksFor(labs, states, notes);
    if (!task) return { notes, turns };
    const state = states.find((s) => s.lab === task.lab)!;
    const open = openThreads(task.lab, notes, state.heardAt);
    state.heardAt = Math.max(...notes.map((n) => n.updatedAt));
    notes = [...notes, ...open.map(({ root }) => says(`${root.id}+${clock}`, task.lab, root.id))];
  }
}

test('even labs that answer everything stop, and go on when the reader speaks', () => {
  const labs: LabId[] = ['vanlehn', 'dft', 'ai'];
  const first = argue([says('a', 'dft'), says('b', 'ai')], labs);
  assert.deepEqual(threadsOf(first.notes).map((t) => t.replies.length), [3, 3]);
  const second = argue([...first.notes, says('mine', null, 'a')], labs);
  assert.deepEqual(threadsOf(second.notes).map((t) => t.replies.length), [3 + 1 + 4, 3]);
  assert(second.turns <= 6, `${second.turns} turns for one note`);
  assert.equal(argue([says('alone', null)], ['ai']).notes.length, 2);
});

test('the lab whose note the reader answers goes first', () => {
  const notes = [says('a', 'dft'), says('b', 'ai')];
  const heardAt = notes[1].updatedAt;
  const states = [{ lab: 'ai' as const, readAt: 1, heardAt }, { lab: 'dft' as const, readAt: 1, heardAt: heardAt + 0.5 }];
  notes.push(says('mine', null, 'a'));
  assert.deepEqual(tasksFor(['ai', 'dft'], states, notes), [{ lab: 'dft', does: 'answer' }]);
  notes.push(says('dft again', 'dft', 'a'));
  states[1].heardAt = notes[3].updatedAt;
  assert.deepEqual(tasksFor(['ai', 'dft'], states, notes), [{ lab: 'ai', does: 'answer' }]);
});

test('all labs read first, and then answer one at a time, the one that waited longest first', () => {
  const notes = [says('a', 'dft'), says('b', 'ai')];
  const read = (lab: LabId, heardAt = 0) => ({ lab, readAt: 1, heardAt });
  assert.deepEqual(tasksFor(['vanlehn', 'dft', 'ai'], [read('ai')], notes), [
    { lab: 'vanlehn', does: 'read' },
    { lab: 'dft', does: 'read' },
  ]);
  assert.deepEqual(tasksFor(['dft', 'ai'], [read('dft', notes[0].updatedAt), read('ai')], notes), [{ lab: 'ai', does: 'answer' }]);
  assert.deepEqual(tasksFor([], [], notes), []);
});
