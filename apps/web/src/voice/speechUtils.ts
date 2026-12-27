export type VoiceLanguage = 'en-IN' | 'en-US';

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionConstructorLike;
  webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
}

export function getSpeechRecognitionConstructor(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithSpeech;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

/**
 * Selects the best available English voice, preferring the requested locale
 * (default en-IN), then natural/Google/neural English voices, then any English voice.
 */
export function selectPreferredEnglishVoice(
  voices: ReadonlyArray<SpeechSynthesisVoice>,
  preferredLang: VoiceLanguage = 'en-IN',
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;

  const englishVoices = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  if (englishVoices.length === 0) return null;

  const scoreVoice = (voice: SpeechSynthesisVoice): number => {
    let score = 0;
    const langLower = voice.lang.toLowerCase().replace('_', '-');
    const nameLower = voice.name.toLowerCase();

    if (langLower === preferredLang.toLowerCase()) score += 40;
    else if (langLower === 'en-in') score += 25;
    else if (langLower === 'en-us') score += 20;
    else if (langLower === 'en-gb') score += 15;

    if (/natural|neural|google|samantha|rishi|neerja|heera|aria|libby/i.test(nameLower)) {
      score += 10;
    }
    if (voice.localService) score += 2;
    if (voice.default) score += 1;
    return score;
  };

  return [...englishVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] ?? null;
}

/**
 * Sanitizes assistant prose before passing to speechSynthesis so tool payloads,
 * JSON, raw internal IDs, UUIDs, and Markdown syntax are never read aloud.
 */
export function sanitizeTextForSpeech(raw: string): string {
  if (!raw) return '';

  return raw
    // Strip fenced code/JSON blocks
    .replace(/```[\s\S]*?```/g, ' ')
    // Strip inline JSON objects
    .replace(/\{[^{}]{12,}\}/g, ' ')
    // Strip Markdown links keeping label text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Strip UUIDs
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
    // Strip parenthesized ID tags like "(ID: R001)" or "(D0001)"
    .replace(/\(\s*(?:id\s*:\s*)?`?[RD]\d{3,4}`?\s*\)/gi, '')
    // Strip standalone restaurant/dish IDs
    .replace(/\b[RD]\d{3,4}\b/g, '')
    // Strip Markdown headings, bold/italic, backticks, bullets, horizontal rules
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~>]+/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/^---+$/gm, ' ')
    // Strip star/emoji symbols that sound awkward in TTS
    .replace(/[★⭐]/g, ' stars ')
    // Make INR currency natural to hear
    .replace(/₹\s*(\d+(?:,\d+)*(?:\.\d+)?)/g, '$1 rupees')
    .replace(/×/g, ' times ')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

export function mapRecognitionError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Please allow microphone access in your browser settings and try again.';
    case 'no-speech':
      return 'No speech detected. Please speak clearly and try again.';
    case 'audio-capture':
      return 'No microphone was found. Please check your audio input device.';
    case 'network':
      return 'Network error during voice recognition. Please check your connection and try again.';
    case 'aborted':
      return '';
    default:
      return 'Voice recognition encountered an error. You can continue typing your message.';
  }
}
