import type { WordTiming } from '../../types/paper';

export interface SpeechChunk {
  text: string;
  /** Index of the chunk's first word in the passage */
  firstWord: number;
  wordCount: number;
}

export function splitWords(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

const MAX_CHUNK_CHARS = 220;

/**
 * Splits a passage into sentence-sized pieces, starting at `fromWord`. Browser voices are spoken one
 * piece at a time because some cut off long text after about 15 seconds.
 */
export function chunkForSpeech(text: string, fromWord: number): SpeechChunk[] {
  const words = splitWords(text);
  const chunks: SpeechChunk[] = [];
  let first = Math.min(Math.max(0, fromWord), words.length);
  let current: string[] = [];
  let chars = 0;
  const flush = () => {
    if (current.length === 0) return;
    chunks.push({ text: current.join(' '), firstWord: first, wordCount: current.length });
    first += current.length;
    current = [];
    chars = 0;
  };
  for (const word of words.slice(first)) {
    current.push(word);
    chars += word.length + 1;
    const sentenceEnd = /[.!?]["')\]”’]*$/.test(word) && chars > 40;
    const clauseEnd = /[,;:]$/.test(word) && chars > MAX_CHUNK_CHARS * 0.7;
    if (sentenceEnd || clauseEnd || chars > MAX_CHUNK_CHARS) flush();
  }
  flush();
  return chunks;
}

/** The word that the character at `charIndex` belongs to. Voices also report places inside a word. */
export function wordAt(text: string, charIndex: number): number {
  const before = text.slice(0, charIndex);
  const words = splitWords(before).length;
  return /\S$/.test(before) ? words - 1 : words;
}

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** How far ahead to look for the next word that both lists have */
const LOOK_AHEAD = 24;

/**
 * Gives every word of the passage its time. Studio voices time the words they say, and those can be
 * more or fewer than the words in the passage: "1,024" may come back as "one thousand twenty four".
 */
export function fitTimings(text: string, timings: WordTiming[] | undefined): WordTiming[] {
  const words = splitWords(text);
  if (!timings?.length || timings.length === words.length) return timings ?? [];
  const said = timings.map((t) => bare(t.word));
  const fitted: WordTiming[] = [];
  let from = 0;
  while (fitted.length < words.length) {
    const first = fitted.length;
    // The nearest pair of equal words, counting how much is passed over in both lists
    let pair: [number, number] = [words.length, timings.length];
    search: for (let skip = 0; skip <= LOOK_AHEAD * 2; skip++) {
      for (let w = Math.max(0, skip - LOOK_AHEAD); w <= Math.min(skip, LOOK_AHEAD); w++) {
        const word = bare(words[first + w] ?? '');
        if (word && word === said[from + skip - w]) {
          pair = [first + w, from + skip - w];
          break search;
        }
      }
    }
    const [w1, t1] = pair;
    // Words without a match share the time between the matches on either side
    const startMs = timings[from]?.startMs ?? timings[timings.length - 1].endMs;
    const endMs = t1 > from ? timings[t1 - 1].endMs : (timings[t1]?.startMs ?? startMs);
    const step = Math.max(0, endMs - startMs) / Math.max(1, w1 - first);
    for (let w = first; w < w1; w++) {
      fitted.push({ word: words[w], startMs: startMs + (w - first) * step, endMs: startMs + (w - first + 1) * step });
    }
    if (w1 < words.length) fitted.push({ ...timings[t1], word: words[w1] });
    from = t1 + 1;
  }
  return fitted;
}
