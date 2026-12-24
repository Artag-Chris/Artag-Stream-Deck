import crypto from 'node:crypto';
import type {
  ClipboardEntry,
  ShareDelivery,
  ShareDeliveryStatus,
  ShareDevice,
  ShareHubHealth,
  ShareHubLimits,
  ShareItem,
  ShareItemKind,
  SharePairRequest,
  SharePairResponse,
  ShareStorageStats,
} from '@artag/contracts';
import type { ObjectStoragePort } from '../../domain/ports/out/ObjectStoragePort.js';
import type {
  ShareRepositoryPort,
  StoredShareDevice,
} from '../../domain/ports/out/ShareRepositoryPort.js';
import type { TailnetIdentityPort } from '../../domain/ports/out/TailnetIdentityPort.js';
import type { WolRelayPort } from '../../domain/ports/out/WolRelayPort.js';

export interface ShareHubConfig {
  version: string;
  bucket: string;
  limits: ShareHubLimits;
  pairingCodeTtlMs?: number;
  expectedTailnetLogin?: string;
}

export class ShareHubService {
  private readonly startedAt = Date.now();
  private readonly connectedDeviceIds = new Map<string, number>();
  private readonly pairingCodeTtlMs: number;
  private clipboardHistory: ClipboardEntry[] = [];

  constructor(
    private readonly repo: ShareRepositoryPort,
    private readonly storage: ObjectStoragePort,
    private readonly tailnet: TailnetIdentityPort,
    private readonly wol: WolRelayPort,
    private readonly config: ShareHubConfig,
  ) {
    this.pairingCodeTtlMs = config.pairingCodeTtlMs ?? 10 * 60 * 1000;
  }

  getLimits(): ShareHubLimits {
    return this.config.limits;
  }

  hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  createPairingCode(): { code: string; expiresAt: string } {
    const code = String(crypto.randomInt(100000, 1000000));
    const now = Date.now();
    const record = {
      code,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.pairingCodeTtlMs).toISOString(),
    };
    this.repo.createPairingCode(record);
    return { code: record.code, expiresAt: record.expiresAt };
  }

  async pairDevice(req: SharePairRequest, remoteIp: string): Promise<SharePairResponse> {
    const cleanCode = String(req.code ?? '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      throw new Error('Código de emparejamiento inválido');
    }
    const cleanName = String(req.name ?? '').trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('Nombre de dispositivo requerido');
    }

    // Verify tailnet ownership if configured and caller is not loopback
    if (this.config.expectedTailnetLogin && !isLoopback(remoteIp)) {
      const who = await this.tailnet.whois(remoteIp);
      if (!who?.userLogin || who.userLogin.toLowerCase() !== this.config.expectedTailnetLogin.toLowerCase()) {
        throw new Error('El equipo no pertenece a la tailnet autorizada');
      }
    }

    const nowIso = new Date().toISOString();
    const consumed = this.repo.consumePairingCode(cleanCode, nowIso);
    if (!consumed) {
      throw new Error('Código inválido, expirado o ya utilizado');
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const id = crypto.randomUUID();

    const stored = this.repo.insertDevice({
      id,
      name: cleanName,
      kind: req.kind,
      os: String(req.os ?? 'unknown').slice(0, 40),
      tailscaleIp: remoteIp,
      hostname: req.hostname?.trim().slice(0, 80),
      mac: req.mac?.trim().slice(0, 32),
      tokenHash,
      now: nowIso,
    });

    return {
      device: this.toPublicDevice(stored, await this.getTailnetMap()),
      token: rawToken,
      hubVersion: this.config.version,
      limits: this.config.limits,
    };
  }

  authenticate(token: string, remoteIp?: string): StoredShareDevice | null {
    const clean = String(token ?? '').trim();
    if (clean.length < 16) return null;
    const device = this.repo.findDeviceByTokenHash(this.hashToken(clean));
    if (!device || device.revokedAt) return null;
    if (remoteIp) {
      const ipToStore = isLoopback(remoteIp) ? null : remoteIp;
      this.repo.touchDevice(device.id, ipToStore, new Date().toISOString());
    }
    return device;
  }

  markConnected(deviceId: string): void {
    this.connectedDeviceIds.set(deviceId, (this.connectedDeviceIds.get(deviceId) ?? 0) + 1);
  }

  markDisconnected(deviceId: string): void {
    const next = (this.connectedDeviceIds.get(deviceId) ?? 1) - 1;
    if (next <= 0) {
      this.connectedDeviceIds.delete(deviceId);
    } else {
      this.connectedDeviceIds.set(deviceId, next);
    }
  }

  async listDevices(): Promise<ShareDevice[]> {
    const tailnetMap = await this.getTailnetMap();
    return this.repo
      .listDevices()
      .filter((d) => !d.revokedAt)
      .map((d) => this.toPublicDevice(d, tailnetMap));
  }

  async getPublicDevice(id: string): Promise<ShareDevice | null> {
    const stored = this.repo.findDeviceById(id);
    if (!stored || stored.revokedAt) return null;
    return this.toPublicDevice(stored, await this.getTailnetMap());
  }

  revokeDevice(id: string): boolean {
    return this.repo.revokeDevice(id, new Date().toISOString());
  }

  setClipboardSync(deviceId: string, enabled: boolean): boolean {
    return this.repo.setClipboardSync(deviceId, enabled);
  }

  getClipboardHistory(): ClipboardEntry[] {
    return this.clipboardHistory;
  }

  pushClipboard(
    senderDeviceId: string,
    content: string,
    contentType: 'text' | 'image' = 'text',
  ): { entry: ClipboardEntry; targetDeviceIds: string[]; history: ClipboardEntry[] } | null {
    const clean = String(content ?? '').trim();
    if (!clean || clean.length > 32 * 1024) return null;

    // Anti-echo: ignore exact duplicate of the most recent clipboard entry
    const latest = this.clipboardHistory[0];
    if (latest && latest.content === clean) {
      return null;
    }

    const sender = this.repo.findDeviceById(senderDeviceId);
    const entry: ClipboardEntry = {
      id: crypto.randomUUID(),
      deviceId: senderDeviceId,
      deviceName: sender?.name || 'Equipo',
      contentType,
      preview: clean.replace(/\s+/g, ' ').slice(0, 120),
      content: clean,
      createdAt: new Date().toISOString(),
    };
    this.clipboardHistory = [entry, ...this.clipboardHistory].slice(0, 20);

    const targetDeviceIds = this.repo
      .listDevices()
      .filter((d) => !d.revokedAt && d.clipboardSyncEnabled)
      .map((d) => d.id);

    return { entry, targetDeviceIds, history: this.clipboardHistory };
  }

  sendTextItem(
    senderDeviceId: string,
    input: {
      targetDeviceIds?: string[];
      kind?: ShareItemKind;
      title?: string;
      textContent: string;
    },
  ): { item: ShareItem; deliveryDeviceIds: string[] } {
    const text = String(input.textContent ?? '').trim();
    if (!text) {
      throw new Error('El contenido no puede estar vacío');
    }
    if (text.length > 64 * 1024) {
      throw new Error('El texto supera el límite de 64 KB');
    }
    const kind: ShareItemKind =
      input.kind === 'link' || /^https?:\/\/\S+$/i.test(text) ? 'link' : 'text';
    const allActive = this.repo
      .listDevices()
      .filter((d) => !d.revokedAt)
      .map((d) => d.id);
    const requestedTargets = Array.isArray(input.targetDeviceIds)
      ? input.targetDeviceIds.filter((id) => allActive.includes(id))
      : [];
    // Broadcast = all paired devices (excluding sender unless sender is the only target)
    const deliveryDeviceIds =
      requestedTargets.length > 0
        ? Array.from(new Set(requestedTargets))
        : allActive.filter((id) => id !== senderDeviceId);
    if (deliveryDeviceIds.length === 0) {
      deliveryDeviceIds.push(senderDeviceId);
    }

    const now = Date.now();
    const item: ShareItem = {
      id: crypto.randomUUID(),
      kind,
      senderDeviceId,
      targetDeviceIds: requestedTargets,
      title: input.title?.trim().slice(0, 120) || undefined,
      textContent: text,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.config.limits.ttlDays * 24 * 60 * 60 * 1000).toISOString(),
    };
    this.repo.createItem(item, deliveryDeviceIds);
    return { item, deliveryDeviceIds };
  }

  listInbox(deviceId: string, limit = 50): ShareItem[] {
    return this.repo.listInboxForDevice(deviceId, limit);
  }

  listAllFiles(limit = 100): ShareItem[] {
    return this.repo.listAllFiles(limit);
  }

  async deleteHubFile(itemId: string): Promise<boolean> {
    const item = this.repo.findItemById(itemId);
    if (!item || item.kind !== 'file') return false;
    if (item.storageKey) {
      await this.storage.deleteObject(item.storageKey).catch(() => false);
    }
    return this.repo.deleteItemById(itemId);
  }

  ackDelivery(
    deviceId: string,
    itemId: string,
    status: ShareDeliveryStatus,
  ): ShareDelivery | null {
    return this.repo.updateDeliveryStatus(itemId, deviceId, status, new Date().toISOString());
  }

  deleteInboxItem(deviceId: string, itemId: string): boolean {
    return this.repo.removeDelivery(itemId, deviceId);
  }

  async initFileUpload(
    senderDeviceId: string,
    input: {
      fileName: string;
      fileSize: number;
      mimeType?: string;
      sha256?: string;
      title?: string;
      targetDeviceIds?: string[];
    },
  ): Promise<{ item: ShareItem; deliveryDeviceIds: string[]; uploadUrl: string; expiresIn: number }> {
    const safeName = sanitizeFileName(input.fileName);
    if (!safeName) throw new Error('Nombre de archivo inválido');
    const fileSize = Number(input.fileSize ?? 0);
    if (!Number.isFinite(fileSize) || fileSize < 0) throw new Error('Tamaño de archivo inválido');
    if (fileSize > this.config.limits.maxFileBytes) {
      throw new Error(
        `El archivo supera el máximo permitido (${(this.config.limits.maxFileBytes / 1024 ** 3).toFixed(0)} GB)`,
      );
    }

    const usage = await this.storage.getUsage();
    if (usage.available && usage.usedBytes + fileSize > this.config.limits.quotaBytes) {
      throw new Error('Cuota del hub llena (120 GB)');
    }

    const allActive = this.repo
      .listDevices()
      .filter((d) => !d.revokedAt)
      .map((d) => d.id);
    const requestedTargets = Array.isArray(input.targetDeviceIds)
      ? input.targetDeviceIds.filter((id) => allActive.includes(id))
      : [];
    const deliveryDeviceIds =
      requestedTargets.length > 0
        ? Array.from(new Set(requestedTargets))
        : allActive.filter((id) => id !== senderDeviceId);
    if (deliveryDeviceIds.length === 0) deliveryDeviceIds.push(senderDeviceId);

    const id = crypto.randomUUID();
    const now = new Date();
    const monthPrefix = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const storageKey = `items/${monthPrefix}/${id}-${safeName}`;
    const mimeType = (input.mimeType || 'application/octet-stream').slice(0, 120);

    const item: ShareItem = {
      id,
      kind: 'file',
      senderDeviceId,
      targetDeviceIds: requestedTargets,
      title: input.title?.trim().slice(0, 120) || safeName,
      fileName: safeName,
      fileSize,
      mimeType,
      sha256: input.sha256?.trim().slice(0, 64) || undefined,
      storageKey,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.config.limits.ttlDays * 24 * 60 * 60 * 1000).toISOString(),
    };
    this.repo.createItem(item, deliveryDeviceIds);

    const expiresIn = 3600;
    const uploadUrl = this.storage.presignPutObject(storageKey, mimeType, expiresIn);
    return { item, deliveryDeviceIds, uploadUrl, expiresIn };
  }

  completeFileUpload(
    senderDeviceId: string,
    itemId: string,
  ): { item: ShareItem; deliveryDeviceIds: string[] } | null {
    const allTargets = this.repo.listDeliveryDeviceIds(itemId);
    const sampleDevice = allTargets[0] || senderDeviceId;
    const item = this.repo.findItemForDevice(itemId, sampleDevice);
    if (!item || item.senderDeviceId !== senderDeviceId) return null;
    return { item, deliveryDeviceIds: allTargets };
  }

  getFileDownloadUrl(
    deviceId: string,
    itemId: string,
  ): { item: ShareItem; downloadUrl: string; expiresIn: number } | null {
    const item = this.repo.findItemForDevice(itemId, deviceId) ?? this.repo.findItemById(itemId);
    if (!item || item.kind !== 'file' || !item.storageKey) return null;
    const expiresIn = 3600;
    const downloadUrl = this.storage.presignGetObject(
      item.storageKey,
      item.fileName || 'download.bin',
      expiresIn,
    );
    return { item, downloadUrl, expiresIn };
  }

  async wakeDevice(deviceId: string): Promise<{ ok: boolean; error?: string }> {
    const stored = this.repo.findDeviceById(deviceId);
    if (!stored || stored.revokedAt) return { ok: false, error: 'Dispositivo no encontrado' };
    if (!stored.mac) return { ok: false, error: 'El dispositivo no tiene MAC configurada' };
    return this.wol.wake(stored.mac);
  }

  async getStorageStats(): Promise<ShareStorageStats> {
    const usage = await this.storage.getUsage();
    const poolWarning =
      usage.available && usage.usedBytes >= this.config.limits.quotaBytes * 0.85;
    return {
      bucket: this.config.bucket,
      usedBytes: usage.usedBytes,
      quotaBytes: this.config.limits.quotaBytes,
      maxFileBytes: this.config.limits.maxFileBytes,
      ttlDays: this.config.limits.ttlDays,
      objectCount: usage.objectCount,
      available: usage.available,
      poolWarning,
    };
  }

  async getHealth(): Promise<ShareHubHealth> {
    const [storageOk, wolRelayOk, tailnetIp, devices] = await Promise.all([
      this.storage.healthCheck().catch(() => false),
      this.wol.healthCheck().catch(() => false),
      this.tailnet.getSelfIp().catch(() => null),
      this.listDevices(),
    ]);
    return {
      ok: true,
      service: 'artag-share-hub',
      version: this.config.version,
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      tailnetIp: tailnetIp ?? '',
      storageOk,
      wolRelayOk,
      pairedDevices: devices.length,
      onlineDevices: devices.filter((d) => d.online).length,
      limits: this.config.limits,
    };
  }

  async ensureStorageReady(): Promise<boolean> {
    return this.storage.ensureBucketWithTtl(this.config.limits.ttlDays);
  }

  private async getTailnetMap(): Promise<Map<string, boolean>> {
    const map = new Map<string, boolean>();
    try {
      const peers = await this.tailnet.getPeers();
      for (const p of peers) {
        if (p.tailscaleIp) map.set(p.tailscaleIp, p.online);
      }
    } catch {
      // Ignore transient tailscale CLI errors
    }
    return map;
  }

  private toPublicDevice(stored: StoredShareDevice, tailnetOnline: Map<string, boolean>): ShareDevice {
    const hubConnected = (this.connectedDeviceIds.get(stored.id) ?? 0) > 0;
    const peerOnline = tailnetOnline.get(stored.tailscaleIp) ?? false;
    return {
      id: stored.id,
      name: stored.name,
      kind: stored.kind,
      os: stored.os,
      tailscaleIp: stored.tailscaleIp,
      hostname: stored.hostname,
      mac: stored.mac,
      online: hubConnected || peerOnline,
      hubConnected,
      clipboardSyncEnabled: stored.clipboardSyncEnabled,
      lastSeenAt: stored.lastSeenAt,
      createdAt: stored.createdAt,
      revokedAt: stored.revokedAt,
    };
  }
}

function isLoopback(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/, '');
  return clean === '127.0.0.1' || clean === '::1';
}

function sanitizeFileName(raw: string): string {
  const base = String(raw ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .pop() ?? '';
  return base
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 140);
}
