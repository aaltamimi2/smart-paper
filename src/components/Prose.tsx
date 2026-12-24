import { lazy, Suspense } from 'react';
import { hasMath, proseToHtml } from '../lib/prose';

/*
 * KaTeX is a quarter of a megabyte, so it is fetched once there is a formula to draw. Until then, or when
 * it can't be fetched, prose shows the formula's LaTeX source and a displayed equation stays empty.
 */

interface ProseProps {
  text: string;
  as?: 'span' | 'p';
  className?: string;
}

function PlainProse({ text, as: Tag = 'span', className }: ProseProps) {
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: proseToHtml(text) }} />;
}

const TexProse = lazy(async () => {
  const tex = await import('../lib/tex').catch(() => null);
  const draw = tex ? tex.proseHtml : proseToHtml;
  return {
    default: ({ text, as: Tag = 'span', className }: ProseProps) => (
      <Tag className={className} dangerouslySetInnerHTML={{ __html: draw(text) }} />
    ),
  };
});

/** Text with `$...$` formulas in it, such as a title or an abstract. */
export function Prose(props: ProseProps) {
  if (!hasMath(props.text)) return <PlainProse {...props} />;
  return (
    <Suspense fallback={<PlainProse {...props} />}>
      <TexProse {...props} />
    </Suspense>
  );
}

const TexEquation = lazy(async () => {
  const tex = await import('../lib/tex').catch(() => null);
  return {
    default: ({ latex }: { latex: string }) => <span dangerouslySetInnerHTML={{ __html: tex?.texHtml(latex, true) ?? '' }} />,
  };
});

export function DisplayMath({ latex }: { latex: string }) {
  return (
    <Suspense>
      <TexEquation latex={latex} />
    </Suspense>
  );
}
