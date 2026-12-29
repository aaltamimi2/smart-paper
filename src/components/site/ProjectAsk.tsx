import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Trash2 } from 'lucide-react';
import type { Exchange, ExchangeSource, PaperDocument, Project } from '../../types/paper';
import type { Research } from '../../types/research';
import { isOwnDocument } from '../../lib/paperView';
import { describeFailure } from '../../lib/noSignal';
import { countFound, searchMeant, sureToRemove, turnsOf, type AskMode, type Literature } from '../../lib/research/literature';
import { deleteExchange } from '../../lib/useNotebook';
import { askProject, type ProjectNotebook } from '../../lib/useProjects';
import { AgentNoteStatus } from '../AgentNoteStatus';
import { AnswerText } from '../AnswerText';
import { AskField } from '../AskField';
import { CopyAnswer } from '../CopyAnswer';
import { AboutFound, DeepStart, ModeSwitch } from '../research/DeepMode';
import { ResearchAnswer } from '../research/ResearchAnswer';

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
  notebook: ProjectNotebook;
  setup: AskSetup;
  literature: Literature;
  mode: AskMode;
  onChangeMode: (mode: AskMode) => void;
  /** Goes up when the reader is sent to the field from elsewhere on the page */
  sent: number;
  onOpenSource: (source: ExchangeSource) => void;
  /** The conversation, which scrolls by itself on a wide screen */
  list: RefObject<HTMLDivElement | null>;
  /** The reader comes back to an answer, which the page puts in view itself */
  isBack: boolean;
  /** On a phone, whether its tab is the open one */
  isShown: boolean;
}

const lastOf = (list: HTMLElement | null) => [...(list?.querySelectorAll<HTMLElement>('.exchange') ?? [])].at(-1);

const PROMPTS = [
  'What do these papers agree and disagree on?',
  'How do their methods differ?',
  'Sum up my notes and what they point to.',
];

const IDEAS = ['Newer work that builds on these papers', 'Papers that disagree with their claims', 'What is missing from this project?'];

/** The conversation about a whole project, with searches of the literature for it. */
export function ProjectAsk({ project, papers, notebook, setup, literature, mode, onChangeMode, sent, onOpenSource, list, isBack, isShown }: ProjectAskProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const { status, exchanges, notes, changeExchanges, addNote } = notebook;
  const { research } = literature;
  const runs = useMemo(() => research.runs.filter((r) => r.projectId === project.id), [project.id, research.runs]);
  const turns = turnsOf(exchanges, runs);
  /** The search that the next question is about: the last one, unless the reader said otherwise */
  const [chosenSearch, setChosenSearch] = useState<string | null>();
  const aboutSearch = searchMeant(turns, chosenSearch);
  /** Nothing is there to ask about yet, but papers can be found for it */
  const isBare = papers.length === 0 && !aboutSearch && research.enabled;
  const isDeep = mode === 'deep' || isBare;
  const foundIn = isDeep ? undefined : aboutSearch;
  const field = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (sent) field.current?.focus();
  }, [sent]);

  // A finished search is a question with its answer from then on
  useEffect(() => {
    if (status !== 'ready') return;
    const fresh = runs.flatMap((r) => (r.exchange && !exchanges.some((e) => e.id === r.id) ? r.exchange : []));
    if (fresh.length) changeExchanges((now) => [...now, ...fresh.filter((e) => !now.some((n) => n.id === e.id))]);
  }, [changeExchanges, exchanges, runs, status]);
  const { finished, dismiss } = research;
  useEffect(() => {
    // On a phone the chat may be behind another tab
    const isSeen = isShown || window.matchMedia('(min-width: 1081px)').matches;
    if (isSeen && finished?.projectId === project.id) dismiss();
  }, [dismiss, finished, isShown, project.id]);

  // The latest question is in view when the page opens and when an answer arrives.
  // On a phone the whole page scrolls instead, and only follows a question that was just asked.
  const wasAsking = useRef(false);
  const count = turns.length;
  const seen = useRef(0);
  useEffect(() => {
    const box = list.current;
    const last = lastOf(box);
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
    if (!wasShown.current) lastOf(list.current)?.scrollIntoView({ block: 'start' });
    wasShown.current = true;
  }, [count, isShown, list]);

  const [isStarting, setStarting] = useState(false);
  const search = async (typed: string) => {
    const q = typed.trim();
    if (!q || isStarting) return;
    setStarting(true);
    setProblem('');
    try {
      await research.start(q, { projectId: project.id });
      setQuestion('');
      setChosenSearch(undefined);
      // The next question is a quick one again, so that nobody starts a second search by accident
      onChangeMode('here');
    } catch (err) {
      setProblem((err as { status?: number }).status ? (err as Error).message : 'The search could not begin. Check your connection and try again.');
    } finally {
      setStarting(false);
    }
  };

  const ask = async (typed: string) => {
    const q = typed.trim();
    if (!q || asking) return;
    if (foundIn) setChosenSearch(foundIn.id);
    setQuestion('');
    setProblem('');
    setAsking(q);
    try {
      const { exchange, note } = await askProject(project.id, q, setup.provider, setup.keys, foundIn?.id);
      changeExchanges((now) => (now.some((e) => e.id === exchange.id) ? now : [...now, exchange]));
      if (note) addNote(note);
    } catch (err) {
      setQuestion((now) => now || q);
      setProblem(describeFailure(err, 'Your question could not be sent. Check your connection.'));
    } finally {
      setAsking(null);
    }
  };

  const removeSearch = async (run: Research) => {
    if (!window.confirm(sureToRemove(run))) return;
    const { id } = run;
    try {
      await literature.remove(id);
      changeExchanges((now) => now.filter((e) => e.id !== id));
    } catch {
      setProblem('This could not be deleted. Check your connection and try again.');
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

  const canAsk = papers.length > 0 || isDeep || Boolean(foundIn);

  return (
    <section className="project-ask card" aria-label="Ask across the project">
      <h2>Ask across the project</h2>
      {turns.length === 0 && !asking && !isDeep && (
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
      {(turns.length > 0 || asking || isDeep) && (
        <div className="ask-list" ref={list}>
          {turns.map(({ id, exchange: e, run }) => {
            if (run) {
              return (
                <article key={id} className="exchange">
                  <div className="ask-question">
                    <h3>{run.question}</h3>
                    <button type="button" className="exchange-remove" aria-label={run.isDone ? 'Delete this search' : 'Stop this search'} onClick={() => void removeSearch(run)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <ResearchAnswer run={run} exchange={e} literature={literature} isShown onOpenSource={onOpenSource}>
                    {run.isDone && aboutSearch?.id !== id && countFound({ id, run, exchange: e }) > 0 && (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          onChangeMode('here');
                          setChosenSearch(id);
                          field.current?.focus();
                        }}
                      >
                        Ask about these
                      </button>
                    )}
                    {e && <CopyAnswer {...e} papers={papers} />}
                  </ResearchAnswer>
                </article>
              );
            }
            if (!e) return null;
            return (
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
            );
          })}
          {asking && (
            <article className="exchange">
              <h3>{asking}</h3>
              <p className="quiet" role="status">
                Reading {foundIn ? 'what was found' : papers.length === 1 ? 'your paper' : `your ${papers.length} papers`}…
              </p>
            </article>
          )}
          {isDeep && (
            <DeepStart
              literature={literature}
              from={{ projectId: project.id }}
              // Without a paper that others know there is nothing that "these" could mean
              ideas={papers.some((p) => !isOwnDocument(p)) ? IDEAS : []}
              hint={isBare ? 'What you add goes into this project, and then you can ask about it.' : undefined}
              shown={turns.map((t) => t.id)}
              isFirst={turns.length === 0}
              onAsk={(idea) => void search(idea)}
            />
          )}
        </div>
      )}
      {problem && (
        <p className="qa-problem" role="alert">
          {problem}
        </p>
      )}
      {setup.isReady ? (
        <AskField
          field={field}
          label={isDeep ? 'What to look for' : 'Ask about these papers'}
          placeholder={isDeep ? 'What should it look for?' : foundIn ? 'Ask about what was found' : papers.length ? 'Ask about these papers' : 'Add papers to ask about them'}
          maxLength={isDeep ? 1000 : 4000}
          disabled={!canAsk}
          value={question}
          onChange={setQuestion}
          onSend={() => void (isDeep ? search : ask)(question)}
          canSend={canAsk && Boolean(question.trim()) && !(isDeep ? isStarting : asking !== null)}
          sendLabel={isDeep ? 'Start the search' : 'Ask'}
          mode={research.enabled && !isBare && <ModeSwitch here="These papers" isFound={Boolean(aboutSearch)} mode={mode} onChange={onChangeMode} />}
        >
          {foundIn && <AboutFound count={countFound(foundIn)} onDrop={() => setChosenSearch(null)} />}
        </AskField>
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
