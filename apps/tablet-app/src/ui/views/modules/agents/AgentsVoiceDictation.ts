import type { AppStore } from '../../../../application/AppStore';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function getNativeVoice(): (() => boolean) | null {
  const native = (window as unknown as {
    ArtagNative?: { startVoiceRecognition?: () => boolean };
  }).ArtagNative;
  return typeof native?.startVoiceRecognition === 'function'
    ? () => native.startVoiceRecognition!()
    : null;
}

export function attachVoiceDictation(
  button: HTMLButtonElement | null,
  textarea: HTMLTextAreaElement | null,
  store: AppStore
): () => void {
  if (!button || !textarea) return () => {};
  let activeRec: SpeechRecognitionLike | null = null;
  let listening = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  const setListening = (val: boolean) => {
    listening = val;
    button.classList.toggle('listening', val);
    button.textContent = val ? '● Escuchando' : '🎤 Voz';
  };

  const appendText = (transcript: string) => {
    const clean = transcript.trim();
    if (!clean) return;
    const cur = textarea.value.trim();
    textarea.value = cur ? `${cur} ${clean}` : clean;
    textarea.focus();
  };

  const onNativeResult = (ev: Event) => {
    clearTimer();
    setListening(false);
    const detail = (ev as CustomEvent<{ text?: string; error?: string }>).detail;
    if (detail?.text) {
      appendText(detail.text);
    } else if (detail?.error) {
      store.showToast(detail.error, true);
    }
  };

  window.addEventListener('artag-voice-result', onNativeResult);

  const onClick = () => {
    if (listening) {
      clearTimer();
      try {
        activeRec?.stop();
      } catch {
        // ignore
      }
      activeRec = null;
      setListening(false);
      return;
    }

    // Prefer native Android RecognizerIntent when running inside APK
    const startNative = getNativeVoice();
    if (startNative) {
      setListening(true);
      const started = startNative();
      if (!started) {
        setListening(false);
        store.showToast('Servicio de voz no disponible en este dispositivo', true);
        return;
      }
      timeoutId = setTimeout(() => setListening(false), 30000);
      return;
    }

    const Ctor = getSpeechCtor();
    if (!Ctor) {
      store.showToast('Dictado no disponible (usa el micrófono del teclado)', true);
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'es-CO';
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (ev) => {
        const lastIdx = ev.results.length - 1;
        const transcript = lastIdx >= 0 ? ev.results[lastIdx]?.[0]?.transcript || '' : '';
        appendText(transcript);
      };
      rec.onerror = (ev) => {
        clearTimer();
        setListening(false);
        store.showToast(`Error de dictado: ${ev.error || 'sin permiso'}`, true);
      };
      rec.onend = () => {
        clearTimer();
        activeRec = null;
        setListening(false);
      };
      activeRec = rec;
      setListening(true);
      rec.start();
      // Safety timeout so WebView can never stay stuck on red "Escuchando"
      timeoutId = setTimeout(() => {
        try {
          activeRec?.stop();
        } catch {
          // ignore
        }
        activeRec = null;
        setListening(false);
      }, 10000);
    } catch {
      clearTimer();
      activeRec = null;
      setListening(false);
      store.showToast('No se pudo iniciar el micrófono', true);
    }
  };

  button.addEventListener('click', onClick);
  return () => {
    clearTimer();
    window.removeEventListener('artag-voice-result', onNativeResult);
    button.removeEventListener('click', onClick);
    try {
      activeRec?.stop();
    } catch {
      // ignore
    }
  };
}
