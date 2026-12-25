import { sayAtoms } from './elements.ts';
import { sayMarks } from './marks.ts';
import { sayRanges } from './ranges.ts';
import { sayLeftSigns, saySigns } from './signs.ts';
import { joinSplitFormulas } from './splitMath.ts';
import { texToSpeech } from './texToSpeech.ts';
import { GREEK, typedMathToSpeech } from './typedMath.ts';
import { markUnits, sayUnits } from './units.ts';

const LABELS: [RegExp, string][] = [
  [/\bFigs?\.?\s*(?=\d)|\bFigures?\s*\.\s*(?=\d)/g, 'Figure '],
  [/\b(?:Eqn?s?\.?|Equations?)\s*(?=\(?\d)/g, 'Equation '],
  [/\bSecs?\.\s*(?=\d)/g, 'Section '],
  [/\bTabs?\.\s*(?=\d)/g, 'Table '],
  [/\bAlgs?\.\s*(?=\d)/g, 'Algorithm '],
  [/§\s*(?=[\dA-Z])/g, 'Section '],
];

/** Formulas that end where a sign or a unit still needs its neighbour: "$z\sim$1", "$37^{\circ}$C", "$10^{-7}$–$10^{-5}$". */
function joinFormulas(text: string): string {
  return text
    // "$x\sim$ $\mathcal{D}$" is one formula
    .replace(/(\\sim|∼)\s*\$\s*\$/g, '$1 ')
    .replace(/((?:\S+\s)?)\$([^$]*[^$\s])\s*(?:\\sim|∼)\s*\$\s?(?=(\S*))/g, (_m, before: string, left: string, name: string) => {
      const verb = /^(?:Unif|Bern|Norm|Gauss|Cat|Dir|Pois|Beta|Gamma|Lap|Exp|[NU]\()/.test(name) ? 'drawn from' : 'about';
      return `${before}$${left}$ ${/^(?:between|at|from|to|of|with|by|for|a|an|the)\s$/i.test(before) ? '' : 'is '}${verb} `;
    })
    .replace(/\\text\{(\d+)\}(?=\s*\^\s*\{?\s*\\circ)/g, '$1')
    .replace(/\$([^$]*\d)\s*\^\s*(?:\{\s*\\circ\s*\}|\\circ)\s*\$\s?([CF])(?![\p{L}\d])/gu, (_m, n: string, scale: string) => `$${n}$ degrees ${SCALES[scale]}`)
    .replace(/(\d)\s?\$\s*(?:\{\})?\s*\^\s*(?:\{\s*\\circ\s*\}|\\circ)\s*\$\s?([CF])?(?![\p{L}\d])/gu, (_m, n: string, scale?: string) => `${n} degrees${scale ? ` ${SCALES[scale]}` : ''}`)
    .replace(/(\d(?:\s*\\%)?|\^\{[-−]?\d+\})\s*\$\s*[–−-]\s*\$(?=[\d.])/g, '$1$ to $')
    .replace(/\s?[⊙☉]/g, (sign, at: number, all: string) => (/(?:^|[^\p{L}])[MRL]_?$/u.test(all.slice(0, at)) ? '☉' : sign))
    .replace(/([\d⁰¹²³⁴-⁹]|\$)\s?([MRL])_?☉/g, (_m, n: string, unit: string) => `${n} solar ${{ M: 'masses', R: 'radii', L: 'luminosities' }[unit]}`);
}
const SCALES: Record<string, string> = { C: 'Celsius', F: 'Fahrenheit' };

const LINK = /https?:\/\/\S+[^\s.,;:)]/g;
const YEAR = '(?:1[89]|20)\\d\\d[a-z]?';

/** Whether the raised number after a bracket is a power: "(Δx)^2", "(x + y)^2", "= (0.34 nm)^3", but not "(PBS)^3" */
function isPower(mark: string, before: string, after: string): boolean {
  if (!/^\^[2-4]$/.test(mark) || /^\d/.test(after)) return false;
  // "0.81^2 = 0.65", "a + bN^3" and "bp^2/D"
  if (/\d\.\d+$/.test(before)) return /^\s?=/.test(after);
  if (/(?<!\p{L})(?!in|of|on|by|to|is|at|as|or|an)\p{L}{2}$/u.test(before)) return /(?:[=+/·×]\s?|\uE001\s|\s[−-]\s)\p{L}{2}$/u.test(before) || /^\s?\/\s?\p{L}(?!\p{L})/u.test(after);
  // "x(t)^2", also behind a formula
  if (/[\p{L}\uE001]\(\p{L}\)$/u.test(before) && !/\p{L}{3}\(\p{L}\)$/u.test(before)) return true;
  const bracket = before.match(/(^|.)\s?\(([^()]+)\)$/u);
  if (!bracket) return false;
  const [, lead, inside] = bracket;
  const term = '(?:\\d+(?:\\.\\d+)?|[Δ∆δ]?\\s?\\p{L}(?:_?[\\p{L}\\d₀-₉]{1,3})?)';
  if (/^[Δ∆δ]\s?\p{L}/u.test(inside) && !/\p{L}{4}/u.test(inside)) return true;
  if (new RegExp(`^${term}(?:\\s?[+−]\\s?${term})+$`, 'u').test(inside)) return true;
  return /^[\d.]+\s?\p{L}{1,2}[\p{Ll}\s]*$/u.test(inside) && (/[=×·≈/∼~]/.test(lead) || /^\s?[=×·/]/.test(after));
}

/** "(⇐) Conversely, suppose": the mark says which half of a proof begins, and the sentence after it stands by itself */
const PROOF_ARROW = '\\s*(?:\\\\(?:Left|Right|Longleft|Longright)arrow|[⇐⇒])\\s*';
const PROOF_MARK = new RegExp(`(?:(^\\s*)\\$?${PROOF_ARROW}\\$?|(^\\s*|[.:;]\\s+)(?:\\$\\(${PROOF_ARROW}\\)\\$|\\(\\$?${PROOF_ARROW}\\$?\\))):?\\s+(?=\\p{Lu})`, 'gu');

/**
 * How the authors' sentence sounds when read aloud. The words stay theirs. Only what the eye
 * skips changes: citation marks fall silent, abbreviations are said in full, and mathematics is
 * put into words.
 */
export function proseToSpeech(written: string): string {
  const text = written.replace(PROOF_MARK, '$1$2');
  const formulas: string[] = [];
  const vectors = /\b(?:dot|inner|scalar)[- ]products?\b/i.test(text);
  let out = markUnits(sayAtoms(joinSplitFormulas(joinFormulas(sayMarks(sayRanges(saySigns(text))))))).replace(/\$([^$]+)\$/g, (_m, tex: string, at: number) => {
    // Where the authors speak of a dot product, "q · k" is "q dot k"
    const said = texToSpeech(/^H_\{?2\}?O$/.test(tex) ? '\\text{H2O}' : vectors ? tex.replace(/(?<![\\\w}])([a-z])\s*\\cdot\s*(?=[a-z](?![\w^({]))/g, '$1\\text{ dot }') : tex);
    // "with kernel width k less than n", but "if k is less than n"
    const clause = /(?:^|[.,;:]|\b(?:if|when|whenever|where|while|that|since|because|and|or|as|then|so|provided|suppose|assume|unless))\s*$/i.test(text.slice(0, at));
    formulas.push(clause ? said : said.replace(/^([\p{L}\d]+(?: sub [\p{L}\d]+)?) is (?=(?:less than|greater than|about|drawn from) )/u, '$1 '));
    return `\uE000${formulas.length - 1}\uE001`;
  });
  out = sayUnits(out.replace(LINK, 'the linked address'))
    // Raised citation and footnote marks: "skin.^12,13", "2.0^49", a table's "^a". "x^2", "2^10" and "(Δx)^2" are powers.
    .replace(/(?<=\p{L}{2}|°[CF]|[.,;:)”"’%\]\uE001]|\d\.\d+|\b(?:19|20)\d\d)\^(?:\d+(?:\s?[,−–-]\s?\d+)*|[∗*†‡§¶]+|[a-f](?!\p{L}))|(?<=\d)\^\d+(?:[,−–-]\d+)+/gu, (mark, at: number, all: string) => {
      if (!isPower(mark, all.slice(0, at), all.slice(at + mark.length))) return ' ';
      return /\p{L}{2}$/u.test(all.slice(0, at)) ? { '2': ' squared ', '3': ' cubed ' }[mark[1]] ?? ` to the ${mark[1]} ` : mark;
    });
  // "Figure 5a−c" is a range, "lipid−water" a compound, and "x − y" is left to the mathematics
  out = out
    .replace(/(\d[a-z])[−–-](?=[a-z]\b)/g, '$1 to ')
    .replace(/(\p{L}{2})−(?=\p{L}{2})/gu, '$1-')
    .replace(/\bmol\s?%/g, 'mole percent');
  out = typedMathToSpeech(out);

  // "as in [7]" needs its object; everywhere else a citation mark is silent
  const numbers = '\\[\\s*[1-9]\\d{0,3}[a-z]?(?:\\s*[,;–-]\\s*[1-9]\\d{0,3}[a-z]?)*\\s*\\]';
  out = out
    .replace(new RegExp(`\\b(in|by|of|from|see|to|with|following|and|or|than|on|like|per|such as)\\s+(${numbers})(?=\\s*(?:[.,;:)]|$|\\p{L}))`, 'giu'), (_m, word: string, cite: string) => {
      const list = cite.slice(1, -1).split(/\s*[,;]\s*/).map((n) => n.replace(/[–-]/, ' to ').trim());
      return `${word} ${list.length > 1 || / to /.test(list[0]) ? 'references' : 'reference'} ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]}`;
    })
    .replace(new RegExp(`\\s*${numbers}`, 'g'), '')
    // Keys such as [RNSS18, DCLT18]
    .replace(/\s*\[[A-Z][A-Za-z+]{1,7}\d\d[a-z]?(?:\s*[,;]\s*[A-Z][A-Za-z+]{1,7}\d\d[a-z]?)*\]/g, '')
    // (Vaswani et al., 2017; Devlin et al., 2018)
    .replace(new RegExp(`\\s*[([](?:(?:see|e\\.g\\.,?|cf\\.)\\s+)?[^()[\\]]*?\\p{Lu}[^()[\\]]*?,?\\s${YEAR}(?:\\s*[,;]\\s*(?:[^()[\\]]*?\\s)?${YEAR})*[)\\]]`, 'gu'), (m) => {
      if (!/\p{L}{3,}/u.test(m) || /\b(?:in|since|from|during|until|published|released)\b/.test(m)) return m;
      // "(R = 0.2; Heerklotz & Seelig, 2001)" keeps its value
      const kept = m.trim().slice(1, -1).split(/\s*;\s*/).filter((part) => /[=\uE000]/.test(part));
      return kept.length ? ` (${kept.join('; ')})` : '';
    })
    .replace(new RegExp(`\\s*\\(${YEAR}\\)(?=\\s*(?:[.,;:]|\\p{L}))`, 'gu'), (m, at: number, all: string) => (/\bal\.$|\p{Lu}\p{Ll}+$/u.test(all.slice(0, at)) ? '' : m));

  out = out
    .replace(/\bet\s+al\.?['’]s\b/gi, 'and colleagues’')
    .replace(/\bet\s+al\.?,?/gi, 'and colleagues')
    .replace(/\bw\/v\b/g, 'weight per volume')
    .replace(/\bw\/w\b/g, 'weight per weight')
    .replace(/\bv\/v\b/g, 'volume per volume')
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
    .replace(/\b(Equations?)\s*\((\d+(?:\.\d+)*[a-z]?)\)/g, '$1 $2')
    .replace(/\b(Equations? \d[^.;()]{0,30}\b(?:and|or))\s*\((\d+(?:\.\d+)*[a-z]?)\)/g, '$1 $2')
    .replace(/(\d)\s*[–−-]\s*(?=\d)(?!\d+-)/g, '$1 to ')
    .replace(/(\d)\s*×\s*(?=\d|\uE000)/g, '$1 by ')
    .replace(/(\d)\s*×/g, '$1 times')
    .replace(/\s\+\s/g, ' plus ')
    .replace(/(^|[\s(,])−(?=\d)/g, '$1negative ')
    .replace(/±/g, ' plus or minus ')
    .replace(/≈|∼|(?<=\s)~(?=\d)/g, ' about ')
    .replace(/≥/g, ' at least ')
    .replace(/≤/g, ' at most ')
    .replace(/→/g, ' to ')
    .replace(/°C/g, ' degrees Celsius')
    .replace(/(\d|\uE001)\s*%/g, '$1 percent')
    .replace(/＄\s?([\d.,]*\d)(\s?(?:million|billion|trillion))?/g, '$1$2 dollars')
    .replace(/\s&\s/g, ' and ')
    .replace(/[•◦▪●■]\s*/g, '')
    .replace(/\p{Script=Greek}/gu, (c) => ` ${GREEK[c] ?? c} `)
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/_/g, ' ')
    .replace(/[*∗†‡^|\\{}]/g, ' ');

  out = sayLeftSigns(out).replace(/\s*\uE000(\d+)\uE001(?:-(?=\p{L}))?/gu, (_m, i: string) => ` ${formulas[Number(i)]} `);
  return out
    .replace(/([([“])\s+/g, '$1')
    // "the •OH radicals"
    .replace(/\bradical\s+(?=(?:\S+\s+)?radicals?\b)/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([.,;:!?)\]”])/g, '$1')
    .replace(/,\s*(?=[,.;:])/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
