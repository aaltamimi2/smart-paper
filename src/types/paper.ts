export type MathMode = 'professor' | 'guided' | 'strict';
export type VisualMode = 'lecture' | 'paper';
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
  /** Shared by the segments cut from one paragraph, so they are set as one */
  blockId?: string;
  /** The paragraph resumes here after a displayed equation, so it isn't indented */
  continuesBlock?: boolean;
  /** 1 for a section, 2 for a subsection, 3 for anything deeper */
  headingLevel?: 1 | 2 | 3;
  /** Normalized [x, y, w, h] on the PDF page */
  cropBox?: [number, number, number, number];
  callouts?: FigureCallout[];
  estimatedDurationMs: number;
}

/** Text that is shown in the paper but not read aloud, such as the references */
export interface UnreadBlock {
  /** Index of the segment it follows, or -1 to come first */
  afterSegmentIndex: number;
  kind: 'heading' | 'prose' | 'reference' | 'footnote';
  text: string;
}

export interface PaperDocument {
  id: string;
  ownerId: string;
  title: string;
  authors: string;
  venue: string;
  abstract: string;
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
  unread?: UnreadBlock[];
  estimatedDurationMs: number;
  progressSegmentIndex: number;
  createdAt: number;
  updatedAt: number;
  isSample?: boolean;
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
  llmProvider: 'gemini' | 'openai';
  geminiApiKey: string;
  openaiApiKey: string;
  elevenLabsApiKey: string;
  elevenLabsVoiceId: string;
  elevenLabsModelId: 'eleven_flash_v2_5' | 'eleven_multilingual_v2' | 'eleven_v3';
  mathMode: MathMode;
  figureInterludes: boolean;
  skipBoilerplate: boolean;
  playbackRate: number;
}

export interface CompileProgress {
  stage: 'idle' | 'reading' | 'rendering' | 'compiling' | 'saving' | 'done' | 'error';
  label: string;
  detail: string;
  percent: number;
}

export interface ServerKeyStatus {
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

export const DEFAULT_SETTINGS: UserSettings = {
  llmProvider: 'gemini',
  geminiApiKey: '',
  openaiApiKey: '',
  elevenLabsApiKey: '',
  elevenLabsVoiceId: 'JBFqnCBsd6RMkjVDRZzb',
  elevenLabsModelId: 'eleven_flash_v2_5',
  mathMode: 'professor',
  figureInterludes: false,
  skipBoilerplate: true,
  playbackRate: 1.0,
};
