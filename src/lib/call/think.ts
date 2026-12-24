// Talks to the language model through our server, and reads its answer as it is written.

export type Content = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type Message =
  | { role: 'system' | 'user'; content: Content }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[]; reasoning_details?: unknown[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface Tool {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}

interface ThinkRequest {
  messages: Message[];
  tools?: Tool[];
  effort: 'minimal' | 'low' | 'medium' | 'high';
  maxTokens?: number;
  /** The same for every request of one conversation, so that the paper is read from the model's cache */
  conversation: string;
  headers: Record<string, string>;
  signal?: AbortSignal;
  /** Called with all of the answer so far */
  onText?: (text: string) => void;
}

type AssistantMessage = Extract<Message, { role: 'assistant' }>;

/** Puts an answer together from the pieces it arrives in. */
export class AnswerReader {
  private buffer = '';
  private calls: ToolCall[] = [];
  private reasoning: unknown[] = [];
  text = '';

  /** Takes more of the stream. Throws when the model reports a failure. */
  take(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        continue;
      }
      if (event.error) throw new Error('The AI stopped in the middle of its answer. Try again.');
      const delta = event.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.content === 'string') this.text += delta.content;
      if (Array.isArray(delta.reasoning_details)) this.reasoning.push(...delta.reasoning_details);
      for (const part of delta.tool_calls ?? []) {
        const call = (this.calls[part.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.function.name += part.function.name;
        if (part.function?.arguments) call.function.arguments += part.function.arguments;
      }
    }
  }

  get message(): AssistantMessage {
    const calls = this.calls.filter((c) => c?.function.name).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
    return {
      role: 'assistant',
      content: this.text,
      ...(calls.length ? { tool_calls: calls } : {}),
      // The model picks up its own train of thought after a tool has answered
      ...(this.reasoning.length ? { reasoning_details: this.reasoning } : {}),
    };
  }
}

export async function think({ headers, signal, onText, ...request }: ThinkRequest): Promise<AssistantMessage> {
  const response = await fetch('/api/call/think', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(request),
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'The AI could not be reached. Check your connection.');
  }
  const answer = new AnswerReader();
  const stream = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await stream.read();
    answer.take(done ? '\n' : decoder.decode(value, { stream: true }));
    if (answer.text) onText?.(answer.text);
    if (done) return answer.message;
  }
}

/** The arguments of a tool call. Models sometimes write broken JSON. */
export function argumentsOf(call: ToolCall): Record<string, unknown> {
  try {
    const value = JSON.parse(call.function.arguments || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}
