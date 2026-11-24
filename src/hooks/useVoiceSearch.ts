import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLanguage, type AppLanguage } from '../contexts/LanguageContext';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

const SPEECH_LOCALE_BY_LANGUAGE: Record<AppLanguage, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
};

function notifyVoiceStatus(message: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('temple-app-notice', { detail: message }));
}

interface UseVoiceSearchOptions {
  onTranscript: (transcript: string, isFinal: boolean) => void;
}

export function useVoiceSearch({ onTranscript }: UseVoiceSearchOptions) {
  const { language } = useLanguage();
  const { pauseMusic } = useMusicPlayer();
  const { setBusyActivity } = usePWAInstall();

  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const isSupported = typeof window !== 'undefined' && Boolean(getSpeechRecognitionCtor());

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors if already ended
      }
    }
    setIsListening(false);
    setBusyActivity('mic', false);
  }, [setBusyActivity]);

  const startListening = useCallback(() => {
    if (isListening) {
      stopListening();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      notifyVoiceStatus(
        'Voice search is not supported in this browser. Try Chrome, Safari, or Edge.'
      );
      return;
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      notifyVoiceStatus('Voice search requires HTTPS or localhost.');
      return;
    }

    // Pause background music and hide floating overlays before requesting phone mic permission
    pauseMusic();
    flushSync(() => {
      setBusyActivity('mic', true);
    });

    try {
      const rec = new Ctor();
      rec.lang = SPEECH_LOCALE_BY_LANGUAGE[language] || 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        setIsListening(true);
      };

      rec.onresult = (event) => {
        let interimText = '';
        let finalText = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result?.isFinal) {
            finalText += text;
          } else {
            interimText += text;
          }
        }
        const combined = (finalText || interimText).trim();
        if (combined) {
          onTranscriptRef.current(combined, Boolean(finalText.trim()));
        }
      };

      rec.onerror = (event) => {
        setIsListening(false);
        setBusyActivity('mic', false);
        recognitionRef.current = null;
        if (event.error === 'aborted') return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          notifyVoiceStatus(
            'Microphone access blocked. Allow mic permission in browser settings for voice search.'
          );
        } else if (event.error === 'no-speech') {
          notifyVoiceStatus('No speech detected — tap the mic and speak clearly.');
        } else if (event.error === 'audio-capture') {
          notifyVoiceStatus('No microphone found on this device.');
        } else if (event.error === 'network') {
          notifyVoiceStatus('Voice recognition needs an active connection right now.');
        } else {
          notifyVoiceStatus('Voice search could not start. Please type your query.');
        }
      };

      rec.onend = () => {
        setIsListening(false);
        setBusyActivity('mic', false);
        recognitionRef.current = null;
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setIsListening(false);
      setBusyActivity('mic', false);
      recognitionRef.current = null;
      notifyVoiceStatus('Could not start voice search on this device.');
    }
  }, [isListening, language, pauseMusic, setBusyActivity, stopListening]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore abort cleanup error
        }
        recognitionRef.current = null;
        setBusyActivity('mic', false);
      }
    };
  }, [setBusyActivity]);

  return {
    isSupported,
    isListening,
    startListening,
    stopListening,
  };
}
