// A long made-up paper. Every run writes the same words, so a failure can be repeated.

const WORDS =
  'the model learns a shared representation of molecular structure from simulation data and predicts forces energies and transition rates with an error that falls steadily as more trajectories are added while remaining stable over long times'.split(
    ' '
  );
const PARTS = 8;
const WORDS_PER_MS = 2.6 / 1000;

function createDice(seed) {
  let state = seed;
  return (sides) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state % sides;
  };
}

function writeSentence(dice) {
  const words = Array.from({ length: 9 + dice(16) }, () => WORDS[dice(WORDS.length)]);
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  // Words that are said in more or fewer pieces than they are printed in
  if (dice(3) === 0) words[4] = '1,024';
  if (dice(4) === 0) words[6] = 'state-of-the-art';
  return `${words.join(' ')}.`;
}

/** Eight parts, each a heading and eight passages, of which the fifth is an equation; then a reference list. */
function writeBody() {
  const dice = createDice(7);
  const segments = [];
  const chapters = [];
  for (let part = 0; part < PARTS; part++) {
    const start = segments.length;
    const title = `Part ${part + 1}`;
    const add = (type, text, more) =>
      segments.push({
        id: `seg_${segments.length}`,
        index: segments.length,
        chapterId: `ch${part}`,
        chapterTitle: title,
        pageNumber: part + 1,
        type,
        displayText: text,
        spokenText: text,
        ...more,
      });
    add('heading', `${part + 1} ${title}`, { headingLevel: 1 });
    for (let i = 0; i < 8; i++) {
      if (i === 4) {
        const spokenText = 'The energy equals the mass times the speed of light squared, which is the familiar result.';
        add('equation', 'E = mc^2', { latex: 'E = mc^2', spokenText });
      } else {
        const text = Array.from({ length: 3 + dice(3) }, () => writeSentence(dice)).join(' ');
        // Two passages make one paragraph
        add('prose', text, { blockId: `b${part}_${i >> 1}` });
      }
    }
    chapters.push({ id: `ch${part}`, title, startSegmentIndex: start, endSegmentIndex: segments.length - 1 });
  }
  const unread = Array.from({ length: 30 }, (_, i) => ({
    afterSegmentIndex: segments.length - 1,
    kind: 'reference',
    text: `[${i + 1}] A. Author, ${writeSentence(dice)}`,
  }));
  return { segments: segments.map(timed), chapters, unread };
}

function timed(segment) {
  return { ...segment, estimatedDurationMs: Math.round(segment.spokenText.split(' ').length / WORDS_PER_MS) };
}

const BODY = writeBody();

/** The last passage of the long paper */
export const LAST = BODY.segments.length - 1;

export function longPaper(id, more) {
  return paper(id, BODY, more);
}

/** Three passages of a few words that claim to last `minutes`, for tests that play a paper to its end. */
export function shortPaper(id, { minutes = 30, ...more } = {}) {
  const segments = [0, 1, 2].map((index) => {
    const text = `Passage ${index + 1} of ${id} has only a few words.`;
    return {
      id: `seg_${index}`,
      index,
      chapterId: 'c',
      chapterTitle: 'Introduction',
      type: 'prose',
      pageNumber: 1,
      displayText: text,
      spokenText: text,
      estimatedDurationMs: (minutes * 60_000) / 3,
    };
  });
  const chapters = [{ id: 'c', title: 'Introduction', startSegmentIndex: 0, endSegmentIndex: 2 }];
  return paper(id, { segments, chapters, unread: [] }, more);
}

function paper(id, { segments, chapters, unread }, more) {
  return {
    id,
    title: `A made-up paper, ${id}`,
    authors: 'A. Author, B. Author',
    venue: '',
    abstract: '',
    sourceType: 'pdf',
    sourceRef: `${id}.pdf`,
    pageCount: PARTS,
    status: 'ready',
    mathMode: 'professor',
    figureInterludes: false,
    chapters,
    symbolRegistry: [],
    pronunciationGlossary: [],
    segments,
    unread,
    estimatedDurationMs: segments.reduce((sum, s) => sum + s.estimatedDurationMs, 0),
    progressSegmentIndex: 0,
    createdAt: 1,
    updatedAt: 1,
    ...more,
  };
}
