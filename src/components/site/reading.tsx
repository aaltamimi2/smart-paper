import { createContext, useContext } from 'react';
import type { PaperDocument, ReadingPatch } from '../../types/paper';

interface Reading {
  /** The whole library */
  papers: PaperDocument[];
  /** Papers to read, by year */
  goals: Record<number, number>;
  /** False until the library has said what the goals are */
  hasGoals: boolean;
  onChange: (paper: PaperDocument, patch: ReadingPatch) => void;
  onSetGoal: (year: number, target: number) => void;
  /** Marks a paper as finished by hand, or shows how it was finished. Missing where nothing can be changed. */
  onFinish?: (paper: PaperDocument) => void;
}

/** Shelves, ratings and goals, for any screen that shows or changes them. */
export const ReadingContext = createContext<Reading>({
  papers: [],
  goals: {},
  hasGoals: false,
  onChange: () => {},
  onSetGoal: () => {},
});

export const useReading = () => useContext(ReadingContext);
