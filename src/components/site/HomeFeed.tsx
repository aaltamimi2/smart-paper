import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Loader2, Plus, Search, X } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { addTopics, MAX_TOPICS, mergeTopics, rankForYou, type Article, type FeedArticle } from '../../lib/feed/articles';
import { useFeed } from '../../lib/feed/useFeed';
import { useLibraryFinds } from '../../lib/recommend/useRecommendations';
import { useTopics, type FollowedTopics } from '../../lib/feed/useTopics';
import type { Steps } from '../../lib/steps';
import { useInSteps } from '../../lib/useInSteps';
import { ArticleCard } from './ArticleCard';
import { ChallengeBar } from './Challenge';
import { useReading } from './reading';
import { useColumns } from './useColumns';

type Tab = 'forYou' | 'following';

const PAGE = 12;
/** How far down the list For you looks for an article with a figure to open with */
const LEAD_AMONG = 6;
const NO_KEYS: string[] = [];
const HOT = ['hot'];

/** Coming back from a paper opens the same tab again */
let lastTab: Tab = 'forYou';

/** New articles from journals and archives: the hottest ones, and those on the topics the reader follows. */
export function HomeFeed({ ownerId, onAdd }: { ownerId: string; onAdd: () => void }) {
  const [tab, setTab] = useState<Tab>(lastTab);
  const { papers } = useReading();
  // Articles are chosen for the library as it was when the page opened. Otherwise each one added would
  // reorder the list under the reader's finger.
  const [library, setLibrary] = useState(papers);
  if (library.length === 0 && papers.length > 0) setLibrary(papers);
  const followed = useTopics(ownerId);
  const choose = (next: Tab) => {
    lastTab = next;
    setTab(next);
  };

  return (
    <section className="feed" aria-label="New articles">
      <div className="feed-head">
        <div className="pill-switch feed-tabs">
          <button type="button" aria-pressed={tab === 'forYou'} onClick={() => choose('forYou')}>
            For you
          </button>
          <button type="button" aria-pressed={tab === 'following'} onClick={() => choose('following')}>
            Following
          </button>
        </div>
        <ChallengeBar />
      </div>
      {tab === 'forYou' ? (
        <ForYou library={library} onAdd={onAdd} />
      ) : (
        <Following library={library} followed={followed} onAdd={onAdd} />
      )}
    </section>
  );
}

/** Whether there is a figure to show large */
const canLead = (a: FeedArticle) => Boolean(a.figure) || a.source === 'arxiv';

/** The first one has a figure, if there is one near the top. */
function* chooseForYou(from: Article[] | undefined, library: PaperDocument[]): Steps<FeedArticle[] | undefined> {
  if (!from) return undefined;
  const ranked = yield* rankForYou(from, library);
  const lead = ranked.slice(0, LEAD_AMONG).find(canLead);
  return lead ? [lead, ...ranked.filter((a) => a !== lead)] : ranked;
}

/** The list that was last shown, and what it was chosen from */
let lastList: { hot?: Article[]; finds?: Article[]; articles?: FeedArticle[] } = {};

/** What was found for the library. It doesn't change under a reader who has scrolled into the list. */
function useFinds(library: PaperDocument[]): Article[] | undefined {
  const arrived = useLibraryFinds(library, library.length > 0).found?.papers;
  const [finds, setFinds] = useState(arrived);
  useEffect(() => {
    if (window.scrollY < 200) setFinds(arrived);
  }, [arrived]);
  return library.length > 0 ? finds : undefined;
}

function ForYou({ library, onAdd }: { library: PaperDocument[]; onAdd: () => void }) {
  const { found, failed, retry } = useFeed(HOT);
  const hot = found[0]?.articles;
  const finds = useFinds(library);
  const from = useMemo(() => (hot || finds?.length ? [...(hot ?? []), ...(finds ?? [])] : undefined), [hot, finds]);
  const chosen = useInSteps(() => chooseForYou(from, library), [from, library]);
  // Choosing for a very large library takes a moment. Back on the page, the last list shows until then, and it
  // stays when the reader has scrolled into it.
  const [before] = useState(() => (chosen ? {} : lastList));
  const stays = useRef<boolean | null>(null);
  if (chosen && stays.current === null) stays.current = window.scrollY >= 200;
  const isSame = before.hot === hot && before.finds === finds;
  const articles = before.articles && isSame && (!chosen || stays.current) ? before.articles : chosen;
  useEffect(() => {
    if (articles) lastList = { hot, finds, articles };
  }, [articles, finds, hot]);
  const hasFailed = failed.length > 0;
  return (
    <>
      {hasFailed && <LoadFailed onRetry={retry} />}
      {!hasFailed && !articles && <Waiting />}
      {articles && <ArticleList articles={articles} onAdd={onAdd} />}
    </>
  );
}

function Following({ library, followed, onAdd }: { library: PaperDocument[]; followed: FollowedTopics; onAdd: () => void }) {
  const { topics, change, onlyHere } = followed;
  const [only, setOnly] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const chosen = only && topics.includes(only) ? only : null;

  const keys = useMemo(() => (topics.length ? topics.map((t) => `topic ${t}`) : NO_KEYS), [topics]);
  const { found, loading, searching, failed, retry } = useFeed(keys);
  const articles = useMemo(
    () => mergeTopics(found.map((f) => ({ topic: f.key.slice('topic '.length), articles: f.articles })), library),
    [found, library]
  );
  const shown = chosen ? articles.filter((a) => a.topics.includes(chosen)) : articles;
  const isLoading = chosen ? loading.includes(`topic ${chosen}`) : loading.length > 0;
  const isSearching = chosen ? searching.includes(`topic ${chosen}`) : searching.length > 0;
  const hasFailed = chosen ? failed.includes(`topic ${chosen}`) : failed.length > 0;
  const searchedAs = found.find((f) => f.key === `topic ${chosen}`)?.searchedAs;
  const missed = missedBy(chosen ? found.filter((f) => f.key === `topic ${chosen}`) : found);

  if (topics.length === 0) {
    return (
      <div className="card follow-first">
        <h2>Follow the topics you work on</h2>
        <p className="quiet">New articles on them from journals and preprint archives appear here, the latest first.</p>
        <TopicForm topics={topics} onChange={change} />
      </div>
    );
  }
  return (
    <>
      <div className="tag-list" role="group" aria-label="Topics you follow">
        <button type="button" className="tag" aria-pressed={!chosen} onClick={() => setOnly(null)}>
          All
        </button>
        {topics.map((topic) => (
          <button key={topic} type="button" className="tag" aria-pressed={chosen === topic} onClick={() => setOnly(topic)}>
            {topic}
          </button>
        ))}
        {topics.length < MAX_TOPICS && (
          <button type="button" className="tag tag-add" aria-expanded={typing} aria-label={typing ? 'Close' : 'Add topic'} onClick={() => setTyping(!typing)}>
            {typing ? <X size={16} /> : <Plus size={16} />}
            <span className="only-wide">{typing ? 'Close' : 'Add topic'}</span>
          </button>
        )}
      </div>
      {typing && <TopicForm topics={topics} onChange={change} onDone={() => setTyping(false)} />}
      {onlyHere && <p className="quiet">These topics could not be saved to your account, so they are on this device only.</p>}
      {chosen && (
        <div className="topic-line">
          <p className="quiet">
            {searchedAs && searchedAs.toLowerCase() !== chosen.toLowerCase()
              ? `Searched as “${searchedAs}”.`
              : 'Latest articles on this topic.'}
          </p>
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              change(topics.filter((t) => t !== chosen));
              setOnly(null);
            }}
          >
            Unfollow
          </button>
        </div>
      )}
      <TopicArticles
        key={chosen ?? ''}
        articles={shown}
        isLoading={isLoading}
        isSearching={isSearching}
        missed={missed}
        hasFailed={hasFailed}
        onRetry={retry}
        onAdd={onAdd}
      />
    </>
  );
}

/** The archives that did not answer for one of the topics */
const missedBy = (found: { missed?: string[] }[]) => [...new Set(found.flatMap((f) => f.missed ?? []))];

interface TopicArticlesProps {
  articles: FeedArticle[];
  isLoading: boolean;
  isSearching: boolean;
  missed: string[];
  hasFailed: boolean;
  onRetry: () => void;
  onAdd: () => void;
}

/** The articles on a topic, and how far the search for them is */
function TopicArticles({ articles, isLoading, isSearching, missed, hasFailed, onRetry, onAdd }: TopicArticlesProps) {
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
        <p className="empty-line quiet">Nothing new here in the last three months. Fewer or broader words find more.</p>
      )}
      {!isEmpty && <ArticleList articles={articles} onAdd={onAdd} />}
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
  onAdd: () => void;
}

/** What to do with a search that the library can't answer: look for new articles, or follow the topic. */
export function TopicSearch({ words, asked, onAsk, ownerId, onAdd }: TopicSearchProps) {
  const { topics, change } = useTopics(ownerId);
  const [topic] = addTopics([], words) ?? [];
  // A link or a DOI is no topic either
  if (!topic) return /\w\/\w/.test(words) ? null : <p className="quiet topic-search">To add a paper, paste its arXiv link above.</p>;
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
      {asked === words && <TopicFound key={topic} topic={topic} onAdd={onAdd} />}
    </section>
  );
}

function TopicFound({ topic, onAdd }: { topic: string; onAdd: () => void }) {
  const { papers } = useReading();
  const [library] = useState(papers);
  const keys = useMemo(() => [`topic ${topic}`], [topic]);
  const { found, loading, searching, failed, retry } = useFeed(keys);
  const articles = useMemo(() => mergeTopics(found.map((f) => ({ topic, articles: f.articles })), library), [found, library, topic]);
  return (
    <TopicArticles
      articles={articles}
      isLoading={loading.length > 0}
      isSearching={searching.length > 0}
      missed={missedBy(found)}
      hasFailed={failed.length > 0}
      onRetry={retry}
      onAdd={onAdd}
    />
  );
}

function TopicForm({ topics, onChange, onDone }: { topics: string[]; onChange: (topics: string[]) => void; onDone?: () => void }) {
  const [text, setText] = useState('');
  const [refused, setRefused] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = addTopics(topics, text);
    setRefused(!next);
    if (!next) return;
    onChange(next);
    setText('');
    onDone?.();
  };
  return (
    <form className="topic-form" onSubmit={submit}>
      <div className="search-row">
        <label className="search-field">
          <input
            type="text"
            autoCapitalize="off"
            autoFocus={Boolean(onDone)}
            placeholder="martini, MD"
            aria-label="Topics to follow, separated by commas"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setRefused(false);
            }}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={!text.trim()}>
          Follow
        </button>
      </div>
      {refused && (
        <p className="field-problem" role="alert">
          Use letters, numbers and spaces, 2 to 60 of them in each topic, and up to {MAX_TOPICS} topics.
        </p>
      )}
    </form>
  );
}

function ArticleList({ articles, onAdd }: { articles: FeedArticle[]; onAdd: () => void }) {
  const [count, setCount] = useState(PAGE);
  const list = useRef<HTMLUListElement | null>(null);
  const shown = articles.slice(0, count);
  useColumns(list, shown.map((a) => a.ref).join(' '));
  return (
    <>
      <ul className="articles" ref={list}>
        {shown.map((article, i) => (
          <li key={article.ref} className={i === 0 && canLead(article) ? 'is-lead' : undefined}>
            <ArticleCard article={article} onAdd={onAdd} />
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
