import type { Exchange, ExchangeSource, PaperDocument, PaperNote } from '../../types/paper';
import { hasPages } from '../paperView.ts';
import { inPaperOrder, placeKey } from '../reader/notes.ts';
import type { NoteConversation, NoteMessage, NotePlace, NoteSource, ProjectNotes } from './notesFolder.ts';

/** A project's saved notes and questions, as GET /api/projects/:id/notebook sends them. */
export interface SavedNotebook {
  id: string;
  name: string;
  updatedAt: number;
  paperIds: string[];
  notes: PaperNote[];
  paperExchanges: Exchange[];
  exchanges: Exchange[];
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
        at: n.updatedAt,
      }))
    ),
    conversations: [...conversations.values()],
  };
}
