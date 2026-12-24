import { ExternalLink, Loader2 } from 'lucide-react';
import { pageOf, publisherOf, type Article } from '../../lib/feed/articles';
import { Prose } from '../Prose';
import type { AddingPaper } from './queue';
import { Sheet } from './Sheet';

/** Shown while an article from Home is brought into the library, until it opens. */
export function OpeningSheet({
  article,
  adding,
  onRetry,
  onClose,
}: {
  article: Article;
  adding?: AddingPaper;
  onRetry: () => void;
  onClose: () => void;
}) {
  const hasFailed = Boolean(adding?.failed);
  return (
    <Sheet title={hasFailed ? 'This paper could not be opened' : 'Opening this paper'} onClose={onClose}>
      <p className="opening-title">
        <Prose text={article.title} />
      </p>
      <p className="opening-status" role="status">
        {!hasFailed && <Loader2 size={18} className="spin" />}
        {hasFailed ? 'It could not be downloaded. Try again in a moment, or read it where it was published.' : adding?.label ?? 'Downloading'}
      </p>
      {!hasFailed && <p className="quiet">It joins your library. You can close this and go on; it will be under Want to read.</p>}
      <div className="opening-actions">
        {hasFailed && (
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            Try again
          </button>
        )}
        <a className="btn" href={pageOf(article)} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={18} />
          Open at {publisherOf(article)}
        </a>
      </div>
    </Sheet>
  );
}
