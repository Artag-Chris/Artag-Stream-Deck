import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ShareDelivery,
  ShareDeliveryStatus,
  ShareDeviceKind,
  ShareItem,
  ShareItemKind,
} from '@artag/contracts';
import type {
  CreateDeviceInput,
  PairingCodeRecord,
  ShareRepositoryPort,
  StoredShareDevice,
} from '../../../domain/ports/out/ShareRepositoryPort.js';

interface DeviceRow {
  id: string;
  name: string;
  kind: string;
  os: string;
  tailscale_ip: string;
  hostname: string | null;
  mac: string | null;
  token_hash: string;
  clipboard_sync_enabled: number;
  last_seen_at: string;
  created_at: string;
  revoked_at: string | null;
}

export class SqliteShareRepositoryAdapter implements ShareRepositoryPort {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pairing_codes (
        code TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        os TEXT NOT NULL,
        tailscale_ip TEXT NOT NULL,
        hostname TEXT,
        mac TEXT,
        token_hash TEXT NOT NULL UNIQUE,
        clipboard_sync_enabled INTEGER NOT NULL DEFAULT 0,
        last_seen_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );

      CREATE TABLE IF NOT EXISTS share_items (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        sender_device_id TEXT NOT NULL,
        target_device_ids_json TEXT NOT NULL,
        title TEXT,
        text_content TEXT,
        file_name TEXT,
        file_size INTEGER,
        mime_type TEXT,
        sha256 TEXT,
        storage_key TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS deliveries (
        item_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        status TEXT NOT NULL,
        delivered_at TEXT,
        read_at TEXT,
        error TEXT,
        PRIMARY KEY (item_id, device_id),
        FOREIGN KEY (item_id) REFERENCES share_items(id) ON DELETE CASCADE,
        FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
      );
    `);
  }

  createPairingCode(record: PairingCodeRecord): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO pairing_codes (code, created_at, expires_at, used_at) VALUES (?, ?, ?, NULL)',
      )
      .run(record.code, record.createdAt, record.expiresAt);
  }

  consumePairingCode(code: string, nowIso: string): boolean {
    const res = this.db
      .prepare(
        'UPDATE pairing_codes SET used_at = ? WHERE code = ? AND used_at IS NULL AND expires_at > ?',
      )
      .run(nowIso, code, nowIso);
    return Number(res.changes) === 1;
  }

  insertDevice(input: CreateDeviceInput): StoredShareDevice {
    this.db
      .prepare(
        `INSERT INTO devices
          (id, name, kind, os, tailscale_ip, hostname, mac, token_hash, clipboard_sync_enabled, last_seen_at, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`,
      )
      .run(
        input.id,
        input.name,
        input.kind,
        input.os,
        input.tailscaleIp,
        input.hostname ?? null,
        input.mac ?? null,
        input.tokenHash,
        input.now,
        input.now,
      );
    return {
      id: input.id,
      name: input.name,
      kind: input.kind,
      os: input.os,
      tailscaleIp: input.tailscaleIp,
      hostname: input.hostname,
      mac: input.mac,
      tokenHash: input.tokenHash,
      clipboardSyncEnabled: false,
      lastSeenAt: input.now,
      createdAt: input.now,
      revokedAt: null,
    };
  }

  findDeviceByTokenHash(tokenHash: string): StoredShareDevice | null {
    const row = this.db
      .prepare('SELECT * FROM devices WHERE token_hash = ? LIMIT 1')
      .get(tokenHash) as DeviceRow | undefined;
    return row ? this.mapDevice(row) : null;
  }

  findDeviceById(id: string): StoredShareDevice | null {
    const row = this.db
      .prepare('SELECT * FROM devices WHERE id = ? LIMIT 1')
      .get(id) as DeviceRow | undefined;
    return row ? this.mapDevice(row) : null;
  }

  listDevices(): StoredShareDevice[] {
    const rows = this.db
      .prepare('SELECT * FROM devices ORDER BY created_at ASC')
      .all() as unknown as DeviceRow[];
    return rows.map((r) => this.mapDevice(r));
  }

  touchDevice(id: string, tailscaleIp: string | null, lastSeenAt: string): void {
    if (tailscaleIp) {
      this.db
        .prepare('UPDATE devices SET tailscale_ip = ?, last_seen_at = ? WHERE id = ?')
        .run(tailscaleIp, lastSeenAt, id);
    } else {
      this.db
        .prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?')
        .run(lastSeenAt, id);
    }
  }

  setClipboardSync(id: string, enabled: boolean): boolean {
    const res = this.db
      .prepare('UPDATE devices SET clipboard_sync_enabled = ? WHERE id = ? AND revoked_at IS NULL')
      .run(enabled ? 1 : 0, id);
    return Number(res.changes) === 1;
  }

  revokeDevice(id: string, revokedAt: string): boolean {
    const res = this.db
      .prepare('UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(revokedAt, id);
    return Number(res.changes) === 1;
  }

  createItem(item: ShareItem, deliveryDeviceIds: string[]): void {
    this.db
      .prepare(
        `INSERT INTO share_items
          (id, kind, sender_device_id, target_device_ids_json, title, text_content, file_name, file_size, mime_type, sha256, storage_key, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id,
        item.kind,
        item.senderDeviceId,
        JSON.stringify(item.targetDeviceIds),
        item.title ?? null,
        item.textContent ?? null,
        item.fileName ?? null,
        item.fileSize ?? null,
        item.mimeType ?? null,
        item.sha256 ?? null,
        item.storageKey ?? null,
        item.expiresAt,
        item.createdAt,
      );
    const insDelivery = this.db.prepare(
      `INSERT OR IGNORE INTO deliveries (item_id, device_id, status, delivered_at, read_at, error)
       VALUES (?, ?, 'pending', NULL, NULL, NULL)`,
    );
    for (const deviceId of deliveryDeviceIds) {
      insDelivery.run(item.id, deviceId);
    }
  }

  findItemById(itemId: string): ShareItem | null {
    const row = this.db
      .prepare('SELECT * FROM share_items WHERE id = ? LIMIT 1')
      .get(itemId) as
      | {
          id: string;
          kind: string;
          sender_device_id: string;
          target_device_ids_json: string;
          title: string | null;
          text_content: string | null;
          file_name: string | null;
          file_size: number | null;
          mime_type: string | null;
          sha256: string | null;
          storage_key: string | null;
          expires_at: string;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind as ShareItemKind,
      senderDeviceId: row.sender_device_id,
      targetDeviceIds: JSON.parse(row.target_device_ids_json || '[]') as string[],
      title: row.title ?? undefined,
      textContent: row.text_content ?? undefined,
      fileName: row.file_name ?? undefined,
      fileSize: row.file_size ?? undefined,
      mimeType: row.mime_type ?? undefined,
      sha256: row.sha256 ?? undefined,
      storageKey: row.storage_key ?? undefined,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    };
  }

  listAllFiles(limit = 100): ShareItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM share_items
         WHERE kind = 'file'
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as Array<{
      id: string;
      kind: string;
      sender_device_id: string;
      target_device_ids_json: string;
      title: string | null;
      text_content: string | null;
      file_name: string | null;
      file_size: number | null;
      mime_type: string | null;
      sha256: string | null;
      storage_key: string | null;
      expires_at: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as ShareItemKind,
      senderDeviceId: r.sender_device_id,
      targetDeviceIds: JSON.parse(r.target_device_ids_json || '[]') as string[],
      title: r.title ?? undefined,
      textContent: r.text_content ?? undefined,
      fileName: r.file_name ?? undefined,
      fileSize: r.file_size ?? undefined,
      mimeType: r.mime_type ?? undefined,
      sha256: r.sha256 ?? undefined,
      storageKey: r.storage_key ?? undefined,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    }));
  }

  deleteItemById(itemId: string): boolean {
    const res = this.db.prepare('DELETE FROM share_items WHERE id = ?').run(itemId);
    return Number(res.changes) > 0;
  }

  findItemForDevice(itemId: string, deviceId: string): ShareItem | null {
    const row = this.db
      .prepare(
        `SELECT i.* FROM share_items i
         INNER JOIN deliveries d ON d.item_id = i.id
         WHERE i.id = ? AND d.device_id = ?
         LIMIT 1`,
      )
      .get(itemId, deviceId) as
      | {
          id: string;
          kind: string;
          sender_device_id: string;
          target_device_ids_json: string;
          title: string | null;
          text_content: string | null;
          file_name: string | null;
          file_size: number | null;
          mime_type: string | null;
          sha256: string | null;
          storage_key: string | null;
          expires_at: string;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind as ShareItemKind,
      senderDeviceId: row.sender_device_id,
      targetDeviceIds: JSON.parse(row.target_device_ids_json || '[]') as string[],
      title: row.title ?? undefined,
      textContent: row.text_content ?? undefined,
      fileName: row.file_name ?? undefined,
      fileSize: row.file_size ?? undefined,
      mimeType: row.mime_type ?? undefined,
      sha256: row.sha256 ?? undefined,
      storageKey: row.storage_key ?? undefined,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    };
  }

  listDeliveryDeviceIds(itemId: string): string[] {
    const rows = this.db
      .prepare('SELECT device_id FROM deliveries WHERE item_id = ?')
      .all(itemId) as unknown as Array<{ device_id: string }>;
    return rows.map((r) => r.device_id);
  }

  listInboxForDevice(deviceId: string, limit = 50): ShareItem[] {
    const rows = this.db
      .prepare(
        `SELECT i.* FROM share_items i
         INNER JOIN deliveries d ON d.item_id = i.id
         WHERE d.device_id = ?
         ORDER BY i.created_at DESC
         LIMIT ?`,
      )
      .all(deviceId, limit) as unknown as Array<{
      id: string;
      kind: string;
      sender_device_id: string;
      target_device_ids_json: string;
      title: string | null;
      text_content: string | null;
      file_name: string | null;
      file_size: number | null;
      mime_type: string | null;
      sha256: string | null;
      storage_key: string | null;
      expires_at: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as ShareItemKind,
      senderDeviceId: r.sender_device_id,
      targetDeviceIds: JSON.parse(r.target_device_ids_json || '[]') as string[],
      title: r.title ?? undefined,
      textContent: r.text_content ?? undefined,
      fileName: r.file_name ?? undefined,
      fileSize: r.file_size ?? undefined,
      mimeType: r.mime_type ?? undefined,
      sha256: r.sha256 ?? undefined,
      storageKey: r.storage_key ?? undefined,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    }));
  }

  updateDeliveryStatus(
    itemId: string,
    deviceId: string,
    status: ShareDeliveryStatus,
    nowIso: string,
  ): ShareDelivery | null {
    const deliveredAt = status === 'delivered' || status === 'read' ? nowIso : null;
    const readAt = status === 'read' ? nowIso : null;
    const res = this.db
      .prepare(
        `UPDATE deliveries
         SET status = ?,
             delivered_at = COALESCE(delivered_at, ?),
             read_at = COALESCE(?, read_at)
         WHERE item_id = ? AND device_id = ?`,
      )
      .run(status, deliveredAt, readAt, itemId, deviceId);
    if (Number(res.changes) === 0) return null;
    return { itemId, deviceId, status, deliveredAt, readAt, error: null };
  }

  removeDelivery(itemId: string, deviceId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM deliveries WHERE item_id = ? AND device_id = ?')
      .run(itemId, deviceId);
    return Number(res.changes) > 0;
  }

  close(): void {
    this.db.close();
  }

  private mapDevice(row: DeviceRow): StoredShareDevice {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind as ShareDeviceKind,
      os: row.os,
      tailscaleIp: row.tailscale_ip,
      hostname: row.hostname ?? undefined,
      mac: row.mac ?? undefined,
      tokenHash: row.token_hash,
      clipboardSyncEnabled: row.clipboard_sync_enabled === 1,
      lastSeenAt: row.last_seen_at,
      createdAt: row.created_at,
      revokedAt: row.revoked_at,
    };
  }
}
