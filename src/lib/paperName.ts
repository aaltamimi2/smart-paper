import type { PaperDocument } from '../types/paper';

type Source = Pick<PaperDocument, 'title' | 'sourceType' | 'sourceRef'>;

const PMC_ID = /^PMC\d+$/i;
const LINK = /^https?:\/\//i;
const WORD_ENDING = /\.do[ct][xm]?$/i;

/** Lower-case words joined by hyphens, cut after a whole word where there is one */
export function slug(text: string, fallback: string, longest = 60): string {
  const words = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (words.length <= longest) return words || fallback;
  return words.slice(0, longest + 1).replace(/-[^-]*$/, '').slice(0, longest);
}

/** What a paper's files are called, without an ending */
export const paperSlug = (title: string) => slug(title, 'paper', 100);

/**
 * What a paper came from: its number at arXiv or PubMed Central, its address on the web, or else a file named after its title.
 * The name that an uploaded file had, such as main.pdf, says nothing about the paper.
 */
export function sourceRefOf({ title, sourceType, sourceRef }: Source): string {
  if (sourceType === 'arxiv' || PMC_ID.test(sourceRef) || LINK.test(sourceRef)) return sourceRef;
  return `${paperSlug(title)}${sourceRef.match(WORD_ENDING)?.[0].toLowerCase() ?? '.pdf'}`;
}

/** The line above a paper's title. An uploaded file is only called what it is. */
export function sourceLine({ sourceType, sourceRef }: Source): string {
  if (sourceType === 'arxiv') return `arXiv ${sourceRef}`;
  if (PMC_ID.test(sourceRef)) return sourceRef;
  if (LINK.test(sourceRef)) return new URL(sourceRef).hostname.replace(/^www\./, '');
  return WORD_ENDING.test(sourceRef) ? 'Word document' : 'PDF';
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const wordsIn = (text: string) => text.match(/\p{L}{2,}/gu)?.length ?? 0;

/** Programs fill in the title of a PDF too, often with a file's name or a manuscript number */
const isTitle = (text: string) => wordsIn(text) >= 3 && !/^(?:microsoft word|untitled|doi\b)|\.(?:docx?|pdf|tex|dvi|indd|qxd)\b/i.test(text);

/** A title for a PDF whose first page shows none: the one written into the file, or else how its text begins. */
export function titleWithoutHeading(written: unknown, texts: string[]): string {
  const own = typeof written === 'string' ? oneLine(written) : '';
  if (isTitle(own)) return own;
  const opening = oneLine(texts.find((t) => wordsIn(t) >= 4) ?? texts.find((t) => t.trim()) ?? '');
  const words = opening.split(' ');
  return words.length > 12 ? `${words.slice(0, 12).join(' ').replace(/[,;:.]$/, '')}…` : opening;
}
