import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, Check, ChevronDown, NotebookPen, Trash2, X } from 'lucide-react';
import type { Exchange, ExchangeSource, PaperDocument, PaperSegment } from '../../types/paper';
import type { Reading } from '../../lib/playback/PaperPlayer';
import { usePassageInView } from '../../lib/playback/usePaperPlayer';
import { describeFailure } from '../../lib/noSignal';
import { readQuestion, withQuote } from '../../lib/question';
import { topicKey, topicOf, type AskedTopic } from '../../lib/reader/asked';
import { textHtml } from '../../lib/reader/render';
import type { ChatDoor } from '../../lib/useChatDoor';
import type { FigureAt } from '../../lib/usePaperPictures';
import type { PaperNotebook } from '../../lib/useNotebook';
import { AgentNoteStatus } from '../AgentNoteStatus';
import { AnswerText } from '../AnswerText';
import { CopyAnswer } from '../CopyAnswer';

export interface ChatPanelProps {
  paper: PaperDocument;
  /** Where the reader is, for questions about "this" */
  player: Reading;
  notebook: PaperNotebook;
  door: ChatDoor;
  /** Kept above the screen, which can close before an answer or a failure comes. It holds those of every paper. */
  sent: Sent[];
  setSent: Dispatch<SetStateAction<Sent[]>>;
  /** Null when the question went into a call, which adds it to the list itself */
  onAsk: (question: string, segmentIndex: number) => Promise<Exchange | null>;
  /** Shows a passage without moving the voice */
  onShow: (at: string) => void;
  /** Puts an answer on the page, as a note by the AI. Left out where notes can't be saved. */
  onKeep?: (exchange: Exchange) => void;
  /** Opens the full text of an entry that has more than fits here */
  onOpenExchange?: (exchange: Exchange) => void;
  onOpenSource: (source: ExchangeSource) => void;
  onOpenSettings: () => void;
  figureAt?: FigureAt;
  /** An answer arrived while the chat was closed, to a question about this */
  onNews: (topic: AskedTopic) => void;
  onClose: () => void;
}

/** A question on its way, or one that got no answer */
export interface Sent {
  id: string;
  paperId: string;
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

/**
 * Questions about the paper. The voice reads on while one is asked and answered. Beside or under the
 * paper's text it holds what was asked about one place. In the play bar it has every question.
 */
export function ChatPanel({ paper, player, notebook, door, sent: allSent, setSent, figureAt, onAsk, onShow, onKeep, onOpenExchange, onOpenSource, onOpenSettings, onNews, onClose }: ChatPanelProps) {
  const { isOpen, quote, dropQuote, isOnPage, place } = door;
  const passageInView = usePassageInView(player);
  const topic = isOnPage ? door.topic : null;
  const segmentIndex = topic?.segmentIndex ?? passageInView;
  const isHere = (question: string, at?: number) => !topic || topicKey(topicOf({ question, segmentIndex: at })) === topicKey(topic);
  const { enabled, status, retry, notes, addExchange, removeExchange } = notebook;
  const exchanges = notebook.exchanges.filter((e) => isHere(e.question, e.segmentIndex));
  const [draft, setDraft] = useState('');
  const sent = allSent.filter((s) => s.paperId === paper.id && isHere(s.question, s.segmentIndex));
  const [removeFailed, setRemoveFailed] = useState(false);
  /** A question is about the passage the reader was at when its first letter was typed */
  const [aboutIndex, setAboutIndex] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const about = quote?.segmentIndex ?? aboutIndex ?? segmentIndex;
  const segment = paper.segments[about];

  const isEmpty = !exchanges.length && !sent.length;

  const latest = useRef({ isHere, isOpen, onNews });
  latest.current = { isHere, isOpen, onNews };
  const openKey = topic && topicKey(topic);

  // Inside the tap that opened it, or phones don't bring up the keyboard
  useLayoutEffect(() => {
    // On a phone the keyboard would cover the conversation before it has been seen
    if (isOpen && (quote || window.matchMedia('(pointer: fine)').matches)) input.current?.focus({ preventScroll: true });
  }, [isOpen, openKey, place, quote]);

  // The latest question is at the top of the view, with its answer under it
  useEffect(() => {
    const box = list.current;
    const last = box?.querySelector<HTMLElement>('.exchange:last-of-type');
    if (box && last) box.scrollTop = last.offsetTop - box.offsetTop - 8;
  }, [exchanges.length, isOpen, openKey, sent.length]);
  // What went wrong, and the button to try again, are under the question
  const problems = sent.filter((s) => s.problem).length + Number(removeFailed);
  useEffect(() => {
    const box = list.current;
    if (box && problems) box.scrollTop = box.scrollHeight;
  }, [isOpen, problems]);

  // One that failed while the reader was elsewhere in the app
  useEffect(() => {
    const failed = allSent.find((s) => s.paperId === paper.id && s.problem);
    if (failed && !isOpen) onNews(topicOf(failed));
  }, []);

  const ask = async ({ question, segmentIndex: from }: Pick<Sent, 'question' | 'segmentIndex'>) => {
    const id = crypto.randomUUID();
    setSent((all) => [...all, { id, paperId: paper.id, question, segmentIndex: from }]);
    const tell = () => {
      const { isHere, isOpen, onNews } = latest.current;
      if (!isOpen || !isHere(question, from)) onNews(topicOf({ question, segmentIndex: from }));
    };
    try {
      const answered = await onAsk(question, from);
      if (answered) addExchange(answered);
      setSent((all) => all.filter((s) => s.id !== id));
      if (answered) tell();
    } catch (err) {
      const problem = describeFailure(err, 'Your question could not be sent. Check your connection.');
      setSent((all) => all.map((s) => (s.id === id ? { ...s, problem } : s)));
      tell();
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
    void ask({ question: withQuote(topic ? topic.text : quote?.text, question), segmentIndex: about });
  };

  const chat = (
    <>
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
              {!topic && <p>Ask anything about the paper. The voice keeps reading.</p>}
              {promptsFor(segment).map((prompt) => (
                <button key={prompt} type="button" onClick={() => send(prompt)}>
                  {prompt}
                </button>
              ))}
            </div>
          )}

          {exchanges.map((e) => (
            <div key={e.id} className="exchange">
              <Question text={e.question} isAlone={Boolean(topic)} place={e.placeLabel} onShow={e.segmentIndex === undefined ? undefined : () => onShow(String(e.segmentIndex))} />
              <div className="pb-answer">
                <AnswerText answer={e.answer} sources={e.sources} onOpenSource={onOpenSource} figureAt={figureAt} />
                <AgentNoteStatus note={notes.find((n) => n.exchangeId === e.id)} onOpenSource={onOpenSource} />
                <div className="pb-answer-foot">
                  {onOpenExchange && e.findingId ? (
                    <button type="button" className="text-btn" onClick={() => onOpenExchange(e)}>
                      Open in full
                    </button>
                  ) : null}
                  <CopyAnswer {...e} />
                  {onKeep && !topic && !e.findingId && (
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
              <Question text={s.question} isAlone={Boolean(topic)} place={placeName(paper.segments[s.segmentIndex])} onShow={() => onShow(String(s.segmentIndex))} />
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
          {quote && !topic && (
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
            placeholder={topic?.text && !isEmpty ? 'Ask more' : quote || topic?.text ? 'Ask about these words' : `Ask about ${inSentence(placeName(segment))}`}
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
    </>
  );
  const onKeyDown = (e: React.KeyboardEvent) => e.key === 'Escape' && onClose();

  if (isOnPage) {
    if (!isOpen || !topic || !place) return null;
    return createPortal(
      (
        <section className="mc" aria-label="Chat about this paper" onKeyDown={onKeyDown}>
          <header>
            <button type="button" className="mc-place one-line" onClick={() => onShow(String(topic.segmentIndex))} title="Show this place in the paper">
              {placeName(segment)}
            </button>
            <button type="button" className="pb-tool" onClick={onClose} aria-label="Close chat" title="Close chat">
              <X size={16} />
            </button>
          </header>
          {topic.text && <blockquote dangerouslySetInnerHTML={{ __html: textHtml(topic.text) }} />}
          {chat}
        </section>
      ),
      place
    );
  }
  return (
    <section className="pb-chat" data-empty={isEmpty || undefined} data-quote={quote ? '' : undefined} aria-label="Chat about this paper" inert={!isOpen} onKeyDown={onKeyDown}>
      <div className="pb-chat-body">
        <button type="button" className="pb-tool pb-chat-close" onClick={onClose} aria-label="Close chat" title="Close chat">
          <ChevronDown size={18} />
        </button>
        {chat}
      </div>
    </section>
  );
}

/** `isAlone` is where the chat names the place and the words above all its questions */
function Question({ text, isAlone, place, onShow }: { text: string; isAlone: boolean; place?: string; onShow?: () => void }) {
  const { quote, question } = readQuestion(text);
  return (
    <div className="pb-question">
      {place && !isAlone && (
        <button type="button" className="one-line" disabled={!onShow} onClick={onShow} title="Show this place in the paper">
          {place}
        </button>
      )}
      {quote && !isAlone && <blockquote dangerouslySetInnerHTML={{ __html: textHtml(quote) }} />}
      <p>{question}</p>
    </div>
  );
}
