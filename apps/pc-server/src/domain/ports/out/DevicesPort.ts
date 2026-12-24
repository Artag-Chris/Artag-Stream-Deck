import type { DeviceInspection, HostDevice } from '@artag/contracts';

export interface BtControlResult {
  ok: boolean;
  message: string;
  needsUserAction?: boolean;
  openedSettings?: boolean;
}

export interface DevicesPort {
  scanLocalHost(): Promise<HostDevice>;
  inspectDevice(instanceId: string, hostId: string): Promise<DeviceInspection | null>;
  disconnectDevice(instanceId?: string, address?: string): Promise<BtControlResult>;
  connectDevice(instanceId?: string, address?: string): Promise<BtControlResult>;
  openBluetoothSettings(): Promise<BtControlResult>;
  dispose(): void;
}
