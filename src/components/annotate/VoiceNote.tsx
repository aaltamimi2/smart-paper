import { useEffect, useState } from 'react';
import { Check, MicVocal, X } from 'lucide-react';
import type { Annotations, Recording } from '../../lib/annotate/useAnnotations';
import { formatTimeMs } from '../../lib/mathSpeech';
import { LevelBars } from './PaperNotes';
import './notes.css';

interface VoiceNoteButtonProps {
  annotations: Pick<Annotations, 'recording' | 'speak' | 'stopSpeaking'>;
}

/** Leaves a voice note at the sentence being read. The paper waits, and goes on by itself afterwards. */
export function VoiceNoteButton({ annotations }: VoiceNoteButtonProps) {
  const { recording, speak, stopSpeaking } = annotations;
  return (
    <button
      type="button"
      className="pb-tool"
      aria-pressed={Boolean(recording)}
      aria-label={recording ? 'Finish the voice note' : 'Voice note here'}
      title={recording ? 'Finish the voice note' : 'Voice note here'}
      onClick={() => (recording ? stopSpeaking() : speak())}
    >
      <MicVocal size={19} />
    </button>
  );
}

interface VoiceNoteStripProps {
  annotations: Pick<Annotations, 'stopSpeaking' | 'cancelSpeaking'>;
  recording: Recording;
}

/** Shown while a voice note is being recorded */
export function VoiceNoteStrip({ annotations, recording }: VoiceNoteStripProps) {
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
      <button type="button" className="pb-tool" onClick={annotations.cancelSpeaking} aria-label="Throw this voice note away">
        <X size={18} />
      </button>
      <button type="button" className="btn btn-primary btn-sm" onClick={annotations.stopSpeaking}>
        <Check size={16} />
        Done
      </button>
    </div>
  );
}
