import { apiJson } from './paperStore';

/** What became of a note for the coding agents. `sent` has the address of the file on GitHub. */
export interface Sending {
  state: 'sent' | 'waiting' | 'failed' | 'held' | 'nowhere' | 'off' | 'elsewhere';
  /** One or two sentences for the reader */
  text: string;
  url?: string;
}

export const sendingOf = (paperId: string, noteId: string): Promise<Sending> =>
  apiJson<Sending>(`/api/papers/${encodeURIComponent(paperId)}/notes/${encodeURIComponent(noteId)}/sending`);
