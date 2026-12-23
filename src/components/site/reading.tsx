import { createContext, useContext } from 'react';
import type { PaperDocument, ReadingPatch } from '../../types/paper';

interface Reading {
  /** The whole library */
  papers: PaperDocument[];
  /** Papers to read, by year */
  goals: Record<number, number>;
  onChange: (paper: PaperDocument, patch: ReadingPatch) => void;
  onSetGoal: (year: number, target: number) => void;
}

/** Shelves, ratings and goals, for any screen that shows or changes them. */
export const ReadingContext = createContext<Reading>({
  papers: [],
  goals: {},
  onChange: () => {},
  onSetGoal: () => {},
});

export const useReading = () => useContext(ReadingContext);
