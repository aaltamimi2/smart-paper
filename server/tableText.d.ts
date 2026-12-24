import type { PaperSegment } from '../src/types/paper';

export function isTable(segment: PaperSegment): boolean;
export function captionOf(segment: PaperSegment): string;
export function tablePassages(segment: PaperSegment, length?: number): string[];
export function tableForModel(segment: PaperSegment): string;

/** The rows of a table as a model reads them: "Gel: Salt; Time (h): 31.5" */
export function tableLines(table: { rows: string[][]; headers: number[] }): string[];
