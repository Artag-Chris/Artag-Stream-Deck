import type { ShareItem } from '@artag/contracts';
import { getNativeBridge } from '../../../../application/AppStore';
import { escapeHtml, formatBytes, formatTime, getPreviewKind, triggerDownloadUrl } from './shareUtils';

export class SharePreviewModal {
  private itemId: string | null = null;
  private url: string | null = null;
  private fileName = 'archivo';

  bind(
    root: HTMLElement,
    onDownloadHere: (itemId: string) => Promise<void>,
    onDownloadPc: (itemId: string) => void
  ): void {
    const modal = root.querySelector<HTMLElement>('#sharePreviewModal')!;
    const close = () => {
      modal.style.display = 'none';
      const body = root.querySelector<HTMLElement>('#sharePreviewBody');
      if (body) body.innerHTML = '';
      this.itemId = null;
      this.url = null;
    };
    root.querySelector('#sharePreviewCloseBtn')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });
    root.querySelector('#sharePreviewDownloadHereBtn')?.addEventListener('click', () => {
      if (this.url) triggerDownloadUrl(this.url, this.fileName);
      else if (this.itemId) void onDownloadHere(this.itemId);
    });
    root.querySelector('#sharePreviewDownloadPcBtn')?.addEventListener('click', () => {
      if (this.itemId) onDownloadPc(this.itemId);
    });
    root.querySelector('#sharePreviewOpenExtBtn')?.addEventListener('click', () => {
      if (!this.url) return;
      const native = getNativeBridge();
      if (native?.openExternalUrl) native.openExternalUrl(this.url);
      else window.open(this.url, '_blank', 'noopener');
    });
  }

  async open(
    root: HTMLElement | null,
    item: ShareItem,
    senderName: string,
    resolveDownloadUrl: (itemId: string) => Promise<{ url?: string; fileName: string }>
  ): Promise<void> {
    if (!root) return;
    const modal = root.querySelector<HTMLElement>('#sharePreviewModal');
    const titleEl = root.querySelector<HTMLElement>('#sharePreviewTitle');
    const metaEl = root.querySelector<HTMLElement>('#sharePreviewMeta');
    const bodyEl = root.querySelector<HTMLElement>('#sharePreviewBody');
    if (!modal || !titleEl || !metaEl || !bodyEl) return;

    this.itemId = item.id;
    this.url = null;
    this.fileName = item.fileName || item.title || 'archivo';

    titleEl.textContent = this.fileName;
    metaEl.textContent = `${formatBytes(item.fileSize)} • ${senderName} • ${formatTime(item.createdAt)}`;
    bodyEl.innerHTML = `<div class="obs-empty">Cargando vista previa...</div>`;
    modal.style.display = 'flex';

    const { url } = await resolveDownloadUrl(item.id);
    if (!url || this.itemId !== item.id) {
      if (this.itemId === item.id) {
        bodyEl.innerHTML = `<div class="obs-empty">No se pudo obtener el enlace de vista previa.</div>`;
      }
      return;
    }
    this.url = url;

    const kind = getPreviewKind(item.fileName, item.mimeType);
    if (kind === 'image') {
      bodyEl.innerHTML = `<img class="share-preview-img" src="${escapeHtml(url)}" alt="${escapeHtml(this.fileName)}" />`;
      return;
    }
    if (kind === 'video') {
      bodyEl.innerHTML = `<video class="share-preview-video" src="${escapeHtml(url)}" controls playsinline preload="metadata"></video>`;
      return;
    }
    if (kind === 'audio') {
      bodyEl.innerHTML = `<audio class="share-preview-audio" src="${escapeHtml(url)}" controls preload="metadata"></audio>`;
      return;
    }
    if (kind === 'pdf') {
      bodyEl.innerHTML = `
        <iframe class="share-preview-pdf" src="${escapeHtml(url)}" title="${escapeHtml(this.fileName)}"></iframe>
        <div class="share-help">Si el visor PDF no carga en Android, usa «Abrir externo» o «Guardar aquí».</div>
      `;
      return;
    }
    if (kind === 'text') {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const raw = await res.text();
        const truncated = raw.length > 100_000;
        const snippet = truncated ? `${raw.slice(0, 100_000)}\n\n... (vista previa truncada)` : raw;
        bodyEl.innerHTML = `<pre class="share-preview-text">${escapeHtml(snippet)}</pre>`;
      } catch {
        bodyEl.innerHTML = `<div class="obs-empty">No se pudo leer el texto directamente (CORS o red). Usa «Guardar aquí» o «Abrir externo».</div>`;
      }
      return;
    }

    bodyEl.innerHTML = `<div class="obs-empty">Vista previa no disponible para este tipo de archivo (${escapeHtml(item.mimeType || 'binario')}). Usa «Guardar aquí» o «Al PC».</div>`;
  }
}
