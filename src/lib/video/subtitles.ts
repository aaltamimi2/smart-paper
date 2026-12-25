const ENDS_CLAUSE = /[,;:.?!—]["”’)\]]*$/;

/** Cuts what is said into captions of at most `most` letters each, where possible at a comma or a full stop. */
export function captionLines(words: string[], most: number): [number, number][] {
  const lines: [number, number][] = [];
  const lengthOf = (from: number, to: number) => words.slice(from, to).join(' ').length;
  let from = 0;
  while (from < words.length) {
    let to = from + 1;
    while (to < words.length && lengthOf(from, to + 1) <= most) to++;
    if (to < words.length) {
      let end = to;
      while (end > from + 1 && !(ENDS_CLAUSE.test(words[end - 1]) && lengthOf(from, end) > most * 0.45)) end--;
      if (end > from + 1) to = end;
      // A few words left over read better shared between two captions
      else if (lengthOf(to, words.length) < most * 0.3) while (to > from + 1 && lengthOf(from, to) > lengthOf(to, words.length)) to--;
    }
    lines.push([from, to]);
    from = to;
  }
  return lines;
}
