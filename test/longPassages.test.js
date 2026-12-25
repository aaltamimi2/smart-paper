// Captions can be longer than a voice takes at once. Nothing of them may go missing.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readWithFish } from '../cloudflare/fishVoice.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { DEFAULT_SILENCE, parseMp3, silenceLike } from '../src/lib/playback/mp3.ts';

const VOICE = '536d3a5e000945adb7038665781a4aca';
const LONG = Array.from({ length: 120 }, (_, i) => `Panel ${i} shows how many cells of kind ${i} there are.`).join(' ');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Speaks every text it is sent with half a second for each word */
function speak(audioOf = (ms) => silenceLike(DEFAULT_SILENCE, ms).frames) {
  const sent = [];
  globalThis.fetch = async (_url, { body }) => {
    const { input } = JSON.parse(body);
    sent.push(input);
    const words = input.split(' ').map((text, i) => ({ text, start: i / 2, end: i / 2 + 0.4 }));
    return Response.json({ audio: Buffer.from(audioOf(words.length * 500)).toString('base64'), words });
  };
  return sent;
}

test('a caption that is too long for one request is read in parts, to its last word', async () => {
  const sent = speak();
  const { status, body } = await readWithFish('key', { text: LONG, voiceId: VOICE });
  assert.equal(status, 200);
  assert.ok(sent.length > 1 && sent.every((part) => part.length <= 2600 && part.endsWith('.')));
  assert.equal(sent.join(' '), LONG);
  assert.deepEqual(body.wordTimings.map((w) => w.word), LONG.split(' '));
  assert.ok(body.wordTimings.every((w, i) => !i || w.startMs >= body.wordTimings[i - 1].endMs), 'the words come one after another');
  const { durationMs } = parseMp3(new Uint8Array(Buffer.from(body.audioBase64, 'base64')));
  assert.ok(Math.abs(durationMs - body.durationMs) < 1 && durationMs > body.wordTimings.at(-1).endMs);
});

test('parts that can’t be joined are refused, not cut', async () => {
  speak(() => new Uint8Array(100));
  assert.equal((await readWithFish('key', { text: LONG, voiceId: VOICE })).status, 502);
});

test('ElevenLabs gets a long caption whole, and one that it doesn’t take is left to the device voice', async () => {
  const sent = [];
  globalThis.fetch = async (_url, { body }) => {
    sent.push(JSON.parse(body).text);
    return Response.json({ audio_base64: 'c291bmQ=' });
  };
  const handler = createWorkerHandler({ verifyAuth: async () => ({ ok: true, user: { uid: 'me' } }), store: {} });
  const read = (text) =>
    handler(new Request('http://localhost/api/tts/elevenlabs', { method: 'POST', headers: { 'x-elevenlabs-key': 'stand-in' }, body: JSON.stringify({ text }) }), {});
  const caption = LONG.slice(0, 4900);
  assert.equal((await read(caption)).status, 200);
  assert.deepEqual(sent, [caption]);
  assert.equal((await read(LONG)).status, 413);
  assert.equal(sent.length, 1);
});
