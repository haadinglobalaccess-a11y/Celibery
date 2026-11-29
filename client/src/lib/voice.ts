import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Voice for the AI assistants (Store Manager and storefront support), with the browser's own speech services only (no paid API, no
 * audio leaves the browser through our server): Web Speech recognition (Chrome, Edge, Safari) and
 * speech synthesis. When a browser lacks recognition, the microphone button explains it instead of
 * failing silently.
 */
type Rec = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>; resultIndex: number }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecCtor = new () => Rec;

export const VOICE_LANGS = [
  { code: 'ar-SA', label: 'العربية' },
  { code: 'en-US', label: 'English' },
  { code: 'ur-PK', label: 'اردو / Roman Urdu' },
  { code: 'hi-IN', label: 'हिन्दी' },
] as const;

const ctor = (): RecCtor | null => {
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export type VoiceError = 'unsupported' | 'denied' | 'no-speech' | 'network' | 'other';

export function useSpeechInput(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<VoiceError | null>(null);
  const rec = useRef<Rec | null>(null);
  const supported = typeof window !== 'undefined' && Boolean(ctor());
  const finalCb = useRef(onFinal);
  finalCb.current = onFinal;

  const stop = useCallback(() => {
    rec.current?.stop();
  }, []);

  const start = useCallback((lang: string) => {
    const C = ctor();
    if (!C) {
      setError('unsupported');
      return;
    }
    rec.current?.abort();
    const r = new C();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false;
    let finalText = '';
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else live += res[0].transcript;
      }
      setInterim(live);
    };
    r.onerror = (e) => setError(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'denied' : e.error === 'no-speech' ? 'no-speech' : e.error === 'network' ? 'network' : e.error === 'aborted' ? null : 'other');
    r.onend = () => {
      setListening(false);
      setInterim('');
      const text = finalText.trim();
      if (text) finalCb.current(text);
    };
    setError(null);
    setListening(true);
    rec.current = r;
    try {
      r.start();
    } catch {
      setListening(false);
      setError('other');
    }
  }, []);

  useEffect(() => () => rec.current?.abort(), []);
  return { supported, listening, interim, error, start, stop };
}

/** Reads a reply aloud in the language it is written in (Arabic script → Arabic voice). */
export function useSpeechOutput() {
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const stop = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported]);
  const speak = useCallback(
    (text: string) => {
      if (!supported || !text.trim()) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.replace(/[*_#`>]/g, '').slice(0, 1500));
      u.lang = /[؀-ۿ]/.test(text) ? 'ar-SA' : /[ऀ-ॿ]/.test(text) ? 'hi-IN' : 'en-US';
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(u);
    },
    [supported],
  );
  useEffect(() => () => (supported ? window.speechSynthesis.cancel() : undefined), [supported]);
  return { supported, speaking, speak, stop };
}
