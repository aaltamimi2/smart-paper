import { useEffect, useState } from 'react';
import { Check, MicVocal, X } from 'lucide-react';
import type { Annotations, Recording } from '../../lib/annotate/useAnnotations';
import { formatTimeMs } from '../../lib/mathSpeech';
import { LevelBars } from './PaperNotes';
import './notes.css';

interface VoiceNoteButtonProps {
  annotations: Pick<Annotations, 'recording' | 'speak' | 'stopSpeaking'>;
  className?: string;
  disabled?: boolean;
}

/** Leaves a voice note at the sentence being read. The paper waits, and goes on by itself afterwards. */
export function VoiceNoteButton({ annotations, className, disabled }: VoiceNoteButtonProps) {
  const { recording, speak, stopSpeaking } = annotations;
  return (
    <button
      type="button"
      className={className}
      aria-pressed={Boolean(recording)}
      aria-label={recording ? 'Finish the voice note' : 'Voice note here'}
      title={recording ? 'Finish the voice note' : 'Voice note here'}
      disabled={disabled}
      onClick={() => (recording ? stopSpeaking() : speak())}
    >
      <MicVocal size={19} />
    </button>
  );
}

interface VoiceNoteStripProps {
  recording: Recording;
  onDone: () => void;
  onCancel: () => void;
}

/** Shown while a voice note is being recorded */
export function VoiceNoteStrip({ recording, onDone, onCancel }: VoiceNoteStripProps) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="voice-note" role="status">
      <LevelBars meter={recording.meter} />
      <span className="voice-note-text">
        <strong>Your note</strong> {formatTimeMs(Math.max(0, now - recording.since))}
      </span>
      <button type="button" className="round-btn" onClick={onCancel} aria-label="Throw this voice note away">
        <X size={18} />
      </button>
      <button type="button" className="btn btn-primary" onClick={onDone}>
        <Check size={16} />
        Done
      </button>
    </div>
  );
}
