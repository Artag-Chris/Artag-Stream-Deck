import type {
  AgentsState,
  CamerasState,
  DevicesState,
  MacrosState,
  ObsState,
  PersonalState,
  RecompState,
  StandbyState,
  ShareState,
  SteamState,
  SystemState,
  YouTubeState,
} from '@artag/contracts';
import type { AppStore } from '../../application/AppStore';
import { getModuleIcon, ICONS } from '../icons';

let activeDragCleanup: (() => void) | null = null;
let draggingActive = false;
let lastHomeSignature = '';

export function resetHomeRenderCache(): void {
  lastHomeSignature = '';
}

export function isHomeDragging(): boolean {
  return draggingActive;
}

function removeAllGhosts(): void {
  document.querySelectorAll('.drag-ghost').forEach((el) => el.remove());
  document.querySelectorAll('.module-card.drag-over').forEach((el) => {
    el.classList.remove('drag-over');
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderHomeView(container: HTMLElement, store: AppStore): void {
  // Never tear down the DOM while the user's finger is actively dragging a card
  if (draggingActive) return;
  removeAllGhosts();

  const state = store.getState();
  const rawModules = store.getOrderedModules();
  const hasSteam = rawModules.some((m) => m.id === 'steam');
  const hasRecomp = rawModules.some((m) => m.id === 'recomp');
  const hasPlaynite = rawModules.some((m) => m.id === 'playnite');
  const orderedModules = rawModules
    .filter((m) => {
      if (hasSteam && (m.id === 'recomp' || m.id === 'playnite')) return false;
      if (!hasSteam && hasRecomp && m.id === 'playnite') return false;
      return true;
    })
    .map((m) => {
      if (m.id === 'steam' || m.id === 'recomp' || m.id === 'playnite') {
        const count = [hasSteam, hasRecomp, hasPlaynite].filter(Boolean).length;
        return {
          ...m,
          name: 'Juegos',
          subtitle: count > 1 ? 'Steam, Recomp, Playnite y más' : m.name,
          accentColor: '#3b82f6',
        };
      }
      return m;
    });
  const activeProf = store.getActiveProfile();

  // Build render signature so background telemetry ticks don't destroy scroll momentum
  const sigParts: string[] = [
    String(state.reorderMode),
    state.connectionStatus,
    String(state.authNeeded),
    activeProf?.id ?? '',
    activeProf?.macAddress ?? '',
    String(Boolean(state.telemetry?.bridgeConnected)),
    ...orderedModules.map((m) => m.id),
  ];

  // Collect live badge texts quickly before building DOM
  const liveBadges: Record<string, string> = {};
  for (const mod of orderedModules) {
    let badge = '';
    if (mod.id === 'youtube') {
      const yt = state.moduleStates.youtube as YouTubeState | undefined;
      if (yt?.playing) badge = `<div class="live-chip playing">▶ ${escapeHtml(yt.title)}</div>`;
      else if (yt?.tabOpen) badge = `<div class="live-chip">Pestaña abierta</div>`;
    } else if (mod.id === 'steam' || mod.id === 'recomp') {
      const st = state.moduleStates.steam as SteamState | undefined;
      const rc = state.moduleStates.recomp as RecompState | undefined;
      if (st?.runningGames?.length) badge = `<div class="live-chip playing">🎮 ${escapeHtml(st.runningGames[0].name)}</div>`;
      else if (rc?.runningGames?.length) badge = `<div class="live-chip playing">🎮 ${escapeHtml(rc.runningGames[0].name)}</div>`;
      else if (st?.steamRunning) badge = `<div class="live-chip">Steam activo • ${st.games.length} juegos</div>`;
      else if (rc?.installedGames?.length) badge = `<div class="live-chip">${rc.installedGames.length} juegos Recomp</div>`;
    } else if (mod.id === 'system') {
      const sys = state.moduleStates.system as SystemState | undefined;
      if (sys?.metrics?.gpuTempC != null) badge = `<div class="live-chip">GPU ${sys.metrics.gpuTempC}°C • CPU ${sys.metrics.cpuPercent}%</div>`;
      else if (sys?.specs?.hostname) badge = `<div class="live-chip">${escapeHtml(sys.specs.hostname)}</div>`;
    } else if (mod.id === 'agents' || mod.id === 'antigravity') {
      const ag = (state.moduleStates.agents || state.moduleStates.antigravity) as AgentsState | undefined;
      const runningCount =
        ag?.harnesses?.reduce((sum, h) => sum + (h.runningCount || 0), 0) ||
        ag?.conversations?.filter((c) => c.runState === 'running').length ||
        0;
      const pendingCount = ag?.pendingRequests?.length || 0;
      if (pendingCount > 0) badge = `<div class="live-chip playing">⚡ ${pendingCount} solicitud${pendingCount > 1 ? 'es' : ''} pendiente${pendingCount > 1 ? 's' : ''}</div>`;
      else if (runningCount) badge = `<div class="live-chip playing">⚡ ${runningCount} tarea${runningCount > 1 ? 's' : ''} ejecutando</div>`;
      else if (ag?.harnesses?.length) {
        const connected = ag.harnesses.filter((h) => h.connected).length;
        badge = `<div class="live-chip">🤖 ${connected}/${ag.harnesses.length} agentes activos</div>`;
      } else if (ag?.conversations?.length) badge = `<div class="live-chip">${ag.conversations.length} conversaciones</div>`;
    } else if (mod.id === 'cameras') {
      const cs = state.moduleStates.cameras as CamerasState | undefined;
      if (cs?.armedCount) badge = `<div class="live-chip playing">🛡️ Vigilando (${cs.armedCount} armada${cs.armedCount > 1 ? 's' : ''})</div>`;
      else if (cs?.cameras?.length) badge = `<div class="live-chip">📹 ${cs.cameras.length} cámara${cs.cameras.length > 1 ? 's' : ''} lista${cs.cameras.length > 1 ? 's' : ''}</div>`;
    } else if (mod.id === 'macros') {
      const mc = state.moduleStates.macros as MacrosState | undefined;
      const lastRun = mc?.recentRuns?.[0];
      if (lastRun) badge = `<div class="live-chip${lastRun.success ? ' playing' : ''}">⚡ ${escapeHtml(lastRun.macroName)}</div>`;
      else if (mc?.macros?.length) badge = `<div class="live-chip">⚡ ${mc.macros.length} ${mc.macros.length === 1 ? 'botón listo' : 'botones listos'}</div>`;
    } else if (mod.id === 'obs') {
      const obs = state.moduleStates.obs as ObsState | undefined;
      if (obs?.streaming) badge = `<div class="live-chip playing">🔴 EN VIVO • ${escapeHtml(obs.streamTimecode)}</div>`;
      else if (obs?.recording) badge = `<div class="live-chip playing">⏺ Grabando • ${escapeHtml(obs.recordTimecode)}</div>`;
      else if (obs?.connected && obs.currentScene) badge = `<div class="live-chip">🎬 ${escapeHtml(obs.currentScene)}</div>`;
      else if (obs && !obs.wsEnabled) badge = `<div class="live-chip">Activar WebSocket</div>`;
      else if (obs && !obs.running) badge = `<div class="live-chip">OBS cerrado</div>`;
    } else if (mod.id === 'share') {
      const sh = state.moduleStates.share as ShareState | undefined;
      if (sh?.hubConnected) {
        const online = sh.devices.filter((d) => d.online).length;
        badge = `<div class="live-chip playing">🌐 ${online} online • ${sh.inbox.length} msg</div>`;
      } else {
        badge = `<div class="live-chip">Sin vincular</div>`;
      }
    } else if (mod.id === 'devices') {
      const ds = state.moduleStates.devices as DevicesState | undefined;
      if (ds?.alerts?.length) {
        badge = `<div class="live-chip playing">🔋 ${ds.alerts.length} alerta${ds.alerts.length > 1 ? 's' : ''} de batería</div>`;
      } else if (ds?.hosts?.length) {
        const count = ds.hosts.reduce((sum, h) => sum + h.peripherals.length, 0);
        badge = `<div class="live-chip">🔌 ${ds.hosts.length} eq • ${count} perif.</div>`;
      }
    } else if (mod.id === 'personal') {
      const ps = state.moduleStates.personal as PersonalState | undefined;
      if (ps?.authenticated) {
        const pending = ps.outreachStats?.pendingReview || 0;
        badge = pending
          ? `<div class="live-chip playing">💼 ${pending} por aprobar • ${ps.vacancies.length} vac.</div>`
          : `<div class="live-chip">💼 ${ps.vacancies.length} vacantes</div>`;
      } else {
        badge = `<div class="live-chip">Conectar atiende</div>`;
      }
    } else if (mod.id === 'standby') {
      const sb = state.moduleStates.standby as StandbyState | undefined;
      if (sb?.batteryWarning) {
        badge = `<div class="live-chip playing">⚠️ ${escapeHtml(sb.batteryWarning)}</div>`;
      } else if (sb?.config?.mode === 'ambient') {
        badge = `<div class="live-chip">💡 Luz RGB activa</div>`;
      } else {
        badge = `<div class="live-chip">🕒 Modo ${escapeHtml(sb?.config?.clockStyle || 'minimal')}</div>`;
      }
    }
    liveBadges[mod.id] = badge;
    sigParts.push(`${mod.id}:${badge}`);
  }

  // Structural signature: only rebuild full DOM when layout/modules/banners change.
  // Live badge text (CPU %, OBS timecode, etc.) is patched in-place so scroll NEVER resets!
  const structuralSignature = [
    String(state.reorderMode),
    state.connectionStatus,
    String(state.authNeeded),
    activeProf?.id ?? '',
    activeProf?.macAddress ?? '',
    ...orderedModules.map((m) => m.id),
  ].join('|');

  if (structuralSignature === lastHomeSignature && container.querySelector('.home-view')) {
    const bridgePill = container.querySelector<HTMLElement>('.bridge-pill');
    if (bridgePill) {
      const online = Boolean(state.telemetry?.bridgeConnected);
      bridgePill.className = `bridge-pill ${online ? 'online' : 'offline'}`;
      bridgePill.innerHTML = `<span class="mini-dot"></span>${
        online ? 'Extensión Navegador Activa' : 'Extensión Navegador Offline'
      }`;
    }
    for (const mod of orderedModules) {
      const card = container.querySelector<HTMLElement>(`.module-card[data-module-id="${CSS.escape(mod.id)}"]`);
      if (!card) continue;
      const html = liveBadges[mod.id] || '';
      const existing = card.querySelector('.live-chip');
      if (!html) {
        existing?.remove();
      } else if (existing) {
        if (existing.outerHTML !== html) {
          existing.outerHTML = html;
        }
      } else {
        card.insertAdjacentHTML('beforeend', html);
      }
    }
    return;
  }
  lastHomeSignature = structuralSignature;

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
      <button type="button" class="chip-btn" id="homeQuickMoonlightBtn" title="Abrir Moonlight (Sunshine) directamente para desbloquear o ver el PC" style="background:rgba(16,185,129,0.18);border-color:rgba(16,185,129,0.55);color:#6ee7b7;">
        <span>📱 Moonlight</span>
      </button>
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

  header.querySelector('#homeQuickMoonlightBtn')?.addEventListener('click', () => {
    store.openMoonlightStream();
  });

  header.querySelector('#toggleReorderBtn')?.addEventListener('click', () => {
    store.setReorderMode(!store.getState().reorderMode);
  });

  if (state.connectionStatus !== 'connected' && state.authNeeded && activeProf) {
    const pairBanner = document.createElement('div');
    pairBanner.className = 'steam-running-banner';
    pairBanner.style.borderColor = 'rgba(250, 204, 21, 0.6)';
    pairBanner.style.background = 'linear-gradient(90deg, rgba(234, 179, 8, 0.2), rgba(99, 102, 241, 0.14))';
    pairBanner.innerHTML = `
      <div class="srb-info">
        <span class="srb-dot" style="background:#facc15;box-shadow:0 0 10px #facc15;"></span>
        <div>
          <div class="srb-label" style="color:#fde047;">PC Encendido • Falta Vincular</div>
          <div class="srb-name">${escapeHtml(activeProf.name)} responde en red</div>
        </div>
      </div>
      <button type="button" class="modal-btn primary" id="homePairPcBtn">🔑 Vincular (6 dígitos)</button>
    `;
    pairBanner.querySelector('#homePairPcBtn')?.addEventListener('click', async () => {
      const code = prompt(`Ingresa un código nuevo de 6 dígitos generado en "${activeProf.name}":`);
      if (code) {
        const deviceName = /Mobile|Android/i.test(navigator.userAgent) ? 'Android Mobile' : 'Tablet Deck';
        await store.pairProfileWithCode(activeProf.id, code, deviceName);
      }
    });
    wrapper.appendChild(pairBanner);
  } else if (state.connectionStatus !== 'connected' && activeProf?.macAddress) {
    const wolBanner = document.createElement('div');
    wolBanner.className = 'steam-running-banner';
    wolBanner.style.borderColor = 'rgba(56, 189, 248, 0.55)';
    wolBanner.style.background = 'linear-gradient(90deg, rgba(14, 165, 233, 0.18), rgba(99, 102, 241, 0.14))';
    wolBanner.innerHTML = `
      <div class="srb-info">
        <span class="srb-dot" style="background:#38bdf8;box-shadow:0 0 10px #38bdf8;"></span>
        <div>
          <div class="srb-label" style="color:#7dd3fc;">PC Apagado o Suspendido</div>
          <div class="srb-name">${escapeHtml(activeProf.name)} (${escapeHtml(activeProf.macAddress)})</div>
        </div>
      </div>
      <button type="button" class="modal-btn primary" id="homeWakePcBtn">⚡ Encender PC</button>
    `;
    wolBanner.querySelector('#homeWakePcBtn')?.addEventListener('click', () => {
      void store.wakeProfilePc(activeProf.id);
    });
    wrapper.appendChild(wolBanner);
  }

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
    } else if (mod.id === 'steam' || mod.id === 'recomp') {
      const st = state.moduleStates.steam as SteamState | undefined;
      const rc = state.moduleStates.recomp as RecompState | undefined;
      if (st?.runningGames?.length) {
        liveBadge = `<div class="live-chip playing">🎮 ${escapeHtml(st.runningGames[0].name)}</div>`;
      } else if (rc?.runningGames?.length) {
        liveBadge = `<div class="live-chip playing">🎮 ${escapeHtml(rc.runningGames[0].name)}</div>`;
      } else if (st?.steamRunning) {
        liveBadge = `<div class="live-chip">Steam activo • ${st.games.length} juegos</div>`;
      } else if (rc?.installedGames?.length) {
        liveBadge = `<div class="live-chip">${rc.installedGames.length} juegos Recomp</div>`;
      }
    } else if (mod.id === 'system') {
      const sys = state.moduleStates.system as SystemState | undefined;
      if (sys?.metrics?.gpuTempC != null) {
        liveBadge = `<div class="live-chip">GPU ${sys.metrics.gpuTempC}°C • CPU ${sys.metrics.cpuPercent}%</div>`;
      } else if (sys?.specs?.hostname) {
        liveBadge = `<div class="live-chip">${escapeHtml(sys.specs.hostname)}</div>`;
      }
    } else if (mod.id === 'agents' || mod.id === 'antigravity') {
      const ag = (state.moduleStates.agents ||
        state.moduleStates.antigravity) as AgentsState | undefined;
      const runningCount =
        ag?.harnesses?.reduce((sum, h) => sum + (h.runningCount || 0), 0) ||
        ag?.conversations?.filter((c) => c.runState === 'running').length ||
        0;
      const pendingCount = ag?.pendingRequests?.length || 0;
      if (pendingCount > 0) {
        liveBadge = `<div class="live-chip playing">⚡ ${pendingCount} solicitud${pendingCount > 1 ? 'es' : ''} pendiente${pendingCount > 1 ? 's' : ''}</div>`;
      } else if (runningCount) {
        liveBadge = `<div class="live-chip playing">⚡ ${runningCount} tarea${runningCount > 1 ? 's' : ''} ejecutando</div>`;
      } else if (ag?.harnesses?.length) {
        const connected = ag.harnesses.filter((h) => h.connected).length;
        liveBadge = `<div class="live-chip">🤖 ${connected}/${ag.harnesses.length} agentes activos</div>`;
      } else if (ag?.conversations?.length) {
        liveBadge = `<div class="live-chip">${ag.conversations.length} conversaciones</div>`;
      }
    } else if (mod.id === 'cameras') {
      const cs = state.moduleStates.cameras as CamerasState | undefined;
      if (cs?.armedCount) {
        liveBadge = `<div class="live-chip playing">🛡️ Vigilando (${cs.armedCount} armada${cs.armedCount > 1 ? 's' : ''})</div>`;
      } else if (cs?.cameras?.length) {
        liveBadge = `<div class="live-chip">📹 ${cs.cameras.length} cámara${cs.cameras.length > 1 ? 's' : ''} lista${cs.cameras.length > 1 ? 's' : ''}</div>`;
      }
    } else if (mod.id === 'macros') {
      const mc = state.moduleStates.macros as MacrosState | undefined;
      const lastRun = mc?.recentRuns?.[0];
      if (lastRun) {
        liveBadge = `<div class="live-chip${lastRun.success ? ' playing' : ''}">⚡ ${escapeHtml(lastRun.macroName)}</div>`;
      } else if (mc?.macros?.length) {
        liveBadge = `<div class="live-chip">⚡ ${mc.macros.length} ${mc.macros.length === 1 ? 'botón listo' : 'botones listos'}</div>`;
      }
    } else if (mod.id === 'obs') {
      const obs = state.moduleStates.obs as ObsState | undefined;
      if (obs?.streaming) {
        liveBadge = `<div class="live-chip playing">🔴 EN VIVO • ${escapeHtml(obs.streamTimecode)}</div>`;
      } else if (obs?.recording) {
        liveBadge = `<div class="live-chip playing">⏺ Grabando • ${escapeHtml(obs.recordTimecode)}</div>`;
      } else if (obs?.connected && obs.currentScene) {
        liveBadge = `<div class="live-chip">🎬 ${escapeHtml(obs.currentScene)}</div>`;
      } else if (obs && !obs.wsEnabled) {
        liveBadge = `<div class="live-chip">Activar WebSocket</div>`;
      } else if (obs && !obs.running) {
        liveBadge = `<div class="live-chip">OBS cerrado</div>`;
      }
    } else if (mod.id === 'devices') {
      const ds = state.moduleStates.devices as DevicesState | undefined;
      if (ds?.alerts?.length) {
        liveBadge = `<div class="live-chip playing">🔋 ${ds.alerts.length} alerta${ds.alerts.length > 1 ? 's' : ''} de batería</div>`;
      } else if (ds?.hosts?.length) {
        const count = ds.hosts.reduce((sum, h) => sum + h.peripherals.length, 0);
        liveBadge = `<div class="live-chip">🔌 ${ds.hosts.length} eq • ${count} perif.</div>`;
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

    attachTouchDragHandlers(card, mod.id, container, store);
    grid.appendChild(card);
  }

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

function attachTouchDragHandlers(
  card: HTMLElement,
  moduleId: string,
  container: HTMLElement,
  store: AppStore
): void {
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let didDrag = false;

  card.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (draggingActive) return;

    const startX = e.clientX;
    const startY = e.clientY;
    didDrag = false;

    const beginDrag = (curX: number, curY: number) => {
      if (activeDragCleanup) activeDragCleanup();
      removeAllGhosts();

      draggingActive = true;
      didDrag = true;

      const rect = card.getBoundingClientRect();
      const offsetX = curX - rect.left;
      const offsetY = curY - rect.top;
      let lastTargetId: string | null = null;

      const ghost = card.cloneNode(true) as HTMLElement;
      ghost.className = 'module-card drag-ghost';
      ghost.style.width = `${rect.width}px`;
      ghost.style.height = `${rect.height}px`;
      ghost.style.left = `${rect.left}px`;
      ghost.style.top = `${rect.top}px`;
      document.body.appendChild(ghost);

      card.classList.add('dragging-source');
      if (navigator.vibrate) navigator.vibrate(22);

      const onWindowMove = (ev: PointerEvent) => {
        ev.preventDefault();
        ghost.style.left = `${ev.clientX - offsetX}px`;
        ghost.style.top = `${ev.clientY - offsetY}px`;

        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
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
      };

      const finish = (commit: boolean) => {
        window.removeEventListener('pointermove', onWindowMove);
        window.removeEventListener('pointerup', onWindowUp);
        window.removeEventListener('pointercancel', onWindowCancel);
        activeDragCleanup = null;

        const dropId = lastTargetId;
        ghost.remove();
        removeAllGhosts();
        card.classList.remove('dragging-source');
        draggingActive = false;

        if (commit && dropId && dropId !== moduleId) {
          store.reorderModules(moduleId, dropId);
        } else {
          renderHomeView(container, store);
        }
      };

      const onWindowUp = () => finish(true);
      const onWindowCancel = () => finish(false);

      activeDragCleanup = () => finish(false);
      window.addEventListener('pointermove', onWindowMove, { passive: false });
      window.addEventListener('pointerup', onWindowUp);
      window.addEventListener('pointercancel', onWindowCancel);
    };

    if (store.getState().reorderMode) {
      beginDrag(startX, startY);
    } else {
      const cancelPress = () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        window.removeEventListener('pointermove', onEarlyMove);
        window.removeEventListener('pointerup', cancelPress);
        window.removeEventListener('pointercancel', cancelPress);
      };

      const onEarlyMove = (ev: PointerEvent) => {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 12) {
          cancelPress();
        }
      };

      longPressTimer = setTimeout(() => {
        cancelPress();
        beginDrag(startX, startY);
      }, 360);

      window.addEventListener('pointermove', onEarlyMove);
      window.addEventListener('pointerup', cancelPress);
      window.addEventListener('pointercancel', cancelPress);
    }
  });

  card.addEventListener('click', (e) => {
    if (didDrag || draggingActive || store.getState().reorderMode) {
      e.preventDefault();
      didDrag = false;
      return;
    }
    if (moduleId === 'steam' || moduleId === 'recomp' || moduleId === 'playnite') {
      store.openModule('games');
      return;
    }
    store.openModule(moduleId);
  });
}
