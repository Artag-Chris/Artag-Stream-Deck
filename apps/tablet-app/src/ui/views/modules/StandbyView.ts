import {
  INITIAL_STANDBY_STATE,
  STANDBY_AMBIENT_PRESETS,
  type StandbyAmbientPreset,
  type StandbyClockStyle,
  type StandbyMode,
  type StandbyState,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import { StandbyClockScreen } from './StandbyClockScreen';
import { renderStandbyWallpaperPanel } from './StandbyWallpaperPanel';
import '../../styles/standby.css';

function getStandbyState(store: AppStore): StandbyState {
  return (store.getState().moduleStates.standby as StandbyState | undefined) ?? INITIAL_STANDBY_STATE;
}

export class StandbyViewController {
  private root: HTMLElement | null = null;
  private lastSignature = '';
  private readonly kiosk = new StandbyClockScreen();

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.lastSignature = '';
    this.render(store);
  }

  update(store: AppStore): void {
    const state = getStandbyState(store);
    const baseUrl = store.getActiveHttpEndpoint()?.baseUrl || '';
    this.kiosk.update(state, baseUrl);
    if (!this.root) return;
    if (this.root.querySelector('input:focus, select:focus')) return;
    const sig = JSON.stringify([
      state.config,
      state.batteryWarning,
      state.telemetry?.batteryPercent,
      state.wallpapers.length,
      state.wallpaperSearchResults.length,
      state.wallpaperLoading,
      state.wallpaperError,
    ]);
    if (sig === this.lastSignature) return;
    this.render(store);
  }

  unmount(): void {
    this.kiosk.close();
    this.root = null;
    this.lastSignature = '';
  }

  private render(store: AppStore): void {
    if (!this.root) return;
    const state = getStandbyState(store);
    const cfg = state.config;
    this.lastSignature = JSON.stringify([
      cfg,
      state.batteryWarning,
      state.telemetry?.batteryPercent,
      state.wallpapers.length,
      state.wallpaperSearchResults.length,
      state.wallpaperLoading,
      state.wallpaperError,
    ]);

    const modes: Array<{ id: StandbyMode; label: string }> = [
      { id: 'clock', label: 'Reloj OLED' },
      { id: 'wallpaper', label: 'Wallpaper' },
      { id: 'ambient', label: 'Luz RGB' },
    ];
    const styles: Array<{ id: StandbyClockStyle; label: string }> = [
      { id: 'minimal', label: 'Minimalista' },
      { id: 'flip', label: 'Flip' },
      { id: 'analog', label: 'Analógico' },
    ];

    this.root.innerHTML = `
      <div class="standby-view">
        <div class="standby-head">
          <div class="standby-head-left">
            <button type="button" class="modal-btn" id="standbyBackBtn">${ICONS.back || ''} Inicio</button>
            <div>
              <h2 class="standby-title">Reloj & Luz RGB</h2>
              <p class="standby-sub">Modo StandBy listo para tu celular dedicado (cámara bajo demanda en Fase 2)</p>
            </div>
          </div>
          <div class="standby-row">
            ${cfg.wallpaperUrl ? `<button type="button" class="modal-btn" id="standbyLaunchWpBtn">Ver wallpaper aquí</button>` : ''}
            <button type="button" class="modal-btn primary" id="standbyLaunchKioskBtn">Abrir modo Reloj aquí</button>
          </div>
        </div>

        ${state.batteryWarning ? `<div class="standby-warning">⚠️ ${state.batteryWarning}</div>` : ''}

        <div class="standby-grid">
          <div class="standby-card">
            <h3>Modo de pantalla</h3>
            <div class="standby-row">
              ${modes.map((m) => `<button type="button" class="standby-pill${cfg.mode === m.id ? ' active' : ''}" data-mode="${m.id}">${m.label}</button>`).join('')}
            </div>
            <h3>Estilo de reloj</h3>
            <div class="standby-row">
              ${styles.map((s) => `<button type="button" class="standby-pill${cfg.clockStyle === s.id ? ' active' : ''}" data-style="${s.id}">${s.label}</button>`).join('')}
            </div>
            <label class="standby-field">
              Brillo normal (${cfg.brightness}%)
              <input type="range" id="standbyBrightness" min="5" max="100" value="${cfg.brightness}" />
            </label>
          </div>

          <div class="standby-card">
            <h3>Luz Ambiental / Mini barra RGB</h3>
            <div class="standby-row">
              ${(Object.keys(STANDBY_AMBIENT_PRESETS) as Array<Exclude<StandbyAmbientPreset, 'custom'>>)
                .map((key) => {
                  const p = STANDBY_AMBIENT_PRESETS[key];
                  return `<button type="button" class="standby-pill${cfg.mode === 'ambient' && cfg.ambientPreset === key ? ' active' : ''}" data-preset="${key}"><span class="standby-preset-dot" style="background:${p.color};"></span>${p.label}</button>`;
                })
                .join('')}
            </div>
            <div class="standby-row">
              <button type="button" class="modal-btn" id="standbyTestGreenBtn">Probar pulso verde</button>
              <button type="button" class="modal-btn" id="standbyTestYellowBtn">Pulso amarillo</button>
            </div>
            <label class="standby-field">
              Wallpaper (URL de imagen opcional)
              <input type="url" id="standbyWallpaperInput" value="${cfg.wallpaperUrl}" placeholder="https://..." />
            </label>
            <button type="button" class="modal-btn" id="standbySaveWallpaperBtn">Guardar Wallpaper</button>
          </div>

          <div class="standby-card">
            <h3>Energía, pantalla y batería (80%)</h3>
            <label class="standby-toggle">
              <span>Pixel shift anti-burn-in (OLED)</span>
              <input type="checkbox" id="standbyPixelShift" ${cfg.pixelShiftEnabled ? 'checked' : ''} />
            </label>
            <label class="standby-toggle">
              <span>Modo noche automático</span>
              <input type="checkbox" id="standbyNightMode" ${cfg.nightModeEnabled ? 'checked' : ''} />
            </label>
            <div class="standby-row">
              <label class="standby-field" style="flex:1;">
                Inicio noche
                <input type="time" id="standbyNightStart" value="${cfg.nightStart}" />
              </label>
              <label class="standby-field" style="flex:1;">
                Fin noche
                <input type="time" id="standbyNightEnd" value="${cfg.nightEnd}" />
              </label>
            </div>
            <label class="standby-field">
              Alerta batería cargando (%)
              <input type="number" id="standbyBatteryLimit" min="60" max="95" value="${cfg.batteryAlertPercent}" />
            </label>
            <label class="standby-toggle">
              <span>Reaccionar a alertas del Deck</span>
              <input type="checkbox" id="standbyReactAlerts" ${cfg.reactToDeckAlerts ? 'checked' : ''} />
            </label>
            <button type="button" class="modal-btn primary" id="standbySaveEnergyBtn">Guardar ajustes</button>
          </div>
        </div>
        <div id="standbyWallpaperPanelMount"></div>
      </div>
    `;

    this.root.querySelector('#standbyBackBtn')?.addEventListener('click', () => store.goHome());
    this.root.querySelector('#standbyLaunchKioskBtn')?.addEventListener('click', () => {
      const baseUrl = store.getActiveHttpEndpoint()?.baseUrl || '';
      this.kiosk.open(getStandbyState(store), () => {}, baseUrl);
    });
    this.root.querySelector('#standbyLaunchWpBtn')?.addEventListener('click', () => {
      const baseUrl = store.getActiveHttpEndpoint()?.baseUrl || '';
      const cur = getStandbyState(store);
      this.kiosk.open(cur, () => {}, baseUrl, {
        modeOverride: 'wallpaper',
        wallpaperUrlOverride: cur.config.wallpaperUrl,
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('standby', 'set_mode', { mode: btn.dataset.mode });
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('standby', 'update_config', { clockStyle: btn.dataset.style });
      });
    });
    this.root.querySelector('#standbyBrightness')?.addEventListener('change', (e) => {
      const brightness = Number((e.target as HTMLInputElement).value);
      void store.triggerAction('standby', 'update_config', { brightness });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('standby', 'set_ambient', { preset: btn.dataset.preset });
      });
    });
    this.root.querySelector('#standbyTestGreenBtn')?.addEventListener('click', () => {
      void store.triggerAction('standby', 'trigger_alert_pulse', {
        color: '#22c55e',
        label: 'Agente completado',
        durationMs: 5000,
      });
    });
    this.root.querySelector('#standbyTestYellowBtn')?.addEventListener('click', () => {
      void store.triggerAction('standby', 'trigger_alert_pulse', {
        color: '#eab308',
        label: 'Aprobación pendiente',
        durationMs: 5000,
      });
    });
    this.root.querySelector('#standbySaveWallpaperBtn')?.addEventListener('click', () => {
      const url = (this.root?.querySelector('#standbyWallpaperInput') as HTMLInputElement | null)?.value || '';
      void store.triggerAction('standby', 'update_config', { wallpaperUrl: url, mode: url ? 'wallpaper' : 'clock' });
    });
    this.root.querySelector('#standbySaveEnergyBtn')?.addEventListener('click', () => {
      const pixelShiftEnabled = Boolean((this.root?.querySelector('#standbyPixelShift') as HTMLInputElement)?.checked);
      const nightModeEnabled = Boolean((this.root?.querySelector('#standbyNightMode') as HTMLInputElement)?.checked);
      const nightStart = (this.root?.querySelector('#standbyNightStart') as HTMLInputElement)?.value || '23:00';
      const nightEnd = (this.root?.querySelector('#standbyNightEnd') as HTMLInputElement)?.value || '07:00';
      const batteryAlertPercent = Number((this.root?.querySelector('#standbyBatteryLimit') as HTMLInputElement)?.value || 80);
      const reactToDeckAlerts = Boolean((this.root?.querySelector('#standbyReactAlerts') as HTMLInputElement)?.checked);
      void store.triggerAction('standby', 'update_config', {
        pixelShiftEnabled,
        nightModeEnabled,
        nightStart,
        nightEnd,
        batteryAlertPercent,
        reactToDeckAlerts,
      });
    });

    renderStandbyWallpaperPanel(
      this.root.querySelector('#standbyWallpaperPanelMount'),
      store,
      state,
      (overrideUrl) => {
        const baseUrl = store.getActiveHttpEndpoint()?.baseUrl || '';
        const cur = getStandbyState(store);
        this.kiosk.open(cur, () => {}, baseUrl, {
          modeOverride: 'wallpaper',
          wallpaperUrlOverride: overrideUrl || cur.config.wallpaperUrl,
        });
      }
    );
  }
}
