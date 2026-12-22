import type { PaperAssetRecord, PaperAudioRecord, PaperDocument } from '../types/paper';
import { computeSegmentStartOffsets, formatTimeMs } from './mathSpeech';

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

export function triggerTextDownload(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length >= maxLines) break;
    } else {
      line = candidate;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Renders a real downloadable 16:9 cinema video (.webm) directly in the browser
 * from the compiled paper segments, cropped PDF figures, and synthesized ElevenLabs audio.
 */
export async function exportPaperVideoWebm(params: {
  paper: PaperDocument;
  assets: Record<string, PaperAssetRecord>;
  audioMap: Record<string, PaperAudioRecord>;
  onProgress?: (percent: number, label: string) => void;
}): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video recording is not supported in this browser.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;

  const audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();
  const canvasStream = canvas.captureStream(24);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : 'video/webm';

  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: 2_800_000,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const segmentsToRender = params.paper.segments.filter((s) => !s.isBoilerplate);
  const imgCache = new Map<string, HTMLImageElement | null>();

  recorder.start(250);

  for (let i = 0; i < segmentsToRender.length; i++) {
    const seg = segmentsToRender[i];
    params.onProgress?.(
      Math.round((i / Math.max(1, segmentsToRender.length)) * 100),
      `Rendering segment ${i + 1} of ${segmentsToRender.length}…`
    );

    const audioRec = params.audioMap[seg.id];
    let durationMs = audioRec?.durationMs || Math.min(seg.estimatedDurationMs, 6000);

    // Decode and schedule ElevenLabs audio if available for this segment
    let sourceNode: AudioBufferSourceNode | null = null;
    if (audioRec?.audioBase64) {
      try {
        const bin = atob(audioRec.audioBase64);
        const bytes = new Uint8Array(bin.length);
        for (let b = 0; b < bin.length; b++) bytes[b] = bin.charCodeAt(b);
        const decoded = await audioCtx.decodeAudioData(bytes.buffer.slice(0));
        durationMs = Math.round(decoded.duration * 1000);
        sourceNode = audioCtx.createBufferSource();
        sourceNode.buffer = decoded;
        sourceNode.connect(dest);
        sourceNode.start();
      } catch {
        // Continue silent frame render for this segment
      }
    }

    let figImg: HTMLImageElement | null = null;
    const assetKey = seg.assetKey || seg.pageAssetKey;
    if ((seg.type === 'figure' || seg.type === 'table') && assetKey && params.assets[assetKey]) {
      if (!imgCache.has(assetKey)) {
        imgCache.set(assetKey, await loadImage(params.assets[assetKey].dataUrl));
      }
      figImg = imgCache.get(assetKey) || null;
    }

    const startPerf = performance.now();
    await new Promise<void>((resolve) => {
      const drawFrame = () => {
        const elapsed = performance.now() - startPerf;
        const progress = Math.min(1, elapsed / Math.max(400, durationMs));

        // Background
        ctx.fillStyle = '#111214';
        ctx.fillRect(0, 0, 1280, 720);

        // Top editorial header
        ctx.fillStyle = '#191B1F';
        ctx.fillRect(0, 0, 1280, 62);
        ctx.fillStyle = '#D97736';
        ctx.fillRect(48, 22, 4, 18);
        ctx.fillStyle = '#E8E3DA';
        ctx.font = '600 18px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText(params.paper.title.slice(0, 72), 64, 37);
        ctx.fillStyle = '#9A948A';
        ctx.font = '500 14px "JetBrains Mono", monospace';
        ctx.fillText(seg.chapterTitle.slice(0, 34), 920, 36);

        // Center Stage
        if (figImg && (seg.type === 'figure' || seg.type === 'table')) {
          const maxW = 980;
          const maxH = 430;
          const ratio = Math.min(maxW / figImg.width, maxH / figImg.height);
          const dw = figImg.width * ratio;
          const dh = figImg.height * ratio;
          const dx = (1280 - dw) / 2;
          const dy = 92 + (maxH - dh) / 2;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(dx - 8, dy - 8, dw + 16, dh + 16);
          ctx.drawImage(figImg, dx, dy, dw, dh);

          if (seg.callouts && seg.callouts.length > 0) {
            const cIdx = Math.min(
              seg.callouts.length - 1,
              Math.floor(progress * seg.callouts.length)
            );
            const [bx, by, bw, bh] = seg.callouts[cIdx].box;
            ctx.strokeStyle = '#D97736';
            ctx.lineWidth = 4;
            ctx.strokeRect(dx + bx * dw, dy + by * dh, bw * dw, bh * dh);
          }
        } else if (seg.type === 'equation') {
          ctx.fillStyle = '#1B1D22';
          ctx.fillRect(88, 120, 1104, 290);
          ctx.fillStyle = '#D97736';
          ctx.font = '600 15px "JetBrains Mono", monospace';
          ctx.fillText(seg.equationLabel || 'EQUATION', 120, 162);
          ctx.fillStyle = '#F7F3EA';
          ctx.font = '500 28px "JetBrains Mono", monospace';
          const eqLines = wrapCanvasText(ctx, seg.latex || seg.displayText, 1020, 4);
          eqLines.forEach((ln, idx) => ctx.fillText(ln, 120, 224 + idx * 44));
        } else {
          ctx.fillStyle = '#F5F1E8';
          ctx.font = '400 32px Georgia, serif';
          const proseLines = wrapCanvasText(ctx, seg.displayText, 1060, 7);
          proseLines.forEach((ln, idx) => ctx.fillText(ln, 110, 180 + idx * 50));
        }

        // Bottom caption & progress bar
        ctx.fillStyle = 'rgba(17, 18, 20, 0.92)';
        ctx.fillRect(0, 566, 1280, 154);
        ctx.fillStyle = '#D4CEC3';
        ctx.font = '400 20px "Plus Jakarta Sans", system-ui, sans-serif';
        const capLines = wrapCanvasText(ctx, seg.spokenText, 1140, 3);
        capLines.forEach((ln, idx) => ctx.fillText(ln, 70, 610 + idx * 30));

        // Progress bar
        ctx.fillStyle = '#2B2E35';
        ctx.fillRect(70, 694, 1140, 6);
        const totalFrac = (i + progress) / Math.max(1, segmentsToRender.length);
        ctx.fillStyle = '#D97736';
        ctx.fillRect(70, 694, Math.round(1140 * totalFrac), 6);

        if (elapsed >= durationMs) {
          resolve();
        } else {
          requestAnimationFrame(drawFrame);
        }
      };
      requestAnimationFrame(drawFrame);
    });

    if (sourceNode) {
      try {
        sourceNode.stop();
      } catch {
        // already ended
      }
    }
  }

  return await new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      audioCtx.close().catch(() => {});
      resolve(new Blob(chunks, { type: mimeType }));
    };
    recorder.stop();
  });
}
