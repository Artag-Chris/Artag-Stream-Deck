import './ui/styles/main.css';
import { WebSocketDeckClient } from './infrastructure/WebSocketDeckClient';
import { AppStore } from './application/AppStore';
import { ICONS } from './ui/icons';
import { renderHomeView, resetHomeRenderCache } from './ui/views/HomeView';
import { DirectShareHubClient, guessAndroidDeviceName } from './infrastructure/DirectShareHubClient';
import { PairedDevicesPanel } from './ui/components/PairedDevicesPanel';

interface ModuleViewController {
  mount(container: HTMLElement, store: AppStore): void;
  update(store: AppStore): void;
  unmount?(container?: HTMLElement): void;
}

interface ShareViewLike extends ModuleViewController {
  setDirectClient(client: DirectShareHubClient): void;
  uploadExternalFile(file: File): void;
}

const VIEW_ALIASES: Record<string, string> = {
  antigravity: 'agents',
  steam: 'games',
  recomp: 'games',
  playnite: 'games',
};

const directShare = new DirectShareHubClient();

const VIEW_LOADERS: Record<string, () => Promise<ModuleViewController>> = {
  youtube: async () => new (await import('./ui/views/modules/YouTubeView')).YouTubeViewController(),
  games: async () => new (await import('./ui/views/modules/GamesView')).GamesViewController(),
  steam: async () => new (await import('./ui/views/modules/SteamView')).SteamViewController(),
  recomp: async () => new (await import('./ui/views/modules/RecompView')).RecompViewController(),
  playnite: async () => new (await import('./ui/views/modules/PlayniteView')).PlayniteViewController(),
  system: async () => new (await import('./ui/views/modules/SystemView')).SystemViewController(),
  agents: async () => new (await import('./ui/views/modules/AgentsView')).AgentsViewController(),
  cameras: async () => new (await import('./ui/views/modules/CamerasView')).CamerasViewController(),
  macros: async () => new (await import('./ui/views/modules/MacrosView')).MacrosViewController(),
  obs: async () => new (await import('./ui/views/modules/ObsView')).ObsViewController(),
  share: async () => {
    const view = new (await import('./ui/views/modules/ShareView')).ShareViewController();
    view.setDirectClient(directShare);
    return view;
  },
  devices: async () => new (await import('./ui/views/modules/DevicesView')).DevicesViewController(),
  personal: async () => new (await import('./ui/views/modules/PersonalView')).PersonalViewController(),
  standby: async () => new (await import('./ui/views/modules/StandbyView')).StandbyViewController(),
  alerts: async () => new (await import('./ui/views/modules/AlertsView')).AlertsViewController(),
};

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
      <span class="ag-alert-badge" id="agAlertBadge">✅ Tarea terminada</span>
      <strong id="agAlertTitle">-</strong>
      <span class="ag-alert-detail" id="agAlertDetail"></span>
    </div>
    <div class="ag-alert-actions">
      <button type="button" class="modal-btn primary" id="agAlertOpenBtn">Abrir Agentes IA</button>
      <button type="button" class="modal-btn" id="agAlertDismissBtn">OK</button>
    </div>
  </div>

  <div class="modal-backdrop" id="agPromptModal">
    <div class="modal ag-prompt-modal">
      <div class="modal-head-row">
        <span class="ag-alert-badge" id="agPromptBadge">⚡ Un agente espera tu decisión</span>
        <button type="button" class="modal-btn" id="agPromptCloseBtn">✕</button>
      </div>
      <h3 id="agPromptTitle">Acción requerida</h3>
      <pre class="ag-prompt-detail" id="agPromptDetail"></pre>
      <div class="ag-prompt-options" id="agPromptOptions"></div>
    </div>
  </div>

  <div class="modal-backdrop" id="settingsModal">
    <div class="modal modal-wide">
      <div class="modal-head-row">
        <h2>Mis PCs y Servidores</h2>
        <button type="button" class="modal-btn" id="closeSettings">Cerrar</button>
      </div>
      <p>Cambia de PC en 1 toque, alterna entre <strong>Casa (Wi-Fi)</strong> y <strong>Remoto (Tailscale)</strong>, o vincula con el código de 6 dígitos del PC.</p>

      <div class="pc-profiles-list" id="pcProfilesList"></div>

      <details class="modal-fold">
        <summary class="modal-fold-summary">
          <span>➕ Agregar nuevo PC</span>
        </summary>
        <form class="add-pc-form" id="settingsForm">
          <div class="add-pc-row">
            <input type="text" id="pcNameInput" placeholder="Nombre (ej: PC Hogar, Portátil)" required />
            <input type="text" id="hostInput" placeholder="IP Local Wi-Fi (ej: 192.168.1.10:3030)" required />
          </div>
          <div class="add-pc-row">
            <input type="text" id="remoteHostInput" placeholder="IP Tailscale o dominio remoto (opcional)" />
            <input type="text" id="macInput" placeholder="MAC Cable Ethernet WoL (ej: 9C:6B:00:46:B1:BC)" />
          </div>
          <div class="add-pc-row">
            <input type="text" inputmode="numeric" id="tokenInput" placeholder="Código de 6 dígitos del PC (opcional)" />
            <button type="submit" class="modal-btn primary">Guardar y Conectar</button>
          </div>
        </form>
      </details>

      <details class="modal-fold" id="pairedDevicesFold">
        <summary class="modal-fold-summary">
          <span>Dispositivos vinculados y roles</span>
        </summary>
        <div id="pairedDevicesPanel" style="padding-top:0.5rem;"></div>
      </details>

      <details class="modal-fold" id="wolRelayFold">
        <summary class="modal-fold-summary">
          <span>⚡ Puente Wake-on-LAN (Proxmox 24/7)</span>
          <span class="pc-active-pill" id="wolRelayStatusPill" style="display:none;">Activo</span>
        </summary>
        <form class="add-pc-form" id="wolRelayForm">
          <p style="margin:0;font-size:0.78rem;">Enciende tu PC con cable desde cualquier red móvil a través de tu servidor 24/7 en casa.</p>
          <div class="add-pc-row">
            <input type="text" id="wolRelayUrlInput" placeholder="IP Tailscale o LAN del puente (ej: 100.x.y.z:3031)" />
            <input type="password" id="wolRelayTokenInput" placeholder="Token Bearer del puente WoL" />
          </div>
          <div class="add-pc-row">
            <button type="submit" class="modal-btn primary">Guardar Puente WoL</button>
            <button type="button" class="modal-btn" id="testWolRelayBtn">Probar Puente</button>
          </div>
        </form>
      </details>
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
const agAlertBadge = document.getElementById('agAlertBadge')!;
const agAlertTitle = document.getElementById('agAlertTitle')!;
const agAlertDetail = document.getElementById('agAlertDetail')!;
const agAlertOpenBtn = document.getElementById('agAlertOpenBtn')!;
const agAlertDismissBtn = document.getElementById('agAlertDismissBtn')!;
const agPromptModal = document.getElementById('agPromptModal')!;
const agPromptBadge = document.getElementById('agPromptBadge')!;
const agPromptTitle = document.getElementById('agPromptTitle')!;
const agPromptDetail = document.getElementById('agPromptDetail')!;
const agPromptOptions = document.getElementById('agPromptOptions')!;
const agPromptCloseBtn = document.getElementById('agPromptCloseBtn')!;
const settingsBtn = document.getElementById('settingsBtn')!;
const settingsModal = document.getElementById('settingsModal')!;
const settingsForm = document.getElementById('settingsForm') as HTMLFormElement;
const pcNameInput = document.getElementById('pcNameInput') as HTMLInputElement;
const hostInput = document.getElementById('hostInput') as HTMLInputElement;
const remoteHostInput = document.getElementById('remoteHostInput') as HTMLInputElement;
const macInput = document.getElementById('macInput') as HTMLInputElement;
const tokenInput = document.getElementById('tokenInput') as HTMLInputElement;
const wolRelayForm = document.getElementById('wolRelayForm') as HTMLFormElement;
const wolRelayUrlInput = document.getElementById('wolRelayUrlInput') as HTMLInputElement;
const wolRelayTokenInput = document.getElementById('wolRelayTokenInput') as HTMLInputElement;
const wolRelayStatusPill = document.getElementById('wolRelayStatusPill')!;
const testWolRelayBtn = document.getElementById('testWolRelayBtn') as HTMLButtonElement;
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
const loadedViews = new Map<string, ModuleViewController>();
const loadingViews = new Map<string, Promise<ModuleViewController>>();
let mountedView: string | null = null;
let mountRequestId = 0;

function resolveViewId(rawId: string): string {
  return VIEW_ALIASES[rawId] || rawId;
}

function getOrLoadView(viewId: string): Promise<ModuleViewController> | null {
  const cached = loadedViews.get(viewId);
  if (cached) return Promise.resolve(cached);
  const inflight = loadingViews.get(viewId);
  if (inflight) return inflight;
  const loader = VIEW_LOADERS[viewId];
  if (!loader) return null;
  const promise = loader()
    .then((instance) => {
      loadedViews.set(viewId, instance);
      loadingViews.delete(viewId);
      return instance;
    })
    .catch((err) => {
      loadingViews.delete(viewId);
      throw err;
    });
  loadingViews.set(viewId, promise);
  return promise;
}

const nativeForDevices = (window as unknown as {
  ArtagNative?: { requestBluetoothPermission?: () => void };
}).ArtagNative;
try {
  nativeForDevices?.requestBluetoothPermission?.();
} catch {
  // ignore
}
setTimeout(() => {
  void store.reportLocalDevices();
}, 3000);
setInterval(() => {
  void store.reportLocalDevices();
}, 25000);

let homeTouching = false;
let homeScrollTimer: ReturnType<typeof setTimeout> | null = null;
let homeRenderPending = false;

mainContent.addEventListener('touchstart', () => {
  if (mountedView === 'home') homeTouching = true;
}, { passive: true });

mainContent.addEventListener('touchend', () => {
  homeTouching = false;
  if (homeRenderPending) {
    if (homeScrollTimer) clearTimeout(homeScrollTimer);
    homeScrollTimer = setTimeout(() => {
      if (!homeTouching && mountedView === 'home' && homeRenderPending) {
        homeRenderPending = false;
        renderHomeView(mainContent, store);
      }
    }, 380);
  }
}, { passive: true });

mainContent.addEventListener('touchcancel', () => {
  homeTouching = false;
}, { passive: true });

mainContent.addEventListener('scroll', () => {
  if (mountedView !== 'home') return;
  if (homeScrollTimer) clearTimeout(homeScrollTimer);
  homeScrollTimer = setTimeout(() => {
    if (!homeTouching && mountedView === 'home' && homeRenderPending) {
      homeRenderPending = false;
      renderHomeView(mainContent, store);
    }
  }, 420);
}, { passive: true });

function renderProfilesModal(): void {
  const s = store.getState();
  pcProfilesList.innerHTML = '';
  for (const prof of s.profiles) {
    const isActive = prof.id === s.activeProfileId;
    const isRemote = prof.mode === 'remote' && Boolean(prof.remoteAddress);
    const activeAddr = isRemote ? prof.remoteAddress! : prof.address;
    const row = document.createElement('div');
    row.className = 'pc-profile-item' + (isActive ? ' active' : '');
    row.innerHTML = `
      <div class="pc-prof-meta">
        <strong>${escapeHtml(prof.name)} ${prof.token ? '🔒' : '🔓'}</strong>
        <span>${isRemote ? '🌐 ' : '🏠 '}${escapeHtml(activeAddr)}${prof.macAddress ? ` • ⚡ ${escapeHtml(prof.macAddress)}` : ''}</span>
      </div>
      <div class="pc-prof-actions">
        ${
          prof.macAddress
            ? `<button type="button" class="modal-btn primary" data-wake="${escapeHtml(prof.id)}" title="Encender PC por Wake-on-LAN">⚡ Encender</button>`
            : ''
        }
        ${
          prof.remoteAddress
            ? `<button type="button" class="modal-btn" data-mode="${escapeHtml(prof.id)}" title="Cambiar entre Casa y Remoto">${isRemote ? '🌐 Remoto' : '🏠 Casa'}</button>`
            : ''
        }
        <button type="button" class="modal-btn" data-edit-remote="${escapeHtml(prof.id)}" title="Configurar IP Tailscale / Remota">${prof.remoteAddress ? '✏️ IP Remota' : '🌐 +Tailscale'}</button>
        <button type="button" class="modal-btn" data-edit-mac="${escapeHtml(prof.id)}" title="Configurar MAC Ethernet para Wake-on-LAN">${prof.macAddress ? '✏️ MAC' : '⚡ +MAC'}</button>
        <button type="button" class="modal-btn" data-pair="${escapeHtml(prof.id)}" title="Vincular con código de 6 dígitos">${prof.token ? 'Re-vincular' : '🔑 Vincular'}</button>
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
    row.querySelector<HTMLButtonElement>('[data-wake]')?.addEventListener('click', () => {
      void store.wakeProfilePc(prof.id);
    });
    row.querySelector<HTMLButtonElement>('[data-mode]')?.addEventListener('click', () => {
      store.toggleProfileMode(prof.id);
    });
    row.querySelector<HTMLButtonElement>('[data-edit-remote]')?.addEventListener('click', () => {
      const nextRemote = prompt(
        `IP de Tailscale o dominio remoto para "${prof.name}" (deja vacío para limpiar):`,
        prof.remoteAddress || ''
      );
      if (nextRemote !== null) {
        store.setProfileRemoteAddress(prof.id, nextRemote);
      }
    });
    row.querySelector<HTMLButtonElement>('[data-edit-mac]')?.addEventListener('click', async () => {
      let arpHint = '';
      const neighbors = await store.discoverRelayNeighbors();
      if (neighbors.length > 0) {
        const sample = neighbors
          .slice(0, 6)
          .map((n) => `• ${n.ip} → ${n.mac.toUpperCase()}`)
          .join('\n');
        arpHint = `\n\nEquipos detectados en red local por Proxmox:\n${sample}`;
      }
      const nextMac = prompt(
        `MAC del cable Ethernet de "${prof.name}" (ej: 08:9E:01:1A:80:7F).\nDéjalo vacío para quitarla.${arpHint}`,
        prof.macAddress || ''
      );
      if (nextMac !== null) {
        store.setProfileMacAddress(prof.id, nextMac);
      }
    });
    row.querySelector<HTMLButtonElement>('[data-pair]')?.addEventListener('click', async () => {
      const code = prompt(`Ingresa el código de 6 dígitos mostrado en "${prof.name}":`);
      if (code) {
        const deviceName = guessAndroidDeviceName();
        await store.pairProfileWithCode(prof.id, code, deviceName);
      }
    });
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
  } else if (s.authNeeded) {
    hostBadge.textContent = `🔑 Vincular ${activeProf?.name || s.serverHost}`;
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
    const alert = s.activeAlert;
    const alertKind = alert.conversationId;
    let badgeText = '✅ Tarea terminada';
    let openLabel = `Abrir ${alert.harnessName || 'Agentes IA'}`;
    let detailText = alert.detail || '';
    if (!alert.harnessId) {
      if (alertKind === 'steam') {
        badgeText = '🎮 Descarga lista en Steam';
        openLabel = 'Abrir Steam';
        detailText = '';
      } else if (alertKind === 'cameras') {
        badgeText = '🚨 Sensor de movimiento';
        openLabel = 'Ver Cámara';
        detailText = '';
      }
    } else {
      badgeText = `✅ ${alert.harnessName || 'Agente'} terminó la tarea`;
      detailText = `Conversación: ${alert.detail || alertKind}`;
    }
    agAlertBadge.textContent = badgeText;
    agAlertOpenBtn.textContent = openLabel;
    agAlertTitle.textContent = alert.title;
    agAlertDetail.textContent = detailText;
    agAlertDetail.style.display = detailText ? '' : 'none';
    agAlertBanner.classList.add('show');
  } else {
    agAlertBanner.classList.remove('show');
  }

  if (s.activePendingPrompt) {
    const p = s.activePendingPrompt;
    agPromptBadge.textContent = `⚡ ${p.harnessName || 'Un agente'} espera tu decisión`;
    agPromptTitle.textContent = p.title;
    agPromptDetail.textContent = p.detail || '';
    agPromptDetail.style.display = p.detail ? 'block' : 'none';
    const promptKey = `${p.harnessId || 'unknown'}:${p.id}`;
    if (agPromptModal.dataset.promptId !== promptKey) {
      agPromptModal.dataset.promptId = promptKey;
      agPromptOptions.innerHTML = '';
      for (const opt of p.options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'modal-btn ag-prompt-opt-btn ' +
          (opt.style === 'primary' ? 'primary' : opt.style === 'danger' ? 'danger-btn' : '');
        btn.textContent = opt.label;
        btn.addEventListener('click', () => {
          void store.respondPendingPrompt(opt, p.id, p.harnessId);
        });
        agPromptOptions.appendChild(btn);
      }
    }
    agPromptModal.classList.add('open');
  } else {
    agPromptModal.classList.remove('open');
    delete agPromptModal.dataset.promptId;
  }

  const wasSettingsOpen = settingsModal.classList.contains('open');
  settingsModal.classList.toggle('open', s.settingsOpen);
  if (s.settingsOpen) {
    renderProfilesModal();
    wolRelayStatusPill.style.display = s.wolRelay.url && s.wolRelay.token ? 'inline-flex' : 'none';
    if (!wasSettingsOpen) {
      wolRelayUrlInput.value = s.wolRelay.url;
      wolRelayTokenInput.value = s.wolRelay.token;
    }
  }

  const nextView = s.activeView === 'home' ? 'home' : resolveViewId(s.activeView);

  if (mountedView && mountedView !== 'home' && mountedView !== nextView) {
    loadedViews.get(mountedView)?.unmount?.(mainContent);
  }

  if (nextView === 'home') {
    mountRequestId++;
    if (mountedView !== 'home') {
      mountedView = 'home';
      homeRenderPending = false;
      resetHomeRenderCache();
      renderHomeView(mainContent, store);
    } else if (homeTouching) {
      homeRenderPending = true;
    } else {
      renderHomeView(mainContent, store);
    }
    return;
  }

  if (mountedView === nextView) {
    loadedViews.get(nextView)?.update(store);
    return;
  }

  const cached = loadedViews.get(nextView);
  if (cached) {
    mountRequestId++;
    mountedView = nextView;
    cached.mount(mainContent, store);
    return;
  }

  const loaderPromise = getOrLoadView(nextView);
  if (!loaderPromise) return;

  const reqId = ++mountRequestId;
  mountedView = null;
  mainContent.innerHTML = '<div style="padding:24px;text-align:center;opacity:.65;font-size:.9rem;">Cargando modulo...</div>';
  void loaderPromise
    .then((view) => {
      if (reqId !== mountRequestId) return;
      if (resolveViewId(store.getState().activeView) !== nextView) return;
      mountedView = nextView;
      view.mount(mainContent, store);
    })
    .catch((err) => {
      if (reqId !== mountRequestId) return;
      mainContent.innerHTML = `<div style="padding:24px;text-align:center;color:#f87171;font-size:.9rem;">Error al cargar modulo: ${String(err)}</div>`;
    });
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
  store.addProfile(
    pcNameInput.value,
    hostInput.value,
    remoteHostInput.value,
    tokenInput.value,
    macInput.value
  );
  settingsForm.reset();
});

wolRelayForm.addEventListener('submit', (e) => {
  e.preventDefault();
  store.setWolRelayConfig(wolRelayUrlInput.value, wolRelayTokenInput.value);
});

testWolRelayBtn.addEventListener('click', () => {
  store.setWolRelayConfig(wolRelayUrlInput.value, wolRelayTokenInput.value);
  void store.testWolRelayConnection();
});

agAlertOpenBtn.addEventListener('click', () => {
  const alert = store.getState().activeAlert;
  store.dismissAlert();
  if (!alert) return;
  if (alert.conversationId === 'steam') {
    void store.openModule('steam');
  } else if (alert.conversationId === 'cameras' && !alert.harnessId) {
    void store.openModule('cameras');
  } else {
    void store.openAgentsHarness(
      alert.harnessId || 'antigravity',
      alert.conversationId || undefined
    );
  }
});
agAlertDismissBtn.addEventListener('click', () => {
  store.dismissAlert();
});
agPromptCloseBtn.addEventListener('click', () => {
  store.dismissPendingPrompt();
});

store.subscribe(render);
directShare.subscribe(() => {
  if (mountedView === 'share') {
    loadedViews.get('share')?.update(store);
  }
});

// Play synthesized alert sounds when AlertsModule emits a new sound cue
let lastAlertSoundId = '';
let soundPrimed = false;
store.subscribe((st) => {
  const alerts = st.moduleStates.alerts as { lastSoundCue?: { id?: string; sound?: string } | null } | undefined;
  const cue = alerts?.lastSoundCue;
  if (!cue?.id) return;
  if (!soundPrimed) {
    soundPrimed = true;
    lastAlertSoundId = cue.id;
    return;
  }
  if (cue.id === lastAlertSoundId) return;
  lastAlertSoundId = cue.id;
  void import('./infrastructure/audio/alertSounds').then(({ playAlertSound }) => {
    playAlertSound((cue.sound || 'none') as 'none' | 'chime' | 'double_beep' | 'soft_ping' | 'alert');
  });
});

// Remote OBS camera auto-register & auto-start/stop driven by CamerasModule.remoteNodes
let remoteCamInstance: {
  startRemote: (
    s: AppStore,
    opts: {
      camId?: string;
      deviceName?: string;
      resolution?: '480p' | '720p' | '1080p' | '4k';
      facing?: 'environment' | 'user';
      fps?: number;
      quality?: number;
      engine?: 'jpeg' | 'h264';
      torch?: boolean;
    }
  ) => Promise<void>;
  stopRemote: () => void;
} | null = null;
let lastRemoteCamSig = '';
let lastNodeRegisterAt = 0;

function syncRemoteCameraNode(st: ReturnType<AppStore['getState']>): void {
  if (st.connectionStatus !== 'connected') return;
  void import('./infrastructure/cameraNodeIdentity').then((idMod) => {
    const enabledOnThisDevice = idMod.isLocalCameraNodeEnabled();
    if (!enabledOnThisDevice) {
      if (remoteCamInstance) {
        remoteCamInstance.stopRemote();
        lastRemoteCamSig = '';
      }
      return;
    }
    const camId = idMod.getLocalCameraNodeId();
    const camName = idMod.getLocalCameraNodeName();
    const now = Date.now();
    if (now - lastNodeRegisterAt > 20_000) {
      lastNodeRegisterAt = now;
      void store.triggerAction('cameras', 'register_remote_node', { id: camId, name: camName });
    }

    const camState = st.moduleStates.cameras as {
      remoteNodes?: Array<{
        id: string;
        name: string;
        enabled: boolean;
        resolution: '480p' | '720p' | '1080p' | '4k';
        facing: 'environment' | 'user';
        fps: number;
        quality: number;
        engine?: 'jpeg' | 'h264';
        torch?: boolean;
      }>;
    } | undefined;
    const myNode = camState?.remoteNodes?.find((n) => n.id === camId);
    if (!myNode) return;

    const sig = JSON.stringify([
      myNode.enabled,
      myNode.resolution,
      myNode.facing,
      myNode.fps,
      myNode.quality,
      myNode.engine || 'jpeg',
      Boolean(myNode.torch),
    ]);
    if (sig === lastRemoteCamSig) return;
    lastRemoteCamSig = sig;

    if (myNode.enabled) {
      void import('./ui/views/modules/cameras/ObsCamSender').then(({ ObsCamSender }) => {
        if (!remoteCamInstance) remoteCamInstance = new ObsCamSender();
        void remoteCamInstance
          .startRemote(store, {
            camId: myNode.id,
            deviceName: myNode.name,
            resolution: myNode.resolution,
            facing: myNode.facing,
            fps: myNode.fps,
            quality: myNode.quality,
            engine: myNode.engine || 'jpeg',
            torch: Boolean(myNode.torch),
          })
          .then(() => {
            if (!remoteCamInstance) lastRemoteCamSig = '';
          })
          .catch(() => {
            lastRemoteCamSig = '';
          });
      });
    } else {
      remoteCamInstance?.stopRemote();
    }
  });
}

store.subscribe(syncRemoteCameraNode);
setInterval(() => syncRemoteCameraNode(store.getState()), 25_000);
window.addEventListener('artag-camera-node-changed', () => {
  lastNodeRegisterAt = 0;
  lastRemoteCamSig = '';
  syncRemoteCameraNode(store.getState());
});

render();
store.start();
directShare.start();

const pairedDevicesFold = document.getElementById('pairedDevicesFold') as HTMLDetailsElement | null;
const pairedDevicesContainer = document.getElementById('pairedDevicesPanel');
if (pairedDevicesFold && pairedDevicesContainer) {
  const pairedPanel = new PairedDevicesPanel(pairedDevicesContainer, store);
  pairedDevicesFold.addEventListener('toggle', () => {
    if (pairedDevicesFold.open) void pairedPanel.refresh();
  });
}

// Android Share Intent ("Compartir → Artag Stream Deck": texto, enlaces, fotos y archivos)
function checkAndroidSharedIntent(): void {
  const native = (window as unknown as {
    ArtagNative?: {
      consumeSharedIntent?: () => string;
      getPendingSharedFile?: () => string;
      readPendingSharedFileChunk?: (offset: number, length: number) => string;
      clearPendingSharedFile?: () => void;
    };
  }).ArtagNative;
  if (!native) return;

  // 1. Shared image / file
  const rawFile = native.getPendingSharedFile?.() || '';
  if (rawFile && native.readPendingSharedFileChunk) {
    try {
      const meta = JSON.parse(rawFile) as { name?: string; mime?: string; size?: number };
      const size = Number(meta.size ?? 0);
      if (size > 0 && size <= 64 * 1024 * 1024) {
        const chunkSize = 512 * 1024;
        const parts: BlobPart[] = [];
        for (let offset = 0; offset < size; offset += chunkSize) {
          const b64 = native.readPendingSharedFileChunk(offset, chunkSize);
          if (!b64) break;
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          parts.push(bytes);
        }
        native.clearPendingSharedFile?.();
        const file = new File(parts, meta.name || 'archivo', {
          type: meta.mime || 'application/octet-stream',
        });
        void store.openModule('share').then(async () => {
          const view = (await getOrLoadView('share')) as ShareViewLike | null;
          if (view) setTimeout(() => view.uploadExternalFile(file), 250);
        });
        return;
      }
      native.clearPendingSharedFile?.();
    } catch {
      native.clearPendingSharedFile?.();
    }
  }

  // 2. Shared plain text / URL
  const raw = native.consumeSharedIntent?.() || '';
  if (!raw) return;
  try {
    const payload = JSON.parse(raw) as { title?: string; text?: string };
    if (!payload.text) return;
    void store.openModule('share').then(() => {
      setTimeout(() => {
        const titleEl = document.getElementById('shareTitleInput') as HTMLInputElement | null;
        const textEl = document.getElementById('shareTextInput') as HTMLTextAreaElement | null;
        if (titleEl && payload.title) titleEl.value = payload.title;
        if (textEl && payload.text) textEl.value = payload.text;
        textEl?.focus();
      }, 200);
    });
  } catch {
    // ignore malformed intent payload
  }
}

window.addEventListener('artag-shared-intent', checkAndroidSharedIntent);
setTimeout(checkAndroidSharedIntent, 600);
