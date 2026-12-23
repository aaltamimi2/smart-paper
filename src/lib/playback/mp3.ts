/**
 * Minimal MP3 (MPEG Layer III) frame reader, used to join separately generated passages into one
 * continuous file. A phone with its screen locked keeps playing one long file reliably, but often
 * refuses to start a new one, so fewer files means fewer places where listening can stop.
 */

export interface Mp3Clip {
  /** Whole audio frames only: no tags and no Xing/Info header frame */
  frames: Uint8Array;
  durationMs: number;
  /** Clips can be joined only when this matches */
  format: string;
  /** One frame of silence in the same format */
  silentFrame: Uint8Array;
  frameMs: number;
}

const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000],
};

interface FrameHeader {
  size: number;
  unpaddedSize: number;
  frameMs: number;
  sideInfoEnd: number;
  format: string;
}

function readHeader(b: Uint8Array, at: number): FrameHeader | null {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[at + 1] >> 3) & 3;
  const layer = (b[at + 1] >> 1) & 3;
  const bitrateIdx = b[at + 2] >> 4;
  const rateIdx = (b[at + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || rateIdx === 3) {
    return null;
  }
  const v1 = version === 3;
  const kbps = (v1 ? BITRATES_V1 : BITRATES_V2)[bitrateIdx];
  const rate = SAMPLE_RATES[version][rateIdx];
  const samples = v1 ? 1152 : 576;
  const mono = b[at + 3] >> 6 === 3;
  const crc = (b[at + 1] & 1) === 0 ? 2 : 0;
  const unpaddedSize = Math.floor((samples / 8) * ((kbps * 1000) / rate));
  return {
    size: unpaddedSize + ((b[at + 2] >> 1) & 1),
    unpaddedSize,
    frameMs: (samples / rate) * 1000,
    sideInfoEnd: 4 + crc + (v1 ? (mono ? 17 : 32) : mono ? 9 : 17),
    // Bitrate is included so a joined file stays constant-bitrate, which is what makes seeking exact.
    format: `${version}/${rate}/${kbps}/${mono ? 1 : 2}`,
  };
}

/** Returns null when the bytes are not a plain constant-bitrate MP3, so callers can play them as is. */
export function parseMp3(bytes: Uint8Array): Mp3Clip | null {
  let at = 0;
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    at =
      10 +
      ((bytes[6] & 0x7f) << 21) +
      ((bytes[7] & 0x7f) << 14) +
      ((bytes[8] & 0x7f) << 7) +
      (bytes[9] & 0x7f);
  }
  let first = readHeader(bytes, at);
  if (!first) return null;

  const tagAt = at + first.sideInfoEnd;
  const tag = String.fromCharCode(...bytes.subarray(tagAt, tagAt + 4));
  if (tag === 'Xing' || tag === 'Info') {
    at += first.size;
    first = readHeader(bytes, at);
    if (!first) return null;
  }

  const start = at;
  let count = 0;
  while (at < bytes.length) {
    const h = readHeader(bytes, at);
    if (!h || at + h.size > bytes.length) break;
    if (h.format !== first.format) return null;
    at += h.size;
    count += 1;
  }
  // Anything left should only be a short trailing tag or a cut-off frame.
  if (count === 0 || bytes.length - at > 4096) return null;

  const silentFrame = new Uint8Array(first.unpaddedSize);
  silentFrame.set(bytes.subarray(start, start + 4));
  silentFrame[1] |= 1; // no checksum
  silentFrame[2] &= ~2; // no padding byte

  return {
    frames: bytes.subarray(start, at),
    durationMs: count * first.frameMs,
    format: first.format,
    silentFrame,
    frameMs: first.frameMs,
  };
}

/** At least `ms` of silence in the clip's format. */
export function silenceLike(
  clip: Pick<Mp3Clip, 'silentFrame' | 'frameMs'>,
  ms: number
): { frames: Uint8Array; durationMs: number } {
  const count = Math.max(1, Math.ceil(ms / clip.frameMs));
  const frames = new Uint8Array(count * clip.silentFrame.length);
  for (let i = 0; i < count; i++) frames.set(clip.silentFrame, i * clip.silentFrame.length);
  return { frames, durationMs: count * clip.frameMs };
}

/** Mono 44.1 kHz 64 kbps, the format requested from ElevenLabs. */
export const DEFAULT_SILENCE: Pick<Mp3Clip, 'silentFrame' | 'frameMs'> = (() => {
  const silentFrame = new Uint8Array(208);
  silentFrame.set([0xff, 0xfb, 0x50, 0xc0]);
  return { silentFrame, frameMs: (1152 / 44100) * 1000 };
})();

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
