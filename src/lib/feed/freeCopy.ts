import { useEffect, useState } from 'react';
import type { Article } from './articles';
import { postAsReader } from './useFeed';

const copies = new Map<string, Promise<string | null>>();

/** The arXiv or PubMed Central number of a copy that the app can open. Many papers behind a paywall have one. */
function findCopy({ ref, title, authors, doi }: Article): Promise<string | null> {
  const known = copies.get(ref);
  if (known) return known;
  const asked = postAsReader('/api/feed/copy', { title, authors, doi: doi ?? ref })
    .then((resp) => resp.json() as Promise<{ open: string | null }>)
    .then(({ open }) => open);
  copies.set(ref, asked);
  asked.catch(() => copies.delete(ref));
  return asked;
}

/** Looks for a free copy once the reader shows interest in an article */
export function useFreeCopy(article: Article, isWanted: boolean): string | null {
  const [copy, setCopy] = useState<string | null>(null);
  useEffect(() => {
    if (!isWanted) return;
    let current = true;
    findCopy(article).then((open) => current && setCopy(open), () => {});
    return () => {
      current = false;
    };
  }, [article, isWanted]);
  return copy;
}
