import type { VERDICTS } from '../lib/call/prompts';
import type { ExchangeSource } from './paper';

/** The language model of calls, as answers and exports name it */
export const CALL_MODEL = 'meta/muse-ember-1.1';

/** The passage that was being read when something was said */
export interface CallPlace {
  segmentId: string;
  segmentIndex: number;
  /** Index into the segment's spokenText split on whitespace */
  word: number;
  /** The section, figure or equation */
  label: string;
  /** The passage, word for word */
  quote: string;
}

export interface CallTurn {
  id: string;
  /** Who said it: the reader or the model */
  role: 'user' | 'assistant';
  via: 'voice' | 'text';
  /** Exactly as it was said or typed */
  text: string;
  at: number;
  /** The language model, for what it said */
  model?: string;
  place?: CallPlace;
  /** What an answer rests on. Quotes are checked against the paper. */
  sources?: ExchangeSource[];
  /** The reader talked over it, so the end was not heard */
  interrupted?: boolean;
  /** The annotation that keeps this thought */
  noteId?: string;
  /** This says what a background check found */
  findingId?: string;
}

/** Work the model did in the background */
export interface CallFinding {
  id: string;
  /** What the reader said that led to it */
  turnId: string;
  kind: 'literature' | 'analysis';
  /** What is being checked or worked out */
  request: string;
  status: 'working' | 'done' | 'failed';
  /** What it is doing now, while working */
  step?: string;
  verdict?: (typeof VERDICTS)[number];
  /** One sentence, as said aloud */
  headline: string;
  /** The write-up as Markdown, citing sources as [S1] */
  text: string;
  sources: ExchangeSource[];
  model: string;
  at: number;
  doneAt?: number;
  place?: CallPlace;
  /** How often it was started, since closing the page stops it */
  tries: number;
}

export interface PaperCall {
  id: string;
  paperId: string;
  startedAt: number;
  endedAt?: number;
  updatedAt: number;
  /** Written by the model when the call ends, as Markdown */
  summary: string;
  turns: CallTurn[];
  findings: CallFinding[];
  /** The edition of the paper's text that the places are in. Missing in the first. */
  edition?: number;
}
