// Reads passages of a paper, and says what the AI says in a call, with Fish Audio through OpenRouter.

import { base64ToBytes, parseMp3 } from '../src/lib/playback/mp3.ts';
import { applyPronunciationGlossary } from './glossary.js';

const URL_SPEECH = 'https://openrouter.ai/api/v1/audio/speech';
/** The free version. `fish-audio/s3-pro` without `:free` is paid, so nothing here may fall back to it. */
const MODEL = 'fish-audio/s3-pro:free';
const VOICE_ID = /^[0-9a-f]{32}$/;
/** Longer passages, such as some captions, are asked for in parts that end with a sentence where they can */
const PART = /.{1,2600}$|.{1,2599}[.!?](?=\s)|.{1,2600}(?=\s)|.{1,2600}/gs;
const TIMEOUT_MS = 60_000;
/** In a call, another voice is better than a longer silence. Fish usually starts within half a second. */
const CALL_TIMEOUT_MS = 2500;

/** Fish takes text in square brackets as a direction, such as [whispering], and doesn't say it. */
export const withoutDirections = (text) => text.replace(/\[/g, '(').replace(/\]/g, ')').replace(/<\|/g, '').replace(/\|>/g, '');

/**
 * Takes { text, voiceId, glossary }. Gives { status, body }: the sound with the time of each word, or an `error`
 * for the listener, `temporary` when trying again soon may work.
 */
export async function readWithFish(key, { text, voiceId, glossary } = {}) {
  const refuse = (status, error, temporary = false) => ({ status, body: { error, temporary } });
  if (!key) return refuse(400, 'The Fish voice needs your OpenRouter key in Settings.');
  const input = withoutDirections(applyPronunciationGlossary(String(text ?? '').trim(), glossary));
  if (!input) return refuse(400, 'This passage has no words to read.');
  // Without a voice, every passage would be read by someone else
  if (!VOICE_ID.test(voiceId)) return refuse(400, 'Choose a narrator in Settings.');

  const parts = await Promise.all(input.match(PART).map((part) => readPart(key, part.trim(), voiceId)));
  const failure = parts.find((p) => p.error);
  if (failure) return refuse(failure.status, failure.error, failure.temporary);
  return parts.length > 1 ? joined(parts, refuse) : { status: 200, body: parts[0] };
}

async function readPart(key, input, voiceId) {
  const refuse = (status, error, temporary = false) => ({ status, error, temporary });
  let response;
  let answer;
  try {
    response = await ask(key, { input, voice: voiceId, timestamp_granularities: ['word'] }, AbortSignal.timeout(TIMEOUT_MS));
    answer = await response.json();
  } catch {
    return refuse(502, 'The studio voice is not responding.', true);
  }
  if (!response.ok) {
    // What the service answered can hold parts of the key, so only the status is kept.
    console.error(`Fish refused a passage (${response.status})`);
    return refuse(...describe(response.status, String(answer?.error?.message ?? '')));
  }
  if (!answer?.audio) return refuse(502, 'The studio voice sent no sound.', true);
  const wordTimings = (Array.isArray(answer.words) ? answer.words : []).map(({ text: word, start, end }) => ({
    word: String(word),
    startMs: Math.round(start * 1000),
    endMs: Math.round(end * 1000),
  }));
  return {
    audioBase64: answer.audio,
    mimeType: 'audio/mpeg',
    durationMs: wordTimings.at(-1)?.endMs || Math.round((input.split(/\s+/).length / 2.6) * 1000),
    wordTimings,
  };
}

/** One recording of several parts, each word at its place in the whole */
function joined(parts, refuse) {
  const clips = parts.map((p) => parseMp3(base64ToBytes(p.audioBase64)));
  if (clips.some((c) => c?.format !== clips[0]?.format) || !clips[0]) return refuse(502, 'The studio voice sent sounds that don’t fit together.');
  let at = 0;
  const wordTimings = parts.flatMap((p, i) => {
    const from = Math.round(at);
    at += clips[i].durationMs;
    return p.wordTimings.map(({ word, startMs, endMs }) => ({ word, startMs: from + startMs, endMs: from + endMs }));
  });
  return {
    status: 200,
    body: { audioBase64: Buffer.concat(clips.map((c) => c.frames)).toString('base64'), mimeType: 'audio/mpeg', durationMs: Math.round(at), wordTimings },
  };
}

/** Gives an MP3 of a sentence as it is made, or null when Fish refuses or is too slow and another voice has to say it. */
export async function speakWithFish(key, text, voiceId) {
  if (!key || !VOICE_ID.test(voiceId)) return null;
  const slow = new AbortController();
  const timer = setTimeout(() => slow.abort(), CALL_TIMEOUT_MS);
  try {
    const response = await ask(key, { input: withoutDirections(text), voice: voiceId }, slow.signal);
    if (response.ok && response.body) return response.body;
    await response.body?.cancel();
    console.warn(`Fish refused a sentence (${response.status}), so another voice says it`);
  } catch {
    console.warn('Fish did not answer in time, so another voice says it');
  } finally {
    clearTimeout(timer);
  }
  return null;
}

const ask = (key, request, signal) =>
  fetch(URL_SPEECH, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: MODEL, ...request, response_format: 'mp3', provider: { options: { 'fish-audio': { mp3_bitrate: 64 } } } }),
  });

function describe(status, message) {
  if (status === 401 || status === 403) return [status, 'OpenRouter did not accept your key.'];
  if (status === 402) return [status, 'Your OpenRouter account has no credit left.'];
  if (status === 404) return [status, 'The free Fish voice is not available.'];
  if (status === 429 && /per-day|daily/i.test(message)) return [status, 'Today’s free passages from Fish are used up.'];
  if (status === 429) return [status, 'The studio voice is busy.', true];
  if (status >= 500) return [502, 'The studio voice is not responding.', true];
  return [400, 'The studio voice could not read this passage.'];
}
