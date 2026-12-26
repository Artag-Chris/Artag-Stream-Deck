import { INITIAL_PLAYNITE_STATE, type PlayniteGame, type PlayniteState } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ModsModalController } from '../../components/ModsModal';
import '../../styles/playnite.css';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPlayniteState(store: AppStore): PlayniteState {
  return (store.getState().moduleStates.playnite as PlayniteState) || INITIAL_PLAYNITE_STATE;
}

export class PlayniteViewController {
  private root: HTMLElement | null = null;
  private sourceFilter = 'all';
  private onlyInstalled = false;
  private query = '';
  private lastSig = '';
  private readonly modsModal = new ModsModalController();

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.lastSig = '';

    container.innerHTML = `
      <div class="pn-view">
        <div class="pn-toolbar">
          <button type="button" class="chip-btn" id="pnDesktopBtn">Desktop</button>
          <button type="button" class="chip-btn" id="pnFullscreenBtn">Fullscreen</button>
          <button type="button" class="chip-btn" id="pnRefreshBtn">Actualizar</button>
          <button type="button" class="chip-btn" id="pnOnlyInstalledBtn">Solo instalados</button>
        </div>
        <input type="text" class="pn-search" id="pnSearchInput" placeholder="Buscar juego en Playnite..." autocomplete="off" />
        <div class="pn-filters" id="pnSourceFilters"></div>
        <div id="pnNoticeBox" style="display:none;"></div>
        <div class="pn-grid" id="pnGamesGrid"></div>
      </div>
    `;

    container.querySelector('#pnDesktopBtn')?.addEventListener('click', () => {
      void store.triggerAction('playnite', 'focus_desktop');
    });
    container.querySelector('#pnFullscreenBtn')?.addEventListener('click', () => {
      void store.triggerAction('playnite', 'focus_fullscreen');
    });
    container.querySelector('#pnRefreshBtn')?.addEventListener('click', () => {
      void store.triggerAction('playnite', 'refresh_library');
    });
    container.querySelector('#pnOnlyInstalledBtn')?.addEventListener('click', (e) => {
      this.onlyInstalled = !this.onlyInstalled;
      (e.currentTarget as HTMLElement).classList.toggle('is-active', this.onlyInstalled);
      this.lastSig = '';
      this.update(store);
    });
    container.querySelector<HTMLInputElement>('#pnSearchInput')?.addEventListener('input', (e) => {
      this.query = (e.currentTarget as HTMLInputElement).value.trim().toLowerCase();
      this.lastSig = '';
      this.update(store);
    });

    this.update(store);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const pn = getPlayniteState(store);
    this.modsModal.update(store);

    const notice = this.root.querySelector<HTMLElement>('#pnNoticeBox');
    if (notice) {
      if (!pn.libraryExported) {
        notice.style.display = 'block';
        notice.innerHTML =
          '<div class="pn-notice">Playnite está detectado. Abre Playnite Desktop una vez (la extensión <strong>ArtagDeckExport</strong> ya fue instalada) y luego toca <strong>Actualizar</strong> para cargar toda tu biblioteca.</div>';
      } else {
        notice.style.display = 'none';
      }
    }

    const filtersEl = this.root.querySelector<HTMLElement>('#pnSourceFilters');
    const sources = ['all', ...(pn.sources || [])];
    const sig = `${this.sourceFilter}|${this.onlyInstalled}|${this.query}|${pn.updatedAt}|${pn.games.length}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    if (filtersEl) {
      filtersEl.innerHTML = sources
        .map(
          (src) =>
            `<button type="button" class="pn-filter-chip${this.sourceFilter === src ? ' active' : ''}" data-pn-src="${escapeHtml(src)}">${src === 'all' ? 'Todas' : escapeHtml(src)}</button>`
        )
        .join('');
      filtersEl.querySelectorAll<HTMLButtonElement>('[data-pn-src]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.sourceFilter = btn.dataset.pnSrc || 'all';
          this.lastSig = '';
          this.update(store);
        });
      });
    }

    const grid = this.root.querySelector<HTMLElement>('#pnGamesGrid');
    if (!grid) return;

    const filtered = (pn.games || []).filter((g) => {
      if (this.onlyInstalled && !g.installed) return false;
      if (this.sourceFilter !== 'all' && g.source !== this.sourceFilter) return false;
      if (this.query && !g.name.toLowerCase().includes(this.query)) return false;
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="obs-empty">${pn.libraryExported ? 'No hay juegos que coincidan con el filtro.' : 'Esperando biblioteca de Playnite...'}</div>`;
      return;
    }

    grid.innerHTML = '';
    for (const game of filtered) {
      const card = document.createElement('div');
      card.className = 'pn-card';
      const hrs = game.playtimeMinutes >= 60 ? `${(game.playtimeMinutes / 60).toFixed(1)} h` : `${game.playtimeMinutes} min`;
      card.innerHTML = `
        <div class="pn-card-title" title="${escapeHtml(game.name)}">${escapeHtml(game.name)}</div>
        <div class="pn-card-meta">${escapeHtml(game.source)} · ${escapeHtml(game.platform)} · ${hrs}</div>
        <div class="pn-card-actions">
          <button type="button" class="sg-btn mods" data-pn-mods="1">Mods</button>
          ${game.installed ? '<button type="button" class="sg-btn play" data-pn-play="1">Jugar</button>' : ''}
        </div>
      `;
      card.querySelector('[data-pn-mods]')?.addEventListener('click', () => {
        this.openModsModal(store, game);
      });
      card.querySelector('[data-pn-play]')?.addEventListener('click', () => {
        void store.triggerAction('playnite', 'launch_game', { id: game.id });
      });
      grid.appendChild(card);
    }
  }

  unmount(): void {
    this.modsModal.close();
    this.root = null;
  }

  private openModsModal(store: AppStore, game: PlayniteGame): void {
    this.modsModal.open(store, {
      moduleId: 'playnite',
      gameKey: `playnite:${game.id}`,
      gameName: game.name,
      gameId: game.id,
      defaultTargetMode: 'auto',
      canInstall: Boolean(game.installed),
    });
  }
}
