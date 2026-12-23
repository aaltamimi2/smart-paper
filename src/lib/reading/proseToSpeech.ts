import { texToSpeech } from './texToSpeech.ts';
import { typedMathToSpeech } from './typedMath.ts';

const GREEK: Record<string, string> = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', θ: 'theta', λ: 'lambda', μ: 'mu', π: 'pi', σ: 'sigma', τ: 'tau', φ: 'phi', χ: 'chi', ω: 'omega', Δ: 'delta', Σ: 'sigma', Ω: 'omega' };

const LABELS: [RegExp, string][] = [
  [/\bFigs?\.?\s*(?=\d)|\bFigures?\s*\.\s*(?=\d)/g, 'Figure '],
  [/\b(?:Eqn?s?\.?|Equations?)\s*(?=\(?\d)/g, 'Equation '],
  [/\bSecs?\.\s*(?=\d)/g, 'Section '],
  [/\bTabs?\.\s*(?=\d)/g, 'Table '],
  [/\bAlgs?\.\s*(?=\d)/g, 'Algorithm '],
  [/§\s*(?=[\dA-Z])/g, 'Section '],
];

const LINK = /https?:\/\/\S+[^\s.,;:)]/g;
const YEAR = '(?:1[89]|20)\\d\\d[a-z]?';

/**
 * How the authors' sentence sounds when read aloud. The words stay theirs. Only what the eye
 * skips changes: citation marks fall silent, abbreviations are said in full, and mathematics is
 * put into words.
 */
export function proseToSpeech(text: string): string {
  const formulas: string[] = [];
  let out = text.replace(/\$([^$]+)\$/g, (_m, tex: string) => {
    formulas.push(texToSpeech(tex));
    return `\uE000${formulas.length - 1}\uE001`;
  });
  out = typedMathToSpeech(out.replace(LINK, 'the linked address'));

  // "as in [7]" needs its object; everywhere else a citation mark is silent
  const numbers = '\\[\\s*[1-9]\\d{0,3}[a-z]?(?:\\s*[,;–-]\\s*[1-9]\\d{0,3}[a-z]?)*\\s*\\]';
  out = out
    .replace(new RegExp(`\\b(in|by|of|from|see|to|with|following|and|or|than|on|like|per)\\s+(${numbers})(?=\\s*(?:[.,;:)]|$|\\p{L}))`, 'giu'), (_m, word: string, cite: string) => {
      const list = cite.slice(1, -1).split(/\s*[,;]\s*/).map((n) => n.replace(/[–-]/, ' to ').trim());
      return `${word} ${list.length > 1 || / to /.test(list[0]) ? 'references' : 'reference'} ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]}`;
    })
    .replace(new RegExp(`\\s*${numbers}`, 'g'), '')
    // Keys such as [RNSS18, DCLT18]
    .replace(/\s*\[[A-Z][A-Za-z+]{1,7}\d\d[a-z]?(?:\s*[,;]\s*[A-Z][A-Za-z+]{1,7}\d\d[a-z]?)*\]/g, '')
    // (Vaswani et al., 2017; Devlin et al., 2018)
    .replace(new RegExp(`\\s*[([](?:(?:see|e\\.g\\.,?|cf\\.)\\s+)?[^()[\\]]*?\\p{Lu}[^()[\\]]*?,?\\s${YEAR}(?:\\s*[,;]\\s*(?:[^()[\\]]*?\\s)?${YEAR})*[)\\]]`, 'gu'), (m) => (/\p{L}{3,}/u.test(m) && !/\b(?:in|since|from|during|until|published|released)\b/.test(m) ? '' : m))
    .replace(new RegExp(`\\s*\\(${YEAR}\\)(?=\\s*(?:[.,;:]|\\p{L}))`, 'gu'), (m, at: number, all: string) => (/\bal\.$|\p{Lu}\p{Ll}+$/u.test(all.slice(0, at)) ? '' : m))
    // Raised footnote marks
    .replace(/(?<=[\p{L}.,;:)”"])\^[\d∗*†‡§¶,\s]+/gu, ' ');

  out = out
    .replace(/\bet\s+al\.?,?/gi, 'and colleagues')
    .replace(/\be\.\s?g\.,?/gi, 'for example,')
    .replace(/\bi\.\s?e\.,?/gi, 'that is,')
    .replace(/\bw\.r\.t\.?/gi, 'with respect to')
    .replace(/\bs\.t\./g, 'such that')
    .replace(/\bvs\.?(?=\s)/g, 'versus')
    .replace(/\bcf\./gi, 'compare')
    .replace(/\bresp\./g, 'respectively')
    .replace(/\bapprox\./g, 'approximately')
    .replace(/\bi\.i\.d\.?/g, 'i i d');
  for (const [from, to] of LABELS) out = out.replace(from, to);
  out = out
    .replace(/\b(Equation|Equations|and|or)\s*\((\d+(?:\.\d+)*[a-z]?)\)/g, '$1 $2')
    .replace(/(\d)\s*[–−-]\s*(?=\d)(?!\d+-)/g, '$1 to ')
    .replace(/(\d)\s*×\s*(?=\d|\uE000)/g, '$1 by ')
    .replace(/(\d)\s*×/g, '$1 times')
    .replace(/±/g, ' plus or minus ')
    .replace(/≈|∼|(?<=\s)~(?=\d)/g, ' about ')
    .replace(/≥/g, ' at least ')
    .replace(/≤/g, ' at most ')
    .replace(/→/g, ' to ')
    .replace(/°C/g, ' degrees Celsius')
    .replace(/(\d)\s*%/g, '$1 percent')
    .replace(/＄\s?([\d.,]*\d)(\s?(?:million|billion|trillion))?/g, '$1$2 dollars')
    .replace(/\s&\s/g, ' and ')
    .replace(/[•◦▪●■]\s*/g, '')
    .replace(/[α-ωΔΣΩ]/g, (c) => ` ${GREEK[c] ?? c} `)
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/_/g, ' ')
    .replace(/[*∗†‡^|\\{}]/g, ' ');

  out = out.replace(/\s*\uE000(\d+)\uE001(?:-(?=\p{L}))?/gu, (_m, i: string) => ` ${formulas[Number(i)]} `);
  return out
    .replace(/([([“])\s+/g, '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([.,;:!?)\]”])/g, '$1')
    .replace(/,\s*(?=[,.;:])/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
