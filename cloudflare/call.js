// What a voice call needs from the server: hearing, thinking, speaking, and looking things up.
// The conversation itself runs in the browser. Keys come with the request or from the server's secrets.

import { fetchArticleXml, searchLiterature } from '../server/literature.js';
import { describeRefusal, ModelError, streamChat } from '../server/openrouter.js';
import { speakWithFish } from './fishVoice.js';
import { StoreError } from './store.js';

const MAX_AUDIO_BYTES = 6 * 1024 * 1024;
/** Bytes before the samples in the WAV files that the app records: 16 kHz, 16 bit, mono */
const WAV_HEADER = 44;
const MAX_SPOKEN = 1200;
const MAX_KEYTERMS = 60;
const SPEECH_TIMEOUT_MS = 30_000;
const VOICE_ID = /^[A-Za-z0-9]{10,40}$/;
const ELEVENLABS = 'https://api.elevenlabs.io/v1';
const OPENROUTER = 'https://openrouter.ai/api/v1';
/** Used without an ElevenLabs key */
const LISTENER = 'openai/whisper-large-v3-turbo';
const SPEAKER = { model: 'hexgrad/kokoro-82m', voice: 'af_heart' };

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function keysOf(headers, env) {
  const key = (header, ...secrets) => String(headers.get(header) || secrets.map((s) => env[s]).find(Boolean) || '').trim();
  return {
    openrouter: key('x-openrouter-key', 'OPENROUTER_API_KEY'),
    // A key of its own keeps narration, which spends far more, from using the one that is meant for talking
    elevenlabs: key('x-elevenlabs-key', 'ELEVENLABS_CALL_KEY', 'ELEVENLABS_API_KEY'),
  };
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    throw new StoreError(400, 'Request body must be valid JSON.');
  }
}

async function accepted(name, response) {
  if (response.ok) return response;
  await response.body?.cancel();
  console.error(`${name} refused a request (${response.status})`);
  throw new StoreError(502, describeRefusal(name, response.status));
}

/**
 * Asks ElevenLabs. Gives null when it refuses and OpenRouter can take over, as when a small plan's
 * credit is used up in the middle of a call.
 */
async function elevenLabs(keys, path, init) {
  const response = await fetch(`${ELEVENLABS}/${path}`, { ...init, headers: { ...init.headers, 'xi-api-key': keys.elevenlabs } });
  if (response.ok || !keys.openrouter) return accepted('ElevenLabs', response);
  await response.body?.cancel();
  console.warn(`ElevenLabs refused a request (${response.status}), so OpenRouter takes it`);
  return null;
}

/* ------------------------------------------------------------- hearing */

/** Paper words the listener is likely to hear, which speech recognition would otherwise misspell */
export function cleanKeyterms(value) {
  const terms = String(value ?? '')
    .split('\n')
    .map((t) => t.replace(/[<>{}[\]\\]/g, '').trim())
    .filter((t) => t.length > 1 && t.length < 50 && t.split(/\s+/).length <= 5);
  return [...new Set(terms)].slice(0, MAX_KEYTERMS);
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Takes a form with `audio` (WAV) and `keyterms`, one a line. Answers { text }. */
async function listen(request, keys) {
  const form = await request.formData().catch(() => null);
  const audio = form?.get('audio');
  if (!audio || typeof audio === 'string') throw new StoreError(400, 'No sound was sent.');
  if (audio.size > MAX_AUDIO_BYTES) throw new StoreError(413, 'This was too long to understand in one go.');
  const signal = AbortSignal.timeout(SPEECH_TIMEOUT_MS);

  if (keys.elevenlabs) {
    const sent = new FormData();
    // Plain samples, without the WAV header, are transcribed sooner
    sent.set('file', audio.slice(WAV_HEADER), 'speech.pcm');
    sent.set('file_format', 'pcm_s16le_16');
    sent.set('model_id', 'scribe_v2');
    sent.set('language_code', 'en');
    sent.set('tag_audio_events', 'false');
    sent.set('timestamps_granularity', 'none');
    for (const term of cleanKeyterms(form.get('keyterms'))) sent.append('keyterms', term);
    const response = await elevenLabs(keys, 'speech-to-text', { method: 'POST', signal, body: sent });
    if (response) return json({ text: String((await response.json()).text ?? '').trim() });
  }
  const response = await accepted(
    'OpenRouter',
    await fetch(`${OPENROUTER}/audio/transcriptions`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${requireOpenRouter(keys)}` },
      body: JSON.stringify({
        model: LISTENER,
        language: 'en',
        input_audio: { data: toBase64(new Uint8Array(await audio.arrayBuffer())), format: 'wav' },
      }),
    })
  );
  return json({ text: String((await response.json()).text ?? '').trim() });
}

/* ------------------------------------------------------------ speaking */

/**
 * Answers with an MP3 of one or two sentences. `fishVoiceId` asks for Fish, and the `X-Voice` header says whether
 * it was Fish that spoke.
 */
async function speak(request, keys) {
  const body = await readBody(request);
  const text = String(body?.text ?? '').trim().slice(0, MAX_SPOKEN);
  if (!text) throw new StoreError(400, 'There is nothing to say.');
  const signal = AbortSignal.timeout(SPEECH_TIMEOUT_MS);
  const headers = { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' };

  if (body.fishVoiceId) {
    const sound = await speakWithFish(keys.openrouter, text, body.fishVoiceId);
    if (sound) return new Response(sound, { headers: { ...headers, 'X-Voice': 'fish' } });
  }
  if (keys.elevenlabs) {
    const voice = VOICE_ID.test(body?.voiceId) ? body.voiceId : 'EXAVITQu4vr4xnSDxMaL';
    const response = await elevenLabs(keys, `text-to-speech/${voice}/stream?output_format=mp3_44100_64`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        model_id: 'eleven_flash_v2_5',
        ...(body?.previousText ? { previous_text: String(body.previousText).slice(-400) } : {}),
      }),
    });
    if (response) return new Response(response.body, { headers });
  }
  const response = await accepted(
    'OpenRouter',
    await fetch(`${OPENROUTER}/audio/speech`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${requireOpenRouter(keys)}` },
      body: JSON.stringify({ ...SPEAKER, input: text, response_format: 'mp3' }),
    })
  );
  return new Response(response.body, { headers });
}

/* ---------------------------------------------------------- everything */

function requireOpenRouter(keys) {
  if (!keys.openrouter) throw new StoreError(400, 'Add your OpenRouter key in Settings to start a call.');
  return keys.openrouter;
}

/** Everything under /api/call/. Gives null for an address it doesn't know. */
export async function handleCall(request, url, env) {
  const keys = keysOf(request.headers, env);
  const route = `${request.method} ${url.pathname.slice('/api/call/'.length)}`;
  if (route === 'POST listen') return listen(request, keys);
  if (route === 'POST speak') return speak(request, keys);
  if (route === 'POST think') {
    const { messages, tools, effort, maxTokens, conversation } = await readBody(request);
    try {
      const answer = await streamChat({
        key: requireOpenRouter(keys),
        messages,
        tools,
        effort,
        maxTokens,
        conversation,
        // Hanging up or talking over an answer stops it, and what it costs
        signal: request.signal,
      });
      return new Response(answer.body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } });
    } catch (err) {
      if (err instanceof ModelError) throw new StoreError(err.status, err.message);
      throw err;
    }
  }
  if (route === 'POST search') {
    const found = await searchLiterature((await readBody(request))?.query);
    return json(found, found.papers.length || found.complete ? 200 : 502);
  }
  if (route === 'GET article') {
    const ref = url.searchParams.get('ref') ?? '';
    if (!/^PMC\d{1,10}$/.test(ref)) throw new StoreError(400, 'Invalid article (example: PMC10009416).');
    const article = await fetchArticleXml(ref).catch(() => null);
    if (!article) throw new StoreError(404, 'The text of this article is not available.');
    // Read as text by the app, never shown as a page
    return new Response(article.body, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" },
    });
  }
  return null;
}
