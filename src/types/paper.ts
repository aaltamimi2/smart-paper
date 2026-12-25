import type { LabId } from '../lib/readers/roster.ts';

export type MathMode = 'professor' | 'guided' | 'strict';
export type SegmentType = 'heading' | 'prose' | 'equation' | 'figure' | 'table';

export interface EquationTerm {
  id: string;
  latex: string;
  label: string;
  spokenCue: string;
}

export interface FigureCallout {
  label: string;
  /** Normalized [x, y, w, h] relative to the cropped figure image (0..1) */
  box: [number, number, number, number];
  spokenCue: string;
}

export interface SymbolEntry {
  symbol: string;
  spoken: string;
  meaning: string;
  firstChapter?: string;
}

export interface PronunciationEntry {
  term: string;
  spoken: string;
}

export interface PaperChapter {
  id: string;
  title: string;
  startSegmentIndex: number;
  endSegmentIndex: number;
  isBoilerplate?: boolean;
}

/** The cells of a table, as text */
export interface TableText {
  /** All rows from the top. Every row has the same number of cells; what spans several is in each of them. */
  rows: string[][];
  /** Which rows are headings, by number: mostly the first. A later one counts for the rows below it. */
  headers: number[];
  /** What is printed under the table */
  notes?: string;
  /** Top and bottom of every row as fractions of the height of the picture under `assetKey`, where they are known */
  rowBands?: [number, number][];
}

export interface PaperSegment {
  id: string;
  index: number;
  chapterId: string;
  chapterTitle: string;
  isBoilerplate?: boolean;
  type: SegmentType;
  pageNumber: number;
  /** Literal author prose (for prose/heading) or equation/figure description */
  displayText: string;
  /** Exact audio narration script (verbatim prose w/ spoken hygiene, or professor math/caption) */
  spokenText: string;
  citations?: string[];
  latex?: string;
  equationLabel?: string;
  equationTerms?: EquationTerm[];
  activeSymbols?: string[];
  figureLabel?: string;
  figureCaption?: string;
  assetKey?: string;
  pageAssetKey?: string;
  /** Inline docked figure preview when a prose beat mentions Figure N / Table N */
  referencedFigureKey?: string;
  referencedFigureLabel?: string;
  referencedFigureCaption?: string;
  /** Normalized [x, y, w, h] on the PDF page */
  cropBox?: [number, number, number, number];
  callouts?: FigureCallout[];
  /** The text of a table. Null when it can't be read with certainty, missing in papers added before tables were read. */
  table?: TableText | null;
  /** The same on every segment cut from one paragraph */
  blockId?: string;
  /** The paragraph resumes after a displayed equation */
  continuesBlock?: boolean;
  /** 1 for a section, 2 for a subsection, 3 for anything deeper */
  headingLevel?: 1 | 2 | 3;
  isFootnote?: boolean;
  estimatedDurationMs: number;
}

/** Text that belongs to the paper and is shown, but not read aloud */
export interface UnreadText {
  afterSegmentIndex: number;
  kind: 'heading' | 'prose' | 'reference' | 'footnote';
  text: string;
}

/** The part of the page a reader scrolled to, away from the voice */
export interface PagePlace {
  /** The key of a block in the read view */
  block: string;
  /** How far down that block the top of the view is, where 1 is the block's end */
  offset: number;
}

/** A distant place in a paper that the reader can still go to */
export interface LeftPlace {
  segmentIndex: number;
  word: number;
  /** It was reached on another device, which this one didn't know when it read on */
  elsewhere?: true;
}

/** Where a reader is in a paper */
export interface ReadingPosition {
  segmentIndex: number;
  /** Index into the segment's spokenText split on whitespace */
  word: number;
  /** When the reader was there, as a time stamp of their device */
  at: number;
  page?: PagePlace;
  /** Where the reader was before a jump, until they go back or stay */
  leftAt?: LeftPlace;
  /** The edition of the text that these places are in. Missing in the first. */
  edition?: number;
}

export type Shelf = 'want' | 'reading' | 'read' | 'dropped';

/** What the reader keeps about a paper. Days are local calendar days, as YYYY-MM-DD. */
export interface PaperReading {
  /** Missing until the paper is first started or shelved; see shelfOf */
  shelf?: Shelf;
  /** 0.5 to 5, in halves */
  rating?: number;
  startedOn?: string;
  finishedOn?: string;
  tags?: string[];
  /** When the paper was last opened, as a time stamp. Missing until then; see lastOpened */
  openedAt?: number;
}

/** Fields to change. Null removes one. */
export type ReadingPatch = { [K in keyof PaperReading | 'publishedOn']?: PaperDocument[K] | null };

export interface ReadBy {
  /** arXiv's web page, a PDF or a Word file */
  from: 'html' | 'pdf' | 'word';
  version: number;
}

export interface PaperDocument extends PaperReading {
  id: string;
  ownerId: string;
  title: string;
  authors: string;
  venue: string;
  /**
   * YYYY, YYYY-MM or YYYY-MM-DD, as exact as it is known. Empty when it was looked for and not found, and
   * missing until then; see publishedOf
   */
  publishedOn?: string;
  abstract: string;
  /** 'pdf' is any uploaded file, Word documents included; `sourceRef` is its name, and the library names it after the title */
  sourceType: 'pdf' | 'arxiv';
  sourceRef: string;
  pageCount: number;
  status: 'compiling' | 'ready' | 'error';
  mathMode: MathMode;
  figureInterludes: boolean;
  chapters: PaperChapter[];
  symbolRegistry: SymbolEntry[];
  pronunciationGlossary: PronunciationEntry[];
  segments: PaperSegment[];
  unread?: UnreadText[];
  /** When the library saved this text, which tells whether a kept copy is current */
  textRev?: number;
  /** Goes up by one whenever the paper is read again. Missing in the first. */
  edition?: number;
  /** What the text was read from and by which version of the app. Missing in papers added before this was kept. */
  readBy?: ReadBy;
  estimatedDurationMs: number;
  progressSegmentIndex: number;
  /** The exact place, for papers read since it is kept. Its segment is progressSegmentIndex. */
  position?: ReadingPosition;
  createdAt: number;
  updatedAt: number;
  isSample?: boolean;
}

/** A word on the page: the segment's number, and the word's among those shown */
export type NoteSpot = [segment: number, word: number];
/** Where a note belongs: from one word up to and including another, or a block that isn't read aloud */
export type NotePlace = { from: NoteSpot; to: NoteSpot } | { block: string };

/** A highlight, a note, or both */
export interface PaperNote {
  id: string;
  paperId: string;
  /** The highlighted text, with its mathematics between dollar signs */
  quote: string;
  /** Empty for a plain highlight */
  note: string;
  place?: NotePlace;
  /** The section it was in, when the paper was read again since and its words weren't found with certainty */
  wasIn?: string;
  /** How it was made, when it wasn't typed: a voice note, or said in a call */
  via?: 'voice' | 'call';
  /** Set when the AI wrote it, and not the reader */
  by?: 'ai';
  /** The AI reader that wrote it, when it was one of those that read along, and its name */
  lab?: LabId;
  labName?: string;
  /** The note this one answers. It stands with that one, at the same place. */
  replyTo?: string;
  /** The reader's exact words, when `note` is a tidied version of them */
  said?: string;
  callId?: string;
  /** The reader asked for it to go to their coding agents */
  forAgents?: boolean;
  /** The question whose answer left this note, and the project it was asked across */
  exchangeId?: string;
  projectId?: string;
  /** What a note by the AI rests on */
  sources?: ExchangeSource[];
  createdAt: number;
  updatedAt: number;
}

/** How far an AI lab is with a paper */
export interface LabState {
  lab: LabId;
  /** When it had read the paper and left its notes, 0 before */
  readAt: number;
  /** The time of the latest note by others that it has read */
  heardAt: number;
}

/** What an answer cites */
export interface ExchangeSource {
  /** How the answer names it, such as S3 */
  key: string;
  /** `call` was said in a voice call, and `check` is what a background check found. `outside` is a page or paper that isn't in the library, and has a `url` in place of a `paperId` */
  kind: 'passage' | 'note' | 'question' | 'call' | 'check' | 'outside';
  paperId?: string;
  title: string;
  /** The section, figure or equation */
  label: string;
  /** A segment's number, or the key of a block */
  at?: string;
  /** The start of the text the model was given */
  quote?: string;
  url?: string;
  doi?: string;
}

/** A question and its answer. One about a paper has `paperId`, one across a project `projectId`. */
export interface Exchange {
  id: string;
  /** The language model that answered */
  model: string;
  question: string;
  answer: string;
  paperId?: string;
  projectId?: string;
  /** The passage that was open, with its text */
  segmentIndex?: number;
  placeLabel?: string;
  quote?: string;
  sources?: ExchangeSource[];
  createdAt: number;
  /** Said in this call, not typed */
  callId?: string;
  /** What this piece of a call's background work found */
  findingId?: string;
}

export interface Project {
  id: string;
  name: string;
  /** Latest first */
  paperIds: string[];
  /** When each paper was put in, by its id */
  addedAt: Record<string, number>;
  createdAt: number;
  /** Also moves when a note, highlight or answer is saved on one of its papers */
  updatedAt: number;
}

export interface PaperAssetRecord {
  id?: string;
  ownerId: string;
  paperId: string;
  assetKey: string;
  kind: 'page' | 'figure' | 'table';
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
}

export interface PaperAudioRecord {
  id?: string;
  ownerId: string;
  paperId: string;
  segmentId: string;
  voiceId: string;
  modelId: string;
  mimeType: string;
  audioBase64: string;
  durationMs: number;
  wordTimings: WordTiming[];
  createdAt: number;
}

export interface UserSettings {
  /** Which key answers questions when there are several */
  llmProvider: 'openrouter' | 'gemini' | 'openai';
  openrouterApiKey: string;
  geminiApiKey: string;
  openaiApiKey: string;
  /** Who reads papers aloud. `device` sends no text anywhere. */
  readingVoice: 'fish' | 'elevenlabs' | 'device';
  fishVoiceId: string;
  elevenLabsApiKey: string;
  elevenLabsVoiceId: string;
  elevenLabsModelId: 'eleven_flash_v2_5' | 'eleven_multilingual_v2' | 'eleven_v3';
  mathMode: MathMode;
  figureInterludes: boolean;
  skipBoilerplate: boolean;
  playbackRate: number;
  /** Whether AI readers read along in every paper that is opened, and which of them don't take part */
  labsOn: boolean;
  labsOff: LabId[];
}

export interface CompileProgress {
  stage: 'idle' | 'reading' | 'rendering' | 'compiling' | 'saving' | 'done' | 'error';
  label: string;
  detail: string;
  percent: number;
}

export interface ServerKeyStatus {
  openrouter?: boolean;
  gemini: boolean;
  openai: boolean;
  elevenlabs: boolean;
}

export const ELEVENLABS_VOICES = [
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', style: 'Warm British lecturer' },
  { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam', style: 'Clear analytical narrator' },
  { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', style: 'Crisp seminar presenter' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', style: 'Articulate & conversational' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', style: 'Authoritative academic' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam', style: 'Modern explainer' },
] as const;

/** From Fish Audio's public voice library */
export const FISH_VOICES = [
  { id: '536d3a5e000945adb7038665781a4aca', name: 'Ethan' },
  { id: 'bf322df2096a46f18c579d0baa36f41d', name: 'Adrian' },
  { id: 'c5f56a6cc2ec4fa8920cb4c5889a3fb7', name: 'Atlas' },
  { id: '933563129e564b19a115bedd57b7406a', name: 'Aria' },
  { id: 'b545c585f631496c914815291da4e893', name: 'Nova' },
  { id: 'bebd3797a58b4b3d9934bf86776b7d2b', name: 'Poppy' },
] as const;

export const DEFAULT_SETTINGS: UserSettings = {
  llmProvider: 'openrouter',
  openrouterApiKey: '',
  geminiApiKey: '',
  openaiApiKey: '',
  readingVoice: 'fish',
  fishVoiceId: FISH_VOICES[0].id,
  elevenLabsApiKey: '',
  elevenLabsVoiceId: 'JBFqnCBsd6RMkjVDRZzb',
  elevenLabsModelId: 'eleven_flash_v2_5',
  mathMode: 'professor',
  figureInterludes: false,
  skipBoilerplate: true,
  playbackRate: 1.0,
  labsOn: false,
  labsOff: [],
};
