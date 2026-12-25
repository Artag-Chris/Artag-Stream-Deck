import {
  INITIAL_DEVICES_STATE,
  type ActionResult,
  type BatteryStatus,
  type DeviceAlert,
  type DeviceInspection,
  type DeviceRemoteCommand,
  type DevicesActionType,
  type DevicesState,
  type HostDevice,
  type HostDeviceKind,
  type ModuleDescriptor,
  type PeripheralCategory,
  type PeripheralDevice,
  type PeripheralTransport,
} from '@artag/contracts';
import type {
  DeckModulePort,
  StateChangeCallback,
} from '../../../domain/ports/out/DeckModulePort.js';
import type { DevicesPort } from '../../../domain/ports/out/DevicesPort.js';
import type { DeviceOverridesPort } from '../../../domain/ports/out/DeviceOverridesPort.js';

const POLL_INTERVAL_MS = 30_000;
const HOST_STALE_MS = 120_000;
const COMMAND_TTL_MS = 25_000;
const MAX_ALERTS = 30;

function validCategory(value: unknown): PeripheralCategory {
  const allowed: PeripheralCategory[] = [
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
  return typeof value === 'string' && allowed.includes(value as PeripheralCategory)
    ? (value as PeripheralCategory)
    : 'other';
}

function validTransport(value: unknown): PeripheralTransport {
  const allowed: PeripheralTransport[] = [
    'bluetooth',
    'ble',
    'dongle_24g',
    'usb',
    'wired',
    'unknown',
  ];
  return typeof value === 'string' && allowed.includes(value as PeripheralTransport)
    ? (value as PeripheralTransport)
    : 'unknown';
}

function validHostKind(value: unknown): HostDeviceKind {
  const allowed: HostDeviceKind[] = ['pc', 'tablet', 'phone', 'other'];
  return typeof value === 'string' && allowed.includes(value as HostDeviceKind)
    ? (value as HostDeviceKind)
    : 'other';
}

function computeStatus(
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

export class DevicesModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'devices',
    name: 'Dispositivos',
    subtitle: 'Periféricos, Bluetooth y baterías por equipo',
    icon: 'devices',
    accentColor: '#06b6d4',
    category: 'system',
    capabilities: [
      'refresh',
      'report_host',
      'remove_host',
      'inspect_device',
      'disconnect_device',
      'connect_device',
      'handoff_device',
      'set_device_override',
      'ack_command',
      'open_bt_settings',
      'set_thresholds',
      'dismiss_alert',
      'clear_alerts',
    ],
    available: true,
  };

  private state: DevicesState = {
    ...INITIAL_DEVICES_STATE,
    hosts: [],
    alerts: [],
    pendingCommands: [],
  };
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly alertedKeys = new Set<string>();
  private localHostId: string | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private scanning = false;
  private pendingRefresh = false;

  constructor(
    private readonly devicesPort: DevicesPort,
    enableAutoPoll = true,
    private readonly shouldAutoPoll: () => boolean = () => true,
    private readonly overridesPort?: DeviceOverridesPort,
  ) {
    if (enableAutoPoll) {
      void this.refreshLocalHost();
      this.pollTimer = setInterval(() => {
        this.pruneStaleState();
        if (!this.shouldAutoPoll()) return;
        void this.refreshLocalHost();
      }, POLL_INTERVAL_MS);
    }
  }

  getState(): DevicesState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.devicesPort.dispose();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private patchState(partial: Partial<DevicesState>): void {
    this.state = { ...this.state, ...partial };
    this.emit();
  }

  private pruneStaleState(now = Date.now()): void {
    let changed = false;
    const nextHosts = this.state.hosts.map((host) => {
      if (host.id === this.localHostId) return host;
      const shouldBeOnline = now - host.updatedAt <= HOST_STALE_MS;
      if (host.online === shouldBeOnline) return host;
      changed = true;
      return { ...host, online: shouldBeOnline };
    });
    const cutoff = now - COMMAND_TTL_MS;
    const nextCommands = this.state.pendingCommands.filter((c) => c.createdAt > cutoff);
    if (nextCommands.length !== this.state.pendingCommands.length) {
      changed = true;
    }
    if (changed) {
      this.patchState({
        hosts: nextHosts,
        pendingCommands: nextCommands,
        updatedAt: now,
      });
    }
  }

  private queueRemoteCommand(params: {
    targetHostId: string;
    action: DeviceRemoteCommand['action'];
    address: string;
    deviceId?: string;
    deviceName: string;
  }): DeviceRemoteCommand {
    const now = Date.now();
    const cmd: DeviceRemoteCommand = {
      id: `cmd_${now}_${Math.random().toString(36).slice(2, 7)}`,
      targetHostId: params.targetHostId,
      action: params.action,
      address: params.address,
      deviceId: params.deviceId,
      deviceName: params.deviceName,
      createdAt: now,
    };
    const cutoff = now - COMMAND_TTL_MS;
    this.patchState({
      pendingCommands: [...this.state.pendingCommands.filter((c) => c.createdAt > cutoff), cmd],
      updatedAt: now,
    });
    return cmd;
  }

  private sortHosts(hosts: HostDevice[]): HostDevice[] {
    return [...hosts].sort((a, b) => {
      if (a.id === this.localHostId) return -1;
      if (b.id === this.localHostId) return 1;
      if (a.kind === 'pc' && b.kind !== 'pc') return -1;
      if (a.kind !== 'pc' && b.kind === 'pc') return 1;
      return a.name.localeCompare(b.name);
    });
  }

  private evaluateAlerts(host: HostDevice): DeviceAlert[] {
    const newAlerts: DeviceAlert[] = [];
    const now = Date.now();
    const { lowBatteryThreshold, criticalBatteryThreshold } = this.state;

    for (const dev of host.peripherals) {
      if (dev.batteryPercent === null || dev.batteryStatus === 'charging') continue;
      if (dev.batteryPercent <= criticalBatteryThreshold) {
        const key = `${host.id}:${dev.id}:critical`;
        if (!this.alertedKeys.has(key)) {
          this.alertedKeys.add(key);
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
      } else if (dev.batteryPercent <= lowBatteryThreshold) {
        const key = `${host.id}:${dev.id}:low`;
        if (!this.alertedKeys.has(key)) {
          this.alertedKeys.add(key);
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
        // Recovered above threshold: clear dedupe keys so future drops alert again
        this.alertedKeys.delete(`${host.id}:${dev.id}:low`);
        this.alertedKeys.delete(`${host.id}:${dev.id}:critical`);
      }
    }

    return newAlerts;
  }

  private overrideKey(hostId: string, dev: Pick<PeripheralDevice, 'id' | 'address'>): string {
    const cleanAddr = dev.address ? dev.address.replace(/[^0-9A-Fa-f]/g, '').toUpperCase() : '';
    if (/^[0-9A-F]{12}$/.test(cleanAddr)) return `mac:${cleanAddr}`;
    return `id:${hostId}:${dev.id}`;
  }

  private applyOverride(hostId: string, dev: PeripheralDevice): PeripheralDevice {
    const originalName = dev.originalName || dev.name;
    const ov = this.overridesPort?.get(this.overrideKey(hostId, dev));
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

  private upsertHost(host: HostDevice, isLocal: boolean): void {
    if (isLocal) {
      this.localHostId = host.id;
    }
    const normalizedPeripherals = host.peripherals.map((dev) =>
      this.applyOverride(host.id, {
        ...dev,
        hostId: host.id,
        batteryStatus: computeStatus(
          dev.batteryPercent,
          dev.transport,
          this.state.lowBatteryThreshold,
          this.state.criticalBatteryThreshold,
          dev.batteryStatus,
        ),
      }),
    );
    const normalizedHost: HostDevice = {
      ...host,
      peripherals: normalizedPeripherals,
    };

    const nextHosts = this.sortHosts([
      ...this.state.hosts.filter((h) => h.id !== normalizedHost.id),
      normalizedHost,
    ]).map((h) => {
      if (h.id === this.localHostId || h.id === normalizedHost.id) return h;
      const online = Date.now() - h.updatedAt <= HOST_STALE_MS;
      return h.online === online ? h : { ...h, online };
    });
    const addedAlerts = this.evaluateAlerts(normalizedHost);
    const nextAlerts =
      addedAlerts.length > 0
        ? [...addedAlerts, ...this.state.alerts].slice(0, MAX_ALERTS)
        : this.state.alerts;
    const cutoff = Date.now() - COMMAND_TTL_MS;
    const nextCommands = this.state.pendingCommands.filter((c) => c.createdAt > cutoff);

    this.patchState({
      hosts: nextHosts,
      alerts: nextAlerts,
      pendingCommands: nextCommands,
      updatedAt: Date.now(),
    });
  }

  async refreshLocalHost(): Promise<void> {
    if (this.scanning) {
      this.pendingRefresh = true;
      return;
    }
    this.scanning = true;
    this.patchState({ scanning: true, lastError: null });
    try {
      const host = await this.devicesPort.scanLocalHost();
      this.upsertHost(host, true);
      this.patchState({ scanning: false, lastError: null });
    } catch (err) {
      const cutoff = Date.now() - 25_000;
      this.patchState({
        scanning: false,
        pendingCommands: this.state.pendingCommands.filter((c) => c.createdAt > cutoff),
        lastError:
          err instanceof Error
            ? err.message
            : 'No se pudieron consultar los dispositivos de este PC',
      });
    } finally {
      this.scanning = false;
      if (this.pendingRefresh) {
        this.pendingRefresh = false;
        void this.refreshLocalHost();
      }
    }
  }

  async onOpen(): Promise<ActionResult> {
    await this.refreshLocalHost();
    const total = this.state.hosts.reduce((sum, h) => sum + h.peripherals.length, 0);
    return {
      ok: true,
      message: `${this.state.hosts.length} equipo(s), ${total} periférico(s)`,
    };
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {},
  ): Promise<ActionResult> {
    const devAction = action as DevicesActionType;

    switch (devAction) {
      case 'refresh': {
        await this.refreshLocalHost();
        if (this.state.lastError) {
          return { ok: false, error: this.state.lastError };
        }
        return { ok: true, message: 'Periféricos actualizados' };
      }

      case 'report_host': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        const name = typeof payload.name === 'string' ? payload.name.trim() : '';
        if (!id || !name) {
          return { ok: false, error: 'Falta id o nombre del equipo' };
        }
        const now = Date.now();
        const rawPeripherals = Array.isArray(payload.peripherals) ? payload.peripherals : [];
        const peripherals: PeripheralDevice[] = rawPeripherals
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
                  : `${id}_dev_${idx}`,
              hostId: id,
              name:
                typeof item.name === 'string' && item.name.trim()
                  ? item.name.trim()
                  : 'Periférico',
              category: validCategory(item.category),
              transport,
              connected: item.connected !== false,
              batteryPercent,
              batteryStatus: computeStatus(
                batteryPercent,
                transport,
                this.state.lowBatteryThreshold,
                this.state.criticalBatteryThreshold,
                item.batteryStatus,
              ),
              source: typeof item.source === 'string' && item.source ? item.source : 'remote',
              address:
                typeof item.address === 'string' && item.address.trim()
                  ? item.address.replace(/[^0-9A-Fa-f]/g, '').toUpperCase()
                  : undefined,
              manufacturer:
                typeof item.manufacturer === 'string' ? item.manufacturer : undefined,
              vid: typeof item.vid === 'string' ? item.vid : undefined,
              pid: typeof item.pid === 'string' ? item.pid : undefined,
              hasStorage: Boolean(item.hasStorage),
              updatedAt: now,
            };
          });

        const host: HostDevice = {
          id,
          name,
          kind: validHostKind(payload.kind),
          online: true,
          batteryPercent:
            typeof payload.batteryPercent === 'number' && Number.isFinite(payload.batteryPercent)
              ? Math.max(0, Math.min(100, Math.round(payload.batteryPercent)))
              : null,
          charging: typeof payload.charging === 'boolean' ? payload.charging : null,
          updatedAt: now,
          peripherals,
        };
        this.upsertHost(host, false);
        return { ok: true };
      }

      case 'remove_host': {
        const hostId = typeof payload.hostId === 'string' ? payload.hostId.trim() : '';
        if (!hostId) return { ok: false, error: 'Falta hostId' };
        if (hostId === this.localHostId) {
          return { ok: false, error: 'No puedes quitar el PC servidor local' };
        }
        this.patchState({
          hosts: this.state.hosts.filter((h) => h.id !== hostId),
          alerts: this.state.alerts.filter((a) => a.hostId !== hostId),
          updatedAt: Date.now(),
        });
        return { ok: true, message: 'Equipo eliminado' };
      }

      case 'inspect_device': {
        const hostId = typeof payload.hostId === 'string' ? payload.hostId.trim() : '';
        const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId.trim() : '';
        const host = this.state.hosts.find((h) => h.id === hostId);
        const device = host?.peripherals.find((p) => p.id === deviceId);
        if (!host || !device) {
          return { ok: false, error: 'Dispositivo no encontrado' };
        }

        let inspection: DeviceInspection | null = null;
        if (host.id === this.localHostId && device.instanceId) {
          inspection = await this.devicesPort
            .inspectDevice(device.instanceId, host.id)
            .catch(() => null);
        }

        if (!inspection) {
          inspection = {
            deviceId: device.id,
            hostId: host.id,
            name: device.name,
            category: device.category,
            transport: device.transport,
            connected: device.connected,
            instanceId: device.instanceId,
            manufacturer: device.manufacturer,
            vid: device.vid,
            pid: device.pid,
            batteryPercent: device.batteryPercent,
            batterySource: device.batteryPercent !== null ? device.source : undefined,
            hasStorage: Boolean(device.hasStorage),
            storageNote: device.hasStorage
              ? 'Expone almacenamiento accesible desde el equipo.'
              : 'Sin almacenamiento de archivos reportado.',
            protocols: [device.transport.toUpperCase()],
            rawProperties: {},
            inspectedAt: Date.now(),
          };
        }

        this.patchState({ lastInspection: inspection, updatedAt: Date.now() });
        return { ok: true, data: { inspection } };
      }

      case 'open_bt_settings': {
        const res = await this.devicesPort.openBluetoothSettings();
        return { ok: res.ok, message: res.message, data: res };
      }

      case 'disconnect_device': {
        const hostId = typeof payload.hostId === 'string' ? payload.hostId.trim() : '';
        const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId.trim() : '';
        const host = this.state.hosts.find((h) => h.id === hostId);
        const device = host?.peripherals.find((p) => p.id === deviceId);
        if (!host || !device) {
          return { ok: false, error: 'Dispositivo no encontrado' };
        }
        if (host.id === this.localHostId) {
          const res = await this.devicesPort.disconnectDevice(device.instanceId, device.address);
          if (res.ok) {
            void this.refreshLocalHost();
          }
          return {
            ok: res.ok,
            message: res.ok ? res.message : undefined,
            error: res.ok ? undefined : res.message,
            data: res,
          };
        }
        if (device.address) {
          const cmd = this.queueRemoteCommand({
            targetHostId: host.id,
            action: 'disconnect',
            address: device.address,
            deviceId: device.id,
            deviceName: device.name,
          });
          return {
            ok: true,
            message: `Orden de desconexión enviada a ${host.name}`,
            data: {
              queuedCommandId: cmd.id,
              delegateToClient: true,
              step: 'disconnect',
              hostId: host.id,
              deviceId: device.id,
              deviceName: device.name,
              address: device.address,
            },
          };
        }
        return {
          ok: true,
          data: {
            delegateToClient: true,
            step: 'disconnect',
            hostId: host.id,
            deviceId: device.id,
            deviceName: device.name,
            address: device.address,
          },
        };
      }

      case 'connect_device': {
        const hostId = typeof payload.hostId === 'string' ? payload.hostId.trim() : '';
        const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId.trim() : '';
        const addressPayload =
          typeof payload.address === 'string'
            ? payload.address.replace(/[^0-9A-Fa-f]/g, '').toUpperCase()
            : '';
        const namePayload =
          typeof payload.deviceName === 'string' ? payload.deviceName.trim().toLowerCase() : '';
        const host = this.state.hosts.find((h) => h.id === hostId);
        const device = host?.peripherals.find(
          (p) =>
            p.id === deviceId ||
            (addressPayload && p.address && p.address === addressPayload) ||
            (namePayload && p.name.toLowerCase() === namePayload),
        );
        if (!host) {
          return { ok: false, error: 'Equipo destino no encontrado' };
        }
        if (host.id === this.localHostId) {
          const res = await this.devicesPort.connectDevice(
            device?.instanceId,
            addressPayload || device?.address,
          );
          if (res.ok) {
            void this.refreshLocalHost();
          }
          return {
            ok: res.ok,
            message: res.ok ? res.message : undefined,
            error: res.ok ? undefined : res.message,
            data: res,
          };
        }
        if (addressPayload || device?.address) {
          const cmd = this.queueRemoteCommand({
            targetHostId: host.id,
            action: 'connect',
            address: addressPayload || device?.address || '',
            deviceId: device?.id || deviceId,
            deviceName:
              device?.name || (typeof payload.deviceName === 'string' ? payload.deviceName : ''),
          });
          return {
            ok: true,
            message: `Orden de conexión enviada a ${host.name}`,
            data: {
              queuedCommandId: cmd.id,
              delegateToClient: true,
              step: 'connect',
              hostId: host.id,
              deviceId: cmd.deviceId,
              deviceName: cmd.deviceName,
              address: cmd.address,
            },
          };
        }
        return {
          ok: true,
          data: {
            delegateToClient: true,
            step: 'connect',
            hostId: host.id,
            deviceId: device?.id || deviceId,
            deviceName: device?.name || (typeof payload.deviceName === 'string' ? payload.deviceName : ''),
            address: addressPayload || device?.address,
          },
        };
      }

      case 'set_device_override': {
        if (!this.overridesPort) {
          return { ok: false, error: 'Almacenamiento de alias no disponible' };
        }
        const hostId = typeof payload.hostId === 'string' ? payload.hostId.trim() : '';
        const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId.trim() : '';
        const host = this.state.hosts.find((h) => h.id === hostId);
        const device = host?.peripherals.find((p) => p.id === deviceId);
        if (!host || !device) {
          return { ok: false, error: 'Dispositivo no encontrado' };
        }
        const key = this.overrideKey(host.id, device);
        if (payload.reset === true) {
          this.overridesPort.delete(key);
        } else {
          this.overridesPort.set(key, {
            alias: typeof payload.alias === 'string' ? payload.alias : undefined,
            category:
              typeof payload.category === 'string'
                ? validCategory(payload.category)
                : payload.category === null
                  ? ('' as PeripheralCategory)
                  : undefined,
            protected: typeof payload.protected === 'boolean' ? payload.protected : undefined,
          });
        }
        const nextHosts = this.state.hosts.map((h) => ({
          ...h,
          peripherals: h.peripherals.map((p) =>
            this.overrideKey(h.id, p) === key ? this.applyOverride(h.id, p) : p,
          ),
        }));
        this.patchState({ hosts: nextHosts, updatedAt: Date.now() });
        return { ok: true, message: payload.reset === true ? 'Cambios restaurados' : 'Dispositivo actualizado' };
      }

      case 'ack_command': {
        const commandId = typeof payload.commandId === 'string' ? payload.commandId.trim() : '';
        if (!commandId) return { ok: false, error: 'Falta commandId' };
        this.patchState({
          pendingCommands: this.state.pendingCommands.filter((c) => c.id !== commandId),
          updatedAt: Date.now(),
        });
        return { ok: true };
      }

      case 'handoff_device': {
        const srcHostId = typeof payload.sourceHostId === 'string' ? payload.sourceHostId.trim() : '';
        const dstHostId = typeof payload.targetHostId === 'string' ? payload.targetHostId.trim() : '';
        const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId.trim() : '';
        const srcHost = this.state.hosts.find((h) => h.id === srcHostId);
        const dstHost = this.state.hosts.find((h) => h.id === dstHostId);
        const srcDevice = srcHost?.peripherals.find((p) => p.id === deviceId);
        if (!srcHost || !dstHost || !srcDevice) {
          return { ok: false, error: 'Equipo o dispositivo no encontrado para transferir' };
        }
        const matchAddress = srcDevice.address;
        const dstDevice = dstHost.peripherals.find(
          (p) =>
            (matchAddress && p.address && p.address === matchAddress) ||
            p.name.toLowerCase() === srcDevice.name.toLowerCase(),
        );

        // If source is the local PC, disconnect locally first and tell client to connect on target
        if (srcHost.id === this.localHostId) {
          const disc = await this.devicesPort.disconnectDevice(srcDevice.instanceId, srcDevice.address);
          if (disc.ok) {
            void this.refreshLocalHost();
          }
          return {
            ok: true,
            message: disc.message,
            data: {
              phase: 'source_done',
              sourceDisconnected: disc.ok,
              sourceMessage: disc.message,
              deviceName: srcDevice.name,
              address: matchAddress || dstDevice?.address,
              sourceHostId: srcHost.id,
              targetHostId: dstHost.id,
              targetHostName: dstHost.name,
              targetDeviceId: dstDevice?.id,
              targetIsLocalPc: dstHost.id === this.localHostId,
            },
          };
        }

        // Remote source -> queue disconnect command so ANY host (even another phone/tablet) can execute it
        const requesterHostId =
          typeof payload.requesterHostId === 'string' ? payload.requesterHostId.trim() : '';
        if (requesterHostId && requesterHostId !== srcHost.id && (matchAddress || dstDevice?.address)) {
          const cmd = this.queueRemoteCommand({
            targetHostId: srcHost.id,
            action: 'disconnect',
            address: matchAddress || dstDevice?.address || '',
            deviceId: srcDevice.id,
            deviceName: srcDevice.name,
          });
          return {
            ok: true,
            data: {
              phase: 'remote_source_queued',
              queuedCommandId: cmd.id,
              deviceName: srcDevice.name,
              address: cmd.address,
              sourceHostId: srcHost.id,
              sourceHostName: srcHost.name,
              targetHostId: dstHost.id,
              targetHostName: dstHost.name,
              targetDeviceId: dstDevice?.id,
              targetIsLocalPc: dstHost.id === this.localHostId,
            },
          };
        }

        // Source is the requesting client (tablet/phone): tell client to disconnect locally first
        return {
          ok: true,
          data: {
            phase: 'disconnect_on_source',
            deviceName: srcDevice.name,
            address: matchAddress || dstDevice?.address,
            sourceHostId: srcHost.id,
            sourceHostName: srcHost.name,
            targetHostId: dstHost.id,
            targetHostName: dstHost.name,
            targetDeviceId: dstDevice?.id,
            targetIsLocalPc: dstHost.id === this.localHostId,
          },
        };
      }

      case 'set_thresholds': {
        const low =
          typeof payload.lowBatteryThreshold === 'number'
            ? Math.max(5, Math.min(50, Math.round(payload.lowBatteryThreshold)))
            : this.state.lowBatteryThreshold;
        const critical =
          typeof payload.criticalBatteryThreshold === 'number'
            ? Math.max(2, Math.min(low - 1, Math.round(payload.criticalBatteryThreshold)))
            : Math.min(this.state.criticalBatteryThreshold, low - 1);
        const nextHosts = this.state.hosts.map((host) => ({
          ...host,
          peripherals: host.peripherals.map((dev) => ({
            ...dev,
            batteryStatus: computeStatus(
              dev.batteryPercent,
              dev.transport,
              low,
              critical,
              dev.batteryStatus === 'charging' ? 'charging' : undefined,
            ),
          })),
        }));
        this.patchState({
          hosts: nextHosts,
          lowBatteryThreshold: low,
          criticalBatteryThreshold: critical,
          updatedAt: Date.now(),
        });
        return { ok: true, message: `Alertas: baja ≤ ${low}%, crítica ≤ ${critical}%` };
      }

      case 'dismiss_alert': {
        const alertId = typeof payload.alertId === 'string' ? payload.alertId : '';
        this.patchState({
          alerts: this.state.alerts.filter((a) => a.id !== alertId),
          updatedAt: Date.now(),
        });
        return { ok: true };
      }

      case 'clear_alerts': {
        this.patchState({ alerts: [], updatedAt: Date.now() });
        return { ok: true, message: 'Alertas limpiadas' };
      }

      default:
        return { ok: false, error: `Acción no soportada en Dispositivos: ${action}` };
    }
  }
}
