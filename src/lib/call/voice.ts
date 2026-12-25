// Says the model's words aloud, a sentence at a time, so that talking starts before it is done writing.

import { cancelVoice } from '../playback/deviceVoice.ts';

const MIN_SENTENCE = 24;
const NOT_AN_END = /(?:\b(?:e\.g|i\.e|et al|vs|cf|Fig|Figs|Eq|Eqs|Ref|Refs|Dr|Prof|approx|Sec|No)|\b\p{Lu})\.$/u;

/** Cuts off the sentences that are complete. The rest may still grow. */
export function takeSentences(text: string, isDone: boolean): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let from = 0;
  for (const end of text.matchAll(/[.!?]["”’)]*(?=\s)|\n/g)) {
    const upTo = end.index + end[0].length;
    const sentence = text.slice(from, upTo).trim();
    if (sentence.length < MIN_SENTENCE || NOT_AN_END.test(sentence)) continue;
    sentences.push(sentence);
    from = upTo;
  }
  const rest = text.slice(from);
  if (isDone && rest.trim()) return { sentences: [...sentences, rest.trim()], rest: '' };
  return { sentences, rest };
}

/** Who speaks for the AI. `fishVoiceId` is left out where Fish may not have the text. */
export interface CallVoice {
  /** An ElevenLabs voice */
  voiceId: string;
  fishVoiceId?: string;
}

interface VoiceOptions {
  headers: () => Record<string, string>;
  voice: () => CallVoice;
  /** A sentence starts to be heard */
  onSentence: (text: string) => void;
}

const AHEAD = 2;

/** One silent sample. Playing it in a tap lets the element play later without one. */
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

export class Voice {
  private audio = new Audio();
  private queue: { text: string; sound?: Promise<string | null> }[] = [];
  private stopNow = new AbortController();
  private running: Promise<void> | null = null;
  private lastText = '';
  /** Set after our voices failed, so that the device's own voice is used from then on */
  private useDevice = false;
  /** Set after Fish failed, so that the rest of this answer keeps the voice that took over */
  private withoutFish = false;
  /** Set while the voice waits in the middle of what it says */
  private waiting: { promise: Promise<void>; end: () => void } | null = null;
  /** What has been said in the last sentences, to recognise it in the microphone */
  recent = '';

  private readonly options: VoiceOptions;

  constructor(options: VoiceOptions) {
    this.options = options;
    this.audio.setAttribute('playsinline', '');
  }

  /** Call this from a tap. */
  unlock(): void {
    if (this.isTalking) return;
    this.audio.src = SILENCE;
    this.audio.play().catch(() => {});
  }

  say(sentence: string): void {
    const text = sentence.trim();
    if (!text) return;
    this.queue.push({ text });
    this.prepare();
    this.running ??= this.run().finally(() => (this.running = null));
  }

  /** Resolves when everything was said, or was cut off. */
  async finished(): Promise<void> {
    while (this.running) await this.running;
  }

  get isTalking(): boolean {
    return this.running !== null;
  }

  /** Falls silent, ready to carry on from the same place. */
  pause(): void {
    if (this.waiting) return;
    let end = () => {};
    this.waiting = { promise: new Promise((done) => (end = done)), end };
    this.audio.pause();
    if (this.useDevice) cancelVoice();
  }

  resume(): void {
    this.waiting?.end();
    this.waiting = null;
    if (this.isSounding) this.audio.play().catch(() => this.endSound());
  }

  stop(): void {
    this.stopNow.abort();
    this.stopNow = new AbortController();
    for (const { sound } of this.queue) void sound?.then((url) => url && URL.revokeObjectURL(url));
    this.queue = [];
    this.waiting?.end();
    this.waiting = null;
    this.lastText = '';
    this.withoutFish = false;
    this.audio.pause();
    if (this.useDevice) cancelVoice();
  }

  private prepare(): void {
    if (this.useDevice) return;
    const { signal } = this.stopNow;
    for (const item of this.queue.slice(0, AHEAD)) {
      if (item.sound) continue;
      item.sound = this.load(item.text, this.lastText, signal);
      this.lastText = item.text;
    }
  }

  /** The address of the sentence as sound, or null when it can't be made. */
  private async load(text: string, previousText: string, signal: AbortSignal): Promise<string | null> {
    const { voiceId, fishVoiceId } = this.options.voice();
    const wantsFish = Boolean(fishVoiceId) && !this.withoutFish;
    try {
      const response = await fetch('/api/call/speak', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', ...this.options.headers() },
        body: JSON.stringify({ text, previousText, voiceId, ...(wantsFish ? { fishVoiceId } : {}) }),
      });
      if (!response.ok) return null;
      if (wantsFish && response.headers.get('X-Voice') !== 'fish' && !signal.aborted) this.withoutFish = true;
      const sound = await response.blob();
      return sound.size ? URL.createObjectURL(sound) : null;
    } catch {
      return null;
    }
  }

  private async run(): Promise<void> {
    const { signal } = this.stopNow;
    while (this.queue.length && !signal.aborted) {
      const { text, sound } = this.queue[0];
      const url = this.useDevice ? null : ((await sound) ?? null);
      while (this.waiting && !signal.aborted) await this.waiting.promise;
      if (signal.aborted) return;
      this.queue.shift();
      this.prepare();
      this.options.onSentence(text);
      this.recent = `${this.recent} ${text}`.slice(-600);
      if (url) {
        await this.play(url, signal);
        URL.revokeObjectURL(url);
      } else {
        this.useDevice = true;
        // The device's voice can't wait inside a sentence, so it says the whole sentence again
        for (;;) {
          await this.playOnDevice(text, signal);
          if (!this.waiting || signal.aborted) break;
          await (this.waiting as { promise: Promise<void> }).promise;
        }
      }
    }
  }

  private isSounding = false;
  private endSound: () => void = () => {};

  private play(url: string, signal: AbortSignal): Promise<void> {
    return new Promise((done) => {
      const { audio } = this;
      const end = () => {
        this.isSounding = false;
        audio.onended = audio.onerror = null;
        signal.removeEventListener('abort', end);
        done();
      };
      this.isSounding = true;
      this.endSound = end;
      audio.onended = audio.onerror = end;
      signal.addEventListener('abort', end);
      audio.src = url;
      audio.play().catch((err: unknown) => {
        // Pausing before the sound has started also ends up here
        if ((err as DOMException)?.name !== 'AbortError' && !this.waiting) end();
      });
    });
  }

  private playOnDevice(text: string, signal: AbortSignal): Promise<void> {
    return new Promise((done) => {
      if (!('speechSynthesis' in window)) return done();
      const speech = new SpeechSynthesisUtterance(text);
      speech.lang = 'en-US';
      // Some browsers never say that a sentence has ended
      const limit = window.setTimeout(() => end(), 4000 + text.length * 110);
      const end = () => {
        window.clearTimeout(limit);
        signal.removeEventListener('abort', end);
        done();
      };
      speech.onend = speech.onerror = end;
      signal.addEventListener('abort', end);
      window.speechSynthesis.speak(speech);
    });
  }
}
