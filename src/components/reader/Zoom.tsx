import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { X } from 'lucide-react';

/** A picture on the whole screen. A tap makes it larger around that place. */
export function Zoom({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [isLarge, setLarge] = useState(false);
  useEffect(() => ref.current?.showModal(), []);
  /** Larger around the place that was tapped, or back to all of it */
  const zoom = (e: React.MouseEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const box = img.parentElement!;
    const { left, top, width, height } = img.getBoundingClientRect();
    // The picture is in the middle of its box, with room left over on two sides
    const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight);
    const part = (at: number, size: number, drawn: number) => (at - (size - drawn) / 2) / drawn;
    const x = part(e.clientX - left, width, img.naturalWidth * scale);
    const y = part(e.clientY - top, height, img.naturalHeight * scale);
    if (Math.min(x, y) < 0 || Math.max(x, y) > 1) return ref.current?.close();
    flushSync(() => setLarge(!isLarge));
    box.scrollTo(img.offsetLeft + x * img.offsetWidth - box.clientWidth / 2, img.offsetTop + y * img.offsetHeight - box.clientHeight / 2);
  };
  return (
    <dialog ref={ref} className={`rd-zoom${isLarge ? ' is-large' : ''}`} onClose={onClose} aria-label={alt}>
      <button type="button" className="rd-zoom-close" onClick={() => ref.current?.close()} aria-label="Close">
        <X size={20} />
      </button>
      <div className="rd-zoom-scroll" onClick={(e) => e.target === e.currentTarget && ref.current?.close()}>
        <img src={src} alt={alt} onClick={zoom} />
      </div>
    </dialog>
  );
}
