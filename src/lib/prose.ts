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

/**
 * Prose as HTML, with everything but its `$...$` formulas escaped. How a formula looks is up to
 * `drawTex`, so text can be shown without KaTeX; left out, a formula shows as its LaTeX source.
 * Money is stored with a wide dollar sign, because an ordinary one marks mathematics.
 */
export function proseToHtml(text: string, drawTex: (tex: string) => string = escapeHtml): string {
  return text
    .split(MATH)
    .map((part) => {
      if (part.length > 2 && part.startsWith('$') && part.endsWith('$')) return drawTex(part.slice(1, -1).trim());
      return escapeHtml(part).replace(/\^(\d+(?:[,−–-]\d+)*|[*†‡]|[a-f](?![\p{L}\d]))/gu, '<sup>$1</sup>').replace(/＄/g, '$');
    })
    .join('');
}
