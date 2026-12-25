const MATH = /(\$[^$\n]{1,180}\$)/;

export const hasMath = (text: string) => MATH.test(text);

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Text without formulas. Citation numbers printed as superscripts reach it as "word.^12,13", and money with a wide dollar sign, because an ordinary one marks mathematics. */
export const plainHtml = (text: string) =>
  escapeHtml(text)
    .replace(/\^(\d+(?:[,−–-]\d+)*|[*†‡]|[a-f](?![\p{L}\d]))/gu, '<sup>$1</sup>')
    .replace(/＄/g, '$');

/** Prose as HTML without KaTeX: a formula shows as its LaTeX source. */
export const proseToHtml = (text: string): string =>
  text
    .split(MATH)
    .map((part) => (part.length > 2 && part.startsWith('$') && part.endsWith('$') ? escapeHtml(part.slice(1, -1).trim()) : plainHtml(part)))
    .join('');
