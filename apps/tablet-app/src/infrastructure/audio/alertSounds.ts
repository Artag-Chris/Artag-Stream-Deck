import type { AlertSound } from '@artag/contracts';

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) sharedCtx = new Ctor();
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function tone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + startOffset + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

export function playAlertSound(sound: AlertSound): void {
  if (sound === 'none') return;
  const ctx = getCtx();
  if (!ctx) return;
  try {
    switch (sound) {
      case 'chime':
        tone(ctx, 587.33, 0, 0.28, 0.14, 'sine');
        tone(ctx, 880, 0.12, 0.42, 0.12, 'sine');
        break;
      case 'soft_ping':
        tone(ctx, 783.99, 0, 0.22, 0.1, 'sine');
        break;
      case 'double_beep':
        tone(ctx, 660, 0, 0.11, 0.14, 'triangle');
        tone(ctx, 660, 0.16, 0.12, 0.14, 'triangle');
        break;
      case 'alert':
        tone(ctx, 987.77, 0, 0.12, 0.16, 'triangle');
        tone(ctx, 740, 0.13, 0.12, 0.16, 'triangle');
        tone(ctx, 987.77, 0.26, 0.18, 0.16, 'triangle');
        break;
    }
  } catch {
    // Ignore WebAudio autoplay restrictions until first user interaction
  }
}
