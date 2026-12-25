import { deviceStore } from '../deviceStore';
import { apiJson } from '../paperStore';
import type { NoteDraft } from '../useNotebook';

/** A note that the library doesn't have yet. It stays on the device until it is safely there. */
export interface KeptNote {
  id: string;
  paperId: string;
  draft: NoteDraft;
  /** What was said, as WAV files in order, until it has been turned into text */
  sound?: Blob[];
}

const store = deviceStore('smart_paper_unsaved_notes_v1', 'notes');

/** Answers whether the device has it now */
export const keepNote = async (note: KeptNote) => (await store.run('readwrite', (s) => [s.put(note, note.id)])) !== null;
export const letGoOfNote = (id: string) => store.run('readwrite', (s) => [s.delete(id)]);
export const forgetKeptNotes = () => store.run('readwrite', (s) => [s.clear()]);

export async function keptNotes(): Promise<KeptNote[]> {
  const [all] = (await store.run<KeptNote[]>('readonly', (s) => [s.getAll()])) ?? [[]];
  return all;
}

/** Saves a note on a paper that isn't open. The notebook does that for the open one. */
export async function sendKeptNote({ id, paperId }: KeptNote, draft: NoteDraft): Promise<void> {
  const { id: _, ...body } = draft;
  try {
    await apiJson(`/api/papers/${encodeURIComponent(paperId)}/notes/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
  } catch (err) {
    // The paper was deleted, and its notes with it
    if ((err as { status?: number }).status !== 404) throw err;
  }
  await letGoOfNote(id);
}
