import type { PaperAssetRecord, PaperDocument } from '../types/paper';
import { apiJson } from './paperStore';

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
 * Reads an active read-only preview token from `?preview=<token>`,
 * persisting it in sessionStorage so clicking around hash routes preserves preview mode.
 */
export function getActivePreviewToken(): string | null {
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

  try {
    const stored = sessionStorage.getItem(SESSION_KEY)?.trim() || '';
    if (TOKEN_RE.test(stored)) return stored;
  } catch {
    // ignore
  }
  return null;
}

export function clearPreviewToken(): void {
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

export const fetchPreviewPapers = (token: string) =>
  apiJson<{ scope: 'library' | 'paper'; paperId: string | null; papers: PaperDocument[] }>(`/preview-api/${encodeURIComponent(token)}/papers`);

export async function fetchPreviewPaperAssets(token: string, paperId: string): Promise<Record<string, PaperAssetRecord>> {
  const url = `/preview-api/${encodeURIComponent(token)}/papers/${encodeURIComponent(paperId)}/assets`;
  return (await apiJson<{ assets: Record<string, PaperAssetRecord> }>(url)).assets;
}

export async function listPreviewLinks(idToken: string): Promise<PreviewLinkInfo[]> {
  return (await apiJson<{ links: PreviewLinkInfo[] }>('/api/preview-links', { headers: { Authorization: `Bearer ${idToken}` } })).links;
}

export async function createOrRotatePreviewLink(
  idToken: string,
  options: { scope: 'library' | 'paper'; paperId?: string; rotate?: boolean }
): Promise<PreviewLinkInfo> {
  const { link } = await apiJson<{ link: PreviewLinkInfo }>('/api/preview-links', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(options),
  });
  return link;
}

export async function revokePreviewLink(idToken: string, token: string): Promise<void> {
  await apiJson(`/api/preview-links/${encodeURIComponent(token)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${idToken}` } });
}
