// What the app makes of a language model's answer when the model slips

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { askAcrossProject, askModel } from '../cloudflare/ask.js';
import { readList } from '../cloudflare/labs.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const answerWith = (body) => {
  globalThis.fetch = async () => Response.json(body);
};
const said = (content, finish_reason = 'stop') => answerWith({ choices: [{ message: { content }, finish_reason }] });

test('formulas in the notes of the AI readers survive a forgotten backslash', () => {
  const note = (tex) => readList(`{"notes": [{"note": "$${tex}$"}]}`, 'notes')[0].note;
  for (const tex of ['\\theta', '\\nu', '\\beta', '\\frac{1}{2}', '\\Delta', '\\alpha']) assert.equal(note(tex), `$${tex}$`);
  assert.throws(() => readList('{"note": []}', 'notes'), { status: 502 });
});

test('an answer that broke off at its greatest length is an error', async () => {
  const model = { provider: 'openrouter', maker: 'OpenRouter', name: 'any', key: 'stand-in' };
  const ask = (chosen = model) => askModel(chosen, 'Be brief.', [{ role: 'reader', text: 'Why?' }]);
  said('Because the', 'length');
  await assert.rejects(ask(), { status: 502, isChance: true, message: /broke off/ });
  answerWith({ candidates: [{ content: { parts: [{ text: 'Because the' }] }, finishReason: 'MAX_TOKENS' }] });
  await assert.rejects(ask({ ...model, provider: 'gemini' }), /broke off/);
  said('Because.');
  assert.equal(await ask(), 'Because.');
});

test('sources that are cited with a semicolon are kept with an answer', async () => {
  const segments = ['Water binds to salt.', 'Salt binds to water.'].map((displayText, i) => ({ type: 'prose', chapterTitle: `Part ${i}`, displayText }));
  const store = {
    getProjectNotebook: async () => ({ id: 'p', name: 'Water', paperIds: ['a'], notes: [], paperExchanges: [], calls: [], exchanges: [] }),
    getPapersById: async () => [{ id: 'a', title: 'Salt', authors: '', abstract: '', segments }],
    saveExchange: async (_owner, exchange) => exchange,
  };
  said('Water binds [S1; S2].');
  const headers = new Headers({ 'x-openrouter-key': 'stand-in' });
  const { exchange } = await askAcrossProject({ store, ownerId: 'me', projectId: 'p', headers, env: {}, body: { question: 'What binds?' } });
  assert.deepEqual(exchange.sources.map((s) => s.key), ['S1', 'S2']);
});
