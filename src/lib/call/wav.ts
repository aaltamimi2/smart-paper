export const SAMPLE_RATE = 16_000;
const HEADER = 44;
/** Speech is made this loud at its loudest, since phones record quietly */
const PEAK = 0.8;
const MAX_GAIN = 12;

/** Brings sound down to 16 kHz, averaging the samples that fall together. */
export class Downsampler {
  private sum = 0;
  private count = 0;
  private at = 0;
  private readonly from: number;
  constructor(from: number) {
    this.from = from;
  }

  next(samples: Float32Array): Float32Array {
    if (this.from === SAMPLE_RATE) return samples;
    const step = SAMPLE_RATE / this.from;
    const out: number[] = [];
    for (const s of samples) {
      this.sum += s;
      this.count += 1;
      this.at += step;
      while (this.at >= 1) {
        out.push(this.count ? this.sum / this.count : s);
        this.sum = 0;
        this.count = 0;
        this.at -= 1;
      }
    }
    return Float32Array.from(out);
  }
}

/** A mono, 16-bit WAV file, made louder when it was recorded quietly. */
export function toWav(parts: Float32Array[]): Blob {
  const length = parts.reduce((sum, p) => sum + p.length, 0);
  let peak = 0;
  for (const part of parts) for (const s of part) peak = Math.max(peak, Math.abs(s));
  const gain = peak > 0 ? Math.min(MAX_GAIN, Math.max(1, PEAK / peak)) : 1;
  const view = new DataView(new ArrayBuffer(HEADER + length * 2));
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, length * 2, true);
  let at = HEADER;
  for (const part of parts) {
    for (const s of part) {
      view.setInt16(at, Math.max(-1, Math.min(1, s * gain)) * 0x7fff, true);
      at += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}
