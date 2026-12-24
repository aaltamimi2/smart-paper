// The language model behind calls, through OpenRouter: streamed, with tools.

export const CALL_MODEL = 'meta/muse-ember-1.1';
const URL_CHAT = 'https://openrouter.ai/api/v1/chat/completions';
const EFFORTS = new Set(['minimal', 'low', 'medium', 'high']);
/** Covers the model's thinking too */
const MAX_TOKENS = 16_000;
const ANSWER_TIMEOUT_MS = 180_000;

export class ModelError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Why a service refused, in words for the reader. What it answered itself can hold parts of the key. */
export function describeRefusal(name, status) {
  if (status === 401 || status === 403) return `${name} did not accept your key. Check it in Settings.`;
  if (status === 402) return `Your ${name} account has no credit left.`;
  if (status === 429) return `${name} is busy, or your key has reached its limit. Try again in a minute.`;
  if (status >= 500) return `${name} is not responding. Try again in a moment.`;
  return `${name} could not answer (error ${status}).`;
}

/** Sends a conversation and gives back OpenRouter's answer, whose body is a stream of events. */
export async function streamChat({ key, messages, tools, effort, maxTokens, conversation, signal }) {
  if (!Array.isArray(messages) || messages.length === 0) throw new ModelError(400, 'There is nothing to answer.');
  const timeout = AbortSignal.timeout(ANSWER_TIMEOUT_MS);
  const response = await fetch(URL_CHAT, {
    method: 'POST',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: CALL_MODEL,
      messages,
      ...(Array.isArray(tools) && tools.length ? { tools } : {}),
      reasoning: { effort: EFFORTS.has(effort) ? effort : 'low' },
      max_tokens: Math.min(MAX_TOKENS, Math.max(256, Number(maxTokens) || 4000)),
      // Keeps a conversation with one provider, so that the paper is read from its cache after the first question
      ...(conversation ? { session_id: String(conversation).slice(0, 128) } : {}),
      stream: true,
    }),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    console.error(`OpenRouter refused a request (${response.status})`);
    throw new ModelError(502, describeRefusal('OpenRouter', response.status));
  }
  return response;
}
