import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS } from '../types/paper.ts';
import { readingVoiceFor } from './readingVoice.ts';

const PDF = { sourceType: 'pdf', sourceRef: 'paper.pdf' } as const;
const WORD = { sourceType: 'pdf', sourceRef: 'my draft.docx' } as const;
const both = { openrouter: true, elevenlabs: true };
const none = { openrouter: false, elevenlabs: false };

test('Fish reads papers with an OpenRouter key from Settings or the server', () => {
  assert.equal(readingVoiceFor(PDF, DEFAULT_SETTINGS, both)?.service, 'fish');
  assert.equal(readingVoiceFor(PDF, DEFAULT_SETTINGS, both)?.canMake, true);
  assert.equal(readingVoiceFor(PDF, { ...DEFAULT_SETTINGS, openrouterApiKey: 'key' }, none)?.canMake, true);
});

test('without a key, saved passages still play and nothing else costs credit', () => {
  const voice = readingVoiceFor(PDF, { ...DEFAULT_SETTINGS, elevenLabsApiKey: 'key' }, none);
  assert.deepEqual([voice?.service, voice?.canMake], ['fish', false]);
});

test('Word files never go to Fish', () => {
  assert.equal(readingVoiceFor(WORD, DEFAULT_SETTINGS, both), null);
  assert.equal(readingVoiceFor(WORD, { ...DEFAULT_SETTINGS, readingVoice: 'elevenlabs' }, both)?.service, 'elevenlabs');
});

test('the device reads when that was chosen', () => {
  assert.equal(readingVoiceFor(PDF, { ...DEFAULT_SETTINGS, readingVoice: 'device' }, both), null);
});
