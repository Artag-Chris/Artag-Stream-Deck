import { getNativeBridge, type AppStore } from '../../../../application/AppStore';
import '../../../styles/obs-cam.css';

type ResolutionPreset = '720p' | '1080p' | '4k';
type FacingMode = 'environment' | 'user';

const RESOLUTION_MAP: Record<ResolutionPreset, { width: number; height: number; label: string }> = {
  '720p': { width: 1280, height: 720, label: '720p HD' },
  '1080p': { width: 1920, height: 1080, label: '1080p FHD' },
  '4k': { width: 3840, height: 2160, label: '4K UHD' },
};

export class ObsCamSender {
  private overlay: HTMLElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private stream: MediaStream | null = null;
  private ws: WebSocket | null = null;
  private timer: number | null = null;
  private sending = false;
  private isOpen = false;
  private dimmed = false;
  private facing: FacingMode = 'environment';
  private resolution: ResolutionPreset = '1080p';
  private targetFps = 24;
  private quality = 0.78;
  private mirror = false;
  private sentFrames = 0;
  private fpsWindowStart = 0;
  private fpsWindowCount = 0;
  private actualFps = 0;
  private storeRef: AppStore | null = null;

  open(parent: HTMLElement, store: AppStore): void {
    this.close();
    this.storeRef = store;
    this.isOpen = true;

    const el = document.createElement('div');
    el.className = 'obscam-overlay';
    el.innerHTML = `
      <div class="obscam-tally-frame" id="obscamTallyFrame">
        <video class="obscam-preview" id="obscamVideo" autoplay playsinline muted></video>
        <div class="obscam-dim-cover" id="obscamDimCover" title="Toca para volver a ver la vista previa">
          <span>Modo ahorro de batería • Transmitiendo a OBS</span>
          <small>Toca la pantalla para mostrar controles</small>
        </div>

        <div class="obscam-hud-top">
          <div class="obscam-badges">
            <span class="obscam-tally-pill" id="obscamTallyPill">● LISTA</span>
            <span class="obscam-stat-pill" id="obscamStatsPill">Sin iniciar</span>
          </div>
          <button type="button" class="obscam-close-btn" id="obscamCloseBtn">✕ Salir</button>
        </div>

        <div class="obscam-hud-bottom">
          <div class="obscam-controls-row">
            <select id="obscamFacingSel" class="obscam-select" title="Lente">
              <option value="environment">Trasera</option>
              <option value="user">Frontal</option>
            </select>
            <select id="obscamResSel" class="obscam-select" title="Resolución">
              <option value="720p">720p</option>
              <option value="1080p" selected>1080p</option>
              <option value="4k">4K (24/30 fps)</option>
            </select>
            <select id="obscamFpsSel" class="obscam-select" title="FPS objetivo">
              <option value="24" selected>24 fps</option>
              <option value="30">30 fps</option>
            </select>
            <label class="obscam-quality-wrap" title="Calidad JPEG">
              <span>Q <strong id="obscamQualityVal">78%</strong></span>
              <input type="range" id="obscamQualityInput" min="40" max="95" step="2" value="78" />
            </label>
          </div>

          <div class="obscam-actions-row">
            <button type="button" class="obscam-btn" id="obscamMirrorBtn">Espejo</button>
            <button type="button" class="obscam-btn" id="obscamDimBtn">Ahorrar batería</button>
            <button type="button" class="obscam-btn obscam-btn-primary" id="obscamToggleStreamBtn">
              Transmitir a OBS
            </button>
          </div>

          <div class="obscam-url-hint" id="obscamUrlHint">
            En OBS agrega <strong>Browser Source</strong>: <code>http://127.0.0.1:3030/api/obs-cam/view</code>
            <span class="obscam-url-sep">•</span>
            o <strong>Media Source</strong>: <code>http://127.0.0.1:3030/api/obs-cam/stream.mjpg</code>
          </div>
        </div>
      </div>
    `;

    parent.appendChild(el);
    this.overlay = el;
    this.videoEl = el.querySelector('#obscamVideo');
    this.canvasEl = document.createElement('canvas');

    this.bindEvents(el, store);
    this.syncTally(store);
    void this.startPreview();
  }

  syncTally(store: AppStore): void {
    if (!this.isOpen || !this.overlay) return;
    const obs = store.getObsState();
    const frame = this.overlay.querySelector('#obscamTallyFrame');
    const pill = this.overlay.querySelector('#obscamTallyPill');
    if (!frame || !pill) return;

    if (obs.streaming) {
      frame.classList.add('tally-live');
      frame.classList.remove('tally-rec');
      pill.textContent = '● EN VIVO (OBS)';
    } else if (obs.recording) {
      frame.classList.add('tally-rec');
      frame.classList.remove('tally-live');
      pill.textContent = '● GRABANDO (OBS)';
    } else {
      frame.classList.remove('tally-live', 'tally-rec');
      pill.textContent = this.isStreaming() ? '● TRANSMITIENDO A OBS' : '● LISTA';
    }
  }

  close(): void {
    this.isOpen = false;
    this.stopStreaming();
    this.stopPreview();
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
    this.videoEl = null;
    this.canvasEl = null;
    this.storeRef = null;
  }

  private isStreaming(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  private bindEvents(el: HTMLElement, store: AppStore): void {
    el.querySelector('#obscamCloseBtn')?.addEventListener('click', () => this.close());

    el.querySelector('#obscamFacingSel')?.addEventListener('change', (e) => {
      this.facing = (e.target as HTMLSelectElement).value as FacingMode;
      void this.startPreview();
    });

    el.querySelector('#obscamResSel')?.addEventListener('change', (e) => {
      this.resolution = (e.target as HTMLSelectElement).value as ResolutionPreset;
      void this.startPreview();
    });

    el.querySelector('#obscamFpsSel')?.addEventListener('change', (e) => {
      this.targetFps = Number((e.target as HTMLSelectElement).value) || 24;
      if (this.isStreaming()) {
        this.restartFrameLoop();
      }
    });

    const qualityVal = el.querySelector('#obscamQualityVal')!;
    el.querySelector('#obscamQualityInput')?.addEventListener('input', (e) => {
      const pct = Number((e.target as HTMLInputElement).value) || 78;
      this.quality = pct / 100;
      qualityVal.textContent = `${pct}%`;
    });

    const mirrorBtn = el.querySelector('#obscamMirrorBtn')!;
    mirrorBtn.addEventListener('click', () => {
      this.mirror = !this.mirror;
      mirrorBtn.classList.toggle('active', this.mirror);
      if (this.videoEl) {
        this.videoEl.style.transform = this.mirror ? 'scaleX(-1)' : '';
      }
    });

    const dimCover = el.querySelector('#obscamDimCover')!;
    el.querySelector('#obscamDimBtn')?.addEventListener('click', () => {
      this.dimmed = true;
      dimCover.classList.add('active');
    });
    dimCover.addEventListener('click', () => {
      this.dimmed = false;
      dimCover.classList.remove('active');
    });

    const toggleBtn = el.querySelector('#obscamToggleStreamBtn')!;
    toggleBtn.addEventListener('click', () => {
      if (this.ws) {
        this.stopStreaming();
        toggleBtn.textContent = 'Transmitir a OBS';
        toggleBtn.classList.remove('streaming');
      } else {
        this.startStreaming(store);
        toggleBtn.textContent = 'Detener transmisión';
        toggleBtn.classList.add('streaming');
      }
      this.syncTally(store);
    });
  }

  private async startPreview(): Promise<void> {
    this.stopPreview();
    const native = getNativeBridge() as { requestCameraPermission?: () => void } | undefined;
    native?.requestCameraPermission?.();

    const preset = RESOLUTION_MAP[this.resolution];
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: this.facing },
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: this.targetFps, min: 15 },
        },
      });
      if (!this.isOpen) {
        this.stopPreview();
        return;
      }
      if (this.videoEl) {
        this.videoEl.srcObject = this.stream;
        await this.videoEl.play().catch(() => {});
      }
      const track = this.stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      this.setStatsText(
        `${settings.width || preset.width}×${settings.height || preset.height} • Vista previa`
      );
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            width: settings.width || preset.width,
            height: settings.height || preset.height,
          })
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Permiso de cámara denegado';
      this.setStatsText(`Error cámara: ${msg}`);
      this.storeRef?.showToast(`No se pudo abrir la cámara: ${msg}`, true);
    }
  }

  private stopPreview(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  private startStreaming(store: AppStore): void {
    const ep = store.getActiveHttpEndpoint();
    if (!ep) {
      store.showToast('Conecta primero el dispositivo a tu PC Server', true);
      return;
    }
    const wsBase = ep.baseUrl.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    const url = new URL(`${wsBase}/ws/obs-cam/push`);
    if (ep.token) url.searchParams.set('token', ep.token);
    const label = store.getActiveProfile()?.name || 'Cámara Android';
    url.searchParams.set('device', label);
    const vw = this.videoEl?.videoWidth || RESOLUTION_MAP[this.resolution].width;
    const vh = this.videoEl?.videoHeight || RESOLUTION_MAP[this.resolution].height;
    url.searchParams.set('w', String(vw));
    url.searchParams.set('h', String(vh));

    const ws = new WebSocket(url.toString());
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.sentFrames = 0;
    this.fpsWindowStart = performance.now();
    this.fpsWindowCount = 0;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      ws.send(JSON.stringify({ deviceName: label, width: vw, height: vh }));
      this.restartFrameLoop();
      this.syncTally(store);
      store.showToast('Transmitiendo cámara a OBS (sin marca de agua)');
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.stopStreaming();
        const btn = this.overlay?.querySelector('#obscamToggleStreamBtn');
        if (btn) {
          btn.textContent = 'Transmitir a OBS';
          btn.classList.remove('streaming');
        }
        this.setStatsText('Desconectado del PC');
        this.syncTally(store);
      }
    };

    ws.onerror = () => {
      this.setStatsText('Error de conexión con PC Server');
    };
  }

  private restartFrameLoop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    const intervalMs = Math.max(20, Math.round(1000 / Math.max(10, this.targetFps)));
    this.timer = window.setInterval(() => this.captureAndSend(), intervalMs);
  }

  private captureAndSend(): void {
    if (this.sending) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.ws.bufferedAmount > 4 * 1024 * 1024) return;
    if (!this.videoEl || !this.canvasEl || this.videoEl.readyState < 2) return;

    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (!vw || !vh) return;

    if (this.canvasEl.width !== vw || this.canvasEl.height !== vh) {
      this.canvasEl.width = vw;
      this.canvasEl.height = vh;
    }
    const ctx = this.canvasEl.getContext('2d');
    if (!ctx) return;

    ctx.save();
    if (this.mirror) {
      ctx.translate(vw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this.videoEl, 0, 0, vw, vh);
    ctx.restore();

    this.sending = true;
    this.canvasEl.toBlob(
      (blob) => {
        if (!blob || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.sending = false;
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              this.ws.send(buf);
              this.sentFrames += 1;
              this.fpsWindowCount += 1;
              const now = performance.now();
              const elapsed = now - this.fpsWindowStart;
              if (elapsed >= 1000) {
                this.actualFps = Math.round((this.fpsWindowCount * 1000) / elapsed);
                this.fpsWindowStart = now;
                this.fpsWindowCount = 0;
                const kb = Math.round(buf.byteLength / 1024);
                this.setStatsText(`${vw}×${vh} • ${this.actualFps} fps • ${kb} KB/frame`);
              }
            }
          })
          .finally(() => {
            this.sending = false;
          });
      },
      'image/jpeg',
      this.quality
    );
  }

  private stopStreaming(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.sending = false;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.actualFps = 0;
    if (this.dimmed && this.overlay) {
      this.dimmed = false;
      this.overlay.querySelector('#obscamDimCover')?.classList.remove('active');
    }
  }

  private setStatsText(text: string): void {
    const el = this.overlay?.querySelector('#obscamStatsPill');
    if (el) el.textContent = text;
  }
}
