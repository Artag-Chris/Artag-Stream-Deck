import './ui/styles/main.css';
import { WebSocketDeckClient } from './infrastructure/WebSocketDeckClient';
import { AppStore } from './application/AppStore';
import { ICONS } from './ui/icons';
import { renderHomeView } from './ui/views/HomeView';
import { YouTubeViewController } from './ui/views/modules/YouTubeView';
import { SteamViewController } from './ui/views/modules/SteamView';
import { RecompViewController } from './ui/views/modules/RecompView';
import { SystemViewController } from './ui/views/modules/SystemView';
import { AntigravityViewController } from './ui/views/modules/AntigravityView';

const appRoot = document.getElementById('app')!;

appRoot.innerHTML = `
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="status-dot" id="statusDot"></span>
        <span class="brand-title">Artag Stream Deck</span>
        <button class="host-badge host-btn" id="hostBadge" title="Cambiar PC">Conectando...</button>
      </div>

      <div class="telemetry">
        <div class="metric">
          <span class="metric-label">CPU</span>
          <div class="metric-bar"><div class="metric-fill cpu" id="cpuBar"></div></div>
          <span class="metric-val" id="cpuVal">--%</span>
        </div>
        <div class="metric">
          <span class="metric-label">RAM</span>
          <div class="metric-bar"><div class="metric-fill ram" id="ramBar"></div></div>
          <span class="metric-val" id="ramVal">--%</span>
        </div>
        <div class="clock" id="clock">--:--</div>
        <button class="icon-btn" id="settingsBtn" title="Gestionar PCs y dominios">
          ${ICONS.settings}
        </button>
      </div>
    </header>

    <main class="main-content" id="mainContent"></main>
  </div>

  <div class="toast" id="toast"></div>

  <div class="ag-alert-banner" id="agAlertBanner">
    <div class="ag-alert-info">
      <span class="ag-alert-badge">✅ Tarea terminada</span>
      <strong id="agAlertTitle">-</strong>
    </div>
    <div class="ag-alert-actions">
      <button type="button" class="modal-btn primary" id="agAlertOpenBtn">Abrir Antigravity</button>
      <button type="button" class="modal-btn" id="agAlertDismissBtn">OK</button>
    </div>
  </div>

  <div class="modal-backdrop" id="settingsModal">
    <div class="modal modal-wide">
      <div class="modal-head-row">
        <h2>Mis PCs y Servidores</h2>
        <button type="button" class="modal-btn" id="closeSettings">Cerrar</button>
      </div>
      <p>Cambia de PC en 1 toque o agrega una IP local (<code>192.168.x.x:3030</code>) o dominio remoto (<code>https://mi-pc.dominio.com</code>).</p>

      <div class="pc-profiles-list" id="pcProfilesList"></div>

      <form class="add-pc-form" id="settingsForm">
        <h3>Agregar nuevo PC</h3>
        <div class="add-pc-row">
          <input type="text" id="pcNameInput" placeholder="Nombre (ej: Portátil, Oficina)" required />
          <input type="text" id="hostInput" placeholder="IP:puerto o dominio (https://...)" required />
        </div>
        <div class="add-pc-row">
          <input type="password" id="tokenInput" placeholder="Token de acceso (opcional, para dominio remoto)" />
          <button type="submit" class="modal-btn primary">Guardar y Conectar</button>
        </div>
      </form>
    </div>
  </div>
`;

const statusDot = document.getElementById('statusDot')!;
const hostBadge = document.getElementById('hostBadge')!;
const cpuBar = document.getElementById('cpuBar')!;
const cpuVal = document.getElementById('cpuVal')!;
const ramBar = document.getElementById('ramBar')!;
const ramVal = document.getElementById('ramVal')!;
const clockEl = document.getElementById('clock')!;
const mainContent = document.getElementById('mainContent')!;
const toastEl = document.getElementById('toast')!;
const agAlertBanner = document.getElementById('agAlertBanner')!;
const agAlertTitle = document.getElementById('agAlertTitle')!;
const agAlertOpenBtn = document.getElementById('agAlertOpenBtn')!;
const agAlertDismissBtn = document.getElementById('agAlertDismissBtn')!;
const settingsBtn = document.getElementById('settingsBtn')!;
const settingsModal = document.getElementById('settingsModal')!;
const settingsForm = document.getElementById('settingsForm') as HTMLFormElement;
const pcNameInput = document.getElementById('pcNameInput') as HTMLInputElement;
const hostInput = document.getElementById('hostInput') as HTMLInputElement;
const tokenInput = document.getElementById('tokenInput') as HTMLInputElement;
const pcProfilesList = document.getElementById('pcProfilesList')!;
const closeSettings = document.getElementById('closeSettings')!;

function updateClock(): void {
  clockEl.textContent = new Date().toLocaleTimeString('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
  });
}
updateClock();
setInterval(updateClock, 10000);

const client = new WebSocketDeckClient();
const store = new AppStore(client);
const ytView = new YouTubeViewController();
const steamView = new SteamViewController();
const recompView = new RecompViewController();
const systemView = new SystemViewController();
const antigravityView = new AntigravityViewController();

let mountedView: string | null = null;

function renderProfilesModal(): void {
  const s = store.getState();
  pcProfilesList.innerHTML = '';
  for (const prof of s.profiles) {
    const isActive = prof.id === s.activeProfileId;
    const row = document.createElement('div');
    row.className = 'pc-profile-item' + (isActive ? ' active' : '');
    row.innerHTML = `
      <div class="pc-prof-meta">
        <strong>${escapeHtml(prof.name)}</strong>
        <span>${escapeHtml(prof.address)}${prof.token ? ' • 🔒 Token' : ''}</span>
      </div>
      <div class="pc-prof-actions">
        ${
          isActive
            ? `<span class="pc-active-pill">${s.connectionStatus === 'connected' ? 'Conectado' : 'Activo'}</span><button type="button" class="modal-btn" data-reconnect="${escapeHtml(prof.id)}">↻</button>`
            : `<button type="button" class="modal-btn primary" data-select="${escapeHtml(prof.id)}">Conectar</button>`
        }
        ${
          s.profiles.length > 1
            ? `<button type="button" class="modal-btn danger-btn" data-del="${escapeHtml(prof.id)}">✕</button>`
            : ''
        }
      </div>
    `;
    row.querySelector<HTMLButtonElement>('[data-select]')?.addEventListener('click', () => {
      store.selectProfile(prof.id);
    });
    row.querySelector<HTMLButtonElement>('[data-reconnect]')?.addEventListener('click', () => {
      store.reconnectActiveProfile();
    });
    row.querySelector<HTMLButtonElement>('[data-del]')?.addEventListener('click', () => {
      if (confirm(`¿Eliminar "${prof.name}" de tus PCs guardados?`)) {
        store.deleteProfile(prof.id);
      }
    });
    pcProfilesList.appendChild(row);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render(): void {
  const s = store.getState();
  const activeProf = store.getActiveProfile();

  statusDot.className = `status-dot ${s.connectionStatus}`;
  if (s.connectionStatus === 'connected' && s.telemetry) {
    hostBadge.textContent = `${activeProf?.name || s.telemetry.hostname} • ${s.telemetry.ramUsedGb}/${s.telemetry.ramTotalGb} GB`;
    cpuBar.style.width = `${s.telemetry.cpu}%`;
    cpuVal.textContent = `${s.telemetry.cpu}%`;
    ramBar.style.width = `${s.telemetry.ramPercent}%`;
    ramVal.textContent = `${s.telemetry.ramPercent}%`;
  } else if (s.connectionStatus === 'connecting') {
    hostBadge.textContent = `Conectando a ${activeProf?.name || s.serverHost}...`;
  } else {
    hostBadge.textContent = `Sin conexión (${activeProf?.name || s.serverHost})`;
  }

  if (s.toast) {
    toastEl.textContent = s.toast.message;
    toastEl.className = 'toast show' + (s.toast.isError ? ' error' : '');
  } else {
    toastEl.classList.remove('show');
  }

  if (s.activeAlert) {
    agAlertTitle.textContent = s.activeAlert.title;
    agAlertBanner.classList.add('show');
  } else {
    agAlertBanner.classList.remove('show');
  }

  settingsModal.classList.toggle('open', s.settingsOpen);
  if (s.settingsOpen) {
    renderProfilesModal();
  }

  if (s.activeView === 'home') {
    mountedView = 'home';
    renderHomeView(mainContent, store);
  } else if (s.activeView === 'youtube') {
    if (mountedView !== 'youtube') {
      mountedView = 'youtube';
      ytView.mount(mainContent, store);
    } else {
      ytView.update(store);
    }
  } else if (s.activeView === 'steam') {
    if (mountedView !== 'steam') {
      mountedView = 'steam';
      steamView.mount(mainContent, store);
    } else {
      steamView.update(store);
    }
  } else if (s.activeView === 'recomp') {
    if (mountedView !== 'recomp') {
      mountedView = 'recomp';
      recompView.mount(mainContent, store);
    } else {
      recompView.update(store);
    }
  } else if (s.activeView === 'system') {
    if (mountedView !== 'system') {
      mountedView = 'system';
      systemView.mount(mainContent, store);
    } else {
      systemView.update(store);
    }
  } else if (s.activeView === 'antigravity') {
    if (mountedView !== 'antigravity') {
      mountedView = 'antigravity';
      antigravityView.mount(mainContent, store);
    } else {
      antigravityView.update(store);
    }
  }
}

const openSettings = () => store.setSettingsOpen(true);
settingsBtn.addEventListener('click', openSettings);
hostBadge.addEventListener('click', openSettings);

closeSettings.addEventListener('click', () => store.setSettingsOpen(false));
settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) store.setSettingsOpen(false);
});

settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  store.addProfile(pcNameInput.value, hostInput.value, tokenInput.value);
  settingsForm.reset();
});

agAlertOpenBtn.addEventListener('click', () => {
  store.dismissAlert();
  store.openModule('antigravity');
});
agAlertDismissBtn.addEventListener('click', () => {
  store.dismissAlert();
});

store.subscribe(render);
render();
store.start();
