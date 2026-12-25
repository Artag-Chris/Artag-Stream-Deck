import type {
  DeviceInspection,
  DevicesState,
  HostDevice,
  PeripheralCategory,
  PeripheralDevice,
  PeripheralTransport,
} from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { getNativeBridge } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/devices.css';

type FilterMode = 'all' | 'active' | 'inactive';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function categoryIcon(cat: PeripheralCategory): string {
  switch (cat) {
    case 'audio':
      return '🔊';
    case 'gamepad':
      return '🎮';
    case 'mouse':
      return '🖱️';
    case 'keyboard':
      return '⌨️';
    case 'watch':
      return '⌚';
    case 'display':
      return '🖥️';
    case 'storage':
      return '💾';
    case 'phone':
      return '📱';
    default:
      return '🔌';
  }
}

function transportLabel(t: PeripheralTransport): string {
  switch (t) {
    case 'bluetooth':
      return 'Bluetooth';
    case 'ble':
      return 'BLE';
    case 'dongle_24g':
      return '2.4 GHz';
    case 'usb':
      return 'USB';
    case 'wired':
      return 'Cable';
    default:
      return 'Desconocido';
  }
}

function hostKindIcon(kind: HostDevice['kind']): string {
  switch (kind) {
    case 'pc':
      return '🖥️';
    case 'tablet':
      return '📱';
    case 'phone':
      return '📲';
    default:
      return '💻';
  }
}

function isDeviceActive(dev: PeripheralDevice): boolean {
  return dev.connected;
}

const NON_TRANSFERABLE_NAME_PATTERNS = [
  /^dispositivo de entrada bluetooth/i,
  /^dispositivo bluetooth de bajo consumo/i,
  /^dispositivo de teclado hid/i,
  /^dispositivo de juego\s+compatible con hid/i,
  /^mouse compatible con hid/i,
  /^controles de radio inal/i,
  /compatible con (hid|gatt|xinput)/i,
  /airplane mode/i,
  /^usb\s+[0-9a-f]{4}:[0-9a-f]{4}$/i,
];

function canOfferHandoff(dev: PeripheralDevice): boolean {
  if (!dev.address || !/^[0-9A-Fa-f]{12}$/.test(dev.address)) {
    return false;
  }
  if (NON_TRANSFERABLE_NAME_PATTERNS.some((re) => re.test(dev.name.trim()))) {
    return false;
  }
  return (
    dev.category === 'audio' ||
    dev.category === 'gamepad' ||
    dev.category === 'mouse' ||
    dev.category === 'keyboard' ||
    dev.category === 'phone' ||
    dev.transport === 'bluetooth' ||
    dev.transport === 'ble'
  );
}

function renderBatteryBadge(dev: PeripheralDevice): string {
  if (dev.batteryPercent !== null) {
    const cls =
      dev.batteryStatus === 'critical'
        ? 'critical'
        : dev.batteryStatus === 'low'
          ? 'low'
          : dev.batteryStatus === 'charging'
            ? 'charging'
            : 'ok';
    return `
      <div class="dev-batt ${cls}">
        <div class="dev-batt-bar"><span style="width:${Math.max(4, dev.batteryPercent)}%"></span></div>
        <span class="dev-batt-pct">${dev.batteryStatus === 'charging' ? '⚡ ' : ''}${dev.batteryPercent}%</span>
      </div>
    `;
  }
  if (dev.batteryStatus === 'not_applicable') {
    return `<span class="dev-batt-muted">Sin batería</span>`;
  }
  return `<span class="dev-batt-muted">N/D</span>`;
}

function renderInspectionPanel(ins: DeviceInspection): string {
  const props = Object.entries(ins.rawProperties || {});
  return `
    <section class="dev-inspect-card" id="devInspectCard">
      <div class="dev-inspect-head">
        <div>
          <h3>Inspección: ${escapeHtml(ins.name)}</h3>
          <p class="dev-muted">${escapeHtml(ins.protocols.join(' • '))}${ins.vid && ins.pid ? ` • VID:${escapeHtml(ins.vid)} PID:${escapeHtml(ins.pid)}` : ''}</p>
        </div>
        <button type="button" class="dev-icon-btn" id="devCloseInspectBtn" aria-label="Cerrar">${ICONS.close}</button>
      </div>
      <div class="dev-inspect-grid">
        <div class="dev-kv"><span>Clase</span><strong>${escapeHtml(ins.deviceClass || '—')}</strong></div>
        <div class="dev-kv"><span>Fabricante</span><strong>${escapeHtml(ins.manufacturer || '—')}</strong></div>
        <div class="dev-kv"><span>Transporte</span><strong>${escapeHtml(transportLabel(ins.transport))}</strong></div>
        <div class="dev-kv"><span>Batería</span><strong>${ins.batteryPercent !== null ? `${ins.batteryPercent}% (${escapeHtml(ins.batterySource || 'ok')})` : 'No reportada'}</strong></div>
      </div>
      <div class="dev-storage-note ${ins.hasStorage ? 'has-storage' : ''}">
        ${ins.hasStorage ? '💾 ' : 'ℹ️ '}${escapeHtml(ins.storageNote || '')}
      </div>
      ${
        props.length
          ? `<div class="dev-raw-props">
              ${props
                .map(
                  ([k, v]) =>
                    `<div class="dev-raw-row"><span class="dev-raw-key">${escapeHtml(k.replace('DEVPKEY_Device_', ''))}</span><span class="dev-raw-val">${escapeHtml(v)}</span></div>`,
                )
                .join('')}
            </div>`
          : ''
      }
    </section>
  `;
}

function renderDeviceRow(
  host: HostDevice,
  dev: PeripheralDevice,
  otherHosts: HostDevice[],
): string {
  const showHandoff = otherHosts.length > 0 && canOfferHandoff(dev) && dev.connected;
  const showConnect = canOfferHandoff(dev) && !dev.connected;
  const singleTarget = otherHosts.length === 1 ? otherHosts[0] : null;
  const handoffBtnHtml = !showHandoff
    ? ''
    : singleTarget
      ? `<button type="button" class="dev-handoff-btn" data-handoff-dev="${escapeHtml(dev.name)}" data-from="${escapeHtml(host.name)}" data-to="${escapeHtml(singleTarget.name)}" data-target-id="${escapeHtml(singleTarget.id)}" data-src-id="${escapeHtml(host.id)}" data-dev-id="${escapeHtml(dev.id)}" title="Pasar a ${escapeHtml(singleTarget.name)}">
          ⇄ Pasar a ${escapeHtml(singleTarget.name)}
        </button>`
      : `<button type="button" class="dev-handoff-btn" data-open-picker="1" data-handoff-dev="${escapeHtml(dev.name)}" data-from="${escapeHtml(host.name)}" data-src-id="${escapeHtml(host.id)}" data-dev-id="${escapeHtml(dev.id)}" title="Elegir equipo destino">
          ⇄ Pasar a... ▾
        </button>`;

  return `
    <div class="dev-item ${dev.connected ? 'is-active' : 'is-inactive'}">
      <div class="dev-item-main">
        <span class="dev-cat-icon">${categoryIcon(dev.category)}</span>
        <div class="dev-item-text">
          <span class="dev-item-name">${escapeHtml(dev.name)}</span>
          <div class="dev-item-tags">
            <span class="dev-tag status-${dev.connected ? 'on' : 'off'}">${dev.connected ? 'Activo' : 'No activo'}</span>
            <span class="dev-tag transport-${dev.transport}">${escapeHtml(transportLabel(dev.transport))}</span>
            ${dev.hasStorage ? `<span class="dev-tag storage">SD / Storage</span>` : ''}
            ${dev.vid && dev.pid ? `<span class="dev-tag mono">${escapeHtml(dev.vid)}:${escapeHtml(dev.pid)}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="dev-item-right">
        ${renderBatteryBadge(dev)}
        <div class="dev-item-actions">
          ${
            showConnect
              ? `<button type="button" class="dev-connect-btn" data-connect-host="${escapeHtml(host.id)}" data-connect-dev="${escapeHtml(dev.id)}" data-connect-name="${escapeHtml(dev.name)}" data-connect-addr="${escapeHtml(dev.address || '')}">
                  Conectar
                </button>`
              : ''
          }
          ${handoffBtnHtml}
          <button type="button" class="dev-inspect-btn" data-host="${escapeHtml(host.id)}" data-dev="${escapeHtml(dev.id)}">
            Inspeccionar
          </button>
        </div>
      </div>
    </div>
  `;
}

export class DevicesViewController {
  private root: HTMLElement | null = null;
  private store: AppStore | null = null;
  private inspectDismissedAt = 0;
  private filterMode: FilterMode = 'all';
  private readonly hostExpanded = new Map<string, boolean>();
  private readonly sectionExpanded = new Map<string, boolean>();
  private handoffBanner: {
    deviceName: string;
    fromName: string;
    toName: string;
    status: string;
    tone: 'info' | 'ok' | 'warn';
    retryTarget?: {
      targetHostId: string;
      targetDeviceId: string;
      targetIsLocalPc: boolean;
      address: string;
    };
  } | null = null;
  private handoffBusy = false;
  private pickerState: {
    sourceHostId: string;
    sourceHostName: string;
    deviceId: string;
    deviceName: string;
  } | null = null;

  mount(container: HTMLElement, store: AppStore): void {
    this.store = store;

    const root = document.createElement('div');
    root.className = 'devices-view';
    root.innerHTML = `
      <div class="dev-topbar">
        <button type="button" class="dev-back-btn" id="devBackBtn" aria-label="Volver">
          ${ICONS.back}
          <span>Inicio</span>
        </button>

        <div class="dev-title-wrap">
          <div class="dev-badge">${ICONS.devices}</div>
          <div class="dev-title-text">
            <h1 class="dev-title">Dispositivos</h1>
            <p class="dev-subtitle" id="devStatusSub">Cargando equipos...</p>
          </div>
        </div>

        <div class="dev-head-actions">
          <button type="button" class="dev-icon-btn" id="devRefreshBtn" title="Escanear ahora" aria-label="Escanear">${ICONS.refresh}</button>
        </div>
      </div>

      <div class="dev-toolbar">
        <div class="dev-filter-pills" role="tablist" aria-label="Filtrar dispositivos">
          <button type="button" class="dev-filter-btn active" data-filter="all">Todos</button>
          <button type="button" class="dev-filter-btn" data-filter="active">Solo activos</button>
          <button type="button" class="dev-filter-btn" data-filter="inactive">No activos</button>
        </div>
        <div class="dev-toolbar-actions">
          <button type="button" class="dev-mini-btn" id="devExpandAllBtn">Abrir todo</button>
          <button type="button" class="dev-mini-btn" id="devCollapseAllBtn">Plegar todo</button>
        </div>
      </div>

      <div class="dev-scroll-body" id="devScrollBody">
        <div id="devHandoffMount"></div>
        <div class="dev-alerts" id="devAlerts" style="display:none;"></div>
        <div class="dev-error" id="devError" style="display:none;"></div>
        <div id="devInspectMount"></div>
        <div class="dev-hosts-list" id="devHostsList"></div>
      </div>
      <div id="devPickerMount"></div>
    `;

    container.innerHTML = '';
    container.appendChild(root);
    this.root = root;

    root.querySelector('#devBackBtn')?.addEventListener('click', () => {
      this.store?.goHome();
    });
    root.querySelector('#devRefreshBtn')?.addEventListener('click', () => {
      void this.store?.reportLocalDevices();
      void this.store?.triggerAction('devices', 'refresh');
    });

    root.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filter as FilterMode;
        if (!next) return;
        this.filterMode = next;
        root.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((b) => {
          b.classList.toggle('active', b.dataset.filter === next);
        });
        if (this.store) this.update(this.store);
      });
    });

    root.querySelector('#devExpandAllBtn')?.addEventListener('click', () => {
      const hosts = this.store?.getDevicesState().hosts ?? [];
      for (const h of hosts) {
        this.hostExpanded.set(h.id, true);
        this.sectionExpanded.set(`${h.id}:active`, true);
        this.sectionExpanded.set(`${h.id}:inactive`, true);
      }
      if (this.store) this.update(this.store);
    });

    root.querySelector('#devCollapseAllBtn')?.addEventListener('click', () => {
      const hosts = this.store?.getDevicesState().hosts ?? [];
      for (const h of hosts) {
        this.hostExpanded.set(h.id, false);
      }
      if (this.store) this.update(this.store);
    });

    this.update(store);
  }

  private isHostOpen(hostId: string, index: number): boolean {
    if (!this.hostExpanded.has(hostId)) {
      this.hostExpanded.set(hostId, index < 2);
    }
    return this.hostExpanded.get(hostId) ?? true;
  }

  private isSectionOpen(key: string, defaultOpen: boolean): boolean {
    if (!this.sectionExpanded.has(key)) {
      this.sectionExpanded.set(key, defaultOpen);
    }
    return this.sectionExpanded.get(key) ?? defaultOpen;
  }

  update(store: AppStore): void {
    this.store = store;
    if (!this.root) return;
    const state: DevicesState = store.getDevicesState();

    const totalActive = state.hosts.reduce(
      (sum, h) => sum + h.peripherals.filter(isDeviceActive).length,
      0,
    );
    const totalPeripherals = state.hosts.reduce((sum, h) => sum + h.peripherals.length, 0);
    const sub = this.root.querySelector('#devStatusSub');
    if (sub) {
      sub.textContent = state.scanning
        ? 'Escaneando periféricos...'
        : `${state.hosts.length} equipo${state.hosts.length === 1 ? '' : 's'} • ${totalActive}/${totalPeripherals} activos`;
    }

    const handoffMount = this.root.querySelector<HTMLElement>('#devHandoffMount');
    if (handoffMount) {
      if (this.handoffBanner) {
        const retryBtnHtml = this.handoffBanner.retryTarget
          ? `<button type="button" class="dev-connect-btn dev-retry-btn" id="devRetryConnectBtn">Conectar en ${escapeHtml(this.handoffBanner.toName)}</button>`
          : '';
        handoffMount.innerHTML = `
          <div class="dev-handoff-banner tone-${this.handoffBanner.tone}">
            <div>
              <strong>⇄ ${escapeHtml(this.handoffBanner.deviceName)} (${escapeHtml(this.handoffBanner.fromName)} → ${escapeHtml(this.handoffBanner.toName)})</strong>
              <p>${escapeHtml(this.handoffBanner.status)}</p>
              ${retryBtnHtml}
            </div>
            <button type="button" class="dev-icon-btn" id="devCloseHandoffBtn" aria-label="Cerrar">${ICONS.close}</button>
          </div>
        `;
        handoffMount.querySelector('#devCloseHandoffBtn')?.addEventListener('click', () => {
          this.handoffBanner = null;
          handoffMount.innerHTML = '';
        });
        handoffMount.querySelector('#devRetryConnectBtn')?.addEventListener('click', () => {
          const rt = this.handoffBanner?.retryTarget;
          if (!rt || this.handoffBusy) return;
          void this.runConnectStep(
            store,
            rt.targetHostId,
            rt.targetDeviceId,
            rt.targetIsLocalPc,
            rt.address,
            this.handoffBanner!.deviceName,
            this.handoffBanner!.fromName,
            this.handoffBanner!.toName,
            '',
            1,
          );
        });
      } else {
        handoffMount.innerHTML = '';
      }
    }

    const errEl = this.root.querySelector<HTMLElement>('#devError');
    if (errEl) {
      if (state.lastError) {
        errEl.textContent = state.lastError;
        errEl.style.display = 'block';
      } else {
        errEl.style.display = 'none';
      }
    }

    const alertsEl = this.root.querySelector<HTMLElement>('#devAlerts');
    if (alertsEl) {
      if (state.alerts.length) {
        alertsEl.style.display = 'flex';
        alertsEl.innerHTML = state.alerts
          .slice(0, 4)
          .map(
            (a) => `
            <div class="dev-alert-item ${a.kind === 'critical_battery' ? 'critical' : 'low'}">
              <span>${a.kind === 'critical_battery' ? '🪫' : '🔋'} ${escapeHtml(a.message)}</span>
              <button type="button" class="dev-alert-dismiss" data-dismiss="${escapeHtml(a.id)}" aria-label="Descartar">${ICONS.close}</button>
            </div>
          `,
          )
          .join('');
        alertsEl.querySelectorAll<HTMLButtonElement>('[data-dismiss]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const alertId = btn.dataset.dismiss;
            if (alertId) void this.store?.triggerAction('devices', 'dismiss_alert', { alertId });
          });
        });
      } else {
        alertsEl.style.display = 'none';
      }
    }

    const inspectMount = this.root.querySelector<HTMLElement>('#devInspectMount');
    if (inspectMount) {
      if (state.lastInspection && state.lastInspection.inspectedAt > this.inspectDismissedAt) {
        inspectMount.innerHTML = renderInspectionPanel(state.lastInspection);
        inspectMount.querySelector('#devCloseInspectBtn')?.addEventListener('click', () => {
          this.inspectDismissedAt = state.lastInspection?.inspectedAt ?? Date.now();
          inspectMount.innerHTML = '';
        });
      } else {
        inspectMount.innerHTML = '';
      }
    }

    const listEl = this.root.querySelector<HTMLElement>('#devHostsList');
    if (!listEl) return;

    if (!state.hosts.length) {
      listEl.innerHTML = `
        <div class="dev-empty">
          ${state.scanning ? 'Buscando dispositivos conectados en este equipo...' : 'Aún no hay equipos reportados. Pulsa actualizar para escanear.'}
        </div>
      `;
      return;
    }

    listEl.innerHTML = state.hosts
      .map((host, idx) => {
        const active = host.peripherals.filter(isDeviceActive);
        const inactive = host.peripherals.filter((d) => !isDeviceActive(d));
        const otherHosts = state.hosts.filter((h) => h.id !== host.id);
        const hostOpen = this.isHostOpen(host.id, idx);

        const showActive = this.filterMode === 'all' || this.filterMode === 'active';
        const showInactive = this.filterMode === 'all' || this.filterMode === 'inactive';

        const activeOpen = this.isSectionOpen(`${host.id}:active`, true);
        const inactiveOpen = this.isSectionOpen(
          `${host.id}:inactive`,
          this.filterMode === 'inactive',
        );

        const hostBodyHtml = !hostOpen
          ? ''
          : `
            <div class="dev-host-body">
              ${
                showActive
                  ? `<div class="dev-group">
                      <button type="button" class="dev-group-toggle" data-toggle-section="${escapeHtml(host.id)}:active">
                        <span class="dev-chevron ${activeOpen ? 'open' : ''}">▸</span>
                        <span class="dev-group-title">Activos / Conectados</span>
                        <span class="dev-group-count on">${active.length}</span>
                      </button>
                      ${
                        activeOpen
                          ? `<div class="dev-peripherals">
                              ${
                                active.length
                                  ? active.map((d) => renderDeviceRow(host, d, otherHosts)).join('')
                                  : `<div class="dev-empty-host">No hay dispositivos activos.</div>`
                              }
                            </div>`
                          : ''
                      }
                    </div>`
                  : ''
              }

              ${
                showInactive
                  ? `<div class="dev-group">
                      <button type="button" class="dev-group-toggle" data-toggle-section="${escapeHtml(host.id)}:inactive">
                        <span class="dev-chevron ${inactiveOpen ? 'open' : ''}">▸</span>
                        <span class="dev-group-title">No activos / Emparejados</span>
                        <span class="dev-group-count off">${inactive.length}</span>
                      </button>
                      ${
                        inactiveOpen
                          ? `<div class="dev-peripherals">
                              ${
                                inactive.length
                                  ? inactive.map((d) => renderDeviceRow(host, d, otherHosts)).join('')
                                  : `<div class="dev-empty-host">No hay dispositivos inactivos.</div>`
                              }
                            </div>`
                          : ''
                      }
                    </div>`
                  : ''
              }
            </div>
          `;

        return `
          <section class="dev-host-card ${hostOpen ? 'is-open' : 'is-collapsed'}">
            <button type="button" class="dev-host-toggle" data-toggle-host="${escapeHtml(host.id)}" aria-expanded="${hostOpen ? 'true' : 'false'}">
              <div class="dev-host-title">
                <span class="dev-chevron ${hostOpen ? 'open' : ''}">▸</span>
                <span class="dev-host-icon">${hostKindIcon(host.kind)}</span>
                <div class="dev-host-meta">
                  <h2>${escapeHtml(host.name)}</h2>
                  <span class="dev-muted">${active.length} activos • ${inactive.length} no activos${host.batteryPercent !== null ? ` • ${host.charging ? '⚡ ' : ''}${host.batteryPercent}%` : ''}</span>
                </div>
              </div>
              <span class="dev-online-pill ${host.online ? 'on' : 'off'}">${host.online ? 'Online' : 'Offline'}</span>
            </button>
            ${hostBodyHtml}
          </section>
        `;
      })
      .join('');

    listEl.querySelectorAll<HTMLButtonElement>('[data-toggle-host]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.toggleHost;
        if (!id) return;
        const current = this.hostExpanded.get(id) ?? true;
        this.hostExpanded.set(id, !current);
        this.update(store);
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('[data-toggle-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.toggleSection;
        if (!key) return;
        const current = this.sectionExpanded.get(key) ?? false;
        this.sectionExpanded.set(key, !current);
        this.update(store);
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('.dev-inspect-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hostId = btn.dataset.host;
        const deviceId = btn.dataset.dev;
        if (hostId && deviceId) {
          void this.store?.triggerAction('devices', 'inspect_device', { hostId, deviceId });
        }
      });
    });

    listEl.querySelectorAll<HTMLButtonElement>('.dev-connect-btn[data-connect-host]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.handoffBusy) return;
        const hostId = btn.dataset.connectHost || '';
        const deviceId = btn.dataset.connectDev || '';
        const deviceName = btn.dataset.connectName || 'Dispositivo';
        const address = btn.dataset.connectAddr || '';
        const host = store.getDevicesState().hosts.find((h) => h.id === hostId);
        if (!host) return;
        void this.runConnectStep(
          store,
          host.id,
          deviceId,
          host.kind === 'pc',
          address,
          deviceName,
          'Emparejado',
          host.name,
          '',
          1,
        );
      });
    });

    const pickerMount = this.root.querySelector<HTMLElement>('#devPickerMount');
    if (pickerMount) {
      if (this.pickerState) {
        const ps = this.pickerState;
        const targets = state.hosts.filter((h) => h.id !== ps.sourceHostId);
        pickerMount.innerHTML = `
          <div class="dev-picker-backdrop" id="devPickerBackdrop">
            <div class="dev-picker-sheet" role="dialog" aria-modal="true">
              <div class="dev-picker-head">
                <div>
                  <h3>Pasar ${escapeHtml(ps.deviceName)}</h3>
                  <p class="dev-muted">Desde ${escapeHtml(ps.sourceHostName)} — elige el equipo destino</p>
                </div>
                <button type="button" class="dev-icon-btn" id="devClosePickerBtn" aria-label="Cerrar">${ICONS.close}</button>
              </div>
              <div class="dev-picker-list">
                ${targets
                  .map(
                    (t) => `
                    <button type="button" class="dev-picker-option" data-pick-host="${escapeHtml(t.id)}" data-pick-name="${escapeHtml(t.name)}">
                      <span class="dev-picker-icon">${hostKindIcon(t.kind)}</span>
                      <span class="dev-picker-meta">
                        <strong>${escapeHtml(t.name)}</strong>
                        <span class="dev-muted">${t.kind === 'pc' ? 'PC' : t.kind === 'tablet' ? 'Tablet' : t.kind === 'phone' ? 'Celular' : 'Equipo'}${t.batteryPercent !== null ? ` • ${t.charging ? '⚡ ' : ''}${t.batteryPercent}%` : ''}</span>
                      </span>
                      <span class="dev-online-pill ${t.online ? 'on' : 'off'}">${t.online ? 'Online' : 'Offline'}</span>
                    </button>
                  `,
                  )
                  .join('')}
              </div>
            </div>
          </div>
        `;
        pickerMount.querySelector('#devClosePickerBtn')?.addEventListener('click', () => {
          this.pickerState = null;
          pickerMount.innerHTML = '';
        });
        pickerMount.querySelector('#devPickerBackdrop')?.addEventListener('click', (e) => {
          if (e.target === pickerMount.querySelector('#devPickerBackdrop')) {
            this.pickerState = null;
            pickerMount.innerHTML = '';
          }
        });
        pickerMount.querySelectorAll<HTMLButtonElement>('[data-pick-host]').forEach((opt) => {
          opt.addEventListener('click', () => {
            const targetHostId = opt.dataset.pickHost || '';
            const toName = opt.dataset.pickName || 'otro equipo';
            const src = this.pickerState;
            this.pickerState = null;
            pickerMount.innerHTML = '';
            if (!src || !targetHostId) return;
            void this.runRealHandoff(
              store,
              src.sourceHostId,
              targetHostId,
              src.deviceId,
              src.deviceName,
              src.sourceHostName,
              toName,
            );
          });
        });
      } else {
        pickerMount.innerHTML = '';
      }
    }

    listEl.querySelectorAll<HTMLButtonElement>('.dev-handoff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.handoffBusy) return;
        const sourceHostId = btn.dataset.srcId || '';
        const deviceId = btn.dataset.devId || '';
        const deviceName = btn.dataset.handoffDev || 'Dispositivo';
        const fromName = btn.dataset.from || 'equipo actual';

        if (btn.dataset.openPicker === '1') {
          this.pickerState = {
            sourceHostId,
            sourceHostName: fromName,
            deviceId,
            deviceName,
          };
          this.update(store);
          return;
        }

        const targetHostId = btn.dataset.targetId || '';
        const toName = btn.dataset.to || 'otro equipo';
        void this.runRealHandoff(
          store,
          sourceHostId,
          targetHostId,
          deviceId,
          deviceName,
          fromName,
          toName,
        );
      });
    });
  }

  private parseNativeResult(raw: string | undefined): { ok: boolean; message: string } {
    if (!raw) return { ok: false, message: 'Puente nativo Android no disponible.' };
    try {
      const parsed = JSON.parse(raw) as { ok?: boolean; message?: string };
      return {
        ok: Boolean(parsed.ok),
        message: parsed.message || (parsed.ok ? 'OK' : 'Error Bluetooth'),
      };
    } catch {
      return { ok: false, message: 'Respuesta inválida del puente Bluetooth.' };
    }
  }

  private async runRealHandoff(
    store: AppStore,
    sourceHostId: string,
    targetHostId: string,
    deviceId: string,
    deviceName: string,
    fromName: string,
    toName: string,
  ): Promise<void> {
    this.handoffBusy = true;
    const setStatus = (status: string, tone: 'info' | 'ok' | 'warn') => {
      this.handoffBanner = { deviceName, fromName, toName, status, tone };
      this.update(store);
      this.root?.querySelector('#devScrollBody')?.scrollTo({ top: 0, behavior: 'smooth' });
    };

    try {
      setStatus(`Paso 1/2: Desconectando de ${fromName}...`, 'info');
      const startRes = await store.triggerAction('devices', 'handoff_device', {
        sourceHostId,
        targetHostId,
        deviceId,
        requesterHostId: store.getLocalHostId() || '',
      });

      const data = (startRes.data || {}) as {
        phase?: string;
        address?: string;
        sourceDisconnected?: boolean;
        sourceMessage?: string;
        targetDeviceId?: string;
        targetIsLocalPc?: boolean;
      };

      const bridge = getNativeBridge();
      const address = data.address || '';
      let disconnectedOk = Boolean(data.sourceDisconnected);
      let sourceNote = data.sourceMessage || '';

      // Case A: Source is THIS Android device -> disconnect locally via native bridge
      if (data.phase === 'disconnect_on_source') {
        if (address && bridge?.disconnectBluetoothDevice) {
          const disc = this.parseNativeResult(bridge.disconnectBluetoothDevice(address));
          disconnectedOk = disc.ok;
          sourceNote = disc.message;
          if (!disc.ok) bridge.openBluetoothSettings?.();
        } else {
          disconnectedOk = false;
          sourceNote = 'No se encontró MAC Bluetooth del dispositivo en este equipo.';
          bridge?.openBluetoothSettings?.();
        }
      } else if (data.phase === 'remote_source_queued') {
        disconnectedOk = true;
        sourceNote = `Orden de desconexión enviada a ${fromName}`;
      }

      setStatus(
        `${disconnectedOk ? '✓' : '⚠'} ${sourceNote || 'Paso 1 finalizado'}. Esperando 2.5 s y conectando en ${toName}...`,
        'info',
      );
      await new Promise((resolve) => setTimeout(resolve, 2500));

      await this.runConnectStep(
        store,
        targetHostId,
        data.targetDeviceId || '',
        Boolean(data.targetIsLocalPc),
        address,
        deviceName,
        fromName,
        toName,
        sourceNote,
        data.targetIsLocalPc ? 2 : 3,
      );

      void store.reportLocalDevices();
      void store.triggerAction('devices', 'refresh');
    } catch (err) {
      setStatus(
        err instanceof Error ? err.message : 'No se pudo completar el cambio.',
        'warn',
      );
    } finally {
      this.handoffBusy = false;
    }
  }

  private async runConnectStep(
    store: AppStore,
    targetHostId: string,
    targetDeviceId: string,
    targetIsLocalPc: boolean,
    address: string,
    deviceName: string,
    fromName: string,
    toName: string,
    sourceNote: string,
    attempts: number,
  ): Promise<void> {
    this.handoffBusy = true;
    const bridge = getNativeBridge();
    const retryTarget = {
      targetHostId,
      targetDeviceId,
      targetIsLocalPc,
      address,
    };
    const setStatus = (
      status: string,
      tone: 'info' | 'ok' | 'warn',
      showRetry = false,
    ) => {
      this.handoffBanner = {
        deviceName,
        fromName,
        toName,
        status,
        tone,
        retryTarget: showRetry ? retryTarget : undefined,
      };
      this.update(store);
      this.root?.querySelector('#devScrollBody')?.scrollTo({ top: 0, behavior: 'smooth' });
    };

    try {
      for (let i = 1; i <= attempts; i++) {
        if (i > 1) {
          const waitMs = i === 2 ? 2500 : 3000;
          setStatus(`Reintentando conexión en ${toName} (${i}/${attempts})...`, 'info');
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }

        if (targetIsLocalPc) {
          const connRes = await store.triggerAction('devices', 'connect_device', {
            hostId: targetHostId,
            deviceId: targetDeviceId,
            deviceName,
            address,
          });
          if (connRes.ok) {
            setStatus(`✓ Listo en ${toName}: ${connRes.message || 'Conectado'}`, 'ok');
            void store.triggerAction('devices', 'refresh');
            return;
          }
          if (i === attempts) {
            const msg = connRes.message || connRes.error || 'No se confirmó conexión.';
            setStatus(
              `${sourceNote ? `${sourceNote} · ` : ''}${msg}`,
              'warn',
              true,
            );
          }
        } else {
          const myHostId = store.getLocalHostId();
          if (myHostId && targetHostId !== myHostId) {
            // Remote target (e.g., Tablet -> Phone or Phone 1 -> Phone 2): queue remote command on server
            const remoteRes = await store.triggerAction('devices', 'connect_device', {
              hostId: targetHostId,
              deviceId: targetDeviceId,
              deviceName,
              address,
            });
            setStatus(
              remoteRes.ok
                ? `✓ ${remoteRes.message || `Orden de conexión enviada a ${toName}`}`
                : `${sourceNote ? `${sourceNote} · ` : ''}${remoteRes.error || 'No se pudo enviar orden.'}`,
              remoteRes.ok ? 'ok' : 'warn',
              !remoteRes.ok,
            );
            return;
          }
          if (address && bridge?.connectBluetoothDevice) {
            const conn = this.parseNativeResult(bridge.connectBluetoothDevice(address));
            if (conn.ok) {
              setStatus(`✓ Conexión iniciada en ${toName}.`, 'ok');
              void store.reportLocalDevices();
              return;
            }
            if (i === attempts) {
              setStatus(
                `${sourceNote ? `${sourceNote} · ` : ''}${conn.message}`,
                'warn',
                true,
              );
            }
          } else {
            bridge?.openBluetoothSettings?.();
            setStatus(
              `${sourceNote ? `${sourceNote} · ` : ''}Ajustes de Bluetooth abiertos en ${toName}.`,
              'warn',
              true,
            );
            return;
          }
        }
      }
    } finally {
      this.handoffBusy = false;
    }
  }
}
