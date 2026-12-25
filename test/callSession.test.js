// A voice call as the app runs it, with a pretend microphone, voice and server.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { appModules } from './support/module.js';

const RATE = 16_000;
const HELD = 'smart_paper_unsaved_calls';

/** Sound that arrives at the app's microphone */
let hear;
const server = { hears: '', answers: () => ({}), asked: [], recordings: [], saved: [], isHeard: Promise.resolve() };
const sounds = { made: 0, dropped: 0 };

const track = { enabled: true, stop() {} };
Object.assign(globalThis, {
  window: globalThis,
  addEventListener() {},
  removeEventListener() {},
  document: { hidden: false, addEventListener() {}, removeEventListener() {} },
  Audio: class {
    setAttribute() {}
    pause() {}
    async play() {}
  },
  AudioContext: class {
    sampleRate = RATE;
    audioWorklet = { addModule: async () => {} };
    createMediaStreamSource = () => ({ connect() {} });
    async resume() {}
    async close() {}
  },
  AudioWorkletNode: class {
    port = {};
    connect() {}
    constructor() {
      hear = (seconds, loudness) => this.port.onmessage({ data: Float32Array.from({ length: seconds * RATE }, (_, i) => loudness * Math.sin(i / 14)) });
    }
  },
  localStorage: {
    kept: {},
    getItem(key) {
      return this.kept[key] ?? null;
    },
    setItem(key, value) {
      if (this.isFull) throw new DOMException('', 'QuotaExceededError');
      this.kept[key] = value;
    },
  },
});
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } },
});
const { createObjectURL, revokeObjectURL } = URL;
URL.createObjectURL = (blob) => {
  if (blob.type === 'audio/mpeg') sounds.made++;
  return createObjectURL(blob);
};
URL.revokeObjectURL = (url) => {
  sounds.dropped++;
  revokeObjectURL(url);
};
globalThis.fetch = async (url, { method, body } = {}) => {
  if (method === 'PUT') server.saved.push(JSON.parse(body));
  if (url === '/api/call/speak') return new Response('sound', { headers: { 'content-type': 'audio/mpeg' } });
  if (url === '/api/call/think') {
    const { messages } = JSON.parse(body);
    server.asked.push(messages);
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: server.answers(messages) }] })}\n`);
  }
  if (url.startsWith('/api/call/listen')) {
    server.recordings.push(body.get('audio').size);
    const text = server.hears;
    await server.isHeard;
    return Response.json({ text });
  }
  return Response.json({});
};

const { CallSession, keepCall, Voice } = await appModules('lib/call/CallSession.ts', 'lib/call/callStore.ts', 'lib/call/voice.ts');

const soon = (ms = 30) => new Promise((done) => setTimeout(done, ms));
const talk = (seconds) => hear(seconds, 0.3);
const beQuiet = (seconds) => hear(seconds, 0.0005);

/** A paper of 60 passages that is being read at `segmentIndex` */
function openPaper(id, segmentIndex, notes = []) {
  let snapshot = { segmentIndex, wordIndex: 2, isPlaying: true };
  const listeners = new Set();
  const change = (patch) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((fn) => fn());
  };
  const segments = Array.from({ length: 60 }, (_, i) => {
    const text = `Passage ${i} of paper ${id} says something.`;
    return { id: `${id}-${i}`, type: 'prose', displayText: text, spokenText: text, chapterTitle: 'Part' };
  });
  return {
    paper: { id, title: `Paper ${id}`, authors: '', abstract: '', segments },
    player: {
      getSnapshot: () => snapshot,
      subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
      play: () => change({ isPlaying: true }),
      pause: () => change({ isPlaying: false }),
      seekTo() {},
    },
    earlier: () => [],
    notes: () => '',
    saveNote: async (note) => (notes.push(note), 'note'),
    whereIs: async () => '',
    picture: async () => null,
    record: { library: () => [], headers: () => ({}), load: async () => undefined, onChange() {} },
  };
}

async function startCall(open = openPaper('A', 40)) {
  const session = new CallSession(open);
  await session.start();
  beQuiet(1);
  return session;
}

const state = (session) => session.getSnapshot().state;
const lastAsked = () => String(server.asked.at(-1).at(-1).content);

beforeEach(() => {
  Object.assign(server, { hears: '', answers: () => ({}), asked: [], recordings: [], saved: [], isHeard: Promise.resolve() });
});

test('turning hands-free off ends what it took for talking, and the reading goes on', async () => {
  const open = openPaper('A', 40);
  const session = await startCall(open);
  talk(2);
  assert.equal(state(session), 'hearing');
  assert.equal(open.player.getSnapshot().isPlaying, false);
  session.setHandsFree(false);
  talk(2);
  await soon(800);
  assert.equal(state(session), 'listening');
  assert.equal(open.player.getSnapshot().isPlaying, true);
  session.end();
});

test('talking by button starts with the half second before the tap', async () => {
  const session = await startCall();
  session.setHandsFree(false);
  beQuiet(2);
  session.startTalking();
  talk(1);
  session.stopTalking();
  await soon();
  session.end();
  const seconds = (server.recordings[0] - 44) / 2 / RATE;
  assert.ok(Math.abs(seconds - 1.5) < 0.05, `${seconds} seconds`);
});

test('what was said before muting is not part of the next question', async () => {
  const session = await startCall();
  server.hears = 'An old piece.';
  talk(47);
  await soon();
  assert.equal(server.recordings.length, 1);
  session.toggleMute();
  session.toggleMute();
  server.hears = 'A new question?';
  talk(1);
  beQuiet(2);
  await soon();
  assert.match(lastAsked(), /\n\nA new question\?$/);
  session.end();
});

test('what was said about one paper is not written into the next one', async () => {
  const notes = [];
  const session = await startCall(openPaper('A', 40, notes));
  server.hears = 'I think that this is wrong.';
  server.answers = () => ({ tool_calls: [{ index: 0, id: '1', function: { name: 'save_note', arguments: '{"note":"This is wrong."}' } }] });
  let write;
  server.isHeard = new Promise((done) => (write = done));
  talk(1);
  beQuiet(2);
  session.moveTo(openPaper('B', 0, notes));
  write();
  await soon();
  assert.deepEqual(notes, []);
  assert.match(session.getSnapshot().notice, /say it again/);
  assert.equal(state(session), 'listening');

  talk(1);
  beQuiet(2);
  await soon();
  assert.equal(notes[0].spot.segmentIndex, 0);
  session.end();
});

test('an answer that is cut off lets go of the sentences made ahead', async () => {
  Object.assign(sounds, { made: 0, dropped: 0 });
  const voice = new Voice({ headers: () => ({}), voice: () => ({ voiceId: 'v' }), onSentence() {} });
  for (const text of ['The first sentence.', 'The second sentence.', 'The third sentence.']) voice.say(text);
  await soon();
  voice.stop();
  await voice.finished();
  assert.ok(sounds.made > 1);
  assert.equal(sounds.dropped, sounds.made);
});

test('a call reaches the library from a device whose storage is full', async () => {
  const call = { id: 'c', paperId: 'A', startedAt: 1, updatedAt: 2, summary: '', turns: [], findings: [] };
  localStorage.isFull = true;
  keepCall(call);
  await soon(800);
  assert.deepEqual(server.saved, [call]);
  localStorage.isFull = false;
  keepCall({ ...call, id: 'd' });
  assert.deepEqual(Object.keys(JSON.parse(localStorage.kept[HELD])), ['d'], 'the one that was sent is still kept');
});
