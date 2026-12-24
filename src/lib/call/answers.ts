import type { ExchangeSource, PaperDocument } from '../../types/paper';
import { isQuoted, passageLabel, passageText, sourceOf } from './passages.ts';
import { SOURCES_MARK } from './prompts.ts';

const MARK = new RegExp(`\\s*${SOURCES_MARK}[\\s\\S]*$`);

/** The words to say, without the line of sources and without marks that a voice would read out */
export function spokenPart(answer: string): string {
  return answer.replace(MARK, '').replace(/[*_`#]+/g, '').replace(/\$([^$\n]+)\$/g, '$1');
}

/** The passages a spoken answer names. A quote that isn't in its passage is left out, with its source. */
export function sourcesIn(answer: string, paper: PaperDocument): ExchangeSource[] {
  const line = MARK.exec(answer)?.[0] ?? '';
  const sources: ExchangeSource[] = [];
  for (const [, number, quote] of line.matchAll(/\[?(\d+)\]?\s*["“]([^"”]+)["”]/g)) {
    const at = Number(number);
    const segment = paper.segments[at];
    if (!segment || !isQuoted(quote, `${passageText(segment)} ${segment.spokenText}`)) continue;
    sources.push(sourceOf({ text: passageText(segment), label: passageLabel(segment), paperId: paper.id, title: paper.title, at }, `S${sources.length + 1}`, quote));
  }
  return sources;
}

export type Command = 'pause' | 'continue';

const COMMANDS: [Command, RegExp][] = [
  ['pause', /^(?:please )?(?:stop|pause|hold on|wait)(?: (?:reading|there|it|please|a (?:second|moment|minute)))?$/],
  ['continue', /^(?:okay |ok |please )?(?:continue|resume|go on|carry on|keep (?:reading|going)|play)(?: (?:reading|please))?$/],
];

/** Short orders that need no thinking about */
export function commandIn(text: string): Command | null {
  const plain = text.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return COMMANDS.find(([, pattern]) => pattern.test(plain))?.[0] ?? null;
}
