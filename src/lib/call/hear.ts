import type { PaperDocument } from '../../types/paper';
import { splitWords } from '../playback/speechChunks.ts';

/** Turns recorded speech into text. `headers` carry the reader's keys. */
export async function transcribe(wav: Blob, keyterms: string[], headers: Record<string, string>): Promise<string> {
  const form = new FormData();
  form.set('audio', wav, 'speech.wav');
  form.set('keyterms', keyterms.join('\n'));
  const response = await fetch('/api/call/listen', { method: 'POST', headers, body: form });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'What you said could not be understood. Check your connection.');
  return String(data.text ?? '').trim();
}

const MAX_TERMS = 60;
/** Names with capitals inside, digits or hyphens: ReLU, GPT-4, coarse-grained, NaCl */
const UNUSUAL = /^(?=.*\p{L})(?:.*\p{Ll}\p{Lu}.*|\p{Lu}{2,}s?|.*\d.*|\p{L}{3,}(?:-\p{L}{3,})+)$/u;

/** The paper's own words that a listener would misspell, the most frequent first */
export function keytermsOf(paper: PaperDocument): string[] {
  const counts = new Map<string, number>();
  for (const segment of paper.segments) {
    if (segment.type !== 'prose' && segment.type !== 'heading') continue;
    for (const raw of splitWords(segment.displayText)) {
      const word = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (word.length < 3 || word.length > 30 || !UNUSUAL.test(word) || /[$\\{}_^]/.test(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  const frequent = [...counts].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
  return [...new Set([...(paper.pronunciationGlossary ?? []).map((g) => g.term), ...frequent.map(([w]) => w)])].slice(0, MAX_TERMS);
}

const bare = (text: string) => splitWords(text).map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
const ECHO_SHARE = 0.75;

/**
 * Whether the microphone picked up our own voice. `said` is what the speakers had just been saying.
 * Speech recognition mishears a word here and there, so most of the words in the same order are enough.
 */
export function isEcho(heard: string, said: string): boolean {
  const a = bare(heard);
  const b = bare(said);
  if (a.length < 3 || b.length < 3) return a.length > 0 && a.length < 3 && b.length > 0 && b.slice(-6).join(' ').includes(a.join(' ')) && a.join('').length > 5;
  // Longest run of words in common, in order
  let row = new Array<number>(b.length + 1).fill(0);
  for (const word of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next[j] = word === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    row = next;
  }
  return row[b.length] / a.length >= ECHO_SHARE;
}
