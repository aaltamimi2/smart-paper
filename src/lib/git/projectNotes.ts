import type { Exchange, ExchangeSource, PaperDocument, PaperNote } from '../../types/paper';
import { hasPages } from '../paperView.ts';
import { inPaperOrder, placeKey } from '../reader/notes.ts';
import type { NoteConversation, NoteMessage, NotePlace, NoteSource, ProjectNotes } from './notesFolder.ts';

interface SavedCallPlace {
  segmentIndex: number;
  label: string;
  quote: string;
}

/** The parts of a saved voice call that go in the folder. */
export interface SavedCall {
  id: string;
  paperId: string;
  startedAt: number;
  summary: string;
  turns: {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    at: number;
    model?: string;
    place?: SavedCallPlace;
    sources?: ExchangeSource[];
    interrupted?: boolean;
    noteId?: string;
    findingId?: string;
  }[];
  findings: {
    id: string;
    kind: 'literature' | 'analysis';
    request: string;
    status: 'working' | 'done' | 'failed';
    verdict?: string;
    headline: string;
    text: string;
    sources: ExchangeSource[];
    model: string;
    at: number;
    doneAt?: number;
    place?: SavedCallPlace;
  }[];
}

/** A project's saved notes and questions, as GET /api/projects/:id/notebook sends them. */
export interface SavedNotebook {
  id: string;
  name: string;
  updatedAt: number;
  paperIds: string[];
  notes: PaperNote[];
  paperExchanges: Exchange[];
  exchanges: Exchange[];
  calls?: SavedCall[];
}

/** What the paper says about where a passage is. `at` is a passage's number, or the key of a block without one. */
function placeIn(paper: PaperDocument | undefined, at: string | number | undefined): Omit<NotePlace, 'quote'> {
  const number = at === undefined || at === '' ? NaN : Number(at);
  const segment = paper?.segments[number];
  if (!paper || !segment) return {};
  return {
    segment: number,
    section: segment.chapterTitle || undefined,
    page: hasPages(paper) ? segment.pageNumber : undefined,
    label: segment.equationLabel || segment.figureLabel || undefined,
  };
}

const ORIGINS: Record<ExchangeSource['kind'], NoteSource['kind']> = {
  passage: 'passage',
  note: 'note',
  question: 'answer',
  outside: 'outside',
};

/** Turns what the app saved into what the folder is made from. `papers` holds at least the project's own. */
export function projectNotes(saved: SavedNotebook, papers: PaperDocument[]): ProjectNotes {
  const byId = new Map(papers.map((p) => [p.id, p]));
  const own = saved.paperIds.flatMap((id) => byId.get(id) ?? []);

  const source = ({ key, kind, paperId, title, label, at, quote, url, doi }: ExchangeSource): NoteSource => {
    const place = placeIn(byId.get(paperId ?? ''), at);
    return { key, kind: ORIGINS[kind], paperId, title, quote, url, doi, ...place, section: place.section || label || undefined };
  };

  const turns = (exchange: Exchange): NoteMessage[] => {
    const { id, question, answer, model, createdAt, quote = '', segmentIndex, placeLabel, sources } = exchange;
    const place = placeIn(byId.get(exchange.paperId ?? ''), segmentIndex);
    return [
      {
        id: `${id}-question`,
        by: 'reader',
        text: question,
        at: createdAt,
        ...(quote ? { place: { quote, ...place, section: place.section || placeLabel } } : {}),
      },
      { id, by: 'ai', text: answer, at: createdAt, model: model || undefined, sources: sources?.map(source) },
    ];
  };

  /** One conversation for a day's questions, about one paper or across the project */
  const conversations = new Map<string, NoteConversation>();
  for (const exchange of [...saved.paperExchanges, ...saved.exchanges]) {
    const { paperId, createdAt } = exchange;
    const id = `${paperId ?? saved.id}:${new Date(createdAt).toISOString().slice(0, 10)}`;
    const talk = conversations.get(id) ?? {
      id,
      kind: paperId ? 'chat' : 'project',
      paperId,
      startedAt: createdAt,
      messages: [],
    };
    talk.messages.push(...turns(exchange));
    conversations.set(id, talk);
  }

  for (const call of saved.calls ?? []) {
    const placeOf = (place?: SavedCallPlace) => {
      if (!place?.quote) return {};
      const found = placeIn(byId.get(call.paperId), place.segmentIndex);
      return { place: { quote: place.quote, ...found, section: found.section || place.label || undefined } };
    };
    const said = call.turns.map((turn): NoteMessage => ({
      id: turn.id,
      by: turn.role === 'user' ? 'reader' : 'ai',
      text: turn.text,
      at: turn.at,
      model: turn.model,
      label: [
        turn.findingId && `Tells the result of ${turn.findingId}`,
        turn.interrupted && 'Interrupted, so the end was not heard',
        turn.noteId && `Kept as note ${turn.noteId}`,
      ].filter(Boolean).join('. ') || undefined,
      ...placeOf(turn.place),
      sources: turn.sources?.map(source),
    }));
    const found = call.findings.map((finding): NoteMessage => ({
      id: finding.id,
      by: 'ai',
      text: [`**Task:** ${finding.request}`, finding.headline, finding.text].filter(Boolean).join('\n\n'),
      at: finding.doneAt ?? finding.at,
      model: finding.model,
      label: [
        finding.kind === 'literature' ? 'Check against the literature' : 'Analysis',
        { working: 'not finished', done: 'finished', failed: 'failed' }[finding.status],
        finding.verdict && `the AI's verdict is ${finding.verdict}`,
      ].filter(Boolean).join(', '),
      ...placeOf(finding.place),
      sources: finding.sources.map(source),
    }));
    conversations.set(call.id, {
      id: call.id,
      kind: 'call',
      paperId: call.paperId,
      startedAt: call.startedAt,
      summary: call.summary,
      messages: [...said, ...found],
    });
  }

  return {
    id: saved.id,
    name: saved.name,
    papers: own.map(({ id, title, authors, venue, sourceType, sourceRef }) => ({
      id, title, authors, venue, sourceType, sourceRef,
    })),
    marks: own.flatMap((paper) =>
      inPaperOrder(saved.notes.filter((n) => n.paperId === paper.id)).map((n) => ({
        id: n.id,
        paperId: n.paperId,
        place: { quote: n.quote, ...placeIn(paper, placeKey(n.place)) },
        note: n.note,
        by: n.by ?? 'reader',
        via: n.via,
        said: n.said,
        sources: n.sources?.map(source),
        at: n.updatedAt,
      }))
    ),
    conversations: [...conversations.values()],
  };
}
