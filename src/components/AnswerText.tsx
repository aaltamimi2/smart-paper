import { useMemo } from 'react';
import type { ExchangeSource } from '../types/paper';
import { readAnswer, type AnswerPart, type CitedSource } from '../lib/answer';
import type { FigureAt } from '../lib/usePaperPictures';
import { textHtml } from '../lib/reader/render';
import { AnswerPicture } from './AnswerPicture';
import '../lib/reader/copyFormulas';
import 'katex/dist/katex.min.css';

type AnswerTextProps = AnswerLook & (
  | { sources: ExchangeSource[] | undefined; onOpenSource: (source: ExchangeSource) => void }
  | { sources?: undefined; onOpenSource?: undefined }
);

interface AnswerLook {
  answer: string;
  /** Shows how many sources there are, and the list once that is tapped. The numbers in the text always work. */
  foldSources?: boolean;
  /** Where the sources stand on the page anyway */
  hideSources?: boolean;
  /** The figures of the open paper. Elsewhere a figure is only named. */
  figureAt?: FigureAt;
}

const KIND = { passage: '', note: 'Your note', question: 'Your question', call: 'Your call', check: 'Background check', outside: '' };

/** What a source is called on screen: "Your note, Methods" */
const whereOf = (s: CitedSource) => [KIND[s.kind], s.label.replace(/\.$/, '')].filter(Boolean).join(', ');

/** A model's answer, set as text, with the sources it cites as links. */
export function AnswerText({ answer, sources, onOpenSource, foldSources, hideSources, figureAt }: AnswerTextProps) {
  const { blocks, cited } = useMemo(() => readAnswer(answer, sources), [answer, sources]);
  const show = (parts: AnswerPart[]) =>
    parts.map((part, i) => {
      if (part.kind === 'code') return <code key={i}>{part.text}</code>;
      if (part.kind !== 'cite') {
        const Tag = part.kind === 'bold' ? 'strong' : 'span';
        return <Tag key={i} dangerouslySetInnerHTML={{ __html: textHtml(part.text) }} />;
      }
      return part.sources.map((s) => (
        <button
          key={`${i} ${s.key}`}
          type="button"
          className="cite"
          title={`${s.title}${whereOf(s) && `: ${whereOf(s)}`}`}
          aria-label={`Source ${s.number}: ${s.title}`}
          onClick={() => onOpenSource?.(s)}
        >
          {s.number}
        </button>
      ));
    });

  const sourceList = cited.length > 0 && (
    <ol className="sources" aria-label="Sources">
      {cited.map((s) => (
        <li key={s.key}>
          <button type="button" onClick={() => onOpenSource?.(s)}>
            <span className="cite" aria-hidden="true">
              {s.number}
            </span>
            <span className="source-text">
              <span className="one-line">{s.title}</span>
              {whereOf(s) && <span className="quiet one-line">{whereOf(s)}</span>}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <div className="answer">
      {blocks.map((block, i) => {
        if (block.kind === 'paragraph') return <p key={i}>{show(block.parts)}</p>;
        if (block.kind === 'picture') return <AnswerPicture key={i} picture={block} figureAt={figureAt} />;
        if (block.kind === 'table') {
          return (
            <div key={i} className="answer-table">
              <table>
                <thead>
                  <tr>
                    {block.head.map((cell, c) => (
                      <th key={c} scope="col">
                        {show(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((cell, c) => (
                        <td key={c}>{show(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        const Tag = block.ordered ? 'ol' : 'ul';
        return (
          <Tag key={i}>
            {block.items.map((item, k) => (
              <li key={k}>{show(item)}</li>
            ))}
          </Tag>
        );
      })}
      {cited.length > 0 && foldSources && (
        <details className="sources-fold">
          <summary>{cited.length === 1 ? '1 source' : `${cited.length} sources`}</summary>
          {sourceList}
        </details>
      )}
      {!foldSources && !hideSources && sourceList}
    </div>
  );
}
