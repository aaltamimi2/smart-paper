/** Two numbers with a minus sign between them that mean "from one to the other": "500−2000 s⁻¹". */

const NUMBER = '\\d+(?:,\\d{3})*(?:\\.\\d+)?';
const valueOf = (n: string) => Number(n.replace(/,/g, ''));
/** "1 − 1.1" is a subtraction */
export const isRising = (low: string, high: string) => valueOf(low) < valueOf(high) && !(low === '1' && valueOf(high) < 2);

/** "10 − 50 ps", with spaces. Without them, a minus between two typed numbers is always a range. */
const SPACED = new RegExp(`(?<![\\p{L}\\d.,^_)\\]}|/]|[−+×·*/=][\\s$]|[−+×·*/])(${NUMBER})(\\s−\\s?|−\\s)(?=(${NUMBER})(.{0,14}))`, 'gu');
/** Words and signs that a range follows, and a unit or word that follows a range */
const BEFORE = /(?:[≈∼~]|\b(?:about|around|approximately|between|range|ranging|from|of)|\()\s?\$?$/i;
const AFTER = /^\s?(?:[%°×)]|\p{L}{2,}|[KMVWJs]\b|\$\\(?:text|mathrm|mu|times))/u;

/** Replaces the sign of a range between typed numbers by "to". */
export function sayRanges(text: string): string {
  return text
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
