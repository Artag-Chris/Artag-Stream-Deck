import type { StandbyState, StandbyWallpaperItem } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { extractDominantHexColor } from '../../../infrastructure/color/extractDominantColor';

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolvePreviewUrl(url: string, baseUrl: string): string {
  if (!url) return '';
  if (url.startsWith('/api/')) return `${baseUrl}${url}`;
  return url;
}

const PRESET_TOPICS = [
  { label: 'Minimal oscuro', query: 'minimal dark' },
  { label: 'Cyberpunk', query: 'cyberpunk neon' },
  { label: 'Espacio', query: 'space nebula dark' },
  { label: 'Naturaleza', query: 'dark mountain night' },
  { label: 'Pixel Art', query: 'pixel art night' },
];

export function renderStandbyWallpaperPanel(
  container: HTMLElement | null,
  store: AppStore,
  state: StandbyState,
  onOpenWallpaperHere?: (wallpaperUrl?: string) => void
): void {
  if (!container) return;
  const cfg = state.config;
  const baseUrl = store.getActiveHttpEndpoint()?.baseUrl || 'http://127.0.0.1:3030';
  const results = state.wallpaperSearchResults || [];
  const locals = state.wallpapers || [];

  const renderTile = (item: StandbyWallpaperItem, canDelete: boolean) => {
    const thumb = resolvePreviewUrl(item.thumbUrl, baseUrl);
    const active = cfg.mode === 'wallpaper' && cfg.wallpaperUrl === item.imageUrl;
    return `
      <div class="wp-tile ${active ? 'active' : ''}">
        <button type="button" class="wp-thumb-btn" data-wp-apply="${escapeAttr(JSON.stringify(item))}" title="${escapeAttr(item.title)}">
          <img src="${escapeAttr(thumb)}" loading="lazy" alt="${escapeAttr(item.title)}" />
          <span class="wp-tile-label">${escapeAttr(item.title)}</span>
        </button>
        ${canDelete && item.localFile ? `<button type="button" class="wp-del-btn" data-wp-del="${escapeAttr(item.localFile)}" title="Eliminar">✕</button>` : ''}
      </div>
    `;
  };

  container.innerHTML = `
    <div class="standby-card wp-panel">
      <div class="wp-head">
        <div>
          <h3>Banco de Wallpapers</h3>
          <span class="standby-sub">Wallhaven (SFW) + Bing del día • caché local en tu PC</span>
        </div>
        <div class="standby-row">
          <button type="button" class="modal-btn" id="wpBingBtn">Bing del día</button>
          <button type="button" class="modal-btn" id="wpRandomBtn">🎲 Sorpréndeme</button>
        </div>
      </div>

      <div class="wp-topics">
        ${PRESET_TOPICS.map(
          (t) => `<button type="button" class="standby-pill" data-wp-topic="${escapeAttr(t.query)}">${escapeAttr(t.label)}</button>`
        ).join('')}
      </div>

      <form class="wp-search-row" id="wpSearchForm">
        <input type="text" id="wpSearchInput" placeholder="Buscar tema (ej: dark forest, synthwave...)" />
        <label class="wp-dark-toggle">
          <input type="checkbox" id="wpDarkOnly" checked />
          <span>Solo oscuros</span>
        </label>
        <button type="submit" class="modal-btn primary" ${state.wallpaperLoading ? 'disabled' : ''}>
          ${state.wallpaperLoading ? 'Buscando...' : 'Buscar'}
        </button>
      </form>

      ${state.wallpaperError ? `<div class="standby-warning">⚠️ ${escapeAttr(state.wallpaperError)}</div>` : ''}

      <div class="wp-sliders-row">
        <label class="standby-field" style="flex:1;">
          Oscurecer fondo (${cfg.wallpaperDim}%)
          <input type="range" id="wpDimInput" min="0" max="85" step="5" value="${cfg.wallpaperDim}" />
        </label>
        <label class="standby-field" style="flex:1;">
          Blur fondo (${cfg.wallpaperBlur}px)
          <input type="range" id="wpBlurInput" min="0" max="16" step="1" value="${cfg.wallpaperBlur}" />
        </label>
        <label class="standby-field" style="flex:1;">
          Rotación automática
          <select id="wpRotateSelect">
            <option value="0" ${cfg.wallpaperRotateMinutes === 0 ? 'selected' : ''}>Apagada</option>
            <option value="15" ${cfg.wallpaperRotateMinutes === 15 ? 'selected' : ''}>Cada 15 min</option>
            <option value="60" ${cfg.wallpaperRotateMinutes === 60 ? 'selected' : ''}>Cada 1 hora</option>
            <option value="360" ${cfg.wallpaperRotateMinutes === 360 ? 'selected' : ''}>Cada 6 horas</option>
            <option value="1440" ${cfg.wallpaperRotateMinutes === 1440 ? 'selected' : ''}>Diaria</option>
          </select>
        </label>
      </div>

      ${
        results.length > 0
          ? `<div class="wp-section-title">Resultados (${results.length})</div>
             <div class="wp-grid">${results.map((r) => renderTile(r, false)).join('')}</div>`
          : ''
      }

      <div class="wp-section-title">Guardados en caché (${locals.length})</div>
      ${
        locals.length === 0
          ? `<p class="standby-sub" style="margin:0;">Aún no hay wallpapers guardados. Elige un tema o pulsa <strong>Bing del día</strong>.</p>`
          : `<div class="wp-grid">${locals.map((l) => renderTile(l, true)).join('')}</div>`
      }

      <div class="wp-preview-backdrop" id="wpPreviewModal" hidden>
        <div class="wp-preview-dialog">
          <div class="wp-preview-stage">
            <img id="wpPreviewImg" alt="Vista previa" />
            <div class="wp-preview-dim" id="wpPreviewDim"></div>
            <div class="wp-preview-clock">
              <div class="wp-preview-time">12:34</div>
              <div class="wp-preview-date">Vista previa con reloj minimalista</div>
            </div>
            <button type="button" class="wp-preview-close" id="wpPreviewClose" title="Cerrar">✕</button>
          </div>
          <div class="wp-preview-bar">
            <div class="wp-preview-meta">
              <strong id="wpPreviewTitle">Wallpaper</strong>
              <span id="wpPreviewSource">wallhaven</span>
            </div>
            <div class="wp-preview-actions">
              <button type="button" class="modal-btn" id="wpPreviewCancel">Volver</button>
              <button type="button" class="modal-btn" id="wpPreviewSyncRgb" title="Copiar color dominante a Luz RGB">🎨 Color RGB</button>
              <button type="button" class="modal-btn" id="wpPreviewOpenHere">Abrir aquí</button>
              <button type="button" class="modal-btn primary" id="wpPreviewApply">Descargar y aplicar</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const previewModal = container.querySelector<HTMLElement>('#wpPreviewModal');
  const previewImg = container.querySelector<HTMLImageElement>('#wpPreviewImg');
  const previewDim = container.querySelector<HTMLElement>('#wpPreviewDim');
  const previewTitle = container.querySelector<HTMLElement>('#wpPreviewTitle');
  const previewSource = container.querySelector<HTMLElement>('#wpPreviewSource');
  const previewApplyBtn = container.querySelector<HTMLButtonElement>('#wpPreviewApply');
  let selectedItem: StandbyWallpaperItem | null = null;

  const closePreview = () => {
    selectedItem = null;
    if (previewModal) previewModal.hidden = true;
  };
  container.querySelector('#wpPreviewClose')?.addEventListener('click', closePreview);
  container.querySelector('#wpPreviewCancel')?.addEventListener('click', closePreview);
  container.querySelector('#wpPreviewSyncRgb')?.addEventListener('click', () => {
    if (!previewImg) return;
    const color = extractDominantHexColor(previewImg);
    if (!color) {
      store.showToast('Descarga primero el wallpaper para leer su color dominante', true);
      return;
    }
    void store.triggerAction('standby', 'set_ambient', {
      preset: 'custom',
      color,
      effect: 'breathe',
    });
    store.showToast(`Luz RGB sincronizada con ${color}`);
  });
  container.querySelector('#wpPreviewOpenHere')?.addEventListener('click', () => {
    if (!selectedItem?.imageUrl) return;
    const url = selectedItem.imageUrl;
    closePreview();
    onOpenWallpaperHere?.(url);
  });
  previewModal?.addEventListener('click', (e) => {
    if (e.target === previewModal) closePreview();
  });
  previewApplyBtn?.addEventListener('click', () => {
    if (!selectedItem?.imageUrl) return;
    const item = selectedItem;
    closePreview();
    void store.triggerAction('standby', 'apply_wallpaper', {
      id: item.id,
      source: item.source === 'bing' ? 'bing' : 'wallhaven',
      title: item.title,
      imageUrl: item.imageUrl,
    });
  });

  container.querySelector('#wpBingBtn')?.addEventListener('click', () => {
    void store.triggerAction('standby', 'fetch_bing_daily');
  });
  container.querySelector('#wpRandomBtn')?.addEventListener('click', () => {
    void store.triggerAction('standby', 'random_wallpaper');
  });
  container.querySelectorAll<HTMLButtonElement>('[data-wp-topic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const darkOnly = Boolean(container.querySelector<HTMLInputElement>('#wpDarkOnly')?.checked ?? true);
      void store.triggerAction('standby', 'search_wallpapers', {
        query: btn.dataset.wpTopic || 'minimal dark',
        darkOnly,
      });
    });
  });
  container.querySelector('#wpSearchForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = container.querySelector<HTMLInputElement>('#wpSearchInput')?.value.trim() || 'minimal dark';
    const darkOnly = Boolean(container.querySelector<HTMLInputElement>('#wpDarkOnly')?.checked ?? true);
    void store.triggerAction('standby', 'search_wallpapers', { query, darkOnly });
  });
  container.querySelector('#wpDimInput')?.addEventListener('change', (e) => {
    void store.triggerAction('standby', 'update_config', {
      wallpaperDim: Number((e.target as HTMLInputElement).value),
    });
  });
  container.querySelector('#wpBlurInput')?.addEventListener('change', (e) => {
    void store.triggerAction('standby', 'update_config', {
      wallpaperBlur: Number((e.target as HTMLInputElement).value),
    });
  });
  container.querySelector('#wpRotateSelect')?.addEventListener('change', (e) => {
    void store.triggerAction('standby', 'update_config', {
      wallpaperRotateMinutes: Number((e.target as HTMLSelectElement).value),
    });
  });
  container.querySelectorAll<HTMLButtonElement>('[data-wp-apply]').forEach((btn) => {
    btn.addEventListener('click', () => {
      try {
        const item = JSON.parse(btn.dataset.wpApply || '{}') as StandbyWallpaperItem;
        if (!item.imageUrl || !previewModal || !previewImg) return;
        selectedItem = item;
        previewImg.src = resolvePreviewUrl(item.imageUrl, baseUrl);
        previewImg.style.filter = cfg.wallpaperBlur > 0 ? `blur(${cfg.wallpaperBlur}px)` : '';
        if (previewDim) {
          previewDim.style.opacity = String(Math.max(0, Math.min(0.85, (cfg.wallpaperDim || 0) / 100)));
        }
        if (previewTitle) previewTitle.textContent = item.title || 'Wallpaper';
        if (previewSource) {
          previewSource.textContent =
            item.source === 'local'
              ? 'Guardado en caché local'
              : item.source === 'bing'
                ? 'Bing del día • se guardará en tu PC'
                : 'Wallhaven • se descargará a tu PC';
        }
        if (previewApplyBtn) {
          previewApplyBtn.textContent = item.source === 'local' ? 'Aplicar wallpaper' : 'Descargar y aplicar';
        }
        previewModal.hidden = false;
      } catch {
        // ignore invalid payload
      }
    });
  });
  container.querySelectorAll<HTMLButtonElement>('[data-wp-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const localFile = btn.dataset.wpDel || '';
      if (!localFile) return;
      void store.triggerAction('standby', 'delete_wallpaper', { localFile });
    });
  });
}
