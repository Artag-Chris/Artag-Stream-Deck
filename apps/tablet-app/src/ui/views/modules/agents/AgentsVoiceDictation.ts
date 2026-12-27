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

export function attachVoiceDictation(
  button: HTMLButtonElement | null,
  textarea: HTMLTextAreaElement | null,
  store: AppStore
): () => void {
  if (!button || !textarea) return () => {};
  let activeRec: SpeechRecognitionLike | null = null;
  let listening = false;

  const setListening = (val: boolean) => {
    listening = val;
    button.classList.toggle('listening', val);
    button.textContent = val ? '● Escuchando' : '🎤 Voz';
  };

  const onClick = () => {
    if (listening && activeRec) {
      activeRec.stop();
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      store.showToast('Dictado no disponible en este WebView (usa el micrófono del teclado)', true);
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'es-CO';
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (ev) => {
        const lastIdx = ev.results.length - 1;
        const transcript = lastIdx >= 0 ? ev.results[lastIdx]?.[0]?.transcript?.trim() || '' : '';
        if (transcript) {
          const cur = textarea.value.trim();
          textarea.value = cur ? `${cur} ${transcript}` : transcript;
          textarea.focus();
        }
      };
      rec.onerror = (ev) => {
        store.showToast(`Error de dictado: ${ev.error || 'sin permiso'}`, true);
      };
      rec.onend = () => {
        activeRec = null;
        setListening(false);
      };
      activeRec = rec;
      setListening(true);
      rec.start();
    } catch {
      activeRec = null;
      setListening(false);
      store.showToast('No se pudo iniciar el micrófono', true);
    }
  };

  button.addEventListener('click', onClick);
  return () => {
    button.removeEventListener('click', onClick);
    try {
      activeRec?.stop();
    } catch {
      // ignore
    }
  };
}
