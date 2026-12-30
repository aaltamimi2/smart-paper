import { Readability } from '@mozilla/readability';
import type { CompileProgress, PaperAssetRecord, PaperDocument } from '../types/paper';
import { READING_VERSION } from './again/version';
import { linkHost, type PageSource } from './links';
import { release, startOfPaper, toPicture } from './pdfProcessor';
import type { ReadingBlock, ReadingDocument } from './reading/blocks';
import { has, isMath } from './reading/dom';
import { buildScript, planCrops } from './reading/script';
import { authorsIn, isSourceList, markMath, markTex, PARAGRAPH_ENDS, readArticle, readPlainText, type WebImage, type WebPicture } from './reading/webPage';
import { drawTables, placeRows } from './wordProcessor';

export interface CompileWebParams {
  bytes: ArrayBuffer;
  page: PageSource;
  /** The address that the paper keeps, by which it is found again */
  sourceRef: string;
  ownerId: string;
  skipBoilerplate: boolean;
  onProgress?: (p: CompileProgress) => void;
}

/** With fewer characters it is a notice, a sign-in or a page that a script fills */
const LEAST_TEXT = 500;
const MOST_IMAGES = 60;
const AT_ONCE = 5;
/** Smaller ones are signs and faces */
const LEAST_SIDE = 120;
const PICTURE_WIDTH = 1600;
const GAP = 20;
const NO_ARTICLE = 'No article could be read on this page. It may need a sign-in, or fill itself only in a browser. Open the link, save the page as a PDF, and add that file here.';

/** Turns an article on the web, or a plain text, into a paper that can be read aloud. No AI is involved. */
export async function compileWebPageIntoPaper({ bytes, page, sourceRef, ownerId, skipBoilerplate, onProgress }: CompileWebParams): Promise<{ paper: PaperDocument; assets: PaperAssetRecord[] }> {
  const report = (label: string, detail: string, percent: number) => onProgress?.({ label, detail, percent });
  const paperId = `paper_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  report('Finding the article', 'Leaving out menus, ads and comments…', 20);
  const text = decode(bytes, page.type);
  const site = linkHost(page.url);
  const { doc, pictures, publishedOn, siteName } = page.kind === 'text' ? { doc: readPlainText(text, page.name), pictures: new Map<ReadingBlock, WebPicture>(), publishedOn: '', siteName: site } : readPage(text, page.url, site);

  const drawn = await loadPictures(doc, pictures, (done, of) => report(`Getting picture ${done} of ${of}`, site, 35 + Math.round((done / of) * 45)));
  const tables = drawTables(doc, (block) => {
    const picture = pictures.get(block);
    return picture?.kind === 'table' ? picture.table : undefined;
  });
  report('Building the script', 'Working out headings, paragraphs and pictures…', 85);
  const script = buildScript(doc, { skipBackMatter: skipBoilerplate });
  if (script.segments.reduce((n, s) => n + s.displayText.length, 0) < LEAST_TEXT) throw new Error(NO_ARTICLE);

  const crops = [...planCrops(doc)];
  placeRows(script, crops);
  const assets = crops.flatMap(([block, { assetKey, kind }]): PaperAssetRecord[] => {
    const canvas = drawn.get(block) ?? tables.get(block);
    if (!canvas) return [];
    const image = toPicture(canvas, 0, 0, canvas.width, canvas.height, PICTURE_WIDTH, 0.9);
    release(canvas);
    return [{ ownerId, paperId, assetKey, kind, pageNumber: 1, createdAt: Date.now(), ...image }];
  });

  const paper: PaperDocument = {
    ...startOfPaper(ownerId, script),
    id: paperId,
    title: (doc.title || site).slice(0, 380),
    authors: doc.authors.slice(0, 580),
    venue: siteName.slice(0, 120),
    // An article without a date keeps none. The archives would only have it of a paper.
    publishedOn,
    abstract: doc.blocks.some((b) => b.kind === 'heading' && /^abstract\b/i.test(b.text)) ? script.abstract.slice(0, 3800) : '',
    sourceType: 'pdf',
    sourceRef,
    // A web page is one long page
    pageCount: 1,
    pronunciationGlossary: [],
    readBy: { from: 'web', version: READING_VERSION.web },
  };
  return { paper, assets };
}

/** The text of a page in the letters that it is written in, which old pages say only within themselves */
function decode(bytes: ArrayBuffer, type: string): string {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 2048));
  const named = type.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(named).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Sites whose articles have parts beside each other, of which Readability would take the largest alone */
const SITES: { host: RegExp; article: string; without: string }[] = [
  { host: /^plato\.stanford\.edu$/, article: '#aueditable', without: 'h1, #toc, #pubinfo, #academic-tools, #related-entries, #other-internet-resources' },
];

interface Page {
  doc: ReadingDocument;
  pictures: Map<ReadingBlock, WebPicture>;
  /** YYYY-MM-DD, or empty */
  publishedOn: string;
  siteName: string;
}

/** Project Gutenberg's licence stands before and after a book. Its titles are of the form "… eBook of Emma, by Jane Austen". */
function keepBook(dom: Document): void {
  const texts = dom.createTreeWalker(dom.body, NodeFilter.SHOW_TEXT, (n) => (/^(?:STYLE|SCRIPT)$/.test(n.parentNode?.nodeName ?? '') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  let start: Node | null = null;
  let end: Node | null = null;
  for (let n = texts.nextNode(); n; n = texts.nextNode()) {
    if (!start && /\*\*\*\s*START OF TH/i.test(n.textContent ?? '')) start = n;
    else if (start && /\*\*\*\s*END OF TH/i.test(n.textContent ?? '')) end = n;
  }
  if (!start) return;
  const cut = dom.createRange();
  if (end) {
    cut.setStartBefore(end);
    cut.setEndAfter(dom.body.lastChild ?? end);
    cut.deleteContents();
  }
  cut.setStart(dom.body, 0);
  cut.setEndAfter(start);
  cut.deleteContents();
}

function readPage(html: string, url: string, site: string): Page {
  // A document of its own, in which no script runs and from which nothing is fetched
  const dom = new DOMParser().parseFromString(html, 'text/html');
  keepBook(dom);
  const own = dom.querySelector('base')?.getAttribute('href');
  dom.querySelectorAll('base').forEach((b) => b.remove());
  const base = dom.createElement('base');
  base.href = own && URL.canParse(own, url) ? new URL(own, url).href : url;
  dom.head.prepend(base);

  const hasTexScript = [...dom.querySelectorAll('script')].some((s) => /mathjax|katex/i.test(s.src) || /MathJax|renderMathInElement/.test(s.textContent ?? ''));
  // Readability leaves out what isn't shown, and that is where pages keep the TeX of a formula
  for (const math of dom.querySelectorAll('math')) {
    if (!math.isConnected) continue;
    const whole = math.closest('.mwe-math-element, .katex-display, .katex, mjx-container, .MathJax_Display, .MathJax') ?? math;
    const isDisplay = math.getAttribute('display') === 'block' || whole.matches('.katex-display, .mwe-math-element-block, .MathJax_Display, mjx-container[display="true"]');
    if (isMath(math)) whole.replaceWith(dom.createTextNode(markMath(math, isDisplay)));
  }
  // Two line breaks end a paragraph on old pages, and Readability loses some of them
  for (const br of dom.querySelectorAll('br')) {
    let next = br.nextSibling;
    while (next?.nodeType === Node.TEXT_NODE && !next.textContent?.trim()) next = next.nextSibling;
    if (next?.nodeName === 'BR') br.before(PARAGRAPH_ENDS);
  }
  // WordPress sets formulas as pictures
  for (const img of dom.querySelectorAll('img.latex, img.tex, img[src*="latex.php"], img[src*="codecogs.com"]')) {
    const tex = (img.getAttribute('alt') ?? '').replace(/^\s*\$+|\$+\s*$/g, '').replace(/^\s*\\displaystyle\s*/, '');
    if (tex) img.replaceWith(dom.createTextNode(markTex(tex, false)));
  }
  // Wikipedia's sources are mostly links, for which Readability takes them for a menu
  const references: string[] = [];
  for (const list of dom.querySelectorAll('ol.references')) {
    if (!isSourceList(list)) continue;
    list.querySelectorAll('.mw-cite-backlink, style').forEach((n) => n.remove());
    for (const item of list.children) references.push(`[${references.length + 1}] ${(item.textContent ?? '').replace(/\s+/g, ' ').trim()}`);
    list.remove();
  }
  dom.querySelectorAll('.mw-editsection, .noprint, .navbox, .infobox, .sidebar, .metadata, .ambox, .hatnote, .sr-only, .visually-hidden, .screen-reader-text, #pg-header, #pg-footer, .pg-boilerplate').forEach((n) => n.remove());

  const [heading, ...more] = [...dom.querySelectorAll('h1')].filter((h) => !has(h, 'logo') && (h.textContent ?? '').trim());
  const known = SITES.find((s) => s.host.test(site));
  const whole = known && dom.querySelector(known.article);
  // It takes the document apart, so this comes first
  const named = dom.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim();
  // "Lee, Ann" as journals list them
  const listed = [...dom.querySelectorAll('meta[name="citation_author"], meta[name="dc.creator"]')].map((m) => (m.getAttribute('content') ?? '').trim().replace(/^([^,]+),\s*(.+)$/, '$2 $1')).filter(Boolean).join(', ');
  if (whole) whole.querySelectorAll(known.without).forEach((n) => n.remove());
  const copy = whole?.cloneNode(true);
  const article = new Readability<Node>(dom, { serializer: (node) => node, charThreshold: LEAST_TEXT }).parse();
  const content = copy ?? article?.content;
  if (!article || !content || (content.textContent ?? '').trim().length < LEAST_TEXT) throw new Error(NO_ARTICLE);
  const printed = (heading?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const ofBook = dom.title.match(/Project Gutenberg eBook of,?\s+(.+?)(?:,\s+by\s+(.+))?\s*$/i);
  const title = ofBook?.[1] ?? (!more.length && printed.length > 3 && printed.length < 300 ? printed : (article.title ?? ''));
  const { doc, pictures } = readArticle(content, { title, authors: ofBook?.[2] ?? (listed || authorsIn(article.byline ?? '')), hasTexScript, references });
  // Of an encyclopedia it is the day of the first draft
  const day = /(?:^|\.)wikipedia\.org$/.test(site) ? undefined : article.publishedTime?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return { doc, pictures, publishedOn: day ?? '', siteName: named || site };
}

async function fetchImage({ url }: WebImage): Promise<HTMLImageElement | null> {
  const resp = await fetch('/api/fetch-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, as: 'image' }) });
  if (!resp.ok) return null;
  const address = URL.createObjectURL(new Blob([await resp.arrayBuffer()], { type: resp.headers.get('X-Link-Type') ?? '' }));
  try {
    const el = new Image();
    el.src = address;
    await el.decode();
    return el.naturalWidth ? el : null;
  } finally {
    // The decoded picture stays usable after its address is gone
    URL.revokeObjectURL(address);
  }
}

/** Fetches the pictures and draws each. A block whose picture can't be had goes, and leaves its caption as text. */
async function loadPictures(doc: ReadingDocument, pictures: Map<ReadingBlock, WebPicture>, onProgress: (done: number, of: number) => void): Promise<Map<ReadingBlock, HTMLCanvasElement>> {
  const drawn = new Map<ReadingBlock, HTMLCanvasElement>();
  const wanted = doc.blocks.filter((b) => pictures.get(b)?.kind === 'images');
  const queue = wanted.slice(0, MOST_IMAGES);
  let done = 0;
  const work = async () => {
    for (let block = queue.shift(); block; block = queue.shift()) {
      const picture = pictures.get(block);
      if (picture?.kind === 'images') {
        const images = (await Promise.all(picture.images.slice(0, 8).map((i) => fetchImage(i).catch(() => null)))).filter((el): el is HTMLImageElement => el !== null && el.naturalWidth >= LEAST_SIDE && el.naturalHeight >= LEAST_SIDE / 2);
        if (images.length) drawn.set(block, drawAll(images));
      }
      onProgress(++done, Math.min(wanted.length, MOST_IMAGES));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  const missing = new Set(wanted.filter((b) => !drawn.has(b)));
  doc.blocks = doc.blocks.flatMap((b): ReadingBlock[] => (!missing.has(b) ? [b] : b.label ? [{ kind: 'prose', page: 1, text: b.text }] : []));
  return drawn;
}

/** One picture as it is, and several of one figure below each other */
function drawAll(images: HTMLImageElement[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const width = Math.min(PICTURE_WIDTH, Math.max(...images.map((i) => i.naturalWidth)));
  const sizes = images.map((i) => {
    const scale = Math.min(1, width / i.naturalWidth);
    return { w: Math.round(i.naturalWidth * scale), h: Math.round(i.naturalHeight * scale) };
  });
  canvas.width = width;
  canvas.height = sizes.reduce((n, s) => n + s.h, GAP * (images.length - 1));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not draw the pictures.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  let y = 0;
  images.forEach((image, i) => {
    ctx.drawImage(image, (width - sizes[i].w) / 2, y, sizes[i].w, sizes[i].h);
    y += sizes[i].h + GAP;
  });
  return canvas;
}
