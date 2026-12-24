import { MessageCircle } from 'lucide-react';
import type { ExchangeSource } from '../../types/paper';
import { splitPictures } from '../../lib/answer';
import { readQuestion } from '../../lib/question';
import { topicKey, type AskedThread, type AskedTopic } from '../../lib/reader/asked';
import type { FigureAt } from '../../lib/usePaperPictures';
import { AnswerText } from '../AnswerText';

interface AskedCardsProps {
  threads: AskedThread[];
  /** What the open chat is about. It stands where the card would be. */
  open: AskedTopic | null;
  figureAt?: FigureAt;
  onOpen: (topic: AskedTopic) => void;
  onOpenSource?: (source: ExchangeSource) => void;
}

/** What was asked about the paper, in the margin beside the words it was about. Pictures always show in full. */
export function AskedCards({ threads, open, figureAt, onOpen, onOpenSource }: AskedCardsProps) {
  const openKey = open && topicKey(open);
  return threads.map(({ id, topic, exchanges }) => {
    const last = exchanges[exchanges.length - 1];
    const { words } = splitPictures(last.answer);
    // A structure asked for earlier stays, also when the talk went on
    const pictures = [...new Set(exchanges.flatMap((e) => splitPictures(e.answer).pictures.split('\n')))].join('\n').trim();
    return (
      <aside
        key={id}
        className="rd-note is-by-ai rd-asked"
        data-note-id={id}
        data-open={topicKey(topic) === openKey || undefined}
        aria-label="A question of yours, with its answer"
        onClick={(e) => {
          if (window.getSelection()?.isCollapsed === false || (e.target as Element).closest('button, a, dialog')) return;
          onOpen(topic);
        }}
      >
        <button type="button" className="rd-asked-open" onClick={() => onOpen(topic)} title="Open, or ask more">
          <MessageCircle size={13} aria-hidden="true" />
          <span>{readQuestion(last.question).question}</span>
        </button>
        {words && (
          <div className="rd-asked-words">
            <AnswerText answer={words} sources={last.sources} onOpenSource={onOpenSource} foldSources />
          </div>
        )}
        {pictures && <AnswerText answer={pictures} figureAt={figureAt} />}
        {exchanges.length > 1 && <span className="rd-asked-more">{exchanges.length} questions here</span>}
      </aside>
    );
  });
}
