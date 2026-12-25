import type {
  BatteryStatus,
  DeviceAlert,
  HostDevice,
  HostDeviceKind,
  PeripheralCategory,
  PeripheralDevice,
  PeripheralTransport,
} from '@artag/contracts';
import type { DeviceOverridesPort } from '../../../domain/ports/out/DeviceOverridesPort.js';

export const ALLOWED_CATEGORIES: readonly PeripheralCategory[] = [
  'audio',
  'gamepad',
  'mouse',
  'keyboard',
  'watch',
  'display',
  'storage',
  'phone',
  'other',
];

export const ALLOWED_TRANSPORTS: readonly PeripheralTransport[] = [
  'bluetooth',
  'ble',
  'dongle_24g',
  'usb',
  'wired',
  'unknown',
];

export const ALLOWED_HOST_KINDS: readonly HostDeviceKind[] = ['pc', 'tablet', 'phone', 'other'];

export function validCategory(value: unknown): PeripheralCategory {
  return typeof value === 'string' && ALLOWED_CATEGORIES.includes(value as PeripheralCategory)
    ? (value as PeripheralCategory)
    : 'other';
}

export function validTransport(value: unknown): PeripheralTransport {
  return typeof value === 'string' && ALLOWED_TRANSPORTS.includes(value as PeripheralTransport)
    ? (value as PeripheralTransport)
    : 'unknown';
}

export function validHostKind(value: unknown): HostDeviceKind {
  return typeof value === 'string' && ALLOWED_HOST_KINDS.includes(value as HostDeviceKind)
    ? (value as HostDeviceKind)
    : 'other';
}

export function computeBatteryStatus(
  batteryPercent: number | null,
  transport: PeripheralTransport,
  lowThreshold: number,
  criticalThreshold: number,
  rawStatus?: unknown,
): BatteryStatus {
  if (rawStatus === 'charging') return 'charging';
  if (batteryPercent !== null && Number.isFinite(batteryPercent)) {
    if (batteryPercent <= criticalThreshold) return 'critical';
    if (batteryPercent <= lowThreshold) return 'low';
    return 'ok';
  }
  if (transport === 'wired') return 'not_applicable';
  return 'unknown';
}

export function cleanBluetoothMac(address?: string): string {
  return address ? address.replace(/[^0-9A-Fa-f]/g, '').toUpperCase() : '';
}

export function buildOverrideKey(
  hostId: string,
  dev: Pick<PeripheralDevice, 'id' | 'address'>,
): string {
  const mac = cleanBluetoothMac(dev.address);
  if (/^[0-9A-F]{12}$/.test(mac)) return `mac:${mac}`;
  return `id:${hostId}:${dev.id}`;
}

export function applyDeviceOverride(
  hostId: string,
  dev: PeripheralDevice,
  overridesPort?: DeviceOverridesPort,
): PeripheralDevice {
  const originalName = dev.originalName || dev.name;
  const ov = overridesPort?.get(buildOverrideKey(hostId, dev));
  if (!ov) {
    return {
      ...dev,
      originalName,
      name: originalName,
      alias: undefined,
      protected: false,
    };
  }
  return {
    ...dev,
    originalName,
    alias: ov.alias || undefined,
    name: ov.alias || originalName,
    category: ov.category || dev.category,
    protected: Boolean(ov.protected),
  };
}

export function sortHosts(hosts: HostDevice[], localHostId: string | null): HostDevice[] {
  return [...hosts].sort((a, b) => {
    if (a.id === localHostId) return -1;
    if (b.id === localHostId) return 1;
    if (a.kind === 'pc' && b.kind !== 'pc') return -1;
    if (a.kind !== 'pc' && b.kind === 'pc') return 1;
    return a.name.localeCompare(b.name);
  });
}

export function evaluateHostBatteryAlerts(
  host: HostDevice,
  lowThreshold: number,
  criticalThreshold: number,
  alertedKeys: Set<string>,
  now = Date.now(),
): DeviceAlert[] {
  const newAlerts: DeviceAlert[] = [];

  for (const dev of host.peripherals) {
    if (dev.batteryPercent === null || dev.batteryStatus === 'charging') continue;
    const lowKey = `${host.id}:${dev.id}:low`;
    const critKey = `${host.id}:${dev.id}:critical`;

    if (dev.batteryPercent <= criticalThreshold) {
      if (!alertedKeys.has(critKey)) {
        alertedKeys.add(critKey);
        newAlerts.push({
          id: `alert_${now}_${Math.random().toString(36).slice(2, 7)}`,
          hostId: host.id,
          hostName: host.name,
          deviceId: dev.id,
          deviceName: dev.name,
          kind: 'critical_battery',
          batteryPercent: dev.batteryPercent,
          message: `Batería crítica (${dev.batteryPercent}%) en ${dev.name} (${host.name})`,
          createdAt: now,
        });
      }
    } else if (dev.batteryPercent <= lowThreshold) {
      if (!alertedKeys.has(lowKey)) {
        alertedKeys.add(lowKey);
        newAlerts.push({
          id: `alert_${now}_${Math.random().toString(36).slice(2, 7)}`,
          hostId: host.id,
          hostName: host.name,
          deviceId: dev.id,
          deviceName: dev.name,
          kind: 'low_battery',
          batteryPercent: dev.batteryPercent,
          message: `Batería baja (${dev.batteryPercent}%) en ${dev.name} (${host.name})`,
          createdAt: now,
        });
      }
    } else {
      alertedKeys.delete(lowKey);
      alertedKeys.delete(critKey);
    }
  }

  return newAlerts;
}

export function normalizeReportedPeripherals(
  hostId: string,
  rawPeripherals: unknown[],
  lowThreshold: number,
  criticalThreshold: number,
  now = Date.now(),
): PeripheralDevice[] {
  return rawPeripherals
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const transport = validTransport(item.transport);
      const batteryPercent =
        typeof item.batteryPercent === 'number' && Number.isFinite(item.batteryPercent)
          ? Math.max(0, Math.min(100, Math.round(item.batteryPercent)))
          : null;
      return {
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `${hostId}_dev_${idx}`,
        hostId,
        name:
          typeof item.name === 'string' && item.name.trim()
            ? item.name.trim()
            : 'Periférico',
        category: validCategory(item.category),
        transport,
        connected: item.connected !== false,
        batteryPercent,
        batteryStatus: computeBatteryStatus(
          batteryPercent,
          transport,
          lowThreshold,
          criticalThreshold,
          item.batteryStatus,
        ),
        source: typeof item.source === 'string' && item.source ? item.source : 'remote',
        address: cleanBluetoothMac(typeof item.address === 'string' ? item.address : undefined) || undefined,
        manufacturer: typeof item.manufacturer === 'string' ? item.manufacturer : undefined,
        vid: typeof item.vid === 'string' ? item.vid : undefined,
        pid: typeof item.pid === 'string' ? item.pid : undefined,
        hasStorage: Boolean(item.hasStorage),
        updatedAt: now,
      };
    });
}
