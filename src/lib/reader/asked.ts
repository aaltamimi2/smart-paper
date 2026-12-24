import type { Exchange, NoteSpot, PaperSegment } from '../../types/paper';
import { readQuestion, withQuote } from '../question.ts';
import { placeOfWords } from './notes.ts';

/** What questions are about: a passage, or certain words that begin in it */
export interface AskedTopic {
  segmentIndex: number;
  text?: string;
}

/** The questions about one place, in the order they were asked */
export interface AskedThread {
  id: string;
  topic: AskedTopic;
  /** The words they are about, when these can be found in the passage */
  words: { from: NoteSpot; to: NoteSpot } | null;
  exchanges: Exchange[];
}

/** The same for a topic and for the questions about it. A long quote is shortened when it is asked about. */
export function topicKey({ segmentIndex, text }: AskedTopic): string {
  return `${segmentIndex} ${text ? readQuestion(withQuote(text, '?')).quote : ''}`;
}

export const topicOf = ({ question, segmentIndex = 0 }: Pick<Exchange, 'question' | 'segmentIndex'>): AskedTopic => {
  const { quote } = readQuestion(question);
  return { segmentIndex, ...(quote ? { text: quote } : {}) };
};

/** In a call, a thought that is saved as a note is answered with this alone. The note itself stands on the page. */
const ONLY_NOTED = /^\s*noted\.?\s*$/i;

/** Questions and answers by the place they are about. */
export function threadsAsked(exchanges: Exchange[], segments: PaperSegment[]): AskedThread[] {
  const threads = new Map<string, AskedThread>();
  for (const exchange of exchanges) {
    if (!exchange.answer.trim() || ONLY_NOTED.test(exchange.answer)) continue;
    const topic = topicOf(exchange);
    if (!segments[topic.segmentIndex]) continue;
    const key = topicKey(topic);
    const thread = threads.get(key);
    if (thread) thread.exchanges.push(exchange);
    else threads.set(key, { id: exchange.id, topic, words: wordsOf(topic, segments), exchanges: [exchange] });
  }
  return [...threads.values()];
}

/** Where the words of a topic stand */
export const wordsOf = ({ segmentIndex, text }: AskedTopic, segments: PaperSegment[]) =>
  text && segments[segmentIndex] ? placeOfWords(segments, segmentIndex, readQuestion(withQuote(text, '?')).quote ?? '') : null;
