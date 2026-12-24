// Reading a passage with Fish: what is sent, what comes back, and what the listener is told when it fails.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readWithFish } from '../cloudflare/fishVoice.js';

const VOICE = '536d3a5e000945adb7038665781a4aca';
const realFetch = globalThis.fetch;
const realError = console.error;
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

function answerWith(body, status = 200) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    return Response.json(body, { status });
  };
  return sent;
}

test('a passage comes back with its words in milliseconds', async () => {
  const sent = answerWith({ audio: 'c291bmQ=', words: [{ text: 'Hello', start: 0, end: 0.4 }, { text: 'there', start: 0.48, end: 0.96 }] });
  const { status, body } = await readWithFish('key', { text: ' Hello there. ', voiceId: VOICE });
  assert.equal(status, 200);
  assert.deepEqual(body.wordTimings, [{ word: 'Hello', startMs: 0, endMs: 400 }, { word: 'there', startMs: 480, endMs: 960 }]);
  assert.equal(body.durationMs, 960);
  assert.equal(body.audioBase64, 'c291bmQ=');
  assert.equal(sent[0].headers.Authorization, 'Bearer key');
  assert.equal(sent[0].body.input, 'Hello there.');
  assert.equal(sent[0].body.voice, VOICE);
});

test('only the free model is ever asked', async () => {
  for (const status of [200, 402, 404, 429, 500]) {
    console.error = () => {};
    const sent = answerWith({ audio: 'c291bmQ=' }, status);
    await readWithFish('key', { text: 'Hello.', voiceId: VOICE });
    assert.deepEqual(sent.map((s) => s.body.model), ['fish-audio/s3-pro:free']);
  }
});

test('words in square brackets are said, and the number of words stays the same', async () => {
  const sent = answerWith({ audio: 'c291bmQ=' });
  const text = 'The ratio [DPPC] to [Ca2+] was <|speaker:1|> high.';
  await readWithFish('key', { text, voiceId: VOICE, glossary: [{ term: 'DPPC', spoken: 'D-P-P-C' }] });
  assert.equal(sent[0].body.input, 'The ratio (D-P-P-C) to (Ca2+) was speaker:1 high.');
  assert.equal(sent[0].body.input.split(' ').length, text.split(' ').length);
});

test('the listener is told why it failed, without the key that the service may repeat', async () => {
  console.error = () => {};
  const told = async (status, message = 'bad key sk-secret') => {
    answerWith({ error: { message } }, status);
    return (await readWithFish('sk-secret', { text: 'Hello.', voiceId: VOICE })).body;
  };
  assert.deepEqual(await told(401), { error: 'OpenRouter did not accept your key.', temporary: false });
  assert.deepEqual(await told(429, 'Rate limit exceeded: free-models-per-day'), { error: 'Today’s free passages from Fish are used up.', temporary: false });
  assert.deepEqual(await told(429), { error: 'The studio voice is busy.', temporary: true });
  assert.equal((await told(503)).temporary, true);
  assert.doesNotMatch(JSON.stringify(await told(400)), /sk-secret/);
  globalThis.fetch = async () => {
    throw new TypeError('no network');
  };
  assert.equal((await readWithFish('key', { text: 'Hello.', voiceId: VOICE })).body.temporary, true);
});

test('nothing is asked without a key, words or a narrator', async () => {
  const sent = answerWith({});
  assert.equal((await readWithFish('', { text: 'Hello.', voiceId: VOICE })).status, 400);
  assert.equal((await readWithFish('key', { text: ' ', voiceId: VOICE })).status, 400);
  assert.equal((await readWithFish('key', { text: 'Hello.' })).status, 400);
  assert.equal(sent.length, 0);
});
