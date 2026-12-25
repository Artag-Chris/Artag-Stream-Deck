import type { AppStore } from '../../../../application/AppStore';
import { ICONS } from '../../../icons';

export interface ControlsTabHandlers {
  onOpenFiles: () => void;
  onTakeScreenshot: () => void;
  onOpenRemoteDesktop: () => void;
}

export function renderControlsPane(): string {
  return `
    <div class="sys-pane active" id="sysPaneControls">
      <div class="sys-controls-layout">
        <div class="sys-audio-row">
          <div class="yt-volume-card sys-vol-card">
            <div class="vol-header">
              <span>Volumen General del PC</span>
              <strong id="sysVolVal">--%</strong>
            </div>
            <div class="vol-controls">
              <button class="vol-step-btn" id="sysMuteBtn" title="Silenciar PC">${ICONS.mute}</button>
              <button class="vol-step-btn" data-sys-action="volume_down">${ICONS.volumeDown}</button>
              <input type="range" id="sysVolSlider" min="0" max="100" step="2" value="50" />
              <button class="vol-step-btn" data-sys-action="volume_up">${ICONS.volumeUp}</button>
            </div>
          </div>

          <button class="deck-key sys-mic-card" id="sysMicBtn" data-sys-action="mic_mute_toggle" style="--key-accent:#10b981">
            <span class="key-icon" id="sysMicIcon">${ICONS.mic}</span>
            <span class="key-label" id="sysMicLabel">Micrófono Activo</span>
          </button>
        </div>

        <div class="sys-actions-grid">
          <button class="deck-key" id="sysQuickShotBtn" data-sys-action="screenshot" style="--key-accent:#10b981">
            <span class="key-icon">${ICONS.camera}</span>
            <span class="key-label">Captura</span>
          </button>
          <button class="deck-key" data-sys-action="open_sound_settings" style="--key-accent:#22d3ee">
            <span class="key-icon">${ICONS.volumeUp}</span>
            <span class="key-label">Sonido</span>
          </button>
          <button class="deck-key" data-sys-action="monitors_off" style="--key-accent:#0f766e">
            <span class="key-icon">${ICONS.moon}</span>
            <span class="key-label">Apagar Pantallas</span>
          </button>
          <button class="deck-key" data-sys-action="minimize_all" title="Ver y controlar el escritorio del PC" style="--key-accent:#14b8a6">
            <span class="key-icon">${ICONS.home}</span>
            <span class="key-label">Escritorio</span>
          </button>
          <button class="deck-key" data-sys-action="privacy_mode" style="--key-accent:#6366f1">
            <span class="key-icon">${ICONS.shield}</span>
            <span class="key-label">Privacidad</span>
          </button>
          <button class="deck-key" data-sys-action="close_active_window" style="--key-accent:#f59e0b">
            <span class="key-icon">${ICONS.stop}</span>
            <span class="key-label">Cerrar Ventana</span>
          </button>
          <button class="deck-key" data-sys-action="focus_browser" style="--key-accent:#38bdf8">
            <span class="key-icon">${ICONS.globe}</span>
            <span class="key-label">Traer Comet</span>
          </button>
          <button class="deck-key" data-confirm="¿Cerrar TODAS las pestañas abiertas en Comet?" data-sys-action="close_browser_tabs" style="--key-accent:#ef4444">
            <span class="key-icon">${ICONS.tabsClose}</span>
            <span class="key-label">Cerrar Pestañas</span>
          </button>
          <button class="deck-key" data-sys-action="close_other_browser_tabs" style="--key-accent:#f97316">
            <span class="key-icon">${ICONS.tabsClose}</span>
            <span class="key-label">Otras Pestañas</span>
          </button>
          <button class="deck-key" data-sys-action="open_display_settings" style="--key-accent:#8b5cf6">
            <span class="key-icon">${ICONS.system}</span>
            <span class="key-label">Pantallas</span>
          </button>
          <button class="deck-key" data-sys-action="open_taskmgr" style="--key-accent:#ec4899">
            <span class="key-icon">${ICONS.activity}</span>
            <span class="key-label">Tareas</span>
          </button>
          <button class="deck-key" id="sysOpenFilesSubmenuBtn" style="--key-accent:#0ea5e9">
            <span class="key-icon">${ICONS.folder}</span>
            <span class="key-label">Archivos</span>
          </button>
          <button class="deck-key" data-sys-action="open_terminal" style="--key-accent:#64748b">
            <span class="key-icon">${ICONS.terminal}</span>
            <span class="key-label">Terminal</span>
          </button>
          <button class="deck-key" data-confirm="¿Vaciar la Papelera de Reciclaje?" data-sys-action="empty_recycle_bin" style="--key-accent:#f59e0b">
            <span class="key-icon">${ICONS.trash}</span>
            <span class="key-label">Papelera</span>
          </button>
        </div>

        <div class="sys-power-bar">
          <div class="power-group">
            <button class="pwr-btn" data-sys-action="lock_pc">${ICONS.lock}<span>Bloquear</span></button>
            <button class="pwr-btn" data-confirm="¿Reiniciar el servicio Sunshine (Moonlight)?" data-sys-action="restart_sunshine">${ICONS.refresh}<span>Sunshine</span></button>
            <button class="pwr-btn" data-confirm="¿Suspender el PC?" data-sys-action="sleep_pc">${ICONS.moon}<span>Suspender</span></button>
            <button class="pwr-btn warn" data-confirm="¿Reiniciar el PC ahora?" data-sys-action="restart_pc">${ICONS.refresh}<span>Reiniciar</span></button>
            <button class="pwr-btn danger" data-confirm="¿APAGAR el PC ahora?" data-sys-action="shutdown_pc">${ICONS.power}<span>Apagar PC</span></button>
          </div>
          <div class="timer-group">
            <span class="timer-label" id="sysTimerLabel">Apagado programado:</span>
            <button class="tmr-btn" data-schedule="15">15m</button>
            <button class="tmr-btn" data-schedule="30">30m</button>
            <button class="tmr-btn" data-schedule="60">60m</button>
            <button class="tmr-btn cancel" data-sys-action="cancel_shutdown">Cancelar</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export class ControlsTab {
  private isDraggingVol = false;

  mount(container: HTMLElement, store: AppStore, handlers: ControlsTabHandlers): void {
    container.querySelector('#sysOpenFilesSubmenuBtn')?.addEventListener('click', handlers.onOpenFiles);

    container.querySelector('#sysMuteBtn')?.addEventListener('click', () => {
      store.triggerAction('system', 'mute_toggle');
    });

    const volSlider = container.querySelector<HTMLInputElement>('#sysVolSlider');
    const volVal = container.querySelector<HTMLElement>('#sysVolVal');
    if (volSlider && volVal) {
      volSlider.addEventListener('pointerdown', () => {
        this.isDraggingVol = true;
      });
      volSlider.addEventListener('input', () => {
        volVal.textContent = `${volSlider.value}%`;
      });
      volSlider.addEventListener('change', () => {
        this.isDraggingVol = false;
        store.triggerAction('system', 'volume_set', { volume: Number(volSlider.value) }, true);
      });
    }

    container.querySelectorAll<HTMLButtonElement>('[data-sys-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const confirmMsg = btn.dataset.confirm;
        if (confirmMsg && !confirm(confirmMsg)) return;
        const action = btn.dataset.sysAction!;
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 160);
        if (action === 'screenshot') {
          handlers.onTakeScreenshot();
          return;
        }
        if (action === 'minimize_all') {
          handlers.onOpenRemoteDesktop();
          return;
        }
        store.triggerAction('system', action);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-schedule]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mins = Number(btn.dataset.schedule || '30');
        if (confirm(`¿Programar apagado del PC en ${mins} minutos?`)) {
          store.triggerAction('system', 'schedule_shutdown', { minutes: mins });
        }
      });
    });
  }

  unmount(): void {
    this.isDraggingVol = false;
  }

  update(root: HTMLElement, store: AppStore): void {
    const sys = store.getSystemState();
    const { audio } = sys;

    const volSlider = root.querySelector<HTMLInputElement>('#sysVolSlider');
    const volVal = root.querySelector<HTMLElement>('#sysVolVal');
    const muteBtn = root.querySelector<HTMLElement>('#sysMuteBtn');
    const micBtn = root.querySelector<HTMLElement>('#sysMicBtn');
    const micIcon = root.querySelector<HTMLElement>('#sysMicIcon');
    const micLabel = root.querySelector<HTMLElement>('#sysMicLabel');
    const timerLabel = root.querySelector<HTMLElement>('#sysTimerLabel');

    if (!this.isDraggingVol && volSlider && volVal) {
      volSlider.value = String(audio.volume);
      volVal.textContent = audio.muted ? 'MUTE' : `${audio.volume}%`;
    }
    muteBtn?.classList.toggle('is-muted', audio.muted);

    if (micBtn && micIcon && micLabel) {
      micBtn.classList.toggle('mic-muted', audio.micMuted);
      micBtn.style.setProperty('--key-accent', audio.micMuted ? '#ef4444' : '#10b981');
      micIcon.innerHTML = audio.micMuted ? ICONS.micOff : ICONS.mic;
      micLabel.textContent = audio.micMuted ? 'Mic Silenciado' : 'Micrófono Activo';
    }

    if (timerLabel) {
      if (sys.shutdownScheduledAt) {
        const leftMin = Math.max(1, Math.ceil((sys.shutdownScheduledAt - Date.now()) / 60000));
        timerLabel.textContent = `Apagando en ~${leftMin}m:`;
        timerLabel.classList.add('active-timer');
      } else {
        timerLabel.textContent = 'Apagado programado:';
        timerLabel.classList.remove('active-timer');
      }
    }
  }
}
