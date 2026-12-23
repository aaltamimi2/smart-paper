import { useRef, useState } from 'react';
import { ArrowRight, FileUp } from 'lucide-react';
import type { UserSettings } from '../../types/paper';
import { readArxivId, readChemrxivLink } from '../../lib/paperView';
import { ChemrxivHint } from './ChemrxivHint';
import { WORD_ACCEPT } from '../../lib/wordProcessor';
import { Sheet } from './Sheet';

interface AddSheetProps {
  settings: UserSettings;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onUploadFile: (file: File) => void;
  onImportArxiv: (input: string) => void;
  onClose: () => void;
}

export function AddSheet({ settings, onUpdateSettings, onUploadFile, onImportArxiv, onClose }: AddSheetProps) {
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState('');
  const chemrxiv = readChemrxivLink(link);

  const submitLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (chemrxiv) return;
    if (!readArxivId(link)) {
      setProblem('That is not an arXiv link or ID. Try something like 1706.03762.');
      return;
    }
    onClose();
    onImportArxiv(link.trim());
  };

  return (
    <Sheet title="Add a paper" onClose={onClose}>
      <form className="link-field" onSubmit={submitLink}>
        <input
          id="arxiv-url-input"
          type="text"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="Paste an arXiv link or ID"
          aria-label="arXiv link or ID"
          aria-describedby={problem ? 'arxiv-problem' : undefined}
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            setProblem('');
          }}
        />
        <button type="submit" className="round-btn round-accent" disabled={!link.trim() || !!chemrxiv} aria-label="Add from arXiv">
          <ArrowRight size={20} />
        </button>
      </form>
      {problem && (
        <p id="arxiv-problem" className="field-problem" role="alert">
          {problem}
        </p>
      )}

      {chemrxiv && <ChemrxivHint page={chemrxiv} />}

      <input
        ref={fileInput}
        id="paper-file-input"
        type="file"
        accept={`application/pdf,.pdf,${WORD_ACCEPT}`}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          onClose();
          onUploadFile(file);
        }}
      />
      <button type="button" className="pick-file" onClick={() => fileInput.current?.click()}>
        <FileUp size={26} />
        <strong>Choose a PDF or Word file</strong>
        <span className="only-wide">You can also drop one anywhere on the page.</span>
      </button>

      <label className="switch-row">
        <span>
          Skip acknowledgements
          <small>They stay in the text, like the references, but are not read aloud.</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.skipBoilerplate}
          onChange={(e) => onUpdateSettings({ skipBoilerplate: e.target.checked })}
        />
      </label>
    </Sheet>
  );
}
