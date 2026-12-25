import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ScrollText } from 'lucide-react';
import type { Film, FilmSource } from '../../../types/film';
import type { PaperDocument } from '../../../types/paper';
import type { PaperPictures } from '../../../lib/usePaperPictures';
import { wordsOf } from '../../../lib/film/script';
import { sourceAt, stageAt, type StageThing } from '../../../lib/film/state';
import { Backdrop } from './Backdrop';
import { Board } from './Board';
import { Captions } from './Captions';
import { Cast, type Actor } from './Cast';
import { Equation } from './Equation';
import { Figure } from './Figure';
import { layoutStage, type Shape } from './layout';
import { Numbers } from './Numbers';
import { Quote } from './Quote';
import { Rail } from './Rail';
import { PanelNames, panelsInFocus, Side } from './Side';
import { Statement, Title } from './Words';
import './stage.css';

export interface FilmStageProps {
  film: Film;
  paper: PaperDocument;
  pictures: PaperPictures;
  /** The beat in the whole film, and the word in it, that the voice is at */
  beat: number;
  word: number;
  isPlaying: boolean;
  captions: boolean;
  onOpenSource: (source: FilmSource) => void;
}

/**
 * Draws a film at one word of it. It fills its parent and has no controls; the parent keeps room for its own
 * with --film-head, --film-foot and --film-side. All of it follows from the props, so any jump lands in the right picture.
 */
export function FilmStage({ film, paper, pictures, beat, word, isPlaying, captions, onOpenSource }: FilmStageProps) {
  const [free, size] = useSize();
  const state = useMemo(() => stageAt(film, beat, word), [film, beat, word]);
  const dockedKind = state?.docked?.scene.kind ?? null;
  const layout = useMemo(() => (size ? layoutStage(size.w, size.h, dockedKind, captions) : null), [size, dockedKind, captions]);
  // A figure kept beside numbers moves from where it stood in its own scene, so it isn't laid out anew
  const kept = useMemo(() => {
    if (!size || !layout || !state || state.docked?.scene.kind !== 'figure') return layout;
    const end = film.scenes.slice(0, film.scenes.indexOf(state.docked.scene) + 1).reduce((sum, s) => sum + s.beats.length, 0);
    return { ...layoutStage(size.w, size.h, stageAt(film, end - 1, 0)?.docked?.scene.kind ?? null, captions), dock: layout.dock };
  }, [size, layout, state, film, captions]);
  const said = state?.beat.say ?? '';
  const words = useMemo(() => wordsOf(said).length, [said]);

  let stage = null;
  if (state && layout && kept) {
    const { scene, shown, docked } = state;
    const pictureOf = ({ picture, segment }: { picture?: string; segment: number }) => pictures.pictures[picture ?? paper.segments[segment]?.assetKey ?? ''];
    const draw = ({ key, scene, shown }: StageThing, isDocked: boolean): Actor[] => {
      const own = { shown, layout, isDocked };
      switch (scene.kind) {
        case 'figure':
          return [{ key, node: <Figure {...own} layout={scene === docked?.scene ? kept : layout} scene={scene} segment={paper.segments[scene.segment]} picture={pictureOf(scene)} word={word} words={words} /> }];
        case 'board':
          return [{ key, node: <Board {...own} scene={scene} /> }];
        case 'equation':
          return [{ key, node: <Equation {...own} scene={scene} /> }];
        case 'numbers':
          return [{ key, node: <Numbers {...own} scene={scene} /> }];
        case 'quote': {
          const total = scene.beats.reduce((sum, b) => sum + wordsOf(b.say).length, 0);
          const before = scene.beats.slice(0, state.inScene).reduce((sum, b) => sum + wordsOf(b.say).length, 0);
          // Marked a little before the voice ends, so the whole of it is seen
          return [{ key, node: <Quote source={scene.source} paper={paper} layout={layout} progress={Math.min(1, (before + Math.max(0, word) + 1) / Math.max(1, total * 0.85))} /> }];
        }
        case 'title':
          return [{ key, node: <Title question={film.title} paper={paper} pictures={pictures.pictures} layout={layout} /> }];
        case 'statement':
          return [{ key, node: <Statement scene={scene} layout={layout} /> }];
        default:
          return [];
      }
    };
    // A figure whose numbers are about to come makes room for the first of them, not before
    const stays = scene.kind === 'numbers' && docked?.scene.kind === 'figure' && !shown.items.length;
    const actors = [...(docked ? draw(docked, !stays) : []), ...draw(state, false)];
    if (scene.kind === 'figure' || scene.kind === 'numbers') {
      const segment = scene.kind === 'figure' ? paper.segments[scene.segment] : undefined;
      actors.push({ key: `side:${state.key}:${scene.heading}`, node: <Side film={film} scene={scene} shown={shown} segment={segment} layout={layout} hasDock={Boolean(docked)} /> });
    }
    const under = scene.kind === 'figure' && layout.under;
    const source = sourceAt(state);
    const place = source && placeName(paper, source, layout.shape);
    stage = (
      <>
        <Rail film={film} beat={beat} word={word} sceneIndex={state.sceneIndex} layout={layout} />
        <Cast actors={actors} />
        {under && (
          <div className="fs-under" style={{ left: under.x, top: under.y, width: under.w, height: under.h }}>
            <PanelNames names={panelsInFocus(scene.panels, shown)} most={48} />
          </div>
        )}
        {source && place && (
          <button type="button" className="fs-chip" key={place} style={{ left: layout.chip.x, top: layout.chip.y }} onClick={() => onOpenSource(source)} aria-label={`Open the source: ${place}`}>
            <ScrollText strokeWidth={1.8} />
            {place}
          </button>
        )}
        {captions && <Captions say={said} word={word} layout={layout} />}
      </>
    );
  }
  return (
    <div className={`fs is-${layout?.shape ?? 'wide'} is-kind-${state?.scene.kind ?? 'none'}${isPlaying ? '' : ' is-still'}`} style={{ fontSize: layout?.em }}>
      <Backdrop paper={paper} top={layout ? layout.rail.y + layout.rail.h : 0} />
      <div className="fs-free" ref={free}>
        {stage}
      </div>
    </div>
  );
}

/** "Fig. 4 · Results", or the section and the page for a passage of text */
function placeName(paper: PaperDocument, { segment }: FilmSource, shape: Shape): string {
  const place = paper.segments[segment];
  if (!place) return '';
  const figure = place.figureLabel?.replace(/^Figure/, 'Fig.');
  // Sideways a phone has room for little more than the captions
  if (shape === 'low') return figure || `p. ${place.pageNumber}`;
  const chapter = place.chapterTitle;
  const most = shape === 'wide' ? 28 : 34;
  const name = chapter && chapter === chapter.toUpperCase() ? chapter[0] + chapter.slice(1).toLowerCase() : chapter;
  const short = name?.length > most ? `${name.slice(0, most - 1).trimEnd()}…` : name;
  if (figure) return [figure, short].filter(Boolean).join(' · ');
  return [short, `p. ${place.pageNumber}`].filter(Boolean).join(' · ');
}

/** The size of the part of the stage that no controls lie over */
function useSize() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => el.offsetWidth && el.offsetHeight && setSize((now) => (now?.w === el.offsetWidth && now.h === el.offsetHeight ? now : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, []);
  return [ref, size] as const;
}
