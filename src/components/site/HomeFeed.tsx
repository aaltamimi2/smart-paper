import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Plus, Search } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { addTopics, mergeFollowed, newestFirst, rankForYou, type Article, type FeedArticle, type FoundFor } from '../../lib/feed/articles';
import { authorKey, journalKey, kindOf, topicKey, type FollowedKind } from '../../lib/feed/following';
import { useFeed } from '../../lib/feed/useFeed';
import { useLibraryFinds } from '../../lib/recommend/useRecommendations';
import { useFollowing, useTopics } from '../../lib/feed/useFollowing';
import type { Steps } from '../../lib/steps';
import { useInSteps } from '../../lib/useInSteps';
import { FollowSheet, JournalsTab } from '../../parts';
import { ArticleCard } from './ArticleCard';
import { ChallengeBar } from './Challenge';
import { useReading } from './reading';
import { TopicForm } from './TopicForm';
import { useColumns } from './useColumns';

type Tab = 'forYou' | 'following' | 'journals';
const TABS: [Tab, string][] = [
  ['forYou', 'For you'],
  ['following', 'Following'],
  ['journals', 'Journals'],
];

const PAGE = 12;
/** How far down the list For you looks for an article with a figure to open with */
const LEAD_AMONG = 6;
const NO_KEYS: string[] = [];
const HOT = 'hot';
const NONE: FoundFor[] = [];

/** Coming back from a paper opens the same tab again */
let lastTab: Tab = 'forYou';

/** New articles from journals and archives: the hottest ones, those from what the reader follows, and journal by journal. */
export function HomeFeed({ ownerId }: { ownerId: string }) {
  const [tab, setTab] = useState<Tab>(lastTab);
  const { papers } = useReading();
  // Articles are chosen for the library as it was when the page opened. Otherwise each one added would
  // reorder the list under the reader's finger.
  const [library, setLibrary] = useState(papers);
  if (library.length === 0 && papers.length > 0) setLibrary(papers);
  const choose = (next: Tab) => {
    lastTab = next;
    setTab(next);
  };

  return (
    <section className="feed" aria-label="New articles">
      <div className="feed-head">
        <div className="pill-switch feed-tabs">
          {TABS.map(([name, label]) => (
            <button key={name} type="button" aria-pressed={tab === name} onClick={() => choose(name)}>
              {label}
            </button>
          ))}
        </div>
        <ChallengeBar />
      </div>
      {tab === 'forYou' && <ForYou library={library} ownerId={ownerId} />}
      {tab === 'following' && <Following library={library} ownerId={ownerId} />}
      {tab === 'journals' && <JournalsTab ownerId={ownerId} />}
    </section>
  );
}

/** Whether there is a figure to show large */
const canLead = (a: FeedArticle) => Boolean(a.figure) || a.source === 'arxiv';

/** What For you is chosen from */
interface Sources {
  hot?: Article[];
  /** Found for the library */
  finds?: Article[];
  followed: FoundFor[];
}

const isSame = (a: Sources, b: Sources) =>
  a.hot === b.hot && a.finds === b.finds && a.followed.length === b.followed.length && a.followed.every((f, i) => f.key === b.followed[i].key && f.articles === b.followed[i].articles);

/** The first one has a figure, if there is one near the top. */
function* chooseForYou({ hot, finds, followed }: Sources, library: PaperDocument[]): Steps<FeedArticle[] | undefined> {
  if (!hot && !finds?.length) return undefined;
  const ranked = yield* rankForYou([...(hot ?? []), ...(finds ?? [])], library, Date.now(), followed);
  const lead = ranked.slice(0, LEAD_AMONG).find(canLead);
  return lead ? [lead, ...ranked.filter((a) => a !== lead)] : ranked;
}

/** The list that was last shown, and what it was chosen from */
let lastList: { sources: Sources; articles?: FeedArticle[] } = { sources: { followed: NONE } };

/** What arrives after the first articles doesn't change the list under a reader who has scrolled into it. */
function useWhileAtTop<T>(arrived: T): T {
  const [shown, setShown] = useState(arrived);
  useEffect(() => {
    if (window.scrollY < 200) setShown(arrived);
  }, [arrived]);
  return shown;
}

function ForYou({ library, ownerId }: { library: PaperDocument[]; ownerId: string }) {
  const { journals, authors } = useFollowing(ownerId);
  const keys = useMemo(() => [HOT, ...authors.map(authorKey), ...journals.map(journalKey)], [authors, journals]);
  const { found, failed, retry } = useFeed(keys);
  const hot = found.find((f) => f.key === HOT)?.articles;
  const others = useMemo(() => found.filter((f) => f.key !== HOT), [found]);
  const followed = useWhileAtTop(others);
  const arrived = useWhileAtTop(useLibraryFinds(library, library.length > 0).found?.papers);
  const finds = library.length > 0 ? arrived : undefined;
  const sources = useMemo(() => ({ hot, finds, followed }), [finds, followed, hot]);
  const chosen = useInSteps(() => chooseForYou(sources, library), [sources, library]);
  // Choosing for a very large library takes a moment. Back on the page, the last list shows until then, and it
  // stays when the reader has scrolled into it.
  const [before] = useState(() => (chosen ? { sources } : lastList));
  const stays = useRef<boolean | null>(null);
  if (chosen && stays.current === null) stays.current = window.scrollY >= 200;
  const articles = before.articles && isSame(before.sources, sources) && (!chosen || stays.current) ? before.articles : chosen;
  useEffect(() => {
    if (articles) lastList = { sources, articles };
  }, [articles, sources]);
  const hasFailed = failed.includes(HOT);
  return (
    <>
      {hasFailed && <LoadFailed onRetry={retry} />}
      {!hasFailed && !articles && <Waiting />}
      {articles && <ArticleList articles={articles} />}
    </>
  );
}

/** Something that is followed, as the tag that shows only its articles */
interface Followed {
  key: string;
  tag: string;
  /** What the line above its articles says */
  about: string;
  unfollow: () => void;
}

const EMPTY: Record<FollowedKind, string> = {
  topic: 'Nothing new here in the last three months. Fewer or broader words find more.',
  journal: 'Nothing new in this journal in the last month.',
  author: 'Nothing new by this author in the last year.',
};

function useFollowed(ownerId: string) {
  const { topics, change: changeTopics, onlyHere: topicsHere } = useTopics(ownerId);
  const { journals, authors, change: changeSources, onlyHere: sourcesHere } = useFollowing(ownerId);
  const followed = useMemo(
    (): Followed[] => [
      ...topics.map((topic) => ({ key: topicKey(topic), tag: topic, about: 'Latest articles on this topic.', unfollow: () => changeTopics(topics.filter((t) => t !== topic)) })),
      ...authors.map((author) => ({
        key: authorKey(author),
        tag: author.name,
        about: [`Latest work of ${author.name}`, author.place].filter(Boolean).join(', '),
        unfollow: () => changeSources({ journals, authors: authors.filter((a) => a !== author) }),
      })),
      ...journals.map((journal) => ({
        key: journalKey(journal),
        tag: journal.short ?? journal.name,
        about: `Latest articles in ${journal.name}.`,
        unfollow: () => changeSources({ journals: journals.filter((j) => j !== journal), authors }),
      })),
    ],
    [authors, changeSources, changeTopics, journals, topics]
  );
  return { followed, topics, changeTopics, onlyHere: topicsHere || sourcesHere };
}

function Following({ library, ownerId }: { library: PaperDocument[]; ownerId: string }) {
  const { followed, topics, changeTopics, onlyHere } = useFollowed(ownerId);
  const [only, setOnly] = useState<string | null>(null);
  const [adding, setAdding] = useState<FollowedKind | null>(null);
  const chosen = followed.find((f) => f.key === only);

  const keys = useMemo(() => (followed.length ? followed.map((f) => f.key) : NO_KEYS), [followed]);
  const { found, loading, searching, failed, retry, refresh } = useFeed(keys);
  const articles = useMemo(() => mergeFollowed(found, library), [found, library]);
  const isMeant = (key: string) => !chosen || key === chosen.key;
  const shown = chosen ? newestFirst(articles.filter((a) => a.from.includes(chosen.key))) : articles;
  const searchedAs = found.find((f) => f.key === chosen?.key)?.searchedAs;
  const sheet = adding && <FollowSheet ownerId={ownerId} kind={adding} onKind={setAdding} onClose={() => setAdding(null)} />;
  const choose = (key: string | null) => {
    setOnly(key);
    refresh();
  };

  if (followed.length === 0) {
    return (
      <div className="card follow-first">
        <h2>Follow what you work on</h2>
        <p className="quiet">New articles on a topic, in a journal or by an author appear here.</p>
        <TopicForm topics={topics} onChange={changeTopics} />
        <div className="follow-kinds">
          <button type="button" className="btn" onClick={() => setAdding('journal')}>
            Choose journals
          </button>
          <button type="button" className="btn" onClick={() => setAdding('author')}>
            Find authors
          </button>
        </div>
        {sheet}
      </div>
    );
  }
  return (
    <>
      <div className="tag-list" role="group" aria-label="What you follow">
        <button type="button" className="tag" aria-pressed={!chosen} onClick={() => choose(null)}>
          All
        </button>
        {followed.map(({ key, tag }) => (
          <button key={key} type="button" className="tag" aria-pressed={key === chosen?.key} onClick={() => choose(key)}>
            {tag}
          </button>
        ))}
        <button
          type="button"
          className="tag tag-add"
          aria-haspopup="dialog"
          aria-label="Follow more"
          // Someone with topics alone may not know of the other two
          onClick={() => setAdding(followed.every((f) => kindOf(f.key) === 'topic') ? 'journal' : 'topic')}
        >
          <Plus size={16} />
          <span className="only-wide">Follow more</span>
        </button>
      </div>
      {sheet}
      {onlyHere && <p className="quiet">What you follow could not be saved to your account, so it is on this device only.</p>}
      {chosen && (
        <div className="topic-line">
          <p className="quiet">{searchedAs && searchedAs.toLowerCase() !== chosen.tag.toLowerCase() ? `Searched as “${searchedAs}”.` : chosen.about}</p>
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              chosen.unfollow();
              setOnly(null);
            }}
          >
            Unfollow
          </button>
        </div>
      )}
      <TopicArticles
        key={chosen?.key ?? ''}
        articles={shown}
        isLoading={loading.some(isMeant)}
        isSearching={searching.some(isMeant)}
        missed={missedBy(found.filter((f) => isMeant(f.key)))}
        hasFailed={failed.some(isMeant)}
        whenEmpty={chosen ? EMPTY[kindOf(chosen.key)] : 'Nothing new here so far.'}
        onRetry={retry}
      />
    </>
  );
}

/** The archives that did not answer for one of them */
const missedBy = (found: { missed?: string[] }[]) => [...new Set(found.flatMap((f) => f.missed ?? []))];

interface TopicArticlesProps {
  articles: FeedArticle[];
  isLoading: boolean;
  isSearching: boolean;
  missed: string[];
  hasFailed: boolean;
  whenEmpty: string;
  onRetry: () => void;
}

/** The articles from what is followed, and how far the search for them is */
function TopicArticles({ articles, isLoading, isSearching, missed, hasFailed, whenEmpty, onRetry }: TopicArticlesProps) {
  const isEmpty = articles.length === 0;
  const isOver = !isLoading && !hasFailed && !isSearching;
  const silent = `${missed.join(' and ')} did not answer`;
  return (
    <>
      {isLoading && !isEmpty && (
        <p className="quiet feed-status" role="status">
          <Loader2 size={18} className="spin" /> Looking for more…
        </p>
      )}
      {isLoading && isEmpty && <Waiting />}
      {hasFailed && <LoadFailed onRetry={onRetry} />}
      {!isLoading && !hasFailed && isSearching && isEmpty && (
        <p className="quiet feed-status" role="status">
          <Loader2 size={18} className="spin" /> Still searching. Nothing so far, and the slower archives have yet to answer.
        </p>
      )}
      {isOver && missed.length > 0 && !isEmpty && <p className="quiet feed-status">{silent}, so some articles may be missing.</p>}
      {isOver && missed.length > 0 && isEmpty && (
        <div className="notice" role="status">
          <span>Nothing found so far, but {silent}.</span>
          <button type="button" className="btn btn-sm" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
      {isOver && missed.length === 0 && isEmpty && (
        <p className="empty-line quiet">{whenEmpty}</p>
      )}
      {!isEmpty && <ArticleList articles={articles} />}
    </>
  );
}

interface TopicSearchProps {
  /** What is in the search field */
  words: string;
  /** The words that new articles are being looked for with */
  asked: string | null;
  onAsk: () => void;
  ownerId: string;
}

/** What to do with a search that the library can't answer: look for new articles, or follow the topic. */
export function TopicSearch({ words, asked, onAsk, ownerId }: TopicSearchProps) {
  const { topics, change } = useTopics(ownerId);
  const [topic] = addTopics([], words) ?? [];
  // A link or a DOI is no topic either
  if (!topic) return /\w\/\w/.test(words) ? null : <p className="quiet topic-search">To add a paper or an article, paste its link above.</p>;
  const next = addTopics(topics, topic);
  const isFollowed = next?.length === topics.length;
  return (
    <section className="feed topic-search" aria-label="New articles on this topic">
      <div className="topic-offer">
        {asked !== words && (
          <button type="button" className="btn btn-primary" onClick={onAsk}>
            <Search size={18} />
            Find new articles on “{topic}”
          </button>
        )}
        {asked === words && <h2>New articles on “{topic}”</h2>}
        {isFollowed ? (
          <p className="quiet">You follow this topic. New articles on it are under Following.</p>
        ) : (
          next && (
            <button type="button" className="btn" onClick={() => change(next)}>
              <Plus size={18} />
              Follow this topic
            </button>
          )
        )}
      </div>
      {asked === words && <TopicFound key={topic} topic={topic} />}
    </section>
  );
}

function TopicFound({ topic }: { topic: string }) {
  const { papers } = useReading();
  const [library] = useState(papers);
  const keys = useMemo(() => [topicKey(topic)], [topic]);
  const { found, loading, searching, failed, retry } = useFeed(keys);
  const articles = useMemo(() => mergeFollowed(found, library), [found, library]);
  return (
    <TopicArticles
      articles={articles}
      isLoading={loading.length > 0}
      isSearching={searching.length > 0}
      missed={missedBy(found)}
      hasFailed={failed.length > 0}
      whenEmpty={EMPTY.topic}
      onRetry={retry}
    />
  );
}

function ArticleList({ articles }: { articles: FeedArticle[] }) {
  const [count, setCount] = useState(PAGE);
  const list = useRef<HTMLUListElement | null>(null);
  const shown = articles.slice(0, count);
  useColumns(list, shown.map((a) => a.ref).join(' '));
  return (
    <>
      <ul className="articles" ref={list}>
        {shown.map((article, i) => (
          <li key={article.ref} className={i === 0 && canLead(article) ? 'is-lead' : undefined}>
            <ArticleCard article={article} />
          </li>
        ))}
      </ul>
      {articles.length > count && (
        <button type="button" className="btn btn-lg" onClick={() => setCount(count + PAGE)}>
          Show more
        </button>
      )}
    </>
  );
}

function Waiting() {
  return (
    <>
      <p className="quiet feed-status" role="status">
        <Loader2 size={18} className="spin" /> Collecting new articles from journals and archives. This can take ten seconds.
      </p>
      <div className="articles" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card article skeleton">
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
        ))}
      </div>
    </>
  );
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="notice" role="status">
      <span>Some new articles could not be loaded.</span>
      <button type="button" className="btn btn-sm" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
