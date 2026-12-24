// Explainer films

import { StoreError } from './store.js';

const stateOf = ({ film, work }) => (work ? { film: null, progress: { done: 0, doing: 'Reading the paper' } } : { film, progress: null });

/** The film of a paper, or how far the one that is being made is */
export async function getFilm({ store, ownerId, paperId }) {
  return stateOf(await store.getFilm(ownerId, paperId));
}

/** Does the next step of a film */
export async function takeFilmStep() {
  throw new StoreError(501, 'Films can’t be made yet.');
}
