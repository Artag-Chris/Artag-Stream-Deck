import type { StandbyState } from '@artag/contracts';
import { getNativeBridge } from '../../../application/AppStore';

function isWithinNightWindow(now: Date, start: string, end: string): boolean {
  const toMin = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = toMin(start);
  const e = toMin(end);
  if (s <= e) return cur >= s && cur < e;
  return cur >= s || cur < e;
}

function renderAnalogSvg(now: Date): string {
  const secAngle = now.getSeconds() * 6;
  const minAngle = now.getMinutes() * 6 + now.getSeconds() * 0.1;
  const hourAngle = ((now.getHours() % 12) + now.getMinutes() / 60) * 30;
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const angle = i * 30;
    const isMajor = i % 3 === 0;
    const y1 = isMajor ? 16 : 19;
    const y2 = isMajor ? 29 : 25;
    const sw = isMajor ? 4 : 2;
    const col = isMajor ? 'rgba(248,250,252,0.88)' : 'rgba(148,163,184,0.45)';
    return `<line x1="100" y1="${y1}" x2="100" y2="${y2}" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" transform="rotate(${angle} 100 100)" />`;
  }).join('');
  return `
    <svg viewBox="0 0 200 200" class="standby-analog-svg">
      <circle cx="100" cy="100" r="92" fill="rgba(9,13,24,0.72)" stroke="rgba(248,250,252,0.16)" stroke-width="2.5" />
      ${ticks}
      <line x1="100" y1="106" x2="100" y2="54" stroke="#f8fafc" stroke-width="7" stroke-linecap="round" transform="rotate(${hourAngle} 100 100)" />
      <line x1="100" y1="108" x2="100" y2="33" stroke="#e2e8f0" stroke-width="4.5" stroke-linecap="round" transform="rotate(${minAngle} 100 100)" />
      <line x1="100" y1="114" x2="100" y2="25" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round" transform="rotate(${secAngle} 100 100)" />
      <circle cx="100" cy="100" r="6" fill="#f59e0b" />
      <circle cx="100" cy="100" r="2.2" fill="#09090b" />
    </svg>
  `;
}

export class StandbyClockScreen {
  private overlay: HTMLElement | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private shiftIndex = 0;
  private lastMinute = -1;
  private latestState: StandbyState | null = null;
  private apiBaseUrl = '';
  private modeOverride: StandbyState['config']['mode'] | null = null;
  private wallpaperUrlOverride: string | null = null;
  private onExit: (() => void) | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;

  open(
    state: StandbyState,
    onExit: () => void,
    apiBaseUrl = '',
    options?: { modeOverride?: StandbyState['config']['mode']; wallpaperUrlOverride?: string }
  ): void {
    this.latestState = state;
    this.apiBaseUrl = apiBaseUrl;
    this.modeOverride = options?.modeOverride ?? null;
    this.wallpaperUrlOverride = options?.wallpaperUrlOverride ?? null;
    this.onExit = onExit;
    if (!this.overlay) {
      const el = document.createElement('div');
      el.className = 'standby-kiosk';
      el.innerHTML = `
        <div class="standby-kiosk-bg" id="skBg"></div>
        <div class="standby-kiosk-dim" id="skDim"></div>
        <div class="standby-kiosk-pulse" id="skPulse"></div>
        <div class="standby-clock-wrap" id="skClock"></div>
        <div class="standby-kiosk-hint">Toca dos veces para salir del modo reloj</div>
      `;
      let lastTap = 0;
      el.addEventListener('click', () => {
        const now = Date.now();
        if (now - lastTap < 420) {
          this.close();
          return;
        }
        lastTap = now;
      });
      document.body.appendChild(el);
      this.overlay = el;
      const hintEl = el.querySelector<HTMLElement>('.standby-kiosk-hint');
      if (hintEl) {
        setTimeout(() => hintEl.classList.add('fade-out'), 3500);
      }
    }

    document.documentElement.classList.add('standby-kiosk-active');
    document.body.classList.add('standby-kiosk-active');

    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    const native = getNativeBridge() as { setKeepScreenOn?: (keepOn: boolean) => void } | undefined;
    native?.setKeepScreenOn?.(true);
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (nav.wakeLock && !this.wakeLock) {
      nav.wakeLock
        .request('screen')
        .then((sentinel) => {
          this.wakeLock = sentinel;
        })
        .catch(() => {});
    }

    this.renderFrame();
    if (!this.tickTimer) {
      this.tickTimer = setInterval(() => this.renderFrame(), 1000);
    }
  }

  update(state: StandbyState, apiBaseUrl = ''): void {
    this.latestState = state;
    if (apiBaseUrl) this.apiBaseUrl = apiBaseUrl;
    if (this.overlay) this.renderFrame();
  }

  isOpen(): boolean {
    return Boolean(this.overlay);
  }

  close(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    const native = getNativeBridge() as { setKeepScreenOn?: (keepOn: boolean) => void } | undefined;
    native?.setKeepScreenOn?.(false);
    if (this.wakeLock) {
      this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
    document.documentElement.classList.remove('standby-kiosk-active');
    document.body.classList.remove('standby-kiosk-active');
    this.modeOverride = null;
    this.wallpaperUrlOverride = null;
    this.overlay?.remove();
    this.overlay = null;
    const cb = this.onExit;
    this.onExit = null;
    cb?.();
  }

  private renderFrame(): void {
    if (!this.overlay || !this.latestState) return;
    const { config, activeAlertPulse } = this.latestState;
    const now = new Date();
    const bgEl = this.overlay.querySelector<HTMLElement>('#skBg');
    const dimEl = this.overlay.querySelector<HTMLElement>('#skDim');
    const pulseEl = this.overlay.querySelector<HTMLElement>('#skPulse');
    const clockEl = this.overlay.querySelector<HTMLElement>('#skClock');
    if (!bgEl || !dimEl || !pulseEl || !clockEl) return;

    // Background / Wallpaper / Ambient RGB (respect local preview override)
    const activeMode = this.modeOverride ?? config.mode;
    const activeWallpaperUrl = this.wallpaperUrlOverride ?? config.wallpaperUrl;
    bgEl.className = 'standby-kiosk-bg';
    if (activeMode === 'ambient') {
      if (config.ambientEffect === 'cycle') {
        bgEl.style.backgroundImage = '';
        bgEl.style.backgroundColor = '';
        bgEl.classList.add('cycle');
      } else {
        bgEl.style.backgroundImage = '';
        bgEl.style.backgroundColor = config.ambientColor;
        if (config.ambientEffect === 'breathe') bgEl.classList.add('breathe');
      }
      bgEl.style.filter = '';
    } else if (activeMode === 'wallpaper' && activeWallpaperUrl) {
      const resolvedUrl =
        activeWallpaperUrl.startsWith('/api/') && this.apiBaseUrl
          ? `${this.apiBaseUrl}${activeWallpaperUrl}`
          : activeWallpaperUrl;
      bgEl.style.backgroundColor = '#000000';
      bgEl.style.backgroundImage = `url("${resolvedUrl.replace(/"/g, '')}")`;
      bgEl.style.filter = config.wallpaperBlur > 0 ? `blur(${config.wallpaperBlur}px)` : '';
    } else {
      bgEl.style.backgroundImage = '';
      bgEl.style.backgroundColor = '#000000';
      bgEl.style.filter = '';
    }

    // Dimmer based on configured brightness / night schedule / wallpaperDim
    const inNight =
      config.nightModeEnabled && isWithinNightWindow(now, config.nightStart, config.nightEnd);
    const effectiveBrightness = inNight ? config.nightBrightness : config.brightness;
    const baseDim = Math.max(0, Math.min(0.92, 1 - effectiveBrightness / 100));
    const wpDim = activeMode === 'wallpaper' ? Math.max(0, Math.min(0.85, (config.wallpaperDim || 0) / 100)) : 0;
    dimEl.style.opacity = String(Math.max(baseDim, wpDim));

    // Deck alert pulse overlay
    const pulseActive =
      config.reactToDeckAlerts &&
      activeAlertPulse &&
      activeAlertPulse.expiresAt > Date.now();
    if (pulseActive && activeAlertPulse) {
      pulseEl.style.display = 'block';
      pulseEl.style.background = `radial-gradient(circle, ${activeAlertPulse.color}66 0%, ${activeAlertPulse.color} 100%)`;
    } else {
      pulseEl.style.display = 'none';
    }

    // OLED pixel shift once per minute
    if (config.pixelShiftEnabled && now.getMinutes() !== this.lastMinute) {
      this.lastMinute = now.getMinutes();
      this.shiftIndex = (this.shiftIndex + 1) % 5;
    }
    const offsets = [
      [0, 0],
      [6, -4],
      [-5, 5],
      [4, 6],
      [-6, -3],
    ];
    const [ox, oy] = config.pixelShiftEnabled ? offsets[this.shiftIndex] : [0, 0];
    clockEl.style.transform = `translate(${ox}px, ${oy}px)`;

    // Clock rendering (hidden in pure ambient mode except optional alert label)
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const dateText = now.toLocaleDateString('es-CO', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });

    if (activeMode === 'ambient') {
      clockEl.innerHTML = pulseActive && activeAlertPulse
        ? `<div class="standby-alert-label">${activeAlertPulse.label}</div>`
        : '';
      return;
    }

    let timeHtml = `<div class="standby-time-minimal"><span>${hh}</span><span class="standby-colon">:</span><span>${mm}</span></div>`;
    if (config.clockStyle === 'flip') {
      timeHtml = `
        <div class="standby-time-flip">
          <div class="standby-flip-card">${hh}</div>
          <span class="standby-flip-colon">:</span>
          <div class="standby-flip-card">${mm}</div>
        </div>
      `;
    } else if (config.clockStyle === 'analog') {
      timeHtml = renderAnalogSvg(now);
    }

    clockEl.innerHTML = `
      ${timeHtml}
      <div class="standby-date">${dateText}</div>
      ${pulseActive && activeAlertPulse ? `<div class="standby-alert-label">${activeAlertPulse.label}</div>` : ''}
    `;
  }
}
