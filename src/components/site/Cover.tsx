import { useLayoutEffect, useRef } from 'react';
import type { PaperDocument } from '../../types/paper';
import type { PaperCover } from '../../lib/covers';
import { useCover } from '../../lib/covers';
import { DisplayMath } from '../Prose';

/** A display equation, shrunk when it is wider than its box. */
export function FitMath({ latex, className }: { latex: string; className: string }) {
  const box = useRef<HTMLSpanElement | null>(null);
  const math = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    if (!box.current || !math.current) return;
    const fit = () => {
      const [outer, inner] = [box.current, math.current];
      if (!outer || !inner) return;
      const style = getComputedStyle(outer);
      const room = outer.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      inner.style.transform = `scale(${Math.min(1, room / inner.offsetWidth)})`;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(box.current);
    observer.observe(math.current);
    return () => observer.disconnect();
  }, [latex]);
  return (
    <span ref={box} className={`fit-math ${className}`} aria-hidden="true">
      <span ref={math}>
        <DisplayMath latex={latex} />
      </span>
    </span>
  );
}

interface CoverImageProps {
  paper: PaperDocument;
  cover: PaperCover | null;
  onMissing?: () => void;
  /** An equation is drawn once the cover comes near the screen */
  isNear?: boolean;
}

export function CoverImage({ paper, cover, onMissing, isNear = true }: CoverImageProps) {
  if (cover) {
    return (
      <span className={`cover cover-${cover.kind}`}>
        <img src={cover.url} alt="" loading="lazy" onError={onMissing} />
      </span>
    );
  }
  const equation = isNear && paper.segments.find((s) => s.type === 'equation' && s.latex)?.latex;
  if (equation) return <FitMath className="cover cover-math" latex={equation} />;
  return <span className="cover cover-math" />;
}

export function Cover({ paper, isNear }: { paper: PaperDocument; isNear?: boolean }) {
  const [cover, onMissing] = useCover(paper);
  return <CoverImage paper={paper} cover={cover} onMissing={onMissing} isNear={isNear} />;
}
