import type { PaperAssetRecord, PaperDocument } from '../types/paper';

const SESSION_KEY = 'smart_paper_preview_token_v1';
const TOKEN_RE = /^[A-Za-z0-9_-]{24,96}$/;

export interface PreviewLinkInfo {
  token: string;
  scope: 'library' | 'paper';
  paperId: string | null;
  createdAt: number;
  url: string;
  readUrl: string;
  apiBase: string;
  latestApiUrl: string;
  papersApiUrl: string;
}

/**
 * Reads an active read-only preview token from `?preview=<token>` (or `#/preview/<token>`),
 * persisting it in sessionStorage so clicking around hash routes preserves preview mode.
 */
export function getActivePreviewToken(): string | null {
  if (typeof window === 'undefined') return null;

  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('preview')?.trim() || '';
  if (TOKEN_RE.test(fromQuery)) {
    try {
      sessionStorage.setItem(SESSION_KEY, fromQuery);
    } catch {
      // ignore storage errors
    }
    return fromQuery;
  }

  // Support convenient `#/preview/<token>` links by normalizing to `?preview=<token>#/`
  const hashMatch = window.location.hash.match(/^#\/?preview\/([A-Za-z0-9_-]{24,96})(?:\/(.*))?$/);
  if (hashMatch) {
    const token = hashMatch[1];
    const rest = hashMatch[2] ? `#/${hashMatch[2]}` : '#/';
    try {
      sessionStorage.setItem(SESSION_KEY, token);
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('preview', token);
      nextUrl.hash = rest;
      window.history.replaceState(window.history.state, '', nextUrl.toString());
    } catch {
      // ignore
    }
    return token;
  }

  try {
    const stored = sessionStorage.getItem(SESSION_KEY)?.trim() || '';
    if (TOKEN_RE.test(stored)) return stored;
  } catch {
    // ignore
  }
  return null;
}

export function clearPreviewToken(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(SESSION_KEY);
    const nextUrl = new URL(window.location.href);
    if (nextUrl.searchParams.has('preview')) {
      nextUrl.searchParams.delete('preview');
      window.history.replaceState(window.history.state, '', nextUrl.toString());
    }
  } catch {
    // ignore
  }
}

export function previewAssetImageUrl(token: string, paperId: string, assetKey: string): string {
  return `/preview-api/${encodeURIComponent(token)}/papers/${encodeURIComponent(
    paperId
  )}/assets/${encodeURIComponent(assetKey)}`;
}

export async function fetchPreviewPapers(token: string): Promise<{
  scope: 'library' | 'paper';
  paperId: string | null;
  papers: PaperDocument[];
}> {
  const resp = await fetch(`/preview-api/${encodeURIComponent(token)}/papers`);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || 'Preview link is invalid or has been revoked.');
  }
  return {
    scope: data.scope === 'paper' ? 'paper' : 'library',
    paperId: data.paperId || null,
    papers: Array.isArray(data.papers) ? data.papers : [],
  };
}

export async function fetchPreviewPaperAssets(
  token: string,
  paperId: string
): Promise<Record<string, PaperAssetRecord>> {
  const resp = await fetch(
    `/preview-api/${encodeURIComponent(token)}/papers/${encodeURIComponent(paperId)}/assets`
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || 'Could not load preview paper assets.');
  }
  return (data.assets || {}) as Record<string, PaperAssetRecord>;
}

export async function listPreviewLinks(idToken: string): Promise<PreviewLinkInfo[]> {
  const resp = await fetch('/api/preview-links', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'Could not load preview links.');
  return Array.isArray(data.links) ? data.links : [];
}

export async function createOrRotatePreviewLink(
  idToken: string,
  options: { scope: 'library' | 'paper'; paperId?: string; rotate?: boolean }
): Promise<PreviewLinkInfo> {
  const resp = await fetch('/api/preview-links', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(options),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || 'Could not create preview link.');
  return data.link as PreviewLinkInfo;
}

export async function revokePreviewLink(idToken: string, token: string): Promise<void> {
  const resp = await fetch(`/api/preview-links/${encodeURIComponent(token)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data.error || 'Could not revoke preview link.');
  }
}
