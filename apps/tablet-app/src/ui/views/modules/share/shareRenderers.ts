import type { ClipboardEntry, ShareDevice, ShareItem } from '@artag/contracts';
import { escapeHtml, formatBytes, formatTime } from './shareUtils';

export function buildTargetPillsHtml(
  devices: ShareDevice[],
  selfDeviceId: string | null | undefined,
  selectedTargetId: string
): string {
  const pills = [
    `<button type="button" class="share-target-pill ${selectedTargetId === 'all' ? 'active' : ''}" data-target="all">Todos</button>`,
    ...devices
      .filter((d) => d.id !== selfDeviceId)
      .map(
        (d) =>
          `<button type="button" class="share-target-pill ${selectedTargetId === d.id ? 'active' : ''}" data-target="${escapeHtml(d.id)}">${d.online ? '🟢' : '⚪'} ${escapeHtml(d.name)}</button>`
      ),
  ];
  return pills.join('');
}

export function buildDevicesListHtml(
  devices: ShareDevice[],
  selfDeviceId: string | null | undefined
): string {
  if (!devices.length) {
    return `<div class="obs-empty">Aún no hay equipos vinculados al Share Hub.</div>`;
  }
  return devices
    .map(
      (d) => `
      <div class="share-device-row">
        <span class="share-dot ${d.online ? 'online' : ''}"></span>
        <div class="share-device-meta">
          <strong>${escapeHtml(d.name)}${d.id === selfDeviceId ? ' (este PC)' : ''}</strong>
          <span>${escapeHtml(d.tailscaleIp)} • ${escapeHtml(d.os)}</span>
        </div>
        <span class="share-device-state">${d.hubConnected ? 'Hub OK' : d.online ? 'Tailnet' : 'Offline'}</span>
      </div>`
    )
    .join('');
}

export function buildInboxItemsHtml(
  items: ShareItem[],
  deviceNames: Map<string, string>,
  activeListTab: 'inbox' | 'hub',
  directMode: boolean
): string {
  if (!items.length) {
    return activeListTab === 'hub'
      ? `<div class="obs-empty">No hay archivos registrados en el Hub todavía.</div>`
      : `<div class="obs-empty">Tu bandeja está vacía. Prueba la pestaña Hub para ver todos los archivos guardados.</div>`;
  }
  return items
    .map((item) => {
      const from = deviceNames.get(item.senderDeviceId) || 'Equipo';
      const text = item.textContent || item.fileName || '';
      const isFile = item.kind === 'file';
      const isLink = !isFile && (item.kind === 'link' || /^https?:\/\//i.test(text));
      return `
        <div class="share-item-card">
          <div class="share-item-top">
            <span class="share-item-kind">${isFile ? `Archivo • ${formatBytes(item.fileSize)}` : isLink ? 'Enlace' : 'Texto'} • ${escapeHtml(from)}</span>
            <span class="share-item-time">${formatTime(item.createdAt)}</span>
          </div>
          ${item.title && item.title !== item.fileName ? `<strong class="share-item-title">${escapeHtml(item.title)}</strong>` : ''}
          <div class="share-item-body">${escapeHtml(isFile ? (item.fileName || text) : text)}</div>
          <div class="share-item-actions">
            ${
              isFile
                ? `<button type="button" class="share-mini-btn" data-preview="${escapeHtml(item.id)}">Vista previa</button>
                   <button type="button" class="share-mini-btn primary" data-download-here="${escapeHtml(item.id)}">Guardar aquí</button>
                   ${directMode ? '' : `<button type="button" class="share-mini-btn" data-download="${escapeHtml(item.id)}">Al PC</button>`}`
                : `<button type="button" class="share-mini-btn" data-copy="${escapeHtml(text)}">${directMode ? 'Copiar' : 'Copiar PC'}</button>`
            }
            ${isLink ? `<button type="button" class="share-mini-btn primary" data-open="${escapeHtml(text)}">Abrir</button>` : ''}
            <button type="button" class="share-mini-btn danger" data-del="${escapeHtml(item.id)}" title="${activeListTab === 'hub' ? 'Borrar del Hub y RustFS' : 'Quitar de mi bandeja'}">✕</button>
          </div>
        </div>
      `;
    })
    .join('');
}

export function buildClipboardListHtml(history: ClipboardEntry[]): string {
  if (!history.length) {
    return `<div class="obs-empty">Aún no hay entradas en el historial del portapapeles.</div>`;
  }
  return history
    .map(
      (c) => `
      <div class="share-clip-row">
        <div class="share-clip-meta">
          <span class="share-item-kind">${escapeHtml(c.deviceName)} • ${formatTime(c.createdAt)}</span>
          <div class="share-clip-preview">${escapeHtml(c.preview)}</div>
        </div>
        <button type="button" class="share-mini-btn" data-clip-copy="${escapeHtml(c.content)}">Copiar</button>
      </div>`
    )
    .join('');
}
