import { onNativeAppEvent } from '../../integrations/native/appEvents';

/**
 * Voice input for LUMIO AI. Two real back-ends, nothing simulated:
 *  - Android TV: the system speech recogniser through the native bridge (startSpeech/stopSpeech,
 *    results as "speech" app events). The microphone permission is asked on first use.
 *  - Browsers that implement the Web Speech API (SpeechRecognition).
 * Elsewhere (and on LG webOS until verified on a TV) voice is reported as unavailable and the
 * AI screen offers typing and one-press prompts instead.
 * Audio is never recorded or stored by LUMIO; only the recognised text is used.
 */

export type VoiceState = 'listening' | 'processing' | 'partial' | 'final' | 'error' | 'end';
export type VoiceError = 'unavailable' | 'permission' | 'no-match' | 'network' | 'audio' | 'busy' | 'client';

export interface VoiceHandlers {
  onListening?: () => void;
  onProcessing?: () => void;
  onPartial?: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (error: VoiceError) => void;
  onEnd?: () => void;
}

interface NativeVoice {
  speechAvailable?: () => boolean;
  startSpeech?: (language: string) => void;
  stopSpeech?: () => void;
}

interface WebRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

type RecognitionCtor = new () => WebRecognition;

const ERRORS: readonly VoiceError[] = ['unavailable', 'permission', 'no-match', 'network', 'audio', 'busy', 'client'];
export const toVoiceError = (v: unknown): VoiceError => (ERRORS.includes(v as VoiceError) ? (v as VoiceError) : 'client');

/** Web Speech API error names → ours. */
export function webSpeechError(name: string): VoiceError {
  switch (name) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'permission';
    case 'no-speech':
    case 'aborted':
      return 'no-match';
    case 'network':
      return 'network';
    case 'audio-capture':
      return 'audio';
    case 'language-not-supported':
      return 'unavailable';
    default:
      return 'client';
  }
}

export const speechLanguage = (locale: string) => (locale === 'el' ? 'el-GR' : 'en-US');

function native(): NativeVoice | null {
  const n = (globalThis as { LumioNative?: NativeVoice }).LumioNative;
  return n && typeof n.startSpeech === 'function' && typeof n.speechAvailable === 'function' ? n : null;
}

function webCtor(): RecognitionCtor | null {
  const g = globalThis as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
}

export function voiceAvailable(): boolean {
  const n = native();
  if (n) {
    try {
      return !!n.speechAvailable?.();
    } catch {
      return false;
    }
  }
  return !!webCtor();
}

/** Starts listening once. Returns a function that cancels. */
export function listen(locale: string, h: VoiceHandlers): () => void {
  const lang = speechLanguage(locale);
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    h.onEnd?.();
  };

  const n = native();
  if (n) {
    const off = onNativeAppEvent('speech', (e) => {
      if (done) return;
      const text = typeof e.text === 'string' ? e.text.slice(0, 300) : '';
      switch (e.state) {
        case 'listening':
          h.onListening?.();
          break;
        case 'processing':
          h.onProcessing?.();
          break;
        case 'partial':
          if (text) h.onPartial?.(text);
          break;
        case 'final':
          if (text) h.onFinal(text);
          break;
        case 'error':
          h.onError(toVoiceError(e.error));
          break;
        case 'end':
          off();
          end();
          break;
      }
    });
    try {
      n.startSpeech?.(lang);
    } catch {
      off();
      h.onError('client');
      end();
    }
    return () => {
      off();
      try {
        n.stopSpeech?.();
      } catch {
        /* ignore */
      }
      end();
    };
  }

  const Ctor = webCtor();
  if (!Ctor) {
    h.onError('unavailable');
    end();
    return () => undefined;
  }
  const rec = new Ctor();
  rec.lang = lang;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.continuous = false;
  let finalText = '';
  rec.onstart = () => h.onListening?.();
  rec.onspeechend = () => h.onProcessing?.();
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const text = r[0]?.transcript ?? '';
      if (r.isFinal) finalText += text;
      else interim += text;
    }
    if (interim) h.onPartial?.(interim.slice(0, 300));
  };
  rec.onerror = (e) => {
    if (!done) h.onError(webSpeechError(e.error));
  };
  rec.onend = () => {
    if (!done && finalText.trim()) h.onFinal(finalText.trim().slice(0, 300));
    end();
  };
  try {
    rec.start();
  } catch {
    h.onError('client');
    end();
  }
  return () => {
    try {
      rec.abort();
    } catch {
      /* ignore */
    }
    end();
  };
}
