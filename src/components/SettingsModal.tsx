import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '../lib/session';
import { Check, Copy, Link2, RefreshCw, Trash2 } from 'lucide-react';
import type { LabId } from '../lib/readers/roster';
import type { Labs } from '../lib/readers/useLabs';
import type { Readers } from '../lib/readers/useReaders';
import { ReadersTab } from './labs/ReadersTab';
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

export type SettingsTab = 'general' | 'readers';

const TABS: { id: SettingsTab; name: string }[] = [
  { id: 'general', name: 'General' },
  { id: 'readers', name: 'AI readers' },
];

interface SettingsModalProps {
  tab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  readers: Readers;
  labs: Labs;
  /** Whether there is a key for a language model, typed here or on the server */
  hasKey: boolean;
  /** An AI reader has a new name, and with it the notes it wrote */
  onRenamed: () => void;
  user: User | null;
  onSignOut: () => void;
  settings: UserSettings;
  serverKeys: ServerKeyStatus;
  /** Takes each choice as it is made */
  onSave: (patch: Partial<UserSettings>) => void;
  onClose: () => void;
}

const VOICE_HINTS: Record<UserSettings['readingVoice'], string> = {
  fish: 'Uses your OpenRouter key, and keeps playing when your phone is locked. Fish may train on the text it reads, so your Word files are read by your device’s own voice.',
  elevenlabs: 'Uses the credit of your ElevenLabs key. Keeps playing when your phone is locked.',
  device: 'Needs no key. It stops when your phone locks.',
};

const KEYS = [
  { field: 'openrouterApiKey', id: 'openrouter-key', name: 'OpenRouter', looks: 'sk-or-...', on: 'openrouter', hint: 'Also reads papers with the Fish voice.' },
  { field: 'elevenLabsApiKey', id: 'elevenlabs-key', name: 'ElevenLabs', looks: 'sk_...', on: 'elevenlabs', hint: 'Only for the ElevenLabs voices, and to hear you better in calls.' },
  { field: 'geminiApiKey', id: 'gemini-key', name: 'Gemini', looks: 'AIza...', on: 'gemini', hint: '' },
  { field: 'openaiApiKey', id: 'openai-key', name: 'OpenAI', looks: 'sk-...', on: 'openai', hint: '' },
] as const;

const addressesOf = ({ url, latestApiUrl }: PreviewLinkInfo) => [
  { field: 'live' as const, label: 'Link to the site', url, copy: 'Copy link' },
  { field: 'latest' as const, label: 'Link to the latest upload, as JSON', url: latestApiUrl, copy: 'Copy JSON link' },
];

export function SettingsModal({
  tab,
  onChangeTab,
  readers,
  labs,
  hasKey,
  onRenamed,
  user,
  onSignOut,
  settings,
  serverKeys,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [keys, setKeys] = useState(() => {
    const { openrouterApiKey, elevenLabsApiKey, geminiApiKey, openaiApiKey } = settings;
    return { openrouterApiKey, elevenLabsApiKey, geminiApiKey, openaiApiKey };
  });
  const [keysOpen, setKeysOpen] = useState<boolean | null>(null);
  const [isSaved, setSaved] = useState(false);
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
        const links = await listPreviewLinks();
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

  /** Stores the link that `task` gives, or none */
  const changeLink = async (task: () => Promise<PreviewLinkInfo | null>, otherwise: string) => {
    if (!user) return;
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      setLibraryLink(await task());
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : otherwise);
    } finally {
      setPreviewBusy(false);
    }
  };
  const createLink = (rotate: boolean) => changeLink(() => createOrRotatePreviewLink({ scope: 'library', rotate }), 'Could not update preview link.');
  const revokeLink = ({ token }: PreviewLinkInfo) => changeLink(() => revokePreviewLink(token).then(() => null), 'Could not revoke preview link.');

  const copyText = async (value: string, field: 'live' | 'latest') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2200);
    } catch {
      // Fallback: user can copy directly from the readonly input
    }
  };

  const change = (patch: Partial<UserSettings>) => {
    onSave(patch);
    setSaved(true);
  };
  /** A key counts once it is typed to its end */
  const saveKeys = () => {
    if (KEYS.some(({ field }) => keys[field] !== settings[field])) change(keys);
  };
  const [editing, setEditing] = useState<LabId | null>(null);
  const edited = readers.list.find((r) => r.id === editing);
  const isUnsaved = useRef(false);
  const setUnsaved = useCallback((is: boolean) => void (isUnsaved.current = is), []);
  const mayLeave = () => !isUnsaved.current || window.confirm('Leave without saving what you typed?');
  const close = () => {
    if (!mayLeave()) return;
    saveKeys();
    onClose();
  };
  const setUp = KEYS.filter(({ field, on }) => keys[field] || serverKeys[on]).map(({ name }) => name);
  const missesKey = [settings.readingVoice === 'fish' ? 'openrouter' : settings.readingVoice, settings.llmProvider].some((on) =>
    KEYS.some((k) => k.on === on && !keys[k.field] && !serverKeys[k.on])
  );

  return (
    <Sheet title={edited ? `Edit ${edited.name}` : 'Settings'} onClose={close} action={<span className="quiet" role="status">{isSaved && !edited && 'Saved'}</span>}>
      {/* A visitor has no library to keep readers in */}
      {user && !edited && (
        <div className="settings-tabs" role="tablist">
          {TABS.map(({ id, name }) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => tab !== id && mayLeave() && onChangeTab(id)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {user && tab === 'readers' ? (
        <ReadersTab
          readers={readers}
          labs={{
            on: labs.on,
            chosen: labs.chosen,
            setOn: (isOn) => (labs.setOn(isOn), setSaved(true)),
            choose: (id, isChosen) => (labs.choose(id, isChosen), setSaved(true)),
          }}
          editing={editing}
          onEdit={setEditing}
          hasKey={hasKey}
          onUnsaved={setUnsaved}
          onRenamed={onRenamed}
        />
      ) : (
        <form
          className="settings-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveKeys();
          }}
        >
          <h3>Voice</h3>
          <div className="field-group">
            <label htmlFor="reading-voice">Voice that reads papers</label>
            <select
              id="reading-voice"
              className="select-input"
              value={settings.readingVoice}
              onChange={(e) => change({ readingVoice: e.target.value as UserSettings['readingVoice'] })}
            >
              <option value="fish">Fish S3 Pro, free for now</option>
              <option value="elevenlabs">ElevenLabs</option>
              <option value="device">This device’s own voice</option>
            </select>
            <p className="field-hint">{VOICE_HINTS[settings.readingVoice]}</p>
          </div>

          {settings.readingVoice === 'fish' && (
            <div className="field-group">
              <label htmlFor="fish-voice-select">Narrator</label>
              <select
                id="fish-voice-select"
                className="select-input"
                value={settings.fishVoiceId}
                onChange={(e) => change({ fishVoiceId: e.target.value })}
              >
                {FISH_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {settings.readingVoice === 'elevenlabs' && (
            <div className="field-pair">
              <div className="field-group">
                <label htmlFor="voice-select">Narrator</label>
                <select
                  id="voice-select"
                  className="select-input"
                  value={settings.elevenLabsVoiceId}
                  onChange={(e) => change({ elevenLabsVoiceId: e.target.value })}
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
                  value={settings.elevenLabsModelId}
                  onChange={(e) => change({ elevenLabsModelId: e.target.value as UserSettings['elevenLabsModelId'] })}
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
              value={settings.llmProvider}
              onChange={(e) => change({ llmProvider: e.target.value as UserSettings['llmProvider'] })}
            >
              <option value="openrouter">Muse Ember 1.1, recommended</option>
              <option value="gemini">Gemini 3.8 Flash</option>
              <option value="openai">OpenAI GPT-6 Luna</option>
            </select>
          </div>

          <details className="settings-keys" open={keysOpen ?? missesKey} onToggle={(e) => setKeysOpen(e.currentTarget.open)}>
            <summary>
              <h3>AI keys</h3>
              <span className="quiet">{setUp.length ? `${setUp.join(', ')} already set up` : 'None yet'}</span>
            </summary>
            <p className="field-hint">
              One key is enough. It answers your questions about a paper or a project, and adding papers needs none. Keys that you type here stay in this browser: they are sent with your requests and never saved to your account.
            </p>
            {KEYS.map(({ field, id, name, looks, on, hint }) => (
              <div key={id} className="field-group">
                <label htmlFor={id}>
                  <span>{name} key</span>
                  {serverKeys[on] && <span className="quiet">Already set up</span>}
                </label>
                <input
                  id={id}
                  type="password"
                  className="text-input"
                  placeholder={looks}
                  value={keys[field]}
                  onChange={(e) => setKeys({ ...keys, [field]: e.target.value.trim() })}
                  onBlur={saveKeys}
                />
                {hint && <p className="field-hint">{hint}</p>}
              </div>
            ))}
          </details>

          {user && <h3>Account</h3>}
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
              <h3>Link for your agents</h3>
              <div className="preview-box">
                <p className="field-hint">
                  With this link your agents open your whole library without a login code. Anyone who has it can also
                  add, change and delete your papers, so treat it like a password. You can replace or stop it anytime.
                </p>

                {previewError && (
                  <p className="field-hint" style={{ color: 'var(--danger)' }}>
                    {previewError}
                  </p>
                )}

                {libraryLink ? (
                  <>
                    {addressesOf(libraryLink).map(({ field, label, url }) => (
                      <div key={field} className="field-group">
                        <label htmlFor={`preview-${field}-url`}>{label}</label>
                        <input id={`preview-${field}-url`} type="text" readOnly className="text-input preview-url-input" value={url} onFocus={(e) => e.currentTarget.select()} />
                      </div>
                    ))}
                    <div className="preview-btn-row">
                      {addressesOf(libraryLink).map(({ field, url, copy }) => (
                        <button key={field} type="button" className="btn btn-sm" onClick={() => void copyText(url, field)}>
                          {copiedField === field ? <Check size={14} /> : <Copy size={14} />}
                          <span>{copiedField === field ? 'Copied' : copy}</span>
                        </button>
                      ))}
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={previewBusy}
                        onClick={() => void createLink(true)}
                        title="Generate a new link and invalidate the old one"
                      >
                        <RefreshCw size={14} />
                        <span>Replace</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={previewBusy}
                        onClick={() => void revokeLink(libraryLink)}
                        title="Stop this link from working"
                      >
                        <Trash2 size={14} />
                        <span>Stop</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    id="create-preview-link-btn"
                    className="btn btn-sm"
                    disabled={previewBusy}
                    onClick={() => void createLink(false)}
                  >
                    <Link2 size={15} />
                    <span>{previewBusy ? 'Creating…' : 'Create a link'}</span>
                  </button>
                )}
              </div>
            </>
          )}
        </form>
      )}
    </Sheet>
  );
}
