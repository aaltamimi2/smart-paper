import { FRAME_MS, loudness, TurnDetector } from './turns.ts';
import { Downsampler, SAMPLE_RATE, toWav } from './wav.ts';

/** Kept from before talking was noticed, so that the first word is whole */
const BEFORE_MS = 500;
/** Longer speech is handed over in pieces, because it is transcribed in one go */
const MAX_PIECE_MS = 45_000;

const COLLECTOR = `registerProcessor('collector', class extends AudioWorkletProcessor {
  constructor() { super(); this.held = new Float32Array(1024); this.n = 0; }
  process([input]) {
    const samples = input[0];
    if (!samples) return true;
    for (const s of samples) {
      this.held[this.n++] = s;
      if (this.n === this.held.length) { this.port.postMessage(this.held.slice()); this.n = 0; }
    }
    return true;
  }
});`;

export interface MicEvents {
  /** Talking was noticed. The sound follows with onSpeech or onNothing. */
  onStart?: () => void;
  /** A stretch of speech as a WAV file. More of it follows when `isLast` is false. */
  onSpeech: (wav: Blob, isLast: boolean) => void;
  /** The sound was too short to be speech */
  onNothing?: () => void;
  /** 0 to 1, about ten times a second */
  onLevel?: (level: number) => void;
  /** The phone took the microphone away, or gave it back */
  onAvailable?: (available: boolean) => void;
}

/** Why there is no microphone, in words for the reader */
export function describeMicFailure(err: unknown): string {
  const name = (err as DOMException)?.name;
  if (name === 'NotAllowedError') return 'The microphone is off for this site. Allow it in your browser’s settings, then try again.';
  if (name === 'NotFoundError') return 'No microphone was found.';
  if (name === 'NotReadableError') return 'Another app is using your microphone.';
  return 'The microphone could not be started.';
}

/** iPhones only record while the page's sound is set to both play and record. */
function setSoundUse(use: 'playback' | 'play-and-record'): void {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (nav.audioSession) nav.audioSession.type = use;
}

/**
 * Listens to the reader. Hands-free it cuts out speech by itself; with `handsFree`
 * off it records from `startTalking` until `stopTalking`.
 */
export class Microphone {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private down: Downsampler | null = null;
  private rest = new Float32Array(0);
  private before: Float32Array[] = [];
  private piece: Float32Array[] = [];
  private isRecording = false;
  private byHand = false;
  private isMuted = false;
  private levelAt = 0;
  readonly turns = new TurnDetector();
  private isHandsFree = true;

  constructor(private readonly events: MicEvents) {}

  /** Whether talking is noticed without a tap */
  set handsFree(isHandsFree: boolean) {
    this.isHandsFree = isHandsFree;
    // What is being heard may be the room, and from now on nothing would end it
    if (isHandsFree || this.byHand || !this.isRecording) return;
    this.drop();
    this.events.onNothing?.();
  }

  /** Call this from a tap. Rejects when there is no microphone or the reader refuses. */
  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotFoundError');
    setSoundUse('play-and-record');
    try {
      const context = new AudioContext();
      this.context = context;
      // Without auto gain the room stays quiet between sentences, which tells speech from silence
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
      });
      if (this.context !== context) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const url = URL.createObjectURL(new Blob([COLLECTOR], { type: 'text/javascript' }));
      await context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
      await context.resume();
      this.down = new Downsampler(context.sampleRate);
      const collector = new AudioWorkletNode(context, 'collector', { numberOfOutputs: 1 });
      collector.port.onmessage = (e: MessageEvent<Float32Array>) => this.take(e.data);
      context.createMediaStreamSource(stream).connect(collector);
      // Some browsers only run what leads to the speakers. The collector itself is silent.
      collector.connect(context.destination);
      const [track] = stream.getAudioTracks();
      track.onmute = () => this.events.onAvailable?.(false);
      track.onunmute = () => {
        void context.resume();
        this.events.onAvailable?.(true);
      };
      track.onended = () => this.events.onAvailable?.(false);
    } catch (err) {
      this.stop();
      throw err;
    }
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => {
      t.onmute = t.onunmute = t.onended = null;
      t.stop();
    });
    void this.context?.close().catch(() => {});
    this.stream = null;
    this.context = null;
    this.drop();
    setSoundUse('playback');
  }

  /** Phones stop sound work for a page that was away. */
  wake(): void {
    void this.context?.resume();
  }

  set muted(muted: boolean) {
    this.isMuted = muted;
    // Turns the phone's microphone sign off too
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    if (muted) {
      if (this.isRecording) this.events.onNothing?.();
      this.drop();
      this.events.onLevel?.(0);
    }
  }

  startTalking(): void {
    if (this.isMuted) return;
    const { before } = this;
    this.drop();
    this.byHand = true;
    this.isRecording = true;
    this.piece = before;
    this.events.onStart?.();
  }

  stopTalking(): void {
    if (!this.byHand) return;
    this.byHand = false;
    this.finish(true);
  }

  /** What was said since the last piece, while the recording goes on */
  soFar(): Blob | null {
    return this.isRecording && this.piece.length > 0 ? toWav(this.piece) : null;
  }

  private drop(): void {
    this.isRecording = false;
    this.byHand = false;
    this.piece = [];
    this.before = [];
    this.turns.reset();
  }

  private finish(isLast: boolean): void {
    const wav = toWav(this.piece);
    this.piece = [];
    if (isLast) {
      this.isRecording = false;
      this.turns.reset();
    }
    this.events.onSpeech(wav, isLast);
  }

  private take(samples: Float32Array): void {
    if (this.isMuted || !this.down) return;
    const fresh = this.down.next(samples);
    const all = new Float32Array(this.rest.length + fresh.length);
    all.set(this.rest);
    all.set(fresh, this.rest.length);
    const size = (SAMPLE_RATE * FRAME_MS) / 1000;
    let at = 0;
    for (; at + size <= all.length; at += size) this.takeFrame(all.slice(at, at + size));
    this.rest = all.slice(at);
  }

  private takeFrame(frame: Float32Array): void {
    const db = loudness(frame);
    const now = performance.now();
    if (now - this.levelAt > 90) {
      this.levelAt = now;
      this.events.onLevel?.(Math.max(0, Math.min(1, (db + 60) / 45)));
    }
    if (this.isRecording) {
      this.piece.push(frame);
      if (this.piece.length * FRAME_MS >= MAX_PIECE_MS) this.finish(false);
    } else {
      this.before.push(frame);
      if (this.before.length * FRAME_MS > BEFORE_MS) this.before.shift();
    }
    if (this.byHand || !this.isHandsFree) return;
    const event = this.turns.next(db);
    if (event === 'start') {
      this.isRecording = true;
      this.piece = this.before;
      this.before = [];
      this.events.onStart?.();
    } else if (event === 'end') {
      this.finish(true);
    } else if (event === 'dropped') {
      this.isRecording = false;
      this.piece = [];
      this.events.onNothing?.();
    }
  }
}
