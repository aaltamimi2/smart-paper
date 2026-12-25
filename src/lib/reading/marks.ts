/** Two bases or atoms that face each other, as in "the C24–C39 mismatch", and not a range of labels */
const isPair = (letter: string, text: string, end: number) =>
  /^\p{L}{1,2}\d+\s(?:mis(?:match|pair)|(?:base[- ])?pairs?\b|bonds?\b|wobble|contacts?\b|distances?\b)/u.test(text.slice(end)) || (/^[ACGTU]$/.test(letter) && /\bmis(?:match|pair)|\bbase[- ]pair|\bwobble|\bprotonat/i.test(text));

/**
 * Raised marks in typed text that carry meaning and that a rule for citation marks would drop, and
 * signs that voices skip. Formulas are still in the text, between dollar signs.
 */

const SHELL = /\b([1-7])([spdf])\^(\d{1,2})(?=\s?(?:[(\s,.;)/-]|$))/g;
const BIG: Record<string, string> = { '∑': '\\sum', '∫': '\\int', '∏': '\\prod' };

export function sayMarks(text: string): string {
  return text
    // "sp^3-hybridized", "Fsp^3", and electron shells: "5s^2 (Sn^2+)", "3d^10"
    .replace(/(?<!\p{L})(F?)sp\^([23])(?!\d)/gu, (_m, f: string, n: string) => `${f && 'F '}s p ${n}`)
    .replace(SHELL, (_m, shell: string, letter: string, n: string) => `${shell} ${letter.toUpperCase()} ${n}`)
    .replace(/\$\s*=\s*\$/g, '=')
    .replace(/(?<!\p{L})MS\^([23n])(?![\p{L}\d])/gu, 'MS $1')
    // Spin states: "^3[Cbz-BP]*"
    .replace(/(^|[\s(]|(?<=\p{Ll}{2}))\^([13])(?=\s?\[(?!\d))/gu, (_m, before: string, n: string) => `${before || ' '}${n === '3' ? 'triplet' : 'singlet'} `)
    .replace(/(?<![\p{L}\\])(sin|cos|tan|sec|sinh|cosh|tanh|sech|log|ln)\^([23])(?![\d,–−-])/gu, (_m, name: string, n: string) => `${name} ${n === '2' ? 'squared' : 'cubed'} of `)
    // A sum whose sign stands outside its formula: "∑${}_{i}$"
    .replace(/([∑∫∏])\s?\$\s*\{\}(?=[_^])/g, (_m, sign: string) => `$${BIG[sign]}`)
    // "i′", "N,N′-diacetyl", "the 5′ end"; after a longer word it is an apostrophe, after a degree sign it is minutes
    .replace(/(?<!°\d{0,2})(?:(?<=[\d∂)$])|(?<=(?<!\p{L}{2})\p{L}))\s?(′′|″|′)(?!s\b)-?\s?/gu, (_m, mark: string) => (mark === '′' ? ' prime ' : ' double prime '))
    .replace(/(?<![\d.°'])([235])['’](?=-\s?\p{L}|\s?(?:-?ends?|-?UTRs?|to|and|or|terminus|termini|overhangs?|untranslated)\b)-?/gu, '$1 prime ')
    // "14×His" and "a 5×FLAG tag"
    .replace(/(\d)\s?×(?=\p{L}{3})/gu, '$1 times ')
    // Bonds and pairs of names: "Zn(II)−O", "TREM2−DAP12"; "c0−c2" and "S10−S13" are ranges
    .replace(/(\((?:I{1,3}|IV|V|VI)\))[−–](?=\p{L})/gu, '$1-')
    .replace(/(?<!\p{L})(\p{L}{1,2})(\d+)[−–]\s?(?=(\p{L}{1,2})(\d+)(?![\p{L}\d]))/gu, (all: string, a: string, low: string, b: string, high: string, at: number, whole: string) => {
      if (a !== b || Number(low) >= Number(high)) return all;
      return isPair(a, whole, at + all.length) ? `${a}${low}-` : `${a}${low} to `;
    })
    .replace(/(?<=\p{L}{2}\d{1,3})(?<!CD\d{1,3})[−–]\s?(?=\p{L}{2})/gu, '-')
    .replace(/(?<!\p{L})(\d+)(\p{Lu})[−–](?=\d+\p{Lu}(?!\p{L}))/gu, '$1$2 to ');
}
