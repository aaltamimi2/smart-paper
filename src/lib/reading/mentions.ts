const FIGURE = 'Fig(?:ure|s|ures)?\\.?';
const TABLE = 'Tab(?:le|les|s)?\\.?';
/** "Extended Data Fig. 1" is read as "Figure E1" in a PDF, and "Supplementary Fig. 1" as "Figure S1" */
const SERIES: Record<string, string> = { E: 'Extended\\s+Data', S: '(?:Supplement(?:ary|al)|Supporting|E?SI)' };
/** The other numbers of "Figs. 1, 2 and 3" */
const LIST = '\\s*(?:[A-Z]?[\\d.]+\\w?\\s*(?:,|and|–|-)\\s*)*';

/** Where the text names the figure or table with this label. "Extended Data Fig. 1" does not name "Figure 1". */
export function mentionOf(label = ''): RegExp | null {
  const [, series, word, letter, number] = label.match(/^(Extended Data |Supplementary )?(\D+?)\s([SE](?=\d))?((?:EV|[A-Z]\.?)?\d.*|[IVXL]+|[A-Z])$/) ?? [];
  if (!number) return null;
  const name = /^Fig/.test(word) ? FIGURE : /^Tab/.test(word) ? TABLE : `${word}s?`;
  const key = series?.[0] ?? letter;
  const own = number.replace(/\./g, '\\.').replace(/—/g, '\\s?[—–-]\\s?') + (/\d$/.test(number) ? '(?!\\d|\\.\\d)' : '\\b');
  return new RegExp(key ? `\\b(?:${SERIES[key]}\\s+${name}${LIST}${key}?|${name}${LIST}${key})${own}` : `(?<!(?:${SERIES.E}|${SERIES.S})\\s+)\\b${name}${LIST}${own}`, 'i');
}
