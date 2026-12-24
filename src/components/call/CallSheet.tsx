import { Loader2, RotateCcw } from 'lucide-react';
import type { ExchangeSource } from '../../types/paper';
import type { CallFinding, PaperCall } from '../../types/call';
import { AnswerText } from '../AnswerText';
import { Sheet } from '../site/Sheet';
import { useCall, useCallState } from './CallContext';
import './call.css';

const VERDICTS: Record<NonNullable<CallFinding['verdict']>, string> = {
  supported: 'Other work agrees',
  contradicted: 'Other work disagrees',
  mixed: 'Findings are mixed',
  unclear: 'Not settled',
};

interface CallSheetProps {
  /** Every call about the open paper */
  calls: PaperCall[];
  onOpenSource: (source: ExchangeSource) => void;
}

/** Background results in full, and how the call listens. */
export function CallSheet({ calls, onOpenSource }: CallSheetProps) {
  const { shown, show, session } = useCall();
  const now = useCallState(session);
  if (!shown) return null;
  const all = calls.flatMap((c) => c.findings).sort((a, b) => b.at - a.at);
  const findings = shown === 'all' ? all : all.filter((f) => f.id === shown);

  return (
    <Sheet title={shown === 'all' ? 'Background checks' : 'Background check'} onClose={() => show(null)}>
      {session && now && shown === 'all' && (
        <label className="call-switch">
          <span>
            Hands-free
            <small>Off means you tap Talk first, which helps when speakers are loud.</small>
          </span>
          <input type="checkbox" role="switch" checked={now.handsFree} onChange={(e) => session.setHandsFree(e.target.checked)} />
        </label>
      )}
      {findings.length === 0 && <p className="quiet">Nothing has been checked yet. Ask for it in a call, or just think out loud.</p>}
      {findings.map((f) => (
        <Finding key={f.id} finding={f} onOpenSource={onOpenSource} onRetry={now?.call.findings.some((x) => x.id === f.id) ? () => session?.retryWork(f.id) : undefined} />
      ))}
    </Sheet>
  );
}

function Finding({ finding, onOpenSource, onRetry }: { finding: CallFinding; onOpenSource: CallSheetProps['onOpenSource']; onRetry?: () => void }) {
  const { status, verdict, request, headline, text, sources, step, place } = finding;
  const [words, ...code] = text.split(/\n*\*\*Calculation\*\*\n*/);
  const blocks = [...code.join('\n').matchAll(/```(js|text)\n([\s\S]*?)\n```/g)];
  return (
    <article className="call-finding">
      <p className="quiet">
        {request}
        {place?.label && ` (at ${place.label})`}
      </p>
      {status === 'working' && (
        <p className="call-step">
          <Loader2 size={15} className="spin" /> {step ?? 'Working'}
        </p>
      )}
      {status === 'failed' && (
        <p className="call-step">
          {headline}
          {onRetry && (
            <button type="button" className="btn btn-sm" onClick={onRetry}>
              <RotateCcw size={14} /> Try again
            </button>
          )}
        </p>
      )}
      {status === 'done' && (
        <>
          <h3>{headline}</h3>
          {verdict && <span className={`call-verdict is-${verdict}`}>{VERDICTS[verdict]}</span>}
          <AnswerText answer={words} sources={sources} onOpenSource={onOpenSource} />
          {sources.some((s) => s.quote) && (
            <details>
              <summary>The words these rest on</summary>
              {sources.map((s) =>
                s.quote ? (
                  <blockquote key={s.key}>
                    {s.quote}
                    <cite>{s.title}</cite>
                  </blockquote>
                ) : null
              )}
            </details>
          )}
          {blocks.length > 0 && (
            <details>
              <summary>The calculation</summary>
              {blocks.map(([, kind, body], i) => (
                <pre key={i} className={`is-${kind}`}>
                  {body}
                </pre>
              ))}
            </details>
          )}
        </>
      )}
    </article>
  );
}
