import type { FileEntry, FileRootEntry } from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import { escapeHtml, formatBytes } from './systemUtils';

export function renderFilesPane(): string {
  return `
    <div class="sys-pane" id="sysPaneFiles">
      <div class="fs-layout">
        <div class="fs-toolbar">
          <button type="button" class="chip-btn" id="fsHomeBtn">Inicio</button>
          <button type="button" class="chip-btn" id="fsUpBtn">Subir</button>
          <button type="button" class="chip-btn" id="fsRefreshBtn">↻</button>
          <button type="button" class="chip-btn" id="fsMkdirBtn">+ Carpeta</button>
          <button type="button" class="chip-btn" id="fsOpenPcBtn">Abrir PC</button>
        </div>
        <div class="fs-path-bar" id="fsPathText">Accesos rápidos y discos</div>
        <div class="fs-clip-bar" id="fsClipBar" style="display:none;">
          <span id="fsClipLabel">-</span>
          <div class="fs-clip-actions">
            <button type="button" class="modal-btn primary" id="fsPasteBtn">Pegar aquí</button>
            <button type="button" class="modal-btn" id="fsCancelClipBtn">✕</button>
          </div>
        </div>
        <div class="fs-list" id="fsList"></div>
      </div>
    </div>
  `;
}

export class FilesTab {
  private root: HTMLElement | null = null;
  private storeRef: AppStore | null = null;
  private fsRoots: FileRootEntry[] = [];
  private fsCurrentPath: string | null = null;
  private fsParentPath: string | null = null;
  private fsEntries: FileEntry[] = [];
  private fsLoading = false;
  private fsClipboard: { mode: 'move' | 'copy'; path: string; name: string } | null = null;

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.storeRef = store;

    container.querySelector('#fsHomeBtn')?.addEventListener('click', () => {
      this.fsCurrentPath = null;
      this.fsParentPath = null;
      void this.loadRoots();
    });
    container.querySelector('#fsUpBtn')?.addEventListener('click', () => {
      if (this.fsParentPath) {
        void this.loadDir(this.fsParentPath);
      } else {
        this.fsCurrentPath = null;
        void this.loadRoots();
      }
    });
    container.querySelector('#fsRefreshBtn')?.addEventListener('click', () => {
      if (this.fsCurrentPath) void this.loadDir(this.fsCurrentPath);
      else void this.loadRoots();
    });
    container.querySelector('#fsMkdirBtn')?.addEventListener('click', async () => {
      if (!this.fsCurrentPath) {
        store.showToast('Entra primero a una carpeta para crear una subcarpeta', true);
        return;
      }
      const name = prompt('Nombre de la nueva carpeta:');
      if (!name?.trim()) return;
      const res = await store.triggerAction('system', 'fs_mkdir', {
        parentPath: this.fsCurrentPath,
        name: name.trim(),
      });
      if (res.ok) void this.loadDir(this.fsCurrentPath);
    });
    container.querySelector('#fsOpenPcBtn')?.addEventListener('click', () => {
      if (this.fsCurrentPath) {
        store.triggerAction('system', 'fs_open_on_pc', { path: this.fsCurrentPath });
      } else {
        store.triggerAction('system', 'open_explorer');
      }
    });
    container.querySelector('#fsPasteBtn')?.addEventListener('click', async () => {
      if (!this.fsClipboard || !this.fsCurrentPath) return;
      const action = this.fsClipboard.mode === 'move' ? 'fs_move' : 'fs_copy';
      const res = await store.triggerAction('system', action, {
        sourcePath: this.fsClipboard.path,
        destDir: this.fsCurrentPath,
      });
      if (res.ok) {
        if (this.fsClipboard.mode === 'move') this.fsClipboard = null;
        void this.loadDir(this.fsCurrentPath);
      }
    });
    container.querySelector('#fsCancelClipBtn')?.addEventListener('click', () => {
      this.fsClipboard = null;
      this.render();
    });
  }

  unmount(): void {
    this.root = null;
    this.storeRef = null;
  }

  async ensureLoaded(): Promise<void> {
    if (this.fsCurrentPath) {
      await this.loadDir(this.fsCurrentPath);
    } else if (this.fsRoots.length === 0) {
      await this.loadRoots();
    } else {
      this.render();
    }
  }

  private async loadRoots(): Promise<void> {
    if (!this.storeRef) return;
    this.fsLoading = true;
    this.render();
    const res = await this.storeRef.triggerAction('system', 'fs_roots', undefined, true);
    this.fsLoading = false;
    if (res.ok && res.data && Array.isArray((res.data as { roots?: FileRootEntry[] }).roots)) {
      this.fsRoots = (res.data as { roots: FileRootEntry[] }).roots;
    }
    this.render();
  }

  private async loadDir(dirPath: string): Promise<void> {
    if (!this.storeRef) return;
    this.fsLoading = true;
    this.render();
    const res = await this.storeRef.triggerAction('system', 'fs_list', { path: dirPath }, true);
    this.fsLoading = false;
    if (res.ok && res.data) {
      const d = res.data as { path: string; parent: string | null; entries: FileEntry[] };
      this.fsCurrentPath = d.path;
      this.fsParentPath = d.parent;
      this.fsEntries = d.entries || [];
    } else if (!res.ok) {
      this.storeRef.showToast(res.error || 'No se pudo abrir la carpeta', true);
    }
    this.render();
  }

  render(): void {
    if (!this.root || !this.storeRef) return;
    const store = this.storeRef;
    const pathEl = this.root.querySelector<HTMLElement>('#fsPathText');
    const clipBar = this.root.querySelector<HTMLElement>('#fsClipBar');
    const clipLabel = this.root.querySelector<HTMLElement>('#fsClipLabel');
    const listEl = this.root.querySelector<HTMLElement>('#fsList');
    const upBtn = this.root.querySelector<HTMLButtonElement>('#fsUpBtn');

    if (pathEl) {
      pathEl.textContent = this.fsCurrentPath || 'Accesos rápidos y discos del PC';
    }
    if (upBtn) {
      upBtn.disabled = !this.fsCurrentPath;
    }
    if (clipBar && clipLabel) {
      if (this.fsClipboard) {
        clipLabel.textContent = `${this.fsClipboard.mode === 'move' ? 'Moviendo' : 'Copiando'}: ${this.fsClipboard.name}`;
        clipBar.style.display = 'flex';
      } else {
        clipBar.style.display = 'none';
      }
    }

    if (!listEl) return;
    if (this.fsLoading) {
      listEl.innerHTML = `<div class="yt-results-empty">Cargando archivos del PC...</div>`;
      return;
    }

    listEl.innerHTML = '';

    if (!this.fsCurrentPath) {
      if (this.fsRoots.length === 0) {
        listEl.innerHTML = `<div class="yt-results-empty">Sin carpetas disponibles</div>`;
        return;
      }
      for (const r of this.fsRoots) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'fs-row fs-root-row';
        row.innerHTML = `
          <span class="fs-icon">${r.kind === 'drive' ? '💽' : '📁'}</span>
          <div class="fs-meta">
            <strong>${escapeHtml(r.label)}</strong>
            <span>${escapeHtml(r.path)}</span>
          </div>
        `;
        row.addEventListener('click', () => void this.loadDir(r.path));
        listEl.appendChild(row);
      }
      return;
    }

    if (this.fsEntries.length === 0) {
      listEl.innerHTML = `<div class="yt-results-empty">Carpeta vacía</div>`;
      return;
    }

    for (const entry of this.fsEntries) {
      const row = document.createElement('div');
      row.className = 'fs-row';
      row.innerHTML = `
        <button type="button" class="fs-main-btn">
          <span class="fs-icon">${entry.isDir ? '📁' : '📄'}</span>
          <div class="fs-meta">
            <strong>${escapeHtml(entry.name)}</strong>
            <span>${entry.isDir ? 'Carpeta' : formatBytes(entry.size)}</span>
          </div>
        </button>
        <div class="fs-item-actions">
          <button type="button" class="fs-act-btn" data-fs-act="move" title="Mover">✂️</button>
          <button type="button" class="fs-act-btn" data-fs-act="copy" title="Copiar">📋</button>
          <button type="button" class="fs-act-btn" data-fs-act="rename" title="Renombrar">✏️</button>
          <button type="button" class="fs-act-btn danger" data-fs-act="delete" title="Eliminar">🗑️</button>
        </div>
      `;

      row.querySelector('.fs-main-btn')?.addEventListener('click', () => {
        if (entry.isDir) {
          void this.loadDir(entry.path);
        } else {
          store.triggerAction('system', 'fs_open_on_pc', { path: entry.path });
        }
      });

      row.querySelector('[data-fs-act="move"]')?.addEventListener('click', () => {
        this.fsClipboard = { mode: 'move', path: entry.path, name: entry.name };
        this.render();
        store.showToast('Navega a la carpeta destino y toca "Pegar aquí"');
      });

      row.querySelector('[data-fs-act="copy"]')?.addEventListener('click', () => {
        this.fsClipboard = { mode: 'copy', path: entry.path, name: entry.name };
        this.render();
        store.showToast('Navega a la carpeta destino y toca "Pegar aquí"');
      });

      row.querySelector('[data-fs-act="rename"]')?.addEventListener('click', async () => {
        const nextName = prompt(`Renombrar "${entry.name}" a:`, entry.name);
        if (!nextName?.trim() || nextName.trim() === entry.name) return;
        const res = await store.triggerAction('system', 'fs_rename', {
          path: entry.path,
          newName: nextName.trim(),
        });
        if (res.ok && this.fsCurrentPath) void this.loadDir(this.fsCurrentPath);
      });

      row.querySelector('[data-fs-act="delete"]')?.addEventListener('click', async () => {
        if (!confirm(`¿Enviar "${entry.name}" a la Papelera de Reciclaje?`)) return;
        const res = await store.triggerAction('system', 'fs_delete', { path: entry.path });
        if (res.ok && this.fsCurrentPath) void this.loadDir(this.fsCurrentPath);
      });

      listEl.appendChild(row);
    }
  }
}
