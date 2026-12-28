import { useCallback, useMemo, useRef, useState } from 'react';
import type { CompileProgress, PaperAssetRecord, PaperDocument } from '../../types/paper';
import type { FoundPaper, Research } from '../../types/research';
import { titleKey } from '../recommend/rank';
import { isReferenceList } from '../references/shelf';
import { isWordFile } from '../wordFile';
import { matchFound } from './found';
import { findInLibrary } from './sameWork';

/** A found paper, or a file for one, on its way into the library */
export interface Arrival {
  /** The search and the paper's key in it, or the name of a file that nobody knows yet */
  id: string;
  /** Of a file that was dropped on the page */
  file?: string;
  label: string;
  failed?: boolean;
  /** The paper that a file became which is none of those found */
  paperId?: string;
  /** Its file is of another paper. The reader says whether they want that one. */
  /** `isIt` says that it is the wanted one all the same, as with a scan whose title was read wrong */
  other?: { title: string; isIt: () => void; keep: () => void; drop: () => void };
}

export interface FoundPapers {
  arrivals: Arrival[];
  /** Brings the open copy of a found paper into the library, and into a project if there is one */
  addOpen: (run: Research, found: FoundPaper, projectId: string | null) => void;
  /** Adds PDFs that the reader got from the publisher. Without `found` each finds its own paper in the list. */
  addFiles: (run: Research, files: File[], found: FoundPaper | null, projectId: string | null) => void;
  dismiss: (id: string) => void;
}

interface Options {
  papers: () => PaperDocument[];
  importOpen: (wanted: { ref: string; title: string }) => Promise<PaperDocument>;
  compile: (file: File, onProgress: (progress: CompileProgress) => void) => Promise<{ paper: PaperDocument; assets: PaperAssetRecord[] }>;
  save: (paper: PaperDocument, assets: PaperAssetRecord[], file: File) => Promise<void>;
  putInProject: (paperId: string, projectId: string | null) => void;
  link: (runId: string, key: string, paperId: string) => void;
}

export const arrivalId = (run: Pick<Research, 'id'>, found: FoundPaper) => `${run.id} ${found.key}`;

/** Brings papers that a search found into the library, while the reader goes on with the list. */
export function useFoundPapers(options: Options): FoundPapers {
  const latest = useRef(options);
  latest.current = options;
  const [arrivals, setArrivals] = useState<Arrival[]>([]);
  const show = useCallback((arrival: Arrival) => setArrivals((list) => [...list.filter((a) => a.id !== arrival.id), arrival]), []);
  const dismiss = useCallback((id: string) => setArrivals((list) => list.filter((a) => a.id !== id)), []);

  const settle = useCallback((run: Research, found: FoundPaper | undefined, paperId: string, projectId: string | null) => {
    latest.current.putInProject(paperId, projectId);
    if (found) latest.current.link(run.id, found.key, paperId);
  }, []);

  const addOpen = useCallback<FoundPapers['addOpen']>(
    (run, found, projectId) => {
      const id = arrivalId(run, found);
      if (!found.open) return;
      show({ id, label: 'Adding' });
      latest.current.importOpen({ ref: found.open, title: found.title }).then(
        (paper) => {
          settle(run, found, paper.id, projectId);
          dismiss(id);
        },
        () => show({ id, label: 'It could not be added. Try again in a moment.', failed: true })
      );
    },
    [dismiss, settle, show]
  );

  // Reading a PDF takes the whole phone, so files take turns
  const lastFile = useRef<Promise<unknown>>(Promise.resolve());
  const addFile = useCallback(
    async (run: Research, file: File, wanted: FoundPaper | null, projectId: string | null, id: string) => {
      const tell = (more: Omit<Arrival, 'id' | 'file'>) => show({ id, ...(!wanted && { file: file.name }), ...more });
      if (isWordFile(file) || !(file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) {
        return tell({ label: 'This is not a PDF.', failed: true });
      }
      const { compile, papers, save } = latest.current;
      try {
        tell({ label: 'Reading the PDF' });
        const { paper, assets } = await compile(file, (progress) => progress.label && tell({ label: progress.label }));
        const listed = run.result?.papers ?? [];
        // A PDF that was dropped on a list of references is most likely the open one, and else another of them
        const match = (wanted && matchFound(paper, [wanted])) ?? (!wanted || isReferenceList(run.id) ? matchFound(paper, listed) : undefined);
        const add = async (found: FoundPaper | undefined) => {
          try {
            const owned = findInLibrary(papers(), paper) ?? (found && findInLibrary(papers(), found));
            if (!owned) {
              tell({ label: 'Saving to your library' });
              // Some PDFs don't tell their title in a way that can be read, and the archives know it for sure
              const isNamed = !found || titleKey(paper.title) === titleKey(found.title);
              await save(!isNamed ? { ...paper, title: found.title, authors: found.authors ?? paper.authors } : paper, assets, file);
            }
            settle(run, found, (owned ?? paper).id, projectId);
            const paperId = (owned ?? paper).id;
            if (found) dismiss(id);
            else if (owned) tell({ label: 'This one was in your library already.', paperId });
            else tell({ label: wanted || isReferenceList(run.id) ? 'Added to your library.' : 'Added to your library. It is not one of the papers in this list.', paperId });
          } catch (err) {
            tell({ label: err instanceof Error ? err.message : 'It could not be saved. Try again in a moment.', failed: true });
          }
        };
        if (!wanted || match) return await add(match);
        tell({ label: 'This PDF seems to be another paper.', other: { title: paper.title, isIt: () => void add(wanted), keep: () => void add(undefined), drop: () => dismiss(id) } });
      } catch (err) {
        tell({ label: err instanceof Error ? err.message : 'This PDF could not be read.', failed: true });
      }
    },
    [dismiss, settle, show]
  );
  const addFiles = useCallback<FoundPapers['addFiles']>(
    (run, files, found, projectId) => {
      for (const file of files) {
        const id = found ? arrivalId(run, found) : `${run.id} ${file.name}`;
        show({ id, ...(!found && { file: file.name }), label: 'Waiting to be read' });
        lastFile.current = lastFile.current.then(() => addFile(run, file, found, projectId, id));
      }
    },
    [addFile, show]
  );

  return useMemo(() => ({ arrivals, addOpen, addFiles, dismiss }), [addFiles, addOpen, arrivals, dismiss]);
}
