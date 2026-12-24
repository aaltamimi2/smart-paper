import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Captions, Clapperboard, Film, ListVideo } from 'lucide-react';
import type { PaperAudioRecord, PaperDocument } from '../../types/paper';
import { durationBetween, formatListenTime } from '../../lib/paperView';
import type { PaperPictures } from '../../lib/usePaperPictures';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { buildSrtCaptions, buildYouTubeChaptersText, triggerDownload } from '../../lib/videoExporter';
import type { ReaderLook } from '../reader/ReaderToolbar';

interface Source {
  paper: PaperDocument;
  pictures: PaperPictures;
  audioMap: Record<string, PaperAudioRecord>;
  player: PaperPlayer;
  theme: ReaderLook['theme'];
}

/** The passages of the section that a passage belongs to: from the first up to, but not including, the second. */
function sectionAround(paper: PaperDocument, index: number): [number, number] {
  const title = paper.segments[index]?.chapterTitle;
  let from = index;
  let to = index + 1;
  while (from > 0 && paper.segments[from - 1].chapterTitle === title) from -= 1;
  while (to < paper.segments.length && paper.segments[to].chapterTitle === title) to += 1;
  return [from, to];
}

/** The video, its captions and its chapters as files: rows for the options menu, and how it is going. */
export function useDownloads({ paper, pictures, audioMap, player, theme }: Source): { rows: () => ReactNode; status: ReactNode } {
  const [message, setMessage] = useState<string | null>(null);
  const [recording, setRecording] = useState<AbortController | null>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => () => recording?.abort(), [recording]);

  const say = (text: string) => {
    window.clearTimeout(timer.current);
    setMessage(text);
    timer.current = window.setTimeout(() => setMessage(null), 7000);
  };
  const name = (extension: string, part = '') => `${`${paper.title.slice(0, 48)} ${part.slice(0, 40)}`.trim().replace(/[^a-z0-9]+/gi, '_')}.${extension}`;

  const saveVideo = async (range: [number, number], part?: string) => {
    window.clearTimeout(timer.current);
    player.pause();
    const control = new AbortController();
    setRecording(control);
    setMessage('Getting the video ready…');
    try {
      const { recordFilm } = await import('./film');
      const film = await recordFilm({
        paper, pictures, audioMap, theme, range,
        signal: control.signal,
        onProgress: (fraction) => setMessage(`Recording the video, ${Math.round(fraction * 100)}%. Keep this page open.`),
      });
      triggerDownload(name(film.extension, part), film.file);
      say(
        film.hasVoice === 'all'
          ? 'The video is saved.'
          : film.hasVoice === 'some'
            ? 'The video is saved. Passages you haven’t played with the studio voice are silent.'
            : 'The video is saved without sound, because the device voice can’t be recorded.'
      );
    } catch (err) {
      say(control.signal.aborted ? 'Recording stopped.' : err instanceof Error ? err.message : 'The video could not be made.');
    } finally {
      setRecording(null);
    }
  };
  const saveCaptions = () => triggerDownload(name('srt'), new Blob([buildSrtCaptions(paper, audioMap)], { type: 'text/plain' }));
  const copyChapters = async () => {
    const text = buildYouTubeChaptersText(paper, audioMap);
    try {
      await navigator.clipboard.writeText(text);
      say('The chapter list is copied.');
    } catch {
      triggerDownload('chapters.txt', new Blob([text], { type: 'text/plain' }));
    }
  };

  const length = ([from, to]: [number, number]) => formatListenTime(durationBetween(paper, from, to));
  const rows = () => {
    const { segmentIndex } = player.getSnapshot();
    const section = sectionAround(paper, segmentIndex);
    const whole: [number, number] = [0, paper.segments.length];
    return (
      <div className="vd-rows">
        <button type="button" disabled={Boolean(recording)} onClick={() => void saveVideo(section, paper.segments[segmentIndex]?.chapterTitle)}>
          <Clapperboard size={17} /> Save this section as a video <small>{length(section)}</small>
        </button>
        <button type="button" disabled={Boolean(recording)} onClick={() => void saveVideo(whole)}>
          <Film size={17} /> Save the whole video <small>{length(whole)}</small>
        </button>
        <p>Recording takes as long as the video lasts.</p>
        <button type="button" onClick={saveCaptions}>
          <Captions size={17} /> Save the captions
        </button>
        <button type="button" onClick={() => void copyChapters()}>
          <ListVideo size={17} /> Copy the chapter list
        </button>
      </div>
    );
  };

  return {
    rows,
    status: message && (
      <div className="vd-status" role="status">
        {message}
        {recording && (
          <button type="button" className="btn btn-sm" onClick={() => recording.abort()}>
            Stop
          </button>
        )}
      </div>
    ),
  };
}
