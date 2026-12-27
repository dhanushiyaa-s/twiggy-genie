import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  mapRecognitionError,
  sanitizeTextForSpeech,
  selectPreferredEnglishVoice,
} from '../apps/web/src/voice/speechUtils.js';

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow === undefined) {
    // @ts-expect-error cleanup test global
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  vi.restoreAllMocks();
});

describe('Voice utilities (Web Speech API helpers)', () => {
  it('feature-detects SpeechRecognition, webkitSpeechRecognition, and unsupported browsers', () => {
    // @ts-expect-error test global
    delete globalThis.window;
    expect(getSpeechRecognitionConstructor()).toBeNull();
    expect(isSpeechRecognitionSupported()).toBe(false);
    expect(isSpeechSynthesisSupported()).toBe(false);

    class FakeCtor {}
    // @ts-expect-error test stub
    globalThis.window = { webkitSpeechRecognition: FakeCtor };
    expect(getSpeechRecognitionConstructor()).toBe(FakeCtor);
    expect(isSpeechRecognitionSupported()).toBe(true);
    expect(isSpeechSynthesisSupported()).toBe(false);

    globalThis.window = {
      SpeechRecognition: FakeCtor,
      speechSynthesis: {} as SpeechSynthesis,
      SpeechSynthesisUtterance: FakeCtor as unknown as typeof SpeechSynthesisUtterance,
    } as unknown as Window & typeof globalThis;
    expect(getSpeechRecognitionConstructor()).toBe(FakeCtor);
    expect(isSpeechSynthesisSupported()).toBe(true);
  });

  it('selects preferred English voice safely (en-IN -> en-US -> fallback -> null)', () => {
    const mkVoice = (name: string, lang: string, localService = true) =>
      ({ name, lang, localService, default: false, voiceURI: name }) as SpeechSynthesisVoice;

    expect(selectPreferredEnglishVoice([], 'en-IN')).toBeNull();
    expect(selectPreferredEnglishVoice([mkVoice('Hindi', 'hi-IN')], 'en-IN')).toBeNull();

    const voices = [
      mkVoice('Default US', 'en-US'),
      mkVoice('Google US English', 'en-US'),
      mkVoice('Rishi', 'en-IN'),
      mkVoice('French', 'fr-FR'),
    ];
    expect(selectPreferredEnglishVoice(voices, 'en-IN')?.name).toBe('Rishi');
    expect(selectPreferredEnglishVoice(voices, 'en-US')?.name).toBe('Google US English');
  });

  it('strips markdown, JSON, UUIDs, dish/restaurant IDs, and formats INR cleanly for TTS', () => {
    const raw = [
      '### **Chaat Hub 1** (ID: `R001`)',
      '```json',
      '{"confirmationId":"6ab3dbd0-d73b-448e-9c71-aaf4d6d985a7"}',
      '```',
      '- **Mysore Masala Dosa** (D0001) × 2 — ₹343',
      'Confirmation: 6ab3dbd0-d73b-448e-9c71-aaf4d6d985a7',
      'Rating: 4.7 ⭐',
    ].join('\n');

    const cleaned = sanitizeTextForSpeech(raw);
    expect(cleaned).not.toContain('R001');
    expect(cleaned).not.toContain('D0001');
    expect(cleaned).not.toContain('6ab3dbd0-d73b-448e-9c71-aaf4d6d985a7');
    expect(cleaned).not.toContain('```');
    expect(cleaned).not.toContain('confirmationId');
    expect(cleaned).not.toContain('**');
    expect(cleaned).toContain('343 rupees');
    expect(cleaned).toContain('times 2');
    expect(cleaned).toContain('stars');
  });

  it('maps Web Speech error codes to user-friendly messages and silences abort', () => {
    expect(mapRecognitionError('not-allowed')).toMatch(/permission denied/i);
    expect(mapRecognitionError('service-not-allowed')).toMatch(/permission denied/i);
    expect(mapRecognitionError('no-speech')).toMatch(/no speech/i);
    expect(mapRecognitionError('audio-capture')).toMatch(/microphone/i);
    expect(mapRecognitionError('network')).toMatch(/network/i);
    expect(mapRecognitionError('aborted')).toBe('');
    expect(mapRecognitionError('unknown-code')).toMatch(/continue typing/i);
  });
});
