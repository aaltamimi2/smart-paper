// An explainer film: the story of a paper, told through its figures. The AI writes it once as this script, and
// the app plays it. It holds no pictures and no code, only what is said and what happens on the stage meanwhile.

/** [x, y, width, height] as fractions of a picture, or of a panel, from its top left corner */
export type Box = [number, number, number, number];

/** The place in the paper that something rests on */
export interface FilmSource {
  /** The number of the passage. A figure's or table's own number stands for its caption and picture. -1 when it is gone. */
  segment: number;
  /** Words copied exactly from that passage */
  quote: string;
}

/** What happens on the stage while a beat is said. Which of them a scene knows stands with the scene. */
export type FilmAction =
  /** board, numbers: brings in an item, by its place in the list */
  | { do: 'show'; item: number }
  /** board: how the paper settles an item */
  | { do: 'verdict'; item: number; is: 'yes' | 'no' | 'partly' | 'open' }
  /** figure: goes to these panels and dims the rest. An empty list shows the whole figure. */
  | { do: 'focus'; panels: string[] }
  /** figure: circles a part of a panel, with a few words beside it. It stays until the next focus. */
  | { do: 'point'; panel: string; box: Box; label?: string }
  /** equation: lights up one part and shows what it means */
  | { do: 'part'; part: number };

export type FilmCue = FilmAction & {
  /** The words of the beat at which it happens, copied exactly. At the beat's start when missing. */
  at?: string;
};

/** One or two sentences, with what is seen meanwhile */
export interface FilmBeat {
  /** Said by the voice and shown as the caption, so it is written the way it is spoken: "4 angstroms", not "4 Å" */
  say: string;
  /** What it rests on. Only a beat that claims nothing, such as a transition, has none. */
  sources: FilmSource[];
  cues?: FilmCue[];
}

export interface FilmPanel {
  /** The letter printed on the figure, or a number where there is none */
  id: string;
  /** Where it is in the picture, with its axis labels */
  box: Box;
  /** What it shows, in a few words */
  name: string;
}

interface SceneBase {
  id: string;
  /** The chapter it belongs to, in one to four words. Scenes in a row with the same one make up the chapter. */
  chapter: string;
  /** Which of the film's claims it is about, by its place in the list */
  claim?: number;
  beats: FilmBeat[];
}

export type FilmScene = SceneBase &
  (
    | /** The paper's title and authors, over the film's question */ { kind: 'title' }
    | /** One sentence that fills the stage */ { kind: 'statement'; text: string; /** Words in it to set off */ strong?: string[] }
    | /** Hypotheses, steps of a method, or points. The same `board` name brings back the same board, as it was left. */ {
        kind: 'board';
        board: string;
        style: 'questions' | 'steps' | 'points';
        heading: string;
        items: { title: string; text?: string }[];
      }
    | { kind: 'figure'; /** The passage number of a figure or table */ segment: number; heading: string; panels: FilmPanel[]; /** The picture that the panels are measured on, once the paper was read again */ picture?: string }
    | {
        kind: 'equation';
        segment: number;
        heading: string;
        /** The whole equation in pieces, left to right, that make up the formula when joined. Null for a joint without meaning. */
        parts: { latex: string; meaning: string | null }[];
      }
    | /** Measured values side by side. Bars are drawn when all have the same unit. */ {
        kind: 'numbers';
        heading: string;
        items: { value: number; /** As it is printed: "2.5 Å" */ text: string; label: string }[];
      }
    | /** A passage of the paper itself, whose words are marked as they matter */ { kind: 'quote'; source: FilmSource }
  );

export interface Film {
  /** Of this format */
  version: 1;
  paperId: string;
  /** The question the film answers */
  title: string;
  /** What the authors claim, the largest first */
  claims: { text: string; sources: FilmSource[] }[];
  scenes: FilmScene[];
  /** The language model that wrote it */
  model: string;
  /** Also names its recordings, so a film that is made again gets new ones */
  madeAt: number;
}

/** How far the AI is with a film. It is made in steps, one request each, and goes on where it stopped. */
export interface FilmProgress {
  /** 0 to 1 */
  done: number;
  /** What it does now, for the reader: "Reading the paper" */
  doing: string;
}

/** A part of a picture that the AI wants to see from close by, drawn by the app because the server can't */
export interface FilmDrawing {
  id: string;
  /** The picture, by its key */
  asset: string;
  /** The part of it to draw */
  crop: Box;
  /** A circle to draw into it, by its box in the whole picture, or null */
  ring: Box | null;
}

/** What GET and POST /api/papers/:id/film answer. POST takes the next step, and is sent again until there is a film. */
export interface FilmState {
  film: Film | null;
  /** Null when there is a film or none was asked for */
  progress: FilmProgress | null;
  /** To come with the next request, by their ids */
  draw?: FilmDrawing[];
}
