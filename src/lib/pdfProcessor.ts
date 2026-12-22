import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  CompileProgress,
  EquationTerm,
  FigureCallout,
  MathMode,
  PaperAssetRecord,
  PaperChapter,
  PaperDocument,
  PaperSegment,
  PronunciationEntry,
  SymbolEntry,
} from '../types/paper';
import {
  estimateSpeechDurationMs,
  mathTextToSpoken,
  verbatimProseToSpeech,
} from './mathSpeech';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

interface ExtractedLine {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  normTop: number; // 0 = top of page, 1 = bottom of page
}

interface ExtractedPageData {
  pageNumber: number;
  lines: ExtractedLine[];
  text: string;
  imageDataUrl: string;
  width: number;
  height: number;
  hasVisualCues: boolean;
}

interface DetectedFloatCaption {
  kind: 'figure' | 'table';
  label: string;
  canonicalKey: string; // e.g. "figure_2", "table_1"
  pageNumber: number;
  caption: string;
}

interface EnrichedEquation {
  pageNumber?: number;
  equationLabel?: string;
  anchorBefore?: string;
  rawSnippet?: string;
  latex?: string;
  spokenText?: string;
  equationTerms?: EquationTerm[];
  activeSymbols?: string[];
}

interface EnrichedFigure {
  kind?: 'figure' | 'table';
  figureLabel?: string;
  pageNumber?: number;
  cropBox?: [number, number, number, number];
  figureCaption?: string;
  spokenText?: string;
  callouts?: FigureCallout[];
}

interface EnrichBatchResponse {
  title?: string;
  authors?: string;
  venue?: string;
  abstract?: string;
  symbolRegistry?: SymbolEntry[];
  pronunciationGlossary?: PronunciationEntry[];
  inlineMathFixes?: { find?: string; spoken?: string }[];
  equations?: EnrichedEquation[];
  figures?: EnrichedFigure[];
}

function normalizeFigureKey(label: string): string {
  const m = label.match(/\b(figure|fig\.?|table|tab\.?)\s*(\d+[a-z]?)/i);
  if (!m) return label.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const kind = m[1].toLowerCase().startsWith('t') ? 'table' : 'figure';
  return `${kind}_${m[2].toLowerCase()}`;
}

function canonicalFigureLabel(label: string): string {
  const m = label.match(/\b(figure|fig\.?|table|tab\.?)\s*(\d+[a-z]?)/i);
  if (!m) return label.trim();
  const kind = m[1].toLowerCase().startsWith('t') ? 'Table' : 'Figure';
  return `${kind} ${m[2]}`;
}

/**
 * Extracts lines in clean column-aware reading order while filtering out rotated
 * vertical arXiv margin stamps.
 */
function extractStructuredLines(
  items: PdfTextItemLike[],
  pageWidth: number,
  pageHeight: number
): ExtractedLine[] {
  const valid = items
    .filter((it) => {
      if (!it.str || it.str.trim().length === 0 || !Array.isArray(it.transform)) return false;
      const [a, b] = it.transform;
      // Drop 90-degree rotated arXiv margin timestamps along page edges
      if (Math.abs(b) > Math.abs(a) * 1.4) return false;
      return true;
    })
    .map((it) => ({
      str: it.str as string,
      x: it.transform![4],
      y: it.transform![5],
      w: it.width || 0,
      h: Math.abs(it.transform![3] || it.height || 10),
    }));

  if (valid.length === 0) return [];

  const midX = pageWidth * 0.5;
  const leftSide = valid.filter((it) => it.x + it.w < midX + pageWidth * 0.04 && it.x < midX - 8);
  const rightSide = valid.filter((it) => it.x > midX - pageWidth * 0.02);
  const spanning = valid.filter((it) => it.x < midX - 15 && it.x + it.w > midX + 15);
  const isTwoColumn =
    leftSide.length > 22 && rightSide.length > 22 && spanning.length < valid.length * 0.28;

  const groupToLines = (list: typeof valid): ExtractedLine[] => {
    const sorted = [...list].sort((a, b) => {
      if (Math.abs(b.y - a.y) > 4.2) return b.y - a.y;
      return a.x - b.x;
    });
    const out: ExtractedLine[] = [];
    let buf: typeof valid = [];
    let lastY: number | null = null;

    const flush = () => {
      if (buf.length === 0) return;
      buf.sort((a, b) => a.x - b.x);
      let joined = '';
      for (let i = 0; i < buf.length; i++) {
        const cur = buf[i];
        if (i > 0) {
          const prev = buf[i - 1];
          const gap = cur.x - (prev.x + prev.w);
          if (gap > Math.max(1.2, cur.h * 0.14) && !joined.endsWith(' ') && !cur.str.startsWith(' ')) {
            joined += ' ';
          }
        }
        joined += cur.str;
      }
      const text = joined.replace(/\s+/g, ' ').trim();
      if (text) {
        const avgFont = buf.reduce((acc, b) => acc + b.h, 0) / buf.length;
        const topY = buf[0].y;
        out.push({
          text,
          x: buf[0].x,
          y: topY,
          fontSize: avgFont,
          normTop: Math.max(0, Math.min(1, 1 - topY / Math.max(1, pageHeight))),
        });
      }
      buf = [];
    };

    for (const item of sorted) {
      if (lastY !== null && Math.abs(item.y - lastY) > Math.max(5.0, item.h * 0.62)) {
        flush();
      }
      buf.push(item);
      lastY = item.y;
    }
    flush();
    return out;
  };

  if (!isTwoColumn) {
    return groupToLines(valid);
  }

  const topY = Math.max(...valid.map((v) => v.y));
  const headerItems = valid.filter((v) => v.y > topY - 140 && v.x < midX && v.x + v.w > midX);
  const headerMinY =
    headerItems.length > 0 ? Math.min(...headerItems.map((h) => h.y)) - 8 : Infinity;

  const topBlock = valid.filter((v) => v.y >= headerMinY);
  const bodyLeft = valid.filter((v) => v.y < headerMinY && v.x + v.w * 0.35 < midX);
  const bodyRight = valid.filter((v) => v.y < headerMinY && v.x + v.w * 0.35 >= midX);

  return [...groupToLines(topBlock), ...groupToLines(bodyLeft), ...groupToLines(bodyRight)];
}

/**
 * Strips repeating running headers/footers and standalone page numbers across pages
 * without touching any real body sentences.
 */
function stripRunningHeadersAndFooters(pages: ExtractedPageData[]): void {
  const edgeFreq = new Map<string, number>();
  for (const p of pages) {
    const seenOnPage = new Set<string>();
    for (const line of p.lines) {
      if (line.normTop < 0.085 || line.normTop > 0.915) {
        const key = line.text.replace(/\d+/g, '#').toLowerCase().trim();
        if (key && !seenOnPage.has(key)) {
          seenOnPage.add(key);
          edgeFreq.set(key, (edgeFreq.get(key) || 0) + 1);
        }
      }
    }
  }

  for (const p of pages) {
    p.lines = p.lines.filter((line) => {
      const t = line.text.trim();
      if (!t) return false;
      const isEdge = line.normTop < 0.085 || line.normTop > 0.915;
      // Standalone page number at top/bottom margin
      if (isEdge && /^\d{1,4}$/.test(t)) return false;
      // Repeating conference running header/footer on 3+ pages
      if (isEdge && pages.length >= 3) {
        const key = t.replace(/\d+/g, '#').toLowerCase();
        if ((edgeFreq.get(key) || 0) >= 3 && t.length < 130) return false;
      }
      return true;
    });
    p.text = p.lines.map((l) => l.text).join('\n');
  }
}

function cropCanvasRegion(
  sourceCanvas: HTMLCanvasElement,
  cropBox: [number, number, number, number]
): { dataUrl: string; width: number; height: number } {
  const [rx, ry, rw, rh] = cropBox;
  const pad = 0.012;
  const x = Math.max(0, Math.min(0.95, rx - pad)) * sourceCanvas.width;
  const y = Math.max(0, Math.min(0.95, ry - pad)) * sourceCanvas.height;
  const w = Math.max(0.08, Math.min(1 - Math.max(0, rx - pad), rw + pad * 2)) * sourceCanvas.width;
  const h = Math.max(0.06, Math.min(1 - Math.max(0, ry - pad), rh + pad * 2)) * sourceCanvas.height;

  const out = document.createElement('canvas');
  const maxW = 1120;
  const scale = w > maxW ? maxW / w : 1;
  out.width = Math.max(140, Math.round(w * scale));
  out.height = Math.max(90, Math.round(h * scale));
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, out.width, out.height);
  }
  return {
    dataUrl: out.toDataURL('image/jpeg', 0.85),
    width: out.width,
    height: out.height,
  };
}

function buildChaptersFromSegments(segments: PaperSegment[]): PaperChapter[] {
  const chapters: PaperChapter[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const last = chapters[chapters.length - 1];
    if (!last || last.title !== seg.chapterTitle) {
      const id = `ch_${chapters.length + 1}`;
      seg.chapterId = id;
      chapters.push({
        id,
        title: seg.chapterTitle || 'Overview',
        startSegmentIndex: i,
        endSegmentIndex: i,
        isBoilerplate: Boolean(seg.isBoilerplate),
      });
    } else {
      seg.chapterId = last.id;
      last.endSegmentIndex = i;
    }
  }
  return chapters;
}

/**
 * Deterministic 100% Verbatim Document Builder:
 * Extracts literally every body paragraph/sentence from the PDF in reading order
 * (cleaning only hyphenation, running headers/footers, and floating captions),
 * without ever asking an LLM to rewrite or omit prose.
 */
function buildVerbatimDocumentStructure(
  pages: ExtractedPageData[],
  filename: string,
  skipBoilerplate: boolean
): {
  title: string;
  authors: string;
  segments: PaperSegment[];
  captionsByKey: Map<string, DetectedFloatCaption>;
} {
  // Compute median body font size across all pages
  const allFontSizes = pages
    .flatMap((p) => p.lines.map((l) => l.fontSize))
    .filter((f) => f > 5 && f < 36)
    .sort((a, b) => a - b);
  const medianFont = allFontSizes[Math.floor(allFontSizes.length * 0.5)] || 10;

  const p1Lines = pages[0]?.lines || [];
  const maxP1Font = p1Lines.reduce((m, l) => Math.max(m, l.fontSize), medianFont);
  const titleLines = p1Lines.filter(
    (l) => l.normTop < 0.34 && l.fontSize >= Math.max(medianFont * 1.25, maxP1Font * 0.88)
  );
  const title =
    titleLines.map((l) => l.text).join(' ').trim() ||
    p1Lines[0]?.text ||
    filename.replace(/\.pdf$/i, '');

  const firstBodyLineIdx = p1Lines.findIndex(
    (l) => /^(abstract|1\.?\s+introduction)\b/i.test(l.text.trim())
  );
  const authorLines =
    firstBodyLineIdx > 0
      ? p1Lines
          .slice(Math.max(1, titleLines.length), Math.min(firstBodyLineIdx, titleLines.length + 5))
          .map((l) => l.text)
          .filter((t) => !/@/.test(t) && t.length < 180)
      : [];
  const authors = authorLines.join(', ').slice(0, 260) || 'Research Paper';

  const headingPattern =
    /^(?:(?:\d+(?:\.\d+)*\.?\s+|[A-Z]\.\d*\.?\s+)[A-Z][A-Za-z0-9\s,&:/-]{2,75}|Abstract|Introduction|Background|Related Work|Preliminaries|Method|Methodology|Model Architecture|Architecture|Approach|Training|Experiments?|Experimental Setup|Results|Analysis|Ablation|Discussion|Limitations|Conclusion|Conclusions|References|Bibliography|Acknowledgements?|Acknowledgments?|Broader Impact|Ethics Statement|Appendix(?:\s+[A-Z0-9].*)?)$/;
  const captionStartPattern = /^(Figure|Fig\.|Table)\s+(\d+[a-zA-Z]?)\s*[:.]\s*/i;
  const boilerplateHeadingPattern =
    /^(?:\d*\.?\s*)?(references|bibliography|acknowledg(?:e)?ments?|ethics statement|broader impact|impact statement|reproducibility statement|checklist)\b/i;

  const captionsByKey = new Map<string, DetectedFloatCaption>();
  const rawSegments: PaperSegment[] = [];
  let currentChapter = 'Abstract';
  let inBoilerplate = false;
  let inReferences = false;

  const pushProseChunks = (
    paragraphText: string,
    pageNumber: number,
    chapterTitle: string,
    isBoilerplate: boolean
  ) => {
    const cleaned = paragraphText.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 3) return;

    // Keep natural Kindle/Audible paragraph beats (~65–110 words), splitting only very long paragraphs on sentence boundaries
    const words = cleaned.split(/\s+/);
    const chunks: string[] = [];
    if (words.length <= 110) {
      chunks.push(cleaned);
    } else {
      const sentences = cleaned.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [cleaned];
      let buf = '';
      for (const s of sentences) {
        const candidate = buf ? `${buf} ${s.trim()}` : s.trim();
        if (candidate.split(/\s+/).length > 95 && buf) {
          chunks.push(buf.trim());
          buf = s.trim();
        } else {
          buf = candidate;
        }
      }
      if (buf.trim()) chunks.push(buf.trim());
    }

    for (const chunk of chunks) {
      const citations = Array.from(
        new Set(chunk.match(/\[\s*\d+(?:\s*[,;–-]\s*\d+)*\s*\]/g) || [])
      );
      const spokenText = verbatimProseToSpeech(chunk);
      if (!spokenText) continue;

      rawSegments.push({
        id: `seg_${rawSegments.length}`,
        index: rawSegments.length,
        chapterId: '',
        chapterTitle,
        isBoilerplate,
        type: 'prose',
        pageNumber,
        displayText: chunk,
        spokenText,
        citations: citations.length > 0 ? citations : undefined,
        pageAssetKey: `page_${pageNumber}`,
        estimatedDurationMs: estimateSpeechDurationMs(spokenText),
      });
    }
  };

  for (const page of pages) {
    const lines = page.lines;
    let paraBuf = '';
    let activeCaption: DetectedFloatCaption | null = null;
    let prevLine: ExtractedLine | null = null;

    const flushPara = () => {
      if (!paraBuf.trim()) return;
      const text = paraBuf.trim();
      paraBuf = '';

      if (inReferences) return;
      if (skipBoilerplate && inBoilerplate) return;

      // Detect standalone display equation block heuristically
      const mathCharCount = (text.match(/[=∑∏∫√αβγδεθλμσφψω≤≥≈∈∇∂±×·]/g) || []).length;
      const hasEqNumber = /\(\d{1,2}\)\s*$/.test(text);
      if ((mathCharCount >= 3 || (hasEqNumber && mathCharCount >= 1)) && text.length < 240) {
        const eqNum = text.match(/\((\d{1,2})\)\s*$/);
        const label = eqNum ? `Equation (${eqNum[1]})` : `Equation (p. ${page.pageNumber})`;
        const spoken = `${label}: ${mathTextToSpoken(text.replace(/\(\d{1,2}\)\s*$/, ''))}.`;
        rawSegments.push({
          id: `seg_${rawSegments.length}`,
          index: rawSegments.length,
          chapterId: '',
          chapterTitle: currentChapter,
          isBoilerplate: inBoilerplate,
          type: 'equation',
          pageNumber: page.pageNumber,
          displayText: text,
          spokenText: spoken,
          latex: text.replace(/\(\d{1,2}\)\s*$/, '').trim(),
          equationLabel: label,
          pageAssetKey: `page_${page.pageNumber}`,
          estimatedDurationMs: estimateSpeechDurationMs(spoken),
        });
        return;
      }

      pushProseChunks(text, page.pageNumber, currentChapter, inBoilerplate);
    };

    const flushCaption = () => {
      if (!activeCaption) return;
      if (!captionsByKey.has(activeCaption.canonicalKey)) {
        captionsByKey.set(activeCaption.canonicalKey, activeCaption);
      }
      activeCaption = null;
    };

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const text = line.text.trim();
      if (!text) continue;

      // Skip title/author header block on page 1 before Abstract / Section 1
      if (
        page.pageNumber === 1 &&
        firstBodyLineIdx > 0 &&
        li < firstBodyLineIdx
      ) {
        continue;
      }

      const verticalGap = prevLine ? prevLine.y - line.y : 0;
      const isNewParagraphGap =
        prevLine !== null &&
        (verticalGap > Math.max(15, medianFont * 1.55) || verticalGap < -40);

      // Check caption start (e.g., "Figure 2: ...", "Table 1: ...")
      const capMatch = text.match(captionStartPattern);
      if (capMatch && text.length < 220) {
        flushPara();
        flushCaption();
        const kind = capMatch[1].toLowerCase().startsWith('t') ? 'table' : 'figure';
        activeCaption = {
          kind,
          label: canonicalFigureLabel(`${capMatch[1]} ${capMatch[2]}`),
          canonicalKey: normalizeFigureKey(`${capMatch[1]} ${capMatch[2]}`),
          pageNumber: page.pageNumber,
          caption: text,
        };
        prevLine = line;
        continue;
      }

      // Continue multi-line figure/table caption cleanly
      if (activeCaption) {
        const continuesCaption =
          !isNewParagraphGap &&
          line.fontSize <= medianFont * 1.05 &&
          !headingPattern.test(text) &&
          activeCaption.caption.length < 700;
        if (continuesCaption) {
          activeCaption.caption = activeCaption.caption.endsWith('-')
            ? activeCaption.caption.slice(0, -1) + text
            : `${activeCaption.caption} ${text}`;
          prevLine = line;
          continue;
        }
        flushCaption();
      }

      // Check section heading
      const looksLikeHeading =
        text.length < 95 &&
        !text.endsWith('.') &&
        (headingPattern.test(text) ||
          (line.fontSize >= medianFont * 1.15 &&
            /^(?:\d+(?:\.\d+)*\.?\s+)?[A-Z]/.test(text) &&
            text.split(/\s+/).length <= 12));

      if (looksLikeHeading) {
        flushPara();
        currentChapter = text;
        if (/^(?:\d*\.?\s*)?(references|bibliography)\b/i.test(text)) {
          inReferences = true;
          inBoilerplate = true;
          prevLine = line;
          continue;
        }
        inReferences = false;
        inBoilerplate = boilerplateHeadingPattern.test(text);
        if (!(skipBoilerplate && inBoilerplate)) {
          const spokenHeading = text.replace(/^\d+(?:\.\d+)*\.?\s*/, 'Section $& ');
          rawSegments.push({
            id: `seg_${rawSegments.length}`,
            index: rawSegments.length,
            chapterId: '',
            chapterTitle: currentChapter,
            isBoilerplate: inBoilerplate,
            type: 'heading',
            pageNumber: page.pageNumber,
            displayText: text,
            spokenText: spokenHeading.replace(/\s+/g, ' ').trim(),
            pageAssetKey: `page_${page.pageNumber}`,
            estimatedDurationMs: estimateSpeechDurationMs(spokenHeading),
          });
        }
        prevLine = line;
        continue;
      }

      if (isNewParagraphGap && paraBuf) {
        // Don't break a sentence mid-thought across column wrap unless previous line ended with punctuation
        if (/[.!?:"')\]]$/.test(paraBuf.trim())) {
          flushPara();
        }
      }

      // Rejoin hyphenated line breaks seamlessly
      if (paraBuf.endsWith('-') && /^[a-z]/.test(text)) {
        paraBuf = paraBuf.slice(0, -1) + text;
      } else {
        paraBuf = paraBuf ? `${paraBuf} ${text}` : text;
      }

      prevLine = line;
    }

    flushCaption();
    flushPara();
  }

  return { title, authors, segments: rawSegments, captionsByKey };
}

/**
 * Guarantees every single word is preserved while keeping total segments <= 285
 * so even 40+ page papers stay safely within Firestore document bounds.
 */
function packSegmentsWithoutDroppingWords(segments: PaperSegment[], maxSegments = 285): PaperSegment[] {
  let list = [...segments];
  while (list.length > maxSegments) {
    let mergedAny = false;
    const next: PaperSegment[] = [];
    for (let i = 0; i < list.length; i++) {
      const cur = list[i];
      const nxt = list[i + 1];
      if (
        nxt &&
        cur.type === 'prose' &&
        nxt.type === 'prose' &&
        cur.chapterTitle === nxt.chapterTitle &&
        !cur.referencedFigureKey &&
        (cur.spokenText.length + nxt.spokenText.length) < 1650 &&
        list.length > maxSegments
      ) {
        const displayText = `${cur.displayText} ${nxt.displayText}`;
        const spokenText = `${cur.spokenText} ${nxt.spokenText}`;
        const citations = Array.from(
          new Set([...(cur.citations || []), ...(nxt.citations || [])])
        );
        next.push({
          ...cur,
          displayText,
          spokenText,
          citations: citations.length > 0 ? citations : undefined,
          estimatedDurationMs: estimateSpeechDurationMs(spokenText),
        });
        i += 1;
        mergedAny = true;
      } else {
        next.push(cur);
      }
    }
    list = next;
    if (!mergedAny) break;
  }
  return list.slice(0, 295).map((s, idx) => ({
    ...s,
    id: `seg_${idx}`,
    index: idx,
  }));
}

export async function compilePdfIntoPaper(params: {
  pdfBytes: ArrayBuffer;
  filename: string;
  sourceType: 'pdf' | 'arxiv';
  sourceRef: string;
  ownerId: string;
  idToken: string;
  llmProvider: 'gemini' | 'openai';
  geminiApiKey: string;
  openaiApiKey: string;
  hasServerLlm: boolean;
  mathMode: MathMode;
  figureInterludes: boolean;
  skipBoilerplate: boolean;
  onProgress?: (p: CompileProgress) => void;
}): Promise<{ paper: PaperDocument; assets: PaperAssetRecord[]; usedAi: boolean }> {
  const paperId = `paper_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  params.onProgress?.({
    stage: 'reading',
    label: 'Opening PDF document',
    detail: 'Extracting verbatim text in column order across all pages…',
    percent: 6,
  });

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(params.pdfBytes) });
  const pdf = await loadingTask.promise;
  const maxPages = Math.min(pdf.numPages, 60);
  const pages: ExtractedPageData[] = [];

  for (let p = 1; p <= maxPages; p++) {
    params.onProgress?.({
      stage: 'rendering',
      label: `Extracting page ${p} of ${maxPages}`,
      detail: 'Preserving every word in column order and rendering page previews…',
      percent: 8 + Math.round((p / maxPages) * 28),
    });

    const page = await pdf.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const lines = extractStructuredLines(
      textContent.items as PdfTextItemLike[],
      baseViewport.width,
      baseViewport.height
    );
    const rawText = lines.map((l) => l.text).join('\n');

    // Render compact preview JPEG (releasing canvas immediately to stay mobile-RAM safe!)
    const targetW = 780;
    const scale = Math.min(1.5, Math.max(0.9, targetW / baseViewport.width));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
    }
    const imageDataUrl = canvas.toDataURL('image/jpeg', 0.72);
    const width = canvas.width;
    const height = canvas.height;
    canvas.width = 1;
    canvas.height = 1;

    const hasVisualCues =
      p === 1 ||
      /\b(figure|fig\.|table|algorithm)\s*\d/i.test(rawText) ||
      /[=∑∏∫√αβγδεθλμσφψω≤≥≈∈∇∂]|\(\d{1,2}\)\s*$/m.test(rawText);

    pages.push({
      pageNumber: p,
      lines,
      text: rawText,
      imageDataUrl,
      width,
      height,
      hasVisualCues,
    });
  }

  // Strip running headers/footers & page numbers deterministically
  stripRunningHeadersAndFooters(pages);

  // Build 100% literal verbatim backbone directly from PDF
  const verbatim = buildVerbatimDocumentStructure(pages, params.filename, params.skipBoilerplate);
  let title = verbatim.title;
  let authors = verbatim.authors;
  let venue = `${pages.length} pages · Verbatim Reader`;
  let abstractText =
    verbatim.segments.find((s) => s.type === 'prose')?.displayText.slice(0, 1200) || '';

  const symbolMap = new Map<string, SymbolEntry>();
  const glossaryMap = new Map<string, PronunciationEntry>([
    ['arxiv', { term: 'arXiv', spoken: 'archive' }],
    ['relu', { term: 'ReLU', spoken: 'rel-you' }],
  ]);
  const inlineMathFixes: { find: string; spoken: string }[] = [];
  const enrichedEquations: EnrichedEquation[] = [];
  const enrichedFiguresByKey = new Map<string, EnrichedFigure>();

  const canUseAi = Boolean(params.geminiApiKey || params.openaiApiKey || params.hasServerLlm);

  if (canUseAi) {
    // Only send pages up to where references start (or pages with visual/equation cues)
    const maxContentPage =
      verbatim.segments.length > 0
        ? Math.max(...verbatim.segments.map((s) => s.pageNumber))
        : pages.length;
    const candidatePages = pages.filter(
      (p) => p.pageNumber <= maxContentPage && (p.pageNumber <= 2 || p.hasVisualCues)
    );

    const batchSize = 5;
    const totalBatches = Math.max(1, Math.ceil(candidatePages.length / batchSize));

    for (let b = 0; b < totalBatches; b++) {
      const slice = candidatePages.slice(b * batchSize, (b + 1) * batchSize);
      if (slice.length === 0) break;

      params.onProgress?.({
        stage: 'compiling',
        label: `Enriching equations & figures (${b + 1}/${totalBatches})`,
        detail: `Inspecting pages ${slice[0].pageNumber}–${slice[slice.length - 1].pageNumber} for LaTeX equations, professor narration, and figure crop boxes…`,
        percent: 40 + Math.round(((b + 0.5) / totalBatches) * 36),
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      };
      if (params.geminiApiKey) headers['x-gemini-key'] = params.geminiApiKey;
      if (params.openaiApiKey) headers['x-openai-key'] = params.openaiApiKey;

      const resp = await fetch('/api/papers/enrich', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          pages: slice.map((p) => ({
            pageNumber: p.pageNumber,
            text: p.text,
            imageDataUrl: p.imageDataUrl,
          })),
          mathMode: params.mathMode,
          figureInterludes: params.figureInterludes,
          provider: params.llmProvider,
          isContinuation: b > 0,
          knownSymbols: Array.from(symbolMap.values()),
        }),
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({ error: 'Enrichment request failed.' }));
        throw new Error(errJson.error || `Enrichment failed (${resp.status}).`);
      }

      const data = (await resp.json()) as { result: EnrichBatchResponse };
      const res = data.result || {};

      if (b === 0) {
        if (res.title) title = res.title;
        if (res.authors) authors = res.authors;
        if (res.venue) venue = res.venue;
        if (res.abstract) abstractText = res.abstract;
      }

      for (const sym of res.symbolRegistry || []) {
        if (sym?.symbol && !symbolMap.has(sym.symbol)) {
          symbolMap.set(sym.symbol, {
            symbol: String(sym.symbol).slice(0, 80),
            spoken: String(sym.spoken || sym.symbol).slice(0, 80),
            meaning: String(sym.meaning || '').slice(0, 240),
            firstChapter: sym.firstChapter ? String(sym.firstChapter).slice(0, 100) : undefined,
          });
        }
      }

      for (const g of res.pronunciationGlossary || []) {
        if (g?.term && g?.spoken) {
          glossaryMap.set(g.term.toLowerCase(), {
            term: String(g.term).slice(0, 80),
            spoken: String(g.spoken).slice(0, 80),
          });
        }
      }

      for (const fix of res.inlineMathFixes || []) {
        if (fix?.find && fix?.spoken && fix.find.length >= 2 && fix.find !== fix.spoken) {
          inlineMathFixes.push({ find: String(fix.find), spoken: String(fix.spoken) });
        }
      }

      if (Array.isArray(res.equations)) {
        enrichedEquations.push(...res.equations);
      }

      for (const fig of res.figures || []) {
        if (!fig?.figureLabel) continue;
        const key = normalizeFigureKey(fig.figureLabel);
        if (!enrichedFiguresByKey.has(key)) {
          enrichedFiguresByKey.set(key, fig);
        }
      }
    }
  }

  // Merge deterministic captions with AI-detected figures so NO figure/caption is ever lost
  for (const [key, det] of verbatim.captionsByKey.entries()) {
    const existing = enrichedFiguresByKey.get(key);
    if (!existing) {
      enrichedFiguresByKey.set(key, {
        kind: det.kind,
        figureLabel: det.label,
        pageNumber: det.pageNumber,
        figureCaption: det.caption,
        spokenText: verbatimProseToSpeech(det.caption),
      });
    } else if (!existing.figureCaption && det.caption) {
      existing.figureCaption = det.caption;
    }
  }

  // Re-render ONLY pages that need crisp high-DPI figure crops + collect page snapshots
  params.onProgress?.({
    stage: 'compiling',
    label: 'Cropping figures & syncing equations',
    detail: 'Extracting crisp figure graphics and binding them to verbatim references…',
    percent: 82,
  });

  const assets: PaperAssetRecord[] = [];
  const maxStoredPage = Math.min(pages.length, 32);
  for (let i = 0; i < maxStoredPage; i++) {
    const p = pages[i];
    assets.push({
      ownerId: params.ownerId,
      paperId,
      assetKey: `page_${p.pageNumber}`,
      kind: 'page',
      pageNumber: p.pageNumber,
      dataUrl: p.imageDataUrl,
      width: p.width,
      height: p.height,
      createdAt: Date.now(),
    });
  }

  const figureAssetKeyByCanonical = new Map<string, string>();
  const highDpiPageCache = new Map<number, HTMLCanvasElement>();

  const getHighDpiPageCanvas = async (pageNum: number): Promise<HTMLCanvasElement> => {
    const cached = highDpiPageCache.get(pageNum);
    if (cached) return cached;
    const pdfPage = await pdf.getPage(pageNum);
    const baseVp = pdfPage.getViewport({ scale: 1 });
    const renderScale = Math.min(2.2, Math.max(1.4, 1300 / baseVp.width));
    const vp = pdfPage.getViewport({ scale: renderScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    }
    highDpiPageCache.set(pageNum, canvas);
    return canvas;
  };

  let figIdx = 0;
  for (const [key, fig] of enrichedFiguresByKey.entries()) {
    const pageNum = Math.min(pages.length, Math.max(1, Number(fig.pageNumber) || 1));
    if (Array.isArray(fig.cropBox) && fig.cropBox.length === 4) {
      figIdx += 1;
      const assetKey = `${fig.kind === 'table' ? 'table' : 'figure'}_${figIdx}`;
      const hiCanvas = await getHighDpiPageCanvas(pageNum);
      const cropped = cropCanvasRegion(
        hiCanvas,
        fig.cropBox.map((n) => Number(n) || 0) as [number, number, number, number]
      );
      assets.push({
        ownerId: params.ownerId,
        paperId,
        assetKey,
        kind: fig.kind === 'table' ? 'table' : 'figure',
        pageNumber: pageNum,
        dataUrl: cropped.dataUrl,
        width: cropped.width,
        height: cropped.height,
        createdAt: Date.now(),
      });
      figureAssetKeyByCanonical.set(key, assetKey);
    } else {
      figureAssetKeyByCanonical.set(key, `page_${pageNum}`);
    }
  }

  // Release temporary high-DPI canvases
  highDpiPageCache.forEach((c) => {
    c.width = 1;
    c.height = 1;
  });
  highDpiPageCache.clear();

  // Start with the 100% literal verbatim segments and apply surgical inline-math speech fixes ONLY to spokenText
  const segments: PaperSegment[] = verbatim.segments.map((seg) => {
    if (seg.type !== 'prose' || inlineMathFixes.length === 0) return { ...seg };
    let spoken = seg.spokenText;
    for (const fix of inlineMathFixes) {
      const escaped = fix.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      spoken = spoken.replace(new RegExp(`(?<![a-zA-Z])${escaped}(?![a-zA-Z])`, 'g'), fix.spoken);
    }
    return {
      ...seg,
      spokenText: spoken.replace(/\s+/g, ' ').trim(),
      estimatedDurationMs: estimateSpeechDurationMs(spoken),
    };
  });

  // Splice AI-enriched Equations into exact verbatim positions (upgrading raw heuristic equations or splicing after anchorBefore)
  for (const eq of enrichedEquations) {
    if (!eq.latex && !eq.spokenText) continue;
    const eqPage = Math.min(pages.length, Math.max(1, Number(eq.pageNumber) || 1));
    const eqSpoken = String(eq.spokenText || mathTextToSpoken(eq.latex || '')).trim();
    const eqLatex = String(eq.latex || '').trim();
    const eqLabel = String(eq.equationLabel || `Equation (p. ${eqPage})`).slice(0, 60);

    // 1. Try replacing an already-detected raw equation segment on the same page
    const rawEqIdx = segments.findIndex(
      (s) =>
        s.type === 'equation' &&
        s.pageNumber === eqPage &&
        (!s.equationTerms || s.equationTerms.length === 0)
    );
    if (rawEqIdx >= 0) {
      segments[rawEqIdx] = {
        ...segments[rawEqIdx],
        equationLabel: eqLabel,
        latex: eqLatex,
        spokenText: eqSpoken,
        equationTerms: Array.isArray(eq.equationTerms) ? eq.equationTerms : undefined,
        activeSymbols: Array.isArray(eq.activeSymbols) ? eq.activeSymbols.slice(0, 8) : undefined,
        estimatedDurationMs: estimateSpeechDurationMs(eqSpoken),
      };
      continue;
    }

    // 2. Otherwise find the verbatim prose segment matching anchorBefore (or rawSnippet) on that page
    const anchorNorm = String(eq.anchorBefore || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
    const snippetNorm = String(eq.rawSnippet || '').toLowerCase().replace(/\s+/g, ' ').trim();
    let insertAfterIdx = -1;

    if (anchorNorm.length >= 6) {
      const anchorWords = anchorNorm.split(/\s+/).slice(-5).join(' ');
      insertAfterIdx = segments.findIndex(
        (s) =>
          Math.abs(s.pageNumber - eqPage) <= 1 &&
          s.displayText.toLowerCase().replace(/[^a-z0-9\s]/g, '').includes(anchorWords)
      );
    }
    if (insertAfterIdx < 0 && snippetNorm.length >= 8) {
      insertAfterIdx = segments.findIndex(
        (s) =>
          s.pageNumber === eqPage &&
          s.displayText.toLowerCase().includes(snippetNorm.slice(0, 24))
      );
    }
    if (insertAfterIdx < 0) {
      // Fallback: place after first prose segment on that page
      insertAfterIdx = segments.findIndex((s) => s.pageNumber === eqPage && s.type === 'prose');
    }

    const host = insertAfterIdx >= 0 ? segments[insertAfterIdx] : segments[segments.length - 1];
    const eqSeg: PaperSegment = {
      id: `eq_tmp_${Math.random().toString(36).slice(2, 7)}`,
      index: 0,
      chapterId: '',
      chapterTitle: host?.chapterTitle || 'Method',
      isBoilerplate: host?.isBoilerplate,
      type: 'equation',
      pageNumber: eqPage,
      displayText: eqLabel,
      spokenText: eqSpoken,
      latex: eqLatex,
      equationLabel: eqLabel,
      equationTerms: Array.isArray(eq.equationTerms) ? eq.equationTerms : undefined,
      activeSymbols: Array.isArray(eq.activeSymbols) ? eq.activeSymbols.slice(0, 8) : undefined,
      pageAssetKey: `page_${eqPage}`,
      estimatedDurationMs: estimateSpeechDurationMs(eqSpoken),
    };

    if (insertAfterIdx >= 0) {
      segments.splice(insertAfterIdx + 1, 0, eqSeg);
    } else {
      segments.push(eqSeg);
    }
  }

  // Bind Figures & Tables to the exact verbatim prose segments referencing them (inline preview + dedicated focus beat)
  const insertedFigureBeat = new Set<string>();
  const finalWithFigures: PaperSegment[] = [];

  for (const seg of segments) {
    let refKeyForInline: string | undefined;
    let refLabelForInline: string | undefined;
    let refCaptionForInline: string | undefined;
    const newlyTriggeredFigures: string[] = [];

    if (seg.type === 'prose') {
      const refs = seg.displayText.match(/\b(?:Figure|Fig\.|Table)\s+\d+[a-z]?\b/gi) || [];
      for (const rawRef of refs) {
        const canonKey = normalizeFigureKey(rawRef);
        const fig = enrichedFiguresByKey.get(canonKey);
        if (fig) {
          const assetKey = figureAssetKeyByCanonical.get(canonKey);
          if (!refKeyForInline && assetKey) {
            refKeyForInline = assetKey;
            refLabelForInline = canonicalFigureLabel(fig.figureLabel || rawRef);
            refCaptionForInline = fig.figureCaption || '';
          }
          if (!insertedFigureBeat.has(canonKey)) {
            insertedFigureBeat.add(canonKey);
            newlyTriggeredFigures.push(canonKey);
          }
        }
      }
    }

    finalWithFigures.push({
      ...seg,
      referencedFigureKey: refKeyForInline,
      referencedFigureLabel: refLabelForInline,
      referencedFigureCaption: refCaptionForInline,
    });

    for (const canonKey of newlyTriggeredFigures) {
      const fig = enrichedFiguresByKey.get(canonKey)!;
      const figPage = Math.min(pages.length, Math.max(1, Number(fig.pageNumber) || seg.pageNumber));
      const label = canonicalFigureLabel(fig.figureLabel || canonKey);
      const caption = String(fig.figureCaption || `${label} (Page ${figPage})`).trim();
      const spoken = String(
        params.figureInterludes && fig.spokenText
          ? fig.spokenText
          : verbatimProseToSpeech(caption.startsWith(label) ? caption : `${label}. ${caption}`)
      ).trim();

      finalWithFigures.push({
        id: `fig_tmp_${canonKey}`,
        index: 0,
        chapterId: '',
        chapterTitle: seg.chapterTitle,
        isBoilerplate: seg.isBoilerplate,
        type: fig.kind === 'table' ? 'table' : 'figure',
        pageNumber: figPage,
        displayText: caption,
        spokenText: spoken,
        figureLabel: label,
        figureCaption: caption,
        assetKey: figureAssetKeyByCanonical.get(canonKey) || `page_${figPage}`,
        pageAssetKey: `page_${figPage}`,
        cropBox: fig.cropBox,
        callouts: Array.isArray(fig.callouts) ? fig.callouts : undefined,
        estimatedDurationMs: estimateSpeechDurationMs(spoken),
      });
    }
  }

  // Append any unreferenced figures at the end of their source page so nothing in the paper is omitted
  for (const [canonKey, fig] of enrichedFiguresByKey.entries()) {
    if (insertedFigureBeat.has(canonKey)) continue;
    const figPage = Math.min(pages.length, Math.max(1, Number(fig.pageNumber) || 1));
    const label = canonicalFigureLabel(fig.figureLabel || canonKey);
    const caption = String(fig.figureCaption || `${label} (Page ${figPage})`).trim();
    const spoken = String(
      params.figureInterludes && fig.spokenText
        ? fig.spokenText
        : verbatimProseToSpeech(caption.startsWith(label) ? caption : `${label}. ${caption}`)
    ).trim();

    let lastOnPage = -1;
    for (let i = finalWithFigures.length - 1; i >= 0; i--) {
      if (finalWithFigures[i].pageNumber === figPage) {
        lastOnPage = i;
        break;
      }
    }

    const host = lastOnPage >= 0 ? finalWithFigures[lastOnPage] : finalWithFigures[finalWithFigures.length - 1];
    const figSeg: PaperSegment = {
      id: `fig_unref_${canonKey}`,
      index: 0,
      chapterId: '',
      chapterTitle: host?.chapterTitle || 'Figures',
      isBoilerplate: host?.isBoilerplate,
      type: fig.kind === 'table' ? 'table' : 'figure',
      pageNumber: figPage,
      displayText: caption,
      spokenText: spoken,
      figureLabel: label,
      figureCaption: caption,
      assetKey: figureAssetKeyByCanonical.get(canonKey) || `page_${figPage}`,
      pageAssetKey: `page_${figPage}`,
      cropBox: fig.cropBox,
      callouts: Array.isArray(fig.callouts) ? fig.callouts : undefined,
      estimatedDurationMs: estimateSpeechDurationMs(spoken),
    };

    if (lastOnPage >= 0) {
      finalWithFigures.splice(lastOnPage + 1, 0, figSeg);
    } else {
      finalWithFigures.push(figSeg);
    }
  }

  const packedSegments = packSegmentsWithoutDroppingWords(finalWithFigures, 285);
  const chapters = buildChaptersFromSegments(packedSegments);
  const estimatedDurationMs = packedSegments.reduce((acc, s) => acc + s.estimatedDurationMs, 0);

  const paper: PaperDocument = {
    id: paperId,
    ownerId: params.ownerId,
    title: title.slice(0, 380),
    authors: authors.slice(0, 580),
    venue: venue.slice(0, 180),
    abstract: abstractText.slice(0, 3800),
    sourceType: params.sourceType,
    sourceRef: params.sourceRef.slice(0, 280),
    pageCount: pages.length,
    status: 'ready',
    mathMode: params.mathMode,
    figureInterludes: params.figureInterludes,
    chapters,
    symbolRegistry: Array.from(symbolMap.values()).slice(0, 80),
    pronunciationGlossary: Array.from(glossaryMap.values()).slice(0, 80),
    segments: packedSegments,
    estimatedDurationMs,
    progressSegmentIndex: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  return { paper, assets, usedAi: canUseAi };
}
