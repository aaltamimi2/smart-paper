import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Loader2, Plus, Search } from 'lucide-react';
import { MAX_TOPICS } from '../../lib/feed/articles';
import { isSameAuthor, MOST_FOLLOWED, type FollowedAuthor, type FollowedJournal, type FollowedKind } from '../../lib/feed/following';
import { JOURNALS } from '../../lib/feed/journals';
import { postAsReader } from '../../lib/feed/useFeed';
import { useFollowing, useTopics } from '../../lib/feed/useFollowing';
import { plural } from '../../lib/paperView';
import { formatDay } from '../../lib/shelves';
import type { PaperDocument } from '../../types/paper';
import { Prose } from '../Prose';
import { useReading } from './reading';
import { Sheet } from './Sheet';
import { TopicForm } from './TopicForm';
import './follow.css';

const KINDS: [FollowedKind, string][] = [
  ['topic', 'Topics'],
  ['journal', 'Journals'],
  ['author', 'Authors'],
];

interface FollowSheetProps {
  ownerId: string;
  kind: FollowedKind;
  onKind: (kind: FollowedKind) => void;
  onClose: () => void;
}

/** Where the reader picks what fills Following. Every choice counts at once. */
export function FollowSheet({ ownerId, kind, onKind, onClose }: FollowSheetProps) {
  return (
    <Sheet title="Follow" onClose={onClose}>
      <div className="follow">
        <div className="pill-switch" role="group" aria-label="What to follow">
          {KINDS.map(([name, label]) => (
            <button key={name} type="button" aria-pressed={kind === name} onClick={() => onKind(name)}>
              {label}
            </button>
          ))}
        </div>
        {kind === 'topic' && <Topics ownerId={ownerId} />}
        {kind === 'journal' && <Journals ownerId={ownerId} />}
        {kind === 'author' && <Authors ownerId={ownerId} />}
      </div>
    </Sheet>
  );
}

interface FollowRowProps {
  name: string;
  isFollowed: boolean;
  isFull?: boolean;
  onChange: () => void;
  children?: ReactNode;
}

function FollowRow({ name, isFollowed, isFull, onChange, children }: FollowRowProps) {
  return (
    <li className="follow-row">
      <div>
        <strong>{name}</strong>
        {children}
      </div>
      <button type="button" className={`btn btn-sm ${isFollowed ? '' : 'follow-add'}`} aria-pressed={isFollowed} aria-label={`Follow ${name}`} disabled={!isFollowed && isFull} onClick={onChange}>
        {isFollowed ? <Check size={16} /> : <Plus size={16} />}
        {isFollowed ? 'Following' : 'Follow'}
      </button>
    </li>
  );
}

const Full = ({ what }: { what: string }) => (
  <p className="quiet" role="status">
    You follow {MOST_FOLLOWED} {what}, which is as many as fit. Unfollow one to add another.
  </p>
);

/* --------------------------------------------------------------- topics */

function Topics({ ownerId }: { ownerId: string }) {
  const { topics, change } = useTopics(ownerId);
  // One that is taken off stays in the list, so that it can be put back
  const [listed, setListed] = useState(topics);
  const all = [...topics.filter((t) => !listed.includes(t)), ...listed];
  return (
    <>
      <TopicForm topics={topics} onChange={change} />
      <ul className="follow-list">
        {all.map((topic) => {
          const isFollowed = topics.includes(topic);
          return (
            <FollowRow
              key={topic}
              name={topic}
              isFollowed={isFollowed}
              isFull={topics.length >= MAX_TOPICS}
              onChange={() => {
                setListed(all);
                change(isFollowed ? topics.filter((t) => t !== topic) : [...topics, topic]);
              }}
            />
          );
        })}
      </ul>
    </>
  );
}

/* ------------------------------------------------------------- journals */

type Choice = FollowedJournal & { publisher?: string };

const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, ' and ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const GROUPS = JOURNALS.map(({ field, journals }) => ({
  field,
  journals: journals.map(([issn, name, short, publisher]) => ({ issn, name, short, publisher, words: ` ${plain(`${name} ${short} ${short.replace(/\W/g, '')} ${publisher}`)}` })),
}));

/** Those that have every word that was typed, each from its start */
const matching = (typed: string) => {
  const words = plain(typed).split(' ').filter(Boolean);
  return GROUPS.map(({ field, journals }) => ({ field, journals: journals.filter((j) => words.every((w) => j.words.includes(` ${w}`))) })).filter((g) => g.journals.length);
};

function Journals({ ownerId }: { ownerId: string }) {
  const { journals, authors, change } = useFollowing(ownerId);
  const [typed, setTyped] = useState('');
  // The order stays while the sheet is open, or a journal would jump away from under the finger
  const [first] = useState<Choice[]>(journals);
  const { state, ask } = useSearch<{ journals: Choice[] }>('/api/feed/find-journals', 'words');
  const groups = matching(typed);
  const listed = new Set(GROUPS.flatMap((g) => g.journals.map((j) => j.issn)));
  const isFull = journals.length >= MOST_FOLLOWED;
  const row = ({ issn, name, short, publisher }: Choice) => {
    const isFollowed = journals.some((j) => j.issn === issn);
    return (
      <FollowRow
        key={issn}
        name={name}
        isFollowed={isFollowed}
        isFull={isFull}
        onChange={() => change({ authors, journals: isFollowed ? journals.filter((j) => j.issn !== issn) : [...journals, { issn, name, ...(short && { short }) }] })}
      >
        {publisher && <span className="quiet">{publisher}</span>}
      </FollowRow>
    );
  };
  const words = typed.trim();
  const others = state.asked === words && state.found?.journals.filter((j) => !listed.has(j.issn));
  return (
    <>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (words.length > 1) ask(words);
        }}
      >
        <SearchField label="Search journals" value={typed} onChange={setTyped} />
      </form>
      {isFull && <Full what="journals" />}
      {!words && first.length > 0 && (
        <section>
          <h3>You follow</h3>
          <ul className="follow-list">{first.map(row)}</ul>
        </section>
      )}
      {groups.map(({ field, journals: some }) => {
        const rest = words ? some : some.filter((j) => !first.some((f) => f.issn === j.issn));
        return (
          rest.length > 0 && (
            <section key={field}>
              <h3>{field}</h3>
              <ul className="follow-list">{rest.map(row)}</ul>
            </section>
          )
        );
      })}
      {others && (
        <section>
          <h3>Other journals</h3>
          {others.length > 0 ? <ul className="follow-list">{others.map(row)}</ul> : <p className="quiet">No other journal has these words in its name.</p>}
        </section>
      )}
      {words.length > 1 && !others && (
        <SearchState state={state}>
          <button type="button" className="btn" onClick={() => ask(words)}>
            <Search size={18} />
            Look for “{words}” among all journals
          </button>
        </SearchState>
      )}
    </>
  );
}

/* -------------------------------------------------------------- authors */

interface FoundPerson {
  person: FollowedAuthor;
  papers: number;
  latest: { title: string; venue: string; publishedOn: string };
}

const MOST_SUGGESTED = 6;

/** Who wrote several of the papers in the library */
function authorsOf(papers: PaperDocument[], followed: FollowedAuthor[]): string[] {
  const counts = new Map<string, number>();
  for (const { authors } of papers) {
    for (const name of new Set(authors.split(/,| and |;/).map((n) => n.trim()))) {
      if (/^\p{Lu}[\p{L}'’-]+(?: [\p{L}'’.-]+){1,4}$/u.test(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const have = new Set(followed.map((a) => plain(a.name)));
  return [...counts]
    .filter(([name, count]) => count > 1 && !have.has(plain(name)))
    .sort((a, b) => b[1] - a[1])
    .slice(0, MOST_SUGGESTED)
    .map(([name]) => name);
}

function Authors({ ownerId }: { ownerId: string }) {
  const { journals, authors, change } = useFollowing(ownerId);
  const { papers } = useReading();
  const [typed, setTyped] = useState('');
  const [first] = useState(authors);
  const [suggested] = useState(() => authorsOf(papers, authors));
  const { state, ask } = useSearch<{ people: FoundPerson[]; more: boolean }>('/api/feed/find-people', 'typed');
  const isFull = authors.length >= MOST_FOLLOWED;
  const row = (person: FollowedAuthor, key: string, more?: ReactNode) => {
    const isFollowed = authors.some((a) => isSameAuthor(a, person));
    return (
      <FollowRow
        key={key}
        name={person.name}
        isFollowed={isFollowed}
        isFull={isFull}
        onChange={() => change({ journals, authors: isFollowed ? authors.filter((a) => !isSameAuthor(a, person)) : [...authors, person] })}
      >
        {person.place && <span>{person.place}</span>}
        {more}
      </FollowRow>
    );
  };
  const search = (words: string) => {
    setTyped(words);
    ask(words);
  };
  const people = state.found?.people;
  const added = useMemo(() => authors.filter((a) => !first.some((f) => isSameAuthor(f, a))), [authors, first]);
  return (
    <>
      <form
        role="search"
        className="search-row"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (typed.trim().length > 1) ask(typed.trim());
        }}
      >
        <SearchField label="Name, university" value={typed} onChange={setTyped} />
        <button type="submit" className="btn btn-primary" disabled={typed.trim().length < 2}>
          Search
        </button>
      </form>
      {isFull && <Full what="authors" />}
      <SearchState state={state} />
      {people && !state.isBusy && (
        <section>
          <h3>{people.length ? 'Which one do you mean?' : `Nobody found for “${state.asked}”`}</h3>
          <ul className="follow-list">
            {people.map(({ person, papers: count, latest }, i) =>
              row(
                person,
                person.orcid ?? `${person.name} ${i}`,
                <span className="quiet follow-latest">
                  {plural(count, 'recent paper')}, the latest in {latest.venue || 'a journal'}
                  {latest.publishedOn && `, ${formatDay(latest.publishedOn)}`}: <Prose text={latest.title} />
                </span>
              )
            )}
          </ul>
          {(people.length === 0 || state.found?.more) && <p className="quiet">Add a university after a comma, as in “Yang Zhang, Michigan”, or paste an ORCID iD.</p>}
        </section>
      )}
      {!people && suggested.length > 0 && (
        <section>
          <h3>In your library</h3>
          <div className="tag-list">
            {suggested.map((name) => (
              <button key={name} type="button" className="tag" onClick={() => search(name)}>
                {name}
              </button>
            ))}
          </div>
        </section>
      )}
      {(first.length > 0 || (added.length > 0 && !people)) && (
        <section>
          <h3>You follow</h3>
          <ul className="follow-list">{[...(people ? [] : added), ...first].map((a, i) => row(a, `${a.orcid ?? a.name} ${i}`))}</ul>
        </section>
      )}
    </>
  );
}

/* ------------------------------------------------------------ searching */

function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="search-field">
      <Search size={18} />
      <input type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

interface SearchOf<T> {
  asked: string;
  isBusy: boolean;
  hasFailed: boolean;
  found?: T;
}

/** A search on the server, of which only the last one counts */
function useSearch<T>(path: string, field: string): { state: SearchOf<T>; ask: (words: string) => void } {
  const [state, setState] = useState<SearchOf<T>>({ asked: '', isBusy: false, hasFailed: false });
  const ask = (asked: string) => {
    setState({ asked, isBusy: true, hasFailed: false });
    const settle = (more: Partial<SearchOf<T>>) => setState((now) => (now.asked === asked ? { asked, isBusy: false, hasFailed: false, ...more } : now));
    postAsReader(path, { [field]: asked })
      .then((resp) => resp.json() as Promise<T>)
      .then((found) => settle({ found }), () => settle({ hasFailed: true }));
  };
  return { state, ask };
}

function SearchState({ state, children }: { state: SearchOf<unknown>; children?: ReactNode }) {
  if (state.isBusy) {
    return (
      <p className="quiet feed-status" role="status">
        <Loader2 size={18} className="spin" /> Looking for “{state.asked}”…
      </p>
    );
  }
  return (
    <>
      {state.hasFailed && (
        <p className="field-problem" role="alert">
          The search did not get an answer. Try again in a moment.
        </p>
      )}
      {children}
    </>
  );
}
