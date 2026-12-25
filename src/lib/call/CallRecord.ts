import type { PaperDocument } from '../../types/paper';
import type { CallFinding, CallTurn, PaperCall } from '../../types/call';
import { editionOf } from '../again/version';
import { withoutExchange } from './callStore';
import { SUMMARY_INSTRUCTIONS } from './prompts';
import { think } from './think';
import { doWork } from './work';

/** The language model, as answers and exports name it */
export const MODEL = 'meta/muse-ember-1.1';

const AT_ONCE = 2;
const MAX_TRIES = 3;
/** Work that has not moved for this long was stopped by closing the page */
const STALE_MS = 3 * 60_000;

export interface RecordContext {
  paper: PaperDocument;
  library: () => PaperDocument[];
  headers: () => Record<string, string>;
  /** The call as the library has it, or nothing when it is gone or its paper was read again meanwhile */
  load: (call: PaperCall) => Promise<PaperCall | undefined>;
  /** The call as it now is, after every change */
  onChange: (call: PaperCall) => void;
  onFound?: (finding: CallFinding) => void;
}

/** Work under way anywhere in this page, by finding */
const underWay = new Map<string, AbortController>();
const inLine: (() => void)[] = [];
let busy = 0;

async function inTurn<T>(task: () => Promise<T>): Promise<T> {
  if (busy >= AT_ONCE) await new Promise<void>((go) => inLine.push(go));
  busy += 1;
  try {
    return await task();
  } finally {
    busy -= 1;
    inLine.shift()?.();
  }
}

export function newCall({ id: paperId, edition }: Pick<PaperDocument, 'id' | 'edition'>): PaperCall {
  const now = Date.now();
  return { id: crypto.randomUUID(), paperId, ...(edition ? { edition } : {}), startedAt: now, updatedAt: now, summary: '', turns: [], findings: [] };
}

/** Every change saves the whole call, so there is only one copy of each in this page that is changed. */
const records = new Map<string, CallRecord>();

/** The record of a call that is shown, for changing it */
export function recordOf(call: PaperCall, context: RecordContext): CallRecord {
  const record = records.get(call.id) ?? new CallRecord(call, context);
  record.catchUp(call, context.paper);
  return record;
}

/** One call's turns and background work, which goes on after hanging up. */
export class CallRecord {
  private lookTimer = 0;

  constructor(
    public call: PaperCall,
    private context: RecordContext
  ) {
    records.set(call.id, this);
  }

  /** Another device may have changed the call, and a paper that was read again has other places. */
  catchUp(call: PaperCall, paper: PaperDocument): void {
    if (editionOf(call) === editionOf(this.call) && call.updatedAt <= this.call.updatedAt) return;
    this.call = call;
    this.context = { ...this.context, paper };
  }

  private change(patch: Partial<PaperCall>): void {
    this.call = { ...this.call, ...patch, updatedAt: Math.max(Date.now(), this.call.updatedAt + 1) };
    this.context.onChange(this.call);
  }

  addTurn(turn: Omit<CallTurn, 'id' | 'at'>): CallTurn {
    const made = { ...turn, id: crypto.randomUUID(), at: Date.now() };
    this.change({ turns: [...this.call.turns, made] });
    return made;
  }

  changeTurn(id: string, patch: Partial<CallTurn>): void {
    this.change({ turns: this.call.turns.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  }

  removeExchange(id: string): void {
    this.change(withoutExchange(this.call, id));
  }

  private changeFinding(id: string, patch: Partial<CallFinding>): void {
    this.change({ findings: this.call.findings.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  }

  startWork(work: Pick<CallFinding, 'kind' | 'request' | 'turnId' | 'place'>): CallFinding {
    const finding: CallFinding = {
      ...work,
      id: crypto.randomUUID(),
      status: 'working',
      step: 'Waiting to start',
      headline: '',
      text: '',
      sources: [],
      model: MODEL,
      at: Date.now(),
      tries: 0,
    };
    this.change({ findings: [...this.call.findings, finding] });
    void this.work(finding.id);
    return finding;
  }

  /** Starts work again that closing the page had stopped. */
  resumeWork(): void {
    const wait = STALE_MS - (Date.now() - this.call.updatedAt);
    if (wait > 0) return this.lookAgainIn(wait);
    for (const f of this.call.findings) if (f.status === 'working') void this.work(f.id);
  }

  /** Whoever works on it, such as another device, may have finished by then. */
  private lookAgainIn(ms: number): void {
    window.clearTimeout(this.lookTimer);
    this.lookTimer = window.setTimeout(async () => {
      try {
        const saved = await this.context.load(this.call);
        if (!saved) return;
        this.catchUp(saved, this.context.paper);
        this.resumeWork();
      } catch {
        this.lookAgainIn(STALE_MS);
      }
    }, ms);
  }

  retry(findingId: string): void {
    this.changeFinding(findingId, { tries: 0, status: 'working', step: 'Waiting to start' });
    void this.work(findingId);
  }

  private async work(id: string): Promise<void> {
    if (underWay.has(id)) return;
    const { paper, library, headers, onFound } = this.context;
    const stop = new AbortController();
    underWay.set(id, stop);
    try {
      const finding = this.call.findings.find((f) => f.id === id);
      if (!finding) return;
      if (finding.tries >= MAX_TRIES) throw new Error('It was stopped too often.');
      this.changeFinding(id, { tries: finding.tries + 1 });
      const result = await inTurn(() =>
        doWork(finding, {
          paper,
          library: library(),
          headers,
          conversation: id,
          signal: stop.signal,
          onStep: (step) => this.changeFinding(id, { step }),
        })
      );
      this.changeFinding(id, { ...result, status: 'done', step: undefined, doneAt: Date.now() });
    } catch (err) {
      console.warn('Background work failed', err);
      const reason = err instanceof Error ? err.message : '';
      this.changeFinding(id, { status: 'failed', step: undefined, headline: `This could not be finished. ${reason}`.trim(), doneAt: Date.now() });
    } finally {
      underWay.delete(id);
    }
    const done = this.call.findings.find((f) => f.id === id);
    if (done) onFound?.(done);
  }

  /** Closes the call, and has its record written. */
  async end(): Promise<void> {
    this.change({ endedAt: Date.now() });
    if (!this.call.turns.some((t) => t.role === 'user')) return;
    const said = this.call.turns
      .map((t) => `${t.role === 'user' ? 'RESEARCHER' : 'AI'}${t.place ? ` (at passage ${t.place.segmentIndex}, ${t.place.label})` : ''}: ${t.text}`)
      .join('\n');
    const found = this.call.findings.map((f) => `BACKGROUND WORK (${f.status}): ${f.request}\n${f.headline}`).join('\n');
    try {
      const answer = await think({
        messages: [
          { role: 'system', content: SUMMARY_INSTRUCTIONS },
          { role: 'user', content: `Paper: ${this.context.paper.title}\n\n${said}\n\n${found}` },
        ],
        effort: 'low',
        maxTokens: 3000,
        conversation: this.call.id,
        headers: this.context.headers(),
      });
      if (answer.content.trim()) this.change({ summary: answer.content.trim() });
    } catch (err) {
      console.warn('The call has no summary', err);
    }
  }
}
