import type {
  DeviceInspection,
  HostDevice,
  PeripheralCategory,
  PeripheralDevice,
  PeripheralTransport,
} from '@artag/contracts';
import { ICONS } from '../../../icons';

export type FilterMode = 'all' | 'active' | 'inactive';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function categoryIcon(cat: PeripheralCategory): string {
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

export function transportLabel(t: PeripheralTransport): string {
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

export function hostKindIcon(kind: HostDevice['kind']): string {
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

export function isDeviceActive(dev: PeripheralDevice): boolean {
  return dev.connected;
}

export function hasDeviceOnHost(host: HostDevice, dev: PeripheralDevice): boolean {
  const addr = dev.address?.toUpperCase();
  const name = dev.name.trim().toLowerCase();
  return host.peripherals.some(
    (p) => (addr && p.address?.toUpperCase() === addr) || p.name.trim().toLowerCase() === name
  );
}

export function renderThresholdsPanel(low: number, critical: number): string {
  return `
    <section class="dev-settings-card" id="devSettingsCard">
      <div class="dev-inspect-head">
        <div>
          <h3>Alertas de batería</h3>
          <p class="dev-muted">Configura cuándo avisar batería baja o crítica</p>
        </div>
        <button type="button" class="dev-icon-btn" id="devCloseSettingsBtn" aria-label="Cerrar">${ICONS.close}</button>
      </div>
      <div class="dev-thresholds-grid">
        <label class="dev-threshold-field">
          <span>Batería baja (%)</span>
          <input type="number" id="devLowThresholdInput" min="5" max="50" value="${low}" />
        </label>
        <label class="dev-threshold-field">
          <span>Batería crítica (%)</span>
          <input type="number" id="devCriticalThresholdInput" min="2" max="49" value="${critical}" />
        </label>
      </div>
      <div class="dev-settings-actions">
        <button type="button" class="dev-connect-btn" id="devSaveThresholdsBtn">Guardar umbrales</button>
      </div>
    </section>
  `;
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

export function canOfferHandoff(dev: PeripheralDevice): boolean {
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

export function renderBatteryBadge(dev: PeripheralDevice): string {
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

export function renderInspectionPanel(ins: DeviceInspection): string {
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
                    `<div class="dev-raw-row"><span class="dev-raw-key">${escapeHtml(k.replace('DEVPKEY_Device_', ''))}</span><span class="dev-raw-val">${escapeHtml(v)}</span></div>`
                )
                .join('')}
            </div>`
          : ''
      }
    </section>
  `;
}

export function renderDeviceRow(
  host: HostDevice,
  dev: PeripheralDevice,
  otherHosts: HostDevice[]
): string {
  const showHandoff = otherHosts.length > 0 && canOfferHandoff(dev) && dev.connected;
  const showDisconnect = canOfferHandoff(dev) && dev.connected;
  const showConnect = canOfferHandoff(dev) && !dev.connected;
  const singleTarget = otherHosts.length === 1 ? otherHosts[0] : null;
  const singleTargetPaired = singleTarget ? hasDeviceOnHost(singleTarget, dev) : true;
  const handoffBtnHtml = !showHandoff
    ? ''
    : singleTarget
      ? `<button type="button" class="dev-handoff-btn ${!singleTarget.online || !singleTargetPaired ? 'is-warn' : ''}" data-handoff-dev="${escapeHtml(dev.name)}" data-from="${escapeHtml(host.name)}" data-to="${escapeHtml(singleTarget.name)}" data-target-id="${escapeHtml(singleTarget.id)}" data-src-id="${escapeHtml(host.id)}" data-dev-id="${escapeHtml(dev.id)}" title="Pasar a ${escapeHtml(singleTarget.name)}">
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
          ${
            showDisconnect
              ? `<button type="button" class="dev-disconnect-btn" data-disc-host="${escapeHtml(host.id)}" data-disc-dev="${escapeHtml(dev.id)}" data-disc-name="${escapeHtml(dev.name)}" data-disc-addr="${escapeHtml(dev.address || '')}">
                  Desconectar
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
