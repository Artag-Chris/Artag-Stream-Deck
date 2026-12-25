import type { CameraItem, CameraStreamMode } from '@artag/contracts';
import { buildWolRelayBaseUrl, type AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/cameras.css';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatEventTime(ts: number): string {
  if (!ts) return '-';
  const d = new Date(ts);
  return d.toLocaleTimeString('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatRelativeAgo(ts: number): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `hace ${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `hace ${mins}m`;
  const hrs = Math.floor(mins / 60);
  return `hace ${hrs}h`;
}

interface ParsedCameraEndpoint {
  isGo2rtc: boolean;
  wsUrl: string;
  fallbackSrc: string;
  fallbackKind: 'img' | 'iframe';
}

function resolveCameraEndpoint(cam: CameraItem, mode: CameraStreamMode): ParsedCameraEndpoint {
  const raw = cam.url.trim();
  if (!raw) {
    return { isGo2rtc: false, wsUrl: '', fallbackSrc: 'about:blank', fallbackKind: 'iframe' };
  }

  // Direct non-go2rtc custom stream URLs
  if (/\.(mjpg|mjpeg|cgi)(\?|$)/i.test(raw) && !/\/api\/stream\.mjpeg/i.test(raw)) {
    return { isGo2rtc: false, wsUrl: '', fallbackSrc: raw, fallbackKind: 'img' };
  }

  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const srcFromUrl = parsed.searchParams.get('src') || '';
    const stream =
      mode === 'mjpeg'
        ? cam.rawStreamName || srcFromUrl || cam.streamName || 'camara_raw'
        : cam.streamName || srcFromUrl || 'camara_usb';
    const wsUrl = `${wsProto}//${parsed.host}/api/ws?src=${encodeURIComponent(stream)}`;
    const fallbackSrc = `${parsed.protocol}//${parsed.host}/stream.html?src=${encodeURIComponent(stream)}&mode=${mode}`;
    return {
      isGo2rtc: true,
      wsUrl,
      fallbackSrc,
      fallbackKind: 'iframe',
    };
  } catch {
    return { isGo2rtc: false, wsUrl: '', fallbackSrc: raw, fallbackKind: 'iframe' };
  }
}

export class CamerasViewController {
  private selectedCamId: string | null = null;
  private modeOverrides = new Map<string, CameraStreamMode>();
  private currentEmbedKey = '';
  private editingCameraId: string | null = null;
  private lastEventsSignature = '';

  // Active live player handles (cleaned up on unmount / camera switch)
  private activeWs: WebSocket | null = null;
  private activePc: RTCPeerConnection | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private playerToken = 0;

  unmount(container?: HTMLElement | null): void {
    this.stopLivePlayer(container);
    this.currentEmbedKey = '';
  }

  private stopLivePlayer(container?: HTMLElement | null): void {
    this.playerToken++;
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.activeWs) {
      try {
        this.activeWs.onopen = null;
        this.activeWs.onmessage = null;
        this.activeWs.onerror = null;
        this.activeWs.onclose = null;
        this.activeWs.close();
      } catch {
        // ignore
      }
      this.activeWs = null;
    }
    if (this.activePc) {
      try {
        this.activePc.ontrack = null;
        this.activePc.onicecandidate = null;
        this.activePc.onconnectionstatechange = null;
        this.activePc.getSenders().forEach((s) => s.track?.stop());
        this.activePc.getReceivers().forEach((r) => r.track?.stop());
        this.activePc.close();
      } catch {
        // ignore
      }
      this.activePc = null;
    }

    const scope = container || document;
    scope.querySelectorAll<HTMLVideoElement>('.cam-live-video').forEach((v) => {
      try {
        v.pause();
        v.srcObject = null;
      } catch {
        // ignore
      }
    });
    scope.querySelectorAll<HTMLImageElement>('.cam-live-img').forEach((img) => {
      img.src = '';
    });
    scope.querySelectorAll<HTMLIFrameElement>('.cam-live-iframe').forEach((ifr) => {
      ifr.src = 'about:blank';
    });
  }

  private startCanvasMjpegPlayer(wsUrl: string, canvas: HTMLCanvasElement, badge: HTMLElement): void {
    this.stopLivePlayer();
    const myToken = ++this.playerToken;
    const ctx = canvas.getContext('2d');
    let lastFrameAt = Date.now();
    let decoding = false;

    const connectWs = () => {
      if (this.playerToken !== myToken || !canvas.isConnected) return;
      if (this.activeWs) {
        try {
          this.activeWs.onclose = null;
          this.activeWs.close();
        } catch {
          // ignore
        }
        this.activeWs = null;
      }

      badge.textContent = '● CONECTANDO MJPEG...';
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        this.reconnectTimer = setTimeout(connectWs, 2000);
        return;
      }

      ws.binaryType = 'arraybuffer';
      this.activeWs = ws;

      ws.onopen = () => {
        if (this.playerToken !== myToken) {
          ws.close();
          return;
        }
        lastFrameAt = Date.now();
        ws.send(JSON.stringify({ type: 'mjpeg' }));
      };

      ws.onmessage = (ev) => {
        if (this.playerToken !== myToken || !(ev.data instanceof ArrayBuffer)) return;
        lastFrameAt = Date.now();
        // Drop queued decode if GPU/CPU is still painting previous frame (zero latency buildup!)
        if (decoding) return;
        decoding = true;

        const blob = new Blob([ev.data], { type: 'image/jpeg' });
        createImageBitmap(blob)
          .then((bmp) => {
            if (this.playerToken === myToken && ctx && canvas.isConnected) {
              if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
                canvas.width = bmp.width;
                canvas.height = bmp.height;
              }
              ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
              badge.textContent = '● EN VIVO (MJPEG)';
            }
            bmp.close();
          })
          .catch(() => {
            // Silently skip any single USB frame with a corrupted EOI byte — canvas keeps previous crisp frame!
          })
          .finally(() => {
            decoding = false;
          });
      };

      ws.onclose = () => {
        if (this.playerToken !== myToken || !canvas.isConnected) return;
        badge.textContent = '↻ Reconectando...';
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(connectWs, 1200);
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    };

    connectWs();

    // Watchdog: if stream stalls for >4 seconds while user is still watching, auto-reconnect seamlessly
    this.watchdogTimer = setInterval(() => {
      if (this.playerToken !== myToken || !canvas.isConnected) {
        this.stopLivePlayer();
        return;
      }
      if (Date.now() - lastFrameAt > 4000) {
        lastFrameAt = Date.now();
        connectWs();
      }
    }, 2000);
  }

  private startNativeWebrtcPlayer(wsUrl: string, video: HTMLVideoElement, badge: HTMLElement): void {
    this.stopLivePlayer();
    const myToken = ++this.playerToken;
    let lastVideoTime = -1;
    let lastProgressAt = Date.now();

    const connectRtc = () => {
      if (this.playerToken !== myToken || !video.isConnected) return;

      if (this.activeWs) {
        try {
          this.activeWs.onclose = null;
          this.activeWs.close();
        } catch {
          // ignore
        }
        this.activeWs = null;
      }
      if (this.activePc) {
        try {
          this.activePc.onconnectionstatechange = null;
          this.activePc.close();
        } catch {
          // ignore
        }
        this.activePc = null;
      }

      badge.textContent = '● CONECTANDO WEBRTC...';
      lastVideoTime = -1;
      lastProgressAt = Date.now();

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        this.reconnectTimer = setTimeout(connectRtc, 2000);
        return;
      }
      this.activeWs = ws;

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      this.activePc = pc;

      pc.addTransceiver('video', { direction: 'recvonly' });

      pc.onicecandidate = (ev) => {
        if (this.playerToken !== myToken) return;
        if (ev.candidate && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'webrtc/candidate',
              value: ev.candidate.candidate,
            })
          );
        }
      };

      pc.ontrack = (ev) => {
        if (this.playerToken !== myToken || !video.isConnected) return;
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        video.srcObject = stream;
        video.muted = true;
        video.play().catch(() => {});
        lastProgressAt = Date.now();
        badge.textContent = '● EN VIVO (WebRTC)';
      };

      pc.onconnectionstatechange = () => {
        if (this.playerToken !== myToken) return;
        if (pc.connectionState === 'connected') {
          badge.textContent = '● EN VIVO (WebRTC)';
          // Signaling complete — close ws while RTP media flows directly over UDP/TCP 8555
          if (this.activeWs === ws) {
            try {
              ws.onclose = null;
              ws.close();
            } catch {
              // ignore
            }
            this.activeWs = null;
          }
        } else if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'disconnected'
        ) {
          badge.textContent = '↻ Reconectando WebRTC...';
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(connectRtc, 1500);
        }
      };

      ws.onopen = async () => {
        if (this.playerToken !== myToken) return;
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (ws.readyState === WebSocket.OPEN && offer.sdp) {
            ws.send(JSON.stringify({ type: 'webrtc/offer', value: offer.sdp }));
          }
        } catch {
          // Watchdog will retry
        }
      };

      ws.onmessage = (ev) => {
        if (this.playerToken !== myToken || typeof ev.data !== 'string') return;
        try {
          const msg = JSON.parse(ev.data) as { type?: string; value?: string };
          if (msg.type === 'webrtc/answer' && msg.value) {
            void pc.setRemoteDescription({ type: 'answer', sdp: msg.value }).catch(() => {});
          } else if (msg.type === 'webrtc/candidate' && msg.value) {
            void pc.addIceCandidate({ candidate: msg.value, sdpMid: '0' }).catch(() => {});
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (this.playerToken !== myToken || !video.isConnected) return;
        if (pc.connectionState !== 'connected' && pc.connectionState !== 'connecting') {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(connectRtc, 1800);
        }
      };
    };

    connectRtc();

    // Watchdog: verify video.currentTime keeps advancing; if frozen >5.5s, auto-reconnect!
    this.watchdogTimer = setInterval(() => {
      if (this.playerToken !== myToken || !video.isConnected) {
        this.stopLivePlayer();
        return;
      }
      const ct = video.currentTime;
      if (ct > 0 && ct !== lastVideoTime) {
        lastVideoTime = ct;
        lastProgressAt = Date.now();
        badge.textContent = '● EN VIVO (WebRTC)';
      } else if (Date.now() - lastProgressAt > 5500) {
        lastProgressAt = Date.now();
        badge.textContent = '↻ Reconectando WebRTC...';
        connectRtc();
      }
    }, 2200);
  }

  mount(container: HTMLElement, store: AppStore): void {
    this.stopLivePlayer();
    this.currentEmbedKey = '';
    this.lastEventsSignature = '';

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
                  🛡️ Armar sensor
                </button>
                <div class="cam-mode-group">
                  <button type="button" class="chip-btn" id="camModeWebrtcBtn" title="Baja latencia H.264 WebRTC">⚡ WebRTC</button>
                  <button type="button" class="chip-btn" id="camModeMjpegBtn" title="Cuadros MJPEG continuos por WebSocket Canvas">📷 MJPEG</button>
                </div>
                <div class="cam-right-btns">
                  <button type="button" class="chip-btn" id="camReloadStreamBtn" title="Recargar stream">↻</button>
                  <button type="button" class="chip-btn" id="camOpenPcBtn" title="Abrir cámara en el navegador del PC">🖥️ PC</button>
                  <button type="button" class="chip-btn" id="camEditCurrentBtn" title="Editar URL y sensibilidad">✏️</button>
                  <button type="button" class="chip-btn cam-danger-chip" id="camDeleteCurrentBtn" title="Eliminar cámara">🗑️</button>
                </div>
              </div>
            </div>
          </section>

          <aside class="cam-events-col">
            <div class="cam-events-head">
              <div>
                <h3>🚨 Sensor de Movimiento</h3>
                <span class="cam-events-sub" id="camEventsSub">Desarmado • 0% CPU</span>
              </div>
              <button type="button" class="chip-btn" id="camClearEventsBtn" title="Limpiar historial">Limpiar</button>
            </div>
            <div class="cam-events-list" id="camEventsList"></div>
          </aside>
        </div>

        <!-- Modal Agregar / Editar Cámara -->
        <div class="modal-backdrop" id="camFormModal">
          <div class="modal cam-form-modal">
            <div class="modal-head-row">
              <h3 id="camFormTitle">➕ Agregar Cámara por URL</h3>
              <button type="button" class="modal-btn" id="camFormCloseBtn">✕</button>
            </div>
            <form class="add-pc-form" id="camUpsertForm">
              <div class="add-pc-row">
                <input type="text" id="camNameInput" placeholder="Nombre (ej: Oficina Proxmox, Sala)" required />
              </div>
              <div class="add-pc-row">
                <input type="text" id="camUrlInput" placeholder="URL go2rtc o MJPEG (ej: http://100.x.y.z:1984)" required />
                <button type="button" class="modal-btn" id="camAutofillProxmoxBtn" title="Usar IP configurada en tu Puente Proxmox (:1984)">⚡ Usar IP Proxmox</button>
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

        <!-- Modal Vista Ampliada de Captura de Movimiento -->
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
      formTitle.textContent = cam ? `✏️ Editar "${cam.name}"` : '➕ Agregar Cámara por URL';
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

    container.querySelector('#camOpenAddBtn')?.addEventListener('click', () => {
      openCameraModal();
    });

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
      const relayRaw = store.getState().wolRelay.url;
      const relayBase = buildWolRelayBaseUrl(relayRaw);
      if (!relayBase) {
        store.showToast('Configura primero la IP del Puente Proxmox en Ajustes (⚙️)', true);
        return;
      }
      try {
        const u = new URL(relayBase);
        urlInput.value = `${u.protocol}//${u.hostname}:1984`;
        if (!nameInput.value.trim()) nameInput.value = 'Cámara USB Proxmox';
        if (!streamInput.value.trim()) streamInput.value = 'camara_usb';
        store.showToast('✓ URL de go2rtc (:1984) autocompletada desde tu Puente Proxmox');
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
        if (this.editingCameraId) {
          this.modeOverrides.set(this.editingCameraId, chosenMode);
        }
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
      const nextArmed = st.armedCount < st.cameras.length;
      void store.triggerAction('cameras', 'set_all_armed', { armed: nextArmed });
    });

    container.querySelector('#camArmCurrentBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (!cam) return;
      void store.triggerAction('cameras', 'set_armed', {
        id: cam.id,
        armed: !cam.motionArmed,
      });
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
      this.stopLivePlayer(container);
      this.currentEmbedKey = '';
      this.update(store);
      void store.triggerAction('cameras', 'refresh', undefined, true);
    });

    container.querySelector('#camOpenPcBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (!cam) return;
      void store.triggerAction('cameras', 'open_in_pc_browser', { id: cam.id });
    });

    container.querySelector('#camEditCurrentBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (cam) openCameraModal(cam);
    });

    container.querySelector('#camDeleteCurrentBtn')?.addEventListener('click', () => {
      const cam = this.getActiveCamera(store);
      if (!cam) return;
      if (confirm(`¿Eliminar la cámara "${cam.name}"?`)) {
        this.stopLivePlayer(container);
        this.currentEmbedKey = '';
        void store.triggerAction('cameras', 'delete_camera', { id: cam.id });
      }
    });

    container.querySelector('#camClearEventsBtn')?.addEventListener('click', () => {
      void store.triggerAction('cameras', 'clear_events');
    });

    container.querySelector('#camVideoStage')?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-empty-add]');
      if (btn) openCameraModal();
    });

    container.querySelector('#camEventsList')?.addEventListener('click', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('[data-snap-url]');
      if (!card) return;
      const url = card.dataset.snapUrl || '';
      const label = card.dataset.snapLabel || 'Captura de movimiento';
      if (url) {
        snapTitle.textContent = label;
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
    const camState = store.getCamerasState();
    const relayConfigured = Boolean(
      store.getState().wolRelay.url && store.getState().wolRelay.token
    );

    const relayPill = document.getElementById('camRelayPill');
    if (relayPill) {
      if (camState.relayConnected || relayConfigured) {
        relayPill.textContent = '🟢 Proxmox 24/7';
        relayPill.className = 'cam-relay-pill online';
      } else {
        relayPill.textContent = '💻 Local PC';
        relayPill.className = 'cam-relay-pill';
      }
    }

    const allArmLabel = document.getElementById('camToggleAllArmLabel');
    if (allArmLabel) {
      if (camState.cameras.length === 0) {
        allArmLabel.textContent = 'Armar sensor';
      } else if (camState.armedCount === camState.cameras.length) {
        allArmLabel.textContent = `🔓 Desarmar (${camState.armedCount})`;
      } else {
        allArmLabel.textContent = '🛡️ Armar todas';
      }
    }

    const selectorBar = document.getElementById('camSelectorBar');
    const activeCam = this.getActiveCamera(store);
    if (selectorBar) {
      selectorBar.innerHTML = camState.cameras
        .map((c) => {
          const isSel = c.id === activeCam?.id;
          const badge = c.motionArmed ? '🛡️' : '📹';
          return `<button type="button" class="chip-btn cam-pill ${isSel ? 'active' : ''} ${c.motionArmed ? 'armed' : ''}" data-sel-cam="${escapeHtml(c.id)}">
            <span>${badge} ${escapeHtml(c.name)}</span>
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
          this.stopLivePlayer();
          this.currentEmbedKey = 'EMPTY';
          videoStage.innerHTML = `
            <div class="cam-empty-state">
              <div class="cam-empty-icon">${ICONS.camera}</div>
              <h3>Agrega tu primera cámara por URL</h3>
              <p>Conecta tu cámara USB de Proxmox (<code>go2rtc :1984</code>) o cualquier cámara IP/MJPEG sin guardar IPs en el código fuente.</p>
              <button type="button" class="modal-btn primary" data-empty-add="1">➕ Agregar URL de Cámara</button>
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
          this.stopLivePlayer();
          this.currentEmbedKey = embedKey;

          if (ep.isGo2rtc && effectiveMode === 'mjpeg') {
            videoStage.innerHTML = `
              <div class="cam-live-wrap">
                <canvas class="cam-live-canvas" width="1280" height="720"></canvas>
                <span class="cam-live-badge" id="camLiveStatusBadge">● CONECTANDO MJPEG...</span>
              </div>
            `;
            const canvas = videoStage.querySelector<HTMLCanvasElement>('.cam-live-canvas')!;
            const badge = videoStage.querySelector<HTMLElement>('#camLiveStatusBadge')!;
            this.startCanvasMjpegPlayer(ep.wsUrl, canvas, badge);
          } else if (ep.isGo2rtc && effectiveMode === 'webrtc') {
            videoStage.innerHTML = `
              <div class="cam-live-wrap">
                <video class="cam-live-video" autoplay playsinline muted></video>
                <span class="cam-live-badge" id="camLiveStatusBadge">● CONECTANDO WEBRTC...</span>
              </div>
            `;
            const video = videoStage.querySelector<HTMLVideoElement>('.cam-live-video')!;
            const badge = videoStage.querySelector<HTMLElement>('#camLiveStatusBadge')!;
            this.startNativeWebrtcPlayer(ep.wsUrl, video, badge);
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
                <iframe
                  class="cam-live-iframe"
                  src="${escapeHtml(ep.fallbackSrc)}"
                  allow="autoplay; fullscreen"
                  allowfullscreen
                ></iframe>
                <span class="cam-live-badge">● EN VIVO</span>
              </div>
            `;
          }
        }

        const armBtn = document.getElementById('camArmCurrentBtn');
        if (armBtn) {
          armBtn.textContent = activeCam.motionArmed
            ? '🛡️ Vigilando (Desarmar)'
            : '🛡️ Armar sensor';
          armBtn.classList.toggle('armed-active', activeCam.motionArmed);
        }

        document
          .getElementById('camModeWebrtcBtn')
          ?.classList.toggle('active', effectiveMode === 'webrtc');
        document
          .getElementById('camModeMjpegBtn')
          ?.classList.toggle('active', effectiveMode === 'mjpeg');
      }
    }

    const eventsSub = document.getElementById('camEventsSub');
    if (eventsSub) {
      if (camState.armedCount > 0) {
        eventsSub.textContent = `🛡️ Vigilando ${camState.armedCount} cámara${camState.armedCount > 1 ? 's' : ''} (1.5 FPS ligero)`;
        eventsSub.style.color = '#6ee7b7';
      } else {
        eventsSub.textContent = 'Desarmado • 0% uso de CPU';
        eventsSub.style.color = '';
      }
    }

    const eventsList = document.getElementById('camEventsList');
    if (eventsList) {
      const sig =
        camState.events.map((e) => e.id).join(',') + `|armed:${camState.armedCount}`;
      if (sig !== this.lastEventsSignature) {
        this.lastEventsSignature = sig;
        if (camState.events.length === 0) {
          eventsList.innerHTML = `
            <div class="cam-no-events">
              <span>${camState.armedCount > 0 ? '🛡️ Vigilancia 24/7 activa. Te llegará una alerta apenas haya movimiento.' : 'Activa "🛡️ Armar sensor" cuando quieras recibir alertas de movimiento con foto en tu celular y tablet.'}</span>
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
  }
}
