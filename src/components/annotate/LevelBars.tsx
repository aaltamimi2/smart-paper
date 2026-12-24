import { useSyncExternalStore } from 'react';
import type { Meter } from '../../lib/annotate/useAnnotations';
/** Bars that move with the reader's voice */
export function LevelBars({ meter }: { meter: Meter }) {
  const level = useSyncExternalStore(meter.subscribe, () => meter.level);
  return (
    <span className="rd-level" style={{ '--level': level } as React.CSSProperties} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
