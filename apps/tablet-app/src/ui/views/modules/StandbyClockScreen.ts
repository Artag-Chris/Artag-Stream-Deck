import type { StandbyState } from '@artag/contracts';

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
  return `
    <svg viewBox="0 0 200 200" style="width:min(62dvw,58dvh);height:min(62dvw,58dvh);">
      <circle cx="100" cy="100" r="92" fill="rgba(15,23,42,0.45)" stroke="rgba(248,250,252,0.28)" stroke-width="3" />
      <line x1="100" y1="100" x2="100" y2="52" stroke="#f8fafc" stroke-width="6" stroke-linecap="round" transform="rotate(${hourAngle} 100 100)" />
      <line x1="100" y1="100" x2="100" y2="30" stroke="#e2e8f0" stroke-width="4" stroke-linecap="round" transform="rotate(${minAngle} 100 100)" />
      <line x1="100" y1="108" x2="100" y2="24" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" transform="rotate(${secAngle} 100 100)" />
      <circle cx="100" cy="100" r="5" fill="#f59e0b" />
    </svg>
  `;
}

export class StandbyClockScreen {
  private overlay: HTMLElement | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private shiftIndex = 0;
  private lastMinute = -1;
  private latestState: StandbyState | null = null;
  private onExit: (() => void) | null = null;

  open(state: StandbyState, onExit: () => void): void {
    this.latestState = state;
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
    }

    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }

    this.renderFrame();
    if (!this.tickTimer) {
      this.tickTimer = setInterval(() => this.renderFrame(), 1000);
    }
  }

  update(state: StandbyState): void {
    this.latestState = state;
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

    // Background / Wallpaper / Ambient RGB
    bgEl.className = 'standby-kiosk-bg';
    if (config.mode === 'ambient') {
      if (config.ambientEffect === 'cycle') {
        bgEl.style.backgroundImage = '';
        bgEl.style.backgroundColor = '';
        bgEl.classList.add('cycle');
      } else {
        bgEl.style.backgroundImage = '';
        bgEl.style.backgroundColor = config.ambientColor;
        if (config.ambientEffect === 'breathe') bgEl.classList.add('breathe');
      }
    } else if (config.mode === 'wallpaper' && config.wallpaperUrl) {
      bgEl.style.backgroundColor = '#000000';
      bgEl.style.backgroundImage = `url("${config.wallpaperUrl.replace(/"/g, '')}")`;
    } else {
      bgEl.style.backgroundImage = '';
      bgEl.style.backgroundColor = '#000000';
    }

    // Dimmer based on configured brightness / night schedule
    const inNight =
      config.nightModeEnabled && isWithinNightWindow(now, config.nightStart, config.nightEnd);
    const effectiveBrightness = inNight ? config.nightBrightness : config.brightness;
    dimEl.style.opacity = String(Math.max(0, Math.min(0.92, 1 - effectiveBrightness / 100)));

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

    if (config.mode === 'ambient') {
      clockEl.innerHTML = pulseActive && activeAlertPulse
        ? `<div class="standby-alert-label">${activeAlertPulse.label}</div>`
        : '';
      return;
    }

    let timeHtml = `<div class="standby-time-minimal">${hh}:${mm}</div>`;
    if (config.clockStyle === 'flip') {
      timeHtml = `
        <div class="standby-time-flip">
          <div class="standby-flip-card">${hh}</div>
          <span style="font-size:clamp(2.5rem,10dvw,6rem);opacity:0.65;">:</span>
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
