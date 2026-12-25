// A made-up film of the long paper. Each beat is one sentence that no other has, so what the voice says tells the place.

import { longPaper } from './paper.js';

const { segments } = longPaper('');
/** Words `from` to `to` of a passage of the long paper */
export const source = (segment, from = 0, to = from + 6) => ({ segment, quote: segments[segment].displayText.split(' ').slice(from, to).join(' ') });

/** The passage and the words that the last beat of the first chapter rests on */
export const LOOKED_UP = source(20, 8, 15);

export const FILM = {
  version: 1,
  title: 'Can a small model learn how molecules move?',
  claims: [{ text: 'The error falls as trajectories are added.', sources: [source(1)] }],
  model: 'made up',
  scenes: [
    {
      id: 's1',
      chapter: 'The question',
      beats: [{ say: 'Molecules never sit still, and it takes a very long computer simulation to follow them for even a moment.', sources: [source(1)] }],
      kind: 'title',
    },
    {
      id: 's2',
      chapter: 'The question',
      kind: 'statement',
      text: 'One model could stand in for all those simulations',
      strong: ['One model'],
      beats: [{ say: 'The authors ask whether one small model could stand in for all of those slow and expensive runs instead.', sources: [LOOKED_UP] }],
    },
    {
      id: 's3',
      chapter: 'The test',
      kind: 'board',
      board: 'plan',
      style: 'steps',
      heading: 'How they put it to the test',
      items: [{ title: 'Learn from short runs' }, { title: 'Predict the long ones' }],
      beats: [
        { say: 'First they let it learn from short runs only, which are cheap and quick to make on any machine.', sources: [source(30)], cues: [{ do: 'show', item: 0 }] },
        { say: 'Then it had to predict the long ones, which it had never been shown before that day.', sources: [source(33)], cues: [{ do: 'show', item: 1 }] },
      ],
    },
    {
      id: 's4',
      chapter: 'The answer',
      kind: 'numbers',
      heading: 'The error with more runs',
      items: [{ value: 9, text: '9 units', label: 'Ten runs' }, { value: 3, text: '3 units', label: 'A hundred runs' }],
      beats: [{ say: 'With ten times as many runs the error dropped to one third, and it kept on dropping after that.', sources: [source(46)], cues: [{ do: 'show', item: 0 }, { do: 'show', item: 1 }] }],
    },
    {
      id: 's5',
      chapter: 'The answer',
      kind: 'quote',
      source: source(48),
      beats: [{ say: 'So the answer is yes, as long as enough different examples go into it at the start.', sources: [source(48)] }],
    },
  ],
};

const BEATS = FILM.scenes.flatMap((s) => s.beats.map((b) => b.say));
export const LAST_BEAT = BEATS.length - 1;

/** The beat and the word of something the voice said, or null when it is not from the film */
export function placeInFilm({ text, word }) {
  for (const [beat, say] of BEATS.entries()) {
    const at = say.indexOf(text);
    if (at >= 0) return { beat, word: say.slice(0, at).split(' ').length - 1 + word };
  }
  return null;
}

/** Numbers the words of the film from its beginning */
export const filmWord = ({ beat, word }) => BEATS.slice(0, beat).reduce((sum, say) => sum + say.split(' ').length, 0) + word;
