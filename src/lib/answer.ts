import type { ExchangeSource } from '../types/paper';

/** A stretch of an answer: words (with `$math$`), bold words, or the sources that back what comes before */
export type AnswerPart = { kind: 'text' | 'bold'; text: string } | { kind: 'cite'; sources: CitedSource[] };
export type AnswerBlock = { kind: 'paragraph'; parts: AnswerPart[] } | { kind: 'list'; ordered: boolean; items: AnswerPart[][] };

export interface CitedSource extends ExchangeSource {
  /** Counts from 1 in the order the answer cites them */
  number: number;
}

/** Models put mathematics between several kinds of marks. The page knows one. */
const evenMath = (text: string) =>
  text.replace(/\\\(\s*([\s\S]+?)\s*\\\)|\\\[\s*([\s\S]+?)\s*\\\]|\$\$\s*([\s\S]+?)\s*\$\$/g, (_, a, b, c) => `$${a ?? b ?? c}$`);

const PIECES = /(\$(?!\s)(?:\\.|[^$\\\n])+?\$)|\*\*(.+?)\*\*|\s*\[(S\d+(?:\s*[,;]\s*S\d+)*)\]/g;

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
      else {
        const found = m[3].split(/\s*[,;]\s*/).flatMap(cite);
        if (found.length) parts.push({ kind: 'cite', sources: found });
      }
    }
    add(line.slice(from));
    return parts;
  };

  const blocks: AnswerBlock[] = [];
  for (const raw of evenMath(answer).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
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
