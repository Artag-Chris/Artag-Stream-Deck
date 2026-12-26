import type { RecompGame } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ModsModalController } from '../../components/ModsModal';
import { ICONS } from '../../icons';
import '../../styles/steam.css';
import '../../styles/recomp.css';

type RecompTab = 'installed' | 'catalog';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class RecompViewController {
  private root: HTMLElement | null = null;
  private activeTab: RecompTab = 'installed';
  private filterQuery = '';
  private lastGridSig = '';
  private readonly modsModal = new ModsModalController();

  mount(container: HTMLElement, store: AppStore): void {
    this.modsModal.close();
    this.activeTab = 'installed';
    this.filterQuery = '';
    this.lastGridSig = '';

    container.innerHTML = `
      <div class="steam-view">
        <div class="yt-subbar">
          <button class="back-btn" id="rcBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>
          <div class="yt-brand">
            <span class="recomp-logo">${ICONS.recomp}</span>
            <span>RecompLauncher</span>
            <span class="np-status" id="rcStatusPill">Verificando...</span>
            <span class="profile-chip" id="rcProfileChip">
              <span class="btn-svg">${ICONS.user}</span>
              <span id="rcProfileName">Invitado</span>
            </span>
          </div>
          <div class="yt-subbar-actions">
            <button class="chip-btn" id="rcStreamHereBtn" title="Abrir Moonlight para jugar en este dispositivo">
              <span>📱 Jugar aquí</span>
            </button>
            <button class="chip-btn" id="rcRefreshBtn">
              <span class="btn-svg">${ICONS.refresh}</span>
              <span>Refrescar</span>
            </button>
            <button class="chip-btn" id="rcFocusBtn">
              <span class="btn-svg">${ICONS.focus}</span>
              <span>Enfocar PC</span>
            </button>
          </div>
        </div>

        <div class="steam-body">
          <section class="steam-left">
            <div class="steam-running-banner" id="rcRunningBanner" style="display:none;">
              <div class="srb-info">
                <span class="srb-dot"></span>
                <div>
                  <div class="srb-label">Jugando ahora</div>
                  <div class="srb-name" id="rcRunningName">-</div>
                </div>
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <button class="chip-btn" id="rcBannerStreamBtn" style="background:rgba(16,185,129,0.22);border-color:#10b981;">
                  <span>📱 Stream aquí</span>
                </button>
                <button class="srb-close-btn" id="rcCloseActiveBtn">
                  <span class="btn-svg">${ICONS.stop}</span>
                  <span>Cerrar Juego</span>
                </button>
              </div>
            </div>

            <div class="steam-library-panel">
              <div class="steam-tabs-row">
                <button class="st-tab active" data-rc-tab="installed" id="rcTabInstalled">Instalados (0)</button>
                <button class="st-tab" data-rc-tab="catalog" id="rcTabCatalog">Catálogo (0)</button>
              </div>
              <div class="steam-filter-bar">
                <input
                  type="text"
                  id="rcFilterInput"
                  placeholder="Buscar juego o consola (N64, GC, Switch, PS2)..."
                  autocomplete="off"
                />
                <span class="steam-count" id="rcGameCount">0 juegos</span>
              </div>
              <div class="steam-games-grid" id="rcGamesGrid"></div>
            </div>
          </section>

          <section class="steam-right">
            <div class="recomp-deck-grid">
              <button class="deck-key" data-action="focus" style="--key-accent:#a855f7">
                <span class="key-icon">${ICONS.recomp}</span>
                <span class="key-label">Enfocar Launcher</span>
              </button>
              <button class="deck-key" data-action="refresh_library" style="--key-accent:#6366f1">
                <span class="key-icon">${ICONS.refresh}</span>
                <span class="key-label">Refrescar</span>
              </button>
              <button class="deck-key" data-action="open_games_folder" style="--key-accent:#0ea5e9">
                <span class="key-icon">${ICONS.folder}</span>
                <span class="key-label">Carpeta Juegos</span>
              </button>
              <button class="deck-key" data-action="open_saves" style="--key-accent:#10b981">
                <span class="key-icon">${ICONS.downloads}</span>
                <span class="key-label">Partidas (Saves)</span>
              </button>
              <button class="deck-key" id="rcDeckCloseGameBtn" data-action="close_game" style="--key-accent:#ef4444">
                <span class="key-icon">${ICONS.stop}</span>
                <span class="key-label">Cerrar Juego</span>
              </button>
              <button class="deck-key" id="rcShutdownBtn" style="--key-accent:#f97316">
                <span class="key-icon">${ICONS.power}</span>
                <span class="key-label">Cerrar Launcher</span>
              </button>
            </div>
          </section>
        </div>
      </div>
    `;

    this.root = container;

    container.querySelector('#rcBackBtn')?.addEventListener('click', () => {
      this.modsModal.close();
      store.goHome();
    });
    container.querySelector('#rcFocusBtn')?.addEventListener('click', () => {
      store.triggerAction('recomp', 'focus');
    });
    container.querySelector('#rcRefreshBtn')?.addEventListener('click', () => {
      store.triggerAction('recomp', 'refresh_library');
    });
    container.querySelector('#rcStreamHereBtn')?.addEventListener('click', () => {
      store.openMoonlightStream();
    });
    container.querySelector('#rcBannerStreamBtn')?.addEventListener('click', () => {
      store.openMoonlightStream();
    });
    container.querySelector('#rcCloseActiveBtn')?.addEventListener('click', () => {
      const running = store.getRecompState().runningGames[0];
      if (!running) return;
      store.triggerAction('recomp', 'close_game', { id: running.id });
    });
    container.querySelector('#rcShutdownBtn')?.addEventListener('click', () => {
      if (confirm('¿Cerrar RecompLauncher en tu PC?')) {
        store.triggerAction('recomp', 'shutdown_launcher');
      }
    });

    container.querySelectorAll<HTMLButtonElement>('[data-rc-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        this.activeTab = (tabBtn.dataset.rcTab as RecompTab) || 'installed';
        this.lastGridSig = '';
        this.update(store);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action!;
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 160);
        store.triggerAction('recomp', action);
      });
    });

    const filterInput = container.querySelector<HTMLInputElement>('#rcFilterInput');
    filterInput?.addEventListener('input', () => {
      this.filterQuery = filterInput.value.trim().toLowerCase();
      this.lastGridSig = '';
      this.update(store);
    });

    this.update(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    if (store.getState().activeView === 'recomp') {
      this.modsModal.update(store);
    } else if (this.modsModal.isOpen()) {
      this.modsModal.close();
    }
    const rc = store.getRecompState();

    const statusPill = this.root.querySelector<HTMLElement>('#rcStatusPill');
    const profileName = this.root.querySelector<HTMLElement>('#rcProfileName');
    const runningBanner = this.root.querySelector<HTMLElement>('#rcRunningBanner');
    const runningName = this.root.querySelector<HTMLElement>('#rcRunningName');
    const deckCloseBtn = this.root.querySelector<HTMLElement>('#rcDeckCloseGameBtn');
    const tabInstalled = this.root.querySelector<HTMLElement>('#rcTabInstalled');
    const tabCatalog = this.root.querySelector<HTMLElement>('#rcTabCatalog');
    const gameCount = this.root.querySelector<HTMLElement>('#rcGameCount');
    const grid = this.root.querySelector<HTMLElement>('#rcGamesGrid');

    if (profileName) {
      profileName.textContent = rc.profile?.loggedIn ? `@${rc.profile.username}` : 'Invitado';
    }

    if (statusPill) {
      if (rc.runningGames.length > 0) {
        statusPill.textContent = `Jugando (${rc.runningGames.length})`;
        statusPill.className = 'np-status live';
      } else if (rc.launcherRunning) {
        statusPill.textContent = 'Launcher Activo';
        statusPill.className = 'np-status paused';
      } else {
        statusPill.textContent = 'Launcher Cerrado';
        statusPill.className = 'np-status warn';
      }
    }

    const activeGame = rc.runningGames[0];
    if (runningBanner && runningName) {
      if (activeGame) {
        runningBanner.style.display = 'flex';
        runningName.textContent = activeGame.name;
      } else {
        runningBanner.style.display = 'none';
      }
    }

    deckCloseBtn?.classList.toggle('is-active', Boolean(activeGame));

    if (tabInstalled) {
      tabInstalled.textContent = `Instalados (${rc.installedGames.length})`;
      tabInstalled.classList.toggle('active', this.activeTab === 'installed');
    }
    if (tabCatalog) {
      tabCatalog.textContent = `Catálogo (${rc.catalogGames.length})`;
      tabCatalog.classList.toggle('active', this.activeTab === 'catalog');
    }

    const sourceList: RecompGame[] =
      this.activeTab === 'installed' ? rc.installedGames : rc.catalogGames;

    const filtered = this.filterQuery
      ? sourceList.filter(
          (g) =>
            g.name.toLowerCase().includes(this.filterQuery) ||
            g.gameTitle.toLowerCase().includes(this.filterQuery) ||
            g.origin.toLowerCase().includes(this.filterQuery)
        )
      : sourceList;

    if (gameCount) {
      gameCount.textContent = `${filtered.length} ${filtered.length === 1 ? 'juego' : 'juegos'}`;
    }

    if (!grid) return;

    const sig = `${this.activeTab}|${filtered.map((g) => `${g.id}:${g.isRunning ? 1 : 0}`).join('|')}`;
    if (sig === this.lastGridSig) return;
    this.lastGridSig = sig;

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="yt-results-empty">No hay juegos en esta vista</div>`;
      return;
    }

    grid.innerHTML = '';
    for (const game of filtered) {
      const card = document.createElement('div');
      card.className =
        'steam-game-card' +
        (game.isRunning ? ' running' : '') +
        (!game.installed ? ' not-installed' : '');

      const coverHtml = game.coverImage
        ? `<img src="${escapeHtml(game.coverImage)}" alt="${escapeHtml(game.name)}" loading="lazy" />`
        : `<div class="np-thumb-fallback">${ICONS.recomp}</div>`;

      const leftTag = game.isRunning
        ? '<span class="sg-live-tag">EN EJECUCIÓN</span>'
        : `<span class="sg-origin-tag">${escapeHtml(game.origin || 'PC')}</span>`;

      const rightTag = game.version ? `v${game.version}` : game.installed ? 'Instalado' : 'Catálogo';

      const buttonsHtml = game.isRunning
        ? `<button class="sg-btn stop" data-close="${escapeHtml(game.id)}">Cerrar</button>`
        : game.installed
          ? `<button class="sg-btn mods" data-mods="${escapeHtml(game.id)}">Mods</button><button class="sg-btn play" data-play="${escapeHtml(game.id)}">Jugar</button>`
          : `<button class="sg-btn mods" data-mods="${escapeHtml(game.id)}">Mods</button><button class="sg-btn download" data-catalog="${escapeHtml(game.id)}">Descargar</button>`;

      card.innerHTML = `
        <div class="sg-cover">
          ${coverHtml}
          ${leftTag}
          <span class="sg-size">${escapeHtml(rightTag)}</span>
        </div>
        <div class="sg-footer">
          <div class="sg-title">${escapeHtml(game.name)}</div>
          <div class="sg-actions">${buttonsHtml}</div>
        </div>
      `;

      card.querySelector<HTMLButtonElement>('[data-play]')?.addEventListener('click', () => {
        store.triggerAction('recomp', 'launch_game', { id: game.id });
      });
      card.querySelector<HTMLButtonElement>('[data-close]')?.addEventListener('click', () => {
        store.triggerAction('recomp', 'close_game', { id: game.id });
      });
      card.querySelector<HTMLButtonElement>('[data-mods]')?.addEventListener('click', () => {
        this.openModsModal(store, game);
      });
      card.querySelector<HTMLButtonElement>('[data-catalog]')?.addEventListener('click', () => {
        store.triggerAction('recomp', 'open_catalog_game', { id: game.id, name: game.name });
      });

      grid.appendChild(card);
    }
  }

  private openModsModal(store: AppStore, game: RecompGame): void {
    this.modsModal.open(store, {
      moduleId: 'recomp',
      gameKey: `recomp:${game.id}`,
      gameName: game.gameTitle || game.name,
      gameId: game.id,
      defaultTargetMode: 'mods',
      canInstall: Boolean(game.installed),
    });
  }
}
