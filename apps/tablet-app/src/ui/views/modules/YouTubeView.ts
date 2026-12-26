import type { YouTubeQueueItem, YouTubeVideoResult } from '@artag/contracts';
import { getNativeBridge, type AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/youtube.css';

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

function cleanVideoId(candidate: string | null | undefined): string | null {
  const value = (candidate || '').trim();
  return YOUTUBE_ID_RE.test(value) ? value : null;
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return '0:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeStartSeconds(seconds: unknown): number {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function extractYouTubeVideoId(
  videoId: string | null | undefined,
  url: string | null | undefined
): string | null {
  const direct = cleanVideoId(videoId);
  if (direct) return direct;

  const rawUrl = (url || '').trim();
  if (!rawUrl) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname === '/watch') {
      return cleanVideoId(parsed.searchParams.get('v'));
    }
    const shorts = parsed.pathname.match(/^\/shorts\/([A-Za-z0-9_-]+)/);
    if (shorts) return cleanVideoId(shorts[1]);
    const embed = parsed.pathname.match(/^\/embed\/([A-Za-z0-9_-]+)/);
    if (embed) return cleanVideoId(embed[1]);
    if (/(^|\.)youtu\.be$/i.test(parsed.hostname)) {
      return cleanVideoId(parsed.pathname.replace(/^\//, ''));
    }
    return cleanVideoId(parsed.searchParams.get('v'));
  } catch {
    return null;
  }
}

export function buildYouTubeShareUrl(
  videoId: string,
  startSeconds: number,
  originalUrl?: string | null
): string {
  const start = normalizeStartSeconds(startSeconds);
  let isShorts = false;
  try {
    if (originalUrl) isShorts = new URL(originalUrl).pathname.startsWith('/shorts/');
  } catch {
    // ignore invalid original url
  }

  const base = isShorts
    ? `https://www.youtube.com/shorts/${encodeURIComponent(videoId)}`
    : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  return start > 0 ? `${base}${base.includes('?') ? '&' : '?'}t=${start}s` : base;
}

export function buildYouTubeOpenUrl(
  videoId: string,
  startSeconds: number,
  originalUrl?: string | null
): string {
  const base = buildYouTubeShareUrl(videoId, startSeconds, originalUrl);
  return `${base}${base.includes('?') ? '&' : '?'}autoplay=1`;
}

export class YouTubeViewController {
  private root: HTMLElement | null = null;
  private searching = false;
  private isDraggingVolume = false;
  private switchingTab = false;
  private lastActiveTabId: number | null = null;
  private activePanelTab: 'search' | 'queue' = 'search';
  private lastQueueSig = '';

  mount(container: HTMLElement, store: AppStore): void {
    const yt = store.getYouTubeState();

    container.innerHTML = `
      <div class="yt-view">
        <div class="yt-subbar">
          <button class="back-btn" id="ytBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>
          <div class="yt-brand">
            <span class="yt-logo">${ICONS.youtube}</span>
            <span>YouTube</span>
          </div>
          <div class="yt-subbar-actions">
            <button class="chip-btn" id="ytFocusBtn">
              <span class="btn-svg">${ICONS.focus}</span>
              <span>Enfocar PC</span>
            </button>
            <button class="chip-btn" id="ytHomeBtn">
              <span class="btn-svg">${ICONS.home}</span>
              <span>Inicio YT</span>
            </button>
            <button class="chip-btn yt-close-tab-chip" id="ytCloseTabBtn" title="Cerrar pestaña actual de YouTube" style="display:none;">
              <span class="btn-svg">${ICONS.close}</span>
              <span>Cerrar</span>
            </button>
          </div>
        </div>

        <!-- Carrusel de ventanas/pestañas de YouTube -->
        <div class="yt-window-carousel" id="ytWindowCarousel" style="display:none;">
          <button type="button" class="yt-window-nav" id="ytWindowPrev" aria-label="Ventana anterior" title="Ventana anterior">
            ${ICONS.prev}
          </button>
          <div class="yt-window-track" id="ytWindowTrack" role="tablist" aria-label="Ventanas de YouTube en el PC"></div>
          <button type="button" class="yt-window-nav" id="ytWindowNext" aria-label="Ventana siguiente" title="Ventana siguiente">
            ${ICONS.next}
          </button>
          <span class="yt-window-counter" id="ytWindowCounter"></span>
        </div>

        <div class="yt-body">
          <!-- Columna izquierda: Now Playing + Buscador -->
          <section class="yt-left">
            <div class="now-playing-card" id="ytNowPlaying">
              <div class="np-thumb" id="ytThumb">
                <div class="np-thumb-fallback">${ICONS.youtube}</div>
              </div>
              <div class="np-info">
                <div class="np-status" id="ytStatusBadge">Conectando...</div>
                <div class="np-title" id="ytTitle">Sin reproducción activa</div>
                <div class="np-channel" id="ytChannel">YouTube</div>
                <div class="np-progress-row">
                  <span id="ytCurTime">0:00</span>
                  <div class="np-progress-track">
                    <div class="np-progress-fill" id="ytProgressFill"></div>
                  </div>
                  <span id="ytDurTime">0:00</span>
                </div>
                <div class="np-actions">
                  <button type="button" class="np-action-btn primary" id="ytWatchHereBtn" disabled>
                    ${ICONS.external}
                    <span>Ver aquí</span>
                  </button>
                  <button type="button" class="np-action-btn" id="ytShareBtn" disabled>
                    ${ICONS.share}
                    <span>Compartir</span>
                  </button>
                </div>
              </div>
            </div>

            <div class="yt-search-panel">
              <div class="yt-panel-tabs">
                <button type="button" class="yt-panel-tab active" id="ytTabSearchBtn">Buscar</button>
                <button type="button" class="yt-panel-tab" id="ytTabQueueBtn">Cola (<span id="ytQueueCount">0</span>)</button>
              </div>
              <div id="ytSearchPane" class="yt-panel-pane">
                <form class="yt-search-form" id="ytSearchForm">
                  <input
                    type="text"
                    id="ytSearchInput"
                    placeholder="Buscar video en YouTube y reproducir..."
                    autocomplete="off"
                  />
                  <button type="submit" class="search-submit" id="ytSearchSubmit">
                    <span class="btn-svg">${ICONS.search}</span>
                    <span>Buscar</span>
                  </button>
                </form>
                <div class="yt-results" id="ytResults"></div>
              </div>
              <div id="ytQueuePane" class="yt-panel-pane" style="display:none;">
                <div class="yt-queue-head">
                  <button type="button" class="yt-q-head-btn primary" id="ytQueueNextBtn">Siguiente en cola</button>
                  <button type="button" class="yt-q-head-btn danger" id="ytQueueClearBtn">Vaciar</button>
                </div>
                <div class="yt-results" id="ytQueueList"></div>
              </div>
            </div>
          </section>

          <!-- Columna derecha: Deck táctil + Volumen -->
          <section class="yt-right">
            <div class="yt-deck-grid">
              <button class="deck-key" data-action="previous" style="--key-accent:#6366f1">
                <span class="key-icon">${ICONS.prev}</span>
                <span class="key-label">Anterior</span>
              </button>
              <button class="deck-key primary-key" id="ytPlayPauseBtn" data-action="play_pause" style="--key-accent:#ff0033">
                <span class="key-icon" id="ytPlayPauseIcon">${ICONS.play}</span>
                <span class="key-label" id="ytPlayPauseLabel">Play / Pausa</span>
              </button>
              <button class="deck-key" data-action="next" style="--key-accent:#6366f1">
                <span class="key-icon">${ICONS.next}</span>
                <span class="key-label">Siguiente</span>
              </button>

              <button class="deck-key" data-action="seek_backward" style="--key-accent:#0ea5e9">
                <span class="key-icon">${ICONS.rewind}</span>
                <span class="key-label">-10 seg</span>
              </button>
              <button class="deck-key" id="ytMuteBtn" data-action="mute_toggle" style="--key-accent:#f59e0b">
                <span class="key-icon">${ICONS.mute}</span>
                <span class="key-label">Silenciar</span>
              </button>
              <button class="deck-key" data-action="seek_forward" style="--key-accent:#0ea5e9">
                <span class="key-icon">${ICONS.forward}</span>
                <span class="key-label">+10 seg</span>
              </button>

              <button class="deck-key" id="ytFullBtn" data-action="fullscreen_toggle" style="--key-accent:#10b981">
                <span class="key-icon">${ICONS.fullscreen}</span>
                <span class="key-label">Pantalla</span>
              </button>
              <button class="deck-key" id="ytTheaterBtn" data-action="theater_toggle" style="--key-accent:#8b5cf6">
                <span class="key-icon">${ICONS.theater}</span>
                <span class="key-label">Modo Cine</span>
              </button>
              <button class="deck-key" id="ytCaptionsBtn" data-action="captions_toggle" style="--key-accent:#14b8a6">
                <span class="key-icon">${ICONS.captions}</span>
                <span class="key-label">Subtítulos</span>
              </button>
            </div>

            <div class="yt-volume-card">
              <div class="vol-header">
                <span>Volumen YouTube</span>
                <strong id="ytVolValue">${yt.volume}%</strong>
              </div>
              <div class="vol-controls">
                <button class="vol-step-btn" data-action="volume_down" title="Bajar volumen">
                  ${ICONS.volumeDown}
                </button>
                <input
                  type="range"
                  id="ytVolSlider"
                  min="0"
                  max="100"
                  step="2"
                  value="${yt.volume}"
                />
                <button class="vol-step-btn" data-action="volume_up" title="Subir volumen">
                  ${ICONS.volumeUp}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    `;

    this.root = container;
    this.lastActiveTabId = null;

    // Bind events once
    container.querySelector('#ytBackBtn')?.addEventListener('click', () => {
      store.goHome();
    });
    container.querySelector('#ytFocusBtn')?.addEventListener('click', () => {
      store.triggerAction('youtube', 'focus');
    });
    container.querySelector('#ytHomeBtn')?.addEventListener('click', () => {
      store.triggerAction('youtube', 'go_home');
    });

    container.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action!;
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 160);
        store.triggerAction('youtube', action);
      });
    });

    const volSlider = container.querySelector<HTMLInputElement>('#ytVolSlider');
    const volValue = container.querySelector<HTMLElement>('#ytVolValue');
    if (volSlider && volValue) {
      volSlider.addEventListener('pointerdown', () => {
        this.isDraggingVolume = true;
      });
      volSlider.addEventListener('input', () => {
        volValue.textContent = `${volSlider.value}%`;
      });
      volSlider.addEventListener('change', () => {
        this.isDraggingVolume = false;
        store.triggerAction('youtube', 'volume_set', { volume: Number(volSlider.value) }, true);
      });
    }

    const searchForm = container.querySelector<HTMLFormElement>('#ytSearchForm');
    const searchInput = container.querySelector<HTMLInputElement>('#ytSearchInput');
    if (searchForm && searchInput) {
      searchInput.value = yt.searchQuery || '';
      searchForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const query = searchInput.value.trim();
        if (!query || this.searching) return;
        this.searching = true;
        this.renderResults(store, [], true);
        await store.triggerAction('youtube', 'search', { query });
        this.searching = false;
        this.update(store);
      });
    }

    container.querySelector('#ytCloseTabBtn')?.addEventListener('click', () => {
      const yt = store.getYouTubeState();
      if (!yt.tabOpen) return;
      const tabId = yt.activeTabId ?? undefined;
      void store.triggerAction('youtube', 'close_tab', tabId ? { tabId } : {});
    });

    container.querySelector('#ytTabSearchBtn')?.addEventListener('click', () => {
      this.activePanelTab = 'search';
      this.syncPanelTabs();
    });
    container.querySelector('#ytTabQueueBtn')?.addEventListener('click', () => {
      this.activePanelTab = 'queue';
      this.syncPanelTabs();
    });
    container.querySelector('#ytQueueNextBtn')?.addEventListener('click', () => {
      void store.triggerAction('youtube', 'queue_next');
    });
    container.querySelector('#ytQueueClearBtn')?.addEventListener('click', () => {
      void store.triggerAction('youtube', 'queue_clear');
    });

    const track = container.querySelector<HTMLElement>('#ytWindowTrack');
    track?.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const closeBtn = target?.closest<HTMLButtonElement>('[data-yt-close-tab]');
      if (closeBtn) {
        event.stopPropagation();
        const closeId = Number(closeBtn.dataset.ytCloseTab);
        if (!Number.isFinite(closeId)) return;
        void store.triggerAction('youtube', 'close_tab', { tabId: closeId });
        return;
      }
      const card = target?.closest<HTMLButtonElement>('[data-yt-tab]');
      if (!card) return;
      const tabId = Number(card.dataset.ytTab);
      if (!Number.isFinite(tabId)) return;
      void this.switchToTab(store, tabId);
    });
    container.querySelector('#ytWindowPrev')?.addEventListener('click', () => {
      this.stepTab(store, -1);
    });
    container.querySelector('#ytWindowNext')?.addEventListener('click', () => {
      this.stepTab(store, 1);
    });

    container.querySelector('#ytWatchHereBtn')?.addEventListener('click', () => {
      this.openHere(store);
    });
    container.querySelector('#ytShareBtn')?.addEventListener('click', () => {
      void this.shareCurrentVideo(store);
    });

    this.update(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const yt = store.getYouTubeState();

    this.renderWindowCarousel(store);

    const thumbEl = this.root.querySelector<HTMLElement>('#ytThumb');
    const statusEl = this.root.querySelector<HTMLElement>('#ytStatusBadge');
    const titleEl = this.root.querySelector<HTMLElement>('#ytTitle');
    const channelEl = this.root.querySelector<HTMLElement>('#ytChannel');
    const curEl = this.root.querySelector<HTMLElement>('#ytCurTime');
    const durEl = this.root.querySelector<HTMLElement>('#ytDurTime');
    const fillEl = this.root.querySelector<HTMLElement>('#ytProgressFill');
    const playIconEl = this.root.querySelector<HTMLElement>('#ytPlayPauseIcon');
    const playLabelEl = this.root.querySelector<HTMLElement>('#ytPlayPauseLabel');
    const muteBtn = this.root.querySelector<HTMLElement>('#ytMuteBtn');
    const fullBtn = this.root.querySelector<HTMLElement>('#ytFullBtn');
    const theaterBtn = this.root.querySelector<HTMLElement>('#ytTheaterBtn');
    const captionsBtn = this.root.querySelector<HTMLElement>('#ytCaptionsBtn');
    const volSlider = this.root.querySelector<HTMLInputElement>('#ytVolSlider');
    const volValue = this.root.querySelector<HTMLElement>('#ytVolValue');
    const watchHereBtn = this.root.querySelector<HTMLButtonElement>('#ytWatchHereBtn');
    const shareBtn = this.root.querySelector<HTMLButtonElement>('#ytShareBtn');

    const activeVideoId = extractYouTubeVideoId(yt.videoId, yt.url);
    const canUseVideo = Boolean(activeVideoId);
    if (watchHereBtn) {
      watchHereBtn.disabled = !canUseVideo;
      watchHereBtn.title = canUseVideo
        ? 'Abrir en Comet o en el navegador del dispositivo en el minuto actual'
        : 'No hay un video activo en el PC';
    }
    if (shareBtn) {
      shareBtn.disabled = !canUseVideo;
      shareBtn.title = canUseVideo
        ? 'Compartir este video con su minuto actual'
        : 'No hay un video activo para compartir';
    }

    if (thumbEl) {
      const currentThumb = thumbEl.dataset.src || '';
      if (yt.thumbnail && currentThumb !== yt.thumbnail) {
        thumbEl.dataset.src = yt.thumbnail;
        thumbEl.innerHTML = `<img src="${escapeHtml(yt.thumbnail)}" alt="Miniatura" />`;
      } else if (!yt.thumbnail && currentThumb) {
        thumbEl.dataset.src = '';
        thumbEl.innerHTML = `<div class="np-thumb-fallback">${ICONS.youtube}</div>`;
      }
    }

    if (statusEl) {
      if (!yt.connected) {
        statusEl.textContent = 'Sin extensión (modo teclas sistema)';
        statusEl.className = 'np-status warn';
      } else if (yt.playing) {
        statusEl.textContent = 'Reproduciendo';
        statusEl.className = 'np-status live';
      } else if (yt.tabOpen) {
        statusEl.textContent = 'En pausa';
        statusEl.className = 'np-status paused';
      } else {
        statusEl.textContent = 'Sin pestañas de YouTube';
        statusEl.className = 'np-status';
      }
    }

    if (titleEl) titleEl.textContent = yt.title || 'Sin reproducción activa';
    if (channelEl) channelEl.textContent = yt.channel || 'YouTube';
    if (curEl) curEl.textContent = formatTime(yt.currentTime);
    if (durEl) durEl.textContent = formatTime(yt.duration);
    if (fillEl) {
      const pct = yt.duration > 0 ? Math.min(100, (yt.currentTime / yt.duration) * 100) : 0;
      fillEl.style.width = `${pct}%`;
    }

    if (playIconEl && playLabelEl) {
      playIconEl.innerHTML = yt.playing ? ICONS.pause : ICONS.play;
      playLabelEl.textContent = yt.playing ? 'Pausar' : 'Reproducir';
    }

    muteBtn?.classList.toggle('is-active', yt.muted);
    fullBtn?.classList.toggle('is-active', yt.isFullscreen);
    theaterBtn?.classList.toggle('is-active', yt.isTheater);
    captionsBtn?.classList.toggle('is-active', yt.captionsEnabled);

    if (!this.isDraggingVolume && volSlider && volValue) {
      volSlider.value = String(yt.volume);
      volValue.textContent = yt.muted ? 'MUTE' : `${yt.volume}%`;
    }

    if (!this.searching) {
      this.renderResults(store, yt.searchResults || [], false);
    }
    this.renderQueue(store, yt.queue || []);
  }

  private syncPanelTabs(): void {
    const searchBtn = this.root?.querySelector<HTMLButtonElement>('#ytTabSearchBtn');
    const queueBtn = this.root?.querySelector<HTMLButtonElement>('#ytTabQueueBtn');
    const searchPane = this.root?.querySelector<HTMLElement>('#ytSearchPane');
    const queuePane = this.root?.querySelector<HTMLElement>('#ytQueuePane');
    const isQueue = this.activePanelTab === 'queue';
    searchBtn?.classList.toggle('active', !isQueue);
    queueBtn?.classList.toggle('active', isQueue);
    if (searchPane) searchPane.style.display = isQueue ? 'none' : '';
    if (queuePane) queuePane.style.display = isQueue ? '' : 'none';
  }

  private renderWindowCarousel(store: AppStore): void {
    const carousel = this.root?.querySelector<HTMLElement>('#ytWindowCarousel');
    const track = this.root?.querySelector<HTMLElement>('#ytWindowTrack');
    const counter = this.root?.querySelector<HTMLElement>('#ytWindowCounter');
    const prevBtn = this.root?.querySelector<HTMLButtonElement>('#ytWindowPrev');
    const nextBtn = this.root?.querySelector<HTMLButtonElement>('#ytWindowNext');
    if (!carousel || !track) return;

    const yt = store.getYouTubeState();
    const tabs = yt.tabs || [];
    const closeChip = this.root?.querySelector<HTMLButtonElement>('#ytCloseTabBtn');
    if (closeChip) {
      closeChip.style.display = yt.connected && yt.tabOpen ? 'inline-flex' : 'none';
    }

    if (tabs.length <= 1) {
      carousel.style.display = 'none';
      carousel.classList.remove('is-switching');
      if (track.dataset.sig !== 'hidden') {
        track.dataset.sig = 'hidden';
        track.innerHTML = '';
      }
      if (counter) counter.textContent = '';
      if (prevBtn) prevBtn.disabled = true;
      if (nextBtn) nextBtn.disabled = true;
      this.lastActiveTabId = null;
      return;
    }

    carousel.style.display = 'flex';

    const signature =
      `${yt.activeTabId}|` +
      tabs
        .map((t) => `${t.tabId}:${t.title}:${t.active ? 1 : 0}:${t.audible ? 1 : 0}`)
        .join('|');

    let rendered = false;
    if (track.dataset.sig !== signature) {
      track.dataset.sig = signature;
      rendered = true;
      track.innerHTML = tabs
        .map((tab, index) => {
          const selected = tab.tabId === yt.activeTabId;
          return `
            <div class="yt-window-card-wrap">
              <button
                type="button"
                class="yt-window-card${selected ? ' active' : ''}"
                data-yt-tab="${tab.tabId}"
                role="tab"
                aria-selected="${selected ? 'true' : 'false'}"
                aria-pressed="${selected ? 'true' : 'false'}"
                title="${escapeHtml(tab.title)}"
              >
                <span class="yt-window-top">
                  <span class="yt-window-index">Ventana ${index + 1}</span>
                  ${tab.audible ? `<span class="yt-window-audio" aria-label="Con audio">${ICONS.volumeUp}</span>` : ''}
                  ${tab.active ? '<span class="yt-window-dot" aria-label="Pestaña en foco"></span>' : ''}
                </span>
                <span class="yt-window-title">${escapeHtml(tab.title)}</span>
              </button>
              <button
                type="button"
                class="yt-window-close"
                data-yt-close-tab="${tab.tabId}"
                aria-label="Cerrar ${escapeHtml(tab.title)}"
                title="Cerrar pestaña"
              >${ICONS.close}</button>
            </div>
          `;
        })
        .join('');
    }

    const activeIndex = tabs.findIndex((tab) => tab.tabId === yt.activeTabId);
    const safeIndex = activeIndex >= 0 ? activeIndex : 0;
    if (counter) counter.textContent = `${safeIndex + 1} / ${tabs.length}`;
    if (prevBtn) prevBtn.disabled = false;
    if (nextBtn) nextBtn.disabled = false;

    if (rendered || this.lastActiveTabId !== yt.activeTabId) {
      this.lastActiveTabId = yt.activeTabId ?? null;
      this.centerActiveWindowCard();
    }
  }

  private centerActiveWindowCard(): void {
    requestAnimationFrame(() => {
      const track = this.root?.querySelector<HTMLElement>('#ytWindowTrack');
      const card = track?.querySelector<HTMLElement>('.yt-window-card.active');
      if (!track || !card) return;
      const trackRect = track.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const targetLeft =
        track.scrollLeft + (cardRect.left - trackRect.left) - (trackRect.width - cardRect.width) / 2;
      const left = Math.max(0, targetLeft);
      if (typeof track.scrollTo === 'function') {
        track.scrollTo({ left, behavior: 'smooth' });
      } else {
        track.scrollLeft = left;
      }
    });
  }

  private stepTab(store: AppStore, delta: number): void {
    const yt = store.getYouTubeState();
    const tabs = yt.tabs || [];
    const closeChip = this.root?.querySelector<HTMLButtonElement>('#ytCloseTabBtn');
    if (closeChip) {
      closeChip.style.display = yt.connected && yt.tabOpen ? 'inline-flex' : 'none';
    }
    if (tabs.length < 2 || this.switchingTab) return;
    const currentIndex = tabs.findIndex((tab) => tab.tabId === yt.activeTabId);
    const baseIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = (baseIndex + delta + tabs.length) % tabs.length;
    const target = tabs[nextIndex];
    if (!target || target.tabId === yt.activeTabId) return;
    void this.switchToTab(store, target.tabId);
  }

  private async switchToTab(store: AppStore, tabId: number): Promise<void> {
    if (this.switchingTab) return;
    if (tabId === store.getYouTubeState().activeTabId) return;
    this.switchingTab = true;
    const carousel = this.root?.querySelector<HTMLElement>('#ytWindowCarousel');
    carousel?.classList.add('is-switching');
    try {
      await store.triggerAction('youtube', 'switch_tab', { tabId });
    } finally {
      this.switchingTab = false;
      carousel?.classList.remove('is-switching');
      this.update(store);
    }
  }

  private openHere(store: AppStore): void {
    const yt = store.getYouTubeState();
    const videoId = extractYouTubeVideoId(yt.videoId, yt.url);
    if (!videoId) {
      store.showToast('No hay un video activo en el PC', true);
      return;
    }

    const startSec = normalizeStartSeconds(yt.currentTime);
    const url = buildYouTubeOpenUrl(videoId, startSec, yt.url);
    if (!this.openExternal(url)) {
      store.showToast('No se pudo abrir el navegador del dispositivo', true);
      return;
    }
    store.showToast(
      startSec > 0 ? `Abriendo en Comet desde ${formatTime(startSec)}...` : 'Abriendo video en Comet...'
    );
  }

  private openExternal(url: string): boolean {
    const native = getNativeBridge();
    if (native?.openExternalUrl) {
      try {
        if (native.openExternalUrl(url)) return true;
      } catch {
        // fall through to window.open
      }
    }
    try {
      window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    } catch {
      return false;
    }
  }

  private async shareCurrentVideo(store: AppStore): Promise<void> {
    const yt = store.getYouTubeState();
    const videoId = extractYouTubeVideoId(yt.videoId, yt.url);
    if (!videoId) {
      store.showToast('No hay un video activo para compartir', true);
      return;
    }

    const startSec = normalizeStartSeconds(yt.currentTime);
    const rawTitle = (yt.title || 'Video de YouTube').trim();
    const title = rawTitle && rawTitle !== 'Sin reproducción activa' ? rawTitle : 'Video de YouTube';
    const url = buildYouTubeShareUrl(videoId, startSec, yt.url);
    const text = `${title}\n${url}`;

    const native = getNativeBridge();
    if (native?.shareText) {
      try {
        if (native.shareText(title, text)) return;
      } catch {
        // fall through to web share/clipboard
      }
    }

    const nav = navigator as Navigator & {
      share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
    };
    if (typeof nav.share === 'function') {
      try {
        await nav.share({ title, text, url });
        return;
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') return;
      }
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        store.showToast('Enlace copiado al portapapeles');
        return;
      }
    } catch {
      // fall through to error toast
    }

    store.showToast('No se pudo compartir el enlace', true);
  }

  private renderResults(store: AppStore, results: YouTubeVideoResult[], loading: boolean): void {
    const container = this.root?.querySelector<HTMLElement>('#ytResults');
    if (!container) return;

    if (loading) {
      container.dataset.sig = '';
      container.innerHTML = `<div class="yt-results-empty">Buscando en YouTube...</div>`;
      return;
    }

    if (results.length === 0) {
      container.dataset.sig = '';
      container.innerHTML = `<div class="yt-results-empty">Busca cualquier video arriba y tócalo para reproducirlo en tu PC</div>`;
      return;
    }

    const signature = results.map((r) => r.videoId).join(',');
    if (container.dataset.sig === signature) return;
    container.dataset.sig = signature;

    container.innerHTML = '';
    for (const item of results) {
      const row = document.createElement('div');
      row.className = 'yt-result-item';
      row.innerHTML = `
        <button type="button" class="yt-res-play-area">
          <div class="res-thumb">
            <img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />
            <span class="res-dur">${escapeHtml(item.duration)}</span>
          </div>
          <div class="res-meta">
            <span class="res-title">${escapeHtml(item.title)}</span>
            <span class="res-channel">${escapeHtml(item.channel)}</span>
          </div>
        </button>
        <button type="button" class="yt-add-queue-btn" title="Agregar a la cola">+ Cola</button>
      `;
      row.querySelector('.yt-res-play-area')?.addEventListener('click', () => {
        store.triggerAction('youtube', 'play_video', {
          videoId: item.videoId,
          url: item.url,
        });
      });
      row.querySelector('.yt-add-queue-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        void store.triggerAction('youtube', 'queue_add', {
          videoId: item.videoId,
          title: item.title,
          channel: item.channel,
          duration: item.duration,
          thumbnail: item.thumbnail,
          url: item.url,
        });
      });
      container.appendChild(row);
    }
  }

  private renderQueue(store: AppStore, queue: YouTubeQueueItem[]): void {
    const countEl = this.root?.querySelector<HTMLElement>('#ytQueueCount');
    if (countEl) countEl.textContent = String(queue.length);
    const nextBtn = this.root?.querySelector<HTMLButtonElement>('#ytQueueNextBtn');
    const clearBtn = this.root?.querySelector<HTMLButtonElement>('#ytQueueClearBtn');
    if (nextBtn) nextBtn.disabled = queue.length === 0;
    if (clearBtn) clearBtn.disabled = queue.length === 0;

    const container = this.root?.querySelector<HTMLElement>('#ytQueueList');
    if (!container) return;

    const sig = queue.map((q) => q.id).join(',');
    if (sig === this.lastQueueSig) return;
    this.lastQueueSig = sig;

    if (queue.length === 0) {
      container.innerHTML = `<div class="yt-results-empty">La cola está vacía. Busca videos y pulsa <strong>+ Cola</strong> para agregarlos.</div>`;
      return;
    }

    container.innerHTML = '';
    queue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'yt-result-item yt-queue-item';
      row.innerHTML = `
        <button type="button" class="yt-res-play-area" title="Reproducir ahora">
          <div class="res-thumb">
            <img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />
            <span class="res-dur">${escapeHtml(item.duration)}</span>
          </div>
          <div class="res-meta">
            <span class="res-title">${escapeHtml(item.title)}</span>
            <span class="res-channel">${escapeHtml(item.channel)}</span>
          </div>
        </button>
        <div class="yt-q-actions">
          <button type="button" class="yt-q-btn" data-q-move="up" ${idx === 0 ? 'disabled' : ''} title="Subir">↑</button>
          <button type="button" class="yt-q-btn" data-q-move="down" ${idx === queue.length - 1 ? 'disabled' : ''} title="Bajar">↓</button>
          <button type="button" class="yt-q-btn danger" data-q-del="1" title="Quitar">×</button>
        </div>
      `;
      row.querySelector('.yt-res-play-area')?.addEventListener('click', () => {
        void store.triggerAction('youtube', 'queue_play_now', { id: item.id });
      });
      row.querySelector('[data-q-move="up"]')?.addEventListener('click', () => {
        void store.triggerAction('youtube', 'queue_move', { id: item.id, direction: 'up' });
      });
      row.querySelector('[data-q-move="down"]')?.addEventListener('click', () => {
        void store.triggerAction('youtube', 'queue_move', { id: item.id, direction: 'down' });
      });
      row.querySelector('[data-q-del]')?.addEventListener('click', () => {
        void store.triggerAction('youtube', 'queue_remove', { id: item.id });
      });
      container.appendChild(row);
    });
  }
}
