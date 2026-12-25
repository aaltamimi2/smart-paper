import type { PaperChapter, PaperSegment, TableText, UnreadText } from '../../types/paper';
import type { Box, ReadingBlock, ReadingDocument, TableCells } from './blocks.ts';
import { mentionOf } from './mentions.ts';
import { proseToSpeech } from './proseToSpeech.ts';
import { texToSpeech } from './texToSpeech.ts';

export interface PaperScript {
  segments: PaperSegment[];
  chapters: PaperChapter[];
  unread: UnreadText[];
  abstract: string;
  estimatedDurationMs: number;
}

/** A picture to cut from a page, saved under `assetKey` */
export interface Crop {
  assetKey: string;
  kind: 'figure' | 'table';
  page: number;
  box: Box;
}

/** Comfortable length of one narration clip, in characters */
const CLIP = 420;
/** firestore.rules refuses papers with more segments than this */
const MAX_SEGMENTS = 1000;

const durationOf = (spoken: string) => Math.max(900, Math.round((spoken.split(/\s+/).filter(Boolean).length / 2.55) * 1000));

/** Which pictures the script needs: every figure and table, and equations without exact TeX. */
export function planCrops(doc: Pick<ReadingDocument, 'blocks'>): Map<ReadingBlock, Crop> {
  const crops = new Map<ReadingBlock, Crop>();
  const counts = { figure: 0, table: 0, equation: 0 };
  for (const b of doc.blocks) {
    if (!b.box || (b.kind !== 'figure' && b.kind !== 'table' && (b.kind !== 'equation' || b.tex))) continue;
    counts[b.kind] += 1;
    crops.set(b, { assetKey: `${b.kind}_${counts[b.kind]}`, kind: b.kind === 'table' ? 'table' : 'figure', page: b.page, box: b.box });
  }
  return crops;
}

/** Bands of the page as bands of the picture that shows it from `top` to `bottom` */
export const bandsIn = (bands: [number, number][], top: number, bottom: number): [number, number][] =>
  bands.map(([from, to]) => [from, to].map((y) => Math.round(Math.min(1, Math.max(0, (y - top) / (bottom - top))) * 1e4) / 1e4) as [number, number]);

/** Turns a paper's blocks into the narration script. Every block ends up in it or in `unread`. */
export function buildScript(source: ReadingDocument, options: { skipBackMatter: boolean }): PaperScript {
  const doc = { ...source, blocks: placeFigures(source.blocks) };
  const crops = planCrops(source);
  let segments: PaperSegment[] = [];
  let unread: UnreadText[] = [];
  // Very long papers get longer clips, never fewer words
  for (const clip of [CLIP, 700, 1000]) {
    ({ segments, unread } = lay(doc, crops, clip, options.skipBackMatter));
    if (segments.length <= MAX_SEGMENTS) break;
  }
  const after = segments.length - 1;
  if (doc.references.length) unread.push({ afterSegmentIndex: after, kind: 'heading', text: 'References' });
  for (const text of doc.references) unread.push({ afterSegmentIndex: after, kind: 'reference', text });

  linkFigures(segments);
  const chapters = chaptersOf(segments);
  const start = doc.blocks.findIndex((b) => b.kind === 'heading' && /^abstract\b/i.test(b.text));
  const abstract = doc.blocks.slice(start + 1).find((b) => b.kind === 'prose')?.text ?? '';
  return { segments, chapters, unread, abstract: plain(abstract), estimatedDurationMs: segments.reduce((n, s) => n + s.estimatedDurationMs, 0) };
}

/**
 * Puts figures and tables near where the paper prints them: after the first paragraph that
 * mentions them on that page or the one before, and never before a lower-numbered one.
 */
export function placeFigures(blocks: ReadingBlock[]): ReadingBlock[] {
  const isFloat = (b: ReadingBlock) => b.kind === 'figure' || b.kind === 'table';
  const text = blocks.filter((b) => !isFloat(b));
  const lastPage = Math.max(...blocks.map((b) => b.page));
  if (!text.length || lastPage < 2) return blocks;
  const after = new Map<number, ReadingBlock[]>();
  const floor: Record<string, number> = {};
  const before = new Map<ReadingBlock, number>();
  let seen = -1;
  for (const b of blocks) if (isFloat(b)) before.set(b, seen); else seen++;
  const order = (b: ReadingBlock) => (b.label?.match(/\d+/g) ?? []).map(Number);
  const floats = blocks.filter(isFloat).sort((a, b) => a.page - b.page || a.kind.localeCompare(b.kind) || (order(a)[0] ?? 0) - (order(b)[0] ?? 0) || (order(a)[1] ?? 0) - (order(b)[1] ?? 0));
  for (const f of floats) {
    const [word] = (f.label ?? '').split(' ');
    const mention = mentionOf(f.label);
    let at = mention ? text.findIndex((b) => b.kind === 'prose' && b.page >= f.page - 1 && b.page <= f.page + 1 && mention.test(b.text)) : -1;
    if (at < 0) {
      // Not mentioned nearby: the end of a paragraph on its own page
      at = text.findIndex((b) => b.page >= f.page && b.kind === 'prose' && /[.!?]["”)\]]*$/.test(b.text));
      if (at < 0) {
        at = before.get(f) ?? text.length - 1;
        // A supplementary figure stays in the supplement, also when an early page names it
        if (/^Supplementary |^\w+ S\d/.test(f.label ?? '')) at = Math.max(at, text.reduce((last, b, i) => (b.page < f.page || (b.page === f.page && b.kind === 'heading') ? i : last), -1));
      }
    }
    at = Math.max(at, floor[f.kind + word] ?? -1);
    // A paragraph interrupted by an equation is finished first
    while (text[at + 1] && (text[at + 1].kind === 'equation' || text[at + 1].kind === 'footnote' || (text[at]?.kind === 'equation' && /^(?:[\p{Ll},;.]|\$)/u.test(text[at + 1].text)))) at++;
    floor[f.kind + word] = at;
    after.set(at, [...(after.get(at) ?? []), f]);
  }
  return [...(after.get(-1) ?? []), ...text.flatMap((b, i) => [b, ...(after.get(i) ?? [])])];
}

const plain = (s: string) => s.replace(/\$([^$]*)\$/g, (_m, tex: string) => texToSpeech(tex));

function lay(doc: ReadingDocument, crops: Map<ReadingBlock, Crop>, clip: number, skipBackMatter: boolean): { segments: PaperSegment[]; unread: UnreadText[] } {
  const segments: PaperSegment[] = [];
  const unread: UnreadText[] = [];
  let chapterTitle = 'Abstract';
  let blockId = '';
  let paragraphs = 0;
  let started = false;

  const push = (b: ReadingBlock, part: Pick<PaperSegment, 'type' | 'displayText' | 'spokenText'> & Partial<PaperSegment>) => {
    const index = segments.length;
    segments.push({
      id: `seg_${index}`,
      index,
      chapterId: '',
      chapterTitle,
      ...(b.isBackMatter ? { isBoilerplate: true } : {}),
      pageNumber: b.page,
      ...(b.box ? { cropBox: b.box.map((v) => Math.round(v * 1e4) / 1e4) as Box } : {}),
      estimatedDurationMs: durationOf(part.spokenText),
      ...part,
    });
  };

  doc.blocks.forEach((b, i) => {
    if (b.kind === 'heading') started = true;
    // Author notes before the paper begins, and back matter the reader asked to skip
    const early = b.kind === 'footnote' && (!started || /^(?:abstract)?$/i.test(chapterTitle)) && !/^\d+$/.test(b.label ?? '');
    if (early || (b.isBackMatter && skipBackMatter && (b.kind === 'heading' || b.kind === 'prose' || b.kind === 'footnote'))) {
      const kind = b.kind === 'heading' || b.kind === 'footnote' ? b.kind : 'prose';
      unread.push({ afterSegmentIndex: segments.length - 1, kind, text: b.label && kind === 'footnote' ? `${b.label} ${b.text}` : b.text });
      return;
    }

    if (b.kind === 'heading') {
      const level = Math.min(3, Math.max(1, b.level ?? 1)) as 1 | 2 | 3;
      if (level < 3) chapterTitle = clean(b.text);
      push(b, { type: 'heading', displayText: b.text, spokenText: sentence(proseToSpeech(headingForSpeech(b.text))), headingLevel: level });
    } else if (b.kind === 'equation') {
      const crop = crops.get(b);
      const number = b.label?.match(/\(.*\)/)?.[0];
      push(b, {
        type: 'equation',
        displayText: b.tex ?? b.label ?? 'Equation',
        spokenText: b.tex ? sentence(texToSpeech(b.tex)) || 'This equation is shown on screen.' : `${number ? `Equation ${number.slice(1, -1)}` : 'This equation'} is shown on screen.`,
        ...(b.tex ? { latex: b.tex } : {}),
        ...(number ? { equationLabel: number } : {}),
        ...(b.tex ? {} : { assetKey: crop?.assetKey ?? `page_${b.page}` }),
      });
    } else if (b.kind === 'figure' || b.kind === 'table') {
      const caption = b.text || b.label || (b.kind === 'table' ? 'Table' : 'Figure');
      push(b, {
        type: b.kind,
        displayText: caption,
        spokenText: sentence(proseToSpeech(caption.replace(/^((?:Figure|Table|Algorithm)\s+[\w.]+?)[:.]?\s+/, '$1. '))),
        figureLabel: b.label || (b.kind === 'table' ? 'Table' : 'Figure'),
        figureCaption: caption,
        assetKey: crops.get(b)?.assetKey ?? `page_${b.page}`,
        ...(b.kind === 'table' || b.cells ? { table: b.cells ? textOfTable(b.cells) : null } : {}),
      });
    } else {
      const note = b.kind === 'footnote';
      const previous = previousText(doc.blocks, i);
      const continues = !note && previous?.kind === 'equation' && /^(?:[\p{Ll},;.]|\$)/u.test(b.text);
      if (!continues) blockId = `p${++paragraphs}`;
      const text = note && b.label ? `${b.label} ${b.text}` : b.text;
      cut(text, clip).forEach((piece, k) => {
        const spoken = proseToSpeech(note && k === 0 && b.label ? piece.slice(b.label.length + 1) : piece);
        push(b, {
          type: 'prose',
          displayText: piece,
          spokenText: note && k === 0 ? `Footnote${/^\d+$/.test(b.label ?? '') ? ` ${b.label}` : ''}. ${spoken}` : spoken || piece,
          blockId,
          ...(note ? { isFootnote: true } : {}),
          ...(continues && k === 0 ? { continuesBlock: true } : {}),
        });
      });
    }
  });
  return { segments, unread };
}

/** Where the rows stand in the picture is added once the picture has been cut */
const textOfTable = ({ rows, headers, notes }: TableCells): TableText => ({ rows, headers, ...(notes ? { notes } : {}) });

function previousText(blocks: ReadingBlock[], i: number): ReadingBlock | undefined {
  for (let k = i - 1; k >= 0; k--) if (!['figure', 'table', 'footnote'].includes(blocks[k].kind)) return blocks[k];
  return undefined;
}

const clean = (s: string) => plain(s).replace(/\s+/g, ' ').slice(0, 160);
const sentence = (s: string) => (!s || /[.!?:]$/.test(s) ? s : `${s.replace(/[,;]$/, '')}.`);
/** "3.2 Attention" is heard as "3.2, Attention" */
const headingForSpeech = (s: string) => (/\p{Ll}/u.test(s) ? s : s.replace(/(?<=\s)(?:AND|OF|THE|IN|FOR|ON|TO|WITH|BY|A|AN|FROM)(?=\s)/g, (w) => w.toLowerCase())).replace(/\p{Lu}{5,}/gu, (w) => w[0] + w.slice(1).toLowerCase()).replace(/^((?:Appendix\s+)?(?:\d+|[A-Z])(?:\.\d+)*)\.?\s+(?=\S)/, '$1. ');

/** Sentence ends, leaving abbreviations, initials and decimals alone. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  let inMath = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '$') inMath = !inMath;
    if (inMath || !/[.!?]/.test(ch)) continue;
    const tail = text.slice(i + 1).match(/^["”’')\]]*(?:\^[\d*†‡,−–-]+)?\s+(?=["“‘'([]*[\p{Lu}\d$])/u);
    if (!tail) continue;
    const before = text.slice(from, i + 1);
    if (ch === '.' && /(?:^|[\s(])(?:\p{Lu}|al|e\.g|i\.e|cf|vs|Figs?|Eqn?s?|Secs?|Tabs?|Algs?|Refs?|Ref|No|Nos|Dr|Prof|Mr|Mrs|Ms|St|resp|approx|Thm|Lem|Prop|Cor|Def|App|Ch|Vol|pp?)\.$/u.test(before)) continue;
    const end = i + 1 + tail[0].length;
    out.push(text.slice(from, end).trim());
    from = end;
    i = end - 1;
  }
  const rest = text.slice(from).trim();
  if (rest) out.push(rest);
  return out;
}

/** Packs whole sentences into clips. One very long sentence breaks at a comma or a space. */
function cut(text: string, clip: number): string[] {
  const pieces: string[] = [];
  for (const s of splitSentences(text)) {
    const long = s.length > clip * 2 ? breakUp(s, clip * 1.5) : [s];
    for (const p of long) {
      const last = pieces[pieces.length - 1];
      if (last !== undefined && last.length + p.length < clip) pieces[pieces.length - 1] = `${last} ${p}`;
      else pieces.push(p);
    }
  }
  return pieces;
}

function breakUp(s: string, limit: number): string[] {
  const out: string[] = [];
  let current = '';
  // Formulas stay whole
  for (const word of s.match(/(?:\$[^$]*\$|[^\s$])+/g) || []) {
    const full = current.length > limit * 0.6 && /[,;:]$/.test(current);
    if (current && (full || current.length + word.length > limit)) {
      out.push(current);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) out.push(current);
  return out;
}

/** Lets a sentence that mentions "Figure 2" point to its picture. */
function linkFigures(segments: PaperSegment[]): void {
  const named = segments.flatMap((figure) => {
    const mention = figure.assetKey ? mentionOf(figure.figureLabel) : null;
    return mention ? [{ figure, mention, label: `${figure.figureLabel}` }] : [];
  });
  for (const s of segments) {
    if (s.type !== 'prose') continue;
    // The one named first, and "Figure 2—figure supplement 1" rather than "Figure 2"
    const [first] = named
      .flatMap(({ figure, mention, label }) => {
        const m = mention.exec(s.displayText);
        return m ? [{ figure, label, at: m.index, end: m.index + m[0].length }] : [];
      })
      .sort((a, b) => a.at - b.at || Number(b.label.startsWith(`${a.label}—`)) - Number(a.label.startsWith(`${b.label}—`)) || a.end - b.end);
    if (!first) continue;
    s.referencedFigureKey = first.figure.assetKey;
    s.referencedFigureLabel = first.figure.figureLabel;
    s.referencedFigureCaption = first.figure.figureCaption;
  }
}

function chaptersOf(segments: PaperSegment[]): PaperChapter[] {
  // Papers with very many subsections list their sections only
  const starts = (depth: number) => segments.filter((s) => s.type === 'heading' && (s.headingLevel ?? 1) <= depth).length;
  const depth = starts(2) < 95 ? 2 : 1;
  const chapters: PaperChapter[] = [];
  segments.forEach((s, i) => {
    const opens = s.type === 'heading' && (s.headingLevel ?? 1) <= depth;
    if (opens || !chapters.length) {
      if (chapters.length < 100)
        chapters.push({ id: `ch_${chapters.length + 1}`, title: s.chapterTitle, startSegmentIndex: i, endSegmentIndex: i, isBoilerplate: Boolean(s.isBoilerplate) });
    }
    const chapter = chapters[chapters.length - 1];
    chapter.endSegmentIndex = i;
    s.chapterId = chapter.id;
    s.chapterTitle = chapter.title;
  });
  return chapters;
}
