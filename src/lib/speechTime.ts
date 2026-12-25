import type { PaperSegment, WordTiming } from '../types/paper';

export function resolveActiveWordIndex(
  spokenText: string,
  elapsedMs: number,
  durationMs: number,
  wordTimings?: WordTiming[]
): number {
  if (wordTimings && wordTimings.length > 0) {
    for (let i = wordTimings.length - 1; i >= 0; i--) {
      if (elapsedMs >= wordTimings[i].startMs - 40) {
        return i;
      }
    }
    return 0;
  }
  const words = spokenText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return -1;
  const ratio = Math.min(0.999, Math.max(0, elapsedMs / Math.max(durationMs, 1000)));
  return Math.floor(ratio * words.length);
}

export function estimateSpeechDurationMs(spokenText: string, leastMs: number): number {
  const words = spokenText.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(leastMs, Math.round((words / 2.55) * 1000));
}

export function formatTimeMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function computeSegmentStartOffsets(
  segments: PaperSegment[],
  audioDurations?: Record<string, number>
): { starts: number[]; totalMs: number } {
  const starts: number[] = [];
  let cursor = 0;
  for (const seg of segments) {
    starts.push(cursor);
    cursor += audioDurations?.[seg.id] || seg.estimatedDurationMs || 5000;
  }
  return { starts, totalMs: cursor };
}
