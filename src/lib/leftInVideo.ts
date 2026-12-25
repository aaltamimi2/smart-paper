import { dropKept, readKept, writeKept } from './kept';

const STORAGE_KEY = 'smart_paper_left_in_video_v1';
const MAX_KEPT = 200;

function load(): string[] {
  const kept = readKept<unknown>(STORAGE_KEY, []);
  return Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : [];
}

/** Whether this device last showed the paper in Watch. Any other paper opens in Read. */
export const wasLeftInVideo = (paperId: string): boolean => load().includes(paperId);

export function keepLeftInVideo(paperId: string, isVideo: boolean): void {
  const kept = load();
  if (kept.includes(paperId) === isVideo) return;
  const others = kept.filter((id) => id !== paperId);
  writeKept(STORAGE_KEY, isVideo ? [paperId, ...others].slice(0, MAX_KEPT) : others);
}

export function forgetLeftInVideo(): void {
  dropKept(STORAGE_KEY);
}
