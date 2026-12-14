export interface PairedDevice {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt?: number;
}

export interface PairingCodeInfo {
  code: string;
  expiresAt: number;
}

export type RedeemPairingResult =
  | { ok: true; token: string; device: PairedDevice }
  | { ok: false; error: string; status: number };

export interface AuthPort {
  isAuthRequired(): boolean;
  verifyToken(token: string): PairedDevice | null;
  createPairingCode(ttlMs?: number): PairingCodeInfo;
  getActivePairingCode(): PairingCodeInfo | null;
  redeemPairingCode(code: string, deviceName: string, remoteIp: string): RedeemPairingResult;
  listDevices(): PairedDevice[];
  revokeDevice(id: string): boolean;
}
