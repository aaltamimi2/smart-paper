import type { ExchangeSource, PaperDocument } from '../types/paper';

/** A stretch of an answer: words (with `$math$`), bold words, code, or the sources that back what comes before */
export type AnswerPart = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'cite'; sources: CitedSource[] };
export type AnswerBlock =
  | { kind: 'paragraph'; parts: AnswerPart[] }
  | { kind: 'list'; ordered: boolean; items: AnswerPart[][] }
  | { kind: 'table'; head: AnswerPart[][]; rows: AnswerPart[][][] }
  | ({ kind: 'picture' } & AnswerPicture);

/** A figure of the paper, by the number of its passage, or a molecule, by its number in ChEBI or PubChem */
export type AnswerPicture = { of: 'figure'; name: string; at: number } | { of: 'structure'; name: string; ref: string };

export interface CitedSource extends ExchangeSource {
  /** Counts from 1 in the order the answer cites them */
  number: number;
}

const PICTURE = /!\[([^\]\n]*)\]\((?:figure:(\d+)|structure:((?:CHEBI|CID):\d+))\)/g;

function pictureOf([, name, at, ref]: RegExpMatchArray): AnswerPicture {
  return ref ? { of: 'structure', name, ref } : { of: 'figure', name, at: Number(at) };
}

/** Where a molecule stands in its database, for a chemist to check it */
export function structureLink(ref: string): { database: string; number: string; url: string } {
  const [database, number] = ref.split(':');
  return database === 'CHEBI'
    ? { database: 'ChEBI', number, url: `https://www.ebi.ac.uk/chebi/${ref}` }
    : { database: 'PubChem', number, url: `https://pubchem.ncbi.nlm.nih.gov/compound/${number}` };
}

/** An answer for places that show no pictures: each is named, a molecule with a link in the form that `link` gives it. */
export const withoutPictures = (answer: string, link = (words: string, _url: string) => words): string =>
  answer.replace(PICTURE, (...match) => {
    const picture = pictureOf(match as unknown as RegExpMatchArray);
    return picture.of === 'figure' ? `(${picture.name})` : link(`Structure of ${picture.name}`, structureLink(picture.ref).url);
  });

/** An answer's words, and its pictures by themselves */
export function splitPictures(answer: string): { words: string; pictures: string } {
  return { words: answer.replace(PICTURE, '').trim(), pictures: (answer.match(PICTURE) ?? []).join('\n') };
}

/** Models put mathematics between several kinds of marks. The page knows one. */
const evenMath = (text: string) =>
  text.replace(/\\\(\s*([\s\S]+?)\s*\\\)|\\\[\s*([\s\S]+?)\s*\\\]|\$\$\s*([\s\S]+?)\s*\$\$/g, (_, a, b, c) => `$${a ?? b ?? c}$`);

const PIECES = /(\$(?!\s)(?:\\.|[^$\\\n])+?\$)|\*\*(.+?)\*\*|\s*\[(S\d+(?:\s*[,;]\s*S\d+)*)\]|`([^`\n]+)`/g;

/** The line under a table's head: |---|:--:| */
const TABLE_RULE = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
/** A cell runs up to the next bar that is not part of a formula or of code */
const CELL = /((?:\$(?!\s)(?:\\.|[^$\\\n])+?\$|`[^`\n]*`|\\.|[^|])*)(?:\||$)/g;

function cellsOf(row: string): string[] {
  const inside = row.replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const cells: string[] = [];
  for (const m of inside.matchAll(CELL)) {
    // The last match is the empty one at the end of the line
    if (m.index === inside.length && cells.length) break;
    cells.push(m[1].replace(/\\\|/g, '|').trim());
  }
  return cells;
}

/** Splits a model's answer into what the page can show, with its sources numbered as they come. */
export function readAnswer(answer: string, sources: ExchangeSource[] = []): { blocks: AnswerBlock[]; cited: CitedSource[] } {
  const cited: CitedSource[] = [];
  const cite = (key: string): CitedSource[] => {
    const known = cited.find((s) => s.key === key);
    if (known) return [known];
    const source = sources.find((s) => s.key === key);
    if (!source) return [];
    cited.push({ ...source, number: cited.length + 1 });
    return [cited[cited.length - 1]];
  };

  const partsOf = (line: string): AnswerPart[] => {
    const parts: AnswerPart[] = [];
    const add = (text: string) => {
      const last = parts[parts.length - 1];
      if (!text) return;
      if (last?.kind === 'text') last.text += text;
      else parts.push({ kind: 'text', text });
    };
    let from = 0;
    for (const m of line.matchAll(PIECES)) {
      add(line.slice(from, m.index));
      from = m.index + m[0].length;
      if (m[1]) add(m[1]);
      else if (m[2]) parts.push({ kind: 'bold', text: m[2] });
      else if (m[4]) parts.push({ kind: 'code', text: m[4] });
      else {
        const found = m[3].split(/\s*[,;]\s*/).flatMap(cite);
        if (found.length) parts.push({ kind: 'cite', sources: found });
      }
    }
    add(line.slice(from));
    return parts;
  };

  const blocks: AnswerBlock[] = [];
  const lines = evenMath(answer)
    .split('\n')
    .map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const pictures = [...line.matchAll(PICTURE)].map(pictureOf);
    if (pictures.length) {
      blocks.push(...pictures.map((p) => ({ kind: 'picture' as const, ...p })));
      continue;
    }
    if (line.includes('|') && lines[i + 1]?.includes('|') && TABLE_RULE.test(lines[i + 1])) {
      const head = cellsOf(line).map(partsOf);
      const rows: AnswerPart[][][] = [];
      for (i += 2; lines[i]?.includes('|'); i++) {
        const cells = cellsOf(lines[i]).map(partsOf);
        rows.push(head.map((_, c) => cells[c] ?? []));
      }
      i--;
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const item = /^(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      const ordered = item[1] !== undefined;
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(partsOf(item[2]));
      else blocks.push({ kind: 'list', ordered, items: [partsOf(item[2])] });
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    blocks.push({ kind: 'paragraph', parts: heading ? [{ kind: 'bold', text: heading[1].replace(/\*\*/g, '') }] : partsOf(line) });
  }
  return { blocks, cited };
}

/** An answer to paste elsewhere: its formulas as TeX, its sources numbered as on the page and listed with their links. */
export function answerAsText(answer: string, sources: ExchangeSource[] = [], papers: Pick<PaperDocument, 'id' | 'sourceType' | 'sourceRef'>[] = []): string {
  const { cited } = readAnswer(answer, sources);
  const numberOf = (key: string) => cited.find((s) => s.key === key)?.number;
  const text = withoutPictures(answer, (words, url) => `${words}: ${url}`).replace(/\s*\[(S\d+(?:\s*[,;]\s*S\d+)*)\]/g, (_, keys: string) => {
    const numbers = keys.split(/\s*[,;]\s*/).flatMap((key) => numberOf(key) ?? []);
    return numbers.length ? ` [${numbers.join(', ')}]` : '';
  });
  const list = cited.map((s) => {
    const paper = papers.find((p) => p.id === s.paperId);
    const link = s.url ?? (paper?.sourceType === 'arxiv' ? `https://arxiv.org/abs/${paper.sourceRef}` : '');
    return [`[${s.number}] ${s.title}`, s.label.replace(/\.$/, ''), link].filter(Boolean).join(', ');
  });
  return [text.trim(), ...(list.length ? [`Sources:\n${list.join('\n')}`] : [])].join('\n\n');
}
