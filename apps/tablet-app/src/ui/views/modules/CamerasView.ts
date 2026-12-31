import type { CameraItem, CameraStreamMode } from '@artag/contracts';
import { buildWolRelayBaseUrl, type AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/cameras.css';
import { CameraLivePlayer } from './cameras/cameraPlayer';
import { ObsCamSender } from './cameras/ObsCamSender';
import { RemoteCamerasPanel } from './cameras/RemoteCamerasPanel';
import {
  escapeHtml,
  formatEventTime,
  formatRelativeAgo,
  resolveCameraEndpoint,
} from './cameras/cameraUtils';

export class CamerasViewController {
  private selectedCamId: string | null = null;
  private modeOverrides = new Map<string, CameraStreamMode>();
  private currentEmbedKey = '';
  private editingCameraId: string | null = null;
  private lastEventsSignature = '';
  private readonly player = new CameraLivePlayer();
  private readonly obsCamSender = new ObsCamSender();
  private readonly remotePanel = new RemoteCamerasPanel();

  unmount(container?: HTMLElement | null): void {
    this.obsCamSender.close();
    this.player.stop(container);
    this.currentEmbedKey = '';
  }

  mount(container: HTMLElement, store: AppStore): void {
    this.player.stop();
    this.currentEmbedKey = '';
    this.lastEventsSignature = '';
    void store.triggerAction('cameras', 'refresh');

    container.innerHTML = `
      <div class="cam-view">
        <div class="yt-subbar cam-subbar">
          <button type="button" class="back-btn" id="camBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>
          <div class="yt-brand cam-brand">
            <span class="yt-logo" style="color:#10b981;">${ICONS.camera}</span>
            <span>Cámaras & Sensor</span>
            <span class="cam-relay-pill" id="camRelayPill">Local</span>
          </div>
          <div class="yt-subbar-actions cam-subbar-actions">
            <button type="button" class="chip-btn" id="camOpenObsSenderBtn" title="Usar este dispositivo como cámara inalámbrica para OBS (sin marca de agua)">
              <span class="btn-svg">${ICONS.camera}</span>
              <span>Cámara OBS</span>
            </button>
            <button type="button" class="chip-btn" id="camToggleAllArmBtn">
              <span class="btn-svg">${ICONS.shield}</span>
              <span id="camToggleAllArmLabel">Armar todas</span>
            </button>
            <button type="button" class="chip-btn cam-add-top-btn" id="camOpenAddBtn">
              <span class="btn-svg">${ICONS.plus}</span>
              <span>Agregar URL</span>
            </button>
          </div>
        </div>

        <div class="cam-body">
          <section class="cam-stage-col">
            <div class="cam-selector-bar" id="camSelectorBar"></div>

            <div class="cam-video-card" id="camVideoCard">
              <div class="cam-video-stage" id="camVideoStage"></div>
              <div class="cam-controls-bar" id="camControlsBar" style="display:none;">
                <button type="button" class="modal-btn primary cam-arm-btn" id="camArmCurrentBtn">
                  Armar sensor
                </button>
                <div class="cam-mode-group">
                  <button type="button" class="chip-btn" id="camModeWebrtcBtn" title="Baja latencia H.264 WebRTC">WebRTC</button>
                  <button type="button" class="chip-btn" id="camModeMjpegBtn" title="Cuadros MJPEG continuos por WebSocket Canvas">MJPEG</button>
                </div>
                <div class="cam-right-btns">
                  <button type="button" class="chip-btn" id="camReloadStreamBtn" title="Recargar stream">↻</button>
                  <button type="button" class="chip-btn" id="camOpenPcBtn" title="Abrir cámara en el navegador del PC">PC</button>
                  <button type="button" class="chip-btn" id="camEditCurrentBtn" title="Editar URL y sensibilidad">Editar</button>
                  <button type="button" class="chip-btn cam-danger-chip" id="camDeleteCurrentBtn" title="Eliminar cámara">Eliminar</button>
                </div>
              </div>
            </div>
          </section>

          <aside class="cam-events-col">
            <div class="cam-events-head">
              <div>
                <h3>Sensor de Movimiento</h3>
                <span class="cam-events-sub" id="camEventsSub">Desarmado • 0% CPU</span>
              </div>
              <button type="button" class="chip-btn" id="camClearEventsBtn" title="Limpiar historial">Limpiar</button>
            </div>
            <div class="cam-events-list" id="camEventsList"></div>
          </aside>
        </div>

        <section id="camRemoteNodesMount" class="rcam-section"></section>

        <div class="modal-backdrop" id="camFormModal">
          <div class="modal cam-form-modal">
            <div class="modal-head-row">
              <h3 id="camFormTitle">Agregar Cámara por URL</h3>
              <button type="button" class="modal-btn" id="camFormCloseBtn">✕</button>
            </div>
            <form class="add-pc-form" id="camUpsertForm">
              <div class="add-pc-row">
                <input type="text" id="camNameInput" placeholder="Nombre (ej: Oficina Proxmox, Sala)" required />
              </div>
              <div class="add-pc-row">
                <input type="text" id="camUrlInput" placeholder="URL go2rtc o MJPEG (ej: http://100.x.y.z:1984)" required />
                <button type="button" class="modal-btn" id="camAutofillProxmoxBtn" title="Usar IP configurada en tu Puente Proxmox (:1984)">Usar IP Proxmox</button>
              </div>
              <div class="add-pc-row">
                <input type="text" id="camStreamInput" placeholder="Stream (ej: camara_usb)" value="camara_usb" />
                <select id="camModeSelect" class="cam-select">
                  <option value="mjpeg">Modo: MJPEG Continuo (Estable, 0% H.264)</option>
                  <option value="webrtc">Modo: WebRTC (Tiempo real H.264)</option>
                </select>
              </div>
              <div class="cam-sliders-box">
                <label class="cam-slider-label">
                  <span>Sensibilidad de movimiento: <strong id="camSensVal">60%</strong></span>
                  <input type="range" id="camSensInput" min="15" max="95" step="5" value="60" />
                </label>
                <label class="cam-slider-label">
                  <span>Espera entre alertas (cooldown): <strong id="camCooldownVal">25s</strong></span>
                  <input type="range" id="camCooldownInput" min="10" max="180" step="5" value="25" />
                </label>
              </div>
              <div class="add-pc-row">
                <button type="submit" class="modal-btn primary">Guardar Cámara</button>
              </div>
            </form>
          </div>
        </div>

        <div class="modal-backdrop" id="camSnapModal">
          <div class="modal modal-wide cam-snap-modal">
            <div class="modal-head-row">
              <h3 id="camSnapTitle">Captura de movimiento</h3>
              <button type="button" class="modal-btn" id="camSnapCloseBtn">Cerrar</button>
            </div>
            <div class="cam-snap-preview-wrap">
              <img id="camSnapImg" alt="Captura de movimiento" />
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindEvents(container, store);
    this.update(store);
  }

  private bindEvents(container: HTMLElement, store: AppStore): void {
    const formModal = container.querySelector<HTMLElement>('#camFormModal')!;
    const snapModal = container.querySelector<HTMLElement>('#camSnapModal')!;
    const snapImg = container.querySelector<HTMLImageElement>('#camSnapImg')!;
    const snapTitle = container.querySelector<HTMLElement>('#camSnapTitle')!;
    const formTitle = container.querySelector<HTMLElement>('#camFormTitle')!;
    const nameInput = container.querySelector<HTMLInputElement>('#camNameInput')!;
    const urlInput = container.querySelector<HTMLInputElement>('#camUrlInput')!;
    const streamInput = container.querySelector<HTMLInputElement>('#camStreamInput')!;
    const modeSelect = container.querySelector<HTMLSelectElement>('#camModeSelect')!;
    const sensInput = container.querySelector<HTMLInputElement>('#camSensInput')!;
    const sensVal = container.querySelector<HTMLElement>('#camSensVal')!;
    const cooldownInput = container.querySelector<HTMLInputElement>('#camCooldownInput')!;
    const cooldownVal = container.querySelector<HTMLElement>('#camCooldownVal')!;

    const openCameraModal = (cam?: CameraItem) => {
      this.editingCameraId = cam?.id || null;
      formTitle.textContent = cam ? `Editar "${cam.name}"` : 'Agregar Cámara por URL';
      nameInput.value = cam?.name || '';
      urlInput.value = cam?.url || '';
      streamInput.value = cam?.streamName || 'camara_usb';
      modeSelect.value = cam?.preferredMode || 'mjpeg';
      sensInput.value = String(cam?.sensitivity ?? 60);
      sensVal.textContent = `${sensInput.value}%`;
      cooldownInput.value = String(cam?.cooldownSec ?? 25);
      cooldownVal.textContent = `${cooldownInput.value}s`;
      formModal.classList.add('open');
    };

    sensInput.addEventListener('input', () => {
      sensVal.textContent = `${sensInput.value}%`;
    });
    cooldownInput.addEventListener('input', () => {
      cooldownVal.textContent = `${cooldownInput.value}s`;
    });

    container.querySelector('#camBackBtn')?.addEventListener('click', () => {
      this.unmount(container);
      store.goHome();
    });
    container.querySelector('#camOpenObsSenderBtn')?.addEventListener('click', () => {
      this.obsCamSender.open(container, store);
    });
    container.querySelector('#camOpenAddBtn')?.addEventListener('click', () => openCameraModal());
    container.querySelector('#camFormCloseBtn')?.addEventListener('click', () => {
      formModal.classList.remove('open');
    });
    formModal.addEventListener('click', (e) => {
      if (e.target === formModal) formModal.classList.remove('open');
    });
    container.querySelector('#camSnapCloseBtn')?.addEventListener('click', () => {
      snapModal.classList.remove('open');
      snapImg.src = '';
    });
    snapModal.addEventListener('click', (e) => {
      if (e.target === snapModal) {
        snapModal.classList.remove('open');
        snapImg.src = '';
      }
    });

    container.querySelector('#camAutofillProxmoxBtn')?.addEventListener('click', () => {
      const relayBase = buildWolRelayBaseUrl(store.getState().wolRelay.url);
      if (!relayBase) {
        store.showToast('Configura primero la IP del Puente Proxmox en Ajustes', true);
        return;
      }
      try {
        const u = new URL(relayBase);
        urlInput.value = `${u.protocol}//${u.hostname}:1984`;
        if (!nameInput.value.trim()) nameInput.value = 'Cámara USB Proxmox';
        if (!streamInput.value.trim()) streamInput.value = 'camara_usb';
        store.showToast('URL de go2rtc (:1984) autocompletada desde tu Puente Proxmox');
      } catch {
        store.showToast('URL del puente Proxmox inválida', true);
      }
    });

    container.querySelector<HTMLFormElement>('#camUpsertForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const existing = this.editingCameraId
        ? store.getCamerasState().cameras.find((c) => c.id === this.editingCameraId)
        : undefined;
      const chosenMode: CameraStreamMode = modeSelect.value === 'mjpeg' ? 'mjpeg' : 'webrtc';
      const res = await store.triggerAction('cameras', 'upsert_camera', {
        id: this.editingCameraId || undefined,
        name: nameInput.value.trim() || 'Cámara',
        url: urlInput.value.trim(),
        streamName: streamInput.value.trim() || 'camara_usb',
        preferredMode: chosenMode,
        sensitivity: Number(sensInput.value),
        cooldownSec: Number(cooldownInput.value),
        motionArmed: existing?.motionArmed ?? false,
      });
      if (res.ok) {
        if (this.editingCameraId) this.modeOverrides.set(this.editingCameraId, chosenMode);
        formModal.classList.remove('open');
        this.currentEmbedKey = '';
        this.update(store);
      }
    });

    container.querySelector('#camToggleAllArmBtn')?.addEventListener('click', () => {
      const st = store.getCamerasState();
      if (st.cameras.length === 0) {
        openCameraModal();
        return;
      }
      void store.triggerAction('cameras', 'set_all_armed', { armed: st.armedCount < st.cameras.length });
    });

    container.querySelector('#camArmCurrentBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (!cam) return;
      void store.triggerAction('cameras', 'set_armed', { id: cam.id, armed: !cam.motionArmed });
    });

    container.querySelector('#camModeWebrtcBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (!cam) return;
      this.modeOverrides.set(cam.id, 'webrtc');
      this.currentEmbedKey = '';
      this.update(store);
    });

    container.querySelector('#camModeMjpegBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (!cam) return;
      this.modeOverrides.set(cam.id, 'mjpeg');
      this.currentEmbedKey = '';
      this.update(store);
    });

    container.querySelector('#camReloadStreamBtn')?.addEventListener('click', () => {
      this.player.stop(container);
      this.currentEmbedKey = '';
      this.update(store);
      void store.triggerAction('cameras', 'refresh', undefined, true);
    });

    container.querySelector('#camOpenPcBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (cam) void store.triggerAction('cameras', 'open_in_pc_browser', { id: cam.id });
    });

    container.querySelector('#camEditCurrentBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (cam) openCameraModal(cam);
    });

    container.querySelector('#camDeleteCurrentBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (!cam) return;
      if (confirm(`¿Eliminar la cámara "${cam.name}"?`)) {
        this.player.stop(container);
        this.currentEmbedKey = '';
        void store.triggerAction('cameras', 'delete_camera', { id: cam.id });
      }
    });

    container.querySelector('#camClearEventsBtn')?.addEventListener('click', () => {
      void store.triggerAction('cameras', 'clear_events');
    });

    container.querySelector('#camVideoStage')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-empty-add]')) openCameraModal();
    });

    container.querySelector('#camEventsList')?.addEventListener('click', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('[data-snap-url]');
      if (!card) return;
      const url = card.dataset.snapUrl || '';
      if (url) {
        snapTitle.textContent = card.dataset.snapLabel || 'Captura de movimiento';
        snapImg.src = url;
        snapModal.classList.add('open');
      }
    });
  }

  private getActiveCamera(store: AppStore): CameraItem | undefined {
    const cams = store.getCamerasState().cameras;
    if (cams.length === 0) return undefined;
    const match = this.selectedCamId ? cams.find((c) => c.id === this.selectedCamId) : undefined;
    if (match) return match;
    this.selectedCamId = cams[0].id;
    return cams[0];
  }

  update(store: AppStore): void {
    this.obsCamSender.syncTally(store);
    const camState = store.getCamerasState();
    const relayConfigured = Boolean(
      store.getState().wolRelay.url && store.getState().wolRelay.token
    );

    const relayPill = document.getElementById('camRelayPill');
    if (relayPill) {
      if (camState.relayConnected || relayConfigured) {
        relayPill.textContent = 'Proxmox 24/7';
        relayPill.className = 'cam-relay-pill online';
      } else {
        relayPill.textContent = 'Local PC';
        relayPill.className = 'cam-relay-pill';
      }
    }

    const allArmLabel = document.getElementById('camToggleAllArmLabel');
    if (allArmLabel) {
      if (camState.cameras.length === 0) allArmLabel.textContent = 'Armar sensor';
      else if (camState.armedCount === camState.cameras.length) {
        allArmLabel.textContent = `Desarmar (${camState.armedCount})`;
      } else {
        allArmLabel.textContent = 'Armar todas';
      }
    }

    const selectorBar = document.getElementById('camSelectorBar');
    const activeCam = this.getActiveCamera(store);
    if (selectorBar) {
      selectorBar.innerHTML = camState.cameras
        .map((c) => {
          const isSel = c.id === activeCam?.id;
          return `<button type="button" class="chip-btn cam-pill ${isSel ? 'active' : ''} ${c.motionArmed ? 'armed' : ''}" data-sel-cam="${escapeHtml(c.id)}">
            <span>${escapeHtml(c.name)}</span>
          </button>`;
        })
        .join('');

      selectorBar.querySelectorAll<HTMLButtonElement>('[data-sel-cam]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextId = btn.dataset.selCam || null;
          if (nextId && nextId !== this.selectedCamId) {
            this.selectedCamId = nextId;
            this.currentEmbedKey = '';
            this.update(store);
          }
        });
      });
    }

    const videoStage = document.getElementById('camVideoStage');
    const controlsBar = document.getElementById('camControlsBar');
    if (videoStage && controlsBar) {
      if (!activeCam) {
        if (this.currentEmbedKey !== 'EMPTY') {
          this.player.stop();
          this.currentEmbedKey = 'EMPTY';
          videoStage.innerHTML = `
            <div class="cam-empty-state">
              <div class="cam-empty-icon">${ICONS.camera}</div>
              <h3>Agrega tu primera cámara por URL</h3>
              <p>Conecta tu cámara USB de Proxmox (<code>go2rtc :1984</code>) o cualquier cámara IP/MJPEG sin guardar IPs en el código fuente.</p>
              <button type="button" class="modal-btn primary" data-empty-add="1">Agregar URL de Cámara</button>
            </div>
          `;
        }
        controlsBar.style.display = 'none';
      } else {
        controlsBar.style.display = 'flex';
        const effectiveMode =
          this.modeOverrides.get(activeCam.id) || activeCam.preferredMode || 'mjpeg';
        const ep = resolveCameraEndpoint(activeCam, effectiveMode);
        const embedKey = `${activeCam.id}|${effectiveMode}|${ep.wsUrl || ep.fallbackSrc}`;

        if (embedKey !== this.currentEmbedKey) {
          this.player.stop();
          this.currentEmbedKey = embedKey;

          if (ep.isGo2rtc && effectiveMode === 'mjpeg') {
            videoStage.innerHTML = `
              <div class="cam-live-wrap">
                <canvas class="cam-live-canvas" width="1280" height="720"></canvas>
                <span class="cam-live-badge" id="camLiveStatusBadge">● CONECTANDO MJPEG...</span>
              </div>
            `;
            this.player.startCanvasMjpeg(
              ep.wsUrl,
              videoStage.querySelector<HTMLCanvasElement>('.cam-live-canvas')!,
              videoStage.querySelector<HTMLElement>('#camLiveStatusBadge')!
            );
          } else if (ep.isGo2rtc && effectiveMode === 'webrtc') {
            videoStage.innerHTML = `
              <div class="cam-live-wrap">
                <video class="cam-live-video" autoplay playsinline muted></video>
                <span class="cam-live-badge" id="camLiveStatusBadge">● CONECTANDO WEBRTC...</span>
              </div>
            `;
            this.player.startNativeWebrtc(
              ep.wsUrl,
              videoStage.querySelector<HTMLVideoElement>('.cam-live-video')!,
              videoStage.querySelector<HTMLElement>('#camLiveStatusBadge')!
            );
          } else if (ep.fallbackKind === 'img') {
            videoStage.innerHTML = `
              <div class="cam-live-wrap">
                <img class="cam-live-img" src="${escapeHtml(ep.fallbackSrc)}" alt="${escapeHtml(activeCam.name)}" />
                <span class="cam-live-badge">● EN VIVO</span>
              </div>
            `;
          } else {
            videoStage.innerHTML = `
              <div class="cam-live-wrap">
                <iframe class="cam-live-iframe" src="${escapeHtml(ep.fallbackSrc)}" allow="autoplay; fullscreen" allowfullscreen></iframe>
                <span class="cam-live-badge">● EN VIVO</span>
              </div>
            `;
          }
        }

        const armBtn = document.getElementById('camArmCurrentBtn');
        if (armBtn) {
          armBtn.textContent = activeCam.motionArmed ? 'Vigilando (Desarmar)' : 'Armar sensor';
          armBtn.classList.toggle('armed-active', activeCam.motionArmed);
        }
        document.getElementById('camModeWebrtcBtn')?.classList.toggle('active', effectiveMode === 'webrtc');
        document.getElementById('camModeMjpegBtn')?.classList.toggle('active', effectiveMode === 'mjpeg');
      }
    }

    const eventsSub = document.getElementById('camEventsSub');
    if (eventsSub) {
      if (camState.armedCount > 0) {
        eventsSub.textContent = `Vigilando ${camState.armedCount} cámara${camState.armedCount > 1 ? 's' : ''} (1.5 FPS ligero)`;
        eventsSub.style.color = '#6ee7b7';
      } else {
        eventsSub.textContent = 'Desarmado • 0% uso de CPU';
        eventsSub.style.color = '';
      }
    }

    const eventsList = document.getElementById('camEventsList');
    if (eventsList) {
      const sig = camState.events.map((e) => e.id).join(',') + `|armed:${camState.armedCount}`;
      if (sig !== this.lastEventsSignature) {
        this.lastEventsSignature = sig;
        if (camState.events.length === 0) {
          eventsList.innerHTML = `
            <div class="cam-no-events">
              <span>${camState.armedCount > 0 ? 'Vigilancia 24/7 activa. Te llegará una alerta apenas haya movimiento.' : 'Activa "Armar sensor" cuando quieras recibir alertas de movimiento con foto en tu celular y tablet.'}</span>
            </div>
          `;
        } else {
          eventsList.innerHTML = camState.events
            .map((ev) => {
              const snapUrl = ev.snapshotId ? store.buildMotionSnapshotUrl(ev.snapshotId) : '';
              const label = `${ev.cameraName} • ${formatEventTime(ev.detectedAt)} (${ev.score}%)`;
              return `
                <div class="cam-event-item" ${snapUrl ? `data-snap-url="${escapeHtml(snapUrl)}" data-snap-label="${escapeHtml(label)}"` : ''}>
                  ${
                    snapUrl
                      ? `<img class="cam-event-thumb" src="${escapeHtml(snapUrl)}" loading="lazy" alt="Captura" />`
                      : `<div class="cam-event-thumb cam-event-thumb-empty">${ICONS.camera}</div>`
                  }
                  <div class="cam-event-meta">
                    <div class="cam-event-title">${escapeHtml(ev.cameraName)}</div>
                    <div class="cam-event-time">${formatEventTime(ev.detectedAt)} • ${formatRelativeAgo(ev.detectedAt)}</div>
                    <span class="cam-event-score">Cambio ${ev.score}%</span>
                  </div>
                </div>
              `;
            })
            .join('');
        }
      }
    }

    this.remotePanel.render(
      document.getElementById('camRemoteNodesMount'),
      store,
      camState.remoteNodes || []
    );
  }
}
