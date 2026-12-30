import type { PaperDocument, ServerKeyStatus, UserSettings } from '../types/paper';
import { isOwnDocument } from './paperView.ts';

/** The recorded voice of a paper */
export interface ReadingVoice {
  service: 'fish' | 'elevenlabs';
  voiceId: string;
  modelId: string;
  /** False without a key: then only passages that were saved before can be played. */
  canMake: boolean;
}

/**
 * Which recorded voice reads a paper, or null when the device's own voice does. Fish may train on the text it gets,
 * and Word files are the reader's own, unpublished work, so those never go to it.
 */
export function readingVoiceFor(
  paper: Pick<PaperDocument, 'sourceType' | 'sourceRef'>,
  settings: Pick<UserSettings, 'readingVoice' | 'fishVoiceId' | 'openrouterApiKey' | 'elevenLabsApiKey' | 'elevenLabsVoiceId' | 'elevenLabsModelId'>,
  serverKeys: Pick<ServerKeyStatus, 'openrouter' | 'elevenlabs'>
): ReadingVoice | null {
  if (settings.readingVoice === 'device') return null;
  const hasOpenRouter = Boolean(settings.openrouterApiKey || serverKeys.openrouter);
  const hasElevenLabs = Boolean(settings.elevenLabsApiKey || serverKeys.elevenlabs);
  if (settings.readingVoice === 'elevenlabs') {
    return { service: 'elevenlabs', voiceId: settings.elevenLabsVoiceId, modelId: settings.elevenLabsModelId, canMake: hasElevenLabs };
  }
  if (isOwnDocument(paper)) return null;
  return { service: 'fish', voiceId: settings.fishVoiceId, modelId: 's3-pro', canMake: hasOpenRouter };
}
