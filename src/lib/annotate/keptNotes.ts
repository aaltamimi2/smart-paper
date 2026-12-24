import { deviceStore } from '../deviceStore';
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

export const keepNote = (note: KeptNote) => store.run('readwrite', (s) => [s.put(note, note.id)]);
export const letGoOfNote = (id: string) => store.run('readwrite', (s) => [s.delete(id)]);
export const forgetKeptNotes = () => store.run('readwrite', (s) => [s.clear()]);

export async function keptNotes(paperId: string): Promise<KeptNote[]> {
  const [all] = (await store.run<KeptNote[]>('readonly', (s) => [s.getAll()])) ?? [[]];
  return all.filter((n) => n.paperId === paperId);
}
