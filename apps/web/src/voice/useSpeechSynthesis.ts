import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isSpeechSynthesisSupported,
  sanitizeTextForSpeech,
  selectPreferredEnglishVoice,
  type VoiceLanguage,
} from './speechUtils';

export interface UseSpeechSynthesisResult {
  supported: boolean;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  speakingMessageId: string | null;
  speak: (messageId: string, rawText: string) => void;
  stop: () => void;
  hasSpoken: (messageId: string) => boolean;
  markSpoken: (messageId: string) => void;
}

export function useSpeechSynthesis(language: VoiceLanguage): UseSpeechSynthesisResult {
  const supported = isSpeechSynthesisSupported();
  const [enabled, setEnabledState] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const spokenIdsRef = useRef<Set<string>>(new Set());

  const stop = useCallback(() => {
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel errors
      }
    }
    setSpeakingMessageId(null);
  }, []);

  useEffect(() => {
    return () => {
      if (isSpeechSynthesisSupported()) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const setEnabled = useCallback(
    (next: boolean) => {
      setEnabledState(next);
      if (!next) stop();
    },
    [stop],
  );

  const speak = useCallback(
    (messageId: string, rawText: string) => {
      if (!isSpeechSynthesisSupported()) return;
      const sanitized = sanitizeTextForSpeech(rawText);
      if (!sanitized) return;

      // Stop any existing speech before starting a new utterance
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }

      const utterance = new window.SpeechSynthesisUtterance(sanitized);
      utterance.lang = language;
      utterance.rate = 1;
      utterance.pitch = 1;

      const voices = window.speechSynthesis.getVoices?.() ?? [];
      const voice = selectPreferredEnglishVoice(voices, language);
      if (voice) {
        try {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        } catch {
          // Safely ignore non-native/unavailable voice assignment errors
        }
      }

      utterance.onstart = () => setSpeakingMessageId(messageId);
      utterance.onend = () =>
        setSpeakingMessageId((curr) => (curr === messageId ? null : curr));
      utterance.onerror = () =>
        setSpeakingMessageId((curr) => (curr === messageId ? null : curr));

      spokenIdsRef.current.add(messageId);
      setSpeakingMessageId(messageId);
      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        setSpeakingMessageId(null);
      }
    },
    [language],
  );

  const hasSpoken = useCallback(
    (messageId: string) => spokenIdsRef.current.has(messageId),
    [],
  );

  const markSpoken = useCallback((messageId: string) => {
    spokenIdsRef.current.add(messageId);
  }, []);

  return {
    supported,
    enabled,
    setEnabled,
    speakingMessageId,
    speak,
    stop,
    hasSpoken,
    markSpoken,
  };
}
