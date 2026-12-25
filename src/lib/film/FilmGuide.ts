import type { Film, FilmCue, FilmScene, FilmSource } from '../../types/film.ts';
import type { PaperDocument } from '../../types/paper.ts';
import type { PaperPlayer, PlayerSnapshot, Reading } from '../playback/PaperPlayer.ts';
import { spokenWordAt } from '../reader/notes.ts';
import { placeQuote } from '../readers/placeQuote.ts';
import { beatsOf, cueWord, wordsOf, type PlacedBeat } from './script.ts';

/** How much of what was said before the model is told, in beats */
const BEATS_BEFORE = 2;

interface Place {
  segmentIndex: number;
  wordIndex: number;
}

/**
 * A film as calls, voice notes and the chat see it: a reading of the paper that is at the passage the narrator's words
 * rest on. So a question or a note about what is on the stage gets its place in the paper.
 */
export class FilmGuide implements Reading {
  private readonly beats: PlacedBeat[];
  private readonly places = new Map<number, Place>();
  private last: { film: PlayerSnapshot; paper: PlayerSnapshot } | null = null;
  readonly play: () => void;
  readonly pause: () => void;
  readonly subscribe: PaperPlayer['subscribe'];

  constructor(
    private readonly film: Film,
    private readonly paper: PaperDocument,
    /** The film's own voice, whose passages are the beats */
    readonly player: PaperPlayer
  ) {
    this.beats = beatsOf(film);
    this.play = player.play;
    this.pause = player.pause;
    this.subscribe = player.subscribe;
  }

  get paperId(): string {
    return this.paper.id;
  }

  /** The film's playback, with the place in the paper instead of the one in the film */
  getSnapshot = (): PlayerSnapshot => {
    const film = this.player.getSnapshot();
    if (this.last?.film !== film) {
      const place = this.placeOf(film.segmentIndex);
      this.last = { film, paper: { ...film, ...place, segmentId: this.paper.segments[place.segmentIndex]?.id ?? '' } };
    }
    return this.last.paper;
  };

  /** Goes to where the film is about a passage of the paper, or else about the one nearest to it. */
  seekTo = (passage: number): void => {
    let best = { beat: 0, distance: Infinity };
    this.beats.forEach(({ beat }, i) => {
      for (const { segment } of beat.sources) {
        const distance = Math.abs(segment - passage);
        if (distance < best.distance) best = { beat: i, distance };
      }
    });
    this.player.seekTo(best.beat);
  };

  /** What the narrator said last, for a microphone that may have picked it up */
  heard(most: number): string {
    const { beat, word } = this.here();
    const said = wordsOf(this.beats[beat]?.beat.say ?? '').slice(0, word + 4);
    return [...wordsOf(this.beats[beat - 1]?.beat.say ?? ''), ...said].slice(-most).join(' ');
  }

  /** What is on the stage and what was just said, for the language model */
  describe(): string {
    const { beat, word } = this.here();
    const now = this.beats[beat];
    if (!now) return '';
    const { scene } = now;
    const before = this.beats.slice(Math.max(0, beat - BEATS_BEFORE), beat).map(({ beat: b }) => b.say);
    const words = wordsOf(now.beat.say);
    const rests = now.beat.sources.map((s) => this.sourceText(s));
    return [
      `They are not hearing the paper read out. They are watching its explainer film, which an AI wrote from the paper. The film asks: "${this.film.title}"`,
      `On the stage now, in the chapter "${scene.chapter}": ${this.sceneText(scene, now, word)}`,
      before.length ? `The narrator said before: "${before.join(' ')}"` : '',
      `The narrator's sentence now: "${now.beat.say}" It has been said up to "${words.slice(0, word + 1).slice(-8).join(' ')}".`,
      rests.length ? `The sentence rests on ${rests.join('; ')}.` : '',
      'Where the film and the paper differ, the paper counts, and they should be told.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private here(): { beat: number; word: number } {
    const { segmentIndex, wordIndex } = this.player.getSnapshot();
    return { beat: segmentIndex, word: Math.max(0, wordIndex) };
  }

  /** The passage a beat rests on. One that claims nothing, such as a transition, stays with the one before it. */
  private placeOf(beat: number): Place {
    const known = this.places.get(beat);
    if (known) return known;
    const isUsable = (s?: FilmSource): s is FilmSource => Boolean(s && this.paper.segments[s.segment]);
    const before = this.beats.slice(0, beat + 1).reverse();
    const source = [...before, ...this.beats.slice(beat + 1)].flatMap(({ beat: b }) => b.sources).find(isUsable);
    const place = source ? this.findQuote(source) : { segmentIndex: 0, wordIndex: 0 };
    this.places.set(beat, place);
    return place;
  }

  private findQuote({ segment, quote }: FilmSource): Place {
    const at = placeQuote(this.paper.segments, segment, quote)?.place;
    if (!at || !('from' in at) || at.from[0] !== segment) return { segmentIndex: segment, wordIndex: 0 };
    return { segmentIndex: segment, wordIndex: spokenWordAt(this.paper.segments[segment], at.from[1]) };
  }

  /** Empty for one that is gone since the paper was read again */
  private passage(segment: number): string {
    return this.paper.segments[segment] ? `passage ${segment}` : '';
  }

  private sourceText({ segment, quote }: FilmSource): string {
    return [this.passage(segment), `"${quote}"`].filter(Boolean).join(', ');
  }

  private sceneText(scene: FilmScene, now: PlacedBeat, word: number): string {
    switch (scene.kind) {
      case 'title':
        return 'the title of the paper and the question.';
      case 'statement':
        return `the sentence "${scene.text}"`;
      case 'quote':
        return `words of the paper, ${this.sourceText(scene.source)}`;
      case 'board':
      case 'numbers':
        return `"${scene.heading}", with ${scene.items.map((i) => ('label' in i ? `${i.label}: ${i.text}` : [i.title, i.text].filter(Boolean).join(': '))).join('; ')}`;
      case 'equation': {
        const cue = this.lastCue(now, word, 'part');
        const lit = cue?.do === 'part' ? scene.parts[cue.part] : undefined;
        const parts = scene.parts.map((p) => p.latex).join(' ');
        return `the equation of ${this.passage(scene.segment) || 'the paper'}, "${scene.heading}": $${parts}$${lit ? `. Lit up is $${lit.latex}$${lit.meaning ? `, ${lit.meaning}` : ''}` : ''}`;
      }
      case 'figure': {
        const label = this.paper.segments[scene.segment]?.figureLabel || 'the picture';
        const passage = this.passage(scene.segment);
        const cue = this.lastCue(now, word, 'focus', 'point');
        const ids = cue?.do === 'focus' ? cue.panels : cue?.do === 'point' ? [cue.panel] : [];
        const panels = scene.panels.map((p) => `${p.id} (${p.name})`).join(', ');
        return [
          `${label}${passage && `, which is ${passage}`}, under the heading "${scene.heading}"`,
          panels && `. Its panels: ${panels}`,
          ids.length ? `. In view now: ${ids.join(', ')}` : '',
          cue?.do === 'point' && cue.label ? `, where "${cue.label}" is circled` : '',
        ].join('');
      }
    }
  }

  /** The last cue of these kinds that this scene has come to */
  private lastCue(now: PlacedBeat, word: number, ...kinds: FilmCue['do'][]): FilmCue | undefined {
    return now.scene.beats
      .slice(0, now.inScene + 1)
      .flatMap((b, i) => (b.cues ?? []).filter((c) => kinds.includes(c.do) && (i < now.inScene || cueWord(b.say, c.at) <= word)))
      .at(-1);
  }
}
