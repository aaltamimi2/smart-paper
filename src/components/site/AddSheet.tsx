import { useRef, useState } from 'react';
import { ArrowRight, FileUp } from 'lucide-react';
import type { Project, UserSettings } from '../../types/paper';
import { plural, readArxivIds, readChemrxivLink } from '../../lib/paperView';
import { ChemrxivHint } from './ChemrxivHint';
import { WORD_ACCEPT } from '../../lib/wordFile';
import { Sheet } from './Sheet';

interface AddSheetProps {
  settings: UserSettings;
  /** The project that is open. The paper goes into it unless the reader says no. */
  project?: Project;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onUploadFile: (file: File, projectId: string | null) => void;
  onImportArxiv: (input: string, projectId: string | null) => void;
  onClose: () => void;
}

/** A web address or a DOI, and not a title */
const isLink = (text: string) => /^\s*(https?:\/\/|www\.|doi:|10\.\d{4,}\/)|^\s*[\w-]+(\.[\w-]+)+\/\S*\s*$/i.test(text);

export function AddSheet({ settings, project, onUpdateSettings, onUploadFile, onImportArxiv, onClose }: AddSheetProps) {
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState('');
  const [isInto, setInto] = useState(true);
  const into = project && isInto ? project.id : null;
  const chemrxiv = readChemrxivLink(link);
  const arxivIds = readArxivIds(link);

  const submitLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (chemrxiv) return;
    if (arxivIds.length === 0) {
      setProblem(
        isLink(link)
          ? 'Only arXiv papers can be added by their link. Open the page, save the paper’s PDF, then add that file below.'
          : 'That is not an arXiv link or number. Paste one like 1706.03762, or save the paper’s PDF and add that file below.'
      );
      return;
    }
    onClose();
    onImportArxiv(link.trim(), into);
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
          placeholder="Paste arXiv links or IDs"
          aria-label="arXiv links or IDs"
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

      {arxivIds.length > 1 && !chemrxiv && (
        <p className="quiet" role="status">
          {plural(arxivIds.length, 'paper')} from arXiv, added one after the other.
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
          onUploadFile(file, into);
        }}
      />
      <button type="button" className="pick-file" onClick={() => fileInput.current?.click()}>
        <FileUp size={26} />
        <strong>Choose a PDF or Word file</strong>
        <span className="only-wide">You can also drop one anywhere on the page.</span>
      </button>

      {project && (
        <label className="switch-row">
          <span>
            Add to “{project.name}”
            <small>The project you have open.</small>
          </span>
          <input type="checkbox" role="switch" checked={isInto} onChange={(e) => setInto(e.target.checked)} />
        </label>
      )}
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
