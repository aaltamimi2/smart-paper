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
 * piece at a time because some cut off long text after about 15 seconds, and because pausing can
 * then resume at the current sentence.
 */
export function chunkForSpeech(text: string, fromWord = 0): SpeechChunk[] {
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

/** Start of the sentence containing `word`, so resumed speech begins somewhere that makes sense. */
export function sentenceStart(text: string, word: number): number {
  let start = 0;
  for (const c of chunkForSpeech(text)) {
    if (c.firstWord <= word) start = c.firstWord;
  }
  return start;
}
