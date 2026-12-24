import type { FilmScene } from '../../../types/film';
import type { PaperDocument } from '../../../types/paper';
import type { PictureMap } from '../../../lib/usePaperPictures';
import { Fit } from './Fit';
import type { StageLayout } from './layout';

/** The question the film answers, over the paper it comes from */
export function Title({ question, paper, pictures, layout }: { question: string; paper: PaperDocument; pictures: PictureMap; layout: StageLayout }) {
  const { main, shape, em } = layout;
  const page = pictures[paper.segments[0]?.pageAssetKey ?? ''];
  const size = Math.min(shape === 'wide' ? 3.5 : shape === 'low' ? 2.3 : 2.35, shape === 'wide' ? 260 / question.length + 1.2 : 130 / question.length + 1);
  return (
    <section className={`fs-place fs-title${page ? ' has-page' : ''}`} style={{ left: main.x, top: main.y, width: main.w, height: main.h }}>
      <Fit height={page && shape === 'upright' ? main.h * 0.49 : main.h}>
        <h1 style={{ fontSize: size * em }}>
          <Words text={question} />
        </h1>
        <p className="fs-paper">{paper.title}</p>
        <p className="fs-authors">{shorten(paper.authors)}</p>
      </Fit>
      {page && <img className="fs-page" src={page.dataUrl} alt="" draggable={false} style={{ height: shape === 'upright' ? main.h * 0.46 : Math.min(main.h * 0.98, 34 * em) }} />}
    </section>
  );
}

const shorten = (authors: string) => {
  const names = authors.split(/,\s*|\s+and\s+/).filter(Boolean);
  return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} others` : authors;
};

export function Statement({ scene, layout }: { scene: Extract<FilmScene, { kind: 'statement' }>; layout: StageLayout }) {
  const { main, shape, em } = layout;
  const length = scene.text.length;
  const size = shape === 'wide' ? Math.max(2.3, Math.min(4, 5.2 - length / 55)) : shape === 'low' ? Math.max(1.5, Math.min(2.5, 3 - length / 100)) : Math.max(1.6, Math.min(2.5, 3 - length / 100));
  return (
    <section className="fs-place fs-statement" style={{ left: main.x, top: main.y, width: main.w, height: main.h }}>
      <Fit height={main.h}>
        <p style={{ fontSize: size * em }}>
          <Words text={scene.text} strong={scene.strong} />
        </p>
      </Fit>
    </section>
  );
}

/** Words that come up one after another, some of them set off */
function Words({ text, strong = [] }: { text: string; strong?: string[] }) {
  const isStrong = new Array(text.length).fill(false);
  for (const words of strong) {
    const at = words ? text.toLowerCase().indexOf(words.toLowerCase()) : -1;
    if (at >= 0) isStrong.fill(true, at, at + words.length);
  }
  let at = 0;
  return text.split(/(\s+)/).map((word, i) => {
    const from = at;
    at += word.length;
    if (!word.trim()) return ' ';
    // A full stop after a word that is set off isn't
    const end = word.length - (word.match(/[.,;:!?]+$/)?.[0].length ?? 0);
    const set = isStrong[from];
    return (
      <span key={i} className="fs-word" style={{ animationDelay: `${Math.min(1400, i * 28)}ms` }}>
        {set ? <em>{word.slice(0, end)}</em> : word.slice(0, end)}
        {word.slice(end)}
      </span>
    );
  });
}
