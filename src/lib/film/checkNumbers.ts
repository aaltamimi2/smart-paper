import { bare } from './checkQuotes.ts';

// Whether a number that the narrator says is in the paper. The narrator says "two and a half angstroms" or
// "2.5 angstroms" where the paper has "2.5 Å", so both are read into a value and a unit.

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALES: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const SHORT: Record<string, number> = { k: 1e3, K: 1e3, M: 1e6, B: 1e9 };
const PARTS: Record<string, number> = { half: 1 / 2, halves: 1 / 2, third: 1 / 3, thirds: 1 / 3, quarter: 1 / 4, quarters: 1 / 4, fifth: 1 / 5, fifths: 1 / 5, tenth: 1 / 10, tenths: 1 / 10 };

/** Each unit by every way it is written or said */
const UNITS: [string, string][] = [
  ['Å', 'å|ångströms?|angstroms?|ångstroms?'],
  ['nm', 'nm|nanomet[er]{2}s?'],
  ['µm', 'µm|um|micromet[er]{2}s?|microns?'],
  ['mm', 'mm|millimet[er]{2}s?'],
  ['cm', 'cm|centimet[er]{2}s?'],
  ['km', 'km|kilomet[er]{2}s?'],
  ['m', 'm|met[er]{2}s?'],
  ['fs', 'fs|femtoseconds?'],
  ['ps', 'ps|picoseconds?'],
  ['ns', 'ns|nanoseconds?'],
  ['µs', 'µs|us|microseconds?'],
  ['ms', 'ms|milliseconds?'],
  ['s', 's|secs?|seconds?'],
  ['min', 'min|minutes?'],
  ['h', 'h|hrs?|hours?'],
  ['days', 'days?'],
  ['years', 'years?|yrs?'],
  ['°C', '°\\s?c|℃|degrees celsius|degrees centigrade'],
  ['°', '°|degrees?'],
  ['K', 'k|kelvins?'],
  ['mM', 'mm|millimolar'],
  ['µM', 'µm|micromolar'],
  ['nM', 'nm|nanomolar'],
  ['kcal/mol', 'kcal|kilocalories?'],
  ['kJ/mol', 'kj|kilojoules?'],
  ['meV', 'mev|millielectron ?volts?'],
  ['eV', 'ev|electron ?volts?'],
  ['mV', 'mv|millivolts?'],
  ['atm', 'atm|atmospheres?'],
  ['bar', 'bars?'],
  ['GPa', 'gpa|gigapascals?'],
  ['MPa', 'mpa|megapascals?'],
  ['kPa', 'kpa|kilopascals?'],
  ['Hz', 'hz|hertz'],
  ['mg', 'mg|milligrams?'],
  ['µg', 'µg|ug|micrograms?'],
  ['kg', 'kg|kilograms?'],
  ['%', '%|percent|per cent|percentage points?'],
  ['times', '×(?!\\s*\\d)|times|fold|-fold'],
];
// Longer spellings first, and nothing may go on after a unit: "5 minima" has no minutes
const UNIT = new RegExp(`^[\\s-]*(?:${UNITS.flatMap(([, forms]) => forms.split('|')).sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}])`, 'iu');

/** The units a spelling can stand for. "mM" and "mm" are told apart by their capitals only where a paper prints them. */
function unitsOf(spelling: string): string[] {
  const text = spelling.trim().replace(/^-(?!fold)/, '');
  const fits = UNITS.filter(([, forms]) => new RegExp(`^(?:${forms})$`, 'iu').test(text)).map(([unit]) => unit);
  const exact = fits.filter((unit) => unit === text);
  return exact.length ? exact : fits;
}

export interface NumberRead {
  value: number;
  /** Units it may have, none when none is written */
  units: string[];
  /** As it is in the text */
  text: string;
  /** Written with letters */
  inWords: boolean;
  /** Where it starts and ends */
  from: number;
  to: number;
}

/** Text with TeX and typography evened out, so that numbers in it can be read */
const flat = (text: string): string =>
  text
    .replace(/\\mu(?![a-z])/g, 'µ')
    .replace(/＄|\$/g, '')
    .replace(/\\(?:text|mathrm|mathbf|mathit|textbf|textit|operatorname)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\times|\\cdot/g, '×')
    .replace(/\\(?:simeq|approxeq|approx|sim)(?![a-z])/g, '~')
    .replace(/\bunity\b/gi, '1')
    .replace(/\\pm/g, '±')
    .replace(/μ/g, 'µ')
    .replace(/\\AA|Å|A\u030a|\\r(?:ing)?\{?A\}?/g, 'Å')
    .replace(/µ\s+(?=[A-Za-z](?![A-Za-z]))/g, 'µ')
    .replace(/\^\s*\{?\s*\\circ\s*\}?/g, '°')
    .replace(/\\%/g, '%')
    .replace(/\\[,;:! ]|\{,\}|[\u2009\u202f\u00a0]/g, (gap) => (gap === '{,}' ? ',' : ' '))
    .replace(/[−–‐‑—]/g, '-')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

const WORD = [...ONES, ...TENS, ...Object.keys(SCALES), 'hundred'].join('|');
const NUMBER = new RegExp(
  [
    // 2.5, .05, 1e-5, and 3 × 10^{-5}
    '(?<digits>(?<![\\p{L}\\d.])(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?(?:\\s*×\\s*10\\s*\\^\\s*\\{?\\s*[+-]?\\d+\\s*\\}?)?(?:\\s+(?:thousand|million|billion|trillion)(?![\\p{L}]))?)',
    `(?<words>(?<![\\p{L}\\d-])(?:${WORD})(?:(?:\\s+and\\s+|[\\s-]+)(?:${WORD})(?![\\p{L}]))*(?:\\s+point(?:\\s+(?:${ONES.slice(0, 10).join('|')}|oh)(?![\\p{L}]))+(?:\\s+(?:thousand|million|billion|trillion)(?![\\p{L}]))?)?(?![\\p{L}]))`,
  ].join('|'),
  'giu'
);

function valueOfDigits(text: string): number {
  const [, base, power, scale] = text.toLowerCase().match(/^([\d.]+(?:e[+-]?\d+)?)(?:\s*×\s*10\s*\^\s*\{?\s*([+-]?\d+)\s*\}?)?(?:\s+(\w+))?$/) ?? [];
  return Number(base) * 10 ** Number(power ?? 0) * (SCALES[scale] ?? 1);
}

function valueOfWords(text: string): number {
  const [whole, after] = text.toLowerCase().split(/\s+point\s+/);
  let total = 0;
  let part = 0;
  for (const word of whole.split(/[\s-]+/)) {
    if (ONES.includes(word)) part += ONES.indexOf(word);
    else if (TENS.includes(word)) part += (TENS.indexOf(word) + 2) * 10;
    else if (word === 'hundred') part = (part || 1) * 100;
    else if (word in SCALES) {
      total += (part || 1) * SCALES[word];
      part = 0;
    }
  }
  total += part;
  if (!after) return total;
  const digits = after.split(/\s+/);
  const scale = SCALES[digits.at(-1)!] ?? 1;
  return Number(`${total}.${digits.filter((d) => !(d in SCALES)).map((d) => (d === 'oh' ? 0 : ONES.indexOf(d))).join('')}`) * scale;
}

/** "ten and twenty" and "one two" are two numbers each, "one hundred and five" and "twenty-five" are one. */
function splitWords(text: string): string[] {
  const words = text.split(/(\s+and\s+|[\s-]+)/);
  const numbers = [words[0]];
  for (let i = 1; i < words.length; i += 2) {
    const [gap, word] = [words[i], words[i + 1].toLowerCase()];
    const before = words[i - 1].toLowerCase();
    const isPoint = word === 'point' || numbers.at(-1)!.includes(' point');
    const isJoined =
      isPoint ||
      word === 'hundred' || word in SCALES ||
      (/and/.test(gap) ? before === 'hundred' || before in SCALES : (TENS.includes(before) && ONES.indexOf(word) > 0 && ONES.indexOf(word) < 10) || before === 'hundred' || before in SCALES);
    if (isJoined) numbers[numbers.length - 1] += gap + words[i + 1];
    else numbers.push(gap, words[i + 1]);
  }
  return numbers;
}

/** Every number in a text that is a quantity. Those in names, such as "Figure 3" and "GPT-4", are not. */
export function readNumbers(input: string): NumberRead[] {
  const text = flat(input);
  const found: NumberRead[] = [];
  const add = (raw: string, from: number, inWords: boolean) => {
    const to = from + raw.length;
    const value = inWords ? valueOfWords(raw) : valueOfDigits(raw);
    const isNegative = /(?:^|[\s([,;:=~≈])-\s?$|(?:minus|negative)\s$/i.test(text.slice(Math.max(0, from - 12), from));
    const unit = text.slice(to, to + 30).match(UNIT)?.[0] ?? '';
    if (!Number.isFinite(value)) return;
    found.push({ value: isNegative ? -value : value, units: unit ? unitsOf(unit) : [], text: raw + unit, inWords, from, to: to + unit.length });
    // "85k" can be kelvins, but is mostly 85,000
    const short = text.slice(to).match(/^([kKMB])(?![\p{L}])/u)?.[1];
    if (short) found.push({ value: value * SHORT[short], units: [], text: raw + short, inWords, from, to: to + 1 });
  };
  for (const { 0: raw, index, groups } of text.matchAll(NUMBER)) {
    if (groups?.digits) {
      if (!isInName(text, index, index + raw.length)) add(raw, index, false);
      continue;
    }
    let at = index;
    splitWords(raw).forEach((piece, i) => {
      if (i % 2 === 0) add(piece, at, true);
      at += piece.length;
    });
  }
  return found;
}

const LABEL = /(?:\b(?:fig(?:ure|s)?|tab(?:le)?s?|eqs?|equations?|figures|panels?|sections?|sec|step|ref(?:erence)?s?|appendix|algorithm|theorem|lemma|scheme|chapter|page|version|v)\.?\s*\(?(?:\d+[a-z]?(?:,|\s|and|to|-)+)*)$/i;

/** In characters, for lists such as "Figures 2, 3 and 4" */
const LONGEST_LABEL = 60;

/** Letters that directly follow a quantity: "18µW", "5V", "85k" */
const ATTACHED = /^(?:[µmknpMG]?(?:W|V|J|N|A|g|L|Pa|Hz)|[kKMB])(?![\p{L}\d])/u;

/** Whether digits belong to a name: "Figure 3", "GPT-4", "2D", "H2O", "C16", "360°-Net" */
function isInName(text: string, from: number, to: number): boolean {
  const before = text.slice(Math.max(0, from - LONGEST_LABEL), from);
  if (LABEL.test(before)) return true;
  if (/[\p{L}][-_]?$/u.test(before) && !/(?:^|\s)(?:to|and|or|by)-$/i.test(before)) return true;
  const after = text.slice(to, to + 30);
  if (/^°?-\p{Lu}{2,}/u.test(after)) return true;
  return /^-?[\p{L}]/u.test(after) && !ATTACHED.test(after) && !UNIT.test(after) && !/^-[\p{L}]{2,}/u.test(after);
}

/** Names with digits in them, which have to be the paper's own */
const namesWithDigits = (text: string) =>
  (flat(text).match(/[\p{L}\d]+(?:[-.][\p{L}\d]+)*/gu) ?? []).filter((w) => /\d/.test(w) && /\p{L}/u.test(w) && !readNumbers(w).length && !/^[1-4]-?d$/i.test(w));

/** Without citations such as "(28,29)" and "[4-6]", whose numbers say nothing. Those of versions, such as "v.2.0", count. */
const withoutCitations = (text: string) => flat(text).replace(/\bv\.?\s*(?=\d)/gi, ' ').replace(/[([]\s*\d{1,3}(?:\s*[-,;]\s*\d{1,3})*\s*[)\]]/g, ' ');

const ABOUT = /(?:about|around|roughly|nearly|almost|approximately|some|close to|just (?:over|under|above|below))\s+(?:minus\s+)?$/i;
/** How far off a rounded number may be */
const ROUNDING = 0.05;
/** "Two membranes" and "three questions" are counted by the narrator, and the paper needn't have the word */
const MOST_COUNTED = 12;

const isSame = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Whether a small number in words only counts things, as in "three questions" */
function isCount(text: string, { value, units, inWords, from, to }: NumberRead, next?: NumberRead): boolean {
  if (!inWords || units.length || !Number.isInteger(value) || Math.abs(value) > MOST_COUNTED) return false;
  const [before, after] = [text.slice(0, from), text.slice(to)];
  if (/(?:minus|negative|point)\s*$/i.test(before) || /^\s+out of\b/i.test(after)) return false;
  // "Between ten and fifteen angstroms", "four to one"
  return !(next && /^\s*(?:to|and|or)\s*$/i.test(text.slice(to, next.from)) && (next.units.length || / to /i.test(text.slice(to, next.from))));
}

function isIn(said: NumberRead, isRounded: boolean, isSigned: boolean, given: NumberRead[]): boolean {
  return given.some(({ value, units }) => {
    // "15-mer" and table cells have no unit of their own, so a unit counts only where both have one
    const sameUnit = !said.units.length || !units.length || said.units.some((u) => units.includes(u));
    const isPercent = said.units.includes('%') && !units.length && Math.abs(value) <= 1;
    return [isPercent ? value * 100 : value].some((v) => {
      const other = isSigned || said.value < 0 ? v : Math.abs(v);
      return sameUnit && (isSame(other, said.value) || (isRounded && Math.abs(other - said.value) <= Math.abs(other) * ROUNDING));
    });
  });
}

const FRACTION = new RegExp(`\\b(a|one|two|three|four)[\\s-]+(${Object.keys(PARTS).filter((p) => p !== 'half').join('|')})(?=\\s+of\\b|\\s+(?:the|as|more|less)\\b)`, 'gi');
const MULTIPLES: [RegExp, number, RegExp][] = [
  [/\b(?:twice|doubl(?:e|es|ed|ing))\b/i, 2, /\b(?:twice|doubl\w*|two-?fold|half|halv\w*)\b/i],
  [/\b(?:tripl(?:e|es|ed|ing))\b/i, 3, /\b(?:tripl\w*|three-?fold)\b/i],
  [/\b(?:halv(?:e|es|ed|ing)|half (?:as|of|the))\b/i, 0.5, /\b(?:half|halv\w*|twice|doubl\w*)\b/i],
];

/**
 * The numbers and names with digits in a text that its sources don't have, as they are written there.
 * `whole` is the text of the whole paper, where the names have to be.
 */
export function missingNumbers(said: string, sources: string[], whole: { includes: (name: string) => boolean }): string[] {
  const text = flat(said);
  const numbers = readNumbers(said);
  const given = sources.flatMap((s) => readNumbers(withoutCitations(s)));
  const missing = numbers.flatMap((number, i) => {
    const next = numbers[i + 1];
    if (isCount(text, number, next)) return [];
    // In "ten to fifteen angstroms" the ten is in angstroms too
    const isRange = next && !number.units.length && /^\s*(?:-|to|and|or)\s*$/i.test(text.slice(number.to, next.from));
    const read = isRange ? { ...number, units: next.units } : number;
    return isIn(read, ABOUT.test(text.slice(0, number.from)), false, given) ? [] : [number.text.trim()];
  });
  for (const [phrase, , part] of text.matchAll(FRACTION)) {
    const share = PARTS[part.toLowerCase()] * Math.max(1, ONES.indexOf(phrase.split(/[\s-]/)[0].toLowerCase()));
    const isGiven = sources.some((s) => bare(s).includes(bare(phrase))) || given.some(({ value }) => [value, value / 100].some((v) => Math.abs(v - share) < 0.01));
    if (!isGiven) missing.push(phrase);
  }
  for (const [saidSo, value, paperSaysSo] of MULTIPLES) {
    const phrase = text.match(saidSo)?.[0];
    if (phrase && !sources.some((s) => paperSaysSo.test(s)) && !given.some((g) => isSame(g.value, value))) missing.push(phrase);
  }
  const names = namesWithDigits(said).filter((name) => !whole.includes(bare(name)));
  return [...new Set([...missing, ...names])];
}
