import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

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

const app = express();
app.use(express.json({ limit: '35mb' }));

// Verify Firebase Auth ID tokens cryptographically via Firebase Admin SDK
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(match[1]);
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
    serverKeys: {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      openai: Boolean(process.env.OPENAI_API_KEY),
      elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY),
    },
  });
});

// Safe arXiv PDF fetcher (avoids browser CORS issues when pasting an arXiv URL or ID)
app.post('/api/fetch-arxiv', requireAuth, async (req, res) => {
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
    if (!response.ok) {
      return res.status(502).json({ error: `Could not fetch arXiv PDF (${response.status}).` });
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('pdf') && !contentType.includes('octet-stream')) {
      return res.status(502).json({ error: 'arXiv did not return a PDF for that identifier.' });
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > 30 * 1024 * 1024) {
      return res.status(413).json({ error: 'PDF exceeds 30 MB limit.' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Arxiv-Id', arxivId);
    return res.send(buffer);
  } catch (err) {
    console.error('arXiv fetch failed:', err);
    return res.status(500).json({ error: 'Failed to download arXiv PDF.' });
  }
});

function buildCompilerPrompt({ mathMode, figureInterludes, skipBoilerplate, isContinuation, knownSymbols }) {
  const mathGuidance =
    mathMode === 'strict'
      ? 'Speak equations with clean, accurate mathematical phrasing ("the sum over i from 1 to N of...") without raw LaTeX syntax.'
      : mathMode === 'guided'
        ? 'Speak equations like a clear professor at a whiteboard: explain what each major term computes in plain researcher English while referencing the symbol names, plus one crisp sentence of intuition.'
        : 'Speak equations the way a professor or researcher naturally says them aloud in a seminar: convey the semantic meaning and key symbol names cleanly without reading raw LaTeX punctuation or subscripts robotically.';

  const figureGuidance = figureInterludes
    ? 'Whenever a major figure or results table is referenced in prose, insert a dedicated figure/table segment right after that referencing sentence with a crisp 15-25 second walkthrough of the key visual structure or winning rows, plus 2-3 normalized highlight callouts [x, y, w, h] relative to the cropped figure.'
    : 'Whenever a figure or results table is referenced in prose, bind a figure/table segment right at that moment using the authors caption/referencing prose (plus normalized cropBox and 1-3 visual spotlight callouts) without adding extra commentary.';

  const boilerplateRule = skipBoilerplate
    ? 'Mark References, Acknowledgements, Ethics/Broader Impact statements, and Appendix sections with isBoilerplate: true and omit raw bibliography lists.'
    : 'Include all sections cleanly, still skipping raw reference list entries.';

  const continuityNote = isContinuation
    ? `This is a continuation batch of the same paper. Reuse these already-defined symbols consistently: ${JSON.stringify(knownSymbols.slice(0, 40))}. Only return new segments, any newly discovered symbols, and new pronunciation entries.`
    : 'Extract paper metadata (title, authors, venue, abstract), global symbolRegistry, pronunciationGlossary, and all segments for these pages.';

  return `You are Smart Paper's Director & Script Compiler. Your job is to transform an academic research paper into a VERBATIM-FIRST, YouTube-style video script—NOT a podcast, NOT a loose summary.

CORE FIDELITY RULES:
1. PROSE MUST STAY FAITHFUL TO THE PAPER: Preserve the authors' actual prose, claims, technical precision, and narrative order. Do NOT invent casual banter, podcast hosts, or hand-wavy summaries.
2. SPOKEN HYGIENE:
   - Remove running headers, footers, page numbers, arXiv stamps, and line-break hyphens.
   - Strip numeric citation brackets like [12, 14, 15] from spokenText (place them in the segment's citations array so they show visually as clean chips!).
   - Keep named citations natural ("Vaswani and colleagues" instead of "Vaswani et al., 2017").
   - Convert inline math in prose into natural spoken English inside spokenText while preserving clean $...$ LaTeX in displayText.
3. PROFESSOR-STYLE EQUATIONS: ${mathGuidance}
   - For every key display equation, emit a dedicated segment with type="equation", clean KaTeX latex, spokenText, and equationTerms: an array of 2-4 sub-expressions [{ id, latex, label, spokenCue }] where spokenCue is an EXACT short phrase (2-6 words) appearing verbatim inside spokenText so the player highlights each term in lockstep with the voice!
4. DEFERRED-FLOAT FIGURES & TABLES: ${figureGuidance}
   - Do NOT read figures where LaTeX floated them out of order; trigger them at the sentence that references them!
   - Provide pageNumber (1-indexed page where the figure/table lives) and cropBox: [x, y, w, h] in normalized 0..1 page coordinates tightly framing that figure/table (excluding surrounding prose).
5. SEGMENT PACING: Keep each segment 25-85 words (~10-30 seconds spoken) so playback streams smoothly and stays visually dynamic. Break long paragraphs into 2-3 clean segments.
6. BOILERPLATE: ${boilerplateRule}
7. ${continuityNote}

Return ONLY valid JSON matching this exact shape:
{
  "title": "string",
  "authors": "string",
  "venue": "string",
  "abstract": "string",
  "symbolRegistry": [
    { "symbol": "\\\\theta", "spoken": "theta", "meaning": "model parameters", "firstChapter": "Method" }
  ],
  "pronunciationGlossary": [
    { "term": "arXiv", "spoken": "archive" }
  ],
  "segments": [
    {
      "chapterTitle": "1. Introduction",
      "isBoilerplate": false,
      "type": "heading | prose | equation | figure | table",
      "pageNumber": 1,
      "displayText": "Author's faithful text with inline $LaTeX$ preserved",
      "spokenText": "Clean spoken narration for TTS (no raw brackets or LaTeX syntax)",
      "citations": ["[1]", "[4, 5]"],
      "latex": "optional clean display KaTeX for type=equation",
      "equationLabel": "optional e.g. Equation (1)",
      "equationTerms": [
        { "id": "t1", "latex": "Q K^T", "label": "Query-key similarity", "spokenCue": "dot product of queries and keys" }
      ],
      "activeSymbols": ["\\\\theta"],
      "figureLabel": "optional e.g. Figure 1 or Table 2",
      "figureCaption": "optional concise caption",
      "cropBox": [0.08, 0.06, 0.84, 0.34],
      "callouts": [
        { "label": "Encoder Stack", "box": [0.05, 0.15, 0.42, 0.72], "spokenCue": "left encoder stack" }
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

async function compileBatchWithGemini({ apiKey, prompt, pages }) {
  const parts = [{ text: prompt }];
  for (const page of pages) {
    parts.push({
      text: `\n=== PAGE ${page.pageNumber} TEXT ===\n${String(page.text || '').slice(0, 7500)}`,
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
        temperature: 0.2,
        responseMimeType: 'application/json',
        maxOutputTokens: 16384,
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

async function compileBatchWithOpenAI({ apiKey, prompt, pages }) {
  const content = [{ type: 'text', text: prompt }];
  for (const page of pages) {
    content.push({
      type: 'text',
      text: `\n=== PAGE ${page.pageNumber} TEXT ===\n${String(page.text || '').slice(0, 7500)}`,
    });
    if (page.imageDataUrl && page.imageDataUrl.startsWith('data:image/')) {
      content.push({
        type: 'image_url',
        image_url: { url: page.imageDataUrl, detail: 'low' },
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
      temperature: 0.2,
      response_format: { type: 'json_object' },
      max_tokens: 14000,
      messages: [
        {
          role: 'system',
          content: 'You compile academic papers into verbatim-first structured lecture video JSON.',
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

// Compile a batch of pages into verbatim-first segments, symbols, and figure callouts
app.post('/api/papers/compile', requireAuth, async (req, res) => {
  try {
    const {
      pages = [],
      mathMode = 'professor',
      figureInterludes = true,
      skipBoilerplate = true,
      provider = 'gemini',
      isContinuation = false,
      knownSymbols = [],
    } = req.body || {};

    if (!Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ error: 'No pages provided for compilation.' });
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
          'No AI model API key provided. Add a Gemini or OpenAI API key in Settings for multimodal math & figure compilation.',
        code: 'MISSING_LLM_KEY',
      });
    }

    const prompt = buildCompilerPrompt({
      mathMode,
      figureInterludes,
      skipBoilerplate,
      isContinuation,
      knownSymbols,
    });

    const compiled =
      useProvider === 'gemini'
        ? await compileBatchWithGemini({ apiKey: geminiKey, prompt, pages })
        : await compileBatchWithOpenAI({ apiKey: openaiKey, prompt, pages });

    return res.json({ provider: useProvider, result: compiled });
  } catch (err) {
    console.error('Compile batch failed:', err);
    return res.status(500).json({ error: err.message || 'Compilation failed.' });
  }
});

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
app.post('/api/tts/elevenlabs', requireAuth, async (req, res) => {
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

    const cleanText = applyPronunciationGlossary(String(text).trim(), glossary).slice(0, 2400);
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
app.post('/api/ask', requireAuth, async (req, res) => {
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

    const prompt = `You are a sharp, concise research professor answering a viewer's question paused mid-lecture on the paper "${paperTitle}".
Current segment:
${JSON.stringify(currentSegment, null, 2)}

Known paper symbols:
${JSON.stringify(symbolRegistry.slice(0, 30))}

Surrounding context:
${String(surroundingContext).slice(0, 3000)}

Viewer's question: ${question}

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
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`Smart Paper server listening at http://localhost:${PORT}`);
});
