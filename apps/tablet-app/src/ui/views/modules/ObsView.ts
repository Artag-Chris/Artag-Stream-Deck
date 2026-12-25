import type { ObsState } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/obs.css';

type ObsTab = 'control' | 'audio' | 'transition';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const DURATION_PRESETS = [0, 150, 300, 500, 1000];

export class ObsViewController {
  private root: HTMLElement | null = null;
  private store: AppStore | null = null;
  private draggingSliderKey: string | null = null;
  private activeTab: ObsTab = 'control';
  private lastScenesSig = '';
  private lastAudioSig = '';
  private lastTransitionsSig = '';

  mount(container: HTMLElement, store: AppStore): void {
    this.store = store;
    this.lastScenesSig = '';
    this.lastAudioSig = '';
    this.lastTransitionsSig = '';

    const root = document.createElement('div');
    root.className = 'obs-view';
    root.dataset.activeTab = this.activeTab;
    root.innerHTML = `
      <div class="obs-topbar">
        <button type="button" class="obs-back-btn" id="obsBackBtn" aria-label="Volver">
          ${ICONS.back}
          <span>Inicio</span>
        </button>

        <div class="obs-title-wrap">
          <div class="obs-badge">${ICONS.obs}</div>
          <div class="obs-title-text">
            <h1 class="obs-title">OBS Studio</h1>
            <p class="obs-subtitle" id="obsStatusSub">Conectando...</p>
          </div>
        </div>

        <div class="obs-head-actions">
          <span class="obs-live-pill" id="obsLivePill" style="display:none;">EN VIVO</span>
          <button type="button" class="obs-icon-btn" id="obsRefreshBtn" title="Actualizar" aria-label="Actualizar">${ICONS.refresh}</button>
          <button type="button" class="obs-launch-btn" id="obsLaunchBtn">${ICONS.play}<span>Abrir</span></button>
        </div>
      </div>

      <div class="obs-alert" id="obsAlert" style="display:none;"></div>

      <div class="obs-stats-strip" id="obsStatsStrip" style="display:none;"></div>

      <div class="obs-tabs" id="obsTabs" role="tablist">
        <button type="button" class="obs-tab active" data-obs-tab="control" role="tab">
          <span>🎬 Control</span>
          <span class="obs-tab-count" id="obsScenesCount">0</span>
        </button>
        <button type="button" class="obs-tab" data-obs-tab="audio" role="tab">
          <span>🎚 Audio</span>
          <span class="obs-tab-count" id="obsAudioCount">0</span>
        </button>
        <button type="button" class="obs-tab" data-obs-tab="transition" role="tab">
          <span>✨ Transición</span>
        </button>
      </div>

      <div class="obs-layout">
        <div class="obs-col obs-col-control" data-obs-group="control">
          <section class="obs-card obs-output-card">
            <div class="obs-card-head">
              <h2>Emisión y Captura</h2>
              <span class="obs-pill" id="obsVersionPill">—</span>
            </div>
            <div class="obs-output-grid">
              <button type="button" class="obs-output-btn" id="obsStreamBtn">
                <div class="obs-out-top">
                  <span class="obs-out-dot"></span>
                  <span class="obs-out-label">Stream</span>
                </div>
                <span class="obs-out-time" id="obsStreamTime">En espera</span>
              </button>
              <button type="button" class="obs-output-btn" id="obsRecordBtn">
                <div class="obs-out-top">
                  <span class="obs-out-dot"></span>
                  <span class="obs-out-label" id="obsRecordLabel">Grabar</span>
                </div>
                <span class="obs-out-time" id="obsRecordTime">En espera</span>
              </button>
              <button type="button" class="obs-output-btn" id="obsPauseBtn" disabled>
                <div class="obs-out-top">
                  <span class="obs-out-icon">${ICONS.pause}</span>
                  <span class="obs-out-label">Pausar</span>
                </div>
                <span class="obs-out-time" id="obsPauseSub">—</span>
              </button>
              <button type="button" class="obs-output-btn" id="obsVcamBtn">
                <div class="obs-out-top">
                  <span class="obs-out-icon">${ICONS.camera}</span>
                  <span class="obs-out-label">Cám. Virtual</span>
                </div>
                <span class="obs-out-time" id="obsVcamSub">Apagada</span>
              </button>
            </div>
          </section>

          <section class="obs-card obs-scenes-card">
            <div class="obs-card-head">
              <h2>Escenas</h2>
              <span class="obs-pill" id="obsCurrentScenePill">—</span>
            </div>
            <div class="obs-scenes-grid" id="obsScenesGrid"></div>
          </section>
        </div>

        <div class="obs-col obs-col-right">
          <section class="obs-card obs-transition-card" data-obs-panel="transition">
            <div class="obs-card-head">
              <h2>Transición</h2>
              <span class="obs-pill" id="obsTransitionMsPill">300 ms</span>
            </div>
            <div class="obs-transitions-row" id="obsTransitionsRow"></div>
            <div class="obs-duration-row">
              <span class="obs-muted">Duración</span>
              <input type="range" class="obs-slider" id="obsDurationRange" min="0" max="2000" step="50" value="300" />
              <span class="obs-mono" id="obsDurationVal">300 ms</span>
            </div>
            <div class="obs-presets-row" id="obsPresetsRow">
              ${DURATION_PRESETS.map(
                (ms) => `<button type="button" class="obs-preset-btn" data-preset="${ms}">${ms === 0 ? 'Corte' : `${ms}ms`}</button>`,
              ).join('')}
            </div>
          </section>

          <section class="obs-card obs-audio-card" data-obs-panel="audio">
            <div class="obs-card-head">
              <h2>Mezclador de Audio</h2>
              <span class="obs-pill" id="obsMutedPill">0 mute</span>
            </div>
            <div class="obs-audio-list" id="obsAudioList"></div>
          </section>
        </div>
      </div>
    `;

    container.innerHTML = '';
    container.appendChild(root);
    this.root = root;

    root.querySelectorAll<HTMLButtonElement>('[data-obs-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.obsTab as ObsTab;
        if (!next) return;
        this.activeTab = next;
        root.dataset.activeTab = next;
        root.querySelectorAll<HTMLButtonElement>('[data-obs-tab]').forEach((b) => {
          b.classList.toggle('active', b.dataset.obsTab === next);
        });
      });
    });

    root.querySelector('#obsBackBtn')?.addEventListener('click', () => {
      this.store?.goHome();
    });
    root.querySelector('#obsRefreshBtn')?.addEventListener('click', () => {
      void this.store?.triggerAction('obs', 'refresh');
    });
    root.querySelector('#obsLaunchBtn')?.addEventListener('click', () => {
      void this.store?.triggerAction('obs', 'launch');
    });
    root.querySelector('#obsStreamBtn')?.addEventListener('click', () => {
      const obs = this.store?.getObsState();
      if (!obs?.connected) return;
      if (obs.streaming && !confirm('¿Seguro que quieres DETENER el stream en vivo?')) {
        return;
      }
      void this.store?.triggerAction('obs', 'toggle_stream');
    });
    root.querySelector('#obsRecordBtn')?.addEventListener('click', () => {
      if (!this.store?.getObsState().connected) return;
      void this.store?.triggerAction('obs', 'toggle_record');
    });
    root.querySelector('#obsPauseBtn')?.addEventListener('click', () => {
      if (!this.store?.getObsState().recording) return;
      void this.store?.triggerAction('obs', 'toggle_pause_record');
    });
    root.querySelector('#obsVcamBtn')?.addEventListener('click', () => {
      if (!this.store?.getObsState().connected) return;
      void this.store?.triggerAction('obs', 'toggle_virtual_cam');
    });

    const durRange = root.querySelector<HTMLInputElement>('#obsDurationRange');
    const durVal = root.querySelector<HTMLElement>('#obsDurationVal');
    durRange?.addEventListener('pointerdown', () => {
      this.draggingSliderKey = '__transition__';
    });
    durRange?.addEventListener('input', () => {
      if (durVal) durVal.textContent = `${durRange.value} ms`;
    });
    durRange?.addEventListener('change', () => {
      this.draggingSliderKey = null;
      void this.store?.triggerAction('obs', 'set_transition_duration', {
        durationMs: Number(durRange.value),
      });
    });

    root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.store?.getObsState().connected) return;
        const ms = Number(btn.dataset.preset ?? 300);
        void this.store?.triggerAction('obs', 'set_transition_duration', { durationMs: ms });
      });
    });

    window.addEventListener('pointerup', this.clearDrag);
    this.update(store);
  }

  private readonly clearDrag = (): void => {
    this.draggingSliderKey = null;
  };

  update(store: AppStore): void {
    this.store = store;
    if (!this.root) return;
    const obs: ObsState = store.getObsState();

    const sub = this.root.querySelector('#obsStatusSub');
    if (sub) {
      if (obs.connected) {
        sub.textContent = obs.currentScene ? `Escena: ${obs.currentScene}` : 'Conectado';
      } else if (!obs.wsEnabled) {
        sub.textContent = 'WebSocket desactivado';
      } else if (obs.running) {
        sub.textContent = 'Conectando...';
      } else {
        sub.textContent = 'OBS cerrado';
      }
    }

    const versionPill = this.root.querySelector('#obsVersionPill');
    if (versionPill) {
      versionPill.textContent = obs.obsVersion ? `v${obs.obsVersion}` : obs.connected ? 'OK' : 'Offline';
    }

    const livePill = this.root.querySelector<HTMLElement>('#obsLivePill');
    if (livePill) {
      if (obs.streaming) {
        livePill.style.display = 'inline-flex';
        livePill.className = 'obs-live-pill live';
        livePill.textContent = `● VIVO ${obs.streamTimecode}`;
      } else if (obs.recording) {
        livePill.style.display = 'inline-flex';
        livePill.className = 'obs-live-pill rec';
        livePill.textContent = `● REC ${obs.recordTimecode}`;
      } else {
        livePill.style.display = 'none';
      }
    }

    const launchBtn = this.root.querySelector<HTMLButtonElement>('#obsLaunchBtn');
    if (launchBtn) launchBtn.style.display = obs.running ? 'none' : '';

    const alertEl = this.root.querySelector<HTMLElement>('#obsAlert');
    if (alertEl) {
      if (obs.lastError) {
        alertEl.textContent = obs.lastError;
        alertEl.style.display = 'block';
      } else {
        alertEl.style.display = 'none';
      }
    }

    const statsStrip = this.root.querySelector<HTMLElement>('#obsStatsStrip');
    if (statsStrip) {
      if (obs.connected && obs.stats) {
        statsStrip.style.display = 'flex';
        const skipped = obs.stats.renderSkippedFrames + obs.stats.outputSkippedFrames;
        statsStrip.innerHTML = `
          <span class="obs-stat"><strong>${obs.stats.activeFps}</strong> FPS</span>
          <span class="obs-stat">CPU <strong>${obs.stats.cpuUsage}%</strong></span>
          <span class="obs-stat">RAM <strong>${obs.stats.memoryUsageMb} MB</strong></span>
          <span class="obs-stat ${skipped > 0 ? 'warn' : ''}">Drop <strong>${skipped}</strong></span>
        `;
      } else {
        statsStrip.style.display = 'none';
      }
    }

    const scenesCount = this.root.querySelector('#obsScenesCount');
    if (scenesCount) scenesCount.textContent = String(obs.scenes.length);
    const audioCount = this.root.querySelector('#obsAudioCount');
    if (audioCount) audioCount.textContent = String(obs.audioInputs.length);
    const mutedPill = this.root.querySelector('#obsMutedPill');
    if (mutedPill) {
      const m = obs.audioInputs.filter((i) => i.muted).length;
      mutedPill.textContent = `${m} mute`;
    }

    // Output buttons
    const streamBtn = this.root.querySelector<HTMLButtonElement>('#obsStreamBtn');
    const streamTime = this.root.querySelector<HTMLElement>('#obsStreamTime');
    if (streamBtn) {
      streamBtn.classList.toggle('active-live', obs.streaming);
      streamBtn.disabled = !obs.connected;
    }
    if (streamTime) streamTime.textContent = obs.streaming ? obs.streamTimecode : 'En espera';

    const recordBtn = this.root.querySelector<HTMLButtonElement>('#obsRecordBtn');
    const recordLabel = this.root.querySelector<HTMLElement>('#obsRecordLabel');
    const recordTime = this.root.querySelector<HTMLElement>('#obsRecordTime');
    if (recordBtn) {
      recordBtn.classList.toggle('active-rec', obs.recording && !obs.recordPaused);
      recordBtn.classList.toggle('active-paused', obs.recording && obs.recordPaused);
      recordBtn.disabled = !obs.connected;
    }
    if (recordLabel) recordLabel.textContent = obs.recording ? (obs.recordPaused ? 'En pausa' : 'Grabando') : 'Grabar';
    if (recordTime) recordTime.textContent = obs.recording ? obs.recordTimecode : 'En espera';

    const pauseBtn = this.root.querySelector<HTMLButtonElement>('#obsPauseBtn');
    const pauseSub = this.root.querySelector<HTMLElement>('#obsPauseSub');
    if (pauseBtn) {
      pauseBtn.disabled = !obs.connected || !obs.recording;
      pauseBtn.classList.toggle('active-paused', obs.recordPaused);
    }
    if (pauseSub) pauseSub.textContent = obs.recording ? (obs.recordPaused ? 'Reanudar' : 'Pausar') : '—';

    const vcamBtn = this.root.querySelector<HTMLButtonElement>('#obsVcamBtn');
    const vcamSub = this.root.querySelector<HTMLElement>('#obsVcamSub');
    if (vcamBtn) {
      vcamBtn.disabled = !obs.connected;
      vcamBtn.classList.toggle('active-vcam', obs.virtualCamActive);
    }
    if (vcamSub) vcamSub.textContent = obs.virtualCamActive ? 'Activa' : 'Apagada';

    // Scenes
    const scenePill = this.root.querySelector('#obsCurrentScenePill');
    if (scenePill) scenePill.textContent = obs.currentScene || '—';

    const scenesSig = `${obs.connected}|${obs.currentScene}|${obs.scenes.map((s) => s.name).join('|')}`;
    if (scenesSig !== this.lastScenesSig) {
      this.lastScenesSig = scenesSig;
      const scenesGrid = this.root.querySelector('#obsScenesGrid');
      if (scenesGrid) {
        if (!obs.scenes.length) {
          scenesGrid.innerHTML = `<div class="obs-empty">${obs.connected ? 'No hay escenas en OBS.' : 'Conecta OBS para ver las escenas.'}</div>`;
        } else {
          scenesGrid.innerHTML = obs.scenes
            .map(
              (sc) => `
              <button type="button" class="obs-scene-btn ${sc.name === obs.currentScene ? 'active' : ''}" data-scene="${escapeHtml(sc.name)}" ${obs.connected ? '' : 'disabled'}>
                <span class="obs-scene-dot"></span>
                <span class="obs-scene-name">${escapeHtml(sc.name)}</span>
              </button>`,
            )
            .join('');
          scenesGrid.querySelectorAll<HTMLButtonElement>('[data-scene]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const name = btn.dataset.scene;
              if (name) void this.store?.triggerAction('obs', 'set_scene', { sceneName: name });
            });
          });
        }
      }
    }

    // Transitions
    const trPill = this.root.querySelector('#obsTransitionMsPill');
    if (trPill) trPill.textContent = `${obs.transitionDurationMs} ms`;
    const durRange = this.root.querySelector<HTMLInputElement>('#obsDurationRange');
    const durVal = this.root.querySelector<HTMLElement>('#obsDurationVal');
    if (durRange && this.draggingSliderKey !== '__transition__') {
      durRange.value = String(obs.transitionDurationMs);
      durRange.disabled = !obs.connected;
      if (durVal) durVal.textContent = `${obs.transitionDurationMs} ms`;
    }
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      const ms = Number(btn.dataset.preset ?? -1);
      btn.classList.toggle('active', ms === obs.transitionDurationMs);
      btn.disabled = !obs.connected;
    });

    const trSig = `${obs.connected}|${obs.currentTransition}|${obs.transitions.map((t) => t.name).join('|')}`;
    if (trSig !== this.lastTransitionsSig) {
      this.lastTransitionsSig = trSig;
      const row = this.root.querySelector('#obsTransitionsRow');
      if (row) {
        row.innerHTML = obs.transitions.length
          ? obs.transitions
              .map(
                (t) => `
                <button type="button" class="obs-tr-btn ${t.name === obs.currentTransition ? 'active' : ''}" data-tr="${escapeHtml(t.name)}" ${obs.connected ? '' : 'disabled'}>
                  ${escapeHtml(t.name)}
                </button>`,
              )
              .join('')
          : `<span class="obs-muted">Sin transiciones cargadas</span>`;
        row.querySelectorAll<HTMLButtonElement>('[data-tr]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const name = btn.dataset.tr;
            if (name) void this.store?.triggerAction('obs', 'set_transition', { transitionName: name });
          });
        });
      }
    }

    // Audio mixer (skip full rebuild while dragging a slider)
    const audioSig = `${obs.connected}|${obs.audioInputs
      .map((i) => `${i.name}:${i.muted}:${Math.round(i.volumeMul * 100)}`)
      .join('|')}`;
    if (!this.draggingSliderKey && audioSig !== this.lastAudioSig) {
      this.lastAudioSig = audioSig;
      const audioList = this.root.querySelector('#obsAudioList');
      if (audioList) {
        if (!obs.audioInputs.length) {
          audioList.innerHTML = `<div class="obs-empty">${obs.connected ? 'No hay fuentes de audio activas.' : 'Conecta OBS para controlar el audio.'}</div>`;
        } else {
          audioList.innerHTML = obs.audioInputs
            .map((inp) => {
              const pct = Math.round(inp.volumeMul * 100);
              return `
                <div class="obs-audio-row ${inp.muted ? 'muted' : ''}">
                  <button type="button" class="obs-mute-btn ${inp.muted ? 'muted' : ''}" data-mute="${escapeHtml(inp.name)}" data-muted="${inp.muted ? '1' : '0'}" title="${inp.muted ? 'Activar audio' : 'Silenciar'}">
                    ${inp.muted ? ICONS.micOff : ICONS.mic}
                  </button>
                  <div class="obs-audio-meta">
                    <div class="obs-audio-top">
                      <span class="obs-audio-name">${escapeHtml(inp.name)}</span>
                      <span class="obs-mono" data-pct="${escapeHtml(inp.name)}">${pct}%</span>
                    </div>
                    <input type="range" class="obs-slider obs-audio-slider" min="0" max="100" value="${pct}" data-vol="${escapeHtml(inp.name)}" ${obs.connected ? '' : 'disabled'} />
                  </div>
                </div>
              `;
            })
            .join('');

          audioList.querySelectorAll<HTMLButtonElement>('[data-mute]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const name = btn.dataset.mute!;
              const nextMuted = btn.dataset.muted !== '1';
              void this.store?.triggerAction('obs', 'set_input_mute', {
                inputName: name,
                muted: nextMuted,
              });
            });
          });

          audioList.querySelectorAll<HTMLInputElement>('[data-vol]').forEach((slider) => {
            const name = slider.dataset.vol!;
            slider.addEventListener('pointerdown', () => {
              this.draggingSliderKey = name;
            });
            slider.addEventListener('input', () => {
              const pctEl = audioList.querySelector(`[data-pct="${CSS.escape(name)}"]`);
              if (pctEl) pctEl.textContent = `${slider.value}%`;
            });
            slider.addEventListener('change', () => {
              this.draggingSliderKey = null;
              void this.store?.triggerAction('obs', 'set_input_volume', {
                inputName: name,
                volumeMul: Number(slider.value) / 100,
              });
            });
          });
        }
      }
    }
  }
}
