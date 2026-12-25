import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceInspection, HostDevice } from '@artag/contracts';
import type { DevicesPort } from '../src/domain/ports/out/DevicesPort.js';
import { DevicesModule } from '../src/application/modules/devices/DevicesModule.js';

function createMockPort(localHost: HostDevice, inspection?: DeviceInspection): DevicesPort {
  return {
    async scanLocalHost() {
      return structuredClone(localHost);
    },
    async inspectDevice() {
      return inspection ? structuredClone(inspection) : null;
    },
    async disconnectDevice() {
      return { ok: true, message: 'Disconnected mock' };
    },
    async connectDevice() {
      return { ok: true, message: 'Connected mock' };
    },
    async openBluetoothSettings() {
      return { ok: true, message: 'Opened mock', openedSettings: true };
    },
    dispose() {},
  };
}

describe('DevicesModule', () => {
  it('scans local host and merges remote tablet host with peripherals', async () => {
    const pcHost: HostDevice = {
      id: 'pc_chris',
      name: 'PC Chris',
      kind: 'pc',
      online: true,
      batteryPercent: null,
      charging: null,
      updatedAt: Date.now(),
      peripherals: [
        {
          id: 'pc_chris_mouse',
          hostId: 'pc_chris',
          name: 'Mouse Inalámbrico',
          category: 'mouse',
          transport: 'dongle_24g',
          connected: true,
          batteryPercent: 72,
          batteryStatus: 'ok',
          source: 'pnp_battery',
          instanceId: 'HID\\VID_046D&PID_C547\\1',
          vid: '046D',
          pid: 'C547',
          updatedAt: Date.now(),
        },
      ],
    };

    const mod = new DevicesModule(createMockPort(pcHost), false);
    const openRes = await mod.onOpen();
    assert.equal(openRes.ok, true);
    assert.equal(mod.getState().hosts.length, 1);

    const reportRes = await mod.executeAction('report_host', {
      id: 'tablet_acer',
      name: 'Tablet Acer',
      kind: 'tablet',
      batteryPercent: 84,
      charging: false,
      peripherals: [
        {
          id: 'xbox_bt',
          name: 'Xbox Wireless Controller',
          category: 'gamepad',
          transport: 'bluetooth',
          connected: true,
          batteryPercent: 18,
          source: 'android_input',
        },
      ],
    });
    assert.equal(reportRes.ok, true);

    const state = mod.getState();
    assert.equal(state.hosts.length, 2);
    assert.equal(state.hosts[0].id, 'pc_chris');
    assert.equal(state.hosts[1].id, 'tablet_acer');
    assert.equal(state.alerts.length, 1);
    assert.equal(state.alerts[0].kind, 'low_battery');
    assert.equal(state.alerts[0].batteryPercent, 18);

    // Repeating same low battery should not duplicate alert
    await mod.executeAction('report_host', {
      id: 'tablet_acer',
      name: 'Tablet Acer',
      kind: 'tablet',
      batteryPercent: 83,
      charging: false,
      peripherals: [
        {
          id: 'xbox_bt',
          name: 'Xbox Wireless Controller',
          category: 'gamepad',
          transport: 'bluetooth',
          connected: true,
          batteryPercent: 18,
          source: 'android_input',
        },
      ],
    });
    assert.equal(mod.getState().alerts.length, 1);
  });

  it('triggers critical alert and allows dismissing and removing remote host', async () => {
    const pcHost: HostDevice = {
      id: 'pc_local',
      name: 'PC Local',
      kind: 'pc',
      online: true,
      batteryPercent: null,
      charging: null,
      updatedAt: Date.now(),
      peripherals: [],
    };
    const mod = new DevicesModule(createMockPort(pcHost), false);
    await mod.onOpen();

    await mod.executeAction('report_host', {
      id: 'tablet_1',
      name: 'Tablet',
      kind: 'tablet',
      peripherals: [
        {
          id: 'headset_1',
          name: 'Audífonos BT',
          category: 'audio',
          transport: 'bluetooth',
          batteryPercent: 8,
        },
      ],
    });

    const alert = mod.getState().alerts[0];
    assert.ok(alert);
    assert.equal(alert.kind, 'critical_battery');

    await mod.executeAction('dismiss_alert', { alertId: alert.id });
    assert.equal(mod.getState().alerts.length, 0);

    const denyLocal = await mod.executeAction('remove_host', { hostId: 'pc_local' });
    assert.equal(denyLocal.ok, false);

    const rmRemote = await mod.executeAction('remove_host', { hostId: 'tablet_1' });
    assert.equal(rmRemote.ok, true);
    assert.equal(mod.getState().hosts.length, 1);
  });

  it('inspects local device via port and supports threshold updates', async () => {
    const mockInspection: DeviceInspection = {
      deviceId: 'pc_chris_spk',
      hostId: 'pc_chris',
      name: 'Bafle SD',
      category: 'audio',
      transport: 'usb',
      connected: true,
      instanceId: 'USBSTOR\\DISK&VEN_GEN\\1',
      vid: '1234',
      pid: '5678',
      batteryPercent: null,
      hasStorage: true,
      storageNote: 'Expone almacenamiento USB.',
      protocols: ['PnP', 'USB Mass Storage'],
      rawProperties: { DEVPKEY_Device_DriverVersion: '10.0.1' },
      inspectedAt: Date.now(),
    };
    const pcHost: HostDevice = {
      id: 'pc_chris',
      name: 'PC Chris',
      kind: 'pc',
      online: true,
      batteryPercent: null,
      charging: null,
      updatedAt: Date.now(),
      peripherals: [
        {
          id: 'pc_chris_spk',
          hostId: 'pc_chris',
          name: 'Bafle SD',
          category: 'audio',
          transport: 'usb',
          connected: true,
          batteryPercent: null,
          batteryStatus: 'unknown',
          source: 'pnp',
          instanceId: 'USBSTOR\\DISK&VEN_GEN\\1',
          hasStorage: true,
          updatedAt: Date.now(),
        },
      ],
    };

    const mod = new DevicesModule(createMockPort(pcHost, mockInspection), false);
    await mod.onOpen();

    const thr = await mod.executeAction('set_thresholds', {
      lowBatteryThreshold: 30,
      criticalBatteryThreshold: 12,
    });
    assert.equal(thr.ok, true);
    assert.equal(mod.getState().lowBatteryThreshold, 30);
    assert.equal(mod.getState().criticalBatteryThreshold, 12);

    const insRes = await mod.executeAction('inspect_device', {
      hostId: 'pc_chris',
      deviceId: 'pc_chris_spk',
    });
    assert.equal(insRes.ok, true);
    assert.equal(mod.getState().lastInspection?.hasStorage, true);
    assert.equal(mod.getState().lastInspection?.vid, '1234');
  });

  it('queues remote disconnect command and clears alerts', async () => {
    const pcHost: HostDevice = {
      id: 'pc_chris',
      name: 'PC Chris',
      kind: 'pc',
      online: true,
      batteryPercent: null,
      charging: null,
      updatedAt: Date.now(),
      peripherals: [],
    };
    const mod = new DevicesModule(createMockPort(pcHost), false);
    await mod.onOpen();

    await mod.executeAction('report_host', {
      id: 'tablet_acer',
      name: 'Tablet Acer',
      kind: 'tablet',
      peripherals: [
        {
          id: 'buds_1',
          name: 'Sleev One',
          category: 'audio',
          transport: 'bluetooth',
          connected: true,
          batteryPercent: 15,
          address: 'AABBCCDDEEFF',
        },
      ],
    });
    assert.equal(mod.getState().alerts.length, 1);

    const discRes = await mod.executeAction('disconnect_device', {
      hostId: 'tablet_acer',
      deviceId: 'buds_1',
    });
    assert.equal(discRes.ok, true);
    const queued = mod.getState().pendingCommands;
    assert.equal(queued.length, 1);
    assert.equal(queued[0].action, 'disconnect');
    assert.equal(queued[0].targetHostId, 'tablet_acer');

    const clearRes = await mod.executeAction('clear_alerts');
    assert.equal(clearRes.ok, true);
    assert.equal(mod.getState().alerts.length, 0);
  });

  it('recomputes battery status immediately when thresholds change', async () => {
    const pcHost: HostDevice = {
      id: 'pc_chris',
      name: 'PC Chris',
      kind: 'pc',
      online: true,
      batteryPercent: null,
      charging: null,
      updatedAt: Date.now(),
      peripherals: [
        {
          id: 'mouse_1',
          hostId: 'pc_chris',
          name: 'Mouse BT',
          category: 'mouse',
          transport: 'bluetooth',
          connected: true,
          batteryPercent: 25,
          batteryStatus: 'ok',
          source: 'pnp',
          updatedAt: Date.now(),
        },
      ],
    };
    const mod = new DevicesModule(createMockPort(pcHost), false);
    await mod.onOpen();
    assert.equal(mod.getState().hosts[0].peripherals[0].batteryStatus, 'ok');

    await mod.executeAction('set_thresholds', {
      lowBatteryThreshold: 30,
      criticalBatteryThreshold: 15,
    });
    assert.equal(mod.getState().hosts[0].peripherals[0].batteryStatus, 'low');
  });

  it('persists alias, category and protected overrides by Bluetooth MAC across hosts', async () => {
    const store = new Map<string, { alias?: string; category?: string; protected?: boolean }>();
    const overridesPort = {
      get: (key: string) => store.get(key) as any,
      set: (key: string, patch: any) => {
        const next = { ...(store.get(key) || {}), ...patch };
        if (patch.alias === '') delete next.alias;
        store.set(key, next);
        return next;
      },
      delete: (key: string) => {
        store.delete(key);
      },
    };
    const pcHost: HostDevice = {
      id: 'pc_chris',
      name: 'PC Chris',
      kind: 'pc',
      online: true,
      batteryPercent: null,
      charging: null,
      updatedAt: Date.now(),
      peripherals: [
        {
          id: 'watch_pc',
          hostId: 'pc_chris',
          name: 'hf-8252',
          category: 'other',
          transport: 'bluetooth',
          connected: true,
          batteryPercent: 80,
          batteryStatus: 'ok',
          source: 'pnp',
          address: '112233445566',
          updatedAt: Date.now(),
        },
      ],
    };

    const mod = new DevicesModule(createMockPort(pcHost), false, () => true, overridesPort);
    await mod.onOpen();

    await mod.executeAction('report_host', {
      id: 'phone_chris',
      name: 'Celular',
      kind: 'phone',
      peripherals: [
        {
          id: 'watch_phone',
          name: 'hf-8252',
          category: 'other',
          transport: 'bluetooth',
          connected: false,
          address: '11:22:33:44:55:66',
        },
      ],
    });

    const saveRes = await mod.executeAction('set_device_override', {
      hostId: 'pc_chris',
      deviceId: 'watch_pc',
      alias: 'Reloj Chris',
      category: 'watch',
      protected: true,
    });
    assert.equal(saveRes.ok, true);

    const pcDev = mod.getState().hosts[0].peripherals[0];
    const phoneDev = mod.getState().hosts[1].peripherals[0];
    assert.equal(pcDev.name, 'Reloj Chris');
    assert.equal(pcDev.originalName, 'hf-8252');
    assert.equal(pcDev.category, 'watch');
    assert.equal(pcDev.protected, true);
    assert.equal(phoneDev.name, 'Reloj Chris');
    assert.equal(phoneDev.category, 'watch');

    await mod.executeAction('set_device_override', {
      hostId: 'pc_chris',
      deviceId: 'watch_pc',
      reset: true,
    });
    assert.equal(mod.getState().hosts[0].peripherals[0].name, 'hf-8252');
    assert.equal(mod.getState().hosts[0].peripherals[0].protected, false);
  });

  it('saves, lists and deletes one-tap device profiles', async () => {
    const saved: Array<any> = [];
    const profilesPort = {
      list: () => saved.map((p) => ({ ...p })),
      save: (p: any) => {
        const idx = saved.findIndex((x) => x.id === p.id);
        if (idx >= 0) saved[idx] = p;
        else saved.push(p);
        return p;
      },
      delete: (id: string) => {
        const idx = saved.findIndex((x) => x.id === id);
        if (idx >= 0) saved.splice(idx, 1);
      },
    };
    const pcHost: HostDevice = {
      id: 'pc_chris',
      name: 'PC Chris',
      kind: 'pc',
      online: true,
      batteryPercent: null,
      charging: null,
      updatedAt: Date.now(),
      peripherals: [],
    };
    const mod = new DevicesModule(createMockPort(pcHost), false, () => true, undefined, profilesPort);
    await mod.onOpen();

    const saveRes = await mod.executeAction('save_profile', {
      name: 'Modo Juego PC',
      rules: [
        {
          deviceKey: 'mac:AABBCCDDEEFF',
          deviceName: 'Sleev One',
          address: 'AA:BB:CC:DD:EE:FF',
          targetHostId: 'pc_chris',
        },
      ],
    });
    assert.equal(saveRes.ok, true);
    assert.equal(mod.getState().profiles.length, 1);
    assert.equal(mod.getState().profiles[0].name, 'Modo Juego PC');
    assert.equal(mod.getState().profiles[0].rules[0].address, 'AABBCCDDEEFF');

    const id = mod.getState().profiles[0].id;
    const delRes = await mod.executeAction('delete_profile', { id });
    assert.equal(delRes.ok, true);
    assert.equal(mod.getState().profiles.length, 0);
  });
});
