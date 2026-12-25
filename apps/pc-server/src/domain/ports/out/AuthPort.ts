export type DeviceRole = 'admin' | 'control' | 'viewer';

export interface PairedDevice {
  id: string;
  name: string;
  role?: DeviceRole;
  createdAt: number;
  lastUsedAt?: number;
}

export interface PairingCodeInfo {
  code: string;
  expiresAt: number;
  role?: DeviceRole;
}

export type RedeemPairingResult =
  | { ok: true; token: string; device: PairedDevice }
  | { ok: false; error: string; status: number };

export interface AuthPort {
  isAuthRequired(): boolean;
  verifyToken(token: string): PairedDevice | null;
  createPairingCode(ttlMs?: number, role?: DeviceRole): PairingCodeInfo;
  getActivePairingCode(): PairingCodeInfo | null;
  redeemPairingCode(code: string, deviceName: string, remoteIp: string): RedeemPairingResult;
  listDevices(): PairedDevice[];
  revokeDevice(id: string): boolean;
  setDeviceRole?(id: string, role: DeviceRole): boolean;
  renameDevice?(id: string, name: string): boolean;
}
