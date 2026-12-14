import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';

type SystemTab = 'controls' | 'status' | 'hud';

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
  private activeTab: SystemTab = 'controls';
  private isDraggingVol = false;

  mount(container: HTMLElement, store: AppStore): void {
    this.activeTab = 'controls';

    container.innerHTML = `
      <div class="sys-view">
        <div class="yt-subbar">
          <button class="back-btn" id="sysBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>

          <div class="sys-tab-switcher">
            <button class="st-tab active" data-sys-tab="controls" id="sysTabControls">Controles</button>
            <button class="st-tab" data-sys-tab="status" id="sysTabStatus">Estado del PC</button>
            <button class="st-tab" data-sys-tab="hud" id="sysTabHud">Gaming HUD</button>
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
              <button class="deck-key" data-sys-action="screenshot" style="--key-accent:#10b981">
                <span class="key-icon">${ICONS.camera}</span>
                <span class="key-label">Captura</span>
              </button>
              <button class="deck-key" data-sys-action="minimize_all" style="--key-accent:#14b8a6">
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
              <button class="deck-key" data-sys-action="open_explorer" style="--key-accent:#0ea5e9">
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
              <button class="deck-key" data-sys-action="open_sound_settings" style="--key-accent:#0284c7">
                <span class="key-icon">${ICONS.volumeUp}</span>
                <span class="key-label">Sonido Win</span>
              </button>
            </div>

            <div class="sys-power-bar">
              <div class="power-group">
                <button class="pwr-btn" data-sys-action="lock_pc">${ICONS.lock}<span>Bloquear</span></button>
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
      </div>
    `;

    this.root = container;

    container.querySelector('#sysBackBtn')?.addEventListener('click', () => store.goHome());
    container.querySelector('#sysRefreshBtn')?.addEventListener('click', () => {
      store.triggerAction('system', 'refresh_hardware');
    });

    container.querySelectorAll<HTMLButtonElement>('[data-sys-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn.dataset.sysTab as SystemTab) || 'controls';
        this.syncTabs();
      });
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

  private syncTabs(): void {
    if (!this.root) return;
    this.root.querySelector('#sysTabControls')?.classList.toggle('active', this.activeTab === 'controls');
    this.root.querySelector('#sysTabStatus')?.classList.toggle('active', this.activeTab === 'status');
    this.root.querySelector('#sysTabHud')?.classList.toggle('active', this.activeTab === 'hud');

    this.root.querySelector('#sysPaneControls')?.classList.toggle('active', this.activeTab === 'controls');
    this.root.querySelector('#sysPaneStatus')?.classList.toggle('active', this.activeTab === 'status');
    this.root.querySelector('#sysPaneHud')?.classList.toggle('active', this.activeTab === 'hud');
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const sys = store.getSystemState();
    const { specs, metrics, audio, gamingHud } = sys;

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
