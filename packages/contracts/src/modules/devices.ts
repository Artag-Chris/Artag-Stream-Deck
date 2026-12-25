export type HostDeviceKind = 'pc' | 'tablet' | 'phone' | 'other';

export type PeripheralCategory =
  | 'audio'
  | 'gamepad'
  | 'mouse'
  | 'keyboard'
  | 'watch'
  | 'display'
  | 'storage'
  | 'phone'
  | 'other';

export type PeripheralTransport =
  | 'bluetooth'
  | 'ble'
  | 'dongle_24g'
  | 'usb'
  | 'wired'
  | 'unknown';

export type BatteryStatus =
  | 'ok'
  | 'low'
  | 'critical'
  | 'charging'
  | 'unknown'
  | 'not_applicable';

export interface PeripheralDevice {
  id: string;
  hostId: string;
  name: string;
  originalName?: string;
  alias?: string;
  protected?: boolean;
  category: PeripheralCategory;
  transport: PeripheralTransport;
  connected: boolean;
  batteryPercent: number | null;
  batteryStatus: BatteryStatus;
  source: string;
  instanceId?: string;
  address?: string;
  manufacturer?: string;
  vid?: string;
  pid?: string;
  hasStorage?: boolean;
  updatedAt: number;
}

export interface DeviceOverride {
  alias?: string;
  category?: PeripheralCategory;
  protected?: boolean;
}

export interface DeviceProfileRule {
  deviceKey: string;
  deviceName: string;
  address?: string;
  targetHostId: string;
}

export interface DeviceProfile {
  id: string;
  name: string;
  rules: DeviceProfileRule[];
  createdAt: number;
}

export interface HostDevice {
  id: string;
  name: string;
  kind: HostDeviceKind;
  online: boolean;
  batteryPercent: number | null;
  charging: boolean | null;
  updatedAt: number;
  peripherals: PeripheralDevice[];
}

export interface DeviceAlert {
  id: string;
  hostId: string;
  hostName: string;
  deviceId: string;
  deviceName: string;
  kind: 'low_battery' | 'critical_battery' | 'connected' | 'disconnected';
  batteryPercent: number | null;
  message: string;
  createdAt: number;
}

export interface DeviceInspection {
  deviceId: string;
  hostId: string;
  name: string;
  category: PeripheralCategory;
  transport: PeripheralTransport;
  connected: boolean;
  instanceId?: string;
  deviceClass?: string;
  manufacturer?: string;
  vid?: string;
  pid?: string;
  batteryPercent: number | null;
  batterySource?: string;
  hasStorage: boolean;
  storageNote?: string;
  protocols: string[];
  rawProperties: Record<string, string>;
  inspectedAt: number;
}

export interface DeviceRemoteCommand {
  id: string;
  targetHostId: string;
  action: 'connect' | 'disconnect';
  address: string;
  deviceId?: string;
  deviceName: string;
  createdAt: number;
}

export interface DevicesState {
  hosts: HostDevice[];
  profiles: DeviceProfile[];
  lowBatteryThreshold: number;
  criticalBatteryThreshold: number;
  alerts: DeviceAlert[];
  pendingCommands: DeviceRemoteCommand[];
  lastInspection: DeviceInspection | null;
  scanning: boolean;
  lastError: string | null;
  updatedAt: number;
}

export type DevicesActionType =
  | 'refresh'
  | 'report_host'
  | 'remove_host'
  | 'inspect_device'
  | 'disconnect_device'
  | 'connect_device'
  | 'handoff_device'
  | 'set_device_override'
  | 'save_profile'
  | 'delete_profile'
  | 'ack_command'
  | 'open_bt_settings'
  | 'set_thresholds'
  | 'dismiss_alert'
  | 'clear_alerts';

export const INITIAL_DEVICES_STATE: DevicesState = {
  hosts: [],
  profiles: [],
  lowBatteryThreshold: 20,
  criticalBatteryThreshold: 10,
  alerts: [],
  pendingCommands: [],
  lastInspection: null,
  scanning: false,
  lastError: null,
  updatedAt: 0,
};
