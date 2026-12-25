// What refers to a passage of a paper by its number, and how it goes along when the paper is read again.
// `to` is a mover (src/lib/again/moves.ts), which knows where every word of the old text is in the new one.

/** The pictures an answer shows: ![Figure 2](figure:14), with the number of the passage */
const FIGURE = /!\[([^\]\n]*)\]\(figure:(\d+)\)/g;

export const movedText = (text, to) =>
  typeof text === 'string'
    ? text.replace(FIGURE, (_, name, at) => {
        const now = to.source(at);
        return now === null ? `(${name})` : `![${name}](figure:${now})`;
      })
    : text;

/** Sources can be about other papers, whose places stay as they are. One that is gone keeps its words. */
export const movedSources = (sources, paperId, to) =>
  sources.map((source) => {
    if (source?.paperId !== paperId || typeof source.at !== 'string') return source;
    const { at, ...rest } = source;
    const now = to.source(at);
    return now === null ? rest : { ...rest, at: now };
  });

/** What is stored as the place of a note. For one that isn't found with certainty, the section it was in. */
export const movedPlace = (place, to) => to.place(place) ?? { wasIn: to.sectionOf(place).slice(0, 200) };

/** A saved call, or parts of one. Only a call about this paper has places in it, but any can have sources there. */
export function movedCall(call, paperId, to, isAboutIt) {
  const moved = (said) => {
    if (!said || typeof said !== 'object') return said;
    const { place, sources } = said;
    const hasPlace = isAboutIt && Number.isInteger(place?.segmentIndex) && Number.isInteger(place?.word);
    const { segmentIndex, word } = hasPlace ? to.spot(place.segmentIndex, place.word) : {};
    return {
      ...said,
      ...(isAboutIt ? { text: movedText(said.text, to) } : {}),
      ...(hasPlace ? { place: { ...place, segmentIndex, word } } : {}),
      ...(Array.isArray(sources) ? { sources: movedSources(sources, paperId, to) } : {}),
    };
  };
  return { ...call, turns: call.turns.map(moved), findings: call.findings.map(moved) };
}

/** No passage has this number, so the film goes on without the paper beside it */
const GONE = -1;

/**
 * A film goes on showing the pictures it was written about: its panels and circles are measured on them.
 * Making it anew costs AI credit, which is for the reader to decide.
 */
export function movedFilm(film, to, segments) {
  const passage = (at) => Number(to.source(String(at)) ?? GONE);
  const moved = (sources = []) => sources.map((s) => ({ ...s, segment: passage(s.segment) })).filter((s) => s.segment !== GONE);
  return {
    ...film,
    claims: film.claims.map((claim) => ({ ...claim, sources: moved(claim.sources) })),
    scenes: film.scenes.map((scene) => {
      const picture = scene.kind === 'figure' ? (scene.picture ?? segments[scene.segment]?.assetKey) : undefined;
      return {
        ...scene,
        ...('segment' in scene ? { segment: passage(scene.segment) } : {}),
        ...(picture ? { picture } : {}),
        ...(scene.source ? { source: { ...scene.source, segment: passage(scene.source.segment) } } : {}),
        beats: scene.beats.map((beat) => ({ ...beat, sources: moved(beat.sources) })),
      };
    }),
  };
}

export const picturesOfFilm = (film) => film.scenes.flatMap((s) => (s.picture ? [s.picture] : []));
