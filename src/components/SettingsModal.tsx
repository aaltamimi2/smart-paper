import { useState } from 'react';
import { X } from 'lucide-react';
import {
  ELEVENLABS_VOICES,
  type ServerKeyStatus,
  type UserSettings,
} from '../types/paper';

interface SettingsModalProps {
  settings: UserSettings;
  serverKeys: ServerKeyStatus;
  onSave: (next: UserSettings) => void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  serverKeys,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<UserSettings>(settings);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <form className="modal-card" onSubmit={handleSubmit}>
        <div className="modal-header">
          <h2 id="settings-title">Voice &amp; Compiler Settings</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        <div className="privacy-note">
          API keys are stored only in this browser and sent exclusively over HTTPS when compiling a
          paper or generating speech. They are never saved to your account database or repository.
        </div>

        <div className="field-group">
          <label htmlFor="elevenlabs-key">
            <span>ElevenLabs API Key</span>
            {serverKeys.elevenlabs && <span className="chip chip-sage">Server configured</span>}
          </label>
          <input
            id="elevenlabs-key"
            type="password"
            className="text-input"
            placeholder="sk_..."
            value={draft.elevenLabsApiKey}
            onChange={(e) => setDraft({ ...draft, elevenLabsApiKey: e.target.value.trim() })}
          />
          <p className="field-hint">
            Powers professor-grade narration with millisecond word timestamps for synchronized math
            highlighting. Without a key, Smart Paper uses built-in browser speech.
          </p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field-group">
            <label htmlFor="voice-select">Narrator Voice</label>
            <select
              id="voice-select"
              className="select-input"
              value={draft.elevenLabsVoiceId}
              onChange={(e) => setDraft({ ...draft, elevenLabsVoiceId: e.target.value })}
            >
              {ELEVENLABS_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.style}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="model-select">ElevenLabs Model</label>
            <select
              id="model-select"
              className="select-input"
              value={draft.elevenLabsModelId}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  elevenLabsModelId: e.target.value as UserSettings['elevenLabsModelId'],
                })
              }
            >
              <option value="eleven_flash_v2_5">Flash v2.5 (Fast &amp; low cost)</option>
              <option value="eleven_multilingual_v2">Multilingual v2 (Studio quality)</option>
              <option value="eleven_v3">Eleven v3 (Most expressive)</option>
            </select>
          </div>
        </div>

        <div className="field-group">
          <label htmlFor="llm-provider">Paper Compiler Model</label>
          <select
            id="llm-provider"
            className="select-input"
            value={draft.llmProvider}
            onChange={(e) =>
              setDraft({ ...draft, llmProvider: e.target.value as 'gemini' | 'openai' })
            }
          >
            <option value="gemini">Gemini 2.5 Flash (Recommended — native PDF vision)</option>
            <option value="openai">OpenAI GPT-4o mini</option>
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="gemini-key">
            <span>Gemini API Key</span>
            {serverKeys.gemini && <span className="chip chip-sage">Server configured</span>}
          </label>
          <input
            id="gemini-key"
            type="password"
            className="text-input"
            placeholder="AIza..."
            value={draft.geminiApiKey}
            onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value.trim() })}
          />
        </div>

        <div className="field-group">
          <label htmlFor="openai-key">
            <span>OpenAI API Key (Optional)</span>
            {serverKeys.openai && <span className="chip chip-sage">Server configured</span>}
          </label>
          <input
            id="openai-key"
            type="password"
            className="text-input"
            placeholder="sk-..."
            value={draft.openaiApiKey}
            onChange={(e) => setDraft({ ...draft, openaiApiKey: e.target.value.trim() })}
          />
          <p className="field-hint">
            Used to translate equations into professor-style speech, locate figures &amp; tables for
            exact cropping, and answer Raise Hand questions.
          </p>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 6 }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" id="save-settings-btn" className="btn btn-primary">
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
