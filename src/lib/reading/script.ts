import type { PaperChapter, PaperSegment, UnreadText } from '../../types/paper';
import type { Box, ReadingBlock, ReadingDocument } from './blocks.ts';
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
export function planCrops(doc: ReadingDocument): Map<ReadingBlock, Crop> {
  const crops = new Map<ReadingBlock, Crop>();
  const counts = { figure: 0, table: 0, equation: 0 };
  for (const b of doc.blocks) {
    if (!b.box || (b.kind !== 'figure' && b.kind !== 'table' && (b.kind !== 'equation' || b.tex))) continue;
    counts[b.kind] += 1;
    crops.set(b, { assetKey: `${b.kind}_${counts[b.kind]}`, kind: b.kind === 'table' ? 'table' : 'figure', page: b.page, box: b.box });
  }
  return crops;
}

/** Turns a paper's blocks into the narration script. Every block ends up in it or in `unread`. */
export function buildScript(doc: ReadingDocument, options: { skipBackMatter: boolean }): PaperScript {
  const crops = planCrops(doc);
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
      pageAssetKey: `page_${b.page}`,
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
          ...(continues && k === 0 ? { continuesBlock: true } : {}),
        });
      });
    }
  });
  return { segments, unread };
}

function previousText(blocks: ReadingBlock[], i: number): ReadingBlock | undefined {
  for (let k = i - 1; k >= 0; k--) if (!['figure', 'table', 'footnote'].includes(blocks[k].kind)) return blocks[k];
  return undefined;
}

const clean = (s: string) => plain(s).replace(/\s+/g, ' ').slice(0, 160);
const sentence = (s: string) => (!s || /[.!?:]$/.test(s) ? s : `${s.replace(/[,;]$/, '')}.`);
/** "3.2 Attention" is heard as "3.2, Attention" */
const headingForSpeech = (s: string) => s.replace(/^((?:Appendix\s+)?(?:\d+|[A-Z])(?:\.\d+)*)\.?\s+(?=\S)/, '$1. ');

/** Sentence ends, leaving abbreviations, initials and decimals alone. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  let inMath = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '$') inMath = !inMath;
    if (inMath || !/[.!?]/.test(ch)) continue;
    const tail = text.slice(i + 1).match(/^["”’')\]]*(?:\^[\d*†‡]+)?\s+(?=["“‘'([]*[\p{Lu}\d$])/u);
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
  const byLabel = new Map(segments.filter((s) => s.figureLabel).map((s) => [s.figureLabel as string, s]));
  for (const s of segments) {
    if (s.type !== 'prose') continue;
    const m = s.displayText.match(/\b(Fig(?:ure|s|ures)?|Tab(?:le|les)?|Algorithm)\.?\s*((?:[A-Z]\.?)?\d+(?:\.\d+)*)/);
    const target = m && byLabel.get(`${/^Fig/.test(m[1]) ? 'Figure' : /^Tab/.test(m[1]) ? 'Table' : 'Algorithm'} ${m[2]}`);
    if (!target?.assetKey) continue;
    s.referencedFigureKey = target.assetKey;
    s.referencedFigureLabel = target.figureLabel;
    s.referencedFigureCaption = target.figureCaption;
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
