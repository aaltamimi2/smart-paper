import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../../types/paper';
import { captionText, figureName } from '../../lib/reader/document';
import { nameOf } from '../../lib/references/shelf';
import { proseHtml } from '../../lib/tex';
import { SourceDetails, type ReferencesHome } from './SourceDetails';
import { StarMark } from './Stars';
import type { Cited } from './useCited';

const GAP = 12;
/** Where the page is lower, as on a phone on its side, the card stands beside the line instead of above or below it */
const LOW = 300;
/** As high as it gets on a phone, of the room between the buttons and the player */
const MOST = 0.72;
/** Room for a title and a button, whatever lies under them */
const LEAST = 190;

/** Where a card over the page leaves the tapped line in sight, and how high it may grow there */
function besideLine(frame: DOMRect, card: HTMLElement, line: Cited['line']): CSSProperties {
  const style = getComputedStyle(card);
  const top = frame.top + (parseFloat(style.getPropertyValue('--rd-bar')) || 0);
  const bottom = frame.bottom - (parseFloat(style.getPropertyValue('--transport-height')) || 0) - 10;
  const room = bottom - top;
  if (room < LOW) {
    const isLeft = (line.left + line.right) / 2 < frame.left + frame.width / 2;
    return { bottom: frame.bottom - bottom, maxHeight: room, width: `min(380px, 50% - 8px)`, [isLeft ? 'right' : 'left']: 8, [isLeft ? 'left' : 'right']: 'auto' };
  }
  const below = bottom - line.bottom - GAP;
  const above = line.top - GAP - top;
  const most = Math.max(LEAST, Math.min(Math.max(below, above), room * MOST));
  return below >= above || below >= room * 0.5 ? { bottom: frame.bottom - bottom, maxHeight: most } : { bottom: frame.bottom - Math.max(line.top - GAP, top + LEAST), maxHeight: most };
}

interface CitedCardProps {
  paper: PaperDocument;
  cited: Cited;
  home: ReferencesHome;
  /** The margin beside the text, or null where the card lies over the page */
  isInMargin: boolean;
  pictureOf: (segment: PaperSegment) => PaperAssetRecord | undefined;
  onZoom: (image: { src: string; alt: string }) => void;
  onChoose: (ref: number) => void;
  /** Shows a figure where it stands */
  onShow: (segmentIndex: number) => void;
  onClose: () => void;
}

/** What a source number or a figure's name in the text leads to, beside the line that names it. */
export function CitedCard({ paper, cited, home, isInMargin, pictureOf, onZoom, onChoose, onShow, onClose }: CitedCardProps) {
  const { group, ref, float, line } = cited;
  const { list } = home.references;
  const card = useRef<HTMLElement | null>(null);
  const [place, setPlace] = useState<CSSProperties>();
  useLayoutEffect(() => {
    const el = card.current;
    const frame = (isInMargin ? el?.closest('.rd-scroll') : el?.offsetParent)?.getBoundingClientRect();
    if (!el || !frame) return;
    if (isInMargin) el.parentElement!.style.setProperty('--rd-chat-down', `${Math.round(Math.max(0, line.top - frame.top - 14 - 72))}px`);
    else setPlace(besideLine(frame, el, line));
  }, [isInMargin, line]);

  const segment = float === undefined ? undefined : paper.segments[float];
  const name = segment ? figureName(segment) : list[ref]?.label ? `Reference ${list[ref].label}` : 'Reference';
  const isGroup = !segment && group.length > 1;
  return (
    <section ref={card} className={`rf-card${isInMargin ? ' mc' : ' is-over'}`} style={isInMargin ? undefined : place} aria-label={name}>
      <header>
        {isGroup ? (
          <div className="rf-group" role="group" aria-label="References named here">
            {group.map((n) => (
              <button key={n} type="button" aria-pressed={n === ref} onClick={() => onChoose(n)}>
                {nameOf(list[n])}
                <StarMark stars={home.references.known(n)?.stars} size={11} />
              </button>
            ))}
          </div>
        ) : (
          <strong>{name}</strong>
        )}
        <button type="button" className="rf-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      <div className="rf-body" key={segment ? `f${float}` : ref}>
        {segment ? (
          <FigureDetails segment={segment} picture={pictureOf(segment)} onZoom={onZoom}>
            <button type="button" className="btn" onClick={() => onShow(float!)}>
              Show it in the paper
              <ArrowRight size={17} />
            </button>
          </FigureDetails>
        ) : (
          list[ref] && <SourceDetails paper={paper} index={ref} home={home} />
        )}
      </div>
    </section>
  );
}

function FigureDetails({ segment, picture, onZoom, children }: { segment: PaperSegment; picture?: PaperAssetRecord; onZoom: CitedCardProps['onZoom']; children: ReactNode }) {
  const label = figureName(segment);
  return (
    <div className="rf-details">
      {picture && (
        <button type="button" className="rf-picture" onClick={() => onZoom({ src: picture.dataUrl, alt: label })} aria-label={`Enlarge ${label}`}>
          <img src={picture.dataUrl} alt={label} width={picture.width || undefined} height={picture.height || undefined} />
        </button>
      )}
      <p className="rf-caption" dangerouslySetInnerHTML={{ __html: proseHtml(captionText(segment)) }} />
      <div className="rf-foot">{children}</div>
    </div>
  );
}
