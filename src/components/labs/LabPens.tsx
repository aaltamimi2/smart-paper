import { PENS } from '../../lib/readers/roster';
import type { Readers } from '../../lib/readers/useReaders';

/** Gives everything that carries a reader's id the colour that the reader writes in. */
export function LabPens({ readers: { list, removed } }: { readers: Readers }) {
  const rules = [...list, ...removed].map(({ id, pen }) => {
    const [light, dark] = PENS[pen % PENS.length];
    const mark = `[data-lab='${id}']`;
    return `${mark}{--rd-pen:${light}}.watch-workspace:has(> * > :is(.rd-frame, .vd)[data-theme='dark']) ${mark}{--rd-pen:${dark}}`;
  });
  return <style>{rules.join('')}</style>;
}
