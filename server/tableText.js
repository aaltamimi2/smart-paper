// Writes a paper's tables as text for a language model: in typed questions, project questions and calls.
// Every value stands next to its own headings, because a model that has to count columns gets some wrong.

const CELLS =
  'Its cells, one printed row per line, each value after the heading of its column. Cells that are empty in print are left out. A line with a single text names the rows below it or continues the line above.';
const UNREAD_SIGN =
  '"[?]" is a printed sign that could not be read, often a minus or a plus-minus, so say so when you give that value.';
const UNREADABLE =
  '(The app could not read the values of this table reliably, so they are not here. If they are asked for, say that this table could not be read and that the reader can see it on its page. Never give a value from it.)';
const NOT_READ_YET =
  "(This paper was added before the app could read tables, so this table's values are not here. If they are asked for, say so, and that adding the paper again makes its tables readable. Never give a value from it.)";

const oneLine = (text) => String(text ?? '').replace(/＄/g, '$').replace(/\s+/g, ' ').trim();

export const labelOf = (segment) => segment.figureLabel || (segment.type === 'table' ? 'Table' : 'Figure');

/** Whether a segment is a table, or a figure whose cells were read like one's */
export const isTable = (segment) => segment.type === 'table' || Boolean(segment.table);

/** "Table 2: its caption" */
export function captionOf(segment) {
  const caption = oneLine(segment.figureCaption || segment.displayText);
  const label = labelOf(segment);
  return caption.toLowerCase().startsWith(label.toLowerCase()) ? caption : `${label}: ${caption}`;
}

function namesOf(row) {
  return row.map((name, c) => {
    const text = oneLine(name);
    if (!text) return c === 0 ? '' : `column ${c + 1} (no heading)`;
    return row.some((other, k) => k !== c && oneLine(other) === text) ? `${text} (column ${c + 1})` : text;
  });
}

/** The rows of a table as a model reads them: "Gel: Salt; Time (h): 31.5" */
export function tableLines({ rows, headers }) {
  const lines = [];
  let names = null;
  rows.forEach((row, r) => {
    const filled = row.map(oneLine);
    if (row.length > 1 && headers.includes(r)) {
      names = namesOf(row);
      // Without rows of its own a heading would be lost
      if (r === rows.length - 1 || headers.includes(r + 1)) lines.push(filled.filter(Boolean).join('; '));
      return;
    }
    const full = filled.filter(Boolean);
    if (!full.length) return;
    if (full.length === 1 || !names) {
      const c = filled.findIndex(Boolean);
      lines.push(c > 0 && names ? `${names[c]}: ${filled[c]}` : full.join('; '));
      return;
    }
    lines.push(filled.flatMap((cell, c) => (cell ? [names[c] ? `${names[c]}: ${cell}` : cell] : [])).join('; '));
  });
  return lines;
}

/** A table as texts of about `length` characters, each with the caption so that it can stand alone */
export function tablePassages(segment, length = Infinity) {
  const caption = captionOf(segment);
  if (!segment.table) return [`${caption}\n${segment.table === null ? UNREADABLE : NOT_READ_YET}`];
  const lines = tableLines(segment.table).map((line) => `- ${line}`);
  const parts = [[]];
  let size = 0;
  for (const line of lines) {
    if (size && size + line.length > length) {
      parts.push([]);
      size = 0;
    }
    parts[parts.length - 1].push(line);
    size += line.length;
  }
  const notes = oneLine(segment.table.notes);
  return parts.map((part, i) => {
    const body = part.join('\n');
    return [
      caption,
      `${parts.length > 1 ? `(Part ${i + 1} of ${parts.length}.) ` : ''}${CELLS}${body.includes('[?]') ? ` ${UNREAD_SIGN}` : ''}`,
      body,
      notes && `Printed under the table: ${notes}`,
    ]
      .filter(Boolean)
      .join('\n');
  });
}

/** A whole table as text: its caption and cells, or its caption and that the cells could not be read */
export const tableForModel = (segment) => tablePassages(segment)[0];
