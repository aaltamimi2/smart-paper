import { useRef, useState } from 'react';
import { ArrowRight, FileUp } from 'lucide-react';
import type { MathMode, UserSettings } from '../../types/paper';
import { readArxivId } from '../../lib/paperView';
import { Sheet } from './Sheet';

interface AddSheetProps {
  settings: UserSettings;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onUploadPdf: (file: File) => void;
  onImportArxiv: (input: string) => void;
  onClose: () => void;
}

const MATH_MODES: { id: MathMode; label: string; hint: string }[] = [
  { id: 'professor', label: 'Professor', hint: 'Says what an equation means, as in a lecture.' },
  { id: 'guided', label: 'Guided', hint: 'Walks through an equation one term at a time.' },
  { id: 'strict', label: 'Strict', hint: 'Reads the symbols exactly as written.' },
];

export function AddSheet({ settings, onUpdateSettings, onUploadPdf, onImportArxiv, onClose }: AddSheetProps) {
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState('');

  const submitLink = (e: React.FormEvent) => {
    e.preventDefault();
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
        <button type="submit" className="round-btn round-accent" disabled={!link.trim()} aria-label="Add from arXiv">
          <ArrowRight size={20} />
        </button>
      </form>
      {problem && (
        <p id="arxiv-problem" className="field-problem" role="alert">
          {problem}
        </p>
      )}

      <input
        ref={fileInput}
        id="pdf-file-input"
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          onClose();
          onUploadPdf(file);
        }}
      />
      <button type="button" className="pick-file" onClick={() => fileInput.current?.click()}>
        <FileUp size={26} />
        <strong>Choose a PDF</strong>
        <span className="only-wide">You can also drop one anywhere on the page.</span>
      </button>

      <fieldset className="choice">
        <legend>How equations are read</legend>
        <div className="pill-switch">
          {MATH_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              aria-pressed={settings.mathMode === mode.id}
              onClick={() => onUpdateSettings({ mathMode: mode.id })}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <p className="quiet">{MATH_MODES.find((m) => m.id === settings.mathMode)?.hint}</p>
      </fieldset>

      <label className="switch-row">
        <span>
          Describe figures
          <small>Adds a short walkthrough after each caption.</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.figureInterludes}
          onChange={(e) => onUpdateSettings({ figureInterludes: e.target.checked })}
        />
      </label>
      <label className="switch-row">
        <span>
          Skip references
          <small>Leaves the reference list out of the audio.</small>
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
