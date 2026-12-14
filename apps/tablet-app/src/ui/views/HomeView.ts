import type { AntigravityState, RecompState, SteamState, SystemState, YouTubeState } from '@artag/contracts';
import type { AppStore } from '../../application/AppStore';
import { getModuleIcon, ICONS } from '../icons';

export function renderHomeView(container: HTMLElement, store: AppStore): void {
  const state = store.getState();

  const wrapper = document.createElement('div');
  wrapper.className = 'home-view';

  const header = document.createElement('div');
  header.className = 'section-head';
  header.innerHTML = `
    <div>
      <h1 class="section-title">Módulos</h1>
      <p class="section-subtitle">Toca un módulo para abrirlo, enfocarlo en tu PC y desplegar sus controles</p>
    </div>
    <div class="bridge-pill ${state.telemetry?.bridgeConnected ? 'online' : 'offline'}">
      <span class="mini-dot"></span>
      ${state.telemetry?.bridgeConnected ? 'Extensión Navegador Activa' : 'Extensión Navegador Offline'}
    </div>
  `;
  wrapper.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'modules-grid';

  for (const mod of state.modules) {
    const card = document.createElement('button');
    card.className = 'module-card';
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
      <div class="module-icon">${getModuleIcon(mod.icon)}</div>
      <div class="module-meta">
        <span class="module-name">${escapeHtml(mod.name)}</span>
        <span class="module-sub">${escapeHtml(mod.subtitle)}</span>
      </div>
      ${liveBadge}
    `;

    card.onclick = () => {
      store.openModule(mod.id);
    };

    grid.appendChild(card);
  }

  // Slot visual para futuros módulos enchufables
  const placeholder = document.createElement('div');
  placeholder.className = 'module-card placeholder';
  placeholder.innerHTML = `
    <div class="module-icon">${ICONS.plus}</div>
    <div class="module-meta">
      <span class="module-name">Próximos Módulos</span>
      <span class="module-sub">Spotify, OBS, Discord, Sistema, IA...</span>
    </div>
  `;
  grid.appendChild(placeholder);

  wrapper.appendChild(grid);
  container.innerHTML = '';
  container.appendChild(wrapper);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
