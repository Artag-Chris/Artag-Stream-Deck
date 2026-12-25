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
      return ICONS.volumeUp;
    case 'gamepad':
      return ICONS.gamepad;
    case 'mouse':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3" width="12" height="18" rx="6"/><line x1="12" y1="7" x2="12" y2="11"/></svg>`;
    case 'keyboard':
      return ICONS.keyboard;
    case 'watch':
      return ICONS.clock;
    case 'display':
      return ICONS.system;
    case 'storage':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="8" x2="17" y2="8"/><line x1="7" y1="12" x2="13" y2="12"/></svg>`;
    case 'phone':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`;
    default:
      return ICONS.bluetooth;
  }
}

export function categoryLabel(cat: PeripheralCategory): string {
  switch (cat) {
    case 'audio':
      return 'Audio';
    case 'gamepad':
      return 'Control / Gamepad';
    case 'mouse':
      return 'Mouse';
    case 'keyboard':
      return 'Teclado';
    case 'watch':
      return 'Reloj';
    case 'display':
      return 'Pantalla';
    case 'storage':
      return 'Almacenamiento';
    case 'phone':
      return 'Teléfono';
    default:
      return 'Otro';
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
      return ICONS.system;
    case 'tablet':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`;
    case 'phone':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`;
    default:
      return ICONS.devices;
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

export function renderBatterySummary(hosts: HostDevice[]): string {
  const entries: Array<{ host: HostDevice; dev: PeripheralDevice }> = [];
  for (const host of hosts) {
    for (const dev of host.peripherals) {
      if (dev.batteryPercent === null || !dev.connected) continue;
      entries.push({ host, dev });
    }
  }
  if (!entries.length) return '';
  entries.sort((a, b) => (a.dev.batteryPercent ?? 100) - (b.dev.batteryPercent ?? 100));

  return `
    <div class="dev-batt-strip" aria-label="Resumen de baterías">
      ${entries
        .map(({ host, dev }) => {
          const pct = dev.batteryPercent ?? 0;
          const cls =
            dev.batteryStatus === 'critical'
              ? 'critical'
              : dev.batteryStatus === 'low'
                ? 'low'
                : dev.batteryStatus === 'charging'
                  ? 'charging'
                  : 'ok';
          return `
            <button type="button" class="dev-batt-chip ${cls}" data-jump-host="${escapeHtml(host.id)}" title="${escapeHtml(dev.name)} (${escapeHtml(host.name)})">
              <span class="dev-batt-chip-icon">${categoryIcon(dev.category)}</span>
              <span class="dev-batt-chip-text">
                <strong>${escapeHtml(dev.name)}</strong>
                <small>${escapeHtml(host.name)}</small>
              </span>
              <span class="dev-batt-chip-pct">${dev.batteryStatus === 'charging' ? '⚡' : ''}${pct}%</span>
            </button>
          `;
        })
        .join('')}
    </div>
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
  if (dev.protected) {
    return false;
  }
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
            ${dev.protected ? `<span class="dev-tag protected">Protegido</span>` : ''}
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
          <button type="button" class="dev-edit-btn" data-edit-host="${escapeHtml(host.id)}" data-edit-dev="${escapeHtml(dev.id)}" title="Editar alias o categoría" aria-label="Editar">
            ${ICONS.edit}
          </button>
          <button type="button" class="dev-inspect-btn" data-host="${escapeHtml(host.id)}" data-dev="${escapeHtml(dev.id)}">
            Inspeccionar
          </button>
        </div>
      </div>
    </div>
  `;
}
