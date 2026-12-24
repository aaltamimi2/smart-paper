const STORAGE_KEY = 'smart_paper_left_in_video_v1';
const MAX_KEPT = 200;

function load(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Whether this device last showed the paper in Video. Any other paper opens in Read. */
export const wasLeftInVideo = (paperId: string): boolean => load().includes(paperId);

export function keepLeftInVideo(paperId: string, isVideo: boolean): void {
  const kept = load();
  if (kept.includes(paperId) === isVideo) return;
  const others = kept.filter((id) => id !== paperId);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(isVideo ? [paperId, ...others].slice(0, MAX_KEPT) : others));
  } catch {
    // Without storage, papers open in Read
  }
}

export function forgetLeftInVideo(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored
  }
}
