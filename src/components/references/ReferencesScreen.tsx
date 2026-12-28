import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Bookmark, Check, ChevronLeft, ChevronRight, ListOrdered, ListPlus, Loader2, RotateCcw, Waypoints } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { proseToHtml } from '../../lib/prose';
import { MOST_RANKED } from '../../lib/references/order';
import { hasReferences, keepOrder, keptOrder, wasRead, type ReadingOrder } from '../../lib/references/branch';
import { asFound, asSearch, authorAndYear } from '../../lib/references/shelf';
import { linesToDraw, TOP } from '../../lib/references/layout';
import { useReferenceMap, type MappedReferences } from '../../lib/references/useReferenceMap';
import { useReferences } from '../../lib/references/useReferences';
import type { Literature } from '../../lib/research/literature';
import { stepOf } from '../../lib/roadmap/steps';
import { go, useLeftView, type Route } from '../../lib/route';
import { shelfOf } from '../../lib/shelves';
import { Prose } from '../Prose';
import { LooseArrivals } from '../research/LooseArrivals';
import { MoreMenu } from '../site/MoreMenu';
import { BackTitle, ErrorNote } from '../site/PageHead';
import { useAllPicks } from '../site/picks';
import { useQueue } from '../site/queue';
import { useReading } from '../site/reading';
import { PaperOnRoadmaps, useAllRoadmaps } from '../site/roadmaps';
import { ReferenceMap } from './ReferenceMap';
import { SourceDetails, type ReferencesHome } from './SourceDetails';
import { StarMark } from './Stars';
import '../roadmap/roadmap.css';
import './referenceMap.css';

/** Where the card stands beside the list, as in roadmap.css */
const WIDE = '(min-width: 1081px)';
/** How many the menu picks at once */
const FIRST = 10;

interface ReferencesScreenProps {
  /** Null when the library doesn't have it */
  paper: PaperDocument | null;
  ready: boolean;
  /** The key of a reference to show first */
  at?: string;
  literature: Literature;
  /** Who gives the stars and the order, and the reader's own keys for them */
  ai: { provider: string; keys: Record<string, string> };
  onChangeInto: (id: string, projectId: string | null) => void;
  /** Gets what takes the files that are dropped on the page while it is open */
  dropRef: RefObject<((files: File[]) => void) | null>;
}

/** What a paper cites: a map of it, and the works to read from there */
export function ReferencesScreen({ paper, ready, ...rest }: ReferencesScreenProps) {
  const isSaved = paper !== null && rest.literature.papers.some((p) => p.id === paper.id);
  if (paper && isSaved && hasReferences(paper)) return <OpenReferences paper={paper} {...rest} />;
  const back: Route = paper ? { screen: 'paper', paperId: paper.id } : { screen: 'library' };
  return (
    <main className="page">
      <BackTitle title="References" fallback={back} />
      <ErrorNote />
      {!ready ? (
        <div className="card featured skeleton" aria-label="Loading the references" />
      ) : (
        <div className="empty">
          <span className="empty-mark">
            <Waypoints size={34} />
          </span>
          <h2>{paper ? 'No references to show' : 'This paper isn’t in your library'}</h2>
          <p className="quiet">{paper ? 'The app found no reference list in this paper, or it is a document of your own.' : 'It may have been deleted.'}</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => go(back)}>
            {paper ? 'Open the paper' : 'Go to the library'}
          </button>
        </div>
      )}
    </main>
  );
}

interface Item {
  index: number;
  key: string;
  owned?: PaperDocument;
  isPicked: boolean;
  isDone: boolean;
}

/** What a reader comes back to from a paper */
interface LeftView {
  chosen: number | null;
  opened: number | null;
  onlyPicked: boolean;
  page: number;
}

function OpenReferences({ paper, at, literature, ai, onChangeInto, dropRef }: Omit<ReferencesScreenProps, 'paper' | 'ready'> & { paper: PaperDocument }) {
  const picks = useAllPicks();
  const queue = useQueue();
  const { onFinish } = useReading();
  const { roadmaps } = useAllRoadmaps();
  const references = useReferences(paper, { papers: literature.papers, enabled: true, ...ai });
  const map = useReferenceMap(paper, references, { ...ai, onRanked: picks.reload });
  const home: ReferencesHome = { references, literature, onChangeInto: (projectId) => onChangeInto(asSearch(paper).id, projectId) };
  const { list, known } = references;
  const picked = picks.of(paper.id);

  const items = useMemo<Item[]>(() => {
    const byKey = new Map(picked.map((p) => [p.key, p]));
    return list.map(({ index }) => {
      const key = references.keyOf(index);
      const pick = byKey.get(key);
      const owned = references.owned(index);
      return { index, key, owned, isPicked: Boolean(pick), isDone: wasRead(pick, owned) };
    });
  }, [list, picked, references]);

  const left: LeftView | null = useLeftView<LeftView>((): LeftView => ({ chosen, opened, onlyPicked, page: window.scrollY }));
  const asked = useState(() => (at ? list.find(({ index }) => references.keyOf(index) === at)?.index : undefined) ?? null)[0];
  const [order, setOrder] = useState<ReadingOrder>(keptOrder);
  const [onlyPicked, setOnlyPicked] = useState(left?.onlyPicked ?? false);
  /** The work in the card. Null follows the next one. */
  const [chosen, setChosen] = useState<number | null>(left ? left.chosen : asked);
  /** The work whose card is open in the list, on a phone */
  const [opened, setOpened] = useState<number | null>(left ? left.opened : asked);
  useLayoutEffect(() => {
    if (left) window.scrollTo(0, left.page);
    else if (asked !== null) document.getElementById(`ref-${asked}`)?.scrollIntoView({ block: 'center' });
  }, [asked, left]);

  const inOrder = useMemo(() => (order === 'cite' ? items : [...items].sort((a, b) => map.ranks[a.index] - map.ranks[b.index])), [items, map.ranks, order]);
  const mine = inOrder.filter((i) => i.isPicked);
  const read = mine.filter((i) => i.isDone).length;
  // The last one that is let go takes its list along
  const isMine = onlyPicked && mine.length > 0;
  const rows = isMine ? mine : inOrder;
  const next = mine.find((i) => !i.isDone);
  const shown = (chosen === null ? undefined : items[chosen]) ?? next ?? inOrder[0];
  const place = rows.indexOf(shown);
  const show = (item: Item) => setChosen(item === next ? null : item.index);
  const nameOf = (index: number) => authorAndYear(list[index], known(index)?.work);
  const number = useMemo(() => roadmaps.map((r) => stepOf(r, paper)?.number).find(Boolean), [paper, roadmaps]);

  const change = (which: Item[], patch: Parameters<typeof picks.change>[2]) =>
    picks.change(
      paper.id,
      which.map(({ index, key }) => ({ key, place: index, entry: list[index].text })),
      patch
    );
  const onPick = (item: Item) => change([item], { isPicked: !item.isPicked });
  const onTick = (item: Item) => {
    if (item.isDone) return change([item], { done: false });
    if (!item.owned || !onFinish) return change([item], { done: true });
    // Its shelf tells from now on
    change([item], { done: null });
    if (shelfOf(item.owned) !== 'read') onFinish(item.owned);
  };

  const waiting = mine.flatMap(({ owned, isDone }) => (owned && !isDone && !queue.has(owned.id) ? [owned] : []));
  const queueRest = () => {
    waiting.forEach(queue.toggle);
    queue.openSheet();
  };
  const unpicked = inOrder.filter((i) => !i.isPicked);
  const first = inOrder.slice(0, FIRST).filter((i) => !i.isPicked);

  /** A dropped PDF goes to the work that is open, when it is that one, or to the one of the list that it is */
  const run = asSearch(paper);
  const takeFiles = (files: File[]) => {
    const found = (index: number) => {
      const work = known(index)?.work;
      return work ? [asFound(work, references.keyOf(index))] : [];
    };
    const papers = list.flatMap(({ index }) => found(index));
    const looksAt = window.matchMedia(WIDE).matches ? shown : items[opened ?? shown.index];
    const wanted = files.length === 1 && !looksAt.owned ? (found(looksAt.index)[0] ?? null) : null;
    literature.found.addFiles({ ...run, result: { answer: '', papers, looked: 0, missed: [] } }, files, wanted, literature.projectFor(run)?.id ?? null);
    // How far it is, or a question about it, comes where the PDF can be added
    if (wanted) requestAnimationFrame(() => document.querySelector('.rx-about .rf-foot')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  const latest = useRef(takeFiles);
  latest.current = takeFiles;
  useEffect(() => {
    dropRef.current = (files) => latest.current(files);
    return () => {
      dropRef.current = null;
    };
  }, [dropRef]);

  const rankAgain = () => {
    const cost = literature.canAsk && costFor(ai.provider);
    if (!cost || window.confirm(`Rank the references of this paper again? That costs ${cost} of AI credit once more.`)) void map.start(true);
  };

  /** On a computer the list follows the map, which stays in sight */
  const chooseOnMap = (index: number) => {
    show(items[index]);
    if (window.matchMedia(WIDE).matches) document.getElementById(`ref-${index}`)?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <main className="page rx-page">
      <BackTitle title="References" fallback={{ screen: 'paper', paperId: paper.id }}>
        <MoreMenu
          actions={[
            ...(waiting.length ? [{ label: 'Queue the unread papers', icon: ListPlus, onClick: queueRest }] : []),
            ...(first.length && items.length > FIRST ? [{ label: `Pick the first ${FIRST}`, icon: Bookmark, onClick: () => change(first, {}) }] : []),
            ...(unpicked.length ? [{ label: `Pick all ${items.length}`, icon: Bookmark, onClick: () => change(unpicked, {}) }] : []),
            ...(map.isRanked && !map.step ? [{ label: 'Rank again', icon: RotateCcw, onClick: rankAgain }] : []),
          ]}
        />
      </BackTitle>
      <ErrorNote />
      <div className="rx-of">
        <button type="button" className="rx-paper-link" onClick={() => go({ screen: 'paper', paperId: paper.id })}>
          <Prose text={paper.title} />
        </button>
        <PaperOnRoadmaps paper={paper} />
      </div>
      {mine.length > 0 && (
        <div className="rm-track">
          <p>
            <strong>
              {read} of {mine.length}
            </strong>{' '}
            picked references read
          </p>
          <div className="rm-bars" aria-hidden="true">
            <span>
              <i style={{ width: `${(read / mine.length) * 100}%` }} />
            </span>
          </div>
        </div>
      )}
      <div className="rx-tools">
        <div className="tag-list" role="group" aria-label="Order of the references">
          {(['rank', 'cite'] as const).map((by) => (
            <button
              key={by}
              type="button"
              className="tag"
              aria-pressed={!isMine && order === by}
              onClick={() => {
                setOrder(by);
                keepOrder(by);
                setOnlyPicked(false);
              }}
            >
              {by === 'cite' ? 'As cited' : map.isRanked ? 'By importance' : 'Most mentioned'}
            </button>
          ))}
          {mine.length > 0 && (
            <button type="button" className="tag" aria-pressed={isMine} onClick={() => setOnlyPicked(true)}>
              Picked {mine.length}
            </button>
          )}
        </div>
        <Ranking map={map} count={list.length} hasKey={literature.canAsk} cost={costFor(ai.provider)} />
      </div>

      <div className="rm-columns">
        <section className="rm-now" aria-label="Map of the references">
          <article className="card rx-card">
            <ReferenceMap
              ranks={map.ranks}
              links={map.links}
              isPicked={(i) => items[i].isPicked}
              isDone={(i) => items[i].isDone}
              isOwned={(i) => Boolean(items[i].owned)}
              chosen={shown.index}
              names={[shown, ...mine.filter((i) => i !== shown)].map(({ index }) => ({ at: index, text: nameOf(index) }))}
              number={number}
              label={`Map of the ${plural(list.length, 'reference')} of this paper. The list has the same ones.`}
              onChoose={chooseOnMap}
            />
            <div className="rx-about">
              <div className="rm-eyebrow">
                <span>
                  {shown === next ? <strong>Next up</strong> : <strong>Reference {list[shown.index].label || shown.index + 1}</strong>}
                  <span className="quiet">
                    {map.isRanked ? `Number ${map.ranks[shown.index] + 1} of ${list.length} by importance` : `${shown.index + 1} of ${list.length} as cited`}
                  </span>
                </span>
                <button type="button" className="round-btn" aria-label="Reference before" disabled={place <= 0} onClick={() => show(rows[place - 1])}>
                  <ChevronLeft size={20} />
                </button>
                <button type="button" className="round-btn" aria-label="Reference after" disabled={place >= rows.length - 1} onClick={() => show(rows[place + 1])}>
                  <ChevronRight size={20} />
                </button>
              </div>
              <Work item={shown} paper={paper} home={home} map={map} onPick={onPick} onTick={onTick} />
            </div>
          </article>
          <LooseArrivals run={run} found={literature.found} />
          <div className="rx-key">
            <span>
              <i /> Not picked
            </span>
            <span>
              <i className="is-picked" /> Picked
            </span>
            <span>
              <i className="is-owned" /> In your library
            </span>
            <span>
              <i className="is-done" /> Read
            </span>
            <p>
              Around the paper as it cites them, clockwise. {map.isRanked ? 'The nearer, the more important.' : 'The nearer, the more often it names them.'}
              {map.links.length > 0 && ` Lines join works that cite each other${linesToDraw(map.links, map.ranks).length < map.links.length ? `: the first ${TOP}, and all of the one you choose` : ''}.`}
            </p>
          </div>
        </section>

        <div className="rm-list rx-list">
          <ol aria-label="References">
            {rows.map((item) => {
              const { index, isDone, isPicked } = item;
              const work = known(index)?.work;
              const isOpened = opened === index;
              const title = work?.title ?? list[index].text;
              return (
                <li
                  key={index}
                  id={`ref-${index}`}
                  className={`rm-step${isDone ? ' is-done' : isPicked ? ' is-picked' : ''}${item.owned ? ' is-owned' : ''}${item === next ? ' is-next' : ''}${isOpened || item === shown ? ' is-shown' : ''}`}
                >
                  <button type="button" className="rm-tick" aria-pressed={isDone} aria-label={`${isDone ? 'Read' : 'Mark as read'}: ${title}`} onClick={() => onTick(item)}>
                    <span>{isDone ? <Check size={18} /> : list[index].label || index + 1}</span>
                  </button>
                  <button
                    type="button"
                    className="rm-title"
                    aria-expanded={isOpened || item === shown}
                    onClick={() => (window.matchMedia(WIDE).matches ? show(item) : setOpened(isOpened ? null : index))}
                  >
                    {work ? (
                      <span className="rx-title">
                        <Prose text={work.title} />
                      </span>
                    ) : (
                      <span className="rx-title" dangerouslySetInnerHTML={{ __html: proseToHtml(list[index].text) }} />
                    )}
                    <span className="quiet">
                      {item === next && <strong>Next up</strong>}
                      <StarMark stars={known(index)?.stars} size={12} />
                      <span>{[work && nameOf(index), item.owned && 'In your library'].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                  <button type="button" className="rx-pick" aria-pressed={isPicked} aria-label={`${isPicked ? 'Picked' : 'Pick to read'}: ${title}`} onClick={() => onPick(item)}>
                    <Bookmark size={18} fill={isPicked ? 'currentColor' : 'none'} />
                  </button>
                  {isOpened && (
                    <div className="rm-opened">
                      <article className="card rm-card">
                        <Work item={item} paper={paper} home={home} map={map} onPick={onPick} onTick={onTick} />
                      </article>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {map.isRanked && (
            <p className="quiet rx-note">
              {map.byCounts
                ? 'In order of what can be counted: stars, how often this paper names a work, and how many of the others cite it. No AI ranked them.'
                : `Ranked by AI, from how this paper uses each work, its stars and which of the others cite it. It can be wrong.${list.length > MOST_RANKED ? ` After the first ${MOST_RANKED} the order goes by what can be counted.` : ''}`}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

/**
 * What the stars and the order cost together with the model at OpenRouter. Worked out for a list of 300 works: 0.4 to 0.9
 * cents, and the longest answers would make it 1 cent. The prices of the other services differ, so nothing is said.
 */
const costFor = (provider: string) => (provider === 'openrouter' ? 'about 1 cent' : null);

interface RankingProps {
  map: MappedReferences;
  count: number;
  /** Without a key there is still an order, by what can be counted */
  hasKey: boolean;
  cost: string | null;
}

/** Asks for the order once, and shows how far that is. Nothing is spent before the reader taps it. */
function Ranking({ map, count, hasKey, cost }: RankingProps) {
  const { step, problem, isRanked, start } = map;
  if (step) {
    const says = {
      find: `Looking up all ${plural(count, 'reference')}`,
      rate: 'Weighing them against their field',
      link: 'Finding which cite each other',
      rank: 'Putting them in order',
    };
    return (
      <p className="rf-rating" role="status">
        <Loader2 size={17} className="spin" />
        {says[step]}
      </p>
    );
  }
  if (isRanked && !problem) return null;
  return (
    <div className="rx-rank">
      <button type="button" className="btn" onClick={() => void start(isRanked)}>
        <ListOrdered size={18} />
        {isRanked ? 'Try again' : 'Rank by importance'}
      </button>
      {!isRanked && (
        <span className="quiet">
          {hasKey
            ? `AI finds the most important of the ${count}. 2 to 4 minutes${cost ? `, ${cost} of AI credit` : ''}`
            : 'Without an AI key this goes by citations and by how often the paper names a work'}
        </span>
      )}
      {problem && (
        <p className="rs-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

interface WorkProps {
  item: Item;
  paper: PaperDocument;
  home: ReferencesHome;
  map: MappedReferences;
  onPick: (item: Item) => void;
  onTick: (item: Item) => void;
}

/** One work: what it is, why to read it, and the ways to have it, pick it or tick it off */
function Work({ item, paper, home, map, onPick, onTick }: WorkProps) {
  const { index, isPicked, isDone } = item;
  const why = map.why(index);
  const cites = map.links.filter(([from]) => from === index).length;
  const cited = map.links.filter(([, to]) => to === index).length;
  const ties = [cites && `cites ${cites}`, cited && `is cited by ${cited}`].filter(Boolean).join(' and ');
  return (
    <>
      <SourceDetails key={index} paper={paper} index={index} home={home} isOnMap>
        {why && <p>{why}</p>}
        {ties && <p className="rf-hint">Of the other references here, it {ties}.</p>}
      </SourceDetails>
      <div className="rm-said">
        <button type="button" className={`btn${isPicked ? ' is-done' : ''}`} aria-pressed={isPicked} onClick={() => onPick(item)}>
          <Bookmark size={18} fill={isPicked ? 'currentColor' : 'none'} />
          {isPicked ? 'Picked' : 'Pick to read'}
        </button>
        <button type="button" className={`btn${isDone ? ' is-done' : ''}`} aria-pressed={isDone} onClick={() => onTick(item)}>
          <Check size={18} />
          {isDone ? 'Read' : 'Mark as read'}
        </button>
      </div>
    </>
  );
}
