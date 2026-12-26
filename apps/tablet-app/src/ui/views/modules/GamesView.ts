import type { MacrosState, PlayniteState, RecompState, SteamState } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { getModuleIcon, ICONS } from '../../icons';
import '../../styles/games.css';

interface SubViewController {
  mount(container: HTMLElement, store: AppStore): void;
  update(store: AppStore): void;
  unmount?(container?: HTMLElement): void;
}

export type GamePlatformId = 'steam' | 'recomp' | 'playnite';

interface GamePlatformEntry {
  id: GamePlatformId;
  name: string;
  subtitle: string;
  iconClass: string;
  load: () => Promise<SubViewController>;
}

const GAME_PLATFORMS: GamePlatformEntry[] = [
  {
    id: 'steam',
    name: 'Steam',
    subtitle: 'Biblioteca, perfiles, amigos, descargas y mods',
    iconClass: '',
    load: async () => new (await import('./SteamView')).SteamViewController(),
  },
  {
    id: 'recomp',
    name: 'RecompLauncher',
    subtitle: 'Juegos recompilados, catálogo y mods',
    iconClass: 'recomp',
    load: async () => new (await import('./RecompView')).RecompViewController(),
  },
  {
    id: 'playnite',
    name: 'Playnite',
    subtitle: 'Biblioteca unificada (Steam, Epic, GOG, emuladores) y mods',
    iconClass: 'playnite',
    load: async () => new (await import('./PlayniteView')).PlayniteViewController(),
  },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class GamesViewController {
  private root: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private selectorEl: HTMLElement | null = null;
  private barEl: HTMLElement | null = null;
  private store: AppStore | null = null;
  private selectorOpen = true;
  private activePlatform: GamePlatformId | null = null;
  private mountedPlatform: GamePlatformId | null = null;
  private readonly loaded = new Map<GamePlatformId, SubViewController>();
  private mountToken = 0;

  setPreferredPlatform(platform: GamePlatformId): void {
    this.activePlatform = platform;
    this.selectorOpen = false;
    if (this.root && this.store) {
      this.syncMode();
      void this.mountPlatform(platform);
    }
  }

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.store = store;

    if (!this.activePlatform) {
      this.selectorOpen = true;
    }

    container.innerHTML = `
      <div class="games-hub">
        <div class="games-hub-bar" id="gamesHubBar" style="display:none;">
          <button type="button" class="games-switch-btn" id="gamesSwitchBtn">
            <span>Cambiar lanzador</span>
          </button>
          <span class="games-bar-title" id="gamesBarTitle">Juegos</span>
        </div>
        <div class="games-selector" id="gamesSelector">
          <div class="games-sel-head">
            <div>
              <h2>Juegos</h2>
              <p>Elige un lanzador o abre tus macros de modo juego</p>
            </div>
            <button type="button" class="modal-btn" id="gamesBackHomeBtn">${ICONS.back || ''} Inicio</button>
          </div>
          <div class="games-sel-grid" id="gamesSelGrid"></div>
        </div>
        <div class="games-hub-body" id="gamesHubBody" style="display:none;"></div>
      </div>
    `;

    this.barEl = container.querySelector<HTMLElement>('#gamesHubBar');
    this.selectorEl = container.querySelector<HTMLElement>('#gamesSelector');
    this.bodyEl = container.querySelector<HTMLElement>('#gamesHubBody');

    container.querySelector('#gamesSwitchBtn')?.addEventListener('click', () => {
      this.selectorOpen = true;
      this.syncMode();
      this.renderSelector(store);
    });
    container.querySelector('#gamesBackHomeBtn')?.addEventListener('click', () => {
      store.goHome();
    });

    this.syncMode();
    if (this.selectorOpen || !this.activePlatform) {
      this.renderSelector(store);
    } else {
      void this.mountPlatform(this.activePlatform);
    }
  }

  update(store: AppStore): void {
    this.store = store;
    if (!this.root) return;
    if (this.selectorOpen) {
      this.renderSelector(store);
      return;
    }
    if (this.mountedPlatform) {
      this.loaded.get(this.mountedPlatform)?.update(store);
    }
  }

  unmount(): void {
    this.mountToken += 1;
    if (this.mountedPlatform && this.bodyEl) {
      this.loaded.get(this.mountedPlatform)?.unmount?.(this.bodyEl);
    }
    this.mountedPlatform = null;
    this.bodyEl = null;
    this.selectorEl = null;
    this.barEl = null;
    this.root = null;
    this.selectorOpen = true;
    this.activePlatform = null;
  }

  private syncMode(): void {
    const showSel = this.selectorOpen || !this.activePlatform;
    if (this.selectorEl) this.selectorEl.style.display = showSel ? 'flex' : 'none';
    if (this.barEl) this.barEl.style.display = showSel ? 'none' : 'flex';
    if (this.bodyEl) this.bodyEl.style.display = showSel ? 'none' : 'flex';
    const titleEl = this.root?.querySelector<HTMLElement>('#gamesBarTitle');
    if (titleEl && this.activePlatform) {
      const entry = GAME_PLATFORMS.find((p) => p.id === this.activePlatform);
      titleEl.textContent = entry?.name || 'Juegos';
    }
  }

  private getAvailablePlatforms(store: AppStore): GamePlatformEntry[] {
    const ids = new Set(store.getOrderedModules().map((m) => m.id));
    const filtered = GAME_PLATFORMS.filter((p) => ids.has(p.id));
    return filtered.length > 0 ? filtered : GAME_PLATFORMS;
  }

  private renderSelector(store: AppStore): void {
    const gridEl = this.root?.querySelector<HTMLElement>('#gamesSelGrid');
    if (!gridEl) return;
    const platforms = this.getAvailablePlatforms(store);
    const state = store.getState();

    gridEl.innerHTML = '';

    for (const p of platforms) {
      const card = document.createElement('div');
      let statusLabel = 'Listo';
      let statusCls = 'idle';
      let detail = 'Toca Abrir para gestionar este lanzador';
      const stats: string[] = [];

      if (p.id === 'steam') {
        const st = state.moduleStates.steam as SteamState | undefined;
        if (st?.runningGames?.length) {
          statusLabel = 'En juego';
          statusCls = 'running';
          detail = `Ejecutando: ${st.runningGames[0].name}`;
        } else if (st?.steamRunning) {
          statusLabel = 'Activo';
          statusCls = 'running';
          detail = 'Steam abierto en el PC';
        } else {
          statusLabel = 'Cerrado';
        }
        if (st?.games?.length) stats.push(`${st.games.length} juegos`);
      } else if (p.id === 'recomp') {
        const rc = state.moduleStates.recomp as RecompState | undefined;
        if (rc?.runningGames?.length) {
          statusLabel = 'En juego';
          statusCls = 'running';
          detail = `Ejecutando: ${rc.runningGames[0].name}`;
        } else if (rc?.installedGames?.length) {
          statusLabel = 'Listo';
          statusCls = 'running';
          detail = rc.profile?.username ? `Perfil: ${rc.profile.username}` : 'Juegos recompilados listos';
        }
        if (rc?.installedGames?.length) stats.push(`${rc.installedGames.length} instalados`);
      } else if (p.id === 'playnite') {
        const pn = state.moduleStates.playnite as PlayniteState | undefined;
        if (pn?.running) {
          statusLabel = 'Activo';
          statusCls = 'running';
          detail = 'Playnite abierto en el PC';
        } else if (pn?.libraryExported) {
          statusLabel = 'Listo';
          statusCls = 'running';
          detail = `${pn.sources.length} orígenes sincronizados`;
        } else {
          statusLabel = 'Sincronizar';
          detail = 'Abre Playnite una vez para exportar biblioteca';
        }
        if (pn?.games?.length) stats.push(`${pn.games.length} juegos`);
      }

      const isActive = this.activePlatform === p.id;
      card.className = `games-card${isActive ? ' active' : ''}`;
      card.innerHTML = `
        <div class="games-card-top">
          <span class="games-card-icon ${p.iconClass}">${getModuleIcon(p.id)}</span>
          <div class="games-card-info">
            <div class="games-card-title-row">
              <strong>${escapeHtml(p.name)}</strong>
              <span class="np-status ${statusCls}">${escapeHtml(statusLabel)}</span>
            </div>
            <span class="games-card-sub">${escapeHtml(p.subtitle)}</span>
          </div>
        </div>
        <div class="games-card-detail">${escapeHtml(detail)}</div>
        ${stats.length ? `<div class="games-card-stats">${stats.map((s) => `<span class="ag-stat">${escapeHtml(s)}</span>`).join('')}</div>` : ''}
        <div class="games-card-actions">
          <button type="button" class="modal-btn primary" data-game-open="${p.id}">Abrir</button>
        </div>
      `;
      card.querySelector('[data-game-open]')?.addEventListener('click', () => {
        this.activePlatform = p.id;
        this.selectorOpen = false;
        this.syncMode();
        void this.mountPlatform(p.id);
        void store.syncModuleOpen(p.id);
      });
      gridEl.appendChild(card);
    }

    const mc = state.moduleStates.macros as MacrosState | undefined;
    const macroCount = mc?.macros?.length || 0;
    const macroCard = document.createElement('div');
    macroCard.className = 'games-card';
    macroCard.innerHTML = `
      <div class="games-card-top">
        <span class="games-card-icon macros">${getModuleIcon('macros')}</span>
        <div class="games-card-info">
          <div class="games-card-title-row">
            <strong>Macros y Modo Juego</strong>
          </div>
          <span class="games-card-sub">Atajos rápidos, apps y rutinas de juego</span>
        </div>
      </div>
      <div class="games-card-detail">${macroCount ? `${macroCount} ${macroCount === 1 ? 'botón configurado' : 'botones configurados'}` : 'Crea botones personalizados para tu sesión de juego'}</div>
      <div class="games-card-actions">
        <button type="button" class="modal-btn" id="gamesOpenMacrosCardBtn">Abrir Macros</button>
      </div>
    `;
    macroCard.querySelector('#gamesOpenMacrosCardBtn')?.addEventListener('click', () => {
      void store.openModule('macros');
    });
    gridEl.appendChild(macroCard);
  }

  private async mountPlatform(platformId: GamePlatformId): Promise<void> {
    if (!this.bodyEl || !this.store) return;
    const token = ++this.mountToken;

    if (this.mountedPlatform && this.mountedPlatform !== platformId) {
      this.loaded.get(this.mountedPlatform)?.unmount?.(this.bodyEl);
      this.mountedPlatform = null;
    }

    const entry = GAME_PLATFORMS.find((p) => p.id === platformId);
    if (!entry) return;

    let view = this.loaded.get(platformId);
    if (!view) {
      this.bodyEl.innerHTML = `<div class="obs-empty" style="padding:1rem;">Cargando ${entry.name}...</div>`;
      view = await entry.load();
      if (token !== this.mountToken || !this.bodyEl || !this.store) return;
      this.loaded.set(platformId, view);
    }

    this.bodyEl.innerHTML = '';
    view.mount(this.bodyEl, this.store);
    this.mountedPlatform = platformId;
    view.update(this.store);
  }
}
