import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import {
  INITIAL_SHARE_STATE,
  type ShareDevice,
  type ShareHubServerMessage,
  type ShareItem,
  type ShareItemKind,
  type SharePairResponse,
  type ShareState,
  type ShareStorageStats,
} from '@artag/contracts';
import type {
  ShareHubPort,
  ShareStateListener,
} from '../../../../domain/ports/out/ShareHubPort.js';
import { validateExternalHttpUrl } from '../../../utils/urlSecurity.js';

const execFileAsync = promisify(execFile);

interface ShareLocalConfig {
  hubUrl: string;
  token: string;
  deviceId: string;
  deviceName: string;
}

const DEFAULT_HUB_URL = 'http://100.83.150.114:3032';

export class HttpWsShareHubAdapter implements ShareHubPort {
  private readonly configPath: string;
  private config: ShareLocalConfig | null = null;
  private state: ShareState = { ...INITIAL_SHARE_STATE, hubUrl: DEFAULT_HUB_URL };
  private readonly listeners = new Set<ShareStateListener>();
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private clipboardTimer: ReturnType<typeof setInterval> | null = null;
  private lastClipboardHash = '';
  private disposed = false;

  constructor(configPath?: string) {
    const appData = process.env.APPDATA || path.join(os.homedir(), '.config');
    this.configPath = configPath || path.join(appData, 'ArtagStreamDeck', 'share.json');
    this.config = this.loadConfig();
    if (this.config) {
      this.state = {
        ...this.state,
        hubUrl: this.config.hubUrl,
        selfDeviceId: this.config.deviceId,
      };
    }
  }

  getSnapshot(): ShareState {
    return this.state;
  }

  subscribe(listener: ShareStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.disposed) return;
    if (this.config?.token) {
      this.connectWs();
      void this.refresh();
    }
  }

  async refresh(): Promise<ShareState> {
    if (!this.config?.token) {
      this.patch({
        hubConnected: false,
        hubUrl: this.config?.hubUrl || DEFAULT_HUB_URL,
        lastError: null,
      });
      return this.state;
    }

    try {
      const [devRes, inboxRes, filesRes, storageRes, clipRes] = await Promise.all([
        this.apiFetch<{ ok: boolean; devices: ShareDevice[] }>('/api/devices'),
        this.apiFetch<{ ok: boolean; items: ShareItem[] }>('/api/inbox'),
        this.apiFetch<{ ok: boolean; items: ShareItem[] }>('/api/files').catch(() => null),
        this.apiFetch<{ ok: boolean; stats: ShareStorageStats }>('/api/storage/stats').catch(
          () => null,
        ),
        this.apiFetch<{ ok: boolean; history: import('@artag/contracts').ClipboardEntry[] }>(
          '/api/clipboard',
        ).catch(() => null),
      ]);
      this.patch({
        devices: devRes.devices ?? this.state.devices,
        inbox: inboxRes.items ?? this.state.inbox,
        hubFiles: filesRes?.items ?? this.state.hubFiles ?? [],
        storage: storageRes?.stats ?? this.state.storage,
        clipboardHistory: clipRes?.history ?? this.state.clipboardHistory,
        unreadCount: (inboxRes.items ?? this.state.inbox).length,
        lastError: null,
      });
      if (!this.ws) this.connectWs();
    } catch (err) {
      this.patch({ lastError: (err as Error).message });
    }
    return this.state;
  }

  async pair(
    hubUrl: string,
    code: string,
    name?: string,
  ): Promise<{ ok: boolean; error?: string }> {
    const cleanUrl = hubUrl.trim().replace(/\/+$/, '') || DEFAULT_HUB_URL;
    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return { ok: false, error: 'El código debe tener 6 dígitos' };
    }
    try {
      const res = await fetch(`${cleanUrl}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleanCode,
          name: name || os.hostname(),
          kind: 'pc',
          os: process.platform,
          hostname: os.hostname(),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string } & Partial<SharePairResponse>;
      if (!res.ok || !data.token || !data.device) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }

      this.config = {
        hubUrl: cleanUrl,
        token: data.token,
        deviceId: data.device.id,
        deviceName: data.device.name,
      };
      this.saveConfig(this.config);
      this.patch({
        hubUrl: cleanUrl,
        selfDeviceId: data.device.id,
        lastError: null,
      });
      this.closeWs();
      this.connectWs();
      await this.refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async createPairCode(): Promise<{ code: string; expiresAt: string; hubUrl: string }> {
    if (!this.config?.token) {
      throw new Error('Primero vincula este PC al Share Hub');
    }
    const res = await this.apiFetch<{ ok: boolean; code: string; expiresAt: string }>(
      '/api/pair/code',
      { method: 'POST' },
    );
    return {
      code: res.code,
      expiresAt: res.expiresAt,
      hubUrl: this.config.hubUrl,
    };
  }

  async sendText(input: {
    targetDeviceIds?: string[];
    kind?: ShareItemKind;
    title?: string;
    textContent: string;
  }): Promise<ShareItem> {
    if (!this.config?.token) {
      throw new Error('Primero vincula este PC al Share Hub');
    }
    const res = await this.apiFetch<{ ok: boolean; item: ShareItem }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.item;
  }

  async sendLocalFile(input: {
    filePath: string;
    targetDeviceIds?: string[];
    title?: string;
  }): Promise<ShareItem> {
    if (!this.config?.token) {
      throw new Error('Primero vincula este PC al Share Hub');
    }
    const cleanPath = input.filePath.trim().replace(/^"(.*)"$/, '$1');
    if (!fs.existsSync(cleanPath)) {
      throw new Error(`No existe el archivo: ${cleanPath}`);
    }
    const stat = fs.statSync(cleanPath);
    if (!stat.isFile()) {
      throw new Error('La ruta debe apuntar a un archivo, no a una carpeta');
    }
    const fileName = path.basename(cleanPath);

    // Compute SHA-256 via streaming so large files never blow memory
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(cleanPath)) {
      hash.update(chunk as Buffer);
    }
    const sha256 = hash.digest('hex');

    const init = await this.apiFetch<{
      ok: boolean;
      item: ShareItem;
      uploadUrl: string;
    }>('/api/files/init', {
      method: 'POST',
      body: JSON.stringify({
        fileName,
        fileSize: stat.size,
        mimeType: 'application/octet-stream',
        sha256,
        title: input.title,
        targetDeviceIds: input.targetDeviceIds ?? [],
      }),
    });

    // Stream file directly to RustFS presigned PUT URL
    const putRes = await fetch(init.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Length': String(stat.size),
        'Content-Type': 'application/octet-stream',
      },
      body: Readable.toWeb(fs.createReadStream(cleanPath)) as unknown as BodyInit,
      // @ts-expect-error Node 22+ undici requires duplex for streaming request bodies
      duplex: 'half',
    });
    if (!putRes.ok) {
      throw new Error(`Error subiendo a RustFS (HTTP ${putRes.status})`);
    }

    const done = await this.apiFetch<{ ok: boolean; item: ShareItem }>(
      `/api/files/${encodeURIComponent(init.item.id)}/complete`,
      { method: 'POST', body: '{}' },
    );
    await this.refresh();
    return done.item;
  }

  async downloadFile(
    itemId: string,
  ): Promise<{ savedPath: string; fileName: string; fileSize: number }> {
    if (!this.config?.token) {
      throw new Error('Primero vincula este PC al Share Hub');
    }
    const meta = await this.apiFetch<{
      ok: boolean;
      item: ShareItem;
      downloadUrl: string;
    }>(`/api/files/${encodeURIComponent(itemId)}/download`);

    const downloadsDir = path.join(os.homedir(), 'Downloads', 'ArtagShare');
    fs.mkdirSync(downloadsDir, { recursive: true });
    const safeName = path.basename(meta.item.fileName || 'download.bin').replace(/[<>:"/\\|?*]+/g, '_');
    const savedPath = path.join(downloadsDir, safeName);

    const requireHttps = Boolean(this.config.hubUrl && this.config.hubUrl.startsWith('https://'));
    const validDownloadUrl = validateExternalHttpUrl(meta.downloadUrl, { requireHttps });
    if (!validDownloadUrl) {
      throw new Error('URL de descarga rechazada por seguridad');
    }

    const res = await fetch(validDownloadUrl.toString());
    if (!res.ok || !res.body) {
      throw new Error(`Error descargando de RustFS (HTTP ${res.status})`);
    }
    const outStream = fs.createWriteStream(savedPath);
    await pipeline(Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream), outStream);
    void this.ackItem(itemId, 'delivered').catch(() => {});
    return {
      savedPath,
      fileName: safeName,
      fileSize: meta.item.fileSize ?? 0,
    };
  }

  async getFileDownloadUrl(
    itemId: string,
  ): Promise<{ downloadUrl: string; fileName: string; fileSize: number }> {
    if (!this.config?.token) {
      throw new Error('Primero vincula este PC al Share Hub');
    }
    const meta = await this.apiFetch<{
      ok: boolean;
      item: ShareItem;
      downloadUrl: string;
    }>(`/api/files/${encodeURIComponent(itemId)}/download`);
    const requireHttps = Boolean(this.config.hubUrl && this.config.hubUrl.startsWith('https://'));
    const validDownloadUrl = validateExternalHttpUrl(meta.downloadUrl, { requireHttps });
    if (!validDownloadUrl) {
      throw new Error('URL de descarga rechazada por seguridad');
    }
    return {
      downloadUrl: validDownloadUrl.toString(),
      fileName: meta.item.fileName || 'download.bin',
      fileSize: meta.item.fileSize ?? 0,
    };
  }

  async openDownloadsFolder(): Promise<void> {
    if (process.platform !== 'win32') return;
    const downloadsDir = path.join(os.homedir(), 'Downloads', 'ArtagShare');
    fs.mkdirSync(downloadsDir, { recursive: true });
    await execFileAsync('explorer.exe', [downloadsDir], { timeout: 4000 }).catch(() => {});
  }

  async ackItem(itemId: string, status: 'delivered' | 'read'): Promise<void> {
    if (!this.config?.token) return;
    await this.apiFetch(`/api/items/${encodeURIComponent(itemId)}/ack`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
  }

  async deleteItem(itemId: string): Promise<boolean> {
    if (!this.config?.token) return false;
    const res = await this.apiFetch<{ ok: boolean }>(`/api/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const nextInbox = this.state.inbox.filter((i) => i.id !== itemId);
      this.patch({ inbox: nextInbox, unreadCount: nextInbox.length });
    }
    return Boolean(res.ok);
  }

  async listFiles(): Promise<ShareItem[]> {
    if (!this.config?.token) return [];
    const res = await this.apiFetch<{ ok: boolean; items: ShareItem[] }>('/api/files');
    const items = res.items ?? [];
    this.patch({ hubFiles: items });
    return items;
  }

  async deleteHubFile(itemId: string): Promise<boolean> {
    if (!this.config?.token) return false;
    const res = await this.apiFetch<{ ok: boolean }>(`/api/files/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const nextInbox = this.state.inbox.filter((i) => i.id !== itemId);
      const nextFiles = (this.state.hubFiles ?? []).filter((i) => i.id !== itemId);
      this.patch({ inbox: nextInbox, hubFiles: nextFiles, unreadCount: nextInbox.length });
      void this.refresh();
    }
    return Boolean(res.ok);
  }

  async copyToClipboard(text: string): Promise<void> {
    if (process.platform !== 'win32') return;
    this.lastClipboardHash = crypto.createHash('sha256').update(text).digest('hex');
    const b64 = Buffer.from(text, 'utf8').toString('base64');
    await execFileAsync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Set-Clipboard -Value ([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')))`,
      ],
      { timeout: 5000 },
    );
  }

  async setClipboardSync(enabled: boolean): Promise<void> {
    this.patch({ clipboardSyncEnabled: enabled });
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify({ type: 'clipboard.set_sync', enabled }));
    }
    if (enabled) {
      this.startClipboardWatcher();
    } else {
      this.stopClipboardWatcher();
    }
  }

  async pushClipboard(content?: string): Promise<boolean> {
    if (!this.config?.token) return false;
    const text = content !== undefined ? content : await this.readWindowsClipboard();
    const clean = (text ?? '').trim();
    if (!clean || clean.length > 32 * 1024) return false;
    this.lastClipboardHash = crypto.createHash('sha256').update(clean).digest('hex');
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify({ type: 'clipboard.push', content: clean, contentType: 'text' }));
    } else {
      await this.apiFetch('/api/clipboard', {
        method: 'POST',
        body: JSON.stringify({ content: clean, contentType: 'text' }),
      });
    }
    return true;
  }

  private startClipboardWatcher(): void {
    if (this.clipboardTimer || process.platform !== 'win32') return;
    this.clipboardTimer = setInterval(() => {
      void (async () => {
        if (!this.state.clipboardSyncEnabled || !this.config?.token) return;
        const text = await this.readWindowsClipboard();
        const clean = (text ?? '').trim();
        if (!clean || clean.length > 32 * 1024) return;
        const hash = crypto.createHash('sha256').update(clean).digest('hex');
        if (hash === this.lastClipboardHash) return;
        this.lastClipboardHash = hash;
        await this.pushClipboard(clean).catch(() => {});
      })();
    }, 2500);
  }

  private stopClipboardWatcher(): void {
    if (this.clipboardTimer) {
      clearInterval(this.clipboardTimer);
      this.clipboardTimer = null;
    }
  }

  private async readWindowsClipboard(): Promise<string> {
    if (process.platform !== 'win32') return '';
    try {
      const { stdout } = await execFileAsync(
        'powershell',
        ['-NoProfile', '-Command', 'Get-Clipboard -Raw'],
        { timeout: 3000 },
      );
      return stdout ?? '';
    } catch {
      return '';
    }
  }

  async openUrl(url: string): Promise<void> {
    if (process.platform !== 'win32') return;
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      throw new Error('URL inválida');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Solo se permiten enlaces http/https');
    }
    await execFileAsync('rundll32.exe', ['url.dll,FileProtocolHandler', parsed.toString()], {
      timeout: 4000,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.stopClipboardWatcher();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.closeWs();
  }

  private connectWs(): void {
    if (this.disposed || !this.config?.token || this.ws) return;
    const wsUrl = this.config.hubUrl.replace(/^http/i, 'ws') + '/ws?token=' + encodeURIComponent(this.config.token);
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.on('open', () => {
      this.patch({ hubConnected: true, lastError: null });
    });

    socket.on('message', (raw) => {
      this.handleWsMessage(String(raw));
    });

    socket.on('error', () => {
      // handled on close
    });

    socket.on('close', () => {
      this.ws = null;
      this.patch({ hubConnected: false });
      this.scheduleReconnect();
    });
  }

  private handleWsMessage(raw: string): void {
    let msg: ShareHubServerMessage;
    try {
      msg = JSON.parse(raw) as ShareHubServerMessage;
    } catch {
      return;
    }
    if (msg.type === 'welcome') {
      const syncEnabled = Boolean(msg.device.clipboardSyncEnabled);
      this.patch({
        hubConnected: true,
        selfDeviceId: msg.device.id,
        devices: msg.devices,
        clipboardSyncEnabled: syncEnabled,
        lastError: null,
      });
      if (syncEnabled) this.startClipboardWatcher();
      return;
    }
    if (msg.type === 'devices.updated') {
      this.patch({ devices: msg.devices });
      return;
    }
    if (msg.type === 'clipboard.updated') {
      this.patch({ clipboardHistory: msg.history });
      if (
        this.state.clipboardSyncEnabled &&
        msg.entry.deviceId !== this.state.selfDeviceId &&
        msg.entry.contentType === 'text'
      ) {
        // Anti-eco: copyToClipboard updates lastClipboardHash before setting OS clipboard
        void this.copyToClipboard(msg.entry.content).catch(() => {});
      }
      return;
    }
    if (msg.type === 'item.new') {
      const exists = this.state.inbox.some((i) => i.id === msg.item.id);
      if (!exists) {
        const nextInbox = [msg.item, ...this.state.inbox].slice(0, 50);
        this.patch({ inbox: nextInbox, unreadCount: nextInbox.length });
        void this.ackItem(msg.item.id, 'delivered').catch(() => {});
      }
    }
  }

  private closeWs(): void {
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.config?.token) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWs();
    }, 5000);
  }

  private async apiFetch<T>(route: string, init?: RequestInit): Promise<T> {
    if (!this.config?.token) throw new Error('Share Hub no vinculado');
    const res = await fetch(`${this.config.hubUrl}${route}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.token}`,
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(7000),
    });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Share Hub HTTP ${res.status}`);
    }
    return data;
  }

  private loadConfig(): ShareLocalConfig | null {
    try {
      if (!fs.existsSync(this.configPath)) return null;
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<ShareLocalConfig>;
      if (!raw.hubUrl || !raw.token || !raw.deviceId) return null;
      return {
        hubUrl: raw.hubUrl,
        token: raw.token,
        deviceId: raw.deviceId,
        deviceName: raw.deviceName || os.hostname(),
      };
    } catch {
      return null;
    }
  }

  private saveConfig(cfg: ShareLocalConfig): void {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(cfg, null, 2), 'utf8');
  }

  private patch(partial: Partial<ShareState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
