const ENDS_CLAUSE = /[,;:.?!—]["”’)\]]*$/;

/**
 * Cuts spoken words into subtitle lines of at most `most` words, at a comma or full stop where there
 * is one in the second half. Each line is the index of its first word and of the word after its last.
 */
export function subtitleLines(words: string[], most: number): [number, number][] {
  const lines: [number, number][] = [];
  let from = 0;
  while (from < words.length) {
    let to = Math.min(words.length, from + most);
    if (to < words.length) {
      for (let end = to; end > from + most / 2; end--) {
        if (ENDS_CLAUSE.test(words[end - 1])) {
          to = end;
          break;
        }
      }
      // One or two words left over read better shared between two lines
      if (words.length - to > 0 && words.length - to < 3) to = from + Math.ceil((words.length - from) / 2);
    }
    lines.push([from, to]);
    from = to;
  }
  return lines;
}
