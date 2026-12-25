import type { PaperAudioRecord, PaperDocument } from '../types/paper';
import { computeSegmentStartOffsets, formatTimeMs } from './speechTime';

function formatSrtTimestamp(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0'
  )},${String(rem).padStart(3, '0')}`;
}

export function buildSrtCaptions(
  paper: PaperDocument,
  audioMap: Record<string, PaperAudioRecord>
): string {
  const durations: Record<string, number> = {};
  for (const [k, v] of Object.entries(audioMap)) durations[k] = v.durationMs;
  const { starts } = computeSegmentStartOffsets(paper.segments, durations);

  const lines: string[] = [];
  paper.segments.forEach((seg, idx) => {
    const start = starts[idx];
    const dur = durations[seg.id] || seg.estimatedDurationMs;
    lines.push(String(idx + 1));
    lines.push(`${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(start + dur)}`);
    lines.push(seg.spokenText);
    lines.push('');
  });
  return lines.join('\n');
}

export function buildYouTubeChaptersText(
  paper: PaperDocument,
  audioMap: Record<string, PaperAudioRecord>
): string {
  const durations: Record<string, number> = {};
  for (const [k, v] of Object.entries(audioMap)) durations[k] = v.durationMs;
  const { starts } = computeSegmentStartOffsets(paper.segments, durations);

  return paper.chapters
    .map((ch) => {
      const t = starts[ch.startSegmentIndex] || 0;
      return `${formatTimeMs(t)} ${ch.title}`;
    })
    .join('\n');
}

export function triggerDownload(filename: string, file: Blob): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
