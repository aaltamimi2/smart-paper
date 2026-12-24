import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, ChevronDown, NotebookPen, Trash2, X } from 'lucide-react';
import type { Exchange, PaperDocument, PaperSegment } from '../../types/paper';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { usePassageInView } from '../../lib/playback/usePaperPlayer';
import { describeFailure } from '../../lib/noSignal';
import { readQuestion, withQuote } from '../../lib/question';
import { textHtml } from '../../lib/reader/render';
import type { ChatDoor } from '../../lib/useChatDoor';
import type { PaperNotebook } from '../../lib/useNotebook';
import { AgentNoteStatus } from '../AgentNoteStatus';
import { AnswerText } from '../AnswerText';
import { CopyAnswer } from '../CopyAnswer';

export interface ChatPanelProps {
  paper: PaperDocument;
  player: PaperPlayer;
  notebook: PaperNotebook;
  door: ChatDoor;
  /** Null when the question went into a call, which adds it to the list itself */
  onAsk: (question: string, segmentIndex: number) => Promise<Exchange | null>;
  /** Shows a passage without moving the voice */
  onShow: (at: string) => void;
  /** Puts an answer on the page, as a note by the AI. Left out where notes can't be saved. */
  onKeep?: (exchange: Exchange) => void;
  /** Opens the full text of an entry that has more than fits here */
  onOpenExchange?: (exchange: Exchange) => void;
  onOpenSettings: () => void;
  /** An answer arrived while the chat was closed */
  onNews: () => void;
  onClose: () => void;
}

/** A question on its way, or one that got no answer */
interface Sent {
  id: string;
  question: string;
  segmentIndex: number;
  problem?: string;
}

/** What the reader is likely to mean by "this" */
const placeName = (s?: PaperSegment) => s?.equationLabel || s?.figureLabel || s?.chapterTitle || 'This paper';
const inSentence = (name: string) => ({ Abstract: 'the abstract', 'This paper': 'this paper' })[name] ?? name;

const promptsFor = (s?: PaperSegment) => [
  s?.type === 'equation'
    ? 'Take me through this equation step by step.'
    : s?.type === 'figure' || s?.type === 'table'
      ? 'What should I take from this figure?'
      : 'Explain that in simpler words.',
  'Why did the authors do it this way?',
  'What are the weak points here?',
];

/** Questions about the paper, inside the play bar. The voice reads on while one is asked and answered. */
export function ChatPanel({ paper, player, notebook, door, onAsk, onShow, onKeep, onOpenExchange, onOpenSettings, onNews, onClose }: ChatPanelProps) {
  const { isOpen, quote, dropQuote } = door;
  const segmentIndex = usePassageInView(player);
  const { enabled, status, retry, exchanges, notes, addExchange, removeExchange } = notebook;
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState<Sent[]>([]);
  const [removeFailed, setRemoveFailed] = useState(false);
  /** A question is about the passage the reader was at when its first letter was typed */
  const [aboutIndex, setAboutIndex] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const about = quote?.segmentIndex ?? aboutIndex ?? segmentIndex;
  const segment = paper.segments[about];

  const isEmpty = !exchanges.length && !sent.length;

  const latest = useRef({ isOpen, onNews });
  latest.current = { isOpen, onNews };

  useEffect(() => {
    // On a phone the keyboard would cover the conversation before it has been seen
    if (isOpen && (quote || window.matchMedia('(pointer: fine)').matches)) input.current?.focus({ preventScroll: true });
  }, [isOpen, quote]);

  // The latest question is at the top of the view, with its answer under it
  useEffect(() => {
    const box = list.current;
    const last = box?.querySelector<HTMLElement>('.exchange:last-of-type');
    if (box && last) box.scrollTop = last.offsetTop - box.offsetTop - 8;
  }, [exchanges.length, isOpen, sent.length]);
  // What went wrong, and the button to try again, are under the question
  const problems = sent.filter((s) => s.problem).length + Number(removeFailed);
  useEffect(() => {
    const box = list.current;
    if (box && problems) box.scrollTop = box.scrollHeight;
  }, [isOpen, problems]);

  const ask = async ({ question, segmentIndex: from }: Pick<Sent, 'question' | 'segmentIndex'>) => {
    const id = crypto.randomUUID();
    setSent((all) => [...all, { id, question, segmentIndex: from }]);
    try {
      const answered = await onAsk(question, from);
      if (answered) addExchange(answered);
      setSent((all) => all.filter((s) => s.id !== id));
      if (answered && !latest.current.isOpen) latest.current.onNews();
    } catch (err) {
      const problem = describeFailure(err, 'Your question could not be sent. Check your connection.');
      setSent((all) => all.map((s) => (s.id === id ? { ...s, problem } : s)));
      if (!latest.current.isOpen) latest.current.onNews();
    }
  };
  const askAgain = (failed: Sent) => {
    setSent((all) => all.filter((s) => s.id !== failed.id));
    void ask(failed);
  };

  const send = (typed: string) => {
    const question = typed.trim();
    if (!question) return;
    if (typed === draft) setDraft('');
    setAboutIndex(null);
    dropQuote();
    void ask({ question: withQuote(quote?.text, question), segmentIndex: about });
  };

  return (
    <section className="pb-chat" data-empty={isEmpty || undefined} data-quote={quote ? '' : undefined} aria-label="Chat about this paper" inert={!isOpen} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="pb-chat-body">
        <button type="button" className="pb-tool pb-chat-close" onClick={onClose} aria-label="Close chat" title="Close chat">
          <ChevronDown size={18} />
        </button>
        <div className="pb-messages" ref={list}>
          {enabled && status === 'error' && (
            <p className="pb-note">
              Your earlier questions could not be loaded.{' '}
              <button type="button" className="text-btn" onClick={retry}>
                Try again
              </button>
            </p>
          )}
          {isEmpty && (
            <div className="pb-empty">
              <p>Ask anything about the paper. The voice keeps reading.</p>
              {promptsFor(segment).map((prompt) => (
                <button key={prompt} type="button" onClick={() => send(prompt)}>
                  {prompt}
                </button>
              ))}
            </div>
          )}

          {exchanges.map((e) => (
            <div key={e.id} className="exchange">
              <Question text={e.question} place={e.placeLabel} onShow={e.segmentIndex === undefined ? undefined : () => onShow(String(e.segmentIndex))} />
              <div className="pb-answer">
                <AnswerText answer={e.answer} sources={e.sources} />
                <AgentNoteStatus note={notes.find((n) => n.exchangeId === e.id)} />
                <div className="pb-answer-foot">
                  {onOpenExchange && e.findingId ? (
                    <button type="button" className="text-btn" onClick={() => onOpenExchange(e)}>
                      Open in full
                    </button>
                  ) : null}
                  <CopyAnswer {...e} />
                  {onKeep && !e.findingId && (
                    <button type="button" className="text-btn" disabled={notes.some((n) => n.note === e.answer)} onClick={() => onKeep(e)}>
                      {notes.some((n) => n.note === e.answer) ? <Check size={15} /> : <NotebookPen size={15} />}
                      {notes.some((n) => n.note === e.answer) ? 'Kept as a note' : 'Keep as a note'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="pb-remove"
                    aria-label="Delete this question and its answer"
                    title="Delete"
                    onClick={() => {
                      if (!window.confirm('Delete this question and its answer?')) return;
                      setRemoveFailed(false);
                      removeExchange(e).catch(() => setRemoveFailed(true));
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            </div>
          ))}

          {sent.map((s) => (
            <div key={s.id} className="exchange">
              <Question text={s.question} place={placeName(paper.segments[s.segmentIndex])} onShow={() => onShow(String(s.segmentIndex))} />
              {s.problem ? (
                <p className="pb-problem" role="alert">
                  {s.problem}
                  <span>
                    <button type="button" className="text-btn" onClick={() => askAgain(s)}>
                      Try again
                    </button>
                    {/\bkey\b/i.test(s.problem) && (
                      <button type="button" className="text-btn" onClick={onOpenSettings}>
                        Open settings
                      </button>
                    )}
                  </span>
                </p>
              ) : (
                <p className="pb-thinking" role="status">
                  <i />
                  <i />
                  <i />
                  <span className="sr-only">Thinking about your question</span>
                </p>
              )}
            </div>
          ))}
          {removeFailed && (
            <p className="pb-problem" role="alert">
              This could not be deleted. Check your connection and try again.
            </p>
          )}
        </div>

        <form
          className="pb-compose"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
          }}
        >
          {quote && (
            <div className="pb-about">
              <p dangerouslySetInnerHTML={{ __html: textHtml(quote.text) }} />
              <button type="button" onClick={dropQuote} aria-label="Ask without these words" title="Ask without these words">
                <X size={15} />
              </button>
            </div>
          )}
          <textarea
            ref={input}
            rows={1}
            aria-label="Your question"
            placeholder={quote ? 'Ask about these words' : `Ask about ${inSentence(placeName(segment))}`}
            value={draft}
            onChange={(e) => {
              if (!draft.trim()) setAboutIndex(e.target.value.trim() ? segmentIndex : null);
              setDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              send(draft);
            }}
          />
          <button type="submit" className="pb-send" disabled={!draft.trim()} aria-label="Send question">
            <ArrowUp size={19} strokeWidth={2.4} />
          </button>
        </form>
      </div>
    </section>
  );
}

function Question({ text, place, onShow }: { text: string; place?: string; onShow?: () => void }) {
  const { quote, question } = readQuestion(text);
  return (
    <div className="pb-question">
      {place && (
        <button type="button" className="one-line" disabled={!onShow} onClick={onShow} title="Show this place in the paper">
          {place}
        </button>
      )}
      {quote && <blockquote dangerouslySetInnerHTML={{ __html: textHtml(quote) }} />}
      <p>{question}</p>
    </div>
  );
}
