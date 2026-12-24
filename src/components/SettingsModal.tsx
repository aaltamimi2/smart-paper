import { useEffect, useState } from 'react';
import type { User } from '../lib/firebase';
import { Check, Copy, Link2, RefreshCw, Trash2 } from 'lucide-react';
import { Sheet } from './site/Sheet';
import {
  createOrRotatePreviewLink,
  listPreviewLinks,
  revokePreviewLink,
  type PreviewLinkInfo,
} from '../lib/previewClient';
import {
  ELEVENLABS_VOICES,
  FISH_VOICES,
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

const VOICE_HINTS: Record<UserSettings['readingVoice'], string> = {
  fish: 'Uses your OpenRouter key below, and keeps playing when your phone is locked. Fish may train on the text it reads, so your Word files are read by your device’s own voice.',
  elevenlabs: 'Uses the credit of your ElevenLabs key. Keeps playing when your phone is locked.',
  device: 'Needs no key. It stops when your phone locks.',
};

export function SettingsModal({
  user,
  onSignOut,
  settings,
  serverKeys,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<UserSettings>(settings);
  const [libraryLink, setLibraryLink] = useState<PreviewLinkInfo | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'live' | 'latest' | null>(null);

  const canManagePreviewLinks = Boolean(user && user.authMode !== 'agent-preview');

  useEffect(() => {
    if (!canManagePreviewLinks || !user) return;
    let active = true;
    void (async () => {
      try {
        const idToken = await user.getIdToken();
        const links = await listPreviewLinks(idToken);
        if (!active) return;
        setLibraryLink(links.find((l) => l.scope === 'library') ?? null);
      } catch {
        // Non-blocking: user can still generate a link
      }
    })();
    return () => {
      active = false;
    };
  }, [canManagePreviewLinks, user]);

  const handleCreateOrRotate = async (rotate: boolean) => {
    if (!canManagePreviewLinks || !user || previewBusy) return;
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      const idToken = await user.getIdToken();
      const link = await createOrRotatePreviewLink(idToken, { scope: 'library', rotate });
      setLibraryLink(link);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Could not update preview link.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!canManagePreviewLinks || !user || !libraryLink || previewBusy) return;
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      const idToken = await user.getIdToken();
      await revokePreviewLink(idToken, libraryLink.token);
      setLibraryLink(null);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Could not revoke preview link.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const copyText = async (value: string, field: 'live' | 'latest') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2200);
    } catch {
      // Fallback: user can copy directly from the readonly input
    }
  };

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

        {canManagePreviewLinks && (
          <>
            <h3>Agent &amp; live preview</h3>
            <div className="preview-box">
              <p className="field-hint">
                Generate a revocable link for your agents to open your full live account view
                (Home, Following, Library, Shelves, Challenge, Queue, uploads, and Reader) without
                entering an email login code. Anyone with this link can also add, change and delete
                your papers, so treat it like a password. Rotate or revoke anytime.
              </p>

              {previewError && (
                <p className="field-hint" style={{ color: 'var(--danger)' }}>
                  {previewError}
                </p>
              )}

              {libraryLink ? (
                <>
                  <div className="field-group">
                    <label htmlFor="preview-live-url">Live site preview link (click around)</label>
                    <input
                      id="preview-live-url"
                      type="text"
                      readOnly
                      className="text-input preview-url-input"
                      value={libraryLink.url}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="preview-latest-url">Latest upload JSON endpoint</label>
                    <input
                      id="preview-latest-url"
                      type="text"
                      readOnly
                      className="text-input preview-url-input"
                      value={libraryLink.latestApiUrl}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  </div>
                  <div className="preview-btn-row">
                    <button
                      type="button"
                      id="copy-preview-live-btn"
                      className="btn btn-sm btn-primary"
                      onClick={() => void copyText(libraryLink.url, 'live')}
                    >
                      {copiedField === 'live' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedField === 'live' ? 'Copied' : 'Copy live link'}</span>
                    </button>
                    <button
                      type="button"
                      id="copy-preview-latest-btn"
                      className="btn btn-sm"
                      onClick={() => void copyText(libraryLink.latestApiUrl, 'latest')}
                    >
                      {copiedField === 'latest' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedField === 'latest' ? 'Copied' : 'Copy latest JSON'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={previewBusy}
                      onClick={() => void handleCreateOrRotate(true)}
                      title="Generate a new link and invalidate the old one"
                    >
                      <RefreshCw size={14} />
                      <span>Rotate</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={previewBusy}
                      onClick={() => void handleRevoke()}
                      title="Stop this link from working"
                    >
                      <Trash2 size={14} />
                      <span>Revoke</span>
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  id="create-preview-link-btn"
                  className="btn btn-sm"
                  disabled={previewBusy}
                  onClick={() => void handleCreateOrRotate(false)}
                >
                  <Link2 size={15} />
                  <span>{previewBusy ? 'Creating…' : 'Create library link'}</span>
                </button>
              )}
            </div>
          </>
        )}

        <h3>Voice</h3>
        <div className="field-group">
          <label htmlFor="reading-voice">Voice that reads papers</label>
          <select
            id="reading-voice"
            className="select-input"
            value={draft.readingVoice}
            onChange={(e) => setDraft({ ...draft, readingVoice: e.target.value as UserSettings['readingVoice'] })}
          >
            <option value="fish">Fish S3 Pro, free for now</option>
            <option value="elevenlabs">ElevenLabs</option>
            <option value="device">This device’s own voice</option>
          </select>
          <p className="field-hint">{VOICE_HINTS[draft.readingVoice]}</p>
        </div>

        {draft.readingVoice === 'fish' && (
          <div className="field-group">
            <label htmlFor="fish-voice-select">Narrator</label>
            <select
              id="fish-voice-select"
              className="select-input"
              value={draft.fishVoiceId}
              onChange={(e) => setDraft({ ...draft, fishVoiceId: e.target.value })}
            >
              {FISH_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
        )}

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
            Only needed for the ElevenLabs voices, and to hear you better in calls.
          </p>
        </div>

        {draft.readingVoice === 'elevenlabs' && (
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
        )}

        <h3>Questions</h3>
        <div className="field-group">
          <label htmlFor="llm-provider">Model that answers</label>
          <select
            id="llm-provider"
            className="select-input"
            value={draft.llmProvider}
            onChange={(e) =>
              setDraft({ ...draft, llmProvider: e.target.value as UserSettings['llmProvider'] })
            }
          >
            <option value="openrouter">Muse Ember 1.1, recommended</option>
            <option value="gemini">Gemini 3.8 Flash</option>
            <option value="openai">OpenAI GPT-6 Luna</option>
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="openrouter-key">
            <span>OpenRouter key</span>
            {serverKeys.openrouter && <span className="chip chip-sage">Already set up</span>}
          </label>
          <input
            id="openrouter-key"
            type="password"
            className="text-input"
            placeholder="sk-or-..."
            value={draft.openrouterApiKey}
            onChange={(e) => setDraft({ ...draft, openrouterApiKey: e.target.value.trim() })}
          />
          <p className="field-hint">Also reads papers with the Fish voice.</p>
        </div>

        <div className="field-group">
          <label htmlFor="gemini-key">
            <span>Gemini key, optional</span>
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
            One key is enough to ask about a paper or a project. Adding papers needs no key.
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
