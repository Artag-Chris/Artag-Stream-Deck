import type { RecompState, SteamState } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import '../../styles/games.css';

interface SubViewController {
  mount(container: HTMLElement, store: AppStore): void;
  update(store: AppStore): void;
  unmount?(container?: HTMLElement): void;
}

export type GamePlatformId = 'steam' | 'recomp';

interface GamePlatformEntry {
  id: GamePlatformId;
  label: string;
  load: () => Promise<SubViewController>;
}

const GAME_PLATFORMS: GamePlatformEntry[] = [
  {
    id: 'steam',
    label: 'Steam',
    load: async () => new (await import('./SteamView')).SteamViewController(),
  },
  {
    id: 'recomp',
    label: 'Recomp',
    load: async () => new (await import('./RecompView')).RecompViewController(),
  },
];

export class GamesViewController {
  private root: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private store: AppStore | null = null;
  private activePlatform: GamePlatformId = 'steam';
  private mountedPlatform: GamePlatformId | null = null;
  private readonly loaded = new Map<GamePlatformId, SubViewController>();
  private mountToken = 0;

  setPreferredPlatform(platform: GamePlatformId): void {
    this.activePlatform = platform;
    if (this.root && this.store && this.mountedPlatform !== platform) {
      this.syncTabs(this.store);
      void this.mountPlatform(platform);
    }
  }

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.store = store;

    const available = this.getAvailablePlatforms(store);
    if (available.length > 0 && !available.some((p) => p.id === this.activePlatform)) {
      this.activePlatform = available[0].id;
    }

    container.innerHTML = `
      <div class="games-hub">
        <div class="games-hub-bar" id="gamesHubBar">
          <div class="games-hub-tabs" id="gamesHubTabs"></div>
          <button type="button" class="games-hub-macro-btn" id="gamesMacrosBtn" title="Abrir Macros de juego">
            <span>Macros</span>
          </button>
        </div>
        <div class="games-hub-body" id="gamesHubBody"></div>
      </div>
    `;

    this.bodyEl = container.querySelector<HTMLElement>('#gamesHubBody');
    container.querySelector('#gamesMacrosBtn')?.addEventListener('click', () => {
      void store.openModule('macros');
    });

    this.syncTabs(store);
    void this.mountPlatform(this.activePlatform);
  }

  update(store: AppStore): void {
    this.store = store;
    if (!this.root) return;
    this.syncTabs(store);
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
    this.root = null;
  }

  private getAvailablePlatforms(store: AppStore): GamePlatformEntry[] {
    const ids = new Set(store.getOrderedModules().map((m) => m.id));
    const filtered = GAME_PLATFORMS.filter((p) => ids.has(p.id));
    return filtered.length > 0 ? filtered : GAME_PLATFORMS;
  }

  private syncTabs(store: AppStore): void {
    const tabsEl = this.root?.querySelector<HTMLElement>('#gamesHubTabs');
    if (!tabsEl) return;
    const platforms = this.getAvailablePlatforms(store);
    const state = store.getState();

    tabsEl.innerHTML = '';
    for (const p of platforms) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `games-hub-tab${p.id === this.activePlatform ? ' active' : ''}`;

      let dotClass = 'games-hub-dot';
      if (p.id === 'steam') {
        const st = state.moduleStates.steam as SteamState | undefined;
        if (st?.runningGames?.length) dotClass += ' playing';
        else if (st?.steamRunning) dotClass += ' online';
      } else if (p.id === 'recomp') {
        const rc = state.moduleStates.recomp as RecompState | undefined;
        if (rc?.runningGames?.length) dotClass += ' playing';
        else if (rc?.installedGames?.length) dotClass += ' online';
      }

      btn.innerHTML = `<span class="${dotClass}"></span><span>${p.label}</span>`;
      btn.addEventListener('click', () => {
        if (this.activePlatform === p.id) return;
        this.activePlatform = p.id;
        this.syncTabs(store);
        void this.mountPlatform(p.id);
      });
      tabsEl.appendChild(btn);
    }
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
      this.bodyEl.innerHTML = `<div class="obs-empty" style="padding:1rem;">Cargando ${entry.label}...</div>`;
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
