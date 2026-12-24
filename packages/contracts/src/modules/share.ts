export type ShareDeviceKind = 'pc' | 'android' | 'linux' | 'other';

export type ShareItemKind = 'text' | 'link' | 'file' | 'clipboard';

export type ShareDeliveryStatus = 'pending' | 'delivered' | 'read' | 'expired' | 'failed';

export type ShareTransferDirection = 'upload' | 'download';

export type ShareTransferStatus = 'queued' | 'active' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface ShareDevice {
  id: string;
  name: string;
  kind: ShareDeviceKind;
  os: string;
  tailscaleIp: string;
  hostname?: string;
  mac?: string;
  online: boolean;
  hubConnected: boolean;
  clipboardSyncEnabled: boolean;
  lastSeenAt: string;
  createdAt: string;
  revokedAt?: string | null;
}

export interface ShareItem {
  id: string;
  kind: ShareItemKind;
  senderDeviceId: string;
  targetDeviceIds: string[]; // empty = broadcast to all devices
  title?: string;
  textContent?: string;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  sha256?: string;
  storageKey?: string;
  expiresAt: string;
  createdAt: string;
}

export interface ShareDelivery {
  itemId: string;
  deviceId: string;
  status: ShareDeliveryStatus;
  deliveredAt?: string | null;
  readAt?: string | null;
  error?: string | null;
}

export interface ShareTransfer {
  id: string;
  itemId?: string;
  direction: ShareTransferDirection;
  fileName: string;
  totalBytes: number;
  transferredBytes: number;
  status: ShareTransferStatus;
  targetDeviceId?: string;
  startedAt: string;
  updatedAt: string;
  error?: string | null;
}

export interface ClipboardEntry {
  id: string;
  deviceId: string;
  deviceName: string;
  contentType: 'text' | 'image';
  preview: string;
  content: string;
  createdAt: string;
}

export interface ShareStorageStats {
  bucket: string;
  usedBytes: number;
  quotaBytes: number;
  maxFileBytes: number;
  ttlDays: number;
  objectCount: number;
  available: boolean;
  poolWarning?: boolean;
}

export interface ShareHubLimits {
  maxFileBytes: number;
  quotaBytes: number;
  ttlDays: number;
}

export interface ShareHubHealth {
  ok: boolean;
  service: 'artag-share-hub';
  version: string;
  uptimeSeconds: number;
  tailnetIp: string;
  storageOk: boolean;
  wolRelayOk: boolean;
  pairedDevices: number;
  onlineDevices: number;
  limits: ShareHubLimits;
}

export interface ShareState {
  hubConnected: boolean;
  hubUrl: string;
  selfDeviceId: string | null;
  devices: ShareDevice[];
  inbox: ShareItem[];
  hubFiles?: ShareItem[];
  transfers: ShareTransfer[];
  clipboardSyncEnabled: boolean;
  clipboardHistory: ClipboardEntry[];
  storage: ShareStorageStats | null;
  unreadCount: number;
  lastError: string | null;
}

export const SHARE_DEFAULTS: ShareHubLimits = {
  maxFileBytes: 10 * 1024 * 1024 * 1024, // 10 GB
  quotaBytes: 120 * 1024 * 1024 * 1024, // 120 GB
  ttlDays: 4, // 4 days
};

export const INITIAL_SHARE_STATE: ShareState = {
  hubConnected: false,
  hubUrl: '',
  selfDeviceId: null,
  devices: [],
  inbox: [],
  hubFiles: [],
  transfers: [],
  clipboardSyncEnabled: false,
  clipboardHistory: [],
  storage: null,
  unreadCount: 0,
  lastError: null,
};

export interface SharePairRequest {
  code: string;
  name: string;
  kind: ShareDeviceKind;
  os: string;
  hostname?: string;
  mac?: string;
}

export interface SharePairResponse {
  device: ShareDevice;
  token: string;
  hubVersion: string;
  limits: ShareHubLimits;
}

export type ShareHubClientMessage =
  | { type: 'ping'; ts: number }
  | { type: 'ack'; itemId: string; status: 'delivered' | 'read' }
  | { type: 'clipboard.set_sync'; enabled: boolean }
  | { type: 'clipboard.push'; content: string; contentType?: 'text' | 'image' };

export type ShareHubServerMessage =
  | {
      type: 'welcome';
      device: ShareDevice;
      devices: ShareDevice[];
      limits: ShareHubLimits;
      serverTime: string;
    }
  | { type: 'pong'; ts: number; serverTime: string }
  | { type: 'devices.updated'; devices: ShareDevice[] }
  | { type: 'item.new'; item: ShareItem }
  | { type: 'delivery.updated'; delivery: ShareDelivery }
  | { type: 'clipboard.updated'; entry: ClipboardEntry; history: ClipboardEntry[] }
  | { type: 'error'; message: string };
