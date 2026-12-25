import { useEffect, useRef, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import { getStandaloneBrowserUrl } from '../../lib/firebase';
import { isWordFile } from '../../lib/wordFile';

interface AuthNoticeProps {
  notice: { message: string; showStandaloneLink?: boolean };
  onDismiss: () => void;
}

export function AuthNotice({ notice, onDismiss }: AuthNoticeProps) {
  return (
    <div className="notice" role="alert">
      <span>{notice.message}</span>
      {notice.showStandaloneLink && (
        <a href={getStandaloneBrowserUrl()} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
          Open in browser
        </a>
      )}
      <button type="button" className="round-btn" onClick={onDismiss} aria-label="Dismiss">
        <X size={18} />
      </button>
    </div>
  );
}

/** Accepts a PDF or a Word file dropped anywhere on the page, or several where `onUploadFiles` takes them. */
export function DropAnywhere({ disabled, onUploadFile, onUploadFiles, onRefuse }: { disabled: boolean; onUploadFile: (file: File) => void; onUploadFiles?: (files: File[]) => void; onRefuse: (why: string) => void }) {
  const [dragging, setDragging] = useState(false);
  const handlers = useRef({ disabled, onUploadFile, onUploadFiles, onRefuse });
  handlers.current = { disabled, onUploadFile, onUploadFiles, onRefuse };

  useEffect(() => {
    let depth = 0;
    const hasFile = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFile(e)) return;
      depth += 1;
      setDragging(!handlers.current.disabled);
    };
    const leave = (e: DragEvent) => {
      if (!hasFile(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => hasFile(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFile(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []).filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf') || isWordFile(f)
      );
      const { disabled, onUploadFile, onUploadFiles, onRefuse } = handlers.current;
      if (!files.length) onRefuse('Smart Paper takes PDF and Word files. That file is neither.');
      else if (disabled) onRefuse('Another paper is still being added. Drop this one again when that is done.');
      else if (onUploadFiles) onUploadFiles(files);
      else if (files.length > 1) onRefuse('Smart Paper takes one file at a time. Drop them one after another.');
      else onUploadFile(files[0]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  if (!dragging) return null;
  return (
    <div className="drop-anywhere">
      <FileUp size={40} />
      <strong>{onUploadFiles ? 'Drop the PDFs to add them' : 'Drop the file to add it'}</strong>
    </div>
  );
}
