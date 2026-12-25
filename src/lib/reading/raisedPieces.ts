import type { RawText } from './formulaForms.ts';

/** What one text command of the page writes, all on one height */
export type TextRun = RawText;

const plain = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');

const key = (x: number, y: number) => `${Math.round(x * 5)} ${Math.round(y * 5)}`;

/** "m s⁻¹" is meters per second and not milliseconds, however the page spaces it */
const UNITS = /^[smgKMVAJNWL] (?:s|m|g|K|M|V|A|J|N|W|L)$/;

/** A line stretched to the width of its column arrives as "s c a l e s", though the page writes "scales" */
export function closeSpaced(items: any[], runs: TextRun[]): any[] {
  const words = new Map(runs.map((r) => [key(r.transform[4], r.transform[5]), r.str.trim()]));
  return items.map((it) => {
    if (!/^(?:\S|ff?[il])(?: (?:\S|ff?[il]))+$/.test(it.str ?? '')) return it;
    const word = words.get(key(it.transform[4], it.transform[5]));
    return word && /\p{L}{2}|\d[.\-−]?\d/u.test(word) && !UNITS.test(it.str) && !/\s/.test(word) && word === it.str.replace(/ /g, '') ? { ...it, str: word } : it;
  });
}

/**
 * PDF.js joins letters that follow each other closely, also when one is raised or lowered: "m" and its index "j"
 * arrive as "mj" where both have the same size, as in the NIH's author manuscripts. This takes them apart again.
 */
export function splitRaised(items: any[], runs: TextRun[]): any[] {
  const starts = new Map<string, number[]>();
  runs.forEach((r, i) => {
    const k = key(r.transform[4], r.transform[5]);
    starts.set(k, [...(starts.get(k) ?? []), i]);
  });
  return items.flatMap((it) => {
    if (typeof it.str !== 'string' || it.str.trim().length < 2) return [it];
    const [a, b, , d, x, y] = it.transform as number[];
    const size = Math.abs(d);
    if (Math.abs(b) > Math.abs(a) * 0.01 || !size) return [it];
    for (const first of starts.get(key(x, y)) ?? []) {
      const own: TextRun[] = [];
      const whole = plain(it.str);
      let read = '';
      for (let i = first; i < runs.length && read.length < whole.length && whole.startsWith(read); i++) {
        if (runs[i].fontName !== it.fontName) break;
        own.push(runs[i]);
        read += plain(runs[i].str);
      }
      if (read !== whole) continue;
      const height = (r: TextRun) => r.transform[5] - y;
      const away = own.filter((r) => r.str.trim()).map(height);
      if (!away.some((h) => Math.abs(h) > size * 0.12) || away.some((h) => Math.abs(h) > size * 0.8)) return [it];
      const parts: any[] = [];
      // The words come from PDF.js, which knows the gaps between them
      const letters = [...(it.str as string)];
      for (const r of own) {
        let str = '';
        for (let left = plain(r.str).length; left > 0 && letters.length; ) {
          const letter = letters.shift() as string;
          left -= plain(letter).length;
          str += letter;
        }
        while (letters.length && !letters[0].trim()) str += letters.shift();
        const last = parts[parts.length - 1];
        if (last && (Math.abs(last.transform[5] - r.transform[5]) < size * 0.05 || !r.str.trim())) {
          last.str += str;
          last.width = r.transform[4] + r.width - last.transform[4];
        } else if (str) parts.push({ ...it, str, transform: [...r.transform], width: r.width, hasEOL: false });
      }
      if (it.hasEOL) parts[parts.length - 1].hasEOL = true;
      return parts;
    }
    return [it];
  });
}
