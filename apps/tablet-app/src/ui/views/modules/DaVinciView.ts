import {
  INITIAL_DAVINCI_STATE,
  type DaVinciEditOp,
  type DaVinciMarkerColor,
  type DaVinciPage,
  type DaVinciState,
  type DaVinciTransportAction,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import { renderDaVinciVideoFactory } from './DaVinciVideoFactoryPanel';
import '../../styles/davinci.css';

function getState(store: AppStore): DaVinciState {
  return (store.getState().moduleStates.davinci as DaVinciState | undefined) ?? INITIAL_DAVINCI_STATE;
}

const PAGES: Array<{ id: DaVinciPage; label: string }> = [
  { id: 'media', label: 'Media' },
  { id: 'cut', label: 'Cut' },
  { id: 'edit', label: 'Edit' },
  { id: 'fusion', label: 'Fusion' },
  { id: 'color', label: 'Color' },
  { id: 'fairlight', label: 'Fairlight' },
  { id: 'deliver', label: 'Deliver' },
];

const MARKERS: Array<{ color: DaVinciMarkerColor; hex: string; label: string }> = [
  { color: 'Green', hex: '#22c55e', label: 'Intro / Hook' },
  { color: 'Yellow', hex: '#eab308', label: 'B-Roll' },
  { color: 'Red', hex: '#ef4444', label: 'Cortar' },
  { color: 'Blue', hex: '#3b82f6', label: 'Capítulo YT' },
  { color: 'Purple', hex: '#a855f7', label: 'Thumbnail' },
];

export class DaVinciViewController {
  private root: HTMLElement | null = null;
  private lastSig = '';

  mount(container: HTMLElement, store: AppStore): void {
    this.root = container;
    this.lastSig = '';
    void store.triggerAction('davinci', 'refresh');
    this.render(store);
  }

  private buildSig(st: DaVinciState): string {
    return JSON.stringify([
      st.running,
      st.currentPage,
      st.lastMarkerLabel,
      st.lastMarkerAt,
      st.markersLog.length,
      st.lastVideoBrief?.createdAt || 0,
      st.factoryProfiles?.length || 0,
      st.activeFactoryJob?.id || '',
      st.activeFactoryJob?.updatedAt || 0,
    ]);
  }

  update(store: AppStore): void {
    if (!this.root) return;
    const sig = this.buildSig(getState(store));
    if (sig === this.lastSig) return;
    this.render(store);
  }

  unmount(): void {
    this.root = null;
    this.lastSig = '';
  }

  private render(store: AppStore): void {
    if (!this.root) return;
    const st = getState(store);
    this.lastSig = this.buildSig(st);

    this.root.innerHTML = `
      <div class="dv-view">
        <div class="dv-head">
          <div class="dv-head-left">
            <button type="button" class="modal-btn" id="dvBackBtn">${ICONS.back || ''} Inicio</button>
            <div>
              <h2>DaVinci Resolve</h2>
              <p class="dv-sub">${st.running ? '● Abierto y listo para recibir comandos' : '○ Cerrado — usa Abrir DaVinci'}</p>
            </div>
          </div>
          <div class="dv-head-actions">
            ${
              st.running
                ? `<button type="button" class="modal-btn" id="dvFocusBtn">Traer al frente</button>`
                : `<button type="button" class="modal-btn primary" id="dvLaunchBtn">Abrir DaVinci</button>`
            }
          </div>
        </div>

        <section class="dv-card">
          <h3>Páginas</h3>
          <div class="dv-pages">
            ${PAGES.map(
              (p) =>
                `<button type="button" class="dv-pill ${st.currentPage === p.id ? 'active' : ''}" data-dv-page="${p.id}">${p.label}</button>`
            ).join('')}
          </div>
        </section>

        <section class="dv-grid">
          <div class="dv-card">
            <h3>Transporte (J / K / L)</h3>
            <div class="dv-transport">
              <button type="button" class="dv-btn" data-dv-t="shuttle_back">◀◀ J</button>
              <button type="button" class="dv-btn" data-dv-t="stop">⏹ K</button>
              <button type="button" class="dv-btn dv-btn-primary" data-dv-t="play_pause">⏯ Space</button>
              <button type="button" class="dv-btn" data-dv-t="shuttle_forward">L ▶▶</button>
              <button type="button" class="dv-btn" data-dv-t="prev_edit">⏮ Corte</button>
              <button type="button" class="dv-btn" data-dv-t="next_edit">Corte ⏭</button>
              <button type="button" class="dv-btn" data-dv-t="mark_in">[ IN</button>
              <button type="button" class="dv-btn" data-dv-t="mark_out">OUT ]</button>
            </div>
          </div>

          <div class="dv-card">
            <h3>Edición rápida</h3>
            <div class="dv-edit-ops">
              <button type="button" class="dv-btn dv-btn-accent" data-dv-op="razor">✂️ Cortar (Ctrl+B)</button>
              <button type="button" class="dv-btn" data-dv-op="tool_select">🖱 Selección (A)</button>
              <button type="button" class="dv-btn" data-dv-op="tool_blade">🔪 Blade (B)</button>
              <button type="button" class="dv-btn" data-dv-op="toggle_snap">🧲 Snap (N)</button>
              <button type="button" class="dv-btn" data-dv-op="undo">↩️ Deshacer</button>
              <button type="button" class="dv-btn" data-dv-op="redo">↪️ Rehacer</button>
              <button type="button" class="dv-btn" data-dv-op="ripple_delete">🗑 Ripple Del</button>
              <button type="button" class="dv-btn" data-dv-op="zoom_fit">🔍 Ajustar</button>
            </div>
          </div>
        </section>

        <section class="dv-grid">
          <div class="dv-card">
            <h3>Marcadores YouTube (${st.markersLog.length})</h3>
            <div class="dv-markers">
              ${MARKERS.map(
                (m) =>
                  `<button type="button" class="dv-marker-btn" data-dv-marker="${m.color}" data-dv-note="${m.label}"><span class="dv-dot" style="background:${m.hex};"></span>${m.label}</button>`
              ).join('')}
            </div>
            ${
              st.markersLog.length > 0
                ? `<div class="dv-edit-ops">
                    <button type="button" class="dv-btn" id="dvCopyMarkersBtn">📋 Copiar lista</button>
                    <button type="button" class="dv-btn" id="dvClearMarkersBtn">Limpiar</button>
                  </div>`
                : ''
            }
          </div>

          <div class="dv-card">
            <h3>Estudio & Entrega</h3>
            <div class="dv-edit-ops">
              <button type="button" class="dv-btn dv-btn-primary" id="dvRenderBtn">🚀 Ir a Deliver / Render</button>
              <button type="button" class="dv-btn" id="dvStillBtn">📸 Capturar Still (Color)</button>
              <button type="button" class="dv-btn" data-dv-op="bypass_color">🎨 Comparar Color</button>
              <button type="button" class="dv-btn" data-dv-op="fullscreen">🖥 Pantalla Completa</button>
              <button type="button" class="dv-btn" data-dv-op="save_project">💾 Guardar (Ctrl+S)</button>
              <button type="button" class="dv-btn" id="dvVideosBtn">📁 Abrir Videos / OBS</button>
            </div>
          </div>
        </section>
        <div id="dvFactoryMount"></div>
      </div>
    `;

    this.root.querySelector('#dvBackBtn')?.addEventListener('click', () => store.goHome());
    this.root.querySelector('#dvLaunchBtn')?.addEventListener('click', () => {
      void store.triggerAction('davinci', 'launch');
    });
    this.root.querySelector('#dvFocusBtn')?.addEventListener('click', () => {
      void store.triggerAction('davinci', 'focus');
    });
    this.root.querySelector('#dvRenderBtn')?.addEventListener('click', () => {
      void store.triggerAction('davinci', 'start_render');
    });
    this.root.querySelector('#dvStillBtn')?.addEventListener('click', () => {
      void store.triggerAction('davinci', 'capture_still');
    });
    this.root.querySelector('#dvVideosBtn')?.addEventListener('click', () => {
      void store.triggerAction('davinci', 'open_videos_folder');
    });
    this.root.querySelector('#dvClearMarkersBtn')?.addEventListener('click', () => {
      void store.triggerAction('davinci', 'clear_markers_log');
    });
    this.root.querySelector('#dvCopyMarkersBtn')?.addEventListener('click', () => {
      const lines = st.markersLog
        .slice()
        .reverse()
        .map((m) => `• [${m.color}] ${m.label}`)
        .join('\n');
      navigator.clipboard
        ?.writeText(lines)
        .then(() => store.showToast('Lista de marcadores copiada'))
        .catch(() => store.showToast('No se pudo copiar', true));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-dv-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('davinci', 'switch_page', { page: btn.dataset.dvPage as DaVinciPage });
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-dv-t]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('davinci', 'transport', { action: btn.dataset.dvT as DaVinciTransportAction });
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-dv-op]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('davinci', 'edit_op', { op: btn.dataset.dvOp as DaVinciEditOp });
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-dv-marker]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void store.triggerAction('davinci', 'add_marker', {
          color: btn.dataset.dvMarker as DaVinciMarkerColor,
          note: btn.dataset.dvNote || 'Marcador',
        });
      });
    });

    renderDaVinciVideoFactory(
      this.root.querySelector('#dvFactoryMount'),
      store,
      st
    );
  }
}
