/** Two numbers with a minus sign between them that mean "from one to the other": "500−2000 s⁻¹". */

import { SYMBOL } from './units.ts';

const NUMBER = '\\d+(?:,\\d{3})*(?:\\.\\d+)?';
const valueOf = (n: string) => Number(n.replace(/,/g, ''));
/** "1 − 1.1" is a subtraction */
export const isRising = (low: string, high: string) => valueOf(low) < valueOf(high) && !(low === '1' && valueOf(high) < 2);

/** "10 − 50 ps", with spaces. Without them, a minus between two typed numbers is always a range. */
const SPACED = new RegExp(`(?<![\\p{L}\\d.,^_)\\]}|/]|[−+×·*/=][\\s$]|[−+×·*/])(${NUMBER})(\\s−\\s?|−\\s)(?=(${NUMBER})(.{0,14}))`, 'gu');
/** Words and signs that a range follows, and a unit or word that follows a range */
const BEFORE = /(?:[≈∼~]|\b(?:about|around|approximately|between|range|ranging|from|of)|\()\s?\$?$/i;
const AFTER = /^\s?(?:[%°×)]|\p{L}{2,}|[KMVWJs]\b|\$\\(?:text|mathrm|mu|times))/u;

/** What a range follows in a formula, and what can't follow it: "x = 3−4y" is a subtraction */
const START = '(?:[$=~≈∼<>(,]|\\\\(?:approx|sim|simeq|lesssim|gtrsim|leq?|geq?)(?![a-z]))\\s*';
const END = '(?![\\d.,]*\\d)(?!\\s?\\$?\\s?(?:[+−=^_/({*-]|\\\\(?!mu|text|mathrm|times|mathring|,|;)|[a-zA-Z](?![\\p{L}^])(?<![KMVWJsgLhm])))';
/** Ranges of which a formula holds one half: "$\approx500-$2000" and "0$-10\mu$s", but not "(1$-3)\times10^{4}$", whose bracket is still to be put together */
const HALF_IN = new RegExp(`(${START})(${NUMBER})\\s?[-−–]\\s?\\$\\s?(?=(${NUMBER})${END})`, 'gu');
const HALF_OUT = new RegExp(`(?<![\\p{L}\\d.,^_)\\]}|/]|[−+×·*/=]\\s?)(${NUMBER})\\s?\\$\\s?[-−–]\\s?(?=(${NUMBER})(?!\\)\\s?(?:\\\\times|\\\\cdot|\\^))${END})`, 'gu');

/** "80%–90%" and "10 nm−20 nm". "3m−4m" may be mathematics. */
const SAME_UNIT = new RegExp(`(?<![\\p{L}\\d.,^_])(${NUMBER})(\\s?(%|degrees|(?:(?<=\\s)|(?!\\p{L}[^\\p{L}]))${SYMBOL}))\\s?[-−–]\\s?(?=(${NUMBER})\\s?\\3(?![\\p{L}\\d]))`, 'gu');

/** Replaces the sign of a range between typed numbers by "to". */
export function sayRanges(text: string): string {
  return text
    .replace(SAME_UNIT, (all: string, low: string, unit: string, _name: string, high: string) => (isRising(low, high) ? `${low}${unit} to ` : all))
    // The first dollar sign must open its formula or close it, as the case may be
    .replace(HALF_IN, (all: string, before: string, low: string, high: string, at: number, whole: string) => (isRising(low, high) && (whole.slice(0, at).split('$').length % 2 === 0 || /^\$/.test(before)) ? `${before}${low}$ to ` : all))
    .replace(HALF_OUT, (all: string, low: string, high: string, at: number, whole: string) => (isRising(low, high) && whole.slice(0, at).split('$').length % 2 ? `${low} to $` : all))
    // "1 $-\lambda$" is a subtraction too, although its formula starts with the sign
    .replace(/(?<=(?:^|[\s(=])(?:\d+(?:\.\d+)?|\)))\s?\$\s?[-−]\s?(?=\\[a-z]|\d*[a-zA-Z](?![a-zA-Z]))/g, (sign: string, at: number, whole: string) => (whole.slice(0, at).split('$').length % 2 ? ' − $' : sign))
    // "10^3–10^4 Hz", also with one power or both set as formulas
    .replace(/(10\s?\^\s?(?:\{\s*[-−]?\d+\s*\}|[-−]?\d+))(\s?\$?\s?[-−–]\s?\$?\s?)(?=(?:\\text\{\s*)?10\s?\^)/g, (_m, low: string, between: string, at: number, all: string) => {
      const inside = all.slice(0, at).split('$').length % 2 === 0;
      const after = between.split('$').length % 2 ? inside : !inside;
      return `${low}${inside ? '$' : ''} to ${after ? '$' : ''}`;
    })
    // Names of potentials and basis sets: "12−6−4 Lennard-Jones", "6−311G"
    .replace(/(?<![\d.\p{L}])12(\$?)[-−–]6(?:(\$?)[-−–]4)?(?![\d.\p{L}])/gu, (all, a: string, b: string | undefined) => `12${a} 6${b === undefined ? '' : `${b} 4`}`)
    .replace(/(?<![\d.\p{L}])([346])[-−–](\d{2,3})(?=\+{0,2}G)/gu, '$1 $2')
    .replace(SPACED, (all: string, low: string, _sign: string, high: string, rest: string, at: number, whole: string) =>
      isRising(low, high) && !/^\s?[+−=^_/]/.test(rest) && (BEFORE.test(whole.slice(0, at)) || AFTER.test(rest)) ? `${low} to ` : all);
}
