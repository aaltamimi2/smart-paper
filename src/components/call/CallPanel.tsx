import { ChevronRight, ListChecks, Loader2, Mic, MicOff, PhoneOff, X } from 'lucide-react';
import type { CallSnapshot } from '../../lib/call/CallSession';
import { useCall, useCallState } from './CallContext';
import './call.css';

/** What the call is doing, in a word, and what there is to say about it. A state that needs a whole sentence has no word. */
function describe({ state, isMuted, handsFree, caption }: CallSnapshot): { word?: string; more?: string } {
  if (isMuted && state === 'listening') return { more: 'Your microphone is off.' };
  if (!handsFree && state === 'listening') return { more: 'Tap Talk to say something.' };
  switch (state) {
    case 'connecting':
      return { more: 'Connecting…' };
    case 'listening':
      return { word: 'Listening', more: 'Just start talking.' };
    case 'hearing':
      return { word: 'Listening', more: 'to you…' };
    case 'thinking':
      return { word: 'Thinking', more: caption?.by === 'user' ? `“${caption.text}”` : undefined };
    case 'speaking':
      return { word: 'Speaking', more: caption?.text };
  }
}

/** The strip that shows a call: who is talking, the words, and the buttons. It is as wide as what holds it. */
export function CallPanel() {
  const { session, problem, dismissProblem, toggle, show } = useCall();
  const now = useCallState(session);

  if (!session || !now) {
    if (!problem) return null;
    return (
      <div className="call-strip" role="alert">
        <p className="call-words">{problem}</p>
        <button type="button" className="call-round" onClick={dismissProblem} aria-label="Dismiss message">
          <X size={17} />
        </button>
      </div>
    );
  }

  const { state, level, isMuted, handsFree, notice, call } = now;
  const working = call.findings.filter((f) => f.status === 'working');
  const done = call.findings.filter((f) => f.status !== 'working');
  const newest = working[working.length - 1];
  const { word, more } = describe(now);
  const byHand = !handsFree && !isMuted;

  return (
    <div className="call-strip" role="group" aria-label="Call with the AI">
      <span className={`call-orb is-${isMuted ? 'muted' : state}`} style={{ '--level': isMuted ? 0 : level } as React.CSSProperties} aria-hidden="true">
        <i />
      </span>
      <p className={`call-words${state === 'speaking' ? ' is-voice' : ''}`} aria-live="polite">
        {notice ?? (
          <>
            {word && <strong>{word}</strong>} {more}
          </>
        )}
      </p>
      <span className="call-buttons">
        {byHand && (
          <button type="button" className="call-talk" onClick={state === 'hearing' ? session.stopTalking : session.startTalking} disabled={state === 'connecting'}>
            {state === 'hearing' ? 'Done' : 'Talk'}
          </button>
        )}
        <button type="button" className="call-round" onClick={session.toggleMute} aria-pressed={isMuted} aria-label={isMuted ? 'Turn the microphone on' : 'Turn the microphone off'}>
          {isMuted ? <MicOff size={17} /> : <Mic size={17} />}
        </button>
        <button type="button" className="call-round call-end" onClick={toggle} aria-label="Hang up">
          <PhoneOff size={17} />
        </button>
      </span>
      {call.findings.length > 0 && (
        <button type="button" className="call-work" onClick={() => show('all')}>
          {newest ? <Loader2 size={14} className="spin" /> : <ListChecks className="call-count" size={15} />}
          <span className="one-line">
            {newest
              ? `${newest.step ?? 'Working'}${working.length > 1 ? ` and ${working.length - 1} more` : ''}`
              : done.length === 1
                ? '1 check is done'
                : `${done.length} checks are done`}
          </span>
          <span className="call-count">{call.findings.length}</span>
          <ChevronRight size={15} />
        </button>
      )}
    </div>
  );
}
