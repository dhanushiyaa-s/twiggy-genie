import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getSpeechRecognitionConstructor,
  mapRecognitionError,
  type SpeechRecognitionInstanceLike,
  type VoiceLanguage,
} from './speechUtils';

export type VoiceInputStatus = 'idle' | 'listening' | 'processing' | 'ready' | 'error';

export interface UseSpeechRecognitionOptions {
  language: VoiceLanguage;
  onBeforeStart?: () => void;
  onTranscript: (text: string) => void;
}

export interface UseSpeechRecognitionResult {
  supported: boolean;
  status: VoiceInputStatus;
  interimTranscript: string;
  finalTranscript: string;
  error: string | null;
  start: (seedText?: string) => void;
  stop: () => void;
  cancel: () => void;
  clearStatus: () => void;
}

export function useSpeechRecognition({
  language,
  onBeforeStart,
  onTranscript,
}: UseSpeechRecognitionOptions): UseSpeechRecognitionResult {
  const supported = getSpeechRecognitionConstructor() !== null;
  const [status, setStatus] = useState<VoiceInputStatus>('idle');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [finalTranscript, setFinalTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const seedRef = useRef('');
  const finalRef = useRef('');
  const cancelledRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  const onBeforeStartRef = useRef(onBeforeStart);

  onTranscriptRef.current = onTranscript;
  onBeforeStartRef.current = onBeforeStart;

  const cleanupInstance = useCallback(() => {
    const inst = recognitionRef.current;
    if (!inst) return;
    inst.onstart = null;
    inst.onresult = null;
    inst.onerror = null;
    inst.onend = null;
    try {
      inst.abort();
    } catch {
      // ignore abort errors if already stopped
    }
    recognitionRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      cleanupInstance();
    };
  }, [cleanupInstance]);

  const start = useCallback(
    (seedText = '') => {
      const Ctor = getSpeechRecognitionConstructor();
      if (!Ctor) {
        setStatus('error');
        setError('This browser does not support voice input. Please type your message instead.');
        return;
      }

      onBeforeStartRef.current?.();
      cleanupInstance();

      cancelledRef.current = false;
      seedRef.current = seedText.trim();
      finalRef.current = '';
      setFinalTranscript('');
      setInterimTranscript('');
      setError(null);

      try {
        const recognition = new Ctor();
        recognition.lang = language;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
          setStatus('listening');
        };

        recognition.onresult = (event) => {
          if (cancelledRef.current) return;
          let interim = '';
          let finalAccum = '';

          for (let i = 0; i < event.results.length; i += 1) {
            const result = event.results[i];
            const chunk = result[0]?.transcript ?? '';
            if (result.isFinal) {
              finalAccum += chunk;
            } else {
              interim += chunk;
            }
          }

          const cleanedFinal = finalAccum.trim();
          const cleanedInterim = interim.trim();
          finalRef.current = cleanedFinal;
          setFinalTranscript(cleanedFinal);
          setInterimTranscript(cleanedInterim);

          const combined = [seedRef.current, cleanedFinal, cleanedInterim]
            .filter(Boolean)
            .join(' ')
            .trim();
          onTranscriptRef.current(combined);
        };

        recognition.onerror = (event) => {
          if (cancelledRef.current) return;
          const message = mapRecognitionError(event.error);
          if (!message) {
            setStatus('idle');
            return;
          }
          setError(message);
          setStatus('error');
        };

        recognition.onend = () => {
          recognitionRef.current = null;
          setInterimTranscript('');
          if (cancelledRef.current) {
            setStatus('idle');
            return;
          }
          setStatus((prev) => {
            if (prev === 'error') return 'error';
            if (finalRef.current.trim()) {
              const combined = [seedRef.current, finalRef.current.trim()]
                .filter(Boolean)
                .join(' ')
                .trim();
              onTranscriptRef.current(combined);
              return 'ready';
            }
            return 'idle';
          });
        };

        recognitionRef.current = recognition;
        setStatus('listening');
        recognition.start();
      } catch (err) {
        cleanupInstance();
        setStatus('error');
        setError(
          err instanceof Error
            ? `Unable to start voice recognition: ${err.message}`
            : 'Unable to start voice recognition.',
        );
      }
    },
    [cleanupInstance, language],
  );

  const stop = useCallback(() => {
    const inst = recognitionRef.current;
    if (!inst) {
      setStatus((prev) => (prev === 'listening' ? 'idle' : prev));
      return;
    }
    setStatus('processing');
    try {
      inst.stop();
    } catch {
      cleanupInstance();
      setStatus(finalRef.current.trim() ? 'ready' : 'idle');
    }
  }, [cleanupInstance]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    cleanupInstance();
    setInterimTranscript('');
    setFinalTranscript('');
    finalRef.current = '';
    setError(null);
    setStatus('idle');
    onTranscriptRef.current(seedRef.current);
  }, [cleanupInstance]);

  const clearStatus = useCallback(() => {
    setError(null);
    setInterimTranscript('');
    setFinalTranscript('');
    finalRef.current = '';
    if (status !== 'listening' && status !== 'processing') {
      setStatus('idle');
    }
  }, [status]);

  return {
    supported,
    status,
    interimTranscript,
    finalTranscript,
    error,
    start,
    stop,
    cancel,
    clearStatus,
  };
}
