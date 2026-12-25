import type { Film } from '../../types/film.ts';
import type { PaperChapter, PaperDocument, PaperSegment } from '../../types/paper.ts';
import { estimateSpeechDurationMs } from '../speechTime.ts';
import { beatsOf } from './script.ts';

/** Tells a film's voice, and its place on this device, from the paper's own and from an earlier film's */
export const filmName = ({ paperId, madeAt }: Pick<Film, 'paperId' | 'madeAt'>): string => `film-${madeAt}-${paperId}`;

/**
 * The film as a paper whose passages are its beats, for the player and its timeline. The recordings are kept with the
 * real paper, under names that neither its passages nor another film of it have.
 */
export function filmAsPaper(paper: PaperDocument, film: Film): PaperDocument {
  const beats = beatsOf(film);
  const chapters: PaperChapter[] = [];
  const segments = beats.map(({ beat, scene }, index): PaperSegment => {
    if (chapters.at(-1)?.title !== scene.chapter) {
      chapters.push({ id: `film-chapter-${chapters.length}`, title: scene.chapter, startSegmentIndex: index, endSegmentIndex: index });
    }
    const chapter = chapters[chapters.length - 1];
    chapter.endSegmentIndex = index;
    return {
      id: `film-${film.madeAt}-${index}`,
      index,
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      headingLevel: 1,
      type: 'prose',
      pageNumber: 1,
      displayText: beat.say,
      spokenText: beat.say,
      estimatedDurationMs: estimateSpeechDurationMs(beat.say, 2600),
    };
  });
  return {
    ...paper,
    title: film.title,
    chapters,
    segments,
    unread: undefined,
    symbolRegistry: [],
    // A beat is written the way it is spoken
    pronunciationGlossary: [],
    estimatedDurationMs: segments.reduce((sum, s) => sum + s.estimatedDurationMs, 0),
  };
}
