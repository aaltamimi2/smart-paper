import { useEffect, useState } from 'react';
import { Check, Clock, FolderGit2, TriangleAlert } from 'lucide-react';
import type { ExchangeSource, PaperNote } from '../types/paper';
import { sendingOf, type Sending } from '../lib/agentNotes';
import { AnswerText } from './AnswerText';
import './agentNotes.css';

const FIRST_CHECK_MS = 4000;
const LAST_CHECK_MS = 60_000;

interface AgentNoteStatusProps {
  note?: PaperNote;
  onOpenSource?: (source: ExchangeSource) => void;
}

/** A note that an answer left for the coding agents, and where it is now, as the server knows it. */
export function AgentNoteStatus({ note, onOpenSource }: AgentNoteStatusProps) {
  const [sending, setSending] = useState<Sending | 'unknown'>();
  const { id, paperId, updatedAt } = note ?? {};

  useEffect(() => {
    if (!id || !paperId) return;
    let timer = 0;
    let isGone = false;
    const check = async (wait: number) => {
      const now = await sendingOf(paperId, id).catch(() => 'unknown' as const);
      if (isGone) return;
      setSending(now);
      const isSettled = now !== 'unknown' && now.state !== 'waiting';
      if (!isSettled && wait < LAST_CHECK_MS) timer = window.setTimeout(() => void check(wait * 1.6), wait);
    };
    void check(FIRST_CHECK_MS);
    return () => {
      isGone = true;
      window.clearTimeout(timer);
    };
  }, [id, paperId, updatedAt]);

  if (!note) return null;
  const known = sending !== 'unknown' ? sending : undefined;
  const Icon = known?.state === 'sent' ? Check : !known || known.state === 'waiting' ? Clock : TriangleAlert;
  return (
    <aside className="agent-note" aria-label="Note for your coding agents">
      <h4>
        <FolderGit2 size={15} aria-hidden="true" /> For your coding agents
      </h4>
      <AnswerText answer={note.note} sources={note.sources} onOpenSource={onOpenSource} foldSources />
      <p className="agent-note-state" role="status" data-state={known?.state}>
        <Icon size={15} aria-hidden="true" />
        <span>
          {sending === 'unknown' ? 'Saved in the app. Whether it is on GitHub could not be checked.' : (known?.text ?? 'Saved in the app.')}{' '}
          {known?.url && (
            <a href={known.url} target="_blank" rel="noreferrer">
              Open it
            </a>
          )}
        </span>
      </p>
    </aside>
  );
}
