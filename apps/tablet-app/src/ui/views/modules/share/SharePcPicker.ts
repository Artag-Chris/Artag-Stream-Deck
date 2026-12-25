import type { FileEntry, FileRootEntry } from '@artag/contracts';
import type { AppStore } from '../../../../application/AppStore';
import { escapeHtml, formatBytes } from './shareUtils';

export class SharePcPicker {
  private parentPath = '';

  bind(root: HTMLElement, store: () => AppStore | null, getTargetIds: () => string[]): void {
    const modal = root.querySelector<HTMLElement>('#sharePcPickerModal')!;
    root.querySelector('#sharePickPcBtn')?.addEventListener('click', () => {
      modal.style.display = 'flex';
      const s = store();
      if (s) void this.loadRoots(root, s, getTargetIds);
    });
    root.querySelector('#sharePcPickerCloseBtn')?.addEventListener('click', () => {
      modal.style.display = 'none';
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.style.display = 'none';
    });
    root.querySelector('#sharePcRootsBtn')?.addEventListener('click', () => {
      const s = store();
      if (s) void this.loadRoots(root, s, getTargetIds);
    });
    root.querySelector('#sharePcUpBtn')?.addEventListener('click', () => {
      const s = store();
      if (!s) return;
      if (this.parentPath) void this.loadDir(root, s, this.parentPath, getTargetIds);
      else void this.loadRoots(root, s, getTargetIds);
    });
  }

  private async loadRoots(
    root: HTMLElement,
    store: AppStore,
    getTargetIds: () => string[]
  ): Promise<void> {
    this.parentPath = '';
    const pathLabel = root.querySelector('#sharePcPathLabel')!;
    const upBtn = root.querySelector<HTMLButtonElement>('#sharePcUpBtn')!;
    const list = root.querySelector('#sharePcPickerList')!;
    pathLabel.textContent = 'Unidades y carpetas';
    upBtn.disabled = true;
    list.innerHTML = `<div class="obs-empty">Cargando...</div>`;

    const res = await store.triggerAction('system', 'fs_roots', undefined, true);
    const data = res?.data as { roots?: FileRootEntry[] } | undefined;
    const roots = data?.roots || [];
    if (!roots.length) {
      list.innerHTML = `<div class="obs-empty">No se pudieron leer las unidades del PC.</div>`;
      return;
    }
    list.innerHTML = roots
      .map(
        (r) => `
        <button type="button" class="share-picker-row" data-dir="${escapeHtml(r.path)}">
          <span class="share-picker-ico">${r.kind === 'drive' ? '💾' : '📁'}</span>
          <span class="share-picker-name">${escapeHtml(r.label)}</span>
          <span class="share-picker-meta">${escapeHtml(r.path)}</span>
        </button>`
      )
      .join('');
    list.querySelectorAll<HTMLButtonElement>('[data-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.dir || '';
        if (p) void this.loadDir(root, store, p, getTargetIds);
      });
    });
  }

  private async loadDir(
    root: HTMLElement,
    store: AppStore,
    dirPath: string,
    getTargetIds: () => string[]
  ): Promise<void> {
    const pathLabel = root.querySelector('#sharePcPathLabel')!;
    const upBtn = root.querySelector<HTMLButtonElement>('#sharePcUpBtn')!;
    const list = root.querySelector('#sharePcPickerList')!;
    pathLabel.textContent = dirPath;
    list.innerHTML = `<div class="obs-empty">Leyendo carpeta...</div>`;

    const res = await store.triggerAction('system', 'fs_list', { path: dirPath }, true);
    const data = res?.data as { path?: string; parent?: string | null; entries?: FileEntry[] } | undefined;
    if (!res?.ok || !data?.entries) {
      list.innerHTML = `<div class="obs-empty">${escapeHtml(res?.error || 'No se pudo abrir la carpeta')}</div>`;
      return;
    }
    this.parentPath = data.parent || '';
    upBtn.disabled = false;

    const sorted = [...data.entries].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    if (!sorted.length) {
      list.innerHTML = `<div class="obs-empty">Carpeta vacía.</div>`;
      return;
    }

    list.innerHTML = sorted
      .map(
        (e) => `
        <button type="button" class="share-picker-row ${e.isDir ? 'dir' : 'file'}" data-entry-path="${escapeHtml(e.path)}" data-is-dir="${e.isDir ? '1' : '0'}">
          <span class="share-picker-ico">${e.isDir ? '📁' : '📄'}</span>
          <span class="share-picker-name">${escapeHtml(e.name)}</span>
          <span class="share-picker-meta">${e.isDir ? 'Carpeta' : formatBytes(e.size)}</span>
        </button>`
      )
      .join('');

    const modal = root.querySelector<HTMLElement>('#sharePcPickerModal')!;
    list.querySelectorAll<HTMLButtonElement>('[data-entry-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entryPath = btn.dataset.entryPath || '';
        const isDir = btn.dataset.isDir === '1';
        if (isDir) {
          void this.loadDir(root, store, entryPath, getTargetIds);
        } else {
          modal.style.display = 'none';
          void store.triggerAction('share', 'send_file', {
            filePath: entryPath,
            targetDeviceIds: getTargetIds(),
          });
        }
      });
    });
  }
}
