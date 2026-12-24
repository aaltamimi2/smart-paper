import { useRef } from 'react';
import type { PlacedSegment } from '../../lib/reader/document';
import type { PaperPictures } from '../../lib/usePaperPictures';

/** A drag this long up or down means the reader wants the text, not the figure */
const LEAVE_AFTER = 14;

interface FigureSceneProps {
  figure?: PlacedSegment;
  pictures: PaperPictures;
  onZoom: (image: { src: string; alt: string }) => void;
  /** The reader scrolls, and the text comes back */
  onLeave: () => void;
}

/** One figure on the whole stage, while the voice is about it. The page keeps following out of sight. */
export function FigureScene({ figure, pictures, onZoom, onLeave }: FigureSceneProps) {
  // The last figure stays drawn while it fades away
  const last = useRef(figure);
  if (figure) last.current = figure;
  const from = useRef<number | null>(null);
  const segment = last.current?.segment;
  const image = segment?.assetKey ? pictures.pictures[segment.assetKey] : undefined;
  if (!segment || !image) return null;
  // Pictures of older papers have no size of their own
  const { width = 0, height = 0 } = image.width && image.height ? image : { width: 1200, height: 800 };
  const label = segment.figureLabel || (segment.type === 'table' ? 'Table' : 'Figure');
  return (
    <div
      className="vd-scene"
      inert={!figure}
      onWheel={(e) => Math.abs(e.deltaY) > 4 && onLeave()}
      onTouchStart={(e) => (from.current = e.touches[0].clientY)}
      onTouchMove={(e) => {
        if (from.current === null || Math.abs(e.touches[0].clientY - from.current) < LEAVE_AFTER) return;
        from.current = null;
        onLeave();
      }}
    >
      <div className="vd-frame">
        <button key={segment.assetKey} type="button" onClick={() => onZoom({ src: image.dataUrl, alt: label })} aria-label={`Enlarge ${label}`}>
          <img src={image.dataUrl} alt={label} width={width} height={height} style={{ '--ratio': width / height, '--most': `${width * 1.5}px` } as React.CSSProperties} />
        </button>
      </div>
    </div>
  );
}
