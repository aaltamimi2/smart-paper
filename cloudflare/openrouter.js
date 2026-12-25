// What calls ask of OpenRouter. The language model behind them is streamed, with tools.

import { CALL_MODEL } from '../src/types/call.ts';
import { StoreError } from './store.js';

const EFFORTS = new Set(['minimal', 'low', 'medium', 'high']);
/** Covers the model's thinking too */
const MAX_TOKENS = 16_000;
const ANSWER_TIMEOUT_MS = 180_000;

/** Why a service refused, in words for the reader. What it answered itself, its `detail`, can hold parts of the key. */
export function describeRefusal(name, status, detail = '') {
  if (status === 401 || status === 403 || /api[ _]key/i.test(detail)) return `${name} did not accept your key. Check it in Settings.`;
  if (status === 402) return `Your ${name} account has no credit left.`;
  if (status === 429) return `${name} is busy, or your key has reached its limit. Try again in a minute.`;
  if (status >= 500) return `${name} is not responding. Try again in a moment.`;
  return `${name} could not answer (error ${status}).`;
}

export async function accepted(name, response) {
  if (response.ok && response.body) return response;
  await response.body?.cancel();
  console.error(`${name} refused a request (${response.status})`);
  throw new StoreError(502, describeRefusal(name, response.status));
}

export async function postToOpenRouter(path, key, body, signal) {
  const response = await fetch(`https://openrouter.ai/api/v1/${path}`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  return accepted('OpenRouter', response);
}

/** Sends a conversation and gives back OpenRouter's answer, whose body is a stream of events. */
export async function streamChat({ key, messages, tools, effort, maxTokens, conversation, signal }) {
  if (!Array.isArray(messages) || messages.length === 0) throw new StoreError(400, 'There is nothing to answer.');
  const timeout = AbortSignal.timeout(ANSWER_TIMEOUT_MS);
  const body = {
    model: CALL_MODEL,
    messages,
    ...(Array.isArray(tools) && tools.length ? { tools } : {}),
    reasoning: { effort: EFFORTS.has(effort) ? effort : 'low' },
    max_tokens: Math.min(MAX_TOKENS, Math.max(256, Number(maxTokens) || 4000)),
    // Keeps a conversation with one provider, so that the paper is read from its cache after the first question
    ...(conversation ? { session_id: String(conversation).slice(0, 128) } : {}),
    stream: true,
  };
  return postToOpenRouter('chat/completions', key, body, signal ? AbortSignal.any([signal, timeout]) : timeout);
}
