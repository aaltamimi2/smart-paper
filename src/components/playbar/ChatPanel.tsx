import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, Check, ChevronDown, NotebookPen, Trash2, X } from 'lucide-react';
import type { Exchange, ExchangeSource, PaperDocument, PaperSegment } from '../../types/paper';
import type { Research } from '../../types/research';
import type { Reading } from '../../lib/playback/PaperPlayer';
import { usePassageInView } from '../../lib/playback/usePaperPlayer';
import { describeFailure } from '../../lib/noSignal';
import { hasPages } from '../../lib/paperView';
import { readQuestion, withQuote } from '../../lib/question';
import { topicKey, topicOf, type AskedTopic } from '../../lib/reader/asked';
import { textHtml } from '../../lib/reader/render';
import { countFound, turnsOf, type AskMode, type Literature } from '../../lib/research/literature';
import { go } from '../../lib/route';
import type { ChatDoor } from '../../lib/useChatDoor';
import type { FigureAt } from '../../lib/usePaperPictures';
import type { PaperNotebook } from '../../lib/useNotebook';
import { AgentNoteStatus } from '../AgentNoteStatus';
import { AnswerText } from '../AnswerText';
import { CopyAnswer } from '../CopyAnswer';
import { AboutFound, DeepStart, ModeSwitch } from '../research/DeepMode';
import { ResearchAnswer } from '../research/ResearchAnswer';

export interface ChatPanelProps {
  paper: PaperDocument;
  /** Where the reader is, for questions about "this" */
  player: Reading;
  notebook: PaperNotebook;
  door: ChatDoor;
  /** Kept above the screen, which can close before an answer or a failure comes. It holds those of every paper. */
  sent: Sent[];
  setSent: Dispatch<SetStateAction<Sent[]>>;
  literature: Literature;
  /** Null when the question went into a call, which adds it to the list itself. `foundIn` is a search it is about. */
  onAsk: (question: string, segmentIndex: number, foundIn?: string) => Promise<Exchange | null>;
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
  /** The search of the literature that it is about */
  foundIn?: string;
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

const IDEAS = ['Newer work that builds on this paper', 'Papers that disagree with its claims', 'Reviews of its topic'];

/**
 * Questions about the paper, and searches of the literature. The voice reads on while one is asked and answered. Beside or under the
 * paper's text it holds what was asked about one place. In the play bar it has every question.
 */
export function ChatPanel({ paper, player, notebook, door, sent: allSent, setSent, literature, figureAt, onAsk, onShow, onKeep, onOpenExchange, onOpenSource, onOpenSettings, onNews, onClose }: ChatPanelProps) {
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

  const { research } = literature;
  const [chosenMode, setMode] = useState<AskMode>('here');
  const mode = research.enabled ? chosenMode : 'here';
  const isDeep = mode === 'deep';
  /** Where searches of the sample paper began, which the library doesn't have */
  const [begun, setBegun] = useState<Record<string, AskedTopic>>({});
  const [searchProblem, setSearchProblem] = useState('');
  const [isStarting, setStarting] = useState(false);
  const topicOfRun = (run: Research): AskedTopic | undefined =>
    run.exchange ? topicOf(run.exchange) : (begun[run.id] ?? (run.place && { segmentIndex: run.place.segmentIndex, ...(run.place.quote ? { text: run.place.quote } : {}) }));
  const ownRuns = useMemo(() => research.runs.filter((r) => r.paperId === paper.id || begun[r.id]), [begun, paper.id, research.runs]);
  const isRunHere = (run: Research) => {
    if (!topic) return true;
    const about = topicOfRun(run);
    return Boolean(about) && topicKey(about!) === topicKey(topic);
  };
  const asked = new Set(notebook.exchanges.map((e) => e.id));
  const turns = turnsOf(exchanges, ownRuns.filter((r) => exchanges.some((e) => e.id === r.id) || (!asked.has(r.id) && isRunHere(r))));

  /** The search that the next question is about: the last one, unless the reader said otherwise */
  const [chosenSearch, setChosenSearch] = useState<string | null>();
  const lastTurn = turns.at(-1);
  const aboutSearch = turns.find((t) => countFound(t) > 0 && t.id === (chosenSearch === undefined ? lastTurn?.id : chosenSearch));
  const foundIn = isDeep || quote ? undefined : aboutSearch;

  const isEmpty = !turns.length && !sent.length;

  const latest = useRef({ isHere, isOpen, onNews });
  latest.current = { isHere, isOpen, onNews };
  const openKey = topic && topicKey(topic);
  useEffect(() => {
    setChosenSearch(undefined);
    setSearchProblem('');
  }, [openKey]);

  // A finished search is a question with its answer from then on
  useEffect(() => {
    if (status !== 'ready') return;
    for (const { exchange } of ownRuns) if (exchange && !notebook.exchanges.some((e) => e.id === exchange.id)) addExchange(exchange);
  }, [addExchange, notebook.exchanges, ownRuns, status]);
  /** Which searches are still going on, to notice when one ends */
  const going = useRef(new Set<string>());
  useEffect(() => {
    for (const run of ownRuns) {
      const isGoing = !run.isDone && !research.problems[run.id];
      if (isGoing) going.current.add(run.id);
      else if (going.current.delete(run.id) && !(isOpen && isRunHere(run))) onNews(topicOfRun(run) ?? { segmentIndex: 0 });
    }
  });
  const { finished, dismiss } = research;
  const isFinishedSeen = Boolean(finished && isOpen && ownRuns.some((r) => r.id === finished.id && isRunHere(r)));
  useEffect(() => {
    if (isFinishedSeen) dismiss();
  }, [dismiss, isFinishedSeen]);

  // Inside the tap that opened it, or phones don't bring up the keyboard
  useLayoutEffect(() => {
    // On a phone the keyboard would cover the conversation before it has been seen
    if (isOpen && (quote || window.matchMedia('(pointer: fine)').matches)) input.current?.focus({ preventScroll: true });
  }, [isOpen, openKey, place, quote]);

  // The latest question is at the top of the view, with its answer under it
  useEffect(() => {
    const box = list.current;
    const last = [...(box?.querySelectorAll<HTMLElement>('.exchange') ?? [])].at(-1);
    if (box && last) box.scrollTop = last.offsetTop - box.offsetTop - 8;
  }, [turns.length, isOpen, openKey, sent.length]);
  // What went wrong, and the button to try again, are under the question
  const problems = sent.filter((s) => s.problem).length + Number(removeFailed);
  useEffect(() => {
    const box = list.current;
    if (box && problems) box.scrollTop = box.scrollHeight;
  }, [isOpen, problems]);
  // What a search can do, and the earlier ones, come after the conversation
  useEffect(() => {
    const start = list.current?.querySelector<HTMLElement>('.pb-empty');
    if (isDeep && list.current && start) list.current.scrollTop = start.offsetTop - list.current.offsetTop - 8;
  }, [isDeep]);

  // One that failed while the reader was elsewhere in the app
  useEffect(() => {
    const failed = allSent.find((s) => s.paperId === paper.id && s.problem);
    if (failed && !isOpen) onNews(topicOf(failed));
  }, []);

  const ask = async ({ question, segmentIndex: from, foundIn }: Pick<Sent, 'question' | 'segmentIndex' | 'foundIn'>) => {
    const id = crypto.randomUUID();
    setSent((all) => [...all, { id, paperId: paper.id, question, segmentIndex: from, foundIn }]);
    const tell = () => {
      const { isHere, isOpen, onNews } = latest.current;
      if (!isOpen || !isHere(question, from)) onNews(topicOf({ question, segmentIndex: from }));
    };
    try {
      const answered = await onAsk(question, from, foundIn);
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

  const search = async (question: string) => {
    if (isStarting) return;
    setStarting(true);
    setSearchProblem('');
    const words = topic ? topic.text : quote?.text;
    try {
      const run = await research.start(question, paper.isSample ? {} : { paperId: paper.id, segmentIndex: about, edition: paper.edition, quote: words });
      if (!run.place) setBegun((now) => ({ ...now, [run.id]: { segmentIndex: about, ...(words ? { text: words } : {}) } }));
      setDraft('');
      setAboutIndex(null);
      dropQuote();
      setChosenSearch(undefined);
      // The next question is a quick one again, so that nobody starts a second search by accident
      setMode('here');
    } catch (err) {
      setSearchProblem((err as { status?: number }).status ? (err as Error).message : 'The search could not begin. Check your connection and try again.');
    } finally {
      setStarting(false);
    }
  };

  const send = (typed: string) => {
    const question = typed.trim();
    if (!question) return;
    if (isDeep) return void (literature.canAsk && search(question));
    if (typed === draft) setDraft('');
    setAboutIndex(null);
    dropQuote();
    if (foundIn) setChosenSearch(foundIn.id);
    void ask({ question: withQuote(topic ? topic.text : quote?.text, question), segmentIndex: about, foundIn: foundIn?.id });
  };
  const removeTurn = (sure: string, remove: () => Promise<void>) => {
    if (!window.confirm(sure)) return;
    setRemoveFailed(false);
    remove().catch(() => setRemoveFailed(true));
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
          {isEmpty && !isDeep && (
            <div className="pb-empty">
              {!topic && <p>Ask anything about the paper. The voice keeps reading.</p>}
              {promptsFor(segment).map((prompt) => (
                <button key={prompt} type="button" onClick={() => send(prompt)}>
                  {prompt}
                </button>
              ))}
            </div>
          )}

          {turns.map(({ id, exchange: e, run }) => {
            if (run) {
              const at = topicOfRun(run);
              const question = e?.question ?? withQuote(at?.text, run.question);
              const place = e?.placeLabel ?? run.place?.label;
              return (
                <div key={id} className="exchange">
                  <Question text={question} isAlone={Boolean(topic)} place={place} onShow={at && (() => onShow(String(at.segmentIndex)))} />
                  <ResearchAnswer run={run} exchange={e} literature={literature} isShown={isOpen} onOpenSource={onOpenSource}>
                    {run.isDone && aboutSearch?.id !== id && countFound({ id, run, exchange: e }) > 0 && (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          setMode('here');
                          setChosenSearch(id);
                          input.current?.focus();
                        }}
                      >
                        Ask about these
                      </button>
                    )}
                    {e && <CopyAnswer {...e} />}
                    <RemoveButton
                      label="Delete this search"
                      onClick={() => removeTurn('Delete this search? Papers that you added stay in your library.', () => literature.remove(id))}
                    />
                  </ResearchAnswer>
                </div>
              );
            }
            if (!e) return null;
            return (
              <div key={e.id} className="exchange">
                <Question text={e.question} isAlone={Boolean(topic)} place={e.placeLabel} onShow={e.segmentIndex === undefined ? undefined : () => onShow(String(e.segmentIndex))} />
                <div className="pb-answer">
                  <AnswerText answer={e.answer} sources={e.sources} onOpenSource={onOpenSource} foldSources figureAt={figureAt} />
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
                    <RemoveButton label="Delete this question and its answer" onClick={() => removeTurn('Delete this question and its answer?', () => removeExchange(e))} />
                  </div>
                </div>
              </div>
            );
          })}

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
                    {/\bkey\b|\bSettings\b/i.test(s.problem) && (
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
                  {s.foundIn ? <em>Reading what was found</em> : <span className="sr-only">Thinking about your question</span>}
                </p>
              )}
            </div>
          ))}
          {removeFailed && (
            <p className="pb-problem" role="alert">
              This could not be deleted. Check your connection and try again.
            </p>
          )}
          {isDeep && (
            <DeepStart
              literature={literature}
              from={{ paperId: paper.id }}
              // The archives never hear of the reader's own documents, so "this paper" would mean nothing to them
              ideas={hasPages(paper) && !paper.isSample ? IDEAS : []}
              hint={hasPages(paper) ? undefined : 'This is your own document, so only your question goes to the archives.'}
              shown={turns.map((t) => t.id)}
              onAsk={(idea) => void search(idea)}
            />
          )}
          {searchProblem && (
            <p className="pb-problem" role="alert">
              {searchProblem}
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
          {foundIn && <AboutFound count={countFound(foundIn)} onDrop={() => setChosenSearch(null)} />}
          <textarea
            ref={input}
            rows={1}
            aria-label="Your question"
            placeholder={isDeep ? 'What should it look for?' : foundIn ? 'Ask about what was found' : topic?.text && !isEmpty ? 'Ask more' : quote || topic?.text ? 'Ask about these words' : `Ask about ${inSentence(placeName(segment))}`}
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
          <button type="submit" className="pb-send" disabled={!draft.trim() || (isDeep && (isStarting || !literature.canAsk))} aria-label={isDeep ? 'Start the search' : 'Send question'}>
            <ArrowUp size={19} strokeWidth={2.4} />
          </button>
          {research.enabled && <ModeSwitch here="This paper" mode={mode} onChange={setMode} />}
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
    <section className="pb-chat" data-empty={(isEmpty && !isDeep) || undefined} data-quote={quote ? '' : undefined} aria-label="Chat about this paper" inert={!isOpen} onKeyDown={onKeyDown}>
      <div className="pb-chat-body">
        <button type="button" className="pb-tool pb-chat-close" onClick={onClose} aria-label="Close chat" title="Close chat">
          <ChevronDown size={18} />
        </button>
        {chat}
      </div>
    </section>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="pb-remove" aria-label={label} title="Delete" onClick={onClick}>
      <Trash2 size={14} />
    </button>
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
