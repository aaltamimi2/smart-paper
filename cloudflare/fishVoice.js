// Reads one passage aloud with Fish Audio, through OpenRouter.

import { applyPronunciationGlossary } from './glossary.js';

const URL_SPEECH = 'https://openrouter.ai/api/v1/audio/speech';
/** The free version. `fish-audio/s3-pro` without `:free` is paid, so nothing here may fall back to it. */
const MODEL = 'fish-audio/s3-pro:free';
const VOICE_ID = /^[0-9a-f]{32}$/;
const MAX_TEXT = 2600;
const TIMEOUT_MS = 60_000;

/** Fish takes text in square brackets as a direction, such as [whispering], and doesn't say it. */
export const withoutDirections = (text) => text.replace(/\[/g, '(').replace(/\]/g, ')').replace(/<\|/g, '').replace(/\|>/g, '');

/**
 * Takes { text, voiceId, glossary }. Gives { status, body }: the sound with the time of each word, or an `error`
 * for the listener, `temporary` when trying again soon may work.
 */
export async function readWithFish(key, { text, voiceId, glossary } = {}) {
  const refuse = (status, error, temporary = false) => ({ status, body: { error, temporary } });
  if (!key) return refuse(400, 'The Fish voice needs your OpenRouter key in Settings.');
  const input = withoutDirections(applyPronunciationGlossary(String(text ?? '').trim(), glossary)).slice(0, MAX_TEXT);
  if (!input) return refuse(400, 'This passage has no words to read.');
  // Without a voice, every passage would be read by someone else
  if (!VOICE_ID.test(voiceId)) return refuse(400, 'Choose a narrator in Settings.');

  let response;
  let answer;
  try {
    response = await fetch(URL_SPEECH, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        input,
        voice: voiceId,
        response_format: 'mp3',
        timestamp_granularities: ['word'],
        provider: { options: { 'fish-audio': { mp3_bitrate: 64 } } },
      }),
    });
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
    status: 200,
    body: {
      audioBase64: answer.audio,
      mimeType: 'audio/mpeg',
      durationMs: wordTimings.at(-1)?.endMs || Math.round((input.split(/\s+/).length / 2.6) * 1000),
      wordTimings,
    },
  };
}

function describe(status, message) {
  if (status === 401 || status === 403) return [status, 'OpenRouter did not accept your key.'];
  if (status === 402) return [status, 'Your OpenRouter account has no credit left.'];
  if (status === 404) return [status, 'The free Fish voice is not available.'];
  if (status === 429 && /per-day|daily/i.test(message)) return [status, 'Today’s free passages from Fish are used up.'];
  if (status === 429) return [status, 'The studio voice is busy.', true];
  if (status >= 500) return [502, 'The studio voice is not responding.', true];
  return [400, 'The studio voice could not read this passage.'];
}
