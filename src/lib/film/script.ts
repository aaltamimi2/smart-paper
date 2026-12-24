import type { Film, FilmBeat, FilmScene } from '../../types/film.ts';

/** A beat and where it stands in the film. The voice reads the beats one after another, as it reads a paper's passages. */
export interface PlacedBeat {
  beat: FilmBeat;
  scene: FilmScene;
  sceneIndex: number;
  /** Its place within the scene */
  inScene: number;
}

export function beatsOf(film: Film): PlacedBeat[] {
  return film.scenes.flatMap((scene, sceneIndex) => scene.beats.map((beat, inScene) => ({ beat, scene, sceneIndex, inScene })));
}

export const wordsOf = (say: string): string[] => say.split(/\s+/).filter(Boolean);

const plain = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The number of the word of `say` at which a cue comes, 0 when it has none, or -1 when its words aren't there */
export function cueWord(say: string, at?: string): number {
  if (!at?.trim()) return 0;
  const words = wordsOf(say).map(plain);
  const wanted = wordsOf(at).map(plain);
  return words.findIndex((_, i) => wanted.every((w, k) => words[i + k] === w));
}
