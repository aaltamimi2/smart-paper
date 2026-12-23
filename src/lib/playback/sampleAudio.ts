import type { PaperAudioRecord, PaperSegment } from '../../types/paper';
import { AudioUnavailableError } from './PaperPlayer';

interface SampleTimings {
  [segmentId: string]: { durationMs: number; words: [number, number][] };
}

let timings: Promise<SampleTimings> | null = null;

async function get(path: string): Promise<Response> {
  const resp = await fetch(path).catch(() => null);
  if (!resp?.ok) throw new AudioUnavailableError('The sample’s audio could not be loaded.', !resp);
  return resp;
}

/** The sample paper ships with its own recording, so it works without an account or a voice key. */
export async function loadSampleAudio(
  paperId: string,
  segment: PaperSegment
): Promise<PaperAudioRecord> {
  timings ??= get('/sample-audio/timings.json').then((r) => r.json());
  const [all, bytes] = await Promise.all([
    timings.catch((err) => {
      timings = null;
      throw err;
    }),
    get(`/sample-audio/${segment.id}.mp3`).then((r) => r.arrayBuffer()),
  ]);
  const words = segment.spokenText.trim().split(/\s+/);
  const timing = all[segment.id];
  let binary = '';
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return {
    ownerId: 'sample',
    paperId,
    segmentId: segment.id,
    voiceId: 'sample',
    modelId: 'kokoro-82m',
    mimeType: 'audio/mpeg',
    audioBase64: btoa(binary),
    durationMs: timing.durationMs,
    wordTimings: timing.words.map(([startMs, endMs], i) => ({
      word: words[i] ?? '',
      startMs,
      endMs,
    })),
    createdAt: 0,
  };
}
