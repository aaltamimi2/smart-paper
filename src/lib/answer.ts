import type { ExchangeSource, PaperDocument } from '../types/paper';

/** A stretch of an answer: words (with `$math$`), bold words, code, or the sources that back what comes before */
export type AnswerPart = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'cite'; sources: CitedSource[] };
export type AnswerBlock =
  | { kind: 'paragraph'; parts: AnswerPart[] }
  | { kind: 'list'; ordered: boolean; items: AnswerPart[][] }
  | { kind: 'table'; head: AnswerPart[][]; rows: AnswerPart[][][] };

export interface CitedSource extends ExchangeSource {
  /** Counts from 1 in the order the answer cites them */
  number: number;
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
  const text = answer.replace(/\s*\[(S\d+(?:\s*[,;]\s*S\d+)*)\]/g, (_, keys: string) => {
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
