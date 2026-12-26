import { useState, type FormEvent } from 'react';
import { addTopics, MAX_TOPICS } from '../../lib/feed/articles';

/** Takes topics to follow, several at once if they are separated by commas */
export function TopicForm({ topics, onChange }: { topics: string[]; onChange: (topics: string[]) => void }) {
  const [text, setText] = useState('');
  const [refused, setRefused] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = addTopics(topics, text);
    setRefused(!next);
    if (!next) return;
    onChange(next);
    setText('');
  };
  return (
    <form className="topic-form" onSubmit={submit}>
      <div className="search-row">
        <label className="search-field">
          <input
            type="text"
            autoCapitalize="off"
            placeholder="martini, MD"
            aria-label="Topics to follow, separated by commas"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setRefused(false);
            }}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={!text.trim()}>
          Follow
        </button>
      </div>
      {refused && (
        <p className="field-problem" role="alert">
          Use letters, numbers and spaces, 2 to 60 of them in each topic, and up to {MAX_TOPICS} topics.
        </p>
      )}
    </form>
  );
}
