// Smart Paper Cloudflare Pages Worker (`dist/_worker.js`).
// Uses Cloudflare Access JWT verification, D1 for structured library state, KV (or optional R2)
// for binary figure/page images, audio chunks, and oversized paper bodies, and reuses the shared
// open-archive route modules from `server/`.

import { registerArxivSourceRoute } from '../server/arxivSource.js';
import { registerFeedRoutes } from '../server/feed.js';
import { registerOpenPaperRoute } from '../server/openPaper.js';
import { registerPublishedRoute } from '../server/published.js';
import { createDrawings } from '../server/structures.js';
import { registerSuggestionRoute } from '../server/suggestions.js';
import { sendingOf } from './agentNotes.js';
import { askAboutPaper, askAcrossProject } from './ask.js';
import { parseCsvSet, verifyAccessRequest } from './auth.js';
import { handleCall } from './call.js';
import { getFilm, takeFilmStep } from './film.js';
import { getResearch, startResearch, takeResearchStep } from './research.js';
import { readWithFish } from './fishVoice.js';
import { applyPronunciationGlossary } from './glossary.js';
import { takeLabTurn } from './labs.js';
import { afterRequest, describeFolders } from './notesSync.js';
import { addReader, changeReader, listReaders, removeReader } from './readers.js';
import { createCloudflareStore, StoreError, withoutText } from './store.js';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,96}$/;
/** The PDF only passes through here. This is what a phone can still open. */
const MAX_ARXIV_PDF_BYTES = 100 * 1024 * 1024;
/** The most that Eleven v3 takes at once. The device voice reads what is longer. */
const MAX_ELEVENLABS_TEXT = 5000;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function randomBase64UrlToken(byteCount = 24) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function getBaseOrigin(request) {
  const url = new URL(request.url);
  return url.origin;
}

function getPreviewOrigin(request, env) {
  const configured = String(env?.PREVIEW_ORIGIN || '').trim().replace(/\/+$/, '');
  return configured || getBaseOrigin(request);
}

function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      const value = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return '';
}

function buildCookie(name, value, maxAgeSeconds) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

function lockPageHtml(title, message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f5f0;color:#1d1b18;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:24px}main{max-width:420px;background:#fff;border:1px solid #e5dfd3;border-radius:16px;padding:28px;box-shadow:0 6px 24px rgba(0,0,0,.05)}h1{margin:0 0 8px;font-size:18px}p{margin:0;color:#5c564c}</style></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
}

function formatLinkResponse(request, record, env) {
  const previewOrigin = getPreviewOrigin(request, env);
  const apiOrigin = getBaseOrigin(request);
  const enc = encodeURIComponent(record.token);
  const url =
    record.scope === 'paper' && record.paperId
      ? `${previewOrigin}/?preview=${enc}#/paper/${encodeURIComponent(record.paperId)}`
      : `${previewOrigin}/?preview=${enc}#/`;
  const readUrl =
    record.scope === 'paper' && record.paperId
      ? `${previewOrigin}/?preview=${enc}#/paper/${encodeURIComponent(record.paperId)}/read`
      : url;
  const apiBase = `${apiOrigin}/preview-api/${enc}`;
  return {
    token: record.token,
    scope: record.scope,
    paperId: record.paperId || null,
    createdAt: record.createdAt,
    url,
    readUrl,
    apiBase,
    latestApiUrl: `${apiBase}/latest`,
    papersApiUrl: `${apiBase}/papers`,
  };
}

/** A link to one paper is for visitors. One to the library is for the owner's agents, which may know how far they read. */
function sanitizePaperForPreview(paper, scope) {
  const {
    ownerId: _omitOwner,
    shelf: _shelf,
    rating: _rating,
    startedOn: _startedOn,
    finishedOn: _finishedOn,
    tags: _tags,
    openedAt: _openedAt,
    ...rest
  } = paper;
  const visited = scope === 'paper' ? { position: undefined, progressSegmentIndex: 0 } : {};
  return { ...rest, ...visited, ownerId: 'preview' };
}

function sanitizeAssetForPreview(asset) {
  const { ownerId: _omitOwner, ...rest } = asset;
  return { ...rest, ownerId: 'preview' };
}

/* ------------------------------------------- Express-compatible adapter */

function createMiniRouter() {
  const routes = [];
  const register = (method, routePath, ...handlers) => {
    const handler = handlers[handlers.length - 1];
    routes.push({ method, path: routePath, handler });
  };
  return {
    get: (p, ...h) => register('GET', p, ...h),
    post: (p, ...h) => register('POST', p, ...h),
    async dispatch(request, url, body, extras = {}) {
      const match = routes.find((r) => r.method === request.method && r.path === url.pathname);
      if (!match) return null;

      const query = {};
      for (const [k, v] of url.searchParams.entries()) query[k] = v;
      const headers = {};
      request.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      const req = { method: request.method, query, body, headers, params: {}, ...extras };

      let statusCode = 200;
      const resHeaders = new Headers();
      let finalResponse = null;

      const res = {
        status(code) {
          statusCode = code;
          return res;
        },
        setHeader(name, value) {
          resHeaders.set(name, String(value));
          return res;
        },
        json(payload) {
          if (!resHeaders.has('Content-Type')) {
            resHeaders.set('Content-Type', 'application/json; charset=utf-8');
          }
          finalResponse = new Response(JSON.stringify(payload), {
            status: statusCode,
            headers: resHeaders,
          });
          return finalResponse;
        },
        send(payload) {
          finalResponse = new Response(payload, {
            status: statusCode,
            headers: resHeaders,
          });
          return finalResponse;
        },
      };

      await match.handler(req, res);
      return finalResponse || new Response(null, { status: statusCode, headers: resHeaders });
    },
  };
}

const sharedRouter = createMiniRouter();
registerArxivSourceRoute(sharedRouter);
registerOpenPaperRoute(sharedRouter);
registerPublishedRoute(sharedRouter);
registerSuggestionRoute(sharedRouter);
registerFeedRoutes(sharedRouter);

const KEEP_FEED_SECONDS = 30 * 86_400;

/** The home page's articles in KV, where every instance of this Worker finds them. They are the same for every reader. */
function createAnswerStore(env, ctx) {
  const at = (key) => `feed/v1/${key}`;
  return {
    async read(key) {
      const { value, metadata } = await env.BLOBS.getWithMetadata(at(key), 'text');
      return value && metadata ? { ...metadata, body: value } : null;
    },
    write: (key, { body, ...metadata }) =>
      env.BLOBS.put(at(key), body, { expirationTtl: KEEP_FEED_SECONDS, metadata }),
    finish: (work) => ctx?.waitUntil(work.catch(() => {})),
  };
}

/* ------------------------------------------- AI / TTS helpers (identical semantics to server.js) */

function buildSurgicalEnrichPrompt({ mathMode, figureInterludes, isContinuation, knownSymbols }) {
  const mathGuidance =
    mathMode === 'strict'
      ? 'Speak equations with accurate, natural mathematical phrasing ("the sum over i from 1 to N of...") without raw LaTeX punctuation.'
      : mathMode === 'guided'
        ? 'Speak equations like a clear professor at a whiteboard: explain what each major term computes in plain researcher English while referencing the symbol names, plus one crisp sentence of intuition.'
        : 'Speak equations the way a professor or researcher actually says them aloud in a seminar: convey the semantic meaning and key symbol names naturally without reading LaTeX syntax or subscripts robotically.';

  const figureGuidance = figureInterludes
    ? 'For each figure/table, include the exact verbatim figureCaption AND a concise 1-2 sentence spokenText walkthrough explaining the key visual pattern or winning table result.'
    : 'For each figure/table, include the exact verbatim figureCaption AND set spokenText to a clean spoken reading of the label and verbatim caption (no extra podcast commentary).';

  const continuityNote = isContinuation
    ? `This is a continuation batch of pages from the same paper. Reuse these already-defined symbols consistently: ${JSON.stringify(
        knownSymbols.slice(0, 45)
      )}. Leave metadata fields empty unless missing; return newly discovered symbols, equations, figures/tables, and inlineMathFixes for these pages.`
    : 'On this first batch, extract clean paper metadata (title, authors, venue, abstract) from page 1 in addition to symbols, equations, figures/tables, and inlineMathFixes.';

  return `You are Smart Paper's Surgical Math & Figure Enricher for an Audible/Kindle-style verbatim scientific paper reader.

CRITICAL RULE: Do NOT rewrite or output body prose! The client already reads 100% of the authors' body prose literally word-for-word from the PDF.
Your ONLY job is to inspect the page images and extracted page text and produce surgical overlays for:
1. DISPLAY EQUATIONS (every numbered or prominent display formula visible on these pages):
   - Provide clean KaTeX latex (double-escaped for JSON), equationLabel (e.g. "Equation (1)"), pageNumber.
   - anchorBefore: copy an EXACT 4-9 word verbatim phrase from the prose immediately preceding this equation on that page so we splice it at the exact right position.
   - rawSnippet: copy a short 12-45 character snippet of the raw PDF text belonging to this equation (if present in the extracted text) so we replace garbled equation text rather than reading it twice.
   - spokenText: ${mathGuidance}
   - equationTerms: 2-4 sub-expressions [{ id, latex, label, spokenCue }] where spokenCue is an EXACT 2-6 word phrase appearing verbatim inside spokenText so the player spotlights each term in lockstep with the voice.
   - activeSymbols: list of key LaTeX symbols used in this equation.
2. FIGURES & TABLES (every Figure, Diagram, Chart, Algorithm box, or Table visible on these pages):
   - kind: "figure" or "table", figureLabel (e.g. "Figure 1", "Table 2"), pageNumber.
   - cropBox: [x, y, w, h] in normalized 0..1 coordinates tightly framing the figure graphic or table on that page (exclude surrounding body columns; avoid cutting off axis labels or column headers).
   - figureCaption: the COMPLETE, EXACT verbatim caption printed below/above the figure or table.
   - spokenText: ${figureGuidance}
   - callouts: 1-3 visual spotlight boxes [{ label, box: [x, y, w, h], spokenCue }] normalized 0..1 RELATIVE TO THE CROPPED FIGURE (not the full page!), with spokenCue matching an exact phrase in spokenText.
3. GLOBAL SYMBOL REGISTRY & PRONUNCIATION GLOSSARY:
   - Extract key mathematical symbols (symbol, spoken, meaning, firstChapter) and tricky domain pronunciations (e.g. arXiv -> archive, ReLU -> rel-you, BLEU -> blue).
4. INLINE MATH SPEECH FIXES (inlineMathFixes):
   - Spot garbled inline math tokens in the extracted PDF prose (for example "dk", "dv", "dmodel", "QK T", "WO", "R d") and provide clean spoken replacements (e.g. "d sub k", "d-model", "Q times K transpose") so the verbatim audio never trips on inline notation.
5. ${continuityNote}

Return ONLY valid JSON with keys: title, authors, venue, abstract, symbolRegistry, pronunciationGlossary, inlineMathFixes, equations, figures.`;
}

function extractJsonObject(rawText) {
  const trimmed = String(rawText || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return JSON.parse(fenced[1].trim());
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first >= 0 && last > first) return JSON.parse(trimmed.slice(first, last + 1));
    throw new Error('Model response did not contain valid JSON.');
  }
}

async function runGeminiJson({ apiKey, prompt, pages }) {
  const parts = [{ text: prompt }];
  for (const page of pages) {
    parts.push({
      text: `\n=== PAGE ${page.pageNumber} EXTRACTED TEXT ===\n${String(page.text || '').slice(0, 6500)}`,
    });
    if (page.imageDataUrl && page.imageDataUrl.startsWith('data:image/')) {
      const [meta, data] = page.imageDataUrl.split(',');
      const mimeMatch = meta.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64$/);
      if (mimeMatch && data) {
        parts.push({ inline_data: { mime_type: mimeMatch[1], data } });
      }
    }
  }
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.15,
          responseMimeType: 'application/json',
          maxOutputTokens: 12000,
        },
      }),
    }
  );
  if (!resp.ok) {
    throw new Error(`Gemini API error (${resp.status}): ${(await resp.text()).slice(0, 300)}`);
  }
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) throw new Error('Gemini returned an empty response.');
  return extractJsonObject(text);
}

async function runOpenAiJson({ apiKey, prompt, pages }) {
  const content = [{ type: 'text', text: prompt }];
  for (const page of pages) {
    content.push({
      type: 'text',
      text: `\n=== PAGE ${page.pageNumber} EXTRACTED TEXT ===\n${String(page.text || '').slice(0, 6500)}`,
    });
    if (page.imageDataUrl && page.imageDataUrl.startsWith('data:image/')) {
      content.push({ type: 'image_url', image_url: { url: page.imageDataUrl, detail: 'high' } });
    }
  }
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.15,
      response_format: { type: 'json_object' },
      max_tokens: 10000,
      messages: [
        {
          role: 'system',
          content:
            'You extract structured LaTeX equations, professor-style equation narration, figure/table crop boxes, exact captions, and mathematical symbol definitions as valid JSON.',
        },
        { role: 'user', content },
      ],
    }),
  });
  if (!resp.ok) {
    throw new Error(`OpenAI API error (${resp.status}): ${(await resp.text()).slice(0, 300)}`);
  }
  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('OpenAI returned an empty response.');
  return extractJsonObject(text);
}

function alignmentToWordTimings(alignment) {
  if (!alignment || !Array.isArray(alignment.characters)) {
    return { wordTimings: [], durationMs: 0 };
  }
  const chars = alignment.characters;
  const starts = alignment.character_start_times_seconds || [];
  const ends = alignment.character_end_times_seconds || [];
  const wordTimings = [];
  let currentWord = '';
  let wordStart = -1;
  let wordEnd = 0;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const s = Number(starts[i] ?? 0);
    const e = Number(ends[i] ?? s);
    if (/\s/.test(ch)) {
      if (currentWord) {
        wordTimings.push({
          word: currentWord,
          startMs: Math.round(wordStart * 1000),
          endMs: Math.round(wordEnd * 1000),
        });
        currentWord = '';
        wordStart = -1;
      }
    } else {
      if (wordStart < 0) wordStart = s;
      wordEnd = Math.max(wordEnd, e);
      currentWord += ch;
    }
  }
  if (currentWord) {
    wordTimings.push({
      word: currentWord,
      startMs: Math.round(wordStart * 1000),
      endMs: Math.round(wordEnd * 1000),
    });
  }
  const lastEnd = ends.length > 0 ? Math.round(Number(ends[ends.length - 1] || 0) * 1000) : 0;
  const durationMs = Math.max(
    lastEnd,
    wordTimings.length > 0 ? wordTimings[wordTimings.length - 1].endMs : 0
  );
  return { wordTimings, durationMs };
}

/** An uploaded file, to be saved and never shown as a page of this site */
const fileResponse = ({ bytes, mimeType, name }) =>
  new Response(bytes, {
    headers: { 'Content-Type': mimeType, 'Content-Disposition': `attachment; filename="${name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' },
  });

async function readJsonBody(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new StoreError(400, 'Request body must be valid JSON.');
  }
}

/**
 * Puts a recording in the library before the page gets it, when the page says which passage it is, so that a phone
 * doesn't have to send the sound back. Only with `saved` is it kept. Without, the page sends it, as it always did.
 */
async function keepRecording(store, ownerId, { paperId, segmentId, voiceId, modelId }, recording) {
  if (!paperId || !segmentId) return recording;
  try {
    const saved = await store.saveAudioChunk(ownerId, { ...recording, paperId, segmentId, voiceId, modelId });
    return { ...recording, saved };
  } catch (err) {
    console.warn('A recording was not saved', err?.message);
    return recording;
  }
}

/* ------------------------------------------- Preview API (strictly read-only) */

async function handlePreviewRoute(request, url, store, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'Preview links are strictly read-only.' }, 405);
  }

  const segments = url.pathname.split('/').filter(Boolean); // ['preview-api', token, ...]
  const token = decodeURIComponent(segments[1] || '').trim();
  if (!TOKEN_PATTERN.test(token)) {
    return json({ error: 'Preview link not found or revoked.' }, 404);
  }
  const tok = await store.getToken(token);
  if (!tok) {
    return json({ error: 'Preview link not found or revoked.' }, 404);
  }

  const sub = segments.slice(2).map((s) => decodeURIComponent(s));
  const origin = getBaseOrigin(request);
  const enc = encodeURIComponent(tok.token);

  // GET /preview-api/:token/papers
  if (sub.length === 1 && sub[0] === 'papers') {
    if (tok.scope === 'paper' && tok.paperId) {
      const paper = await store.getPaper(tok.paperId);
      if (!paper || paper.ownerId !== tok.ownerId) {
        return json({ error: 'Shared paper no longer exists.' }, 404);
      }
      return json({
        scope: 'paper',
        paperId: paper.id,
        papers: [sanitizePaperForPreview(paper, tok.scope)],
      });
    }
    const papers = await store.listPapersForOwner(tok.ownerId);
    return json({
      scope: 'library',
      paperId: null,
      papers: papers.map((paper) => sanitizePaperForPreview(paper, tok.scope)),
    });
  }

  // GET /preview-api/:token/latest
  if (sub.length === 1 && sub[0] === 'latest') {
    let paper = null;
    if (tok.scope === 'paper' && tok.paperId) {
      const p = await store.getPaper(tok.paperId);
      if (p && p.ownerId === tok.ownerId) paper = p;
    } else {
      paper = await store.getLatestPaper(tok.ownerId);
    }
    if (!paper) return json({ error: 'No uploaded papers found yet.' }, 404);
    const assets = await store.listAssetsForPaper(
      tok.ownerId,
      paper.id,
      (key) => `${origin}/preview-api/${enc}/papers/${encodeURIComponent(paper.id)}/assets/${encodeURIComponent(key)}`
    );
    const assetUrls = {};
    for (const [k, rec] of Object.entries(assets)) assetUrls[k] = rec.dataUrl;
    const previewOrigin = getPreviewOrigin(request, env);
    return json({
      scope: tok.scope,
      liveUrl: `${previewOrigin}/?preview=${enc}#/paper/${encodeURIComponent(paper.id)}`,
      liveReadUrl: `${previewOrigin}/?preview=${enc}#/paper/${encodeURIComponent(paper.id)}/read`,
      paper: sanitizePaperForPreview(paper, tok.scope),
      assetKeys: Object.keys(assets),
      assetUrls,
    });
  }

  // /preview-api/:token/papers/:paperId[/assets[/:assetKey]]
  if (sub[0] === 'papers' && sub.length >= 2) {
    const paperId = sub[1];
    if (tok.scope === 'paper' && tok.paperId !== paperId) {
      return json({ error: 'This preview link is scoped to a different paper.' }, 403);
    }

    // Single asset HEAD/GET: fast single-document lookup (zero full-paper or all-assets scans!)
    if (sub.length === 4 && sub[2] === 'assets') {
      const assetKey = sub[3];
      if (request.method === 'HEAD') {
        const meta = await store.getAssetMeta(tok.ownerId, paperId, assetKey);
        if (!meta) return new Response(null, { status: 404 });
        return new Response(null, {
          status: 200,
          headers: {
            'Content-Type': meta.mime_type || 'image/jpeg',
            'Cache-Control': 'private, max-age=300',
          },
        });
      }
      const binary = await store.getAssetBinary(tok.ownerId, paperId, assetKey);
      if (!binary) return json({ error: 'Asset not found.' }, 404);
      return new Response(binary.buffer, {
        status: 200,
        headers: {
          'Content-Type': binary.mimeType,
          'Cache-Control': 'private, max-age=300',
        },
      });
    }

    if (sub.length === 2) {
      const paper = await store.getPaper(paperId);
      if (!paper || paper.ownerId !== tok.ownerId) return json({ error: 'Paper not found.' }, 404);
      return json({ paper: sanitizePaperForPreview(paper, tok.scope) });
    }
    if (!(await store.ownsPaper(tok.ownerId, paperId))) return json({ error: 'Paper not found.' }, 404);

    // The uploaded file, for agents that download a project's papers
    if (sub.length === 3 && sub[2] === 'original' && request.method === 'GET') {
      const original = await store.getOriginal(tok.ownerId, paperId);
      if (!original) return json({ error: 'The original file of this paper was not kept.' }, 404);
      return fileResponse(original);
    }

    if (sub.length === 3 && sub[2] === 'assets') {
      const rawAssets = await store.listAssetsForPaper(
        tok.ownerId,
        paperId,
        (key) => `/preview-api/${enc}/papers/${encodeURIComponent(paperId)}/assets/${encodeURIComponent(key)}`
      );
      const assets = {};
      for (const [k, v] of Object.entries(rawAssets)) {
        assets[k] = sanitizeAssetForPreview(v);
      }
      return json({ assets });
    }
  }

  return json({ error: 'Preview route not found.' }, 404);
}

/* ------------------------------------------- Main Worker Handler */

async function verifyAgentPreviewToken(request, env, store) {
  const allowedEmails = parseCsvSet(env?.ALLOWED_EMAILS);
  if (allowedEmails.size === 0) {
    return {
      ok: false,
      status: 503,
      code: 'OWNER_NOT_CONFIGURED',
      error: 'This Smart Paper server has no owner account configured. Set ALLOWED_EMAILS on the server.',
    };
  }
  const url = new URL(request.url);
  const rawToken = (
    request.headers.get('x-preview-token') ||
    getCookie(request, 'sp_agent_token') ||
    url.searchParams.get('preview') ||
    ''
  ).trim();
  if (!TOKEN_PATTERN.test(rawToken)) {
    return {
      ok: false,
      status: 401,
      error: 'A valid library preview link is required.',
    };
  }
  const tok = await store.getToken(rawToken);
  if (!tok || tok.scope !== 'library') {
    return {
      ok: false,
      status: 401,
      error: 'Preview link is invalid, scoped to a single paper, or has been revoked.',
    };
  }
  const email = String(tok.ownerId || '').trim().toLowerCase();
  if (!email || !allowedEmails.has(email)) {
    return {
      ok: false,
      status: 403,
      code: 'OWNER_ONLY',
      error: 'This preview link does not belong to an allowed owner account.',
    };
  }
  return {
    ok: true,
    authMode: 'agent-preview',
    user: {
      uid: email,
      email,
      displayName: email.split('@')[0],
      photoURL: null,
    },
  };
}

export function createWorkerHandler(options = {}) {
  const verifyAuth = options.verifyAuth || verifyAccessRequest;

  async function handleRequest(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    const isAgentPreviewHost = String(env?.AGENT_PREVIEW_HOST || '').toLowerCase() === 'true';

    try {
      // Public health endpoint (never returns secrets)
      if (pathname === '/api/health' && request.method === 'GET') {
        return json({
          ok: true,
          backend: 'cloudflare',
          previewHost: isAgentPreviewHost,
          ownerRestricted: true,
          serverKeys: {
            openrouter: Boolean(env.OPENROUTER_API_KEY),
            gemini: Boolean(env.GEMINI_API_KEY),
            openai: Boolean(env.OPENAI_API_KEY),
            elevenlabs: Boolean(env.ELEVENLABS_API_KEY),
          },
        });
      }

      // Allow clearing agent preview cookies cleanly on the preview host
      if (isAgentPreviewHost && pathname === '/cdn-cgi/access/logout') {
        const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        headers.append('Set-Cookie', buildCookie('sp_agent_token', '', 0));
        headers.append('Set-Cookie', buildCookie('sp_preview_gate', '', 0));
        return new Response(
          lockPageHtml('Preview session ended', 'Your preview session has been cleared. Open an active preview link to continue.'),
          { status: 200, headers }
        );
      }

      // Strictly read-only preview routes
      if (pathname.startsWith('/preview-api/')) {
        const store = options.store || createCloudflareStore(env);
        return await handlePreviewRoute(request, url, store, env);
      }

      // Authenticated API routes
      if (pathname.startsWith('/api/')) {
        if (
          isAgentPreviewHost &&
          (pathname === '/api/preview-links' || pathname.startsWith('/api/preview-links/'))
        ) {
          return json(
            { error: 'Preview links can only be managed on the primary Smart Paper site.' },
            403
          );
        }

        const store = options.store || createCloudflareStore(env);
        const authResult = isAgentPreviewHost
          ? await verifyAgentPreviewToken(request, env, store)
          : await verifyAuth(request, env);
        if (!authResult.ok) {
          return json(
            {
              error: authResult.error,
              ...(authResult.code ? { code: authResult.code } : {}),
            },
            authResult.status
          );
        }
        const { user } = authResult;
        const authMode = authResult.authMode || 'cloudflare';

        if (pathname === '/api/auth/check' && request.method === 'GET') {
          return json({
            authorized: true,
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            photoURL: user.photoURL,
            authMode,
          });
        }

        // Open-archive & feed routes shared directly with server/
        if (
          pathname === '/api/arxiv-html' ||
          pathname === '/api/arxiv-listing' ||
          pathname === '/api/fetch-open-paper' ||
          pathname === '/api/published' ||
          pathname === '/api/suggestions' ||
          pathname.startsWith('/api/feed/')
        ) {
          const body = request.method === 'POST' ? await readJsonBody(request) : undefined;
          const extras = pathname.startsWith('/api/feed/') && env.BLOBS ? { answerStore: createAnswerStore(env, ctx) } : {};
          const sharedResp = await sharedRouter.dispatch(request, url, body, extras);
          if (sharedResp) return sharedResp;
        }

        // The drawing of a molecule that an answer shows
        const structure = request.method === 'GET' && /^\/api\/structures\/((?:CHEBI|CID):[1-9]\d{0,11})$/.exec(pathname)?.[1];
        if (structure) {
          const drawing = await createDrawings(env.BLOBS).get(structure).catch(() => null);
          if (!drawing) return json({ error: 'This structure could not be fetched. Try again in a moment.' }, 502);
          return new Response(drawing.bytes, {
            headers: {
              'Content-Type': drawing.type,
              'Cache-Control': 'private, max-age=31536000, immutable',
              // It comes from another site, and opened by itself it must not run anything
              'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }

        // Streaming arXiv PDF proxy (avoids buffering it in Worker memory)
        if (pathname === '/api/fetch-arxiv' && request.method === 'POST') {
          const body = await readJsonBody(request);
          const raw = String(body?.input || '').trim();
          const idMatch = raw.match(
            /(?:arxiv\.org\/(?:abs|pdf|html)\/)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?)/i
          );
          if (!idMatch) {
            return json({ error: 'Invalid arXiv URL or ID (example: 1706.03762).' }, 400);
          }
          const arxivId = idMatch[1];
          const upstream = await fetch(`https://arxiv.org/pdf/${encodeURIComponent(arxivId)}.pdf`, {
            headers: { 'User-Agent': 'SmartPaperReader/1.0 (+https://github.com/aaltamimi2/smart-paper)' },
          });
          if (upstream.status === 404) return json({ error: 'arXiv has no paper with this number.' }, 404);
          if (!upstream.ok) {
            return json({ error: `arXiv could not send this paper (${upstream.status}). Try again in a moment.` }, 502);
          }
          const contentType = upstream.headers.get('content-type') || '';
          if (!contentType.includes('pdf') && !contentType.includes('octet-stream')) {
            return json({ error: 'arXiv did not return a PDF for that identifier.' }, 502);
          }
          const contentLength = Number(upstream.headers.get('content-length') || 0);
          if (contentLength > MAX_ARXIV_PDF_BYTES) {
            await upstream.body?.cancel();
            return json({ error: 'This paper is larger than 100 MB. Save its PDF on a computer and add that file there.' }, 413);
          }
          return new Response(upstream.body, {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'X-Arxiv-Id': arxivId,
              'Cache-Control': 'private, max-age=3600',
            },
          });
        }

        // Surgical AI enricher
        if ((pathname === '/api/papers/enrich' || pathname === '/api/papers/compile') && request.method === 'POST') {
          const body = await readJsonBody(request);
          const {
            pages = [],
            mathMode = 'professor',
            figureInterludes = false,
            provider = 'gemini',
            isContinuation = false,
            knownSymbols = [],
          } = body || {};
          if (!Array.isArray(pages) || pages.length === 0) {
            return json({ error: 'No pages provided for enrichment.' }, 400);
          }
          const geminiKey = String(request.headers.get('x-gemini-key') || env.GEMINI_API_KEY || '').trim();
          const openaiKey = String(request.headers.get('x-openai-key') || env.OPENAI_API_KEY || '').trim();
          const useProvider =
            provider === 'openai' && openaiKey ? 'openai' : geminiKey ? 'gemini' : openaiKey ? 'openai' : null;
          if (!useProvider) {
            return json(
              {
                error:
                  'No AI model API key provided. Add a Gemini or OpenAI API key in Settings for multimodal equation & figure enrichment.',
                code: 'MISSING_LLM_KEY',
              },
              400
            );
          }
          const prompt = buildSurgicalEnrichPrompt({
            mathMode,
            figureInterludes,
            isContinuation,
            knownSymbols,
          });
          const enriched =
            useProvider === 'gemini'
              ? await runGeminiJson({ apiKey: geminiKey, prompt, pages })
              : await runOpenAiJson({ apiKey: openaiKey, prompt, pages });
          return json({ provider: useProvider, result: enriched });
        }

        // ElevenLabs TTS proxy
        if (pathname === '/api/tts/elevenlabs' && request.method === 'POST') {
          const apiKey = String(request.headers.get('x-elevenlabs-key') || env.ELEVENLABS_API_KEY || '').trim();
          if (!apiKey) {
            return json({ error: 'No ElevenLabs API key configured.', code: 'MISSING_ELEVENLABS_KEY' }, 400);
          }
          const body = await readJsonBody(request);
          const {
            text = '',
            voiceId = 'JBFqnCBsd6RMkjVDRZzb',
            modelId = 'eleven_flash_v2_5',
            previousText = '',
            nextText = '',
            glossary = [],
          } = body || {};
          const cleanText = applyPronunciationGlossary(String(text).trim(), glossary);
          if (!cleanText) return json({ error: 'Empty text for speech synthesis.' }, 400);
          if (cleanText.length > MAX_ELEVENLABS_TEXT) return json({ error: 'This passage is too long for the studio voice.' }, 413);

          const payload = {
            text: cleanText,
            model_id: modelId,
            voice_settings: {
              stability: 0.55,
              similarity_boost: 0.78,
              style: 0.12,
              use_speaker_boost: true,
            },
          };
          if (previousText) payload.previous_text = String(previousText).slice(-400);
          if (nextText) payload.next_text = String(nextText).slice(0, 400);

          const resp = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_64`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'xi-api-key': apiKey },
              body: JSON.stringify(payload),
            }
          );
          if (!resp.ok) {
            const errText = await resp.text();
            return json({ error: `ElevenLabs error (${resp.status}): ${errText.slice(0, 300)}` }, resp.status);
          }
          const data = await resp.json();
          const audioBase64 = data.audio_base64 || '';
          if (!audioBase64) return json({ error: 'ElevenLabs returned empty audio.' }, 502);
          const { wordTimings, durationMs } = alignmentToWordTimings(data.normalized_alignment || data.alignment);
          const recording = {
            audioBase64,
            mimeType: 'audio/mpeg',
            durationMs: durationMs || Math.max(2000, Math.round((cleanText.split(/\s+/).length / 2.6) * 1000)),
            wordTimings,
          };
          return json(await keepRecording(store, user.uid, body, recording));
        }

        // Fish Audio through OpenRouter
        if (pathname === '/api/tts/fish' && request.method === 'POST') {
          const key = String(request.headers.get('x-openrouter-key') || env.OPENROUTER_API_KEY || '').trim();
          const passage = await readJsonBody(request);
          const { status, body } = await readWithFish(key, passage);
          return json(status === 200 ? await keepRecording(store, user.uid, passage, body) : body, status);
        }

        // Raise Hand Q&A
        if (pathname === '/api/ask' && request.method === 'POST') {
          const body = await readJsonBody(request);
          return json(await askAboutPaper({ store, ownerId: user.uid, headers: request.headers, env, body, drawings: createDrawings(env.BLOBS) }));
        }

        if (pathname.startsWith('/api/call/')) {
          const answered = await handleCall(request, url, env);
          if (answered) return answered;
        }

        // Everything below uses D1 + KV storage
        const segs = pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s)); // ['api', ...]

        // /api/papers: whole papers, or with ?fields=summary everything but their text, or with ?ids=a,b only those
        if (segs.length === 2 && segs[1] === 'papers') {
          const summary = url.searchParams.get('fields') === 'summary';
          if (request.method === 'GET') {
            const ids = url.searchParams.get('ids');
            const papers =
              ids !== null
                ? await store.getPapersById(user.uid, ids.split(',').filter(Boolean))
                : summary
                  ? await store.listPaperSummaries(user.uid)
                  : await store.listPapersForOwner(user.uid);
            return json({ papers });
          }
          if (request.method === 'POST') {
            const body = await readJsonBody(request);
            const paper = await store.savePaper(user.uid, body?.paper || body);
            return json({ paper: summary ? withoutText(paper) : paper }, 201);
          }
        }

        // /api/papers/:paperId...
        if (segs[1] === 'papers' && segs.length >= 3) {
          const paperId = segs[2];

          if (segs.length === 3 && request.method === 'DELETE') {
            await store.deletePaperCascade(user.uid, paperId);
            return json({ deleted: true });
          }

          if (segs.length === 4 && segs[3] === 'notebook' && request.method === 'GET') {
            return json(await store.getPaperNotebook(user.uid, paperId));
          }

          // What became of a note for the coding agents
          if (segs.length === 6 && segs[3] === 'notes' && segs[5] === 'sending' && request.method === 'GET') {
            const { notes } = await store.getPaperNotebook(user.uid, paperId);
            const [sending] = await sendingOf(store, env, user.uid, notes.filter((n) => n.id === segs[4]));
            return sending ? json(sending) : json({ error: 'This note was not found.' }, 404);
          }

          if (segs.length === 5 && segs[3] === 'labs' && request.method === 'POST') {
            const body = await readJsonBody(request);
            const turn = takeLabTurn({ store, ownerId: user.uid, paperId, lab: segs[4], headers: request.headers, env, body });
            // Lets it finish when the page closes in the meantime, as far as Cloudflare allows
            ctx?.waitUntil?.(turn.catch(() => {}));
            return json(await turn);
          }

          if (segs.length === 4 && segs[3] === 'film') {
            if (request.method === 'GET') return json(await getFilm({ store, ownerId: user.uid, paperId }));
            if (request.method === 'DELETE') return json(await store.deleteFilm(user.uid, paperId));
            if (request.method === 'POST') {
              const body = await readJsonBody(request);
              const step = takeFilmStep({ store, ownerId: user.uid, paperId, headers: request.headers, env, body, wait: options.filmWait });
              ctx?.waitUntil?.(step.catch(() => {}));
              return json(await step);
            }
          }

          if (segs.length === 5 && segs[3] === 'calls') {
            if (request.method === 'PUT') {
              return json({ call: await store.saveCall(user.uid, paperId, segs[4], await readJsonBody(request)) });
            }
            if (request.method === 'DELETE') return json(await store.deleteCall(user.uid, paperId, segs[4]));
          }

          if (segs.length === 5 && segs[3] === 'notes') {
            if (request.method === 'PUT') {
              const body = await readJsonBody(request);
              return json({ note: await store.saveNote(user.uid, paperId, segs[4], body) });
            }
            if (request.method === 'DELETE') return json(await store.deleteNote(user.uid, paperId, segs[4]));
          }

          if (segs.length === 4 && segs[3] === 'progress' && request.method === 'GET') {
            return json({ position: await store.getPosition(user.uid, paperId) });
          }

          if (segs.length === 4 && segs[3] === 'progress' && request.method === 'PATCH') {
            const body = await readJsonBody(request);
            const updated = await store.updatePaperProgress(
              user.uid,
              paperId,
              body
            );
            return json(updated);
          }

          if (segs.length === 4 && segs[3] === 'reading' && request.method === 'PATCH') {
            const body = await readJsonBody(request);
            const updated = await store.updatePaperReading(user.uid, paperId, body?.patch || body);
            return json(updated);
          }

          if (segs.length === 4 && segs[3] === 'tables' && request.method === 'PATCH') {
            return json(await store.saveTables(user.uid, paperId, await readJsonBody(request)));
          }

          // The paper read anew, in place of the text it has
          if (segs.length === 4 && segs[3] === 'text' && request.method === 'PUT') {
            const { answer, cleanUp } = await store.readAgain(user.uid, paperId, await readJsonBody(request));
            const cleaning = cleanUp();
            if (ctx?.waitUntil) ctx.waitUntil(cleaning);
            else await cleaning;
            return json(answer);
          }

          if (segs.length === 4 && segs[3] === 'original' && request.method === 'GET') {
            const original = await store.getOriginal(user.uid, paperId);
            if (!original) return json({ error: 'The original file of this paper was not kept.' }, 404);
            return fileResponse(original);
          }

          if (segs.length === 4 && segs[3] === 'original' && request.method === 'PUT') {
            const mimeType = (request.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
            return json(await store.saveOriginal(user.uid, paperId, mimeType, await request.arrayBuffer()));
          }

          if (segs.length === 4 && segs[3] === 'assets' && request.method === 'GET') {
            const assets = await store.listAssetsForPaper(user.uid, paperId);
            return json({ assets });
          }

          if (segs.length === 5 && segs[3] === 'assets') {
            const assetKey = segs[4];
            if (request.method === 'HEAD') {
              const meta = await store.getAssetMeta(user.uid, paperId, assetKey);
              if (!meta) return new Response(null, { status: 404 });
              return new Response(null, {
                status: 200,
                headers: {
                  'Content-Type': meta.mime_type || 'image/jpeg',
                  'Cache-Control': 'private, max-age=31536000, immutable',
                },
              });
            }
            if (request.method === 'GET') {
              const binary = await store.getAssetBinary(user.uid, paperId, assetKey);
              if (!binary) return json({ error: 'Asset not found.' }, 404);
              return new Response(binary.buffer, {
                status: 200,
                headers: {
                  'Content-Type': binary.mimeType,
                  'Cache-Control': 'private, max-age=31536000, immutable',
                },
              });
            }
            if (request.method === 'PUT') {
              const contentType = (request.headers.get('content-type') || '').toLowerCase();
              let saved;
              if (contentType.startsWith('image/')) {
                const bytes = new Uint8Array(await request.arrayBuffer());
                saved = await store.saveAsset(user.uid, paperId, assetKey, {
                  kind: request.headers.get('x-asset-kind') || 'figure',
                  pageNumber: Number(request.headers.get('x-asset-page') || 1),
                  width: Number(request.headers.get('x-asset-width') || 1),
                  height: Number(request.headers.get('x-asset-height') || 1),
                  createdAt: Number(request.headers.get('x-asset-created') || Date.now()),
                  mimeType: contentType.split(';')[0].trim(),
                  bytes,
                });
              } else {
                const body = await readJsonBody(request);
                saved = await store.saveAsset(user.uid, paperId, assetKey, body);
              }
              return json({ asset: saved }, 201);
            }
          }

          if (segs.length === 4 && segs[3] === 'audio') {
            if (request.method === 'GET') {
              const voiceId = url.searchParams.get('voiceId') || '';
              if (!voiceId) return json({ audio: {} });
              const audio = await store.listAudioForPaper(user.uid, paperId, voiceId);
              return json({ audio });
            }
            if (request.method === 'PUT') {
              const body = await readJsonBody(request);
              const saved = await store.saveAudioChunk(user.uid, { ...body, paperId });
              return json(saved, 201);
            }
          }

          if (segs.length === 5 && segs[3] === 'audio' && request.method === 'GET') {
            const audioBase64 = await store.getAudioClip(user.uid, paperId, segs[4]);
            if (!audioBase64) return json({ error: 'Audio not found.' }, 404);
            return json({ audioBase64 });
          }
        }

        // /api/exchanges/:exchangeId: one question with its answer
        if (segs.length === 3 && segs[1] === 'exchanges' && request.method === 'DELETE') {
          return json(await store.deleteExchange(user.uid, segs[2]));
        }

        // /api/research...
        if (segs[1] === 'research') {
          const ownerId = user.uid;
          if (segs.length === 2 && request.method === 'GET') return json({ research: await store.listResearch(ownerId) });
          if (segs.length === 2 && request.method === 'POST') {
            return json({ research: await startResearch({ store, ownerId, body: await readJsonBody(request) }) }, 201);
          }
          if (segs.length === 3 && request.method === 'GET') return json({ research: await getResearch({ store, ownerId, id: segs[2] }) });
          if (segs.length === 3 && request.method === 'POST') {
            const step = takeResearchStep({ store, ownerId, id: segs[2], headers: request.headers, env, body: await readJsonBody(request) });
            // Lets it finish when the page closes in the meantime, as far as Cloudflare allows
            ctx?.waitUntil?.(step.catch(() => {}));
            return json({ research: await step });
          }
          if (segs.length === 3 && request.method === 'DELETE') return json(await store.deleteResearch(ownerId, segs[2]));
          if (segs.length === 5 && segs[3] === 'papers' && request.method === 'PATCH') {
            const body = await readJsonBody(request);
            return json(await store.linkFound(ownerId, segs[2], segs[4], body?.paperId));
          }
        }

        // /api/projects...
        if (segs[1] === 'projects') {
          const { method } = request;
          if (segs.length === 2 && method === 'GET') return json({ projects: await store.listProjects(user.uid) });
          if (segs.length === 2 && method === 'POST') {
            return json({ project: await store.createProject(user.uid, await readJsonBody(request)) }, 201);
          }
          const projectId = segs[2];
          if (segs.length === 3 && method === 'PATCH') {
            const body = await readJsonBody(request);
            return json(await store.renameProject(user.uid, projectId, body?.name));
          }
          if (segs.length === 3 && method === 'DELETE') return json(await store.deleteProject(user.uid, projectId));
          if (segs.length === 4 && segs[3] === 'notebook' && method === 'GET') {
            return json(await store.getProjectNotebook(user.uid, projectId));
          }
          if (segs.length === 4 && segs[3] === 'ask' && method === 'POST') {
            const body = await readJsonBody(request);
            return json(
              await askAcrossProject({ store, ownerId: user.uid, projectId, headers: request.headers, env, body })
            );
          }
          if (segs.length === 5 && segs[3] === 'papers' && method === 'PUT') {
            return json(await store.addProjectPaper(user.uid, projectId, segs[4]));
          }
          if (segs.length === 5 && segs[3] === 'papers' && method === 'DELETE') {
            return json(await store.removeProjectPaper(user.uid, projectId, segs[4]));
          }
        }

        // /api/git-folders: where each project's notes went in the notes repository
        if (segs.length === 2 && segs[1] === 'git-folders' && request.method === 'GET') {
          return json(await describeFolders(store, env, user.uid));
        }

        // /api/reading-goals
        if (segs.length === 2 && segs[1] === 'reading-goals' && request.method === 'GET') {
          return json({ goals: await store.getReadingGoals(user.uid) });
        }
        if (segs.length === 3 && segs[1] === 'reading-goals' && request.method === 'PUT') {
          const body = await readJsonBody(request);
          const saved = await store.saveReadingGoal(user.uid, Number(segs[2]), body?.target);
          return json(saved);
        }

        // /api/readers: the AI readers and their personas
        if (segs[1] === 'readers' && segs.length <= 3) {
          const id = segs[2];
          const ofOwner = { store, ownerId: user.uid, id };
          if (!id && request.method === 'GET') return json({ readers: await listReaders(store, user.uid) });
          if (!id && request.method === 'POST') {
            return json(await addReader({ ...ofOwner, headers: request.headers, env, body: await readJsonBody(request) }), 201);
          }
          if (id && request.method === 'PUT') return json(await changeReader({ ...ofOwner, body: await readJsonBody(request) }));
          if (id && request.method === 'DELETE') return json(await removeReader(ofOwner));
        }

        // /api/queue
        if (segs.length === 2 && segs[1] === 'queue') {
          if (request.method === 'GET') {
            return json({ paperIds: await store.getQueue(user.uid) });
          }
          if (request.method === 'PUT') {
            const body = await readJsonBody(request);
            return json(await store.saveQueue(user.uid, body?.paperIds));
          }
        }

        // /api/topics
        if (segs.length === 2 && segs[1] === 'topics') {
          if (request.method === 'GET') {
            return json({ topics: await store.getTopics(user.uid) });
          }
          if (request.method === 'PUT') {
            const body = await readJsonBody(request);
            return json(await store.saveTopics(user.uid, body?.topics));
          }
        }

        // /api/preview-links
        if (segs.length === 2 && segs[1] === 'preview-links') {
          if (request.method === 'GET') {
            const tokens = await store.listTokensForOwner(user.uid);
            return json({ links: tokens.map((rec) => formatLinkResponse(request, rec, env)) });
          }
          if (request.method === 'POST') {
            const body = await readJsonBody(request);
            const scope = body?.scope === 'paper' ? 'paper' : 'library';
            const paperId = scope === 'paper' ? String(body?.paperId || '').trim() : null;
            const rotate = Boolean(body?.rotate);

            if (scope === 'paper') {
              if (!paperId) return json({ error: 'paperId is required for paper preview links.' }, 400);
              const paper = await store.getPaper(paperId);
              if (!paper || paper.ownerId !== user.uid) {
                return json({ error: 'Paper not found in your library.' }, 404);
              }
            }

            const existing = await store.listTokensForOwner(user.uid);
            const matching = existing.filter(
              (t) => t.scope === scope && (scope === 'library' || t.paperId === paperId)
            );
            if (matching.length > 0 && !rotate) {
              return json({ link: formatLinkResponse(request, matching[0], env) });
            }
            if (rotate && matching.length > 0) {
              await Promise.all(matching.map((m) => store.deleteToken(m.token)));
            }

            const token = randomBase64UrlToken(24);
            const record = {
              token,
              scope,
              paperId,
              ownerId: user.uid,
              createdAt: Date.now(),
              active: true,
            };
            await store.saveToken(record);
            return json({ link: formatLinkResponse(request, record, env) }, 201);
          }
        }

        if (segs.length === 3 && segs[1] === 'preview-links' && request.method === 'DELETE') {
          const token = segs[2].trim();
          if (!TOKEN_PATTERN.test(token)) return json({ error: 'Preview link not found.' }, 404);
          const existing = await store.getToken(token);
          if (!existing || existing.ownerId !== user.uid) {
            return json({ error: 'Preview link not found.' }, 404);
          }
          await store.deleteToken(token);
          return json({ revoked: true });
        }

        return json({ error: 'Not found.' }, 404);
      }

      // On the dedicated agent preview host, gate ALL static pages & assets behind a valid 192-bit token
      let cookiesToSet = [];
      if (isAgentPreviewHost) {
        const store = options.store || createCloudflareStore(env);
        const queryToken = url.searchParams.get('preview')?.trim() || '';
        const cookieToken = getCookie(request, 'sp_preview_gate') || getCookie(request, 'sp_agent_token');
        const candidate = queryToken || cookieToken;

        const deny = (status, title, message) => {
          const headers = new Headers({
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          headers.append('Set-Cookie', buildCookie('sp_agent_token', '', 0));
          headers.append('Set-Cookie', buildCookie('sp_preview_gate', '', 0));
          return new Response(lockPageHtml(title, message), { status, headers });
        };

        if (!candidate) {
          return deny(
            401,
            'Preview link required',
            'Open this site using an active preview link from Settings -> Agent & live preview on smart-paper.pages.dev.'
          );
        }
        if (!TOKEN_PATTERN.test(candidate)) {
          return deny(
            404,
            'Preview link invalid or revoked',
            'This preview link is not valid. Generate a fresh link in Settings -> Agent & live preview on smart-paper.pages.dev.'
          );
        }
        const tok = await store.getToken(candidate);
        const allowedEmails = parseCsvSet(env?.ALLOWED_EMAILS);
        if (!tok || (allowedEmails.size > 0 && !allowedEmails.has(String(tok.ownerId || '').toLowerCase()))) {
          return deny(
            404,
            'Preview link invalid or revoked',
            'This preview link is no longer active. Generate a fresh link in Settings -> Agent & live preview on smart-paper.pages.dev.'
          );
        }

        if (queryToken) {
          cookiesToSet.push(buildCookie('sp_preview_gate', tok.token, 86400));
          if (tok.scope === 'library') {
            cookiesToSet.push(buildCookie('sp_agent_token', tok.token, 86400));
          } else {
            // Single-paper share links stay strictly read-only
            cookiesToSet.push(buildCookie('sp_agent_token', '', 0));
          }
        }
      }

      // Static frontend assets & SPA fallback via Cloudflare Pages ASSETS binding
      if (env.ASSETS) {
        let assetResp = await env.ASSETS.fetch(request);
        if (pathname.startsWith('/assets/')) {
          // Pages answers with index.html for files it doesn't have. After a deploy, that would be kept as the script.
          const isMissing = !assetResp.ok || (assetResp.headers.get('Content-Type') || '').startsWith('text/html');
          if (isMissing && assetResp.status !== 304) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
          // Their names change with their contents, so a browser never has to ask for them again
          const headers = new Headers(assetResp.headers);
          headers.set('Cache-Control', 'private, max-age=31536000, immutable');
          return new Response(assetResp.body, { status: assetResp.status, headers });
        }
        if (assetResp.status === 404 && request.method === 'GET' && !/\.[a-z0-9]{1,8}$/i.test(pathname)) {
          assetResp = await env.ASSETS.fetch(new Request(new URL('/index.html', url.origin), request));
        }
        if (cookiesToSet.length > 0) {
          const headers = new Headers(assetResp.headers);
          headers.set('Cache-Control', 'no-store');
          for (const c of cookiesToSet) headers.append('Set-Cookie', c);
          return new Response(assetResp.body, { status: assetResp.status, headers });
        }
        return assetResp;
      }

      return new Response('Not found', { status: 404 });
    } catch (err) {
      if (err instanceof StoreError) {
        return json({ error: err.message }, err.status);
      }
      console.error('Worker request failed:', err);
      return json({ error: err instanceof Error ? err.message : 'Internal server error.' }, 500);
    }
  }

  return async function handle(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const answer = handleRequest(request, env, ctx);
    // Lets a recording be made and kept when the page closes in the meantime, as far as Cloudflare allows
    if (pathname.startsWith('/api/tts/')) ctx?.waitUntil?.(answer);
    const response = await answer;
    // Only a signed-in reader's requests get an answer that is ok here, apart from the health check
    if (ctx?.waitUntil && response.ok && pathname.startsWith('/api/') && pathname !== '/api/health') {
      const store = options.store || createCloudflareStore(env);
      const work = afterRequest({ store, env, method: request.method, pathname, wait: options.notesWait });
      if (work) ctx.waitUntil(work);
    }
    return response;
  };
}

const defaultHandler = createWorkerHandler();

export default {
  fetch(request, env, ctx) {
    return defaultHandler(request, env, ctx);
  },
};
