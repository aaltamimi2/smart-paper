import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PaperDocument, PaperNote, UserSettings } from '../../types/paper';
import { describeFailure } from '../noSignal';
import { isOwnDocument as isOwn } from '../paperView';
import { apiJson } from '../paperStore';
import type { LabTurn, PaperNotebook } from '../useNotebook';
import type { AiReader, LabId } from './roster';
import { notesWith, tasksFor, type LabTask } from './threads';
import type { Readers } from './useReaders';

/** The AI readers of the open paper, as the reading screen shows them and picks who takes part */
export interface Labs {
  on: boolean;
  /** Everyone who can take part */
  readers: AiReader[];
  chosen: LabId[];
  setOn: (on: boolean) => void;
  choose: (lab: LabId, isChosen: boolean) => void;
  /** What each lab is doing right now */
  busy: Partial<Record<LabId, LabTask['does']>>;
  /** Why they stopped, until they are asked to try again */
  problem: string;
  retry: () => void;
  /** Set for the reader's own document, which is sent to an AI only when they say so */
  start?: () => void;
  /** Whether they can work on this paper: there is a key, and the paper is in the library */
  isReady: boolean;
  /** The notes to show, without those of labs that are switched off */
  shown: <T extends PaperNote>(notes: T[]) => T[];
}

interface Options {
  /** The open paper, or null while none is on the screen */
  paper: PaperDocument | null;
  notebook: PaperNotebook;
  readers: Readers;
  settings: Pick<UserSettings, 'labsOn' | 'labsOff' | 'llmProvider'>;
  onChange: (patch: Partial<UserSettings>) => void;
  keys: Record<string, string>;
  hasKey: boolean;
}

type Turn = LabTask & { paperId: string };

/** Another device has the lab at work, so this one looks again after a while */
const LOOK_AGAIN_MS = 6000;

/** Gives the chosen labs their turns: first each reads the paper, then they answer what is new in the margin. */
export function useLabs({ paper, notebook, readers, settings, onChange, keys, hasKey }: Options): Labs {
  const { labsOn: on, labsOff, llmProvider: provider } = settings;
  const { list, status: listStatus, reload: reloadReaders } = readers;
  const chosen = useMemo(() => list.map((r) => r.id).filter((id) => !labsOff.includes(id)), [labsOff, list]);
  const paperId = paper?.id ?? '';
  const { enabled, status, notes, labs: states, addLabTurn, refreshLabs } = notebook;

  const [turns, setTurns] = useState<Turn[]>([]);
  const [failure, setFailure] = useState({ paperId, why: '' });
  const problem = failure.paperId === paperId ? failure.why : listStatus === 'error' ? 'Your AI readers could not be loaded.' : '';
  const [allowed, setAllowed] = useState('');
  const isOwnDocument = Boolean(paper && isOwn(paper)) && allowed !== paperId && !states.some((s) => s.readAt);

  const isReady = Boolean(paperId && enabled && hasKey);
  const isWorking = on && isReady && status === 'ready' && listStatus === 'ready' && !isOwnDocument && !problem;
  const tasks = useMemo(() => (isWorking ? tasksFor(chosen, states, notes) : []), [chosen, isWorking, notes, states]);

  const latest = useRef({ provider, keys, chosen, notes });
  latest.current = { provider, keys, chosen, notes };
  /** The same as `turns`, which is a moment late. A second request would cost money. */
  const underWay = useRef<Turn[]>([]);

  useEffect(() => {
    const change = (next: Turn[]) => {
      underWay.current = next;
      setTurns(next);
    };
    for (const task of tasks) {
      const here = underWay.current.filter((t) => t.paperId === paperId);
      if (task.does === 'read' ? here.some((t) => t.lab === task.lab) : here.length > 0) continue;
      const turn = { ...task, paperId };
      change([...underWay.current, turn]);
      const { provider, keys, chosen, notes } = latest.current;
      apiJson<LabTurn>(`/api/papers/${encodeURIComponent(paperId)}/labs/${task.lab}`, {
        method: 'POST',
        headers: keys,
        body: JSON.stringify({ provider, labs: chosen, seen: Math.max(0, ...notes.map((n) => n.updatedAt)) }),
      })
        .then((done) => addLabTurn(paperId, done))
        .catch(async (err) => {
          if ((err as { status?: number })?.status !== 409) throw err;
          await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
          await refreshLabs();
        })
        .catch((err) => {
          setFailure({ paperId, why: describeFailure(err, 'The AI did not answer.') });
          // It may have been removed on another device
          if ((err as { status?: number })?.status === 404) reloadReaders();
        })
        .finally(() => change(underWay.current.filter((t) => t !== turn)));
    }
    // `turns` changes when one has ended, and the next can start
  }, [addLabTurn, paperId, refreshLabs, reloadReaders, tasks, turns]);

  const busy = useMemo((): Labs['busy'] => Object.fromEntries(turns.filter((t) => t.paperId === paperId).map((t) => [t.lab, t.does])), [paperId, turns]);

  const retry = useCallback(() => {
    setFailure({ paperId: '', why: '' });
    reloadReaders();
  }, [reloadReaders]);
  // A phone that was locked or lost its signal broke the turn off, which is nobody's concern once it is back
  useEffect(() => {
    if (!problem) return;
    const back = () => document.visibilityState === 'visible' && retry();
    window.addEventListener('online', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('online', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [problem, retry]);

  const setOn = useCallback((labsOn: boolean) => onChange({ labsOn }), [onChange]);
  const choose = useCallback(
    (lab: LabId, isChosen: boolean) => onChange({ labsOff: isChosen ? labsOff.filter((l) => l !== lab) : [...labsOff, lab] }),
    [labsOff, onChange]
  );
  const shown = useCallback(<T extends PaperNote>(list: T[]) => notesWith(list, on ? chosen : NO_LABS), [chosen, on]);
  const start = useCallback(() => setAllowed(paperId), [paperId]);

  return useMemo(
    () => ({ on, readers: list, chosen, setOn, choose, busy, problem, retry, start: on && isReady && isOwnDocument ? start : undefined, isReady, shown }),
    [busy, choose, chosen, isOwnDocument, isReady, list, on, problem, retry, setOn, shown, start]
  );
}

const NO_LABS: LabId[] = [];
