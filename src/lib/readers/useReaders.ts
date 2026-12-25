import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiJson } from '../paperStore';
import { LABS, type AiReader, type LabId } from './roster';

/** The AI readers of the library, the same in every paper and on every device */
export interface Readers {
  status: 'loading' | 'ready' | 'error';
  /** Those that can read along */
  list: AiReader[];
  /** Those that were taken off the list. Notes of theirs may still be shown. */
  removed: AiReader[];
  reload: () => void;
  /** Has the AI write a persona from a description, and gives back the id of the new reader */
  add: (description: string) => Promise<LabId>;
  /** Without text it brings back a reader that was removed */
  change: (id: LabId, next?: Partial<Pick<AiReader, 'name' | 'about' | 'persona'>> | { isOriginal: true }) => Promise<void>;
  remove: (id: LabId) => Promise<void>;
}

interface Options {
  /** Whether there is a library to keep them in */
  enabled: boolean;
  provider: string;
  keys: Record<string, string>;
}

const PATH = '/api/readers';
/** What there is to show before the library has answered, and for a visitor without one */
const AS_THEY_COME: AiReader[] = LABS.map((lab) => ({ ...lab, persona: '', isBuiltIn: true }));

export function useReaders({ enabled, provider, keys }: Options): Readers {
  const [all, setAll] = useState(AS_THEY_COME);
  const [status, setStatus] = useState<Readers['status']>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    apiJson<{ readers: AiReader[] }>(PATH).then(
      ({ readers }) => {
        if (!active) return;
        setAll(readers);
        setStatus('ready');
      },
      (err) => {
        console.warn('AI readers could not be loaded', err);
        // Those that were loaded before are still good
        if (active) setStatus((before) => (before === 'ready' ? before : 'error'));
      }
    );
    return () => {
      active = false;
    };
  }, [attempt, enabled]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  const send = useCallback(async (path: string, method: string, body?: object, headers?: Record<string, string>) => {
    const { id, readers } = await apiJson<{ id: LabId; readers: AiReader[] }>(path, { method, headers, body: body && JSON.stringify(body) });
    setAll(readers);
    return id;
  }, []);
  const add = useCallback((description: string) => send(PATH, 'POST', { description, provider }, keys), [keys, provider, send]);
  const change = useCallback<Readers['change']>(async (id, next = {}) => void (await send(`${PATH}/${encodeURIComponent(id)}`, 'PUT', next)), [send]);
  const remove = useCallback(async (id: LabId) => void (await send(`${PATH}/${encodeURIComponent(id)}`, 'DELETE')), [send]);

  return useMemo(
    () => ({ status, list: all.filter((r) => !r.isRemoved), removed: all.filter((r) => r.isRemoved), reload, add, change, remove }),
    [add, all, change, reload, remove, status]
  );
}
