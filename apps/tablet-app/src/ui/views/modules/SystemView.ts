import type { FileEntry, FileRootEntry, ScreenshotInfo } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/remote-desktop.css';
import '../../styles/system.css';

type SystemTab = 'controls' | 'captures' | 'files' | 'status' | 'hud';

function formatShotTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatUptime(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function tempClass(temp: number | null): string {
  if (temp == null) return '';
  if (temp >= 82) return 'hot';
  if (temp >= 68) return 'warm';
  return 'cool';
}

function buildSparkline(values: number[], color: string): string {
  if (values.length < 2) {
    return `<svg viewBox="0 0 300 70" preserveAspectRatio="none"><line x1="0" y1="68" x2="300" y2="68" stroke="${color}" stroke-opacity="0.35" stroke-width="2"/></svg>`;
  }
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 300;
      const clamped = Math.max(0, Math.min(100, v));
      const y = 66 - (clamped / 100) * 60;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return `
    <svg viewBox="0 0 300 70" preserveAspectRatio="none">
      <polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${pts}" />
    </svg>
  `;
}

export class SystemViewController {
  private root: HTMLElement | null = null;
  private storeRef: AppStore | null = null;
  private activeTab: SystemTab = 'controls';
  private isDraggingVol = false;
  private fsRoots: FileRootEntry[] = [];
  private fsCurrentPath: string | null = null;
  private fsParentPath: string | null = null;
  private fsEntries: FileEntry[] = [];
  private fsLoading = false;
  private fsClipboard: { mode: 'move' | 'copy'; path: string; name: string } | null = null;
  private shotsSignature: string | null = null;
  private shotsLoading = false;
  private shotsBusy = false;
  private lightboxEl: HTMLElement | null = null;
  private lightboxIndex = -1;
  private lightboxKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private deskEl: HTMLElement | null = null;
  private deskTimer: number | null = null;
  private deskKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private deskObjectUrl: string | null = null;
  private deskLoaded = false;
  private deskStatusMode: 'live' | 'loading' | 'error' = 'loading';
  private deskNoticeUntil = 0;
  private deskLastNx = 0.5;
  private deskLastNy = 0.5;
  private deskMoveInFlight = false;
  private deskPendingMove: { nx: number; ny: number } | null = null;
  private deskLastMoveSent = 0;
  private deskPointer: {
    pointerId: number;
    startX: number;
    startY: number;
    startNx: number;
    startNy: number;
    dragging: boolean;
    longPress: boolean;
    timer: number;
  } | null = null;
  private deskPendingTap: {
    timer: number;
    nx: number;
    ny: number;
    clientX: number;
    clientY: number;
    time: number;
  } | null = null;

  mount(container: HTMLElement, store: AppStore): void {
    this.activeTab = 'controls';
    this.closeLightbox();
    this.closeRemoteDesktop();
    this.shotsSignature = null;
    this.shotsLoading = false;

    container.innerHTML = `
      <div class="sys-view">
        <div class="yt-subbar">
          <button class="back-btn" id="sysBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>

          <div class="sys-tab-switcher">
            <button class="st-tab active" data-sys-tab="controls" id="sysTabControls">Controles</button>
            <button class="st-tab" data-sys-tab="captures" id="sysTabCaptures">Capturas</button>
            <button class="st-tab" data-sys-tab="files" id="sysTabFiles">Archivos</button>
            <button class="st-tab" data-sys-tab="status" id="sysTabStatus">Estado</button>
            <button class="st-tab" data-sys-tab="hud" id="sysTabHud">HUD</button>
          </div>

          <div class="yt-subbar-actions">
            <button class="chip-btn" id="sysRefreshBtn">
              <span class="btn-svg">${ICONS.refresh}</span>
              <span>Actualizar</span>
            </button>
          </div>
        </div>

        <!-- TAB 1: CONTROLES -->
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

        <!-- TAB 2: ESTADO DEL PC & SPECS -->
        <div class="sys-pane" id="sysPaneStatus">
          <div class="sys-status-layout">
            <div class="specs-card" id="sysSpecsCard"></div>
            <div class="hw-grid" id="sysHwGrid"></div>
            <div class="disks-card" id="sysDisksCard"></div>
          </div>
        </div>

        <!-- TAB 3: GAMING HUD -->
        <div class="sys-pane" id="sysPaneHud">
          <div class="hud-layout">
            <div class="hud-banner" id="hudBanner">
              <span class="hud-dot"></span>
              <span id="hudGameTitle">Sin juego activo en Steam o RecompLauncher</span>
            </div>

            <div class="hud-kpi-grid">
              <div class="hud-kpi fps-kpi">
                <span class="kpi-label">FPS</span>
                <span class="kpi-big" id="hudFpsVal">--</span>
                <span class="kpi-sub" id="hudFpsSub">PresentMon opcional</span>
              </div>
              <div class="hud-kpi">
                <span class="kpi-label">GPU TEMP / USO</span>
                <span class="kpi-big" id="hudGpuTemp">--°C</span>
                <span class="kpi-sub" id="hudGpuSub">Uso --% • VRAM --</span>
              </div>
              <div class="hud-kpi">
                <span class="kpi-label">CPU TEMP / USO</span>
                <span class="kpi-big" id="hudCpuTemp">--°C</span>
                <span class="kpi-sub" id="hudCpuSub">Uso --%</span>
              </div>
              <div class="hud-kpi">
                <span class="kpi-label">MEMORIA RAM</span>
                <span class="kpi-big" id="hudRamPct">--%</span>
                <span class="kpi-sub" id="hudRamSub">-- / -- GB</span>
              </div>
            </div>

            <div class="hud-charts-row">
              <div class="hud-chart-card">
                <div class="chart-head"><span>Historial GPU %</span><strong id="hudChartGpu">--%</strong></div>
                <div class="chart-svg" id="hudGpuSpark"></div>
              </div>
              <div class="hud-chart-card">
                <div class="chart-head"><span>Historial CPU %</span><strong id="hudChartCpu">--%</strong></div>
                <div class="chart-svg" id="hudCpuSpark"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB CAPTURAS: GALERÍA DE CAPTURAS DE PANTALLA DEL PC -->
        <div class="sys-pane" id="sysPaneCaptures">
          <div class="shots-layout">
            <div class="shots-toolbar">
              <button type="button" class="chip-btn shots-capture-btn" id="shotsCaptureBtn">
                <span class="btn-svg">${ICONS.camera}</span>
                <span>Capturar pantalla</span>
              </button>
              <button type="button" class="chip-btn" id="shotsRefreshBtn">
                <span class="btn-svg">${ICONS.refresh}</span>
                <span>Actualizar</span>
              </button>
              <button type="button" class="chip-btn" id="shotsFolderBtn">
                <span class="btn-svg">${ICONS.folder}</span>
                <span>Abrir carpeta en PC</span>
              </button>
              <span class="shots-count" id="shotsCount">0 capturas</span>
            </div>
            <div class="shots-hint">Toca una captura para verla a pantalla completa. Se guardan en el PC y se muestran aquí al instante.</div>
            <div class="shots-grid" id="shotsGrid"></div>
          </div>
        </div>

        <!-- TAB 4: EXPLORADOR DE ARCHIVOS REMOTO -->
        <div class="sys-pane" id="sysPaneFiles">
          <div class="fs-layout">
            <div class="fs-toolbar">
              <button type="button" class="chip-btn" id="fsHomeBtn">🏠 Inicio</button>
              <button type="button" class="chip-btn" id="fsUpBtn">⬆ Subir</button>
              <button type="button" class="chip-btn" id="fsRefreshBtn">↻</button>
              <button type="button" class="chip-btn" id="fsMkdirBtn">+ Carpeta</button>
              <button type="button" class="chip-btn" id="fsOpenPcBtn">🖥️ Abrir PC</button>
            </div>
            <div class="fs-path-bar" id="fsPathText">Accesos rápidos y discos</div>
            <div class="fs-clip-bar" id="fsClipBar" style="display:none;">
              <span id="fsClipLabel">-</span>
              <div class="fs-clip-actions">
                <button type="button" class="modal-btn primary" id="fsPasteBtn">📋 Pegar aquí</button>
                <button type="button" class="modal-btn" id="fsCancelClipBtn">✕</button>
              </div>
            </div>
            <div class="fs-list" id="fsList"></div>
          </div>
        </div>
      </div>
    `;

    this.root = container;
    this.storeRef = store;

    container.querySelector('#sysBackBtn')?.addEventListener('click', () => store.goHome());
    container.querySelector('#sysRefreshBtn')?.addEventListener('click', () => {
      store.triggerAction('system', 'refresh_hardware');
    });

    container.querySelectorAll<HTMLButtonElement>('[data-sys-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.sysTab as SystemTab) || 'controls';
        this.syncTabs();
        if (this.activeTab === 'files') {
          void this.ensureFilesLoaded();
        } else if (this.activeTab === 'captures') {
          void this.loadShots(true);
        }
      });
    });

    container.querySelector('#sysOpenFilesSubmenuBtn')?.addEventListener('click', () => {
      this.activeTab = 'files';
      this.syncTabs();
      void this.ensureFilesLoaded();
    });

    container.querySelector('#shotsCaptureBtn')?.addEventListener('click', () => {
      void this.takeScreenshot();
    });
    container.querySelector('#shotsRefreshBtn')?.addEventListener('click', () => {
      void this.loadShots(true);
    });
    container.querySelector('#shotsFolderBtn')?.addEventListener('click', () => {
      store.triggerAction('system', 'open_screenshots_folder');
    });

    container.querySelector('#fsHomeBtn')?.addEventListener('click', () => {
      this.fsCurrentPath = null;
      this.fsParentPath = null;
      void this.loadRoots();
    });
    container.querySelector('#fsUpBtn')?.addEventListener('click', () => {
      if (this.fsParentPath) {
        void this.loadDir(this.fsParentPath);
      } else {
        this.fsCurrentPath = null;
        void this.loadRoots();
      }
    });
    container.querySelector('#fsRefreshBtn')?.addEventListener('click', () => {
      if (this.fsCurrentPath) void this.loadDir(this.fsCurrentPath);
      else void this.loadRoots();
    });
    container.querySelector('#fsMkdirBtn')?.addEventListener('click', async () => {
      if (!this.fsCurrentPath) {
        store.showToast('Entra primero a una carpeta para crear una subcarpeta', true);
        return;
      }
      const name = prompt('Nombre de la nueva carpeta:');
      if (!name?.trim()) return;
      const res = await store.triggerAction('system', 'fs_mkdir', {
        parentPath: this.fsCurrentPath,
        name: name.trim(),
      });
      if (res.ok) void this.loadDir(this.fsCurrentPath);
    });
    container.querySelector('#fsOpenPcBtn')?.addEventListener('click', () => {
      if (this.fsCurrentPath) {
        store.triggerAction('system', 'fs_open_on_pc', { path: this.fsCurrentPath });
      } else {
        store.triggerAction('system', 'open_explorer');
      }
    });
    container.querySelector('#fsPasteBtn')?.addEventListener('click', async () => {
      if (!this.fsClipboard || !this.fsCurrentPath) return;
      const action = this.fsClipboard.mode === 'move' ? 'fs_move' : 'fs_copy';
      const res = await store.triggerAction('system', action, {
        sourcePath: this.fsClipboard.path,
        destDir: this.fsCurrentPath,
      });
      if (res.ok) {
        if (this.fsClipboard.mode === 'move') this.fsClipboard = null;
        void this.loadDir(this.fsCurrentPath);
      }
    });
    container.querySelector('#fsCancelClipBtn')?.addEventListener('click', () => {
      this.fsClipboard = null;
      this.renderFileExplorer();
    });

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
          void this.takeScreenshot();
          return;
        }
        if (action === 'minimize_all') {
          void this.openRemoteDesktop();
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

    this.syncTabs();
    this.update(store);
  }

  unmount(): void {
    this.closeLightbox();
    this.closeRemoteDesktop();
    this.root = null;
    this.storeRef = null;
  }

  private syncTabs(): void {
    if (!this.root) return;
    this.root.querySelector('#sysTabControls')?.classList.toggle('active', this.activeTab === 'controls');
    this.root.querySelector('#sysTabCaptures')?.classList.toggle('active', this.activeTab === 'captures');
    this.root.querySelector('#sysTabFiles')?.classList.toggle('active', this.activeTab === 'files');
    this.root.querySelector('#sysTabStatus')?.classList.toggle('active', this.activeTab === 'status');
    this.root.querySelector('#sysTabHud')?.classList.toggle('active', this.activeTab === 'hud');

    this.root.querySelector('#sysPaneControls')?.classList.toggle('active', this.activeTab === 'controls');
    this.root.querySelector('#sysPaneCaptures')?.classList.toggle('active', this.activeTab === 'captures');
    this.root.querySelector('#sysPaneFiles')?.classList.toggle('active', this.activeTab === 'files');
    this.root.querySelector('#sysPaneStatus')?.classList.toggle('active', this.activeTab === 'status');
    this.root.querySelector('#sysPaneHud')?.classList.toggle('active', this.activeTab === 'hud');
  }

  private async takeScreenshot(): Promise<void> {
    if (!this.storeRef || this.shotsBusy) return;
    const store = this.storeRef;
    this.shotsBusy = true;
    this.setShotsBusy(true);
    try {
      const res = await store.triggerAction('system', 'screenshot');
      if (!res.ok) return;
      // Al tomarla, abrir la galería para que la captura quede visible de inmediato.
      this.activeTab = 'captures';
      this.syncTabs();
      await this.loadShots(true);
    } finally {
      this.shotsBusy = false;
      this.setShotsBusy(false);
    }
  }

  private setShotsBusy(busy: boolean): void {
    if (!this.root) return;
    const btn = this.root.querySelector<HTMLButtonElement>('#shotsCaptureBtn');
    if (btn) {
      btn.disabled = busy;
      btn.classList.toggle('is-busy', busy);
    }
  }

  private async loadShots(forceRender = false): Promise<void> {
    if (!this.storeRef) return;
    if (forceRender) this.shotsSignature = null;
    if (this.storeRef.getState().connectionStatus === 'connected' && !this.shotsLoading) {
      this.shotsLoading = true;
      try {
        await this.storeRef.triggerAction('system', 'screenshots_list', undefined, true);
      } finally {
        this.shotsLoading = false;
      }
    }
    this.renderShots();
  }

  private renderShots(): void {
    if (!this.root || !this.storeRef) return;
    const store = this.storeRef;
    const grid = this.root.querySelector<HTMLElement>('#shotsGrid');
    if (!grid) return;
    const shots = store.getSystemState().screenshots || [];
    const countEl = this.root.querySelector<HTMLElement>('#shotsCount');
    if (countEl) {
      countEl.textContent = `${shots.length} ${shots.length === 1 ? 'captura' : 'capturas'}`;
    }
    const signature = shots.map((s) => `${s.id}|${s.thumbId}|${s.capturedAt}`).join(',');
    if (signature !== this.shotsSignature) {
      this.shotsSignature = signature;
      if (shots.length === 0) {
        grid.innerHTML = `<div class="yt-results-empty shots-empty">Aún no hay capturas. Pulsa "Capturar pantalla" para tomar una foto del escritorio del PC y verla aquí.</div>`;
      } else {
        grid.innerHTML = '';
        shots.forEach((shot, index) => {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'shot-card';
          const thumbUrl =
            store.getServerMediaUrl(`/api/screenshots/${encodeURIComponent(shot.thumbId)}`) || '';
          card.innerHTML = `
            <div class="shot-thumb">
              ${
                thumbUrl
                  ? `<img alt="Captura ${escapeHtml(formatShotTime(shot.capturedAt))}" loading="lazy" src="${escapeHtml(thumbUrl)}" />`
                  : `<span class="shot-placeholder">Sin conexión</span>`
              }
            </div>
            <div class="shot-meta">
              <strong>${escapeHtml(formatShotTime(shot.capturedAt))}</strong>
              <span>${shot.width}×${shot.height}${shot.sizeBytes ? ` · ${formatBytes(shot.sizeBytes)}` : ''}</span>
            </div>
          `;
          card.querySelector('img')?.addEventListener('error', () => {
            const thumb = card.querySelector<HTMLElement>('.shot-thumb');
            if (thumb) thumb.innerHTML = `<span class="shot-placeholder">Vista previa no disponible</span>`;
          });
          card.addEventListener('click', () => this.openLightbox(index));
          grid.appendChild(card);
        });
      }
    }
    if (this.lightboxEl) this.renderLightbox();
  }

  private openLightbox(index: number): void {
    if (!this.storeRef) return;
    const shots = this.storeRef.getSystemState().screenshots || [];
    if (index < 0 || index >= shots.length) return;
    this.lightboxIndex = index;

    if (!this.lightboxEl) {
      const overlay = document.createElement('div');
      overlay.className = 'shots-lightbox';
      overlay.id = 'shotsLightbox';
      overlay.innerHTML = `
        <div class="shots-lightbox-card" role="dialog" aria-modal="true" aria-label="Vista previa de captura">
          <div class="shots-lightbox-head">
            <div class="shots-lightbox-title">
              <strong id="shotsLightboxTitle">Captura</strong>
              <span id="shotsLightboxSub"></span>
            </div>
            <div class="shots-lightbox-actions">
              <a class="modal-btn" id="shotsLightboxOpen" target="_blank" rel="noopener">Abrir original</a>
              <button type="button" class="modal-btn" id="shotsLightboxFolder">Carpeta en PC</button>
              <button type="button" class="modal-btn primary" id="shotsLightboxClose">Cerrar</button>
            </div>
          </div>
          <div class="shots-lightbox-stage">
            <button type="button" class="shots-nav prev" id="shotsLightboxPrev" aria-label="Captura anterior">${ICONS.prev}</button>
            <div class="shots-lightbox-imgwrap">
              <img id="shotsLightboxImg" alt="Captura de pantalla del PC" />
            </div>
            <button type="button" class="shots-nav next" id="shotsLightboxNext" aria-label="Captura siguiente">${ICONS.next}</button>
          </div>
          <div class="shots-lightbox-foot" id="shotsLightboxFoot"></div>
        </div>
      `;
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) this.closeLightbox();
      });
      overlay.querySelector('#shotsLightboxClose')?.addEventListener('click', () => this.closeLightbox());
      overlay.querySelector('#shotsLightboxFolder')?.addEventListener('click', () => {
        this.storeRef?.triggerAction('system', 'open_screenshots_folder');
      });
      overlay.querySelector('#shotsLightboxPrev')?.addEventListener('click', () => this.stepLightbox(-1));
      overlay.querySelector('#shotsLightboxNext')?.addEventListener('click', () => this.stepLightbox(1));
      this.lightboxKeyHandler = (e: KeyboardEvent) => {
        if (e.key === 'Escape') this.closeLightbox();
        else if (e.key === 'ArrowLeft') this.stepLightbox(-1);
        else if (e.key === 'ArrowRight') this.stepLightbox(1);
      };
      document.addEventListener('keydown', this.lightboxKeyHandler);
      document.body.appendChild(overlay);
      this.lightboxEl = overlay;
    }
    this.renderLightbox();
  }

  private renderLightbox(): void {
    if (!this.lightboxEl || !this.storeRef) return;
    const store = this.storeRef;
    const shots = store.getSystemState().screenshots || [];
    if (this.lightboxIndex < 0 || this.lightboxIndex >= shots.length) {
      this.closeLightbox();
      return;
    }
    const shot = shots[this.lightboxIndex];
    const fullUrl = store.getServerMediaUrl(`/api/screenshots/${encodeURIComponent(shot.id)}`) || '';
    const img = this.lightboxEl.querySelector<HTMLImageElement>('#shotsLightboxImg');
    if (img && img.dataset.shotId !== shot.id) {
      img.dataset.shotId = shot.id;
      img.classList.remove('is-loaded');
      img.alt = `Captura del ${formatShotTime(shot.capturedAt)}`;
      img.onload = () => img.classList.add('is-loaded');
      img.onerror = () => img.classList.add('is-loaded');
      img.src = fullUrl;
    }
    const title = this.lightboxEl.querySelector<HTMLElement>('#shotsLightboxTitle');
    if (title) title.textContent = `Captura · ${formatShotTime(shot.capturedAt)}`;
    const sub = this.lightboxEl.querySelector<HTMLElement>('#shotsLightboxSub');
    if (sub) sub.textContent = `${shot.width}×${shot.height}${shot.sizeBytes ? ` · ${formatBytes(shot.sizeBytes)}` : ''}`;
    const openLink = this.lightboxEl.querySelector<HTMLAnchorElement>('#shotsLightboxOpen');
    if (openLink) openLink.href = fullUrl;
    const foot = this.lightboxEl.querySelector<HTMLElement>('#shotsLightboxFoot');
    if (foot) foot.textContent = `${this.lightboxIndex + 1} / ${shots.length}`;
    const prev = this.lightboxEl.querySelector<HTMLButtonElement>('#shotsLightboxPrev');
    const next = this.lightboxEl.querySelector<HTMLButtonElement>('#shotsLightboxNext');
    if (prev) prev.disabled = shots.length <= 1;
    if (next) next.disabled = shots.length <= 1;
  }

  private stepLightbox(delta: number): void {
    if (!this.storeRef) return;
    const shots = this.storeRef.getSystemState().screenshots || [];
    if (shots.length === 0) return;
    this.lightboxIndex = (this.lightboxIndex + delta + shots.length) % shots.length;
    this.renderLightbox();
  }

  private closeLightbox(): void {
    if (this.lightboxKeyHandler) {
      document.removeEventListener('keydown', this.lightboxKeyHandler);
      this.lightboxKeyHandler = null;
    }
    this.lightboxEl?.remove();
    this.lightboxEl = null;
    this.lightboxIndex = -1;
  }

  // ==================== ESCRITORIO REMOTO (VER + SELECCIONAR) ====================

  private async openRemoteDesktop(): Promise<void> {
    if (!this.storeRef || this.deskEl) return;
    const store = this.storeRef;
    this.buildDesktopOverlay();
    this.setDesktopStatus('Mostrando el escritorio del PC...', 'loading');
    try {
      // Minimizar todo para que el escritorio quede visible en el PC.
      await store.triggerAction('system', 'minimize_all', undefined, true);
    } catch {
      // aunque falle minimizar, intentamos mostrar la vista en vivo
    }
    if (!this.deskEl) return;
    this.scheduleDesktopFrame(80);
  }

  private buildDesktopOverlay(): void {
    const overlay = document.createElement('div');
    overlay.className = 'desk-overlay';
    overlay.id = 'remoteDesktopOverlay';
    overlay.innerHTML = `
      <div class="desk-shell" role="dialog" aria-modal="true" aria-label="Escritorio remoto del PC">
        <div class="desk-head">
          <div class="desk-title">
            <span class="desk-dot" id="deskDot"></span>
            <strong>Escritorio del PC</strong>
            <span class="desk-status" id="deskStatusText">Conectando...</span>
          </div>
          <div class="desk-head-actions">
            <button type="button" class="modal-btn" id="deskMinimizeBtn">Mostrar escritorio</button>
            <button type="button" class="modal-btn" id="deskRefreshBtn">Actualizar</button>
            <button type="button" class="modal-btn primary" id="deskCloseBtn">Cerrar</button>
          </div>
        </div>
        <div class="desk-stage" id="deskStage">
          <img class="desk-frame" id="deskFrameImg" alt="Escritorio del PC en vivo" draggable="false" />
          <div class="desk-placeholder" id="deskPlaceholder">Conectando con el escritorio del PC...</div>
        </div>
        <div class="desk-foot">
          <div class="desk-hint">
            Toca para seleccionar · Doble toque para abrir · Mantén pulsado para clic derecho ·
            Arrastra para mover o seleccionar en el escritorio
          </div>
          <div class="desk-tools">
            <button type="button" class="desk-tool-btn" id="deskTypeBtn">⌨ Escribir</button>
            <button type="button" class="desk-tool-btn" data-desk-key="enter">Enter</button>
            <button type="button" class="desk-tool-btn" data-desk-key="esc">Esc</button>
            <button type="button" class="desk-tool-btn" data-desk-key="tab">Tab</button>
            <button type="button" class="desk-tool-btn" data-desk-key="backspace">⌫</button>
            <button type="button" class="desk-tool-btn" data-desk-key="delete">Supr</button>
            <button type="button" class="desk-tool-btn" data-desk-key="f2">F2</button>
            <button type="button" class="desk-tool-btn" data-desk-key="f5">F5</button>
            <button type="button" class="desk-tool-btn" data-desk-key="ctrl_a">Ctrl+A</button>
            <button type="button" class="desk-tool-btn" data-desk-key="ctrl_c">Copiar</button>
            <button type="button" class="desk-tool-btn" data-desk-key="ctrl_v">Pegar</button>
            <button type="button" class="desk-tool-btn" data-desk-scroll="120">Rueda ↑</button>
            <button type="button" class="desk-tool-btn" data-desk-scroll="-120">Rueda ↓</button>
          </div>
        </div>
      </div>
    `;

    overlay.addEventListener('contextmenu', (e) => e.preventDefault());
    overlay.querySelector('#deskCloseBtn')?.addEventListener('click', () => this.closeRemoteDesktop());
    overlay.querySelector('#deskMinimizeBtn')?.addEventListener('click', () => {
      void this.storeRef?.triggerAction('system', 'minimize_all', undefined, true);
    });
    overlay.querySelector('#deskRefreshBtn')?.addEventListener('click', () => {
      this.setDesktopStatus('Actualizando vista...', 'loading');
      const ph = overlay.querySelector<HTMLElement>('#deskPlaceholder');
      if (ph && !this.deskLoaded) {
        ph.classList.remove('hidden');
        ph.textContent = 'Actualizando escritorio...';
      }
      this.scheduleDesktopFrame(0);
    });
    overlay.querySelector('#deskTypeBtn')?.addEventListener('click', () => {
      const text = prompt('Texto para escribir en el PC (se envía a la ventana activa):');
      if (text) void this.sendDesktopInput({ type: 'text', text });
    });
    overlay.querySelectorAll<HTMLButtonElement>('[data-desk-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.deskKey;
        if (key) void this.sendDesktopInput({ type: 'key', key });
      });
    });
    overlay.querySelectorAll<HTMLButtonElement>('[data-desk-scroll]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.deskScroll || '0');
        if (delta) {
          void this.sendDesktopInput({
            type: 'scroll',
            x: this.deskLastNx,
            y: this.deskLastNy,
            delta,
          });
        }
      });
    });

    const img = overlay.querySelector<HTMLImageElement>('#deskFrameImg');
    if (img) this.bindDesktopImage(img);

    this.deskKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeRemoteDesktop();
      }
    };
    document.addEventListener('keydown', this.deskKeyHandler);

    document.body.appendChild(overlay);
    this.deskEl = overlay;
    this.deskLoaded = false;
    this.deskStatusMode = 'loading';
    this.deskNoticeUntil = 0;
    this.deskLastNx = 0.5;
    this.deskLastNy = 0.5;
  }

  private bindDesktopImage(img: HTMLImageElement): void {
    img.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.deskPointer) return;
      e.preventDefault();
      const pos = this.pointerToNorm(img, e.clientX, e.clientY);
      this.deskLastNx = pos.nx;
      this.deskLastNy = pos.ny;

      const state = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startNx: pos.nx,
        startNy: pos.ny,
        dragging: false,
        longPress: false,
        timer: 0,
      };
      state.timer = window.setTimeout(() => {
        if (this.deskPointer !== state || state.dragging || state.longPress) return;
        state.longPress = true;
        try {
          navigator.vibrate?.(24);
        } catch {
          // ignore
        }
        void this.sendDesktopInput({
          type: 'rightclick',
          button: 'right',
          x: state.startNx,
          y: state.startNy,
        });
      }, 480);
      this.deskPointer = state;
      try {
        img.setPointerCapture(e.pointerId);
      } catch {
        // algunos WebView no soportan captura de puntero
      }
    });

    img.addEventListener('pointermove', (e) => {
      const st = this.deskPointer;
      if (!st || st.pointerId !== e.pointerId) return;
      const pos = this.pointerToNorm(img, e.clientX, e.clientY);
      this.deskLastNx = pos.nx;
      this.deskLastNy = pos.ny;
      if (!st.dragging && !st.longPress) {
        const dist = Math.hypot(e.clientX - st.startX, e.clientY - st.startY);
        if (dist > 10) {
          st.dragging = true;
          window.clearTimeout(st.timer);
          // Si había un toque pendiente de confirmar, ejecutarlo antes de arrastrar.
          if (this.deskPendingTap) {
            const tap = this.deskPendingTap;
            window.clearTimeout(tap.timer);
            this.deskPendingTap = null;
            void this.sendDesktopInput({
              type: 'click',
              button: 'left',
              x: tap.nx,
              y: tap.ny,
            });
          }
          // Iniciar arrastre (mantener pulsado y mover) en el punto inicial
          void this.sendDesktopInput({
            type: 'down',
            button: 'left',
            x: st.startNx,
            y: st.startNy,
          });
        }
      }
      if (st.dragging) this.queueDesktopMove(pos.nx, pos.ny);
    });

    const finish = (e: PointerEvent, cancelled: boolean) => {
      const st = this.deskPointer;
      if (!st || st.pointerId !== e.pointerId) return;
      window.clearTimeout(st.timer);
      this.deskPointer = null;
      try {
        img.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const pos = cancelled
        ? { nx: this.deskLastNx, ny: this.deskLastNy }
        : this.pointerToNorm(img, e.clientX, e.clientY);
      this.deskLastNx = pos.nx;
      this.deskLastNy = pos.ny;

      if (st.longPress) return; // ya se envió el clic derecho
      if (st.dragging) {
        this.deskPendingMove = null;
        void this.sendDesktopInput({ type: 'up', button: 'left', x: pos.nx, y: pos.ny });
        return;
      }
      if (!cancelled) {
        // Un toque = clic izquierdo; dos toques seguidos y cercanos = doble clic nativo.
        // Retrasamos el clic individual lo justo para distinguir un doble toque.
        const now = Date.now();
        const pending = this.deskPendingTap;
        const isDouble =
          !!pending &&
          now - pending.time <= 340 &&
          Math.hypot(e.clientX - pending.clientX, e.clientY - pending.clientY) <= 32;
        if (pending) {
          window.clearTimeout(pending.timer);
          this.deskPendingTap = null;
          if (!isDouble) {
            void this.sendDesktopInput({
              type: 'click',
              button: 'left',
              x: pending.nx,
              y: pending.ny,
            });
          }
        }
        if (isDouble) {
          void this.sendDesktopInput({
            type: 'doubleclick',
            button: 'left',
            x: pos.nx,
            y: pos.ny,
          });
        } else {
          const tap = {
            timer: 0,
            nx: pos.nx,
            ny: pos.ny,
            clientX: e.clientX,
            clientY: e.clientY,
            time: now,
          };
          tap.timer = window.setTimeout(() => {
            if (this.deskPendingTap !== tap) return;
            this.deskPendingTap = null;
            void this.sendDesktopInput({
              type: 'click',
              button: 'left',
              x: tap.nx,
              y: tap.ny,
            });
          }, 240);
          this.deskPendingTap = tap;
        }
      }
    };
    img.addEventListener('pointerup', (e) => finish(e, false));
    img.addEventListener('pointercancel', (e) => finish(e, true));
    img.addEventListener('dragstart', (e) => e.preventDefault());
    img.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private pointerToNorm(
    img: HTMLImageElement,
    clientX: number,
    clientY: number
  ): { nx: number; ny: number } {
    const rect = img.getBoundingClientRect();
    const nw = img.naturalWidth || 16;
    const nh = img.naturalHeight || 9;
    if (!rect.width || !rect.height) return { nx: this.deskLastNx, ny: this.deskLastNy };
    const scale = Math.min(rect.width / nw, rect.height / nh);
    const dw = nw * scale;
    const dh = nh * scale;
    const left = rect.left + (rect.width - dw) / 2;
    const top = rect.top + (rect.height - dh) / 2;
    const nx = Math.max(0, Math.min(1, (clientX - left) / dw));
    const ny = Math.max(0, Math.min(1, (clientY - top) / dh));
    return { nx, ny };
  }

  private setDesktopStatus(text: string, mode: 'live' | 'loading' | 'error'): void {
    this.deskStatusMode = mode;
    if (!this.deskEl) return;
    const status = this.deskEl.querySelector<HTMLElement>('#deskStatusText');
    if (status) status.textContent = text;
    const dot = this.deskEl.querySelector<HTMLElement>('#deskDot');
    if (dot) {
      dot.classList.toggle('live', mode === 'live');
      dot.classList.toggle('error', mode === 'error');
    }
  }

  private showDesktopNotice(message: string): void {
    if (!this.deskEl) return;
    this.deskNoticeUntil = Date.now() + 2600;
    this.setDesktopStatus(message, 'error');
    window.setTimeout(() => {
      if (!this.deskEl || Date.now() < this.deskNoticeUntil) return;
      if (this.deskLoaded) this.setDesktopStatus('En vivo · toca para seleccionar', 'live');
      else this.setDesktopStatus('Conectando...', 'loading');
    }, 2700);
  }

  private showDesktopFatal(message: string): void {
    if (!this.deskEl) return;
    this.setDesktopStatus(message, 'error');
    const ph = this.deskEl.querySelector<HTMLElement>('#deskPlaceholder');
    if (ph && !this.deskLoaded) {
      ph.classList.remove('hidden');
      ph.textContent = `${message} · Reintentando...`;
    }
  }

  private scheduleDesktopFrame(delay: number): void {
    if (!this.deskEl) return;
    if (this.deskTimer != null) window.clearTimeout(this.deskTimer);
    this.deskTimer = window.setTimeout(() => {
      this.deskTimer = null;
      void this.fetchDesktopFrame();
    }, delay);
  }

  private async fetchDesktopFrame(): Promise<void> {
    if (!this.deskEl || !this.storeRef) return;
    const base = this.storeRef.getServerMediaUrl('/api/desktop/frame');
    if (!base) {
      this.showDesktopFatal('Sin conexión con el PC');
      this.scheduleDesktopFrame(2000);
      return;
    }
    const sep = base.includes('?') ? '&' : '?';
    try {
      const res = await fetch(`${base}${sep}_=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) {
        let msg = 'No se pudo obtener la imagen del escritorio del PC';
        try {
          const data = (await res.json()) as { error?: unknown };
          if (typeof data.error === 'string' && data.error) msg = data.error;
        } catch {
          // respuesta sin JSON
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      if (!this.deskEl) return;
      const img = this.deskEl.querySelector<HTMLImageElement>('#deskFrameImg');
      if (!img) return;
      const objUrl = URL.createObjectURL(blob);
      const previous = this.deskObjectUrl;
      this.deskObjectUrl = objUrl;
      img.src = objUrl;
      if (previous) {
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(previous);
          } catch {
            // ignore
          }
        }, 1200);
      }
      this.deskLoaded = true;
      this.deskEl.querySelector('#deskPlaceholder')?.classList.add('hidden');
      if (Date.now() >= this.deskNoticeUntil && this.deskStatusMode !== 'live') {
        this.setDesktopStatus('En vivo · toca para seleccionar', 'live');
      }
      this.scheduleDesktopFrame(150);
    } catch (err) {
      if (!this.deskEl) return;
      this.showDesktopFatal(err instanceof Error ? err.message : 'Escritorio del PC no disponible');
      this.scheduleDesktopFrame(1800);
    }
  }

  private async sendDesktopInput(payload: Record<string, unknown>): Promise<void> {
    if (!this.storeRef) return;
    const res = await this.storeRef.triggerActionQuiet('system', 'desktop_input', payload);
    if (!res.ok && this.deskEl) {
      this.showDesktopNotice(res.error || 'No se pudo controlar el escritorio');
    }
  }

  private queueDesktopMove(nx: number, ny: number): void {
    if (!this.storeRef) return;
    const now = Date.now();
    if (this.deskMoveInFlight || now - this.deskLastMoveSent < 36) {
      this.deskPendingMove = { nx, ny };
      return;
    }
    this.deskMoveInFlight = true;
    this.deskLastMoveSent = now;
    void this.storeRef
      .triggerActionQuiet('system', 'desktop_input', { type: 'move', x: nx, y: ny })
      .catch(() => {})
      .finally(() => {
        this.deskMoveInFlight = false;
        const pending = this.deskPendingMove;
        if (pending && this.deskEl) {
          this.deskPendingMove = null;
          this.queueDesktopMove(pending.nx, pending.ny);
        }
      });
  }

  private closeRemoteDesktop(): void {
    if (this.deskTimer != null) {
      window.clearTimeout(this.deskTimer);
      this.deskTimer = null;
    }
    if (this.deskPointer && this.deskPointer.timer) {
      window.clearTimeout(this.deskPointer.timer);
    }
    this.deskPointer = null;
    if (this.deskPendingTap) {
      window.clearTimeout(this.deskPendingTap.timer);
      this.deskPendingTap = null;
    }
    this.deskMoveInFlight = false;
    this.deskPendingMove = null;
    this.deskLastMoveSent = 0;
    if (this.deskKeyHandler) {
      document.removeEventListener('keydown', this.deskKeyHandler);
      this.deskKeyHandler = null;
    }
    if (this.deskObjectUrl) {
      try {
        URL.revokeObjectURL(this.deskObjectUrl);
      } catch {
        // ignore
      }
      this.deskObjectUrl = null;
    }
    this.deskEl?.remove();
    this.deskEl = null;
    this.deskLoaded = false;
    this.deskStatusMode = 'loading';
    this.deskNoticeUntil = 0;
  }

  private async ensureFilesLoaded(): Promise<void> {
    if (this.fsCurrentPath) {
      await this.loadDir(this.fsCurrentPath);
    } else if (this.fsRoots.length === 0) {
      await this.loadRoots();
    } else {
      this.renderFileExplorer();
    }
  }

  private async loadRoots(): Promise<void> {
    if (!this.storeRef) return;
    this.fsLoading = true;
    this.renderFileExplorer();
    const res = await this.storeRef.triggerAction('system', 'fs_roots', undefined, true);
    this.fsLoading = false;
    if (res.ok && res.data && Array.isArray((res.data as { roots?: FileRootEntry[] }).roots)) {
      this.fsRoots = (res.data as { roots: FileRootEntry[] }).roots;
    }
    this.renderFileExplorer();
  }

  private async loadDir(dirPath: string): Promise<void> {
    if (!this.storeRef) return;
    this.fsLoading = true;
    this.renderFileExplorer();
    const res = await this.storeRef.triggerAction('system', 'fs_list', { path: dirPath }, true);
    this.fsLoading = false;
    if (res.ok && res.data) {
      const d = res.data as { path: string; parent: string | null; entries: FileEntry[] };
      this.fsCurrentPath = d.path;
      this.fsParentPath = d.parent;
      this.fsEntries = d.entries || [];
    } else if (!res.ok) {
      this.storeRef.showToast(res.error || 'No se pudo abrir la carpeta', true);
    }
    this.renderFileExplorer();
  }

  private renderFileExplorer(): void {
    if (!this.root || !this.storeRef) return;
    const store = this.storeRef;
    const pathEl = this.root.querySelector<HTMLElement>('#fsPathText');
    const clipBar = this.root.querySelector<HTMLElement>('#fsClipBar');
    const clipLabel = this.root.querySelector<HTMLElement>('#fsClipLabel');
    const listEl = this.root.querySelector<HTMLElement>('#fsList');
    const upBtn = this.root.querySelector<HTMLButtonElement>('#fsUpBtn');

    if (pathEl) {
      pathEl.textContent = this.fsCurrentPath || 'Accesos rápidos y discos del PC';
    }
    if (upBtn) {
      upBtn.disabled = !this.fsCurrentPath;
    }
    if (clipBar && clipLabel) {
      if (this.fsClipboard) {
        clipLabel.textContent = `${this.fsClipboard.mode === 'move' ? '✂️ Moviendo' : '📋 Copiando'}: ${this.fsClipboard.name}`;
        clipBar.style.display = 'flex';
      } else {
        clipBar.style.display = 'none';
      }
    }

    if (!listEl) return;
    if (this.fsLoading) {
      listEl.innerHTML = `<div class="yt-results-empty">Cargando archivos del PC...</div>`;
      return;
    }

    listEl.innerHTML = '';

    if (!this.fsCurrentPath) {
      if (this.fsRoots.length === 0) {
        listEl.innerHTML = `<div class="yt-results-empty">Sin carpetas disponibles</div>`;
        return;
      }
      for (const r of this.fsRoots) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'fs-row fs-root-row';
        row.innerHTML = `
          <span class="fs-icon">${r.kind === 'drive' ? '💽' : '📁'}</span>
          <div class="fs-meta">
            <strong>${escapeHtml(r.label)}</strong>
            <span>${escapeHtml(r.path)}</span>
          </div>
        `;
        row.addEventListener('click', () => void this.loadDir(r.path));
        listEl.appendChild(row);
      }
      return;
    }

    if (this.fsEntries.length === 0) {
      listEl.innerHTML = `<div class="yt-results-empty">Carpeta vacía</div>`;
      return;
    }

    for (const entry of this.fsEntries) {
      const row = document.createElement('div');
      row.className = 'fs-row';
      row.innerHTML = `
        <button type="button" class="fs-main-btn">
          <span class="fs-icon">${entry.isDir ? '📁' : '📄'}</span>
          <div class="fs-meta">
            <strong>${escapeHtml(entry.name)}</strong>
            <span>${entry.isDir ? 'Carpeta' : formatBytes(entry.size)}</span>
          </div>
        </button>
        <div class="fs-item-actions">
          <button type="button" class="fs-act-btn" data-fs-act="move" title="Mover">✂️</button>
          <button type="button" class="fs-act-btn" data-fs-act="copy" title="Copiar">📋</button>
          <button type="button" class="fs-act-btn" data-fs-act="rename" title="Renombrar">✏️</button>
          <button type="button" class="fs-act-btn danger" data-fs-act="delete" title="Eliminar">🗑️</button>
        </div>
      `;

      row.querySelector('.fs-main-btn')?.addEventListener('click', () => {
        if (entry.isDir) {
          void this.loadDir(entry.path);
        } else {
          store.triggerAction('system', 'fs_open_on_pc', { path: entry.path });
        }
      });

      row.querySelector('[data-fs-act="move"]')?.addEventListener('click', () => {
        this.fsClipboard = { mode: 'move', path: entry.path, name: entry.name };
        this.renderFileExplorer();
        store.showToast(`Navega a la carpeta destino y toca "Pegar aquí"`);
      });

      row.querySelector('[data-fs-act="copy"]')?.addEventListener('click', () => {
        this.fsClipboard = { mode: 'copy', path: entry.path, name: entry.name };
        this.renderFileExplorer();
        store.showToast(`Navega a la carpeta destino y toca "Pegar aquí"`);
      });

      row.querySelector('[data-fs-act="rename"]')?.addEventListener('click', async () => {
        const nextName = prompt(`Renombrar "${entry.name}" a:`, entry.name);
        if (!nextName?.trim() || nextName.trim() === entry.name) return;
        const res = await store.triggerAction('system', 'fs_rename', {
          path: entry.path,
          newName: nextName.trim(),
        });
        if (res.ok && this.fsCurrentPath) void this.loadDir(this.fsCurrentPath);
      });

      row.querySelector('[data-fs-act="delete"]')?.addEventListener('click', async () => {
        if (!confirm(`¿Enviar "${entry.name}" a la Papelera de Reciclaje?`)) return;
        const res = await store.triggerAction('system', 'fs_delete', { path: entry.path });
        if (res.ok && this.fsCurrentPath) void this.loadDir(this.fsCurrentPath);
      });

      listEl.appendChild(row);
    }
  }

  update(store: AppStore): void {
    if (!this.root) return;
    if (store.getState().activeView !== 'system') {
      this.closeLightbox();
      this.closeRemoteDesktop();
      return;
    }
    const sys = store.getSystemState();
    const { specs, metrics, audio, gamingHud } = sys;
    this.renderShots();

    // Audio
    const volSlider = this.root.querySelector<HTMLInputElement>('#sysVolSlider');
    const volVal = this.root.querySelector<HTMLElement>('#sysVolVal');
    const muteBtn = this.root.querySelector<HTMLElement>('#sysMuteBtn');
    const micBtn = this.root.querySelector<HTMLElement>('#sysMicBtn');
    const micIcon = this.root.querySelector<HTMLElement>('#sysMicIcon');
    const micLabel = this.root.querySelector<HTMLElement>('#sysMicLabel');
    const timerLabel = this.root.querySelector<HTMLElement>('#sysTimerLabel');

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

    // Tab 2: Specs & Hardware
    const specsCard = this.root.querySelector<HTMLElement>('#sysSpecsCard');
    if (specsCard) {
      specsCard.innerHTML = `
        <div class="spec-item"><span>Equipo</span><strong>${escapeHtml(specs.hostname)}</strong></div>
        <div class="spec-item"><span>Procesador</span><strong>${escapeHtml(specs.cpuModel)}</strong></div>
        <div class="spec-item"><span>Gráfica</span><strong>${escapeHtml(specs.gpuModel)}${specs.gpuVramTotalMb ? ` (${Math.round(specs.gpuVramTotalMb / 1024)} GB)` : ''}</strong></div>
        <div class="spec-item"><span>RAM / Uptime</span><strong>${specs.ramTotalGb} GB • ${formatUptime(metrics.uptimeMin)}</strong></div>
      `;
    }

    const hwGrid = this.root.querySelector<HTMLElement>('#sysHwGrid');
    if (hwGrid) {
      const gpuTempTxt = metrics.gpuTempC != null ? `${metrics.gpuTempC}°C` : 'N/D';
      const cpuTempTxt = metrics.cpuTempC != null ? `${metrics.cpuTempC}°C` : 'N/D';
      const vramTxt =
        metrics.gpuVramUsedMb != null && metrics.gpuVramTotalMb != null
          ? `${metrics.gpuVramUsedMb} / ${metrics.gpuVramTotalMb} MiB`
          : 'Sin sensor';
      const powerTxt = metrics.gpuPowerW != null ? ` • ${metrics.gpuPowerW} W` : '';

      hwGrid.innerHTML = `
        <div class="hw-box">
          <div class="hw-top"><span>CPU</span><strong class="temp-val ${tempClass(metrics.cpuTempC)}">${cpuTempTxt}</strong></div>
          <div class="hw-big">${metrics.cpuPercent}%</div>
          <div class="hw-bar"><div class="hw-fill cpu" style="width:${metrics.cpuPercent}%"></div></div>
        </div>
        <div class="hw-box">
          <div class="hw-top"><span>GPU</span><strong class="temp-val ${tempClass(metrics.gpuTempC)}">${gpuTempTxt}</strong></div>
          <div class="hw-big">${metrics.gpuPercent != null ? `${metrics.gpuPercent}%` : 'N/D'}</div>
          <div class="hw-bar"><div class="hw-fill gpu" style="width:${metrics.gpuPercent ?? 0}%"></div></div>
          <div class="hw-sub">${vramTxt}${powerTxt}</div>
        </div>
        <div class="hw-box">
          <div class="hw-top"><span>RAM</span><strong>${metrics.ramUsedGb} / ${metrics.ramTotalGb} GB</strong></div>
          <div class="hw-big">${metrics.ramPercent}%</div>
          <div class="hw-bar"><div class="hw-fill ram" style="width:${metrics.ramPercent}%"></div></div>
        </div>
      `;
    }

    const disksCard = this.root.querySelector<HTMLElement>('#sysDisksCard');
    if (disksCard) {
      if (metrics.disks.length === 0) {
        disksCard.innerHTML = `<div class="hw-sub">Leyendo unidades de disco...</div>`;
      } else {
        disksCard.innerHTML = metrics.disks
          .map(
            (d) => `
          <div class="disk-row">
            <div class="disk-head">
              <strong>${escapeHtml(d.drive)} ${escapeHtml(d.label)}</strong>
              <span>${d.freeGb} GB libres de ${d.totalGb} GB (${d.usedPercent}%)</span>
            </div>
            <div class="hw-bar"><div class="hw-fill disk" style="width:${d.usedPercent}%"></div></div>
          </div>
        `
          )
          .join('');
      }
    }

    // Tab 3: Gaming HUD
    const hudBanner = this.root.querySelector<HTMLElement>('#hudBanner');
    const hudGameTitle = this.root.querySelector<HTMLElement>('#hudGameTitle');
    const hudFpsVal = this.root.querySelector<HTMLElement>('#hudFpsVal');
    const hudFpsSub = this.root.querySelector<HTMLElement>('#hudFpsSub');
    const hudGpuTemp = this.root.querySelector<HTMLElement>('#hudGpuTemp');
    const hudGpuSub = this.root.querySelector<HTMLElement>('#hudGpuSub');
    const hudCpuTemp = this.root.querySelector<HTMLElement>('#hudCpuTemp');
    const hudCpuSub = this.root.querySelector<HTMLElement>('#hudCpuSub');
    const hudRamPct = this.root.querySelector<HTMLElement>('#hudRamPct');
    const hudRamSub = this.root.querySelector<HTMLElement>('#hudRamSub');
    const hudChartGpu = this.root.querySelector<HTMLElement>('#hudChartGpu');
    const hudChartCpu = this.root.querySelector<HTMLElement>('#hudChartCpu');
    const hudGpuSpark = this.root.querySelector<HTMLElement>('#hudGpuSpark');
    const hudCpuSpark = this.root.querySelector<HTMLElement>('#hudCpuSpark');

    if (hudBanner && hudGameTitle) {
      hudBanner.classList.toggle('active-game', Boolean(gamingHud.activeGameName));
      hudGameTitle.textContent = gamingHud.activeGameName
        ? `JUGANDO: ${gamingHud.activeGameName} (${gamingHud.activeSource?.toUpperCase()})`
        : 'Monitor en vivo — Inicia un juego para verlo aquí';
    }

    if (hudFpsVal && hudFpsSub) {
      if (gamingHud.fps != null) {
        hudFpsVal.textContent = String(Math.round(gamingHud.fps));
        hudFpsSub.textContent =
          gamingHud.frametimeMs != null ? `${gamingHud.frametimeMs.toFixed(1)} ms` : 'En vivo';
      } else {
        hudFpsVal.textContent = '--';
        hudFpsSub.textContent = 'Instala PresentMon para FPS';
      }
    }

    if (hudGpuTemp && hudGpuSub) {
      hudGpuTemp.textContent = metrics.gpuTempC != null ? `${metrics.gpuTempC}°C` : 'N/D';
      hudGpuTemp.className = `kpi-big ${tempClass(metrics.gpuTempC)}`;
      const vram =
        metrics.gpuVramUsedMb != null ? `${metrics.gpuVramUsedMb} MiB` : 'N/D';
      hudGpuSub.textContent = `Uso ${metrics.gpuPercent ?? 0}% • VRAM ${vram}`;
    }

    if (hudCpuTemp && hudCpuSub) {
      hudCpuTemp.textContent = metrics.cpuTempC != null ? `${metrics.cpuTempC}°C` : 'N/D';
      hudCpuTemp.className = `kpi-big ${tempClass(metrics.cpuTempC)}`;
      hudCpuSub.textContent = `Uso ${metrics.cpuPercent}% • ${specs.cpuCores} hilos`;
    }

    if (hudRamPct && hudRamSub) {
      hudRamPct.textContent = `${metrics.ramPercent}%`;
      hudRamSub.textContent = `${metrics.ramUsedGb} / ${metrics.ramTotalGb} GB`;
    }

    if (hudChartGpu) hudChartGpu.textContent = `${metrics.gpuPercent ?? 0}%`;
    if (hudChartCpu) hudChartCpu.textContent = `${metrics.cpuPercent}%`;
    if (hudGpuSpark) {
      hudGpuSpark.innerHTML = buildSparkline(
        gamingHud.history.map((h) => h.gpu),
        '#10b981'
      );
    }
    if (hudCpuSpark) {
      hudCpuSpark.innerHTML = buildSparkline(
        gamingHud.history.map((h) => h.cpu),
        '#38bdf8'
      );
    }
  }
}
