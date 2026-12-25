import type { DevicesState } from '@artag/contracts';
import type { AppStore } from '../../../application/AppStore';
import { ICONS } from '../../icons';
import '../../styles/devices.css';
import {
  runConnectStep,
  runDisconnectAction,
  runRealHandoff,
  type HandoffBannerState,
} from './devices/devicesHandoff';
import {
  escapeHtml,
  hostKindIcon,
  isDeviceActive,
  renderBatterySummary,
  renderDeviceRow,
  renderInspectionPanel,
  type FilterMode,
} from './devices/devicesUtils';
import {
  renderEditDeviceModal,
  renderPickerModal,
  renderThresholdsPanel,
} from './devices/devicesModals';
import {
  buildProfileRulesFromModal,
  renderCreateProfileModal,
  renderProfilesBar,
  runDeviceProfile,
} from './devices/devicesProfiles';

export class DevicesViewController {
  private root: HTMLElement | null = null;
  private store: AppStore | null = null;
  private inspectDismissedAt = 0;
  private filterMode: FilterMode = 'all';
  private readonly hostExpanded = new Map<string, boolean>();
  private readonly sectionExpanded = new Map<string, boolean>();
  private handoffBanner: HandoffBannerState | null = null;
  private handoffBusy = false;
  private settingsOpen = false;
  private profileModalOpen = false;
  private confirmRemoveHostId: string | null = null;
  private pickerState: {
    sourceHostId: string;
    sourceHostName: string;
    deviceId: string;
    deviceName: string;
  } | null = null;
  private editState: {
    hostId: string;
    deviceId: string;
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
          <button type="button" class="dev-icon-btn" id="devSettingsBtn" title="Configurar alertas" aria-label="Configurar alertas">${ICONS.settings}</button>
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
        <div id="devProfilesMount"></div>
        <div id="devBatteryStripMount"></div>
        <div id="devSettingsMount"></div>
        <div id="devHandoffMount"></div>
        <div class="dev-alerts" id="devAlerts" style="display:none;"></div>
        <div class="dev-error" id="devError" style="display:none;"></div>
        <div id="devInspectMount"></div>
        <div class="dev-hosts-list" id="devHostsList"></div>
      </div>
      <div id="devPickerMount"></div>
      <div id="devEditMount"></div>
      <div id="devProfileModalMount"></div>
    `;

    container.innerHTML = '';
    container.appendChild(root);
    this.root = root;

    root.querySelector('#devBackBtn')?.addEventListener('click', () => this.store?.goHome());
    root.querySelector('#devSettingsBtn')?.addEventListener('click', () => {
      this.settingsOpen = !this.settingsOpen;
      if (this.store) this.update(this.store);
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
      for (const h of hosts) this.hostExpanded.set(h.id, false);
      if (this.store) this.update(this.store);
    });

    this.update(store);
  }

  private isHostOpen(hostId: string, index: number): boolean {
    if (!this.hostExpanded.has(hostId)) this.hostExpanded.set(hostId, index < 2);
    return this.hostExpanded.get(hostId) ?? true;
  }

  private isSectionOpen(key: string, defaultOpen: boolean): boolean {
    if (!this.sectionExpanded.has(key)) this.sectionExpanded.set(key, defaultOpen);
    return this.sectionExpanded.get(key) ?? defaultOpen;
  }

  private setBannerAndScroll(store: AppStore, banner: HandoffBannerState): void {
    this.handoffBanner = banner;
    this.update(store);
    this.root?.querySelector('#devScrollBody')?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  update(store: AppStore): void {
    this.store = store;
    if (!this.root) return;
    const state: DevicesState = store.getDevicesState();

    const totalActive = state.hosts.reduce(
      (sum, h) => sum + h.peripherals.filter(isDeviceActive).length,
      0
    );
    const totalPeripherals = state.hosts.reduce((sum, h) => sum + h.peripherals.length, 0);
    const sub = this.root.querySelector('#devStatusSub');
    if (sub) {
      sub.textContent = state.scanning
        ? 'Escaneando periféricos...'
        : `${state.hosts.length} equipo${state.hosts.length === 1 ? '' : 's'} • ${totalActive}/${totalPeripherals} activos`;
    }

    this.renderProfiles(store, state);
    this.renderBatteryStrip(store, state);
    this.renderSettings(store, state);
    this.renderHandoffBanner(store);

    const errEl = this.root.querySelector<HTMLElement>('#devError');
    if (errEl) {
      if (state.lastError) {
        errEl.textContent = state.lastError;
        errEl.style.display = 'block';
      } else {
        errEl.style.display = 'none';
      }
    }

    this.renderAlerts(state);
    this.renderInspection(state);
    this.renderHosts(store, state);
    this.renderPicker(store, state);
    this.renderEditSheet(store, state);
    this.renderProfileModal(store, state);
  }

  private renderProfiles(store: AppStore, state: DevicesState): void {
    const mount = this.root?.querySelector<HTMLElement>('#devProfilesMount');
    if (!mount) return;
    mount.innerHTML = renderProfilesBar(state.profiles || [], state.hosts);
    mount.querySelector('#devAddProfileBtn')?.addEventListener('click', () => {
      this.profileModalOpen = true;
      this.renderProfileModal(store, store.getDevicesState());
    });
    mount.querySelectorAll<HTMLButtonElement>('[data-del-profile]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delProfile;
        if (id) void store.triggerAction('devices', 'delete_profile', { id });
      });
    });
    mount.querySelectorAll<HTMLButtonElement>('[data-run-profile]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.handoffBusy) return;
        const id = btn.dataset.runProfile;
        const profile = state.profiles.find((p) => p.id === id);
        if (!profile) return;
        this.handoffBusy = true;
        void runDeviceProfile({
          store,
          profile,
          setBanner: (next) => this.setBannerAndScroll(store, next),
        }).finally(() => {
          this.handoffBusy = false;
        });
      });
    });
  }

  private renderProfileModal(store: AppStore, state: DevicesState): void {
    const mount = this.root?.querySelector<HTMLElement>('#devProfileModalMount');
    if (!mount) return;
    if (!this.profileModalOpen) {
      mount.innerHTML = '';
      return;
    }
    mount.innerHTML = renderCreateProfileModal(state.hosts);
    const close = () => {
      this.profileModalOpen = false;
      mount.innerHTML = '';
    };
    mount.querySelector('#devCloseProfileBtn')?.addEventListener('click', close);
    mount.querySelector('#devProfileBackdrop')?.addEventListener('click', (e) => {
      if (e.target === mount.querySelector('#devProfileBackdrop')) close();
    });
    mount.querySelector('#devSaveProfileBtn')?.addEventListener('click', () => {
      const name = mount.querySelector<HTMLInputElement>('#devProfileNameInput')?.value.trim() || '';
      const rules = buildProfileRulesFromModal(mount);
      if (!name || !rules.length) {
        this.setBannerAndScroll(store, {
          deviceName: 'Nuevo perfil',
          fromName: 'Validación',
          toName: 'Incompleto',
          status: 'Escribe un nombre y selecciona al menos un periférico transferible.',
          tone: 'warn',
        });
        return;
      }
      void store.triggerAction('devices', 'save_profile', { name, rules }).then(close);
    });
  }

  private renderBatteryStrip(store: AppStore, state: DevicesState): void {
    const mount = this.root?.querySelector<HTMLElement>('#devBatteryStripMount');
    if (!mount) return;
    mount.innerHTML = renderBatterySummary(state.hosts);
    mount.querySelectorAll<HTMLButtonElement>('[data-jump-host]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hostId = btn.dataset.jumpHost;
        if (!hostId) return;
        this.hostExpanded.set(hostId, true);
        this.sectionExpanded.set(`${hostId}:active`, true);
        this.update(store);
        const card = this.root?.querySelector<HTMLElement>(
          `[data-toggle-host="${CSS.escape(hostId)}"]`
        );
        card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  private renderSettings(store: AppStore, state: DevicesState): void {
    const mount = this.root?.querySelector<HTMLElement>('#devSettingsMount');
    if (!mount) return;
    this.root?.querySelector('#devSettingsBtn')?.classList.toggle('is-active', this.settingsOpen);
    if (!this.settingsOpen) {
      mount.innerHTML = '';
      return;
    }
    mount.innerHTML = renderThresholdsPanel(
      state.lowBatteryThreshold,
      state.criticalBatteryThreshold
    );
    mount.querySelector('#devCloseSettingsBtn')?.addEventListener('click', () => {
      this.settingsOpen = false;
      this.update(store);
    });
    mount.querySelector('#devSaveThresholdsBtn')?.addEventListener('click', () => {
      const lowInput = mount.querySelector<HTMLInputElement>('#devLowThresholdInput');
      const critInput = mount.querySelector<HTMLInputElement>('#devCriticalThresholdInput');
      const low = Number(lowInput?.value ?? state.lowBatteryThreshold);
      const critical = Number(critInput?.value ?? state.criticalBatteryThreshold);
      void store
        .triggerAction('devices', 'set_thresholds', {
          lowBatteryThreshold: Number.isFinite(low) ? low : state.lowBatteryThreshold,
          criticalBatteryThreshold: Number.isFinite(critical)
            ? critical
            : state.criticalBatteryThreshold,
        })
        .then((res) => {
          this.settingsOpen = false;
          this.setBannerAndScroll(store, {
            deviceName: 'Alertas de batería',
            fromName: 'Umbrales',
            toName: 'Actualizados',
            status: res.ok
              ? res.message || 'Umbrales guardados.'
              : res.error || 'No se pudieron guardar los umbrales.',
            tone: res.ok ? 'ok' : 'warn',
          });
        });
    });
  }

  private renderHandoffBanner(store: AppStore): void {
    const handoffMount = this.root?.querySelector<HTMLElement>('#devHandoffMount');
    if (!handoffMount) return;
    if (!this.handoffBanner) {
      handoffMount.innerHTML = '';
      return;
    }
    const b = this.handoffBanner;
    const retryBtnHtml = b.retryTarget
      ? `<button type="button" class="dev-connect-btn" id="devRetryConnectBtn">Conectar en ${escapeHtml(b.toName)}</button>`
      : '';
    const undoBtnHtml = b.undoTarget
      ? `<button type="button" class="dev-handoff-btn" id="devUndoHandoffBtn">⇄ Devolver a ${escapeHtml(b.undoTarget.toName)}</button>`
      : '';
    const actionsHtml =
      retryBtnHtml || undoBtnHtml
        ? `<div class="dev-banner-actions">${retryBtnHtml}${undoBtnHtml}</div>`
        : '';
    handoffMount.innerHTML = `
      <div class="dev-handoff-banner tone-${b.tone}">
        <div>
          <strong>⇄ ${escapeHtml(b.deviceName)} (${escapeHtml(b.fromName)} → ${escapeHtml(b.toName)})</strong>
          <p>${escapeHtml(b.status)}</p>
          ${actionsHtml}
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
      this.handoffBusy = true;
      void runConnectStep({
        store,
        targetHostId: rt.targetHostId,
        targetDeviceId: rt.targetDeviceId,
        targetIsLocalPc: rt.targetIsLocalPc,
        address: rt.address,
        deviceName: b.deviceName,
        fromName: b.fromName,
        toName: b.toName,
        sourceNote: '',
        attempts: 1,
        setBanner: (next) => this.setBannerAndScroll(store, next),
      }).finally(() => {
        this.handoffBusy = false;
      });
    });
    handoffMount.querySelector('#devUndoHandoffBtn')?.addEventListener('click', () => {
      const ut = this.handoffBanner?.undoTarget;
      if (!ut || this.handoffBusy) return;
      this.handoffBusy = true;
      void runRealHandoff({
        store,
        sourceHostId: ut.sourceHostId,
        targetHostId: ut.targetHostId,
        deviceId: ut.deviceId,
        deviceName: b.deviceName,
        fromName: ut.fromName,
        toName: ut.toName,
        setBanner: (next) => this.setBannerAndScroll(store, next),
      }).finally(() => {
        this.handoffBusy = false;
      });
    });
  }

  private renderAlerts(state: DevicesState): void {
    const alertsEl = this.root?.querySelector<HTMLElement>('#devAlerts');
    if (!alertsEl) return;
    if (!state.alerts.length) {
      alertsEl.style.display = 'none';
      return;
    }
    alertsEl.style.display = 'flex';
    const headerHtml = `
      <div class="dev-alerts-head">
        <span>Alertas (${state.alerts.length})</span>
        <button type="button" class="dev-mini-btn" id="devClearAlertsBtn">Limpiar todas</button>
      </div>
    `;
    alertsEl.innerHTML =
      headerHtml +
      state.alerts
        .slice(0, 4)
        .map(
          (a) => `
          <div class="dev-alert-item ${a.kind === 'critical_battery' ? 'critical' : 'low'}">
            <span class="dev-alert-text">${ICONS.bell}<span>${escapeHtml(a.message)}</span></span>
            <button type="button" class="dev-alert-dismiss" data-dismiss="${escapeHtml(a.id)}" aria-label="Descartar">${ICONS.close}</button>
          </div>
        `
        )
        .join('');
    alertsEl.querySelector('#devClearAlertsBtn')?.addEventListener('click', () => {
      void this.store?.triggerAction('devices', 'clear_alerts');
    });
    alertsEl.querySelectorAll<HTMLButtonElement>('[data-dismiss]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const alertId = btn.dataset.dismiss;
        if (alertId) void this.store?.triggerAction('devices', 'dismiss_alert', { alertId });
      });
    });
  }

  private renderInspection(state: DevicesState): void {
    const inspectMount = this.root?.querySelector<HTMLElement>('#devInspectMount');
    if (!inspectMount) return;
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

  private renderHosts(store: AppStore, state: DevicesState): void {
    const listEl = this.root?.querySelector<HTMLElement>('#devHostsList');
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
        const inactiveOpen = this.isSectionOpen(`${host.id}:inactive`, this.filterMode === 'inactive');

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
              ${
                host.kind !== 'pc'
                  ? `<div class="dev-host-footer">
                      <button type="button" class="dev-remove-host-btn ${this.confirmRemoveHostId === host.id ? 'is-confirm' : ''}" data-remove-host="${escapeHtml(host.id)}">
                        ${this.confirmRemoveHostId === host.id ? 'Confirmar quitar equipo' : 'Quitar equipo'}
                      </button>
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
        this.hostExpanded.set(id, !(this.hostExpanded.get(id) ?? true));
        this.update(store);
      });
    });
    listEl.querySelectorAll<HTMLButtonElement>('[data-toggle-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.toggleSection;
        if (!key) return;
        this.sectionExpanded.set(key, !(this.sectionExpanded.get(key) ?? false));
        this.update(store);
      });
    });
    listEl.querySelectorAll<HTMLButtonElement>('.dev-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hostId = btn.dataset.editHost || '';
        const deviceId = btn.dataset.editDev || '';
        if (!hostId || !deviceId) return;
        this.editState = { hostId, deviceId };
        this.renderEditSheet(store, store.getDevicesState());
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
        const host = store.getDevicesState().hosts.find((h) => h.id === hostId);
        if (!host) return;
        this.handoffBusy = true;
        void runConnectStep({
          store,
          targetHostId: host.id,
          targetDeviceId: btn.dataset.connectDev || '',
          targetIsLocalPc: host.kind === 'pc',
          address: btn.dataset.connectAddr || '',
          deviceName: btn.dataset.connectName || 'Dispositivo',
          fromName: 'Emparejado',
          toName: host.name,
          sourceNote: '',
          attempts: 1,
          setBanner: (next) => this.setBannerAndScroll(store, next),
        }).finally(() => {
          this.handoffBusy = false;
        });
      });
    });
    listEl.querySelectorAll<HTMLButtonElement>('[data-remove-host]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hostId = btn.dataset.removeHost;
        if (!hostId) return;
        if (this.confirmRemoveHostId !== hostId) {
          this.confirmRemoveHostId = hostId;
          this.update(store);
          return;
        }
        this.confirmRemoveHostId = null;
        void this.store?.triggerAction('devices', 'remove_host', { hostId });
      });
    });
    listEl.querySelectorAll<HTMLButtonElement>('.dev-disconnect-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.handoffBusy) return;
        const hostId = btn.dataset.discHost || '';
        const host = store.getDevicesState().hosts.find((h) => h.id === hostId);
        if (!host) return;
        this.handoffBusy = true;
        void runDisconnectAction({
          store,
          hostId: host.id,
          hostName: host.name,
          deviceId: btn.dataset.discDev || '',
          deviceName: btn.dataset.discName || 'Dispositivo',
          address: btn.dataset.discAddr || '',
          setBanner: (next) => this.setBannerAndScroll(store, next),
        }).finally(() => {
          this.handoffBusy = false;
        });
      });
    });
    listEl.querySelectorAll<HTMLButtonElement>('.dev-handoff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.handoffBusy) return;
        const sourceHostId = btn.dataset.srcId || '';
        const deviceId = btn.dataset.devId || '';
        const deviceName = btn.dataset.handoffDev || 'Dispositivo';
        const fromName = btn.dataset.from || 'equipo actual';

        if (btn.dataset.openPicker === '1') {
          this.pickerState = { sourceHostId, sourceHostName: fromName, deviceId, deviceName };
          this.update(store);
          return;
        }
        this.handoffBusy = true;
        void runRealHandoff({
          store,
          sourceHostId,
          targetHostId: btn.dataset.targetId || '',
          deviceId,
          deviceName,
          fromName,
          toName: btn.dataset.to || 'otro equipo',
          setBanner: (next) => this.setBannerAndScroll(store, next),
        }).finally(() => {
          this.handoffBusy = false;
        });
      });
    });
  }

  private renderPicker(store: AppStore, state: DevicesState): void {
    const pickerMount = this.root?.querySelector<HTMLElement>('#devPickerMount');
    if (!pickerMount) return;
    if (!this.pickerState) {
      pickerMount.innerHTML = '';
      return;
    }
    const ps = this.pickerState;
    const srcHost = state.hosts.find((h) => h.id === ps.sourceHostId);
    const srcDev = srcHost?.peripherals.find((d) => d.id === ps.deviceId);
    const targets = state.hosts.filter((h) => h.id !== ps.sourceHostId);
    pickerMount.innerHTML = renderPickerModal({
      deviceName: ps.deviceName,
      sourceHostName: ps.sourceHostName,
      srcDev,
      targets,
    });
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
        this.handoffBusy = true;
        void runRealHandoff({
          store,
          sourceHostId: src.sourceHostId,
          targetHostId,
          deviceId: src.deviceId,
          deviceName: src.deviceName,
          fromName: src.sourceHostName,
          toName,
          setBanner: (next) => this.setBannerAndScroll(store, next),
        }).finally(() => {
          this.handoffBusy = false;
        });
      });
    });
  }

  private renderEditSheet(store: AppStore, state: DevicesState): void {
    const mount = this.root?.querySelector<HTMLElement>('#devEditMount');
    if (!mount) return;
    if (!this.editState) {
      mount.innerHTML = '';
      return;
    }
    const { hostId, deviceId } = this.editState;
    const host = state.hosts.find((h) => h.id === hostId);
    const dev = host?.peripherals.find((d) => d.id === deviceId);
    if (!host || !dev) {
      this.editState = null;
      mount.innerHTML = '';
      return;
    }
    mount.innerHTML = renderEditDeviceModal(host, dev);
    const close = () => {
      this.editState = null;
      mount.innerHTML = '';
    };
    mount.querySelector('#devCloseEditBtn')?.addEventListener('click', close);
    mount.querySelector('#devEditBackdrop')?.addEventListener('click', (e) => {
      if (e.target === mount.querySelector('#devEditBackdrop')) close();
    });
    mount.querySelector('#devResetEditBtn')?.addEventListener('click', () => {
      void store
        .triggerAction('devices', 'set_device_override', {
          hostId,
          deviceId,
          reset: true,
        })
        .then(close);
    });
    mount.querySelector('#devSaveEditBtn')?.addEventListener('click', () => {
      const alias = mount.querySelector<HTMLInputElement>('#devEditAliasInput')?.value ?? '';
      const category = mount.querySelector<HTMLSelectElement>('#devEditCategorySelect')?.value ?? dev.category;
      const isProtected = Boolean(
        mount.querySelector<HTMLInputElement>('#devEditProtectedCheck')?.checked
      );
      void store
        .triggerAction('devices', 'set_device_override', {
          hostId,
          deviceId,
          alias,
          category,
          protected: isProtected,
        })
        .then(close);
    });
  }
}
