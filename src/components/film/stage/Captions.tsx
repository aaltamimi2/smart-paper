import { memo, useMemo } from 'react';
import { wordsOf } from '../../../lib/film/script';
import { captionLines } from '../../../lib/video/subtitles';
import type { StageLayout } from './layout';

/** Letters are about half as wide as they are high, and lines are rarely full */
const LETTER = 0.505;
const FULL = 0.9;

/** What is said, two lines at a time, with the word being said marked as it is in the reading view */
export const Captions = memo(function Captions({ say, word, layout }: { say: string; word: number; layout: StageLayout }) {
  const { caption, captionSize } = layout;
  const most = Math.floor((caption.w / (captionSize * LETTER)) * FULL) * 2;
  const words = useMemo(() => wordsOf(say), [say]);
  const lines = useMemo(() => captionLines(words, most), [words, most]);
  const at = Math.max(0, Math.min(words.length - 1, word));
  const line = lines.find(([, to]) => at < to);
  if (!line) return null;
  return (
    <div className="fs-caption" style={{ left: caption.x, top: caption.y, width: caption.w, height: caption.h, fontSize: captionSize }} aria-hidden="true">
      <p key={`${say}${line[0]}`}>
        {words.slice(...line).map((text, i) => (
          <span key={i} className={line[0] + i === word ? 'is-word' : line[0] + i < word ? 'is-said' : undefined}>
            {text}{' '}
          </span>
        ))}
      </p>
    </div>
  );
});
