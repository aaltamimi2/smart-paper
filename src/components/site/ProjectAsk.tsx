import { useEffect, useRef, useState, type RefObject } from 'react';
import { Send, Trash2 } from 'lucide-react';
import type { Exchange, ExchangeSource, PaperDocument, Project } from '../../types/paper';
import { describeFailure } from '../../lib/noSignal';
import { deleteExchange } from '../../lib/useNotebook';
import { askProject, type useProjectNotebook } from '../../lib/useProjects';
import { AgentNoteStatus } from '../AgentNoteStatus';
import { AnswerText } from '../AnswerText';
import { CopyAnswer } from '../CopyAnswer';

export interface AskSetup {
  provider: string;
  /** Headers with the reader's own keys */
  keys: Record<string, string>;
  /** Whether there is a key to ask with */
  isReady: boolean;
  onOpenSettings: () => void;
}

interface ProjectAskProps {
  project: Project;
  papers: PaperDocument[];
  notebook: ReturnType<typeof useProjectNotebook>;
  setup: AskSetup;
  onOpenSource: (source: ExchangeSource) => void;
  /** The conversation, which scrolls by itself on a wide screen */
  list: RefObject<HTMLDivElement | null>;
  /** The reader comes back to an answer, which the page puts in view itself */
  isBack: boolean;
  /** On a phone, whether its tab is the open one */
  isShown: boolean;
}

const PROMPTS = [
  'What do these papers agree and disagree on?',
  'How do their methods differ?',
  'Sum up my notes and what they point to.',
];

/** The conversation about a whole project. */
export function ProjectAsk({ project, papers, notebook, setup, onOpenSource, list, isBack, isShown }: ProjectAskProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const { exchanges, notes, changeExchanges, addNote } = notebook;

  // The latest question is in view when the page opens and when an answer arrives.
  // On a phone the whole page scrolls instead, and only follows a question that was just asked.
  const wasAsking = useRef(false);
  const count = exchanges.length;
  const seen = useRef(0);
  useEffect(() => {
    const box = list.current;
    const last = box?.lastElementChild as HTMLElement | null | undefined;
    const wasJustAsked = asking !== null || wasAsking.current;
    const isNew = count > seen.current && !(seen.current === 0 && isBack);
    seen.current = count;
    wasAsking.current = asking !== null;
    if (!box || !last || !(isNew || wasJustAsked)) return;
    box.scrollTop = last.offsetTop - box.offsetTop;
    if (wasJustAsked) last.scrollIntoView({ block: 'nearest' });
  }, [asking, count, isBack, list]);

  // On a phone the page opens at the newest question too, with the field right below it
  const wasShown = useRef(isBack);
  useEffect(() => {
    if (!isShown || count === 0) return;
    if (!wasShown.current) list.current?.lastElementChild?.scrollIntoView({ block: 'start' });
    wasShown.current = true;
  }, [count, isShown, list]);

  const ask = async (typed: string) => {
    const q = typed.trim();
    if (!q || asking) return;
    setQuestion('');
    setProblem('');
    setAsking(q);
    try {
      const { exchange, note } = await askProject(project.id, q, setup.provider, setup.keys);
      changeExchanges((now) => (now.some((e) => e.id === exchange.id) ? now : [...now, exchange]));
      if (note) addNote(note);
    } catch (err) {
      setQuestion((now) => now || q);
      setProblem(describeFailure(err, 'Your question could not be sent. Check your connection.'));
    } finally {
      setAsking(null);
    }
  };

  const remove = async (exchange: Exchange) => {
    if (!window.confirm('Delete this question and its answer?')) return;
    try {
      await deleteExchange(exchange.id);
      changeExchanges((now) => now.filter((e) => e.id !== exchange.id));
    } catch {
      setProblem('This could not be deleted. Check your connection and try again.');
    }
  };

  return (
    <section className="project-ask card" aria-label="Ask across the project">
      <h2>Ask across the project</h2>
      {exchanges.length === 0 && !asking && (
        <div className="ask-start">
          <p className="quiet">
            Answers draw on the papers, your highlights and notes, and your chats and calls about them, and link to where they
            come from.
          </p>
          {setup.isReady &&
            papers.length > 0 &&
            PROMPTS.map((prompt) => (
              <button key={prompt} type="button" className="ask-prompt" onClick={() => void ask(prompt)}>
                {prompt}
              </button>
            ))}
        </div>
      )}
      {(exchanges.length > 0 || asking) && (
        <div className="ask-list" ref={list}>
          {exchanges.map((e) => (
            <article key={e.id} className="exchange">
              <div className="ask-question">
                <h3>{e.question}</h3>
                <button
                  type="button"
                  className="exchange-remove"
                  aria-label="Delete this question and its answer"
                  onClick={() => void remove(e)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <AnswerText answer={e.answer} sources={e.sources} onOpenSource={onOpenSource} foldSources />
              <AgentNoteStatus note={notes.find((n) => n.exchangeId === e.id)} onOpenSource={onOpenSource} />
              <CopyAnswer {...e} papers={papers} />
            </article>
          ))}
          {asking && (
            <article className="exchange">
              <h3>{asking}</h3>
              <p className="quiet" role="status">
                Reading {papers.length === 1 ? 'your paper' : `your ${papers.length} papers`}…
              </p>
            </article>
          )}
        </div>
      )}
      {problem && (
        <p className="qa-problem" role="alert">
          {problem}
        </p>
      )}
      {setup.isReady ? (
        <form
          className="link-field"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <input
            type="text"
            placeholder={papers.length ? 'Ask about these papers' : 'Add papers to ask about them'}
            aria-label="Ask about these papers"
            maxLength={4000}
            disabled={papers.length === 0}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button
            type="submit"
            className="round-btn round-accent"
            disabled={asking !== null || !question.trim() || papers.length === 0}
            aria-label="Ask"
          >
            <Send size={18} />
          </button>
        </form>
      ) : (
        <div className="ask-key">
          <p>Asking needs a key for a language model. Your notes and papers work without one.</p>
          <button type="button" className="btn btn-primary" onClick={setup.onOpenSettings}>
            Add a key in Settings
          </button>
        </div>
      )}
    </section>
  );
}
