import './ui/styles/main.css';
import { WebSocketDeckClient } from './infrastructure/WebSocketDeckClient';
import { AppStore } from './application/AppStore';
import { ICONS } from './ui/icons';
import { renderHomeView } from './ui/views/HomeView';
import { YouTubeViewController } from './ui/views/modules/YouTubeView';
import { SteamViewController } from './ui/views/modules/SteamView';
import { RecompViewController } from './ui/views/modules/RecompView';

const appRoot = document.getElementById('app')!;

appRoot.innerHTML = `
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="status-dot" id="statusDot"></span>
        <span class="brand-title">Artag Stream Deck</span>
        <span class="host-badge" id="hostBadge">Conectando...</span>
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
        <button class="icon-btn" id="settingsBtn" title="Configurar servidor PC">
          ${ICONS.settings}
        </button>
      </div>
    </header>

    <main class="main-content" id="mainContent"></main>
  </div>

  <div class="toast" id="toast"></div>

  <div class="modal-backdrop" id="settingsModal">
    <form class="modal" id="settingsForm">
      <h2>Conexión al PC</h2>
      <p>Ingresa la IP local y puerto del servidor Artag Stream Deck en tu PC Windows.</p>
      <input type="text" id="hostInput" placeholder="192.168.80.11:3030" required />
      <div class="modal-actions">
        <button type="button" class="modal-btn" id="closeSettings">Cancelar</button>
        <button type="submit" class="modal-btn primary">Guardar y Conectar</button>
      </div>
    </form>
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
const settingsBtn = document.getElementById('settingsBtn')!;
const settingsModal = document.getElementById('settingsModal')!;
const settingsForm = document.getElementById('settingsForm') as HTMLFormElement;
const hostInput = document.getElementById('hostInput') as HTMLInputElement;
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

let mountedView: string | null = null;

function render(): void {
  const s = store.getState();

  statusDot.className = `status-dot ${s.connectionStatus}`;
  if (s.connectionStatus === 'connected' && s.telemetry) {
    hostBadge.textContent = `${s.telemetry.hostname} • ${s.telemetry.ramUsedGb}/${s.telemetry.ramTotalGb} GB`;
    cpuBar.style.width = `${s.telemetry.cpu}%`;
    cpuVal.textContent = `${s.telemetry.cpu}%`;
    ramBar.style.width = `${s.telemetry.ramPercent}%`;
    ramVal.textContent = `${s.telemetry.ramPercent}%`;
  } else if (s.connectionStatus === 'connecting') {
    hostBadge.textContent = `Conectando a ${s.serverHost}...`;
  } else {
    hostBadge.textContent = `Sin conexión (${s.serverHost})`;
  }

  if (s.toast) {
    toastEl.textContent = s.toast.message;
    toastEl.className = 'toast show' + (s.toast.isError ? ' error' : '');
  } else {
    toastEl.classList.remove('show');
  }

  settingsModal.classList.toggle('open', s.settingsOpen);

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
  }
}

settingsBtn.addEventListener('click', () => {
  hostInput.value = store.getState().serverHost;
  store.setSettingsOpen(true);
});

closeSettings.addEventListener('click', () => store.setSettingsOpen(false));
settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) store.setSettingsOpen(false);
});

settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  store.setServerHost(hostInput.value);
});

store.subscribe(render);
render();
store.start();
