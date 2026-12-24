import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Centers its content in the height there is, and shrinks what would not fit. A film's texts can be of any length. */
export function Fit({ height, children }: { height: number; children: ReactNode }) {
  const inner = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => setScale(Math.min(1, height / (el.offsetHeight || 1)));
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, [height]);
  return (
    <div className="fs-fit" style={{ height }}>
      <div ref={inner} style={{ transform: scale < 1 ? `scale(${scale.toFixed(3)})` : undefined }}>
        {children}
      </div>
    </div>
  );
}
