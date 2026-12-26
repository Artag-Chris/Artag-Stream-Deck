import type {
  ModInstallJob,
  ModSearchResult,
  ModSearchState,
  ModSource,
  ModTargetMode,
  ModsState,
  PlayniteState,
} from '@artag/contracts';
import '../styles/mods.css';
import type { AppStore } from '../../application/AppStore';

export type ModsModalModuleId = 'steam' | 'recomp' | 'playnite';

export interface ModsModalOpenOptions {
  moduleId: ModsModalModuleId;
  gameKey: string;
  gameName: string;
  gameId: string;
  defaultTargetMode?: ModTargetMode;
  canInstall?: boolean;
}

interface SelectedMod {
  source: ModSource;
  modId: string;
  name: string;
}

function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatCount(value?: number): string {
  if (value == null || !Number.isFinite(value)) return '';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

const JOB_STATUS_LABEL: Record<ModInstallJob['status'], string> = {
  queued: 'En cola',
  resolving: 'Resolviendo',
  downloading: 'Descargando',
  extracting: 'Extrayendo',
  installed: 'Instalado',
  error: 'Error',
};

/**
 * Modal compartido de mods (GameBanana) para Steam y RecompLauncher.
 * Mantiene sus propios inputs y solo rerenderiza las listas cuando cambian,
 * de modo que el campo de búsqueda y el foco no se pierden con los updates.
 */
export class ModsModalController {
  private backdrop: HTMLElement | null = null;
  private store: AppStore | null = null;
  private moduleId: ModsModalModuleId | null = null;
  private gameKey = '';
  private gameName = '';
  private gameId = '';
  private source: ModSource = 'gamebanana';
  private targetMode: ModTargetMode = 'auto';
  private canInstall = true;
  private customSubdir = '';
  private selected = new Map<string, SelectedMod>();
  private resultByKey = new Map<string, ModSearchResult>();
  private currentResults: ModSearchResult[] = [];
  private lastRequestId = '';
  private autoSelectedRequestId = '';
  private lastResultsSig = '';
  private lastStatusSig = '';
  private lastInstallsSig = '';
  private lastInstalledSig = '';
  private lastSelectionSig = '';
  private actionError: string | null = null;
  private opened = false;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  isOpen(): boolean {
    return this.opened;
  }

  getOpenGameKey(): string | null {
    return this.opened ? this.gameKey : null;
  }

  open(store: AppStore, options: ModsModalOpenOptions): void {
    this.close();

    this.store = store;
    this.moduleId = options.moduleId;
    this.gameKey = options.gameKey;
    this.gameName = options.gameName;
    this.gameId = options.gameId;
    this.source = 'gamebanana';
    this.targetMode =
      options.defaultTargetMode ?? (options.moduleId === 'recomp' ? 'mods' : 'auto');
    this.canInstall = options.canInstall !== false;
    this.customSubdir = '';
    this.selected.clear();
    this.resultByKey.clear();
    this.currentResults = [];
    this.lastRequestId = '';
    this.autoSelectedRequestId = '';
    this.lastResultsSig = '';
    this.lastStatusSig = '';
    this.lastInstallsSig = '';
    this.lastInstalledSig = '';
    this.lastSelectionSig = '';
    this.actionError = null;
    this.opened = true;

    this.buildDom();
    this.update(store);
    this.runSearch('');
  }

  close(): void {
    if (this.keydownHandler) {
      document.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    if (this.backdrop) {
      this.backdrop.remove();
      this.backdrop = null;
    }
    this.opened = false;
    this.store = null;
    this.moduleId = null;
    this.selected.clear();
    this.resultByKey.clear();
    this.currentResults = [];
  }

  private buildDom(): void {
    document.getElementById('modsModalBackdrop')?.remove();
    const backdrop = document.createElement('div');
    backdrop.id = 'modsModalBackdrop';
    backdrop.className = 'modal-backdrop mods-backdrop open';
    backdrop.innerHTML = `
      <div class="modal mods-modal" role="dialog" aria-modal="true" aria-label="Mods del juego">
        <div class="mods-head">
          <div class="mods-title-wrap">
            <span class="mods-title-icon">🧩</span>
            <div class="mods-title-text">
              <div class="mods-title">Mods del juego</div>
              <div class="mods-subtitle">
                <span data-mods="gameName"></span>
                <span class="mods-source-chip" data-mods="sourceChip">GameBanana</span>
              </div>
            </div>
          </div>
          <button type="button" class="modal-btn mods-close-btn" data-mods="closeBtn" title="Cerrar" aria-label="Cerrar">✕</button>
        </div>

        <form class="mods-search-row" data-mods="searchForm">
          <input
            type="search"
            data-mods="searchInput"
            placeholder="Buscar mods: randomizer, skins, texturas..."
            autocomplete="off"
            enterkeyhint="search"
          />
          <button type="submit" class="modal-btn primary mods-search-btn" data-mods="searchBtn">🔍 Buscar</button>
        </form>

        <div class="mods-status" data-mods="status"></div>
        ${
          this.canInstall
            ? ''
            : '<div class="mods-preview-banner" style="margin:0.35rem 0;padding:0.45rem 0.65rem;border-radius:10px;background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.38);color:#fde68a;font-size:0.78rem;">Vista previa — instala el juego para poder aplicar mods.</div>'
        }

        <div class="mods-options-row" style="${this.canInstall ? '' : 'display:none;'}">
          <label class="mods-option-label" for="modsSourceSelect">Fuente</label>
          <select class="mods-select mods-source-select" id="modsSourceSelect" data-mods="sourceSelect">
            <option value="gamebanana">GameBanana</option>
            <option value="direct">URL directa</option>
          </select>
          <label class="mods-option-label" for="modsTargetSelect">Instalar en</label>
          <select class="mods-select" id="modsTargetSelect" data-mods="targetSelect">
            <option value="auto">Automático (detectar estructura)</option>
            <option value="mods">Carpeta mods del juego</option>
            <option value="root">Carpeta raíz del juego</option>
            <option value="custom">Subcarpeta personalizada</option>
          </select>
          <input
            type="text"
            class="mods-custom-input"
            data-mods="customInput"
            placeholder="Ej: mods\\MiMod"
            autocomplete="off"
            style="display:none;"
          />
        </div>

        <div class="mods-body" data-mods="body">
          <div class="mods-results-head">
            <span class="mods-section-title" data-mods="resultsCount">Resultados</span>
            <button type="button" class="mods-mini-btn" data-mods="selectAllBtn">Seleccionar todos</button>
          </div>
          <div class="mods-results" data-mods="results"></div>
          <div class="mods-installs" data-mods="installs" style="display:none;"></div>
          <div class="mods-installed-wrap">
            <div class="mods-section-title" data-mods="installedTitle">Instalados</div>
            <div class="mods-installed" data-mods="installed"></div>
          </div>
        </div>

        <div class="mods-foot">
          <span class="mods-sel-count" data-mods="selCount">0 seleccionados</span>
          <div class="mods-foot-actions">
            <button type="button" class="modal-btn mods-folder-btn" data-mods="openFolderBtn" style="display:none;">📂 Carpeta mods</button>
            <button type="button" class="modal-btn primary mods-install-btn" data-mods="installBtn" disabled>${
              this.canInstall ? 'Instalar seleccionados' : 'Juego no instalado'
            }</button>
          </div>
        </div>
      </div>
    `;

    this.backdrop = backdrop;
    document.body.appendChild(backdrop);

    const q = <T extends Element>(sel: string): T | null => this.query<T>(sel);
    const gameNameEl = q<HTMLElement>('[data-mods="gameName"]');
    if (gameNameEl) gameNameEl.textContent = this.gameName;

    const targetSelect = q<HTMLSelectElement>('[data-mods="targetSelect"]');
    if (targetSelect) {
      targetSelect.value = this.targetMode;
      targetSelect.addEventListener('change', () => {
        this.targetMode = targetSelect.value as ModTargetMode;
        const customInput = q<HTMLInputElement>('[data-mods="customInput"]');
        if (customInput) {
          customInput.style.display = this.targetMode === 'custom' ? 'block' : 'none';
          if (this.targetMode === 'custom') customInput.focus();
        }
      });
    }
    const customInput = q<HTMLInputElement>('[data-mods="customInput"]');
    customInput?.addEventListener('input', () => {
      this.customSubdir = customInput.value;
    });

    const openFolderBtn = q<HTMLButtonElement>('[data-mods="openFolderBtn"]');
    if (openFolderBtn) {
      openFolderBtn.style.display = this.moduleId === 'recomp' ? 'inline-flex' : 'none';
      openFolderBtn.addEventListener('click', () => {
        if (!this.store || this.moduleId !== 'recomp' || !this.gameId) return;
        void this.store.triggerAction('recomp', 'open_mods', { id: this.gameId });
      });
    }

    const sourceSelect = q<HTMLSelectElement>('[data-mods="sourceSelect"]');
    if (sourceSelect) {
      sourceSelect.value = this.source;
      sourceSelect.addEventListener('change', () => {
        this.setSource(sourceSelect.value === 'direct' ? 'direct' : 'gamebanana');
      });
    }

    q<HTMLButtonElement>('[data-mods="closeBtn"]')?.addEventListener('click', () => this.close());
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });
    this.keydownHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') this.close();
    };
    document.addEventListener('keydown', this.keydownHandler);

    const searchForm = q<HTMLFormElement>('[data-mods="searchForm"]');
    const searchInput = q<HTMLInputElement>('[data-mods="searchInput"]');
    searchForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.runSearch(searchInput?.value.trim() || '');
    });

    q<HTMLButtonElement>('[data-mods="selectAllBtn"]')?.addEventListener('click', () => {
      if (this.currentResults.length === 0) return;
      const allSelected = this.currentResults.every((r) =>
        this.selected.has(`${r.source}:${r.id}`)
      );
      if (allSelected) {
        for (const r of this.currentResults) this.selected.delete(`${r.source}:${r.id}`);
      } else {
        for (const r of this.currentResults) {
          const key = `${r.source}:${r.id}`;
          if (!this.selected.has(key)) {
            this.selected.set(key, { source: r.source, modId: r.id, name: r.name });
          }
        }
      }
      this.applySelectionToCheckboxes();
      this.updateSelectionUi();
    });

    const resultsEl = q<HTMLElement>('[data-mods="results"]');
    resultsEl?.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement | null;
      if (!target || target.tagName !== 'INPUT') return;
      const key = target.dataset.modKey;
      if (!key) return;
      if (target.checked) {
        const result = this.resultByKey.get(key);
        const source: ModSource =
          result?.source ?? (key.startsWith('direct:') ? 'direct' : 'gamebanana');
        const modId = key.slice(key.indexOf(':') + 1);
        this.selected.set(key, {
          source,
          modId,
          name: result?.name || `Mod ${modId}`,
        });
      } else {
        this.selected.delete(key);
      }
      this.updateSelectionUi();
    });

    q<HTMLButtonElement>('[data-mods="installBtn"]')?.addEventListener('click', () => {
      void this.submitInstall();
    });

    const installedEl = q<HTMLElement>('[data-mods="installed"]');
    installedEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest<HTMLButtonElement>('button[data-uninstall]');
      if (!btn) return;
      const installedId = btn.dataset.uninstall || '';
      if (!installedId) return;
      const name = btn.dataset.uninstallName || 'este mod';
      if (!confirm(`¿Quitar "${name}" de este juego? Se restaurarán los archivos originales si los había.`)) {
        return;
      }
      void this.uninstall(installedId);
    });

    this.applySourceUi();
  }

  private query<T extends Element>(sel: string): T | null {
    return this.backdrop?.querySelector<T>(sel) ?? null;
  }

  private applySourceUi(): void {
    const chip = this.query<HTMLElement>('[data-mods="sourceChip"]');
    if (chip) chip.textContent = this.source === 'direct' ? 'URL directa' : 'GameBanana';
    const sourceSelect = this.query<HTMLSelectElement>('[data-mods="sourceSelect"]');
    if (sourceSelect) sourceSelect.value = this.source;
    const input = this.query<HTMLInputElement>('[data-mods="searchInput"]');
    if (input) {
      input.value = '';
      if (this.source === 'direct') {
        input.type = 'text';
        input.placeholder = 'https://ejemplo.com/mi-mod.zip';
        input.setAttribute('inputmode', 'url');
        input.setAttribute('autocapitalize', 'off');
        input.spellcheck = false;
      } else {
        input.type = 'search';
        input.placeholder = 'Buscar mods: randomizer, skins, texturas...';
        input.removeAttribute('inputmode');
        input.removeAttribute('autocapitalize');
        input.spellcheck = true;
      }
    }
    const searchBtn = this.query<HTMLButtonElement>('[data-mods="searchBtn"]');
    if (searchBtn) {
      searchBtn.textContent = this.source === 'direct' ? '🔗 Comprobar' : '🔍 Buscar';
    }
  }

  private setSource(source: ModSource): void {
    if (source === this.source) return;
    this.source = source;
    this.actionError = null;
    this.selected.clear();
    this.resultByKey.clear();
    this.currentResults = [];
    this.lastRequestId = '';
    this.autoSelectedRequestId = '';
    this.lastResultsSig = '';
    this.lastSelectionSig = '';
    this.lastStatusSig = '';
    this.applySourceUi();
    this.resetResultsUi();
    this.setWaitingStatus();
    this.updateSelectionUi();
    this.query<HTMLInputElement>('[data-mods="searchInput"]')?.focus();
  }

  private resetResultsUi(): void {
    const countEl = this.query<HTMLElement>('[data-mods="resultsCount"]');
    if (countEl) countEl.textContent = 'Resultados';
    const container = this.query<HTMLElement>('[data-mods="results"]');
    if (!container) return;
    container.innerHTML =
      this.source === 'direct'
        ? `<div class="mods-empty-row">Pega la URL directa de un archivo .zip, .rar, .7z... y pulsa Comprobar.</div>`
        : `<div class="mods-empty-row">Pulsa Buscar para consultar mods de este juego en GameBanana.</div>`;
  }

  private setWaitingStatus(): void {
    if (this.actionError) {
      this.setStatus(this.actionError, 'is-error', false);
      return;
    }
    if (this.source === 'direct') {
      this.setStatus(
        'Pega la URL directa de un archivo .zip, .rar, .7z... y pulsa Comprobar.',
        '',
        false
      );
    } else {
      this.setStatus(
        'Pulsa Buscar para consultar mods de este juego en GameBanana.',
        '',
        false
      );
    }
  }

  private getModsState(store: AppStore): ModsState | null {
    if (this.moduleId === 'steam') return store.getSteamState().mods ?? null;
    if (this.moduleId === 'recomp') return store.getRecompState().mods ?? null;
    if (this.moduleId === 'playnite') {
      return (store.getState().moduleStates.playnite as PlayniteState | undefined)?.mods ?? null;
    }
    return null;
  }

  private runSearch(query: string): void {
    if (!this.store || !this.moduleId) return;
    this.actionError = null;
    if (this.source === 'direct' && !query) {
      this.actionError = 'Pega la URL directa de descarga (HTTPS)';
      this.setStatus(this.actionError, 'is-error', false);
      this.query<HTMLInputElement>('[data-mods="searchInput"]')?.focus();
      return;
    }
    this.selected.clear();
    this.lastSelectionSig = '';
    this.lastRequestId = '';
    this.autoSelectedRequestId = '';
    this.lastResultsSig = '';
    if (this.source === 'direct') {
      this.setStatus('Comprobando URL directa...', 'is-searching', true);
    } else {
      this.setStatus(`Buscando mods para ${this.gameName}...`, 'is-searching', true);
    }
    const payload: Record<string, unknown> = {
      gameKey: this.gameKey,
      query,
      source: this.source,
    };
    void this.store
      .triggerAction(this.moduleId, 'search_mods', payload, true)
      .then((res) => {
        if (!res.ok && this.opened) {
          this.actionError =
            res.error ||
            (this.source === 'direct' ? 'URL directa no válida' : 'No se pudo buscar mods');
          this.update(this.store!);
        }
      });
  }

  private async submitInstall(): Promise<void> {
    if (!this.store || !this.moduleId || this.selected.size === 0) return;
    const payload: Record<string, unknown> = {
      gameKey: this.gameKey,
      mods: Array.from(this.selected.values()),
      targetMode: this.targetMode,
    };
    if (this.targetMode === 'custom') {
      const sub = this.customSubdir.trim();
      if (!sub) {
        this.store.showToast('Escribe la subcarpeta personalizada', true);
        this.query<HTMLInputElement>('[data-mods="customInput"]')?.focus();
        return;
      }
      payload.customSubdir = sub;
    }
    const store = this.store;
    const moduleId = this.moduleId;
    const res = await store.triggerAction(moduleId, 'install_mods', payload);
    if (res.ok && this.opened) {
      this.selected.clear();
      this.lastResultsSig = '';
      this.lastSelectionSig = '';
      this.update(store);
    }
  }

  private async uninstall(installedId: string): Promise<void> {
    if (!this.store || !this.moduleId) return;
    const store = this.store;
    const moduleId = this.moduleId;
    await store.triggerAction(moduleId, 'uninstall_mod', {
      gameKey: this.gameKey,
      installedId,
    });
  }

  update(store: AppStore): void {
    if (!this.opened || !this.backdrop || !this.backdrop.isConnected) return;
    if (!this.store) this.store = store;

    const mods = this.getModsState(store);
    if (!mods || mods.gameKey !== this.gameKey) {
      if (this.actionError) {
        this.setStatus(this.actionError, 'is-error', false);
      } else if (this.source === 'direct') {
        this.setStatus(
          'Pega la URL directa de un archivo .zip, .rar, .7z... y pulsa Comprobar.',
          '',
          false
        );
      } else {
        this.setStatus('Cargando mods del juego...', 'is-searching', true);
      }
      return;
    }

    this.renderInstalls(mods.installs || []);
    this.renderInstalled(mods.installed || []);
    if (mods.source !== this.source) {
      if (this.actionError) this.setStatus(this.actionError, 'is-error', false);
      else this.setWaitingStatus();
      this.updateSelectionUi();
      return;
    }
    this.renderStatus(mods.search);
    this.renderResults(mods.search);
    this.updateSelectionUi();
  }

  private setStatus(text: string, cls = '', spinner = false): void {
    const sig = `${cls}|${spinner ? 1 : 0}|${text}`;
    if (sig === this.lastStatusSig) return;
    this.lastStatusSig = sig;
    const el = this.query<HTMLElement>('[data-mods="status"]');
    if (!el) return;
    el.className = `mods-status ${cls}`.trim();
    el.innerHTML = `${spinner ? '<span class="mods-spinner"></span>' : ''}<span>${escapeHtml(text)}</span>`;
  }

  private renderStatus(search: ModSearchState | null): void {
    if (this.actionError) {
      this.setStatus(this.actionError, 'is-error', false);
      return;
    }
    if (this.source === 'direct') {
      if (!search) {
        this.setStatus(
          'Pega la URL directa de un archivo .zip, .rar, .7z... y pulsa Comprobar.',
          '',
          false
        );
        return;
      }
      if (search.status === 'searching') {
        this.setStatus('Comprobando URL directa...', 'is-searching', true);
        return;
      }
      if (search.status === 'error') {
        this.setStatus(`URL directa no válida: ${search.error || 'desconocida'}`, 'is-error', false);
        return;
      }
      const first = search.results[0];
      if (!first) {
        this.setStatus('No se pudo preparar la descarga directa.', 'is-empty', false);
        return;
      }
      const file = first.summary ? first.summary.replace(/^Descarga directa · /, '') : '';
      this.setStatus(
        `URL directa lista: ${first.name}${file ? ` (${file})` : ''}`,
        'is-ok',
        false
      );
      return;
    }
    if (!search) {
      this.setStatus('Pulsa Buscar para consultar mods de este juego en GameBanana.', '', false);
      return;
    }
    if (search.status === 'searching') {
      this.setStatus(`Buscando mods para ${this.gameName}...`, 'is-searching', true);
      return;
    }
    if (search.status === 'error') {
      this.setStatus(`Error al buscar: ${search.error || 'desconocido'}`, 'is-error', false);
      return;
    }
    if (search.gameUnmatched) {
      this.setStatus(
        `No hay una ficha exacta de "${this.gameName}" en GameBanana. Para evitar mods de otros juegos, no se muestran resultados globales.`,
        'is-empty',
        false
      );
      return;
    }
    const count = search.results.length;
    const base = search.resolvedGameName
      ? `Juego en GameBanana: ${search.resolvedGameName}`
      : 'Juego verificado en GameBanana';
    if (count === 0) {
      const q = search.query ? ` para "${search.query}"` : '';
      this.setStatus(`No se encontraron mods${q}. ${base}`, 'is-empty', false);
    } else {
      this.setStatus(`${count} ${count === 1 ? 'mod encontrado' : 'mods encontrados'} · ${base}`, 'is-ok', false);
    }
  }

  private renderResults(search: ModSearchState | null): void {
    const requestId = search?.requestId || '';
    const requestChanged = requestId !== this.lastRequestId;
    if (requestChanged) {
      this.lastRequestId = requestId;
      this.selected.clear();
      this.lastSelectionSig = '';
    }

    const results = search?.status === 'done' ? search.results : [];
    if (
      this.source === 'direct' &&
      search?.status === 'done' &&
      results.length === 1 &&
      this.autoSelectedRequestId !== requestId
    ) {
      this.autoSelectedRequestId = requestId;
      const r = results[0];
      this.selected.set(`${r.source}:${r.id}`, {
        source: r.source,
        modId: r.id,
        name: r.name,
      });
    }
    this.currentResults = results;
    this.resultByKey.clear();
    for (const r of results) {
      this.resultByKey.set(`${r.source}:${r.id}`, r);
    }

    const countEl = this.query<HTMLElement>('[data-mods="resultsCount"]');
    if (countEl) {
      countEl.textContent = results.length > 0 ? `Resultados (${results.length})` : 'Resultados';
    }

    const container = this.query<HTMLElement>('[data-mods="results"]');
    if (!container) return;

    const statusKey = search?.status || 'none';
    const sig = `${requestId}|${statusKey}|${results.map((r) => r.id).join(',')}`;
    if (sig === this.lastResultsSig) return;
    this.lastResultsSig = sig;

    if (results.length === 0) {
      if (search?.status === 'searching') {
        container.innerHTML =
          this.source === 'direct'
            ? `<div class="mods-empty-row"><span class="mods-spinner"></span> Comprobando URL directa...</div>`
            : `<div class="mods-empty-row"><span class="mods-spinner"></span> Consultando GameBanana...</div>`;
      } else if (search?.status === 'error') {
        container.innerHTML =
          this.source === 'direct'
            ? `<div class="mods-empty-row">Corrige la URL e inténtalo de nuevo.</div>`
            : `<div class="mods-empty-row">No se pudieron cargar los resultados.</div>`;
      } else if (search?.status === 'done') {
        container.innerHTML =
          this.source === 'direct'
            ? `<div class="mods-empty-row">No se pudo preparar la URL directa.</div>`
            : `<div class="mods-empty-row">Sin resultados. Prueba con otra palabra clave o revisa el nombre del juego.</div>`;
      } else {
        container.innerHTML =
          this.source === 'direct'
            ? `<div class="mods-empty-row">Pega una URL directa y pulsa Comprobar.</div>`
            : `<div class="mods-empty-row">Aún no hay búsqueda para este juego.</div>`;
      }
      return;
    }

    container.innerHTML = '';
    for (const r of results) {
      const key = `${r.source}:${r.id}`;
      const label = document.createElement('label');
      label.className = 'mods-result';
      label.innerHTML = `
        <input
          type="checkbox"
          class="mods-check"
          data-mod-key="${escapeHtml(key)}"
          ${this.selected.has(key) ? 'checked' : ''}
        />
        <div class="mods-thumb">
          ${
            r.imageUrl
              ? `<img src="${escapeHtml(r.imageUrl)}" alt="" loading="lazy" />`
              : `<span class="mods-thumb-fallback">🧩</span>`
          }
        </div>
        <div class="mods-result-info">
          <div class="mods-result-title">
            <strong>${escapeHtml(r.name)}</strong>
            ${r.version ? `<span class="mods-version">v${escapeHtml(r.version)}</span>` : ''}
          </div>
          <div class="mods-result-meta">
            <span>👤 ${escapeHtml(r.author)}</span>
            ${r.downloads != null ? `<span>⬇ ${escapeHtml(formatCount(r.downloads))}</span>` : ''}
            ${r.likes != null ? `<span>❤ ${escapeHtml(formatCount(r.likes))}</span>` : ''}
          </div>
          ${r.summary ? `<div class="mods-result-summary">${escapeHtml(r.summary)}</div>` : ''}
        </div>
      `;
      const img = label.querySelector<HTMLImageElement>('img');
      img?.addEventListener('error', () => img.remove());
      container.appendChild(label);
    }
  }

  private renderInstalls(jobs: ModInstallJob[]): void {
    const container = this.query<HTMLElement>('[data-mods="installs"]');
    if (!container) return;
    const sig = jobs
      .map((j) => `${j.id}:${j.status}:${j.progress ?? ''}:${j.message ?? ''}:${j.name}`)
      .join('|');
    if (sig === this.lastInstallsSig) return;
    this.lastInstallsSig = sig;

    if (jobs.length === 0) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }
    container.style.display = 'block';

    const rows = jobs
      .map((job) => {
        let width = 0;
        if (job.status === 'installed' || job.status === 'extracting') width = 100;
        else if (job.status === 'downloading') width = Math.max(0, Math.min(100, job.progress ?? 0));
        else if (job.status === 'resolving') width = 35;
        else if (job.status === 'queued') width = 8;
        else if (job.status === 'error') width = 100;

        const statusLabel =
          job.status === 'downloading' && job.progress != null
            ? `${JOB_STATUS_LABEL[job.status]} ${Math.round(job.progress)}%`
            : JOB_STATUS_LABEL[job.status];

        return `
          <div class="mods-job is-${escapeHtml(job.status)}">
            <div class="mods-job-head">
              <strong>${escapeHtml(job.name)}</strong>
              <span class="mods-job-status">${escapeHtml(statusLabel)}</span>
            </div>
            <div class="mods-job-bar">
              <div class="mods-job-fill" style="width:${width}%"></div>
            </div>
            ${job.message ? `<div class="mods-job-msg" title="${escapeHtml(job.message)}">${escapeHtml(job.message)}</div>` : ''}
          </div>
        `;
      })
      .join('');

    container.innerHTML = `<div class="mods-section-title">Instalación en curso</div><div class="mods-jobs">${rows}</div>`;
  }

  private renderInstalled(list: ModsState['installed']): void {
    const titleEl = this.query<HTMLElement>('[data-mods="installedTitle"]');
    if (titleEl) {
      titleEl.textContent = list.length > 0 ? `Instalados por Artag (${list.length})` : 'Instalados por Artag';
    }
    const container = this.query<HTMLElement>('[data-mods="installed"]');
    if (!container) return;
    const sig = list.map((m) => `${m.id}:${m.installedAt}:${m.name}:${m.targetDir}`).join('|');
    if (sig === this.lastInstalledSig) return;
    this.lastInstalledSig = sig;

    if (list.length === 0) {
      container.innerHTML = `<div class="mods-empty-row small">Aún no hay mods instalados desde esta app en este juego.</div>`;
      return;
    }
    container.innerHTML = '';
    for (const m of list) {
      const row = document.createElement('div');
      row.className = 'mods-installed-row';
      const metaParts = [`📁 ${m.targetDir}`];
      if (m.author) metaParts.unshift(`👤 ${m.author}`);
      if (m.version) metaParts.push(`v${m.version}`);
      row.innerHTML = `
        <div class="mods-installed-info">
          <strong>${escapeHtml(m.name)}</strong>
          <span title="${escapeHtml(metaParts.join(' · '))}">${escapeHtml(metaParts.join(' · '))}</span>
        </div>
        <button
          type="button"
          class="mods-mini-btn danger"
          data-uninstall="${escapeHtml(m.id)}"
          data-uninstall-name="${escapeHtml(m.name)}"
        >Quitar</button>
      `;
      container.appendChild(row);
    }
  }

  private applySelectionToCheckboxes(): void {
    const container = this.query<HTMLElement>('[data-mods="results"]');
    if (!container) return;
    container.querySelectorAll<HTMLInputElement>('input[data-mod-key]').forEach((input) => {
      const key = input.dataset.modKey || '';
      input.checked = this.selected.has(key);
    });
  }

  private updateSelectionUi(): void {
    const results = this.currentResults;
    const allSelected =
      results.length > 0 && results.every((r) => this.selected.has(`${r.source}:${r.id}`));
    const sig = `${this.selected.size}|${results.length}|${allSelected ? 1 : 0}|${Array.from(
      this.selected.keys()
    ).join(',')}`;
    if (sig === this.lastSelectionSig) return;
    this.lastSelectionSig = sig;

    const selCount = this.query<HTMLElement>('[data-mods="selCount"]');
    if (selCount) {
      selCount.textContent =
        this.selected.size === 0
          ? '0 seleccionados'
          : `${this.selected.size} ${this.selected.size === 1 ? 'seleccionado' : 'seleccionados'}`;
    }
    const selectAllBtn = this.query<HTMLButtonElement>('[data-mods="selectAllBtn"]');
    if (selectAllBtn) {
      selectAllBtn.disabled = results.length === 0;
      selectAllBtn.textContent = allSelected ? 'Quitar selección' : 'Seleccionar todos';
    }
    const installBtn = this.query<HTMLButtonElement>('[data-mods="installBtn"]');
    if (installBtn) {
      installBtn.disabled = !this.canInstall || this.selected.size === 0;
      installBtn.textContent = !this.canInstall
        ? 'Juego no instalado'
        : this.selected.size > 0
          ? `Instalar seleccionados (${this.selected.size})`
          : 'Instalar seleccionados';
    }
  }
}
