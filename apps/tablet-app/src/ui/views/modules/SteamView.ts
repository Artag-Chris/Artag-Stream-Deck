import type { SteamFriend, SteamGame } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ModsModalController } from '../../components/ModsModal';
import { ICONS } from '../../icons';
import '../../styles/agents.css';
import '../../styles/steam.css';

type LibraryTab = 'all' | 'installed' | 'download';
type SteamSubView = 'main' | 'friends';
type FriendsFilter = 'online' | 'all' | 'offline';

const QUICK_FRIEND_MSGS = [
  '¿Jugamos?',
  'Ya entro en 2 min',
  'Dame 5 min',
  '¿Qué estás jugando?',
];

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
  private subView: SteamSubView = 'main';
  private filterQuery = '';
  private activeTab: LibraryTab = 'all';
  private friendsFilter: FriendsFilter = 'all';
  private friendsQuery = '';
  private selectedFriendId: string | null = null;
  private lastGridSig = '';
  private lastAccountsSig = '';
  private lastFriendsSig = '';
  private lastFrCarouselSig = '';
  private readonly modsModal = new ModsModalController();

  mount(container: HTMLElement, store: AppStore): void {
    this.modsModal.close();
    this.subView = 'main';
    this.lastGridSig = '';
    this.lastAccountsSig = '';
    this.lastFriendsSig = '';
    this.filterQuery = '';
    this.friendsQuery = '';
    this.activeTab = 'all';
    this.friendsFilter = 'all';
    this.selectedFriendId = null;
    this.lastFrCarouselSig = '';

    container.innerHTML = `
      <div class="steam-view">
        <div class="yt-subbar">
          <button class="back-btn" id="stBackBtn">
            <span class="btn-svg">${ICONS.back}</span>
            <span id="stBackLabel">Módulos</span>
          </button>
          <div class="yt-brand">
            <span class="steam-logo">${ICONS.steam}</span>
            <span id="stHeaderTitle">Steam</span>
            <span class="np-status" id="stStatusPill">Verificando...</span>
          </div>
          <div class="yt-subbar-actions">
            <button class="chip-btn" id="stStreamHereBtn" title="Abrir Moonlight para jugar en este dispositivo">
              <span>📱 Jugar aquí</span>
            </button>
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

        <!-- SUBVISTA 1: PRINCIPAL (BIBLIOTECA + DECK) -->
        <div class="steam-body" id="stMainPane">
          <section class="steam-left">
            <div class="steam-running-banner" id="stRunningBanner" style="display:none;">
              <div class="srb-info">
                <span class="srb-dot"></span>
                <div>
                  <div class="srb-label">Jugando ahora</div>
                  <div class="srb-name" id="stRunningName">-</div>
                </div>
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <button class="chip-btn" id="stBannerStreamBtn" style="background:rgba(16,185,129,0.22);border-color:#10b981;">
                  <span>📱 Stream aquí</span>
                </button>
                <button class="srb-close-btn" id="stCloseActiveBtn">
                  <span class="btn-svg">${ICONS.stop}</span>
                  <span>Cerrar Juego</span>
                </button>
              </div>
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
              <button class="deck-key" id="stFriendsSubmenuBtn" style="--key-accent:#8b5cf6">
                <span class="key-icon">${ICONS.friends}</span>
                <span class="key-label" id="stFriendsBtnLabel">Amigos</span>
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

        <!-- SUBVISTA 2: SUBMENÚ AMIGOS STEAM -->
        <div class="st-friends-layout" id="stFriendsPane" style="display:none;">
          <aside class="st-friends-list-panel">
            <div class="ag-filter-tabs">
              <button class="ag-ftab active" data-fr-tab="all" id="frTabAll">Todos (0)</button>
              <button class="ag-ftab" data-fr-tab="online" id="frTabOnline">Online (0)</button>
              <button class="ag-ftab" data-fr-tab="offline" id="frTabOffline">Off</button>
            </div>
            <input
              type="text"
              class="ag-search-input"
              id="frSearchInput"
              placeholder="Buscar amigo..."
              autocomplete="off"
            />
            <div class="st-fr-carousel" id="stFrCarousel">
              <span class="st-fr-carousel-label">Amigos</span>
              <div class="st-fr-carousel-track" id="stFrCarouselTrack"></div>
            </div>
            <div class="st-friends-scroll" id="stFriendsScroll"></div>
          </aside>

          <section class="st-friend-chat-panel">
            <div class="st-friend-head" id="stFriendHead">
              <div class="yt-results-empty">Selecciona un amigo de la lista para escribirle</div>
            </div>

            <div class="st-quick-msgs" id="stQuickMsgs"></div>

            <form class="st-friend-form" id="stFriendMsgForm">
              <textarea
                id="stFriendMsgInput"
                rows="3"
                placeholder="Escribe tu mensaje para enviarlo por Steam Chat en tu PC..."
                required
              ></textarea>
              <div class="st-friend-form-actions">
                <button type="button" class="chip-btn" id="stOpenFriendPcBtn">
                  <span>Abrir Chat PC</span>
                </button>
                <button type="submit" class="ag-send-btn" id="stSendFriendMsgBtn">
                  <span class="btn-svg">${ICONS.send}</span>
                  <span>Enviar Mensaje</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    `;

    this.root = container;

    container.querySelector('#stBackBtn')?.addEventListener('click', () => {
      this.modsModal.close();
      if (this.subView === 'friends') {
        this.subView = 'main';
        this.syncSubView();
      } else {
        store.goHome();
      }
    });

    container.querySelector('#stFocusBtn')?.addEventListener('click', () => {
      store.triggerAction('steam', this.subView === 'friends' ? 'open_friends' : 'focus');
    });

    container.querySelector('#stRefreshBtn')?.addEventListener('click', () => {
      store.triggerAction('steam', this.subView === 'friends' ? 'refresh_friends' : 'refresh_library');
    });
    container.querySelector('#stStreamHereBtn')?.addEventListener('click', () => {
      store.openMoonlightStream();
    });
    container.querySelector('#stBannerStreamBtn')?.addEventListener('click', () => {
      store.openMoonlightStream();
    });

    container.querySelector('#stFriendsSubmenuBtn')?.addEventListener('click', () => {
      this.subView = 'friends';
      this.lastFriendsSig = '';
      this.syncSubView();
      store.triggerAction('steam', 'refresh_friends', undefined, true);
      this.update(store);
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

    // Friends submenu bindings
    container.querySelectorAll<HTMLButtonElement>('[data-fr-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.friendsFilter = (btn.dataset.frTab as FriendsFilter) || 'all';
        this.lastFriendsSig = '';
        this.update(store);
      });
    });

    const frSearch = container.querySelector<HTMLInputElement>('#frSearchInput');
    frSearch?.addEventListener('input', () => {
      this.friendsQuery = frSearch.value.trim().toLowerCase();
      this.lastFriendsSig = '';
      this.update(store);
    });

    const quickMsgsEl = container.querySelector<HTMLElement>('#stQuickMsgs');
    if (quickMsgsEl) {
      for (const text of QUICK_FRIEND_MSGS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-preset-btn';
        btn.textContent = text;
        btn.addEventListener('click', () => {
          if (!this.selectedFriendId) {
            store.showToast('Primero selecciona un amigo de la lista', true);
            return;
          }
          store.triggerAction('steam', 'send_friend_message', {
            steamId64: this.selectedFriendId,
            message: text,
          });
        });
        quickMsgsEl.appendChild(btn);
      }
    }

    container.querySelector('#stOpenFriendPcBtn')?.addEventListener('click', () => {
      if (!this.selectedFriendId) {
        store.showToast('Selecciona primero un amigo', true);
        return;
      }
      store.triggerAction('steam', 'open_friend_chat', { steamId64: this.selectedFriendId });
    });

    const msgForm = container.querySelector<HTMLFormElement>('#stFriendMsgForm');
    const msgInput = container.querySelector<HTMLTextAreaElement>('#stFriendMsgInput');
    msgForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.selectedFriendId) {
        store.showToast('Selecciona un amigo de la lista primero', true);
        return;
      }
      const message = msgInput?.value.trim() || '';
      if (!message) return;
      const res = await store.triggerAction('steam', 'send_friend_message', {
        steamId64: this.selectedFriendId,
        message,
      });
      if (res.ok && msgInput) {
        msgInput.value = '';
      }
    });

    this.syncSubView();
    this.update(store);
  }

  private syncSubView(): void {
    if (!this.root) return;
    const mainPane = this.root.querySelector<HTMLElement>('#stMainPane');
    const friendsPane = this.root.querySelector<HTMLElement>('#stFriendsPane');
    const backLabel = this.root.querySelector<HTMLElement>('#stBackLabel');
    const headerTitle = this.root.querySelector<HTMLElement>('#stHeaderTitle');

    const isFriends = this.subView === 'friends';
    if (mainPane) mainPane.style.display = isFriends ? 'none' : 'grid';
    if (friendsPane) friendsPane.style.display = isFriends ? 'grid' : 'none';
    if (backLabel) backLabel.textContent = isFriends ? 'Steam' : 'Módulos';
    if (headerTitle) headerTitle.textContent = isFriends ? 'Amigos de Steam' : 'Steam';
  }

  update(store: AppStore): void {
    if (!this.root) return;
    if (store.getState().activeView === 'steam') {
      this.modsModal.update(store);
    } else if (this.modsModal.isOpen()) {
      this.modsModal.close();
    }
    const st = store.getSteamState();

    const statusPill = this.root.querySelector<HTMLElement>('#stStatusPill');
    const runningBanner = this.root.querySelector<HTMLElement>('#stRunningBanner');
    const runningName = this.root.querySelector<HTMLElement>('#stRunningName');
    const deckCloseBtn = this.root.querySelector<HTMLElement>('#stDeckCloseGameBtn');
    const friendsBtnLabel = this.root.querySelector<HTMLElement>('#stFriendsBtnLabel');
    const gameCount = this.root.querySelector<HTMLElement>('#stGameCount');
    const grid = this.root.querySelector<HTMLElement>('#stGamesGrid');
    const tabAll = this.root.querySelector<HTMLElement>('#stTabAll');
    const tabInstalled = this.root.querySelector<HTMLElement>('#stTabInstalled');
    const tabDownload = this.root.querySelector<HTMLElement>('#stTabDownload');
    const profilesBar = this.root.querySelector<HTMLElement>('#stProfilesBar');
    const profilePills = this.root.querySelector<HTMLElement>('#stProfilePills');

    const onlineFriendsCount = (st.friends || []).filter((f) => f.status !== 'offline').length;
    if (friendsBtnLabel) {
      friendsBtnLabel.textContent =
        onlineFriendsCount > 0 ? `Amigos (${onlineFriendsCount})` : 'Amigos';
    }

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
                if (
                  !confirm(
                    `¿Cambiar Steam al perfil "${acc.personaName}"? (Steam se reiniciará en esa cuenta)`
                  )
                ) {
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

    if (grid) {
      const sig = `${this.activeTab}|${filtered.map((g) => `${g.appId}:${g.installed ? 1 : 0}:${g.downloading ? `d${g.downloadPercent ?? 0}` : 0}:${g.isRunning ? 1 : 0}`).join('|')}`;
      if (sig !== this.lastGridSig) {
        this.lastGridSig = sig;
        if (filtered.length === 0) {
          grid.innerHTML = `<div class="yt-results-empty">No hay juegos en esta vista</div>`;
        } else {
          grid.innerHTML = '';
          for (const game of filtered) {
            const card = document.createElement('div');
            card.className =
              'steam-game-card' +
              (game.isRunning ? ' running' : '') +
              (!game.installed && !game.downloading ? ' not-installed' : '');

            const badgeHtml = game.isRunning
              ? '<span class="sg-live-tag">EN EJECUCIÓN</span>'
              : game.downloading
                ? `<span class="sg-live-tag" style="background:#0284c7;">⏳ DESCARGANDO ${game.downloadPercent ?? 0}%</span>`
                : !game.installed
                  ? '<span class="sg-cloud-tag">EN BIBLIOTECA</span>'
                  : '';

            const metaText = game.installed
              ? `${game.sizeGb} GB`
              : game.downloading
                ? `${game.sizeGb} GB • ${game.downloadPercent ?? 0}%`
                : formatPlaytime(game.playtimeMin) || 'No instalado';

            const actionBtnHtml = game.isRunning
              ? `<button class="sg-btn stop" data-close="${escapeHtml(game.appId)}">Cerrar</button>`
              : game.downloading
                ? `<button class="sg-btn download" data-open-dl="1" style="background:#0284c7;">⏳ ${game.downloadPercent ?? 0}%</button>`
                : game.installed
                  ? `<button class="sg-btn mods" data-mods="${escapeHtml(game.appId)}">Mods</button><button class="sg-btn play" data-play="${escapeHtml(game.appId)}">Jugar</button>`
                  : `<button class="sg-btn mods" data-mods="${escapeHtml(game.appId)}">Mods</button><button class="sg-btn download" data-install="${escapeHtml(game.appId)}">Descargar</button>`;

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
            card.querySelector<HTMLButtonElement>('[data-mods]')?.addEventListener('click', () => {
              this.openModsModal(store, game);
            });
            card.querySelector<HTMLButtonElement>('[data-close]')?.addEventListener('click', () => {
              store.triggerAction('steam', 'close_game', { appId: game.appId });
            });
            card.querySelector<HTMLButtonElement>('[data-open-dl]')?.addEventListener('click', () => {
              store.triggerAction('steam', 'open_downloads');
            });
            card.querySelector<HTMLButtonElement>('[data-install]')?.addEventListener('click', () => {
              const folders = store.getSteamState().libraryFolders || [];
              if (folders.length > 1) {
                this.openDrivePickerModal(store, game, folders);
              } else {
                store.triggerAction('steam', 'install_game', { appId: game.appId });
              }
            });

            grid.appendChild(card);
          }
        }
      }
    }

    // Update Friends submenu
    this.updateFriendsSubmenu(st.friends || []);
  }

  private openModsModal(store: AppStore, game: SteamGame): void {
    this.modsModal.open(store, {
      moduleId: 'steam',
      gameKey: `steam:${game.appId}`,
      gameName: game.name,
      gameId: game.appId,
      defaultTargetMode: 'auto',
      canInstall: Boolean(game.installed),
    });
  }

  private updateFriendsSubmenu(friends: SteamFriend[]): void {
    if (!this.root) return;

    const tabAll = this.root.querySelector<HTMLElement>('#frTabAll');
    const tabOnline = this.root.querySelector<HTMLElement>('#frTabOnline');
    const tabOffline = this.root.querySelector<HTMLElement>('#frTabOffline');
    const scrollEl = this.root.querySelector<HTMLElement>('#stFriendsScroll');
    const headEl = this.root.querySelector<HTMLElement>('#stFriendHead');

    const onlineList = friends.filter((f) => f.status !== 'offline');
    if (tabAll) {
      tabAll.textContent = `Todos (${friends.length})`;
      tabAll.classList.toggle('active', this.friendsFilter === 'all');
    }
    if (tabOnline) {
      tabOnline.textContent = `Online (${onlineList.length})`;
      tabOnline.classList.toggle('active', this.friendsFilter === 'online');
    }
    if (tabOffline) {
      tabOffline.classList.toggle('active', this.friendsFilter === 'offline');
    }

    let list = friends;
    if (this.friendsFilter === 'online') {
      list = list.filter((f) => f.status !== 'offline');
    } else if (this.friendsFilter === 'offline') {
      list = list.filter((f) => f.status === 'offline');
    }

    if (this.friendsQuery) {
      list = list.filter(
        (f) =>
          f.name.toLowerCase().includes(this.friendsQuery) ||
          f.statusText.toLowerCase().includes(this.friendsQuery)
      );
    }

    if (!this.selectedFriendId && list.length > 0) {
      this.selectedFriendId = list[0].steamId64;
    }

    const selected = friends.find((f) => f.steamId64 === this.selectedFriendId) || null;
    if (headEl) {
      if (selected) {
        headEl.innerHTML = `
          <div class="st-fr-head-row">
            <img class="st-fr-avatar ${selected.status}" src="${escapeHtml(selected.avatar)}" alt="" />
            <div class="st-fr-head-meta">
              <strong>${escapeHtml(selected.name)}</strong>
              <span class="st-fr-status ${selected.status}">${escapeHtml(selected.statusText)}</span>
            </div>
          </div>
        `;
      } else {
        headEl.innerHTML = `<div class="yt-results-empty">Selecciona un amigo para escribirle</div>`;
      }
    }

    // Carrusel horizontal de amigos (visible en móvil vertical)
    const carouselEl = this.root?.querySelector<HTMLElement>('#stFrCarousel');
    const carouselTrack = this.root?.querySelector<HTMLElement>('#stFrCarouselTrack');
    if (carouselTrack) {
      const cSig = `${this.selectedFriendId}|${list.map((f) => `${f.steamId64}:${f.status}`).join('|')}`;
      if (cSig !== this.lastFrCarouselSig) {
        this.lastFrCarouselSig = cSig;
        carouselTrack.innerHTML = '';
        for (const friend of list) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className =
            'st-fr-chip' + (friend.steamId64 === this.selectedFriendId ? ' st-fr-chip-selected' : '');
          btn.dataset.frId = friend.steamId64;
          btn.title = friend.name;
          btn.innerHTML = `
            <img class="st-fr-chip-avatar ${friend.status}" src="${escapeHtml(friend.avatar)}" alt="" loading="lazy" />
            <span class="st-fr-chip-name">${escapeHtml(friend.name)}</span>
            <span class="st-fr-chip-dot ${friend.status}"></span>
          `;
          btn.addEventListener('click', () => {
            this.selectedFriendId = friend.steamId64;
            this.lastFriendsSig = '';
            this.lastFrCarouselSig = '';
            this.updateFriendsSubmenu(friends);
          });
          carouselTrack.appendChild(btn);
        }
      }
      if (carouselEl) {
        carouselEl.classList.toggle('is-empty', list.length === 0);
      }
    }

    if (!scrollEl) return;
    const sig = `${this.friendsFilter}|${this.selectedFriendId}|${list
      .map((f) => `${f.steamId64}:${f.status}`)
      .join('|')}`;
    if (sig === this.lastFriendsSig) return;
    this.lastFriendsSig = sig;

    if (list.length === 0) {
      scrollEl.innerHTML = `<div class="yt-results-empty">No se encontraron amigos (verifica que la lista de amigos de tu perfil de Steam sea pública)</div>`;
      return;
    }

    scrollEl.innerHTML = '';
    for (const friend of list) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className =
        'st-friend-row' + (friend.steamId64 === this.selectedFriendId ? ' selected' : '');
      row.innerHTML = `
        <img class="st-fr-avatar ${friend.status}" src="${escapeHtml(friend.avatar)}" alt="" loading="lazy" />
        <div class="st-fr-meta">
          <strong>${escapeHtml(friend.name)}</strong>
          <span class="st-fr-status ${friend.status}">${escapeHtml(friend.statusText)}</span>
        </div>
        <span class="st-fr-dot ${friend.status}"></span>
      `;
      row.addEventListener('click', () => {
        this.selectedFriendId = friend.steamId64;
        this.lastFriendsSig = '';
        this.updateFriendsSubmenu(friends);
      });
      scrollEl.appendChild(row);
    }
  }

  private openDrivePickerModal(
    store: AppStore,
    game: SteamGame,
    folders: Array<{ index: number; path: string; drive: string; label: string; freeGb: number; totalGb: number }>
  ): void {
    document.getElementById('stDriveModal')?.remove();
    const backdrop = document.createElement('div');
    backdrop.id = 'stDriveModal';
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal ag-prompt-modal">
        <div class="modal-head-row">
          <span class="ag-alert-badge">⬇️ Descargar en Steam</span>
          <button type="button" class="modal-btn" id="stDriveCloseBtn">✕</button>
        </div>
        <h3>${escapeHtml(game.name)}</h3>
        <p style="margin:0;font-size:0.84rem;color:var(--muted);">Elige en qué disco de tu PC quieres instalar este juego:</p>
        <div class="ag-prompt-options" id="stDriveOptions"></div>
      </div>
    `;

    const optsBox = backdrop.querySelector('#stDriveOptions')!;
    for (const f of folders) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'modal-btn ag-prompt-opt-btn ' + (f.index === 0 ? '' : 'primary');
      btn.innerHTML = `💾 ${escapeHtml(f.label)} — <strong>${f.freeGb} GB libres</strong> <span style="opacity:0.75;font-size:0.76rem;display:block;font-weight:400;">${escapeHtml(f.path)}</span>`;
      btn.addEventListener('click', () => {
        backdrop.remove();
        store.triggerAction('steam', 'install_game', {
          appId: game.appId,
          libraryIndex: f.index,
        });
      });
      optsBox.appendChild(btn);
    }

    backdrop.querySelector('#stDriveCloseBtn')?.addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    document.body.appendChild(backdrop);
  }
}
