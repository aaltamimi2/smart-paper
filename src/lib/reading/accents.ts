const COMBINING: Record<string, string> = { '˜': '\u0303', '´': '\u0301', '`': '\u0300', 'ˆ': '\u0302', '¨': '\u0308', 'ˇ': '\u030c', '˚': '\u030a', '¸': '\u0327' };

/** "n" and "˜" as "ñ", or null when no such letter exists */
export function compose(letter: string, accent: string): string | null {
  const whole = `${letter}${COMBINING[accent] ?? ''}`.normalize('NFC');
  return COMBINING[accent] && [...whole].length === 1 ? whole : null;
}

/** The letters that carry each accent; the first group is the likelier one */
const CARRIERS: Record<string, [RegExp, RegExp]> = {
  '´': [/[aeiouyıAEIOU]/, /[cnszCNSZ]/],
  '¨': [/[aeiouyıAEIOU]/, /[^\s\S]/],
  'ˇ': [/[cszrenCSZRE]/, /[^\s\S]/],
  '˚': [/[auAU]/, /[^\s\S]/],
  '˜': [/[naoNAO]/, /[^\s\S]/],
};

/**
 * Many PDFs draw a letter and its accent one after the other, some the letter first ("Go´ra",
 * "Mu¨ ller") and some the accent ("J¨ulicher"). Puts them together; signs in formulas stay.
 * `isPiece`: the letter before the first accent can be in the piece before this one.
 */
export function joinAccents(text: string, isPiece = false): string {
  if (!/[´¨ˇ˚˜]/.test(text)) return text;
  const joined = text.replace(/(?<![\p{L}])([\p{Script=Latin}]*)([´¨ˇ˚˜])(\s?)([\p{Script=Latin}]*)/gu, (all: string, before: string, accent: string, space: string, after: string) => {
    // "10 A˚." is the unit
    if (before === 'A' && accent === '˚') return `Å${space}${after}`;
    if (before.length + after.length < 3 || (isPiece && !before)) return all;
    const [likely, possible] = CARRIERS[accent];
    const previous = before.slice(-1);
    const next = space ? '' : after[0] ?? '';
    const put = (letter: string) => `${letter === 'ı' ? 'i' : letter}${COMBINING[accent]}`.normalize('NFC');
    const onPrevious = () => `${before.slice(0, -1)}${put(previous)}${accent === '¨' && /^\p{Ll}/u.test(after) ? '' : space}${after}`;
    const onNext = () => `${before}${put(next)}${after.slice(1)}`;
    if (likely.test(previous)) return onPrevious();
    if (likely.test(next) && (accent !== '˜' || before.length < 3)) return onNext();
    // "authors´ work" has an apostrophe
    if (possible.test(previous) && next) return onPrevious();
    return possible.test(next) ? onNext() : all;
  });
  // A word can carry two: "ˇCern´y"
  return joined === text ? text : joinAccents(joined, isPiece);
}
