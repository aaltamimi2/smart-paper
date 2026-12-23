import type { PaperDocument } from '../../types/paper';
import type { PaperCover } from '../../lib/covers';
import { useCover } from '../../lib/covers';
import { renderDisplayEquationHtml } from '../../lib/mathSpeech';

export function CoverImage({ paper, cover }: { paper: PaperDocument; cover: PaperCover | null }) {
  if (cover) {
    return (
      <span className={`cover cover-${cover.kind}`}>
        <img src={cover.url} alt="" loading="lazy" />
      </span>
    );
  }
  const equation = paper.segments.find((s) => s.type === 'equation' && s.latex)?.latex;
  return (
    <span className="cover cover-math" aria-hidden="true">
      {equation && <span dangerouslySetInnerHTML={{ __html: renderDisplayEquationHtml(equation) }} />}
    </span>
  );
}

export function Cover({ paper }: { paper: PaperDocument }) {
  return <CoverImage paper={paper} cover={useCover(paper)} />;
}
