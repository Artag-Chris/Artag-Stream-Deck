import type {
  AntigravityState,
  RecompState,
  SteamState,
  SystemState,
  YouTubeState,
} from '@artag/contracts';
import type { AppStore } from '../../application/AppStore';
import { getModuleIcon, ICONS } from '../icons';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderHomeView(container: HTMLElement, store: AppStore): void {
  const state = store.getState();
  const orderedModules = store.getOrderedModules();

  const wrapper = document.createElement('div');
  wrapper.className = 'home-view' + (state.reorderMode ? ' reorder-active' : '');

  const header = document.createElement('div');
  header.className = 'section-head';
  header.innerHTML = `
    <div>
      <h1 class="section-title">Módulos</h1>
      <p class="section-subtitle">${
        state.reorderMode
          ? 'Arrastra las tarjetas para reordenarlas — se guarda automáticamente'
          : 'Toca un módulo para abrirlo o mantén presionado para moverlo'
      }</p>
    </div>
    <div class="home-head-actions">
      <button type="button" class="chip-btn reorder-toggle-btn ${state.reorderMode ? 'active' : ''}" id="toggleReorderBtn">
        <span>${state.reorderMode ? '✓ Listo' : '⠿ Ordenar'}</span>
      </button>
      <div class="bridge-pill ${state.telemetry?.bridgeConnected ? 'online' : 'offline'}">
        <span class="mini-dot"></span>
        ${state.telemetry?.bridgeConnected ? 'Extensión Navegador Activa' : 'Extensión Navegador Offline'}
      </div>
    </div>
  `;
  wrapper.appendChild(header);

  header.querySelector('#toggleReorderBtn')?.addEventListener('click', () => {
    store.setReorderMode(!store.getState().reorderMode);
  });

  const grid = document.createElement('div');
  grid.className = 'modules-grid';

  for (const mod of orderedModules) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'module-card';
    card.dataset.moduleId = mod.id;
    card.style.setProperty('--accent', mod.accentColor || '#6366f1');

    let liveBadge = '';
    if (mod.id === 'youtube') {
      const yt = state.moduleStates.youtube as YouTubeState | undefined;
      if (yt?.playing) {
        liveBadge = `<div class="live-chip playing">▶ ${escapeHtml(yt.title)}</div>`;
      } else if (yt?.tabOpen) {
        liveBadge = `<div class="live-chip">Pestaña abierta</div>`;
      }
    } else if (mod.id === 'steam') {
      const st = state.moduleStates.steam as SteamState | undefined;
      if (st?.runningGames?.length) {
        liveBadge = `<div class="live-chip playing">🎮 ${escapeHtml(st.runningGames[0].name)}</div>`;
      } else if (st?.steamRunning) {
        liveBadge = `<div class="live-chip">Steam activo • ${st.games.length} juegos</div>`;
      }
    } else if (mod.id === 'recomp') {
      const rc = state.moduleStates.recomp as RecompState | undefined;
      if (rc?.runningGames?.length) {
        liveBadge = `<div class="live-chip playing">🎮 ${escapeHtml(rc.runningGames[0].name)}</div>`;
      } else if (rc?.installedGames?.length) {
        liveBadge = `<div class="live-chip">${rc.installedGames.length} instalados • ${rc.profile?.username || 'Local'}</div>`;
      }
    } else if (mod.id === 'system') {
      const sys = state.moduleStates.system as SystemState | undefined;
      if (sys?.metrics?.gpuTempC != null) {
        liveBadge = `<div class="live-chip">GPU ${sys.metrics.gpuTempC}°C • CPU ${sys.metrics.cpuPercent}%</div>`;
      } else if (sys?.specs?.hostname) {
        liveBadge = `<div class="live-chip">${escapeHtml(sys.specs.hostname)}</div>`;
      }
    } else if (mod.id === 'antigravity') {
      const ag = state.moduleStates.antigravity as AntigravityState | undefined;
      if (ag?.runningCount) {
        liveBadge = `<div class="live-chip playing">⚡ ${ag.runningCount} tarea${ag.runningCount > 1 ? 's' : ''} ejecutando</div>`;
      } else if (ag?.conversations?.length) {
        liveBadge = `<div class="live-chip">${ag.conversations.length} conversaciones</div>`;
      }
    }

    card.innerHTML = `
      <span class="drag-handle" aria-hidden="true">⠿</span>
      <div class="module-icon">${getModuleIcon(mod.icon)}</div>
      <div class="module-meta">
        <span class="module-name">${escapeHtml(mod.name)}</span>
        <span class="module-sub">${escapeHtml(mod.subtitle)}</span>
      </div>
      ${liveBadge}
    `;

    attachTouchDragHandlers(card, mod.id, store);
    grid.appendChild(card);
  }

  // Slot visual para futuros módulos enchufables
  const placeholder = document.createElement('div');
  placeholder.className = 'module-card placeholder';
  placeholder.innerHTML = `
    <div class="module-icon">${ICONS.plus}</div>
    <div class="module-meta">
      <span class="module-name">Próximos Módulos</span>
      <span class="module-sub">Spotify, OBS, Discord...</span>
    </div>
  `;
  grid.appendChild(placeholder);

  wrapper.appendChild(grid);
  container.innerHTML = '';
  container.appendChild(wrapper);
}

function attachTouchDragHandlers(card: HTMLElement, moduleId: string, store: AppStore): void {
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let dragging = false;
  let didDrag = false;
  let ghost: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;
  let offsetX = 0;
  let offsetY = 0;
  let lastTargetId: string | null = null;

  const startDrag = (clientX: number, clientY: number) => {
    dragging = true;
    didDrag = true;
    const rect = card.getBoundingClientRect();
    offsetX = clientX - rect.left;
    offsetY = clientY - rect.top;

    ghost = card.cloneNode(true) as HTMLElement;
    ghost.className = 'module-card drag-ghost';
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    document.body.appendChild(ghost);

    card.classList.add('dragging-source');
    if (navigator.vibrate) navigator.vibrate(22);
  };

  const cleanup = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    if (ghost) {
      ghost.remove();
      ghost = null;
    }
    card.classList.remove('dragging-source');
    document.querySelectorAll('.module-card.drag-over').forEach((el) => {
      el.classList.remove('drag-over');
    });
    dragging = false;
    lastTargetId = null;
  };

  card.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    startX = e.clientX;
    startY = e.clientY;
    didDrag = false;

    const isReorderMode = store.getState().reorderMode;
    if (isReorderMode) {
      card.setPointerCapture(e.pointerId);
      startDrag(e.clientX, e.clientY);
    } else {
      longPressTimer = setTimeout(() => {
        try {
          card.setPointerCapture(e.pointerId);
        } catch {}
        startDrag(startX, startY);
      }, 360);
    }
  });

  card.addEventListener('pointermove', (e: PointerEvent) => {
    if (!dragging) {
      if (longPressTimer && Math.hypot(e.clientX - startX, e.clientY - startY) > 12) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      return;
    }

    e.preventDefault();
    if (ghost) {
      ghost.style.left = `${e.clientX - offsetX}px`;
      ghost.style.top = `${e.clientY - offsetY}px`;
    }

    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const targetCard = hit?.closest<HTMLElement>('.module-card[data-module-id]');
    const targetId = targetCard?.dataset.moduleId || null;

    document.querySelectorAll('.module-card.drag-over').forEach((el) => {
      el.classList.remove('drag-over');
    });

    if (targetCard && targetId && targetId !== moduleId) {
      targetCard.classList.add('drag-over');
      lastTargetId = targetId;
    } else {
      lastTargetId = null;
    }
  });

  const finishDrag = () => {
    const dropTarget = lastTargetId;
    const wasDragging = dragging;
    cleanup();
    if (wasDragging && dropTarget && dropTarget !== moduleId) {
      store.reorderModules(moduleId, dropTarget);
    }
  };

  card.addEventListener('pointerup', finishDrag);
  card.addEventListener('pointercancel', cleanup);

  card.addEventListener('click', (e) => {
    if (didDrag || store.getState().reorderMode) {
      e.preventDefault();
      didDrag = false;
      return;
    }
    store.openModule(moduleId);
  });
}
