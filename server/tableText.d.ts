import type { PaperSegment } from '../src/types/paper';

export function isTable(segment: PaperSegment): boolean;
export function captionOf(segment: PaperSegment): string;
export function tablePassages(segment: PaperSegment, length?: number): string[];
export function tableForModel(segment: PaperSegment): string;
