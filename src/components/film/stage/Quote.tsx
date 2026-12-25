import { useMemo } from 'react';
import type { FilmSource } from '../../../types/film';
import type { PaperDocument } from '../../../types/paper';
import { partsHtml } from '../../../lib/reader/render';
import { tokenizeDisplay, wordsHolding, type DisplayToken } from '../../../lib/reader/wordMap';
import { Fit } from './Fit';
import type { StageLayout } from './layout';

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const lettersOf = (token: DisplayToken) => token.parts.map((p) => p.text).join('');

/** The page itself: the passage as it is printed, with the quoted words marked in step with the voice. */
export function Quote({ source, paper, layout, progress }: { source: FilmSource; paper: PaperDocument; layout: StageLayout; progress: number }) {
  const segment = paper.segments[source.segment];
  const text = segment?.displayText ?? source.quote;
  const { main, em, shape } = layout;
  const most = shape === 'wide' ? 620 : shape === 'low' ? 330 : 420;
  const { words, from, to } = useMemo(() => {
    const tokens = tokenizeDisplay(text);
    const [start, last] = wordsHolding(tokens.map((t) => plain(lettersOf(t))), plain(source.quote)) ?? [0, -1];
    // As much of the passage around it as there is room for, first what comes before
    let [first, after] = [start, last + 1];
    const length = () => tokens.slice(first, after).reduce((sum, t) => sum + lettersOf(t).length + 1, 0);
    while (first > 0 && length() < most * 0.8) first--;
    while (after < tokens.length && length() < most) after++;
    while (first > 0 && length() < most) first--;
    return { words: tokens.slice(first, after).map((t) => partsHtml(t.parts)), from: start - first, to: last + 1 - first };
  }, [most, source.quote, text]);
  const marked = from + Math.ceil(progress * (to - from));
  const letters = words.length;
  const size = shape === 'wide' ? (letters > 80 ? 1.45 : 1.7) * em : (letters > 60 ? 1.12 : 1.24) * em;
  return (
    <section className="fs-place fs-quote" style={{ left: main.x, top: main.y, width: main.w, height: main.h }}>
      <Fit height={main.h}>
        <article style={{ fontSize: size }}>
          <header>
            <span>{segment?.chapterTitle || paper.title}</span>
            {segment && <span>{segment.pageNumber}</span>}
          </header>
          <p className={to > from ? 'has-quote' : undefined}>
            {words.map((html, i) => (
              <span key={i} className={`${i >= from && i < to ? 'is-quote' : ''}${i >= from && i < marked ? ' is-marked' : ''}`}>
                <i aria-hidden="true" />
                <span dangerouslySetInnerHTML={{ __html: `${html} ` }} />
              </span>
            ))}
          </p>
        </article>
      </Fit>
    </section>
  );
}
