// Pictures that an answer about a paper brings along: figures of the paper, and structures of molecules.
// The model asks for one with a line such as [[figure: Figure 2]] or [[structure: cholesterol]]. What is saved and
// shown is ![Figure 2](figure:14), with the number of its passage, or ![cholesterol](structure:CHEBI:16113).

import { findStructure } from '../server/structures.js';

const MAX_PICTURES = 3;
const MAX_NAMES = 4;
const ASKED = /\[\[\s*(figure|structure)\s*:\s*([^\n]+?)\s*\]\]/gi;
const SHOWN = /!\[([^\]\n]*)\]\((figure|structure):[^)\s]*\)/g;

export const PICTURES = `Your answer stands in the margin of the page, and it can have pictures there. Ask for one with a line of its own:
[[figure: Figure 2]] shows a figure or table of this paper, by its label.
[[structure: name]] draws a molecule. The app looks the name up in ChEBI and PubChem and draws what they have, so write a full name that a chemistry database would list, not one that only this paper uses. More names for exactly the same compound can follow, each after a "|".
Add these lines when the reader asks to see something, up to ${MAX_PICTURES} of them, and otherwise only when a picture is the answer. When they want to see a structure, give the structure line, and the figure line as well where a figure of the paper shows it. If the database's compound can differ from the one in the paper, such as another chain length or a changed residue, say how. Never write a structure as text, SMILES or atom by atom, and never say that you can't show pictures. The app puts each picture under your answer, or says there why it has none, so don't write that a structure is shown, found or below.`;

const LABEL = /(?:\b(extended data|ed|(?:suppl\w*\.?|supporting)(?: \w+)?|e?si)\s+)?\b(fig|tab|scheme|chart|box|alg|listing)[a-z]*\.?\s*(?:(ev|[a-z])?\.?(\d+(?:\.\d+)*)|([ivxl]+)\b)/g;

/**
 * The figures and tables that a text names. "Fig. 1A" and "Figure 1" are the same picture: the panels of a figure are
 * kept as one. "Extended Data Fig. 1" is E1 and "Supplementary Fig. 1" is S1, as they are named when read from a PDF.
 */
export const figureKeys = (text) =>
  [...String(text ?? '').toLowerCase().matchAll(LABEL)].map(([, prefix, kind, letter, number, roman]) => {
    const series = letter ?? (prefix ? (/^e[xd]/.test(prefix) ? 'e' : 's') : '');
    return `${kind} ${series}${number ?? roman}`;
  });

const plainLabel = (label) => label.toLowerCase().replace(/\.$/, '');

const inBrackets = (name) => name.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();

async function pictureLine(kind, wanted, segments, drawings) {
  if (kind === 'figure') {
    const [key] = figureKeys(wanted);
    const find = (isIt) => segments.findIndex((s) => s.assetKey && s.figureLabel && isIt(s.figureLabel));
    const exact = find((label) => plainLabel(label) === plainLabel(wanted));
    const at = exact < 0 && key ? find((label) => figureKeys(label)[0] === key) : exact;
    return at < 0 ? '' : `![${inBrackets(segments[at].figureLabel)}](figure:${at})`;
  }
  const names = wanted.split('|').map((n) => n.replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, MAX_NAMES);
  if (!names.length) return '';
  try {
    const found = await findStructure(names, drawings);
    if (found) return `![${inBrackets(found.name)}](structure:${found.ref})`;
    return `ChEBI and PubChem have no structure under the name ${names.join(' or ')}, so none is drawn here.`;
  } catch (err) {
    console.warn('A structure could not be looked up:', err?.message);
    return `The structure of ${names[0]} could not be looked up just now. Ask again in a moment.`;
  }
}

/** Puts the pictures that a model asked for in its answer, each on a line of its own. */
export async function withPictures(answer, segments, drawings) {
  const wanted = new Map();
  const text = answer
    // Only what was looked up counts, not something that a model writes to look the same
    .replace(SHOWN, '')
    .replace(ASKED, (_, kind, what) => {
      wanted.set(`${kind} ${what}`.toLowerCase(), [kind.toLowerCase(), what]);
      return ' ';
    })
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const lines = await Promise.all([...wanted.values()].slice(0, MAX_PICTURES).map(([kind, what]) => pictureLine(kind, what, segments, drawings)));
  const shown = [...new Set(lines.filter(Boolean))];
  const all = [text, ...shown].filter(Boolean).join('\n\n');
  return all || 'This picture is not in the paper as the app has it.';
}

/** For a text that has no pictures, such as a note for coding agents: what would have been shown is named instead */
export const inWords = (text) =>
  text.replace(ASKED, (_, kind, what) => (kind.toLowerCase() === 'figure' ? `(${what})` : `(structure of ${what.split('|')[0].trim()})`));

/** An earlier answer as the model wrote it, so that it goes on asking for pictures the right way */
export const asAsked = (answer) => String(answer ?? '').replace(SHOWN, (_, name, kind) => `[[${kind}: ${name}]]`);
