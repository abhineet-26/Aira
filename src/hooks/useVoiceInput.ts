import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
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

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

export type MicPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

interface UseVoiceInputOptions {
  onTranscript: (text: string, isFinal: boolean) => void;
  onStatusMessage?: (message: string) => void;
}

export function useVoiceInput({ onTranscript, onStatusMessage }: UseVoiceInputOptions) {
  const [isListening, setIsListening] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [micPermission, setMicPermission] = useState<MicPermissionState>('prompt');
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  const cleanupMedia = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors if already ended
      }
      recognitionRef.current = null;
    }
    cleanupMedia();
    setIsListening(false);
  }, [cleanupMedia]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore abort errors on unmount
        }
        recognitionRef.current = null;
      }
      cleanupMedia();
    };
  }, [cleanupMedia]);

  const startAudioMeter = useCallback((stream: MediaStream) => {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const buffer = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i += 1) {
          sum += buffer[i];
        }
        const avg = buffer.length > 0 ? sum / buffer.length : 0;
        setAudioLevel(Math.min(1, avg / 90));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Non-fatal if AudioContext cannot start
    }
  }, []);

  const startListening = useCallback(async () => {
    if (isListening || isRequestingPermission) return;
    setVoiceError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicPermission('unsupported');
      setVoiceError('Microphone access is unavailable in this browser environment.');
      onStatusMessage?.('Microphone access unavailable in this browser');
      return;
    }

    setIsRequestingPermission(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setMicPermission('granted');
      startAudioMeter(stream);
    } catch (err) {
      setIsRequestingPermission(false);
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setMicPermission('denied');
        setVoiceError(
          'Microphone permission was denied. Enable microphone access in your browser settings to speak your question.'
        );
        onStatusMessage?.('Microphone permission denied');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setMicPermission('unsupported');
        setVoiceError('No microphone input device was detected.');
        onStatusMessage?.('No microphone device found');
      } else {
        setVoiceError('Could not access microphone. Please check browser audio permissions.');
        onStatusMessage?.('Unable to access microphone');
      }
      return;
    }
    setIsRequestingPermission(false);

    const SpeechRecognitionCtor =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      // Microphone stream succeeded, but Web Speech API transcription isn't supported in this browser
      setIsListening(true);
      setVoiceError(
        'Microphone connected, but automatic voice-to-text is not supported by this browser. Try Chrome, Edge, or Safari, or type your question.'
      );
      onStatusMessage?.('Microphone active (speech recognition unsupported in this browser)');
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    recognition.onstart = () => {
      setIsListening(true);
      onStatusMessage?.('Listening — speak your air quality question');
    };

    recognition.onresult = (event) => {
      let combined = '';
      let hasFinal = false;

      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        combined += res[0]?.transcript ?? '';
        if (res.isFinal) {
          hasFinal = true;
        }
      }

      const cleaned = combined.trim();
      if (cleaned) {
        onTranscript(cleaned, hasFinal);
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'no-speech') {
        setVoiceError('No speech was detected. Tap the microphone and try speaking again.');
      } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setMicPermission('denied');
        setVoiceError('Speech recognition permission was blocked by the browser.');
      } else if (event.error !== 'aborted') {
        setVoiceError('Voice recognition encountered an interruption. Please try again.');
      }
      stopListening();
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      cleanupMedia();
      setIsListening(false);
    };

    try {
      recognition.start();
    } catch {
      stopListening();
      setVoiceError('Unable to start voice recognition right now.');
    }
  }, [
    cleanupMedia,
    isListening,
    isRequestingPermission,
    onStatusMessage,
    onTranscript,
    startAudioMeter,
    stopListening,
  ]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      void startListening();
    }
  }, [isListening, startListening, stopListening]);

  return {
    isListening,
    isRequestingPermission,
    micPermission,
    audioLevel,
    voiceError,
    speechSupported,
    startListening,
    stopListening,
    toggleListening,
    clearVoiceError: () => setVoiceError(null),
  };
}
