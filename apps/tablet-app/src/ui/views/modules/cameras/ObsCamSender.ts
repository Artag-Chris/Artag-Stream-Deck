import { getNativeBridge, type AppStore } from '../../../../application/AppStore';
import { clampResolutionToLens } from '../../../../infrastructure/cameraCapabilities';
import '../../../styles/obs-cam.css';

type ResolutionPreset = '480p' | '720p' | '1080p' | '4k';
type FacingMode = 'environment' | 'user';

export interface ObsCamRemoteOptions {
  camId?: string;
  deviceName?: string;
  resolution?: ResolutionPreset;
  facing?: FacingMode;
  fps?: number;
  quality?: number;
  engine?: 'jpeg' | 'h264';
  torch?: boolean;
}

interface NativeObsCamApi {
  requestCameraPermission?: () => void;
  startNativeH264Stream?: (
    pushUrl: string,
    facing: string,
    width: number,
    height: number,
    fps: number,
    bitrateBps: number
  ) => string;
  stopNativeH264Stream?: () => void;
  setNativeCameraTorch?: (enabled: boolean) => void;
}

const RESOLUTION_MAP: Record<ResolutionPreset, { width: number; height: number; label: string }> = {
  '480p': { width: 854, height: 480, label: '480p Rápida' },
  '720p': { width: 1280, height: 720, label: '720p HD' },
  '1080p': { width: 1920, height: 1080, label: '1080p FHD' },
  '4k': { width: 3840, height: 2160, label: '4K UHD' },
};

const MAX_WS_BUFFERED_BYTES = 1.5 * 1024 * 1024;

type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export class ObsCamSender {
  private overlay: HTMLElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private stream: MediaStream | null = null;
  private ws: WebSocket | null = null;
  private timer: number | null = null;
  private rvfcHandle: number | null = null;
  private lastSendAt = 0;
  private sending = false;
  private isOpen = false;
  private remoteMode = false;
  private remoteEngine: 'jpeg' | 'h264' = 'jpeg';
  private remoteTorch = false;
  private remoteCamId = 'default';
  private remoteDeviceName = '';
  private remoteHostEl: HTMLElement | null = null;
  private dimmed = false;
  private facing: FacingMode = 'environment';
  private resolution: ResolutionPreset = '720p';
  private targetFps = 24;
  private quality = 0.66;
  private mirror = false;
  private sentFrames = 0;
  private fpsWindowStart = 0;
  private fpsWindowCount = 0;
  private actualFps = 0;
  private storeRef: AppStore | null = null;

  open(parent: HTMLElement, store: AppStore): void {
    this.close();
    this.remoteMode = false;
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
              <option value="480p">480p (rápida)</option>
              <option value="720p" selected>720p (equilibrada)</option>
              <option value="1080p">1080p</option>
              <option value="4k">4K (24/30 fps)</option>
            </select>
            <select id="obscamFpsSel" class="obscam-select" title="FPS objetivo">
              <option value="24" selected>24 fps</option>
              <option value="30">30 fps</option>
            </select>
            <label class="obscam-quality-wrap" title="Calidad JPEG">
              <span>Q <strong id="obscamQualityVal">66%</strong></span>
              <input type="range" id="obscamQualityInput" min="40" max="92" step="2" value="66" />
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
    this.remoteMode = false;
    this.stopNativeH264();
    this.stopStreaming();
    this.stopPreview();
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
    if (this.remoteHostEl) {
      this.remoteHostEl.remove();
      this.remoteHostEl = null;
    }
    this.videoEl = null;
    this.canvasEl = null;
    this.storeRef = null;
  }

  isRemoteActive(): boolean {
    return this.isOpen && this.remoteMode;
  }

  async startRemote(store: AppStore, opts: ObsCamRemoteOptions = {}): Promise<void> {
    const rawRes = opts.resolution && RESOLUTION_MAP[opts.resolution] ? opts.resolution : this.resolution;
    const nextFacing: FacingMode = opts.facing === 'user' ? 'user' : 'environment';
    const lensCheck = clampResolutionToLens(rawRes, nextFacing);
    const nextRes = lensCheck.resolution;
    if (lensCheck.clampedFrom) {
      store.showToast(
        `Lente ${nextFacing === 'user' ? 'frontal' : 'trasera'} limitada a ${nextRes} (se ajustó desde ${lensCheck.clampedFrom})`
      );
    }
    const nextFps = typeof opts.fps === 'number' && Number.isFinite(opts.fps)
      ? Math.max(10, Math.min(30, Math.round(opts.fps)))
      : this.targetFps;
    const nextQuality = typeof opts.quality === 'number' && Number.isFinite(opts.quality)
      ? Math.max(0.4, Math.min(0.92, opts.quality > 1 ? opts.quality / 100 : opts.quality))
      : this.quality;

    const nextEngine: 'jpeg' | 'h264' = opts.engine === 'h264' ? 'h264' : 'jpeg';
    const nextTorch = Boolean(opts.torch);

    if (nextEngine === 'h264') {
      const native = getNativeBridge() as NativeObsCamApi | undefined;
      if (native?.startNativeH264Stream) {
        const ep = store.getActiveHttpEndpoint();
        if (!ep) {
          store.showToast('Conecta primero el dispositivo al PC Server', true);
          return;
        }
        const sameStream =
          this.isOpen &&
          this.remoteMode &&
          this.remoteEngine === 'h264' &&
          nextRes === this.resolution &&
          nextFacing === this.facing &&
          nextFps === this.targetFps &&
          nextQuality === this.quality;
        if (sameStream) {
          if (nextTorch !== this.remoteTorch) {
            this.remoteTorch = nextTorch;
            native.setNativeCameraTorch?.(nextTorch);
          }
          return;
        }
        this.close();
        this.storeRef = store;
        this.remoteMode = true;
        this.remoteEngine = 'h264';
        this.remoteTorch = nextTorch;
        this.isOpen = true;
        this.remoteCamId = opts.camId || 'default';
        this.remoteDeviceName = opts.deviceName || '';
        this.resolution = nextRes;
        this.facing = nextFacing;
        this.targetFps = nextFps;
        this.quality = nextQuality;

        native.requestCameraPermission?.();
        const preset = RESOLUTION_MAP[nextRes];
        const pushUrl = new URL(`${ep.baseUrl}/api/obs-cam/${encodeURIComponent(this.remoteCamId)}/h264/push`);
        if (ep.token) pushUrl.searchParams.set('token', ep.token);
        pushUrl.searchParams.set('device', this.remoteDeviceName || store.getActiveProfile()?.name || 'Cámara Android');
        pushUrl.searchParams.set('w', String(preset.width));
        pushUrl.searchParams.set('h', String(preset.height));
        pushUrl.searchParams.set('fps', String(nextFps));
        const bitrateBase = nextRes === '4k' ? 16_000_000 : nextRes === '1080p' ? 8_000_000 : nextRes === '720p' ? 4_000_000 : 2_000_000;
        const bitrateBps = Math.round(bitrateBase * Math.max(0.5, nextQuality / 0.7));
        const raw = native.startNativeH264Stream(
          pushUrl.toString(),
          nextFacing,
          preset.width,
          preset.height,
          nextFps,
          bitrateBps
        );
        try {
          const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
          if (!parsed.ok) {
            store.showToast(`H.264 nativo error: ${parsed.error || 'no disponible'}`, true);
            this.close();
          } else {
            native.setNativeCameraTorch?.(nextTorch);
            store.showToast(`H.264 nativo activo (${nextRes} @ ${nextFps} fps)`);
          }
        } catch {
          // ignore
        }
        return;
      }
      store.showToast('H.264 nativo no disponible en este dispositivo; usando MJPEG');
    }

    if (this.isOpen && this.remoteMode && this.remoteEngine === 'jpeg') {
      const needsRestartPreview = nextRes !== this.resolution || nextFacing !== this.facing;
      this.remoteCamId = opts.camId || this.remoteCamId;
      this.remoteDeviceName = opts.deviceName || this.remoteDeviceName;
      this.resolution = nextRes;
      this.facing = nextFacing;
      this.targetFps = nextFps;
      this.quality = nextQuality;
      this.storeRef = store;
      if (needsRestartPreview) {
        await this.startPreview();
      }
      if (!this.ws) {
        this.startStreaming(store);
      } else {
        this.restartFrameLoop();
      }
      return;
    }

    this.close();
    this.storeRef = store;
    this.remoteMode = true;
    this.remoteEngine = 'jpeg';
    this.isOpen = true;
    this.remoteCamId = opts.camId || 'default';
    this.remoteDeviceName = opts.deviceName || '';
    this.resolution = nextRes;
    this.facing = nextFacing;
    this.targetFps = nextFps;
    this.quality = nextQuality;

    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;left:-2px;top:-2px;';
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    host.appendChild(video);
    document.body.appendChild(host);

    this.remoteHostEl = host;
    this.videoEl = video;
    this.canvasEl = document.createElement('canvas');

    await this.startPreview();
    if (!this.isOpen || !this.remoteMode || !this.stream) return;
    this.startStreaming(store);
  }

  stopRemote(): void {
    if (!this.remoteMode) return;
    this.close();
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

    // Give Android Camera HAL a moment to release any previous session
    await new Promise((r) => setTimeout(r, 180));
    if (!this.isOpen) return;

    const preset = RESOLUTION_MAP[this.resolution];
    const attempts: MediaStreamConstraints[] = [
      {
        audio: false,
        video: {
          facingMode: { ideal: this.facing },
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: this.targetFps },
        },
      },
      {
        audio: false,
        video: {
          facingMode: { ideal: this.facing },
        },
      },
      {
        audio: false,
        video: true,
      },
    ];

    let lastErr: unknown = null;
    let acquired: MediaStream | null = null;
    for (const constraints of attempts) {
      try {
        acquired = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 120));
      }
    }

    if (!acquired) {
      const msg = lastErr instanceof Error ? lastErr.message : 'Permiso o sensor no disponible';
      this.setStatsText(`Error cámara: ${msg}`);
      this.storeRef?.showToast(`No se pudo abrir la cámara: ${msg}`, true);
      return;
    }

    this.stream = acquired;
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
  }

  private stopNativeH264(): void {
    if (this.remoteEngine !== 'h264') return;
    const native = getNativeBridge() as NativeObsCamApi | undefined;
    try {
      native?.setNativeCameraTorch?.(false);
      native?.stopNativeH264Stream?.();
    } catch {
      // ignore
    }
    this.remoteEngine = 'jpeg';
    this.remoteTorch = false;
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
    const label = this.remoteDeviceName || store.getActiveProfile()?.name || 'Cámara Android';
    url.searchParams.set('camId', this.remoteMode ? this.remoteCamId : 'default');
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
    this.stopFrameLoop();
    this.lastSendAt = 0;
    const video = this.videoEl as VideoWithRVFC | null;
    if (video && typeof video.requestVideoFrameCallback === 'function') {
      const tick = () => {
        if (!this.isOpen || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.rvfcHandle = null;
          return;
        }
        const minGap = 1000 / Math.max(10, this.targetFps);
        const now = performance.now();
        if (now - this.lastSendAt >= minGap * 0.9) {
          this.captureAndSend();
        }
        this.rvfcHandle = video.requestVideoFrameCallback!(tick);
      };
      this.rvfcHandle = video.requestVideoFrameCallback(tick);
      return;
    }
    const intervalMs = Math.max(20, Math.round(1000 / Math.max(10, this.targetFps)));
    this.timer = window.setInterval(() => this.captureAndSend(), intervalMs);
  }

  private stopFrameLoop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.rvfcHandle !== null) {
      const video = this.videoEl as VideoWithRVFC | null;
      video?.cancelVideoFrameCallback?.(this.rvfcHandle);
      this.rvfcHandle = null;
    }
  }

  private captureAndSend(): void {
    if (this.sending) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return;
    if (!this.videoEl || !this.canvasEl || this.videoEl.readyState < 2) return;

    const srcW = this.videoEl.videoWidth;
    const srcH = this.videoEl.videoHeight;
    if (!srcW || !srcH) return;

    // Cap encoded dimensions to the selected preset to avoid heavy CPU JPEG encoding
    const preset = RESOLUTION_MAP[this.resolution];
    const scale = Math.min(1, preset.width / srcW, preset.height / srcH);
    const vw = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const vh = Math.max(2, Math.round((srcH * scale) / 2) * 2);

    if (this.canvasEl.width !== vw || this.canvasEl.height !== vh) {
      this.canvasEl.width = vw;
      this.canvasEl.height = vh;
    }
    const ctx = this.canvasEl.getContext('2d', { alpha: false });
    if (!ctx) return;

    this.lastSendAt = performance.now();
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
    this.stopFrameLoop();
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
