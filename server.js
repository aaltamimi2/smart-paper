import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { registerArxivSourceRoute } from './server/arxivSource.js';
import { registerOpenPaperRoute } from './server/openPaper.js';
import { registerPublishedRoute } from './server/published.js';
import { registerFeedRoutes } from './server/feed.js';
import { registerSuggestionRoute } from './server/suggestions.js';
import {
  createFirestorePreviewStore,
  registerOwnerPreviewManagementRoutes,
  registerPublicPreviewRoutes,
} from './server/previewRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load public Firebase Web config to get projectId cleanly
let firebaseConfig = { projectId: process.env.GOOGLE_CLOUD_PROJECT || '' };
try {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
} catch (err) {
  console.warn('Could not read firebase-applet-config.json:', err.message);
}

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId || undefined });
const adminAuth = getAuth(adminApp);
const adminDb = firebaseConfig.firestoreDatabaseId
  ? getFirestore(adminApp, firebaseConfig.firestoreDatabaseId)
  : getFirestore(adminApp);
const previewStore = createFirestorePreviewStore(adminDb);

const app = express();

// Who may use the API comes only from the server's configuration. With nothing configured, nobody can.
const ALLOWED_EMAILS = new Set(
  (process.env.ALLOWED_EMAILS || '')
    .split(/[,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);
if (ALLOWED_EMAILS.size === 0) {
  console.error('ALLOWED_EMAILS is not set: every API request will be refused.');
}

// Lightweight safety brake against runaway client retry loops or quota burn
const rateBuckets = new Map();
function createRateLimiter({ name, maxPerMinute, maxPerDay }) {
  return (req, res, next) => {
    const uid = req.user?.uid || req.ip || 'anon';
    const now = Date.now();
    const minWindow = 60_000;
    const dayWindow = 86_400_000;
    const key = `${name}:${uid}`;
    const entry = rateBuckets.get(key) || { minHits: [], dayHits: [] };
    entry.minHits = entry.minHits.filter((t) => now - t < minWindow);
    entry.dayHits = entry.dayHits.filter((t) => now - t < dayWindow);

    if (entry.minHits.length >= maxPerMinute) {
      return res.status(429).json({
        error: `Rate limit reached (${maxPerMinute}/min for ${name}). Please pause a moment and try again.`,
      });
    }
    if (entry.dayHits.length >= maxPerDay) {
      return res.status(429).json({
        error: `Daily safety cap reached (${maxPerDay}/day for ${name}).`,
      });
    }
    entry.minHits.push(now);
    entry.dayHits.push(now);
    rateBuckets.set(key, entry);
    return next();
  };
}

const apiComputeLimiter = createRateLimiter({ name: 'compile-ask', maxPerMinute: 30, maxPerDay: 250 });
// The home page asks once for each followed topic and each figure, so it has an allowance of its own
const feedLimiter = createRateLimiter({ name: 'feed', maxPerMinute: 120, maxPerDay: 3000 });
const apiTtsLimiter = createRateLimiter({ name: 'tts', maxPerMinute: 60, maxPerDay: 600 });
const previewReadLimiter = createRateLimiter({ name: 'preview-read', maxPerMinute: 120, maxPerDay: 3000 });

// Verify Firebase Auth ID tokens cryptographically AND restrict to allowlisted verified owner email(s)
async function requireAuth(req, res, next) {
  if (ALLOWED_EMAILS.size === 0) {
    return res.status(503).json({
      error: 'This Smart Paper server has no owner account configured. Set ALLOWED_EMAILS on the server.',
      code: 'OWNER_NOT_CONFIGURED',
    });
  }
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(match[1]);
    const email = String(decoded.email || '').trim().toLowerCase();
    if (decoded.email_verified !== true || !email || !ALLOWED_EMAILS.has(email)) {
      console.warn('Blocked unauthorized account access attempt');
      return res.status(403).json({
        error: 'This private Smart Paper instance is restricted to the owner account.',
        code: 'OWNER_ONLY',
      });
    }
    req.user = decoded;
    return next();
  } catch (err) {
    console.warn('Token verification failed:', err.message);
    return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    ownerRestricted: true,
    serverKeys: {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      openai: Boolean(process.env.OPENAI_API_KEY),
      elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY),
    },
  });
});

// Strictly read-only revocable preview endpoints for headless browsers & coding agents
registerPublicPreviewRoutes(app, previewStore, previewReadLimiter);

// Every API route below this line needs the owner account. The check runs before the body is
// parsed, so that strangers can't make the server buffer large uploads.
app.use('/api', requireAuth);
app.use(express.json({ limit: '35mb' }));

app.get('/api/auth/check', (req, res) => {
  res.json({ authorized: true, uid: req.user.uid });
});

registerOwnerPreviewManagementRoutes(app, previewStore, apiComputeLimiter);

// arXiv's own HTML of a paper, which carries the exact text and equations
registerArxivSourceRoute(app, apiComputeLimiter);

// Open-access papers from outside arXiv, and recent ones worth suggesting
registerOpenPaperRoute(app, apiComputeLimiter);
registerPublishedRoute(app, apiComputeLimiter);
registerSuggestionRoute(app, apiComputeLimiter);

// New articles for the home page
registerFeedRoutes(app, feedLimiter);

// Safe arXiv PDF fetcher (avoids browser CORS issues when pasting an arXiv URL or ID)
app.post('/api/fetch-arxiv', apiComputeLimiter, async (req, res) => {
  try {
    const raw = String(req.body?.input || '').trim();
    const idMatch = raw.match(
      /(?:arxiv\.org\/(?:abs|pdf|html)\/)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i
    );
    if (!idMatch) {
      return res.status(400).json({ error: 'Invalid arXiv URL or ID (example: 1706.03762).' });
    }
    const arxivId = idMatch[1];
    const pdfUrl = `https://arxiv.org/pdf/${encodeURIComponent(arxivId)}.pdf`;
    const response = await fetch(pdfUrl, {
      headers: { 'User-Agent': 'SmartPaperReader/1.0 (+https://github.com/aaltamimi2/smart-paper)' },
    });
    if (response.status === 404) return res.status(404).json({ error: 'arXiv has no paper with this number.' });
    if (!response.ok) {
      return res.status(502).json({ error: `arXiv could not send this paper (${response.status}). Try again in a moment.` });
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('pdf') && !contentType.includes('octet-stream')) {
      return res.status(502).json({ error: 'arXiv did not return a PDF for that identifier.' });
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > 35 * 1024 * 1024) {
      return res.status(413).json({ error: 'PDF exceeds 35 MB limit.' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Arxiv-Id', arxivId);
    return res.send(buffer);
  } catch (err) {
    console.error('arXiv fetch failed:', err);
    return res.status(500).json({ error: 'Failed to download arXiv PDF.' });
  }
});

/**
 * Surgical AI Enricher Prompt:
 * Body prose is NEVER regenerated by the LLM — our client extracts 100% literal prose word-for-word
 * directly from the PDF. The model's sole job is to look at the rendered PDF pages + extracted text and
 * return surgical overlays: clean equations (KaTeX + professor narration + term spotlight cues),
 * exact figure/table crop boxes + verbatim captions + visual callouts, global symbol definitions,
 * and inline math speech cleanups.
 */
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

Return ONLY valid JSON with this exact shape:
{
  "title": "string",
  "authors": "string",
  "venue": "string",
  "abstract": "string",
  "symbolRegistry": [
    { "symbol": "d_k", "spoken": "d sub k", "meaning": "dimension of queries and keys", "firstChapter": "3.2 Attention" }
  ],
  "pronunciationGlossary": [
    { "term": "arXiv", "spoken": "archive" }
  ],
  "inlineMathFixes": [
    { "find": "dmodel", "spoken": "d-model" }
  ],
  "equations": [
    {
      "pageNumber": 4,
      "equationLabel": "Equation (1)",
      "anchorBefore": "packed together into a matrix Q",
      "rawSnippet": "Attention(Q, K, V ) = softmax",
      "latex": "\\\\text{Attention}(Q, K, V) = \\\\text{softmax}\\\\left(\\\\frac{Q K^T}{\\\\sqrt{d_k}}\\\\right) V",
      "spokenText": "In Equation 1, attention takes the dot product of queries and keys, scales by the square root of d sub k, applies softmax, and multiplies by the values V.",
      "equationTerms": [
        { "id": "t1", "latex": "Q K^T", "label": "Query-Key Similarity", "spokenCue": "dot product of queries and keys" }
      ],
      "activeSymbols": ["Q", "K", "V", "d_k"]
    }
  ],
  "figures": [
    {
      "kind": "figure",
      "figureLabel": "Figure 2",
      "pageNumber": 4,
      "cropBox": [0.10, 0.08, 0.80, 0.34],
      "figureCaption": "Figure 2: (left) Scaled Dot-Product Attention. (right) Multi-Head Attention consisting of several attention layers running in parallel.",
      "spokenText": "Figure 2. Left: Scaled Dot-Product Attention. Right: Multi-Head Attention consisting of several attention layers running in parallel.",
      "callouts": [
        { "label": "Scaled Dot-Product", "box": [0.05, 0.12, 0.42, 0.78], "spokenCue": "Scaled Dot-Product Attention" }
      ]
    }
  ]
}`;
}

function extractJsonObject(rawText) {
  const trimmed = String(rawText || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      return JSON.parse(fenced[1].trim());
    }
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(trimmed.slice(first, last + 1));
    }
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
        parts.push({
          inline_data: {
            mime_type: mimeMatch[1],
            data,
          },
        });
      }
    }
  }

  const endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
  const resp = await fetch(`${endpoint}?key=${encodeURIComponent(apiKey)}`, {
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
  });

  if (!resp.ok) {
    const errBody = await resp.text();
    throw new Error(`Gemini API error (${resp.status}): ${errBody.slice(0, 300)}`);
  }
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }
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
      content.push({
        type: 'image_url',
        image_url: { url: page.imageDataUrl, detail: 'high' },
      });
    }
  }

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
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
    const errBody = await resp.text();
    throw new Error(`OpenAI API error (${resp.status}): ${errBody.slice(0, 300)}`);
  }
  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) {
    throw new Error('OpenAI returned an empty response.');
  }
  return extractJsonObject(text);
}

async function handleSurgicalEnrich(req, res) {
  try {
    const {
      pages = [],
      mathMode = 'professor',
      figureInterludes = false,
      provider = 'gemini',
      isContinuation = false,
      knownSymbols = [],
    } = req.body || {};

    if (!Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ error: 'No pages provided for enrichment.' });
    }

    const geminiKey = String(req.headers['x-gemini-key'] || process.env.GEMINI_API_KEY || '').trim();
    const openaiKey = String(req.headers['x-openai-key'] || process.env.OPENAI_API_KEY || '').trim();

    const useProvider =
      provider === 'openai' && openaiKey
        ? 'openai'
        : geminiKey
          ? 'gemini'
          : openaiKey
            ? 'openai'
            : null;

    if (!useProvider) {
      return res.status(400).json({
        error:
          'No AI model API key provided. Add a Gemini or OpenAI API key in Settings for multimodal equation & figure enrichment.',
        code: 'MISSING_LLM_KEY',
      });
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

    return res.json({ provider: useProvider, result: enriched });
  } catch (err) {
    console.error('Surgical enrich failed:', err);
    return res.status(500).json({ error: err.message || 'Enrichment failed.' });
  }
}

app.post('/api/papers/enrich', apiComputeLimiter, handleSurgicalEnrich);
app.post('/api/papers/compile', apiComputeLimiter, handleSurgicalEnrich);

// Convert ElevenLabs character-level alignment into exact millisecond word timings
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

function applyPronunciationGlossary(text, glossary) {
  let out = String(text || '');
  if (!Array.isArray(glossary) || glossary.length === 0) return out;
  for (const item of glossary) {
    const term = String(item?.term || '').trim();
    const spoken = String(item?.spoken || '').trim();
    if (!term || !spoken || term.toLowerCase() === spoken.toLowerCase()) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'g');
    out = out.replace(regex, spoken);
  }
  return out;
}

// ElevenLabs Text-to-Speech with millisecond character/word timestamps
app.post('/api/tts/elevenlabs', apiTtsLimiter, async (req, res) => {
  try {
    const apiKey = String(
      req.headers['x-elevenlabs-key'] || process.env.ELEVENLABS_API_KEY || ''
    ).trim();
    if (!apiKey) {
      return res.status(400).json({
        error: 'No ElevenLabs API key configured.',
        code: 'MISSING_ELEVENLABS_KEY',
      });
    }

    const {
      text = '',
      voiceId = 'JBFqnCBsd6RMkjVDRZzb',
      modelId = 'eleven_flash_v2_5',
      previousText = '',
      nextText = '',
      glossary = [],
    } = req.body || {};

    const cleanText = applyPronunciationGlossary(String(text).trim(), glossary).slice(0, 2600);
    if (!cleanText) {
      return res.status(400).json({ error: 'Empty text for speech synthesis.' });
    }

    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
      voiceId
    )}/with-timestamps?output_format=mp3_44100_64`;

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

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': apiKey,
      },
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return res.status(resp.status).json({
        error: `ElevenLabs error (${resp.status}): ${errText.slice(0, 300)}`,
      });
    }

    const data = await resp.json();
    const audioBase64 = data.audio_base64 || '';
    if (!audioBase64) {
      return res.status(502).json({ error: 'ElevenLabs returned empty audio.' });
    }

    const { wordTimings, durationMs } = alignmentToWordTimings(
      data.normalized_alignment || data.alignment
    );

    return res.json({
      audioBase64,
      mimeType: 'audio/mpeg',
      durationMs: durationMs || Math.max(2000, Math.round((cleanText.split(/\s+/).length / 2.6) * 1000)),
      wordTimings,
    });
  } catch (err) {
    console.error('ElevenLabs TTS failed:', err);
    return res.status(500).json({ error: err.message || 'Audio synthesis failed.' });
  }
});

// "Raise Hand" pause-and-ask Q&A grounded in the exact current segment & symbols
app.post('/api/ask', apiComputeLimiter, async (req, res) => {
  try {
    const {
      question = '',
      paperTitle = '',
      currentSegment = null,
      symbolRegistry = [],
      surroundingContext = '',
      provider = 'gemini',
    } = req.body || {};

    if (!String(question).trim()) {
      return res.status(400).json({ error: 'Please enter a question.' });
    }

    const geminiKey = String(req.headers['x-gemini-key'] || process.env.GEMINI_API_KEY || '').trim();
    const openaiKey = String(req.headers['x-openai-key'] || process.env.OPENAI_API_KEY || '').trim();
    const useProvider =
      provider === 'openai' && openaiKey
        ? 'openai'
        : geminiKey
          ? 'gemini'
          : openaiKey
            ? 'openai'
            : null;

    if (!useProvider) {
      return res.status(400).json({
        error: 'Add a Gemini or OpenAI API key in Settings to ask questions while watching.',
      });
    }

    const prompt = `You are a sharp, concise research professor answering a reader's question paused mid-paper on "${paperTitle}".
Current segment:
${JSON.stringify(currentSegment, null, 2)}

Known paper symbols:
${JSON.stringify(symbolRegistry.slice(0, 35))}

Surrounding verbatim context:
${String(surroundingContext).slice(0, 3500)}

Reader's question: ${question}

Answer clearly in 2-5 crisp sentences. Refer to the exact equations, symbols, or figures on screen without filler.`;

    let answer = '';
    if (useProvider === 'gemini') {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          geminiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 600 },
          }),
        }
      );
      if (!resp.ok) throw new Error(`Gemini error (${resp.status})`);
      const data = await resp.json();
      answer = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    } else {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.3,
          max_tokens: 600,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!resp.ok) throw new Error(`OpenAI error (${resp.status})`);
      const data = await resp.json();
      answer = data?.choices?.[0]?.message?.content || '';
    }

    return res.json({ answer: answer.trim() });
  } catch (err) {
    console.error('Ask endpoint failed:', err);
    return res.status(500).json({ error: err.message || 'Could not answer question.' });
  }
});

// Serve built Vite SPA
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/preview-api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`Smart Paper server listening at http://localhost:${PORT}`);
});
