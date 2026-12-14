import type { SteamGame } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';

type LibraryTab = 'all' | 'installed' | 'download';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatPlaytime(min: number): string {
  if (!min || min <= 0) return '';
  const hrs = Math.round(min / 60);
  return hrs > 0 ? `${hrs} h` : `${min} m`;
}

export class SteamViewController {
  private root: HTMLElement | null = null;
  private filterQuery = '';
  private activeTab: LibraryTab = 'all';
  private lastGridSig = '';
  private lastAccountsSig = '';

  mount(container: HTMLElement, store: AppStore): void {
    this.lastGridSig = '';
    this.lastAccountsSig = '';
    this.filterQuery = '';
    this.activeTab = 'all';

    container.innerHTML = `
      <div class="steam-view">
        <div class="yt-subbar">
          <button class="back-btn" id="stBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span>Módulos</span>
          </button>
          <div class="yt-brand">
            <span class="steam-logo">${ICONS.steam}</span>
            <span>Steam</span>
            <span class="np-status" id="stStatusPill">Verificando...</span>
          </div>
          <div class="yt-subbar-actions">
            <button class="chip-btn" id="stRefreshBtn">
              <span class="btn-svg">${ICONS.refresh}</span>
              <span>Refrescar</span>
            </button>
            <button class="chip-btn" id="stFocusBtn">
              <span class="btn-svg">${ICONS.focus}</span>
              <span>Enfocar PC</span>
            </button>
          </div>
        </div>

        <div class="steam-body">
          <!-- Izquierda: Juego activo + Tabs + Buscador + Biblioteca -->
          <section class="steam-left">
            <div class="steam-running-banner" id="stRunningBanner" style="display:none;">
              <div class="srb-info">
                <span class="srb-dot"></span>
                <div>
                  <div class="srb-label">Jugando ahora</div>
                  <div class="srb-name" id="stRunningName">-</div>
                </div>
              </div>
              <button class="srb-close-btn" id="stCloseActiveBtn">
                <span class="btn-svg">${ICONS.stop}</span>
                <span>Cerrar Juego</span>
              </button>
            </div>

            <div class="steam-profiles-bar" id="stProfilesBar" style="display:none;">
              <span class="st-prof-label">${ICONS.user}<span>Perfil:</span></span>
              <div class="st-prof-pills" id="stProfilePills"></div>
            </div>

            <div class="steam-library-panel">
              <div class="steam-tabs-row">
                <button class="st-tab active" data-tab="all" id="stTabAll">Todos (0)</button>
                <button class="st-tab" data-tab="installed" id="stTabInstalled">Instalados (0)</button>
                <button class="st-tab" data-tab="download" id="stTabDownload">Para Descargar (0)</button>
              </div>
              <div class="steam-filter-bar">
                <input
                  type="text"
                  id="stFilterInput"
                  placeholder="Buscar juego en tu biblioteca..."
                  autocomplete="off"
                />
                <span class="steam-count" id="stGameCount">0 juegos</span>
              </div>
              <div class="steam-games-grid" id="stGamesGrid"></div>
            </div>
          </section>

          <!-- Derecha: Accesos rápidos de Steam -->
          <section class="steam-right">
            <div class="steam-deck-grid">
              <button class="deck-key" id="stOpenLibraryBtn" data-action="open_library" style="--key-accent:#1b9fff">
                <span class="key-icon">${ICONS.library}</span>
                <span class="key-label">Biblioteca</span>
              </button>
              <button class="deck-key" data-action="open_big_picture" style="--key-accent:#6366f1">
                <span class="key-icon">${ICONS.gamepad}</span>
                <span class="key-label">Big Picture</span>
              </button>
              <button class="deck-key" data-action="open_store" style="--key-accent:#0ea5e9">
                <span class="key-icon">${ICONS.store}</span>
                <span class="key-label">Tienda</span>
              </button>
              <button class="deck-key" data-action="open_downloads" style="--key-accent:#10b981">
                <span class="key-icon">${ICONS.downloads}</span>
                <span class="key-label">Descargas</span>
              </button>
              <button class="deck-key" data-action="open_friends" style="--key-accent:#8b5cf6">
                <span class="key-icon">${ICONS.friends}</span>
                <span class="key-label">Amigos</span>
              </button>
              <button class="deck-key" data-action="open_screenshots" style="--key-accent:#14b8a6">
                <span class="key-icon">${ICONS.camera}</span>
                <span class="key-label">Capturas</span>
              </button>
              <button class="deck-key" id="stDeckCloseGameBtn" data-action="close_game" style="--key-accent:#ef4444">
                <span class="key-icon">${ICONS.stop}</span>
                <span class="key-label">Cerrar Juego</span>
              </button>
              <button class="deck-key" id="stShutdownBtn" style="--key-accent:#f97316">
                <span class="key-icon">${ICONS.power}</span>
                <span class="key-label">Cerrar Steam</span>
              </button>
            </div>
          </section>
        </div>
      </div>
    `;

    this.root = container;

    container.querySelector('#stBackBtn')?.addEventListener('click', () => store.goHome());
    container.querySelector('#stFocusBtn')?.addEventListener('click', () => {
      store.triggerAction('steam', 'focus');
    });
    container.querySelector('#stRefreshBtn')?.addEventListener('click', () => {
      store.triggerAction('steam', 'refresh_library');
    });
    container.querySelector('#stCloseActiveBtn')?.addEventListener('click', () => {
      const running = store.getSteamState().runningGames[0];
      if (!running) return;
      store.triggerAction('steam', 'close_game', { appId: running.appId });
    });

    container.querySelector('#stShutdownBtn')?.addEventListener('click', () => {
      if (confirm('¿Cerrar Steam en tu PC?')) {
        store.triggerAction('steam', 'shutdown_steam');
      }
    });

    const filterInput = container.querySelector<HTMLInputElement>('#stFilterInput');

    container.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        this.activeTab = (tabBtn.dataset.tab as LibraryTab) || 'all';
        this.lastGridSig = '';
        this.update(store);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action!;
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 160);

        if (action === 'open_library') {
          this.activeTab = 'all';
          this.filterQuery = '';
          if (filterInput) filterInput.value = '';
          this.lastGridSig = '';
          this.update(store);
        }

        store.triggerAction('steam', action);
      });
    });

    filterInput?.addEventListener('input', () => {
      this.filterQuery = filterInput.value.trim().toLowerCase();
      this.lastGridSig = '';
      this.update(store);
    });

    this.update(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const st = store.getSteamState();

    const statusPill = this.root.querySelector<HTMLElement>('#stStatusPill');
    const runningBanner = this.root.querySelector<HTMLElement>('#stRunningBanner');
    const runningName = this.root.querySelector<HTMLElement>('#stRunningName');
    const deckCloseBtn = this.root.querySelector<HTMLElement>('#stDeckCloseGameBtn');
    const gameCount = this.root.querySelector<HTMLElement>('#stGameCount');
    const grid = this.root.querySelector<HTMLElement>('#stGamesGrid');
    const tabAll = this.root.querySelector<HTMLElement>('#stTabAll');
    const tabInstalled = this.root.querySelector<HTMLElement>('#stTabInstalled');
    const tabDownload = this.root.querySelector<HTMLElement>('#stTabDownload');
    const profilesBar = this.root.querySelector<HTMLElement>('#stProfilesBar');
    const profilePills = this.root.querySelector<HTMLElement>('#stProfilePills');

    if (profilesBar && profilePills) {
      const accounts = st.accounts || [];
      if (accounts.length > 0) {
        profilesBar.style.display = 'flex';
        const accSig = accounts.map((a) => `${a.accountName}:${a.isActive ? 1 : 0}`).join('|');
        if (accSig !== this.lastAccountsSig) {
          this.lastAccountsSig = accSig;
          profilePills.innerHTML = '';
          for (const acc of accounts) {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = 'st-prof-pill' + (acc.isActive ? ' active' : '');
            pill.innerHTML = `<span>${escapeHtml(acc.personaName)}</span><small>@${escapeHtml(acc.accountName)}</small>`;
            pill.addEventListener('click', () => {
              const cur = store.getSteamState();
              if (cur.steamRunning && !acc.isActive) {
                if (!confirm(`¿Cambiar Steam al perfil "${acc.personaName}"? (Steam se reiniciará en esa cuenta)`)) {
                  return;
                }
              }
              store.triggerAction('steam', 'switch_account', { accountName: acc.accountName });
            });
            profilePills.appendChild(pill);
          }
        }
      } else {
        profilesBar.style.display = 'none';
      }
    }

    if (statusPill) {
      if (st.runningGames.length > 0) {
        statusPill.textContent = `Jugando (${st.runningGames.length})`;
        statusPill.className = 'np-status live';
      } else if (st.steamRunning) {
        statusPill.textContent = 'Steam Activo';
        statusPill.className = 'np-status paused';
      } else {
        statusPill.textContent = 'Steam Cerrado';
        statusPill.className = 'np-status warn';
      }
    }

    const activeGame = st.runningGames[0];
    if (runningBanner && runningName) {
      if (activeGame) {
        runningBanner.style.display = 'flex';
        runningName.textContent = activeGame.name;
      } else {
        runningBanner.style.display = 'none';
      }
    }

    deckCloseBtn?.classList.toggle('is-active', Boolean(activeGame));

    const installedCount = st.games.filter((g) => g.installed).length;
    const downloadCount = st.games.filter((g) => !g.installed).length;

    if (tabAll) {
      tabAll.textContent = `Todos (${st.games.length})`;
      tabAll.classList.toggle('active', this.activeTab === 'all');
    }
    if (tabInstalled) {
      tabInstalled.textContent = `Instalados (${installedCount})`;
      tabInstalled.classList.toggle('active', this.activeTab === 'installed');
    }
    if (tabDownload) {
      tabDownload.textContent = `Para Descargar (${downloadCount})`;
      tabDownload.classList.toggle('active', this.activeTab === 'download');
    }

    let filtered: SteamGame[] = st.games;
    if (this.activeTab === 'installed') {
      filtered = filtered.filter((g) => g.installed);
    } else if (this.activeTab === 'download') {
      filtered = filtered.filter((g) => !g.installed);
    }

    if (this.filterQuery) {
      filtered = filtered.filter((g) => g.name.toLowerCase().includes(this.filterQuery));
    }

    if (gameCount) {
      gameCount.textContent = `${filtered.length} ${filtered.length === 1 ? 'juego' : 'juegos'}`;
    }

    if (!grid) return;

    const sig = `${this.activeTab}|${filtered.map((g) => `${g.appId}:${g.installed ? 1 : 0}:${g.isRunning ? 1 : 0}`).join('|')}`;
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

      const badgeHtml = game.isRunning
        ? '<span class="sg-live-tag">EN EJECUCIÓN</span>'
        : !game.installed
          ? '<span class="sg-cloud-tag">EN BIBLIOTECA</span>'
          : '';

      const metaText = game.installed
        ? `${game.sizeGb} GB`
        : formatPlaytime(game.playtimeMin) || 'No instalado';

      const actionBtnHtml = game.isRunning
        ? `<button class="sg-btn stop" data-close="${escapeHtml(game.appId)}">Cerrar</button>`
        : game.installed
          ? `<button class="sg-btn play" data-play="${escapeHtml(game.appId)}">Jugar</button>`
          : `<button class="sg-btn download" data-install="${escapeHtml(game.appId)}">Descargar</button>`;

      card.innerHTML = `
        <div class="sg-cover">
          <img src="${escapeHtml(game.headerImage)}" alt="${escapeHtml(game.name)}" loading="lazy" />
          ${badgeHtml}
          <span class="sg-size">${escapeHtml(metaText)}</span>
        </div>
        <div class="sg-footer">
          <div class="sg-title">${escapeHtml(game.name)}</div>
          <div class="sg-actions">${actionBtnHtml}</div>
        </div>
      `;

      card.querySelector<HTMLButtonElement>('[data-play]')?.addEventListener('click', () => {
        store.triggerAction('steam', 'launch_game', { appId: game.appId });
      });

      card.querySelector<HTMLButtonElement>('[data-close]')?.addEventListener('click', () => {
        store.triggerAction('steam', 'close_game', { appId: game.appId });
      });

      card.querySelector<HTMLButtonElement>('[data-install]')?.addEventListener('click', () => {
        store.triggerAction('steam', 'install_game', { appId: game.appId });
      });

      grid.appendChild(card);
    }
  }
}
