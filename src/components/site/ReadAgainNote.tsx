import { useRef } from 'react';
import { X } from 'lucide-react';
import type { ReadAgain, ReadAgainState } from '../../lib/again/useReadAgain';
import { isReadingOld } from '../../lib/again/version';
import { plural } from '../../lib/paperView';
import { WORD_ACCEPT } from '../../lib/wordFile';
import type { PaperDocument } from '../../types/paper';

interface ReadAgainNoteProps {
  paper: PaperDocument;
  readAgain: ReadAgain;
}

/** Offers to read a paper again whose text is from an older version of the app, and says how that goes. */
export function ReadAgainNote({ paper, readAgain }: ReadAgainNoteProps) {
  const fileInput = useRef<HTMLInputElement | null>(null);
  const state = readAgain.of(paper.id);
  if (!state && !isReadingOld(paper)) return null;

  if (state?.step === 'working') {
    return (
      <div className="notice read-again" role="status">
        <span>
          {state.label}… <span className="quiet">You can go on reading.</span>
        </span>
        <span className="quiet">{Math.round(state.percent)}%</span>
      </div>
    );
  }
  if (state?.step === 'done') {
    return (
      <div className="notice read-again" role="status">
        <span>{whatBecame(state)}</span>
        <button type="button" className="round-btn" onClick={() => readAgain.dismiss(paper.id)} aria-label="Dismiss">
          <X size={18} />
        </button>
      </div>
    );
  }

  const needsFile = state?.step === 'needsFile' || (state?.step === 'failed' && state.needsFile);
  return (
    <div className={`notice read-again ${state?.step === 'failed' ? 'notice-error' : ''}`} role={state ? 'status' : undefined}>
      <span>{state ? whyNot(state) : 'Smart Paper reads papers better since you added this one. Read it again to get better text, pictures and sound. Your spot and notes stay.'}</span>
      <button type="button" className="btn btn-sm" onClick={() => (needsFile ? fileInput.current?.click() : readAgain.start(paper))}>
        {needsFile ? 'Choose the file' : state ? 'Try again' : 'Read again'}
      </button>
      <input
        ref={fileInput}
        type="file"
        aria-label="The file of this paper"
        accept={`application/pdf,.pdf,${WORD_ACCEPT}`}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) readAgain.start(paper, file);
        }}
      />
    </div>
  );
}

const whyNot = (state: Extract<ReadAgainState, { step: 'needsFile' | 'failed' }>): string =>
  state.step === 'needsFile'
    ? 'The file of this paper was not kept when you added it. Choose it again. Your spot and notes stay.'
    : `${state.why} The paper is as it was.`;

function whatBecame({ lostNotes, lostFilm }: Extract<ReadAgainState, { step: 'done' }>): string {
  const notes = lostNotes
    ? `The words of ${plural(lostNotes, 'note')} could not be found again. ${lostNotes === 1 ? 'It is' : 'They are'} kept in Notes, without a place in the text.`
    : 'Your spot and notes are where they were.';
  return ['This paper has been read again.', notes, lostFilm && 'The film that was being made has to be started again.'].filter(Boolean).join(' ');
}
