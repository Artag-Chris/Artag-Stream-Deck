import type { YouTubeVideoResult } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';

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

export class YouTubeViewController {
  private root: HTMLElement | null = null;
  private searching = false;
  private isDraggingVolume = false;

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
          </div>
        </div>

        <div class="yt-body">
          <!-- Columna izquierda: Pestañas + Now Playing + Buscador -->
          <section class="yt-left">
            <div class="yt-tabs-bar" id="ytTabsBar" style="display:none;"></div>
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
              </div>
            </div>

            <div class="yt-search-panel">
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

    // Bind events once
    container.querySelector('#ytBackBtn')?.addEventListener('click', () => store.goHome());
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

    this.update(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const yt = store.getYouTubeState();

    const tabsBar = this.root.querySelector<HTMLElement>('#ytTabsBar');
    if (tabsBar) {
      const tabs = yt.tabs || [];
      if (tabs.length > 1) {
        const sig = `${yt.activeTabId}|` + tabs.map((t) => `${t.tabId}:${t.title}:${t.audible}`).join('|');
        if (tabsBar.dataset.sig !== sig) {
          tabsBar.dataset.sig = sig;
          tabsBar.innerHTML =
            `<span class="yt-tabs-label">📺 ${tabs.length} ventanas:</span>` +
            tabs
              .map(
                (t) =>
                  `<button type="button" class="yt-tab-pill ${t.tabId === yt.activeTabId ? 'active' : ''}" data-yt-tab="${t.tabId}">${t.audible ? '🔊 ' : ''}${escapeHtml(t.title)}</button>`
              )
              .join('');
          tabsBar.querySelectorAll<HTMLButtonElement>('[data-yt-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const tabId = Number(btn.dataset.ytTab);
              if (Number.isFinite(tabId)) {
                store.triggerAction('youtube', 'switch_tab', { tabId });
              }
            });
          });
        }
        tabsBar.style.display = 'flex';
      } else {
        tabsBar.style.display = 'none';
      }
    }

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
        statusEl.textContent = 'Listo';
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
  }

  private renderResults(store: AppStore, results: YouTubeVideoResult[], loading: boolean): void {
    const container = this.root?.querySelector<HTMLElement>('#ytResults');
    if (!container) return;

    if (loading) {
      container.innerHTML = `<div class="yt-results-empty">Buscando en YouTube...</div>`;
      return;
    }

    if (results.length === 0) {
      container.innerHTML = `<div class="yt-results-empty">Busca cualquier video arriba y tócalo para reproducirlo en tu PC</div>`;
      return;
    }

    const signature = results.map((r) => r.videoId).join(',');
    if (container.dataset.sig === signature) return;
    container.dataset.sig = signature;

    container.innerHTML = '';
    for (const item of results) {
      const row = document.createElement('button');
      row.className = 'yt-result-item';
      row.innerHTML = `
        <div class="res-thumb">
          <img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />
          <span class="res-dur">${escapeHtml(item.duration)}</span>
        </div>
        <div class="res-meta">
          <span class="res-title">${escapeHtml(item.title)}</span>
          <span class="res-channel">${escapeHtml(item.channel)}</span>
        </div>
      `;
      row.addEventListener('click', () => {
        store.triggerAction('youtube', 'play_video', {
          videoId: item.videoId,
          url: item.url,
        });
      });
      container.appendChild(row);
    }
  }
}
