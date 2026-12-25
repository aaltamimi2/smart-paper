// The word search behind answers (BM25), the same for typed questions and for calls.

const COMMON = new Set(
  'a about across all an and any are as at be been between both but by can could did do does each for from had has have how i if in into is it its me more most my of on or our paper papers project should so some than that the their them then there these they this those to use used using was we were what when where which while who why will with would you your'.split(' ')
);

/** Words to compare by, with plurals and capitals evened out. */
export function searchWords(text: string): string[] {
  return (String(text).toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => !COMMON.has(w) && (w.length > 1 || /\d/.test(w)))
    .map((w) => (w.length > 3 ? w.replace(/(?<=[^su])s$/, '') : w));
}

/** Gives every item a score for how well it answers the words asked about, each of which counts as much as `asked` says. */
export function scoreByWords(items: { text: string }[], asked: Map<string, number>): number[] {
  const words = items.map((item) => searchWords(item.text));
  const average = words.reduce((sum, w) => sum + w.length, 0) / Math.max(1, items.length) || 1;
  const counts = words.map((list) => {
    const count = new Map<string, number>();
    for (const w of list) if (asked.has(w)) count.set(w, (count.get(w) ?? 0) + 1);
    return count;
  });
  const rarity = new Map(
    [...asked.keys()].map((w) => {
      const holding = counts.filter((c) => c.has(w)).length;
      return [w, Math.log(1 + (items.length - holding + 0.5) / (holding + 0.5))];
    })
  );
  return items.map((_, i) => {
    let score = 0;
    for (const [w, n] of counts[i]) {
      score += asked.get(w)! * rarity.get(w)! * ((n * 2.2) / (n + 1.2 * (0.25 + (0.75 * words[i].length) / average)));
    }
    return score;
  });
}
