import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  AuthPort,
  DeviceRole,
  PairedDevice,
  PairingCodeInfo,
  RedeemPairingResult,
} from '../../../../domain/ports/out/AuthPort.js';
import { normalizeDeviceRole } from '../../../utils/authPolicy.js';
import { writeSecretFileAtomic, writeSecretJsonAtomic } from '../../../utils/secureFile.js';

interface StoredDevice extends PairedDevice {
  tokenHash: string;
}

interface AuthStoreFile {
  version: 1;
  devices: StoredDevice[];
}

interface RateLimitBucket {
  failures: number;
  resetAt: number;
}

const DEFAULT_PAIRING_TTL_MS = 5 * 60 * 1000; // 5 minutos
const INITIAL_PAIRING_TTL_MS = 15 * 60 * 1000; // 15 minutos en primer arranque
const MAX_PAIR_FAILURES = 5;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class LocalAuthAdapter implements AuthPort {
  private readonly storePath: string;
  private readonly pairingFilePath: string;
  private readonly envTokenHash: string | null;
  private readonly allowInsecureDev: boolean;
  private devices: StoredDevice[] = [];
  private activePairing: PairingCodeInfo | null = null;
  private readonly rateLimits = new Map<string, RateLimitBucket>();

  constructor(options?: {
    storePath?: string;
    envToken?: string;
    allowInsecureDev?: boolean;
  }) {
    const baseDir =
      process.env.APPDATA
        ? path.join(process.env.APPDATA, 'ArtagStreamDeck')
        : path.join(os.homedir(), '.artag-stream-deck');

    const envAuthFile = (process.env.ARTAG_AUTH_FILE || '').trim();
    this.storePath = options?.storePath ?? (envAuthFile || path.join(baseDir, 'auth.json'));
    this.pairingFilePath = path.join(path.dirname(this.storePath), 'pairing-code.txt');

    const rawEnvToken = (options?.envToken ?? process.env.ARTAG_TOKEN ?? '').trim();
    this.envTokenHash = rawEnvToken ? sha256Hex(rawEnvToken) : null;
    this.allowInsecureDev =
      options?.allowInsecureDev ?? process.env.ARTAG_ALLOW_INSECURE_DEV === '1';

    this.loadStore();

    if (this.devices.length === 0 && !this.envTokenHash) {
      this.createPairingCode(INITIAL_PAIRING_TTL_MS);
    }
  }

  isAuthRequired(): boolean {
    return !this.allowInsecureDev;
  }

  verifyToken(token: string): PairedDevice | null {
    const trimmed = (token || '').trim();
    if (!trimmed) return null;

    const candidateHash = sha256Hex(trimmed);

    if (this.envTokenHash && timingSafeEqualHex(candidateHash, this.envTokenHash)) {
      return {
        id: 'env-token',
        name: 'ARTAG_TOKEN',
        role: 'admin',
        createdAt: 0,
      };
    }

    for (const device of this.devices) {
      if (timingSafeEqualHex(candidateHash, device.tokenHash)) {
        device.lastUsedAt = Date.now();
        return {
          id: device.id,
          name: device.name,
          role: normalizeDeviceRole(device.role, 'admin'),
          createdAt: device.createdAt,
          lastUsedAt: device.lastUsedAt,
        };
      }
    }

    return null;
  }

  createPairingCode(ttlMs = DEFAULT_PAIRING_TTL_MS, role: DeviceRole = 'admin'): PairingCodeInfo {
    const code = String(crypto.randomInt(100000, 1000000));
    const expiresAt = Date.now() + ttlMs;
    this.activePairing = { code, expiresAt, role: normalizeDeviceRole(role, 'admin') };
    this.writePairingHintFile(this.activePairing);
    return { ...this.activePairing };
  }

  getActivePairingCode(): PairingCodeInfo | null {
    if (!this.activePairing) return null;
    if (Date.now() > this.activePairing.expiresAt) {
      this.activePairing = null;
      return null;
    }
    return { ...this.activePairing };
  }

  redeemPairingCode(code: string, deviceName: string, remoteIp: string): RedeemPairingResult {
    const now = Date.now();
    const bucket = this.rateLimits.get(remoteIp);
    if (bucket && now < bucket.resetAt && bucket.failures >= MAX_PAIR_FAILURES) {
      return {
        ok: false,
        status: 429,
        error: 'Demasiados intentos fallidos. Espera unos minutos antes de reintentar.',
      };
    }

    const active = this.getActivePairingCode();
    const cleanCode = (code || '').trim();

    if (!active || !cleanCode || cleanCode.length !== active.code.length) {
      this.recordFailure(remoteIp, now);
      return {
        ok: false,
        status: 401,
        error: 'Código de emparejamiento inválido o expirado.',
      };
    }

    const valid = crypto.timingSafeEqual(
      Buffer.from(cleanCode, 'utf8'),
      Buffer.from(active.code, 'utf8')
    );

    if (!valid) {
      this.recordFailure(remoteIp, now);
      return {
        ok: false,
        status: 401,
        error: 'Código de emparejamiento inválido o expirado.',
      };
    }

    // Código válido: invalidar para un solo uso
    this.activePairing = null;
    this.rateLimits.delete(remoteIp);
    this.clearPairingHintFile();

    const assignedRole = normalizeDeviceRole(active.role, 'admin');
    const token = crypto.randomBytes(32).toString('hex');
    const cleanName = (deviceName || 'Dispositivo móvil').trim().slice(0, 48) || 'Dispositivo móvil';
    const stored: StoredDevice = {
      id: crypto.randomUUID(),
      name: cleanName,
      role: assignedRole,
      createdAt: now,
      lastUsedAt: now,
      tokenHash: sha256Hex(token),
    };

    this.devices.push(stored);
    this.saveStore();

    return {
      ok: true,
      token,
      device: {
        id: stored.id,
        name: stored.name,
        role: stored.role,
        createdAt: stored.createdAt,
        lastUsedAt: stored.lastUsedAt,
      },
    };
  }

  listDevices(): PairedDevice[] {
    return this.devices.map(({ id, name, role, createdAt, lastUsedAt }) => ({
      id,
      name,
      role: normalizeDeviceRole(role, 'admin'),
      createdAt,
      lastUsedAt,
    }));
  }

  setDeviceRole(id: string, role: DeviceRole): boolean {
    const target = this.devices.find((d) => d.id === id);
    if (!target) return false;
    target.role = normalizeDeviceRole(role, 'admin');
    this.saveStore();
    return true;
  }

  renameDevice(id: string, name: string): boolean {
    const target = this.devices.find((d) => d.id === id);
    if (!target) return false;
    const cleanName = name.trim().slice(0, 48);
    if (!cleanName) return false;
    target.name = cleanName;
    this.saveStore();
    return true;
  }

  revokeDevice(id: string): boolean {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.id !== id);
    if (this.devices.length !== before) {
      this.saveStore();
      return true;
    }
    return false;
  }

  private recordFailure(remoteIp: string, now: number): void {
    const existing = this.rateLimits.get(remoteIp);
    if (!existing || now >= existing.resetAt) {
      this.rateLimits.set(remoteIp, { failures: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    } else {
      existing.failures += 1;
    }
  }

  private loadStore(): void {
    try {
      if (!fs.existsSync(this.storePath)) {
        this.devices = [];
        return;
      }
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as AuthStoreFile;
      if (Array.isArray(parsed.devices)) {
        this.devices = parsed.devices.filter(
          (d) => typeof d.id === 'string' && typeof d.tokenHash === 'string'
        );
      }
    } catch {
      this.devices = [];
    }
  }

  private saveStore(): void {
    try {
      const payload: AuthStoreFile = { version: 1, devices: this.devices };
      writeSecretJsonAtomic(this.storePath, payload);
    } catch (err) {
      console.error('[Auth] Error guardando auth.json:', err);
    }
  }

  private writePairingHintFile(info: PairingCodeInfo): void {
    try {
      const exp = new Date(info.expiresAt).toLocaleTimeString();
      writeSecretFileAtomic(
        this.pairingFilePath,
        `ARTAG STREAM DECK - CODIGO DE EMPAREJAMIENTO\nCodigo: ${info.code}\nExpira: ${exp}\n`
      );
    } catch {
      // ignore
    }
  }

  private clearPairingHintFile(): void {
    try {
      if (fs.existsSync(this.pairingFilePath)) {
        fs.unlinkSync(this.pairingFilePath);
      }
    } catch {
      // ignore
    }
  }
}
