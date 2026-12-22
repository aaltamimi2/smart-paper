import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  CompileProgress,
  MathMode,
  PaperAssetRecord,
  PaperChapter,
  PaperDocument,
  PaperSegment,
  PronunciationEntry,
  SymbolEntry,
} from '../types/paper';
import { estimateSpeechDurationMs, mathTextToSpoken } from './mathSpeech';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface ExtractedPage {
  pageNumber: number;
  text: string;
  imageDataUrl: string;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

/**
 * Extracts clean reading-order text from a PDF page, detecting 2-column academic
 * layouts so left column is read completely before right column.
 */
function extractColumnAwareText(items: PdfTextItemLike[], pageWidth: number): string {
  const valid = items
    .filter((it) => it.str && it.str.trim().length > 0 && Array.isArray(it.transform))
    .map((it) => ({
      str: it.str as string,
      x: it.transform![4],
      y: it.transform![5],
      w: it.width || 0,
      h: Math.abs(it.transform![3] || it.height || 10),
    }));

  if (valid.length === 0) return '';

  const midX = pageWidth * 0.5;
  const leftSide = valid.filter((it) => it.x + it.w < midX + pageWidth * 0.04 && it.x < midX - 8);
  const rightSide = valid.filter((it) => it.x > midX - pageWidth * 0.02);
  const spanning = valid.filter(
    (it) => it.x < midX - 15 && it.x + it.w > midX + 15
  );

  const isTwoColumn =
    leftSide.length > 22 && rightSide.length > 22 && spanning.length < valid.length * 0.25;

  const groupLines = (list: typeof valid): string => {
    const sorted = [...list].sort((a, b) => {
      if (Math.abs(b.y - a.y) > 4.5) return b.y - a.y;
      return a.x - b.x;
    });
    const lines: string[] = [];
    let curLine: string[] = [];
    let lastY: number | null = null;
    for (const item of sorted) {
      if (lastY !== null && Math.abs(item.y - lastY) > Math.max(5.5, item.h * 0.65)) {
        lines.push(curLine.join(' ').replace(/\s+/g, ' ').trim());
        curLine = [];
      }
      curLine.push(item.str);
      lastY = item.y;
    }
    if (curLine.length > 0) {
      lines.push(curLine.join(' ').replace(/\s+/g, ' ').trim());
    }
    return lines
      .join('\n')
      .replace(/-\n([a-z])/g, '$1')
      .replace(/\n{3,}/g, '\n\n');
  };

  if (!isTwoColumn) {
    return groupLines(valid);
  }

  // Keep full-width title/abstract headers at top, then left column, then right column
  const topY = Math.max(...valid.map((v) => v.y));
  const headerItems = valid.filter((v) => v.y > topY - 120 && v.x < midX && v.x + v.w > midX);
  const headerMinY = headerItems.length > 0 ? Math.min(...headerItems.map((h) => h.y)) - 8 : Infinity;

  const topBlock = valid.filter((v) => v.y >= headerMinY);
  const bodyLeft = valid.filter((v) => v.y < headerMinY && v.x + v.w * 0.3 < midX);
  const bodyRight = valid.filter((v) => v.y < headerMinY && v.x + v.w * 0.3 >= midX);

  return [groupLines(topBlock), groupLines(bodyLeft), groupLines(bodyRight)]
    .filter(Boolean)
    .join('\n\n');
}

function cropCanvasRegion(
  sourceCanvas: HTMLCanvasElement,
  cropBox: [number, number, number, number]
): { dataUrl: string; width: number; height: number } {
  const [rx, ry, rw, rh] = cropBox;
  const x = Math.max(0, Math.min(0.95, rx)) * sourceCanvas.width;
  const y = Math.max(0, Math.min(0.95, ry)) * sourceCanvas.height;
  const w = Math.max(0.08, Math.min(1 - rx, rw)) * sourceCanvas.width;
  const h = Math.max(0.06, Math.min(1 - ry, rh)) * sourceCanvas.height;

  const out = document.createElement('canvas');
  const maxW = 1080;
  const scale = w > maxW ? maxW / w : 1;
  out.width = Math.max(120, Math.round(w * scale));
  out.height = Math.max(80, Math.round(h * scale));
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, out.width, out.height);
  }
  return {
    dataUrl: out.toDataURL('image/jpeg', 0.84),
    width: out.width,
    height: out.height,
  };
}

/**
 * Extracts text and renders crisp offscreen canvases for every page of a PDF
 * (caps at 24 pages to keep processing responsive and mobile-friendly).
 */
export async function extractPdfPages(
  pdfBytes: ArrayBuffer,
  onProgress?: (p: CompileProgress) => void
): Promise<{ pages: ExtractedPage[]; totalPdfPages: number }> {
  onProgress?.({
    stage: 'reading',
    label: 'Reading PDF structure',
    detail: 'Parsing pages, columns, and embedded typography…',
    percent: 10,
  });

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  const pdf = await loadingTask.promise;
  const totalPdfPages = pdf.numPages;
  const maxPages = Math.min(totalPdfPages, 24);
  const pages: ExtractedPage[] = [];

  for (let p = 1; p <= maxPages; p++) {
    onProgress?.({
      stage: 'rendering',
      label: `Extracting page ${p} of ${maxPages}`,
      detail: 'Preserving column order and rendering high-DPI page frames for figure cropping…',
      percent: 12 + Math.round((p / maxPages) * 24),
    });

    const page = await pdf.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const text = extractColumnAwareText(
      textContent.items as PdfTextItemLike[],
      baseViewport.width
    );

    // Render at crisp resolution (~1100px wide) so figure crops are sharp
    const targetWidth = 1080;
    const renderScale = Math.min(2.0, Math.max(1.1, targetWidth / baseViewport.width));
    const viewport = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
    }

    // Compact preview for multimodal LLM vision & Annotated Paper view
    const previewCanvas = document.createElement('canvas');
    const previewScale = Math.min(1, 780 / canvas.width);
    previewCanvas.width = Math.round(canvas.width * previewScale);
    previewCanvas.height = Math.round(canvas.height * previewScale);
    const pCtx = previewCanvas.getContext('2d');
    if (pCtx) {
      pCtx.drawImage(canvas, 0, 0, previewCanvas.width, previewCanvas.height);
    }

    pages.push({
      pageNumber: p,
      text,
      imageDataUrl: previewCanvas.toDataURL('image/jpeg', 0.72),
      width: previewCanvas.width,
      height: previewCanvas.height,
      canvas,
    });
  }

  return { pages, totalPdfPages };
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
 * Local fallback compiler so dragging in any PDF works immediately even before adding
 * a Gemini or OpenAI API key.
 */
function compileLocallyFromPages(
  pages: ExtractedPage[],
  filename: string,
  ownerId: string,
  paperId: string,
  sourceType: 'pdf' | 'arxiv',
  sourceRef: string,
  mathMode: MathMode,
  figureInterludes: boolean,
  skipBoilerplate: boolean
): { paper: PaperDocument; assets: PaperAssetRecord[] } {
  const firstLines = (pages[0]?.text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 3);
  const title =
    firstLines[0]?.length > 10 && firstLines[0].length < 220
      ? firstLines[0]
      : filename.replace(/\.pdf$/i, '');

  const segments: PaperSegment[] = [];
  const assets: PaperAssetRecord[] = [];
  const seenFigures = new Set<string>();
  let currentChapter = 'Abstract & Overview';
  let isBoilerplate = false;

  const headingRegex =
    /^(?:(\d+(?:\.\d+)*\.?\s+)[A-Z][A-Za-z0-9\s:-]{2,65}|Abstract|Introduction|Related Work|Background|Method|Methodology|Approach|Experiments?|Results|Discussion|Conclusion|References|Acknowledgements?|Appendix)$/i;

  for (const page of pages) {
    const pageAssetKey = `page_${page.pageNumber}`;
    assets.push({
      ownerId,
      paperId,
      assetKey: pageAssetKey,
      kind: 'page',
      pageNumber: page.pageNumber,
      dataUrl: page.imageDataUrl,
      width: page.width,
      height: page.height,
      createdAt: Date.now(),
    });

    const rawParas = page.text
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter((p) => p.length > 18);

    for (const para of rawParas) {
      if (headingRegex.test(para) && para.length < 85) {
        currentChapter = para;
        isBoilerplate = /^(references|bibliography|acknowledg|ethics|broader impact|appendix)/i.test(
          para
        );
        if (skipBoilerplate && isBoilerplate) continue;
        const spoken = `Section: ${para}.`;
        segments.push({
          id: `seg_${segments.length}`,
          index: segments.length,
          chapterId: '',
          chapterTitle: currentChapter,
          isBoilerplate,
          type: 'heading',
          pageNumber: page.pageNumber,
          displayText: para,
          spokenText: spoken,
          pageAssetKey,
          estimatedDurationMs: estimateSpeechDurationMs(spoken),
        });
        continue;
      }

      if (skipBoilerplate && isBoilerplate) continue;

      // Detect equations heuristically
      const mathSignals = (para.match(/[=∑∏∫√αβγδεθλμσφψω≤≥≈∈∇∂]/g) || []).length;
      if (mathSignals >= 3 && para.length < 220) {
        const spoken = `Looking at this expression: ${mathTextToSpoken(para)}.`;
        segments.push({
          id: `seg_${segments.length}`,
          index: segments.length,
          chapterId: '',
          chapterTitle: currentChapter,
          isBoilerplate,
          type: 'equation',
          pageNumber: page.pageNumber,
          displayText: para,
          spokenText: spoken,
          latex: para,
          equationLabel: `Equation (p. ${page.pageNumber})`,
          pageAssetKey,
          estimatedDurationMs: estimateSpeechDurationMs(spoken),
        });
        continue;
      }

      // Split long paragraphs into natural 40-75 word chunks
      const sentences = para.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [para];
      let buf = '';
      for (const sent of sentences) {
        if ((buf + ' ' + sent).trim().split(/\s+/).length > 68 && buf) {
          pushProseSegment(buf.trim(), page.pageNumber, pageAssetKey);
          buf = sent;
        } else {
          buf = (buf + ' ' + sent).trim();
        }
      }
      if (buf.trim()) {
        pushProseSegment(buf.trim(), page.pageNumber, pageAssetKey);
      }
    }
  }

  function pushProseSegment(text: string, pageNumber: number, pageAssetKey: string) {
    const citations = Array.from(
      new Set(text.match(/\[\d+(?:\s*[,–-]\s*\d+)*\]/g) || [])
    );
    const spokenText = mathTextToSpoken(
      text.replace(/\[\d+(?:\s*[,–-]\s*\d+)*\]/g, '').replace(/\s+/g, ' ').trim()
    );
    if (!spokenText) return;

    segments.push({
      id: `seg_${segments.length}`,
      index: segments.length,
      chapterId: '',
      chapterTitle: currentChapter,
      isBoilerplate,
      type: 'prose',
      pageNumber,
      displayText: text,
      spokenText,
      citations,
      pageAssetKey,
      estimatedDurationMs: estimateSpeechDurationMs(spokenText),
    });

    // Trigger figure/table focus at first reference in prose
    const figRef = text.match(/\b(Figure|Fig\.|Table)\s+(\d+)\b/i);
    if (figRef) {
      const key = `${figRef[1].toLowerCase().startsWith('t') ? 'Table' : 'Figure'} ${figRef[2]}`;
      if (!seenFigures.has(key)) {
        seenFigures.add(key);
        const isTable = key.startsWith('Table');
        const spokenFig = figureInterludes
          ? `Let's pause on ${key} shown here from page ${pageNumber}, illustrating the results just discussed.`
          : `Here is ${key} from page ${pageNumber}.`;
        segments.push({
          id: `seg_${segments.length}`,
          index: segments.length,
          chapterId: '',
          chapterTitle: currentChapter,
          isBoilerplate,
          type: isTable ? 'table' : 'figure',
          pageNumber,
          displayText: `${key} (Page ${pageNumber})`,
          spokenText: spokenFig,
          figureLabel: key,
          figureCaption: `Referenced in ${currentChapter}`,
          assetKey: pageAssetKey,
          pageAssetKey,
          estimatedDurationMs: estimateSpeechDurationMs(spokenFig),
        });
      }
    }
  }

  const finalSegments = segments.slice(0, 140).map((s, idx) => ({
    ...s,
    id: `seg_${idx}`,
    index: idx,
  }));
  const chapters = buildChaptersFromSegments(finalSegments);
  const estimatedDurationMs = finalSegments.reduce((acc, s) => acc + s.estimatedDurationMs, 0);

  const paper: PaperDocument = {
    id: paperId,
    ownerId,
    title,
    authors: firstLines[1]?.slice(0, 200) || 'Uploaded PDF',
    venue: `${pages.length} pages · Local Reader Mode`,
    abstract:
      finalSegments.find((s) => s.type === 'prose')?.displayText.slice(0, 500) ||
      'Compiled locally from PDF text. Add a Gemini or OpenAI key in Settings for multimodal professor math & figure cropping.',
    sourceType,
    sourceRef,
    pageCount: pages.length,
    status: 'ready',
    mathMode,
    figureInterludes,
    chapters,
    symbolRegistry: [],
    pronunciationGlossary: [
      { term: 'arXiv', spoken: 'archive' },
      { term: 'ReLU', spoken: 'rel-you' },
    ],
    segments: finalSegments,
    estimatedDurationMs,
    progressSegmentIndex: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  return { paper, assets };
}

interface RawCompiledBatch {
  title?: string;
  authors?: string;
  venue?: string;
  abstract?: string;
  symbolRegistry?: SymbolEntry[];
  pronunciationGlossary?: PronunciationEntry[];
  segments?: Array<{
    chapterTitle?: string;
    isBoilerplate?: boolean;
    type?: string;
    pageNumber?: number;
    displayText?: string;
    spokenText?: string;
    citations?: string[];
    latex?: string;
    equationLabel?: string;
    equationTerms?: { id?: string; latex?: string; label?: string; spokenCue?: string }[];
    activeSymbols?: string[];
    figureLabel?: string;
    figureCaption?: string;
    cropBox?: [number, number, number, number];
    callouts?: { label?: string; box?: [number, number, number, number]; spokenCue?: string }[];
  }>;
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
  const { pages } = await extractPdfPages(params.pdfBytes, params.onProgress);

  const canUseAi = Boolean(params.geminiApiKey || params.openaiApiKey || params.hasServerLlm);

  if (!canUseAi) {
    params.onProgress?.({
      stage: 'compiling',
      label: 'Compiling paper locally',
      detail: 'Structuring sections, math, and figure cues (add a Gemini/OpenAI key in Settings for full multimodal narration)…',
      percent: 72,
    });
    const local = compileLocallyFromPages(
      pages,
      params.filename,
      params.ownerId,
      paperId,
      params.sourceType,
      params.sourceRef,
      params.mathMode,
      params.figureInterludes,
      params.skipBoilerplate
    );
    return { ...local, usedAi: false };
  }

  // Batch pages (up to 6 pages per multimodal call so output stays richly verbatim & untruncated)
  const batchSize = 6;
  const totalBatches = Math.ceil(pages.length / batchSize);

  let title = params.filename.replace(/\.pdf$/i, '');
  let authors = '';
  let venue = '';
  let abstractText = '';
  const symbolMap = new Map<string, SymbolEntry>();
  const glossaryMap = new Map<string, PronunciationEntry>();
  const rawSegments: NonNullable<RawCompiledBatch['segments']> = [];

  for (let b = 0; b < totalBatches; b++) {
    const slice = pages.slice(b * batchSize, (b + 1) * batchSize);
    params.onProgress?.({
      stage: 'compiling',
      label: `Compiling script & math (batch ${b + 1}/${totalBatches})`,
      detail: `Reading pages ${slice[0].pageNumber}–${slice[slice.length - 1].pageNumber}, translating equations to professor speech, and locating figures…`,
      percent: 38 + Math.round(((b + 0.5) / totalBatches) * 44),
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    };
    if (params.geminiApiKey) headers['x-gemini-key'] = params.geminiApiKey;
    if (params.openaiApiKey) headers['x-openai-key'] = params.openaiApiKey;

    const resp = await fetch('/api/papers/compile', {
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
        skipBoilerplate: params.skipBoilerplate,
        provider: params.llmProvider,
        isContinuation: b > 0,
        knownSymbols: Array.from(symbolMap.values()),
      }),
    });

    if (!resp.ok) {
      const errJson = await resp.json().catch(() => ({ error: 'Compilation request failed.' }));
      throw new Error(errJson.error || `Compilation failed (${resp.status}).`);
    }

    const data = (await resp.json()) as { result: RawCompiledBatch };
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
    if (Array.isArray(res.segments)) {
      rawSegments.push(...res.segments);
    }
  }

  // Save page snapshots (compact JPEG) + crop crisp figures/tables directly from high-DPI page canvases
  const assets: PaperAssetRecord[] = [];
  const pageByNum = new Map<number, ExtractedPage>();
  for (const p of pages) {
    pageByNum.set(p.pageNumber, p);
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

  let figureCounter = 0;
  const segments: PaperSegment[] = [];

  for (const raw of rawSegments) {
    if (!raw) continue;
    const spokenText = String(raw.spokenText || raw.displayText || '').trim();
    const displayText = String(raw.displayText || spokenText).trim();
    if (!spokenText && !raw.latex) continue;

    const validTypes = new Set(['heading', 'prose', 'equation', 'figure', 'table']);
    const type = (validTypes.has(String(raw.type)) ? raw.type : 'prose') as PaperSegment['type'];
    const pageNum = Math.min(pages.length, Math.max(1, Number(raw.pageNumber) || 1));
    const pageAssetKey = `page_${pageNum}`;

    let assetKey: string | undefined;
    if ((type === 'figure' || type === 'table') && pageByNum.has(pageNum)) {
      const sourcePage = pageByNum.get(pageNum)!;
      if (Array.isArray(raw.cropBox) && raw.cropBox.length === 4) {
        figureCounter += 1;
        assetKey = `${type}_${figureCounter}`;
        const cropped = cropCanvasRegion(
          sourcePage.canvas,
          raw.cropBox.map((n) => Number(n) || 0) as [number, number, number, number]
        );
        assets.push({
          ownerId: params.ownerId,
          paperId,
          assetKey,
          kind: type,
          pageNumber: pageNum,
          dataUrl: cropped.dataUrl,
          width: cropped.width,
          height: cropped.height,
          createdAt: Date.now(),
        });
      } else {
        assetKey = pageAssetKey;
      }
    }

    const segIndex = segments.length;
    segments.push({
      id: `seg_${segIndex}`,
      index: segIndex,
      chapterId: '',
      chapterTitle: String(raw.chapterTitle || 'Overview').slice(0, 120),
      isBoilerplate: Boolean(raw.isBoilerplate),
      type,
      pageNumber: pageNum,
      displayText,
      spokenText: spokenText || displayText,
      citations: Array.isArray(raw.citations) ? raw.citations.map(String).slice(0, 12) : undefined,
      latex: raw.latex ? String(raw.latex) : undefined,
      equationLabel: raw.equationLabel ? String(raw.equationLabel).slice(0, 60) : undefined,
      equationTerms: Array.isArray(raw.equationTerms)
        ? raw.equationTerms
            .filter((t) => t && (t.latex || t.label))
            .map((t, ti) => ({
              id: String(t.id || `t${ti + 1}`),
              latex: String(t.latex || ''),
              label: String(t.label || ''),
              spokenCue: String(t.spokenCue || ''),
            }))
        : undefined,
      activeSymbols: Array.isArray(raw.activeSymbols)
        ? raw.activeSymbols.map(String).slice(0, 8)
        : undefined,
      figureLabel: raw.figureLabel ? String(raw.figureLabel).slice(0, 80) : undefined,
      figureCaption: raw.figureCaption ? String(raw.figureCaption).slice(0, 400) : undefined,
      assetKey,
      pageAssetKey,
      cropBox:
        Array.isArray(raw.cropBox) && raw.cropBox.length === 4
          ? (raw.cropBox.map((n) => Number(n) || 0) as [number, number, number, number])
          : undefined,
      callouts: Array.isArray(raw.callouts)
        ? raw.callouts
            .filter((c) => c && Array.isArray(c.box) && c.box.length === 4)
            .map((c) => ({
              label: String(c.label || ''),
              box: c.box!.map((n) => Number(n) || 0) as [number, number, number, number],
              spokenCue: String(c.spokenCue || ''),
            }))
        : undefined,
      estimatedDurationMs: estimateSpeechDurationMs(spokenText || displayText),
    });
  }

  if (segments.length === 0) {
    const fallback = compileLocallyFromPages(
      pages,
      params.filename,
      params.ownerId,
      paperId,
      params.sourceType,
      params.sourceRef,
      params.mathMode,
      params.figureInterludes,
      params.skipBoilerplate
    );
    return { ...fallback, usedAi: false };
  }

  const chapters = buildChaptersFromSegments(segments);
  const estimatedDurationMs = segments.reduce((acc, s) => acc + s.estimatedDurationMs, 0);

  const paper: PaperDocument = {
    id: paperId,
    ownerId: params.ownerId,
    title: title.slice(0, 380),
    authors: (authors || 'Research Paper').slice(0, 580),
    venue: (venue || `${pages.length} pages`).slice(0, 180),
    abstract: (abstractText || segments[0]?.displayText || '').slice(0, 3800),
    sourceType: params.sourceType,
    sourceRef: params.sourceRef.slice(0, 280),
    pageCount: pages.length,
    status: 'ready',
    mathMode: params.mathMode,
    figureInterludes: params.figureInterludes,
    chapters,
    symbolRegistry: Array.from(symbolMap.values()).slice(0, 60),
    pronunciationGlossary: Array.from(glossaryMap.values()).slice(0, 60),
    segments,
    estimatedDurationMs,
    progressSegmentIndex: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  return { paper, assets, usedAi: true };
}
