import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Sheet } from './site/Sheet';
import {
  ELEVENLABS_VOICES,
  type ServerKeyStatus,
  type UserSettings,
} from '../types/paper';

interface SettingsModalProps {
  user: User | null;
  onSignOut: () => void;
  settings: UserSettings;
  serverKeys: ServerKeyStatus;
  onSave: (next: UserSettings) => void;
  onClose: () => void;
}

export function SettingsModal({
  user,
  onSignOut,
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
    <Sheet title="Settings" onClose={onClose}>
      <form className="settings-form" onSubmit={handleSubmit}>
        {user && (
          <div className="account-row">
            <span className="one-line">{user.email}</span>
            <button type="button" className="btn btn-sm" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        )}
        <h3>Voice</h3>
        <div className="field-group">
          <label htmlFor="elevenlabs-key">
            <span>ElevenLabs key</span>
            {serverKeys.elevenlabs && <span className="chip chip-sage">Already set up</span>}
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
            Gives papers a studio voice that keeps playing when your phone is locked. Without a key,
            papers are read by your device’s own voice.
          </p>
        </div>

        <div className="field-pair">
          <div className="field-group">
            <label htmlFor="voice-select">Narrator</label>
            <select
              id="voice-select"
              className="select-input"
              value={draft.elevenLabsVoiceId}
              onChange={(e) => setDraft({ ...draft, elevenLabsVoiceId: e.target.value })}
            >
              {ELEVENLABS_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}, {v.style}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="model-select">Quality</label>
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
              <option value="eleven_flash_v2_5">Flash v2.5, fast and low cost</option>
              <option value="eleven_multilingual_v2">Multilingual v2, studio quality</option>
              <option value="eleven_v3">Eleven v3, most expressive</option>
            </select>
          </div>
        </div>

        <h3>Questions</h3>
        <div className="field-group">
          <label htmlFor="llm-provider">Model that answers</label>
          <select
            id="llm-provider"
            className="select-input"
            value={draft.llmProvider}
            onChange={(e) =>
              setDraft({ ...draft, llmProvider: e.target.value as 'gemini' | 'openai' })
            }
          >
            <option value="gemini">Gemini 2.5 Flash, recommended</option>
            <option value="openai">OpenAI GPT-4o mini</option>
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="gemini-key">
            <span>Gemini key</span>
            {serverKeys.gemini && <span className="chip chip-sage">Already set up</span>}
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
            <span>OpenAI key, optional</span>
            {serverKeys.openai && <span className="chip chip-sage">Already set up</span>}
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
            Only used when you ask a question about a paper. Adding and listening to papers needs no key here.
          </p>
        </div>

        <p className="field-hint">
          Keys are kept only in this browser. They are sent with your requests and never saved to your
          account.
        </p>
        <button type="submit" id="save-settings-btn" className="btn btn-primary btn-lg">
          Save
        </button>
      </form>
    </Sheet>
  );
}
