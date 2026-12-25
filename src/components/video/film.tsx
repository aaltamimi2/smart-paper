import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { PaperAudioRecord, PaperDocument } from '../../types/paper';
import { resolveActiveWordIndex } from '../../lib/mathSpeech';
import { base64ToBytes } from '../../lib/playback/mp3';
import type { PlayerSnapshot, ShownPlayer } from '../../lib/playback/PaperPlayer';
import { loadSampleAudio } from '../../lib/playback/sampleAudio';
import { withSound } from '../../lib/paperStore';
import type { PaperPictures } from '../../lib/usePaperPictures';
import { PagePainter } from '../../lib/video/paint';
import type { ReaderLook } from '../reader/ReaderToolbar';
import { VideoView } from './VideoView';

const WIDTH = 1280;
const HEIGHT = 720;
const TEXT_SIZE = 25;
const FRAME_MS = 1000 / 30;
const TYPES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm'];

export interface FilmOptions {
  paper: PaperDocument;
  pictures: PaperPictures;
  audioMap: Record<string, PaperAudioRecord>;
  theme: ReaderLook['theme'];
  /** The passages to film: from the first up to, but not including, the second */
  range: [number, number];
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
}

export interface Film {
  file: Blob;
  extension: 'mp4' | 'webm';
  /** Whether every passage had recorded audio */
  hasVoice: 'all' | 'some' | 'none';
}

/** Stands in for the player, so the film can be shown its own times. */
class FilmClock implements ShownPlayer {
  private listeners = new Set<() => void>();
  private snapshot: PlayerSnapshot;
  rate = 1;

  constructor(
    private paper: PaperDocument,
    private audio: Map<string, PaperAudioRecord>,
    first: number
  ) {
    this.snapshot = { segmentIndex: first, segmentId: '', wordIndex: 0, elapsedMs: 0, durationMs: 0, isPlaying: true, isBuffering: false, source: 'recorded', notice: null, page: null,
    inView: null, leftAt: null };
  }

  show(segmentIndex: number, elapsedMs: number, durationMs: number): void {
    const { spokenText, id } = this.paper.segments[segmentIndex];
    const wordIndex = resolveActiveWordIndex(spokenText, elapsedMs, durationMs, this.audio.get(id)?.wordTimings);
    this.snapshot = { ...this.snapshot, segmentIndex, segmentId: id, wordIndex, elapsedMs, durationMs };
    this.listeners.forEach((fn) => fn());
  }

  getSnapshot = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** Nobody scrolls a film, or taps anything in it */
  lookAt = () => {};
  sees = () => {};
  playFrom = () => {};
  toggle = () => {};
  skipBy = () => {};
  seekToTimeline = () => {};
  goBack = () => {};
  dismissNotice = () => {};
  durationOf(index: number): number {
    const { id, estimatedDurationMs } = this.paper.segments[index];
    return this.audio.get(id)?.durationMs ?? estimatedDurationMs;
  }
  getTimeline(): { currentMs: number; totalMs: number } {
    let currentMs = this.snapshot.elapsedMs;
    let totalMs = 0;
    this.paper.segments.forEach((_, i) => {
      if (i < this.snapshot.segmentIndex) currentMs += this.durationOf(i);
      totalMs += this.durationOf(i);
    });
    return { currentMs, totalMs };
  }
}

/**
 * Films the video view into a file: the same view plays out of sight and is drawn frame by frame. It
 * takes as long as the film lasts, because browsers record in real time.
 */
export async function recordFilm({ paper, pictures, audioMap, theme, range, signal, onProgress }: FilmOptions): Promise<Film> {
  const type = typeof MediaRecorder === 'undefined' ? undefined : TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error('This browser can’t record video.');

  const passages = paper.segments.map((segment, index) => ({ segment, index })).slice(...range);
  const audio = new Map<string, PaperAudioRecord>();
  for (const { segment } of passages) {
    const known = audioMap[segment.id];
    const record = await (known ? withSound(known) : paper.isSample ? loadSampleAudio(paper.id, segment) : null)?.catch(() => null);
    if (record?.audioBase64) audio.set(segment.id, record);
  }

  const clock = new FilmClock(paper, audio, range[0]);
  const set = document.createElement('div');
  set.className = 'vd-film';
  set.inert = true;
  document.body.append(set);
  const root = createRoot(set);
  const sound = new AudioContext();
  try {
    flushSync(() =>
      root.render(<VideoView paper={paper} pictures={pictures} player={clock} look={{ theme, size: TEXT_SIZE }} subtitles />)
    );
    const stage = set.querySelector<HTMLElement>('.vd')!;
    // Pictures load when they come near the screen, and this stage is never near it
    const near = [...stage.querySelectorAll<HTMLElement>('figure[data-segment], .rd-equation')].filter((el) => Number(el.dataset.segment) >= range[0] - 3 && Number(el.dataset.segment) < range[1] + 3);
    const shots = near.flatMap((el) => [...el.querySelectorAll('img')]);
    shots.forEach((img) => (img.loading = 'eager'));
    // A font is only asked for once the text is laid out
    stage.getBoundingClientRect();
    await Promise.all([document.fonts.ready, ...shots.map((img) => img.decode().catch(() => {}))]);

    const scale = window.innerWidth >= 1000 ? 1.5 : 1;
    const canvas = document.createElement('canvas');
    const page = document.createElement('canvas');
    for (const c of [canvas, page]) {
      c.width = WIDTH * scale;
      c.height = HEIGHT * scale;
      c.getContext('2d')!.scale(scale, scale);
    }
    const draw = filmer(stage, canvas, page);
    draw();

    const speaker = sound.createMediaStreamDestination();
    // Until something plays into it, Chrome's recorder waits for sound and leaves the film empty
    const silence = sound.createConstantSource();
    silence.offset.value = 0;
    silence.connect(speaker);
    silence.start();
    await sound.resume();
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...speaker.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: scale > 1 ? 6_000_000 : 3_500_000 });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const stopped = new Promise((done) => (recorder.onstop = done));
    recorder.start(1000);

    const decode = (i: number): Promise<AudioBuffer | null> => {
      const record = passages[i] && audio.get(passages[i].segment.id);
      if (!record) return Promise.resolve(null);
      return sound.decodeAudioData(base64ToBytes(record.audioBase64).slice().buffer).catch(() => null);
    };
    let next = decode(0);
    for (let i = 0; i < passages.length && !signal.aborted; i++) {
      const { segment, index } = passages[i];
      const voice = await next;
      next = decode(i + 1);
      const durationMs = voice ? voice.duration * 1000 : segment.estimatedDurationMs;
      const startedAt = sound.currentTime;
      const source = voice && sound.createBufferSource();
      if (source) {
        source.buffer = voice;
        source.connect(speaker);
        source.start();
      }
      await playPassage(sound, startedAt, durationMs, signal, (elapsedMs) => {
        clock.show(index, elapsedMs, durationMs);
        draw();
      });
      source?.stop();
      onProgress((i + 1) / passages.length);
    }
    recorder.stop();
    await stopped;
    signal.throwIfAborted();
    return {
      file: new Blob(parts, { type }),
      extension: type.startsWith('video/mp4') ? 'mp4' : 'webm',
      hasVoice: audio.size === passages.length ? 'all' : audio.size ? 'some' : 'none',
    };
  } finally {
    root.unmount();
    set.remove();
    void sound.close();
  }
}

/** Calls `frame` about 30 times a second until the passage is over, by the clock that plays the sound. */
function playPassage(sound: AudioContext, startedAt: number, durationMs: number, signal: AbortSignal, frame: (elapsedMs: number) => void): Promise<void> {
  return new Promise((done, fail) => {
    let last = -Infinity;
    const tick = (now: number) => {
      const elapsedMs = (sound.currentTime - startedAt) * 1000;
      if (signal.aborted || elapsedMs >= durationMs) return done();
      requestAnimationFrame(tick);
      if (now - last < FRAME_MS - 4) return;
      last = now;
      try {
        frame(elapsedMs);
      } catch (err) {
        fail(err);
      }
    };
    requestAnimationFrame(tick);
  });
}

/** Draws the stage in layers: its background, the page with soft edges, and what lies over the page. */
function filmer(stage: HTMLElement, canvas: HTMLCanvasElement, page: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')!;
  const pageCtx = page.getContext('2d')!;
  const paper = getComputedStyle(stage.querySelector('.vd-scroll')!).getPropertyValue('--rd-paper');
  const isDark = stage.dataset.theme === 'dark';
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  glow.addColorStop(0, '#17211f');
  glow.addColorStop(0.78, '#0b100f');
  const edges = pageCtx.createLinearGradient(0, 0, 0, HEIGHT);
  for (const [at, alpha] of [[0.02, 0], [0.17, 1], [0.84, 1], [0.95, 0]]) edges.addColorStop(at, `rgba(0, 0, 0, ${alpha})`);
  const pagePainter = new PagePainter(pageCtx, stage);
  const overPainter = new PagePainter(ctx, stage);

  return () => {
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (isDark) {
      ctx.save();
      ctx.translate(WIDTH / 2, HEIGHT * 0.42);
      ctx.scale(WIDTH * 1.1, HEIGHT * 0.8);
      ctx.fillStyle = glow;
      ctx.fillRect(-1, -1, 2, 3);
      ctx.restore();
    }
    pageCtx.clearRect(0, 0, WIDTH, HEIGHT);
    pagePainter.paint(stage.querySelector('.vd-column')!);
    pageCtx.save();
    pageCtx.globalCompositeOperation = 'destination-in';
    pageCtx.fillStyle = edges;
    pageCtx.fillRect(0, 0, WIDTH, HEIGHT);
    pageCtx.restore();
    ctx.drawImage(page, 0, 0, WIDTH, HEIGHT);
    for (const over of stage.querySelectorAll('.vd-beside, .vd-subtitles, .vd-where')) overPainter.paint(over);
  };
}
