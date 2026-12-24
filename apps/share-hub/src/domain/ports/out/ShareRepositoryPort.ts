import type {
  ShareDelivery,
  ShareDeliveryStatus,
  ShareDevice,
  ShareDeviceKind,
  ShareItem,
} from '@artag/contracts';

export interface StoredShareDevice extends Omit<ShareDevice, 'online' | 'hubConnected'> {
  tokenHash: string;
}

export interface PairingCodeRecord {
  code: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string | null;
}

export interface CreateDeviceInput {
  id: string;
  name: string;
  kind: ShareDeviceKind;
  os: string;
  tailscaleIp: string;
  hostname?: string;
  mac?: string;
  tokenHash: string;
  now: string;
}

export interface ShareRepositoryPort {
  createPairingCode(record: PairingCodeRecord): void;
  consumePairingCode(code: string, nowIso: string): boolean;
  insertDevice(input: CreateDeviceInput): StoredShareDevice;
  findDeviceByTokenHash(tokenHash: string): StoredShareDevice | null;
  findDeviceById(id: string): StoredShareDevice | null;
  listDevices(): StoredShareDevice[];
  touchDevice(id: string, tailscaleIp: string | null, lastSeenAt: string): void;
  setClipboardSync(id: string, enabled: boolean): boolean;
  revokeDevice(id: string, revokedAt: string): boolean;
  createItem(item: ShareItem, deliveryDeviceIds: string[]): void;
  findItemById(itemId: string): ShareItem | null;
  findItemForDevice(itemId: string, deviceId: string): ShareItem | null;
  listAllFiles(limit?: number): ShareItem[];
  listInboxForDevice(deviceId: string, limit?: number): ShareItem[];
  listDeliveryDeviceIds(itemId: string): string[];
  deleteItemById(itemId: string): boolean;
  updateDeliveryStatus(
    itemId: string,
    deviceId: string,
    status: ShareDeliveryStatus,
    nowIso: string,
  ): ShareDelivery | null;
  removeDelivery(itemId: string, deviceId: string): boolean;
  close(): void;
}
