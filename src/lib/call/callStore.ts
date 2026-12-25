import type { Exchange } from '../../types/paper';
import type { PaperCall } from '../../types/call';
import { editionOf } from '../again/version';
import { apiJson } from '../paperStore';

// A call is kept on the device until the library has it, so that a lost signal or a closed page loses nothing.

const HELD_KEY = 'smart_paper_unsaved_calls';
const SAVE_AFTER_MS = 700;
const RETRY_MS = 15_000;

/** What this page has changed, for a device that is full or keeps nothing, as in some private windows */
const unsaved = new Map<string, PaperCall>();

function heldCalls(): Record<string, PaperCall> {
  let held = {};
  try {
    held = JSON.parse(localStorage.getItem(HELD_KEY) ?? '{}');
  } catch {
    // Then there are only those of this page
  }
  return { ...held, ...Object.fromEntries(unsaved) };
}

function hold(change: (held: Record<string, PaperCall>) => void): void {
  try {
    const held = heldCalls();
    change(held);
    localStorage.setItem(HELD_KEY, JSON.stringify(held));
  } catch {
    // They are still in `unsaved`
  }
}

function letGo(id: string): void {
  unsaved.delete(id);
  hold((held) => delete held[id]);
}

const timers = new Map<string, number>();
const sending = new Set<string>();

const pathOf = (call: Pick<PaperCall, 'id' | 'paperId'>) =>
  `/api/papers/${encodeURIComponent(call.paperId)}/calls/${encodeURIComponent(call.id)}`;

async function send(id: string): Promise<void> {
  const call = heldCalls()[id];
  if (!call || sending.has(id)) return;
  sending.add(id);
  let again = 0;
  try {
    await apiJson(pathOf(call), { method: 'PUT', body: JSON.stringify(call) });
    if (heldCalls()[id]?.updatedAt === call.updatedAt) letGo(id);
    else again = SAVE_AFTER_MS;
  } catch (err) {
    console.warn('A call is not saved yet', err);
    // The paper was deleted
    if ((err as { status?: number }).status === 404) letGo(id);
    else again = RETRY_MS;
  } finally {
    sending.delete(id);
  }
  if (again) plan(id, again);
}

function plan(id: string, delay: number): void {
  window.clearTimeout(timers.get(id));
  timers.set(id, window.setTimeout(() => void send(id), delay));
}

export function keepCall(call: PaperCall): void {
  unsaved.set(call.id, call);
  hold((held) => (held[call.id] = call));
  plan(call.id, SAVE_AFTER_MS);
}

/** Sends the calls that an earlier visit could not save. */
export function sendHeldCalls(): void {
  for (const id of Object.keys(heldCalls())) plan(id, 0);
}

export function forgetHeldCalls(): void {
  timers.forEach((t) => window.clearTimeout(t));
  unsaved.clear();
  localStorage.removeItem(HELD_KEY);
}

export async function deleteCall(call: PaperCall): Promise<void> {
  window.clearTimeout(timers.get(call.id));
  letGo(call.id);
  await apiJson(pathOf(call), { method: 'DELETE' });
}

/**
 * Calls from the library, with those this device has a later copy of. One held here from before the paper was read
 * again names places in the old text, so it is shown once it has been to the library.
 */
export function withHeldCalls(paperId: string, saved: PaperCall[], edition = 1): PaperCall[] {
  const calls = new Map(saved.map((c) => [c.id, c]));
  for (const call of Object.values(heldCalls())) {
    if (call.paperId === paperId && editionOf(call) === edition && call.updatedAt > (calls.get(call.id)?.updatedAt ?? 0)) calls.set(call.id, call);
  }
  return [...calls.values()].sort((a, b) => a.startedAt - b.startedAt);
}

/** A call as questions and answers, the way the chat lists them. Background results come as answers of their own. */
export function exchangesOf(call: PaperCall): Exchange[] {
  const spoken: Exchange[] = [];
  for (const turn of call.turns) {
    if (turn.findingId) continue;
    const last = spoken[spoken.length - 1];
    if (turn.role === 'user') {
      spoken.push({
        id: turn.id,
        callId: call.id,
        paperId: call.paperId,
        model: '',
        question: turn.text,
        answer: '',
        segmentIndex: turn.place?.segmentIndex,
        placeLabel: turn.place?.label,
        quote: turn.place?.quote,
        createdAt: turn.at,
      });
    } else if (last) {
      // Spoken words carry no marks for their sources, and every turn numbers its own from one
      const before = last.sources?.length ?? 0;
      const sources = (turn.sources ?? []).map((s, i) => ({ ...s, key: `S${before + i + 1}` }));
      const text = sources.length ? `${turn.text} [${sources.map((s) => s.key).join(', ')}]` : turn.text;
      last.answer = last.answer ? `${last.answer}\n${text}` : text;
      last.model = turn.model ?? '';
      if (sources.length) last.sources = [...(last.sources ?? []), ...sources];
    }
  }
  const found = call.findings.map(
    (f): Exchange => ({
      id: f.id,
      callId: call.id,
      findingId: f.id,
      paperId: call.paperId,
      model: f.model,
      question: f.request,
      answer: f.status === 'done' ? `**${f.headline}**\n${f.text}` : f.status === 'failed' ? f.headline : 'Still working on this.',
      sources: f.sources,
      segmentIndex: f.place?.segmentIndex,
      placeLabel: f.place?.label,
      quote: f.place?.quote,
      createdAt: f.doneAt ?? f.at,
    })
  );
  return [...spoken, ...found].sort((a, b) => a.createdAt - b.createdAt);
}

/** The call without one of its questions and the answer to it, or without one background result */
export function withoutExchange(call: PaperCall, id: string): PaperCall {
  let isGone = false;
  const turns = call.turns.filter((turn) => {
    if (turn.role === 'user') isGone = turn.id === id;
    return turn.findingId ? turn.findingId !== id : !isGone;
  });
  return { ...call, turns, findings: call.findings.filter((f) => f.id !== id) };
}
