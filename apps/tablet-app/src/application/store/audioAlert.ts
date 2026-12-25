import { getNativeBridge } from './urlUtils';

export function playCompletionAlert(
  soundEnabled: boolean,
  title?: string,
  summary?: string
): void {
  getNativeBridge()?.notifyTaskDone?.(
    title || 'Tarea terminada',
    summary || 'Toca para abrir Artag Stream Deck y ver el resultado.'
  );
  if (typeof navigator !== 'undefined' && navigator.vibrate) {
    navigator.vibrate([120, 80, 120, 80, 220]);
  }
  if (!soundEnabled) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };
    playTone(587.33, now, 0.22);
    playTone(880.0, now + 0.18, 0.35);
  } catch {
    // audio blocked before user gesture
  }
}
