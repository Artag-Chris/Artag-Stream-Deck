import type { AppStore } from '../../../../application/AppStore';
import { ICONS } from '../../../icons';
import { escapeHtml, formatBytes, formatShotTime } from './systemUtils';

export function renderScreenshotsPane(): string {
  return `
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
  `;
}

export class ScreenshotsTab {
  private root: HTMLElement | null = null;
  private storeRef: AppStore | null = null;
  private shotsSignature: string | null = null;
  private shotsLoading = false;
  private shotsBusy = false;
  private lightboxEl: HTMLElement | null = null;
  private lightboxIndex = -1;
  private lightboxKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  mount(container: HTMLElement, store: AppStore, onCaptureSuccess: () => void): void {
    this.root = container;
    this.storeRef = store;
    this.shotsSignature = null;
    this.shotsLoading = false;
    this.closeLightbox();

    container.querySelector('#shotsCaptureBtn')?.addEventListener('click', () => {
      void this.takeScreenshot(onCaptureSuccess);
    });
    container.querySelector('#shotsRefreshBtn')?.addEventListener('click', () => {
      void this.load(true);
    });
    container.querySelector('#shotsFolderBtn')?.addEventListener('click', () => {
      store.triggerAction('system', 'open_screenshots_folder');
    });
  }

  unmount(): void {
    this.closeLightbox();
    this.root = null;
    this.storeRef = null;
  }

  closeLightbox(): void {
    if (this.lightboxKeyHandler) {
      document.removeEventListener('keydown', this.lightboxKeyHandler);
      this.lightboxKeyHandler = null;
    }
    this.lightboxEl?.remove();
    this.lightboxEl = null;
    this.lightboxIndex = -1;
  }

  async takeScreenshot(onCaptureSuccess?: () => void): Promise<void> {
    if (!this.storeRef || this.shotsBusy) return;
    const store = this.storeRef;
    this.shotsBusy = true;
    this.setBusy(true);
    try {
      const res = await store.triggerAction('system', 'screenshot');
      if (!res.ok) return;
      onCaptureSuccess?.();
      await this.load(true);
    } finally {
      this.shotsBusy = false;
      this.setBusy(false);
    }
  }

  async load(forceRender = false): Promise<void> {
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
    this.render();
  }

  render(): void {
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

  private setBusy(busy: boolean): void {
    if (!this.root) return;
    const btn = this.root.querySelector<HTMLButtonElement>('#shotsCaptureBtn');
    if (btn) {
      btn.disabled = busy;
      btn.classList.toggle('is-busy', busy);
    }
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
}
