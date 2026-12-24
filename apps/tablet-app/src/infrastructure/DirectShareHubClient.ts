import {
  INITIAL_SHARE_STATE,
  type ClipboardEntry,
  type ShareDevice,
  type ShareHubServerMessage,
  type ShareItem,
  type SharePairResponse,
  type ShareState,
  type ShareStorageStats,
} from '@artag/contracts';

const STORAGE_KEY = 'artag_direct_share_hub_v1';
const DEFAULT_HUB_URL = 'http://100.83.150.114:3032';

export interface DirectShareConfig {
  hubUrl: string;
  token: string;
  deviceId: string;
  deviceName: string;
}

type DirectListener = (state: ShareState) => void;

export function guessAndroidDeviceName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/A10-31P|Tablet/i.test(ua)) return 'Tablet Acer';
  if (/Redmi|2312|Note\s*13/i.test(ua)) return 'Celular Redmi';
  if (/Android/i.test(ua)) {
    const m = /Android[^;]*;\s*([^;)]+)/i.exec(ua);
    if (m?.[1]) return m[1].trim().slice(0, 32);
    return 'Android';
  }
  return 'Navegador';
}

export class DirectShareHubClient {
  private config: DirectShareConfig | null = null;
  private state: ShareState = { ...INITIAL_SHARE_STATE, hubUrl: DEFAULT_HUB_URL };
  private readonly listeners = new Set<DirectListener>();
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor() {
    this.config = this.loadConfig();
    if (this.config) {
      this.state = {
        ...this.state,
        hubUrl: this.config.hubUrl,
        selfDeviceId: this.config.deviceId,
      };
    }
  }

  isPaired(): boolean {
    return Boolean(this.config?.token && this.config?.deviceId);
  }

  getConfig(): DirectShareConfig | null {
    return this.config ? { ...this.config } : null;
  }

  getState(): ShareState {
    return this.state;
  }

  subscribe(listener: DirectListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.disposed || !this.config?.token) return;
    this.connectWs();
    void this.refresh();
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
    const deviceName = (name?.trim() || guessAndroidDeviceName()).slice(0, 80);

    try {
      const res = await fetch(`${cleanUrl}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleanCode,
          name: deviceName,
          kind: 'android',
          os: 'Android',
        }),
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
      return { ok: false, error: (err as Error).message || 'No se pudo conectar al Share Hub' };
    }
  }

  unpair(): void {
    this.config = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    this.closeWs();
    this.state = { ...INITIAL_SHARE_STATE, hubUrl: DEFAULT_HUB_URL };
    this.emit();
  }

  async refresh(): Promise<ShareState> {
    if (!this.config?.token) {
      this.patch({ hubConnected: false, lastError: null });
      return this.state;
    }

    try {
      const [devRes, inboxRes, filesRes, storageRes, clipRes] = await Promise.all([
        this.apiFetch<{ ok: boolean; devices: ShareDevice[] }>('/api/devices'),
        this.apiFetch<{ ok: boolean; items: ShareItem[] }>('/api/inbox'),
        this.apiFetch<{ ok: boolean; items: ShareItem[] }>('/api/files').catch(() => null),
        this.apiFetch<{ ok: boolean; stats: ShareStorageStats }>('/api/storage/stats').catch(() => null),
        this.apiFetch<{ ok: boolean; history: ClipboardEntry[] }>('/api/clipboard').catch(() => null),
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
      const msg = (err as Error).message || 'Error al conectar con Share Hub';
      if (msg.includes('401')) {
        this.patch({ hubConnected: false, lastError: 'Token revocado o expirado. Re-vincula este dispositivo.' });
      } else {
        this.patch({ lastError: msg });
      }
    }
    return this.state;
  }

  async sendText(input: {
    targetDeviceIds?: string[];
    title?: string;
    textContent: string;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.apiFetch<{ ok: boolean; item: ShareItem }>('/api/items', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      await this.refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async deleteItem(itemId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.apiFetch<{ ok: boolean }>(`/api/items/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
      });
      this.patch({
        inbox: this.state.inbox.filter((i) => i.id !== itemId),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async deleteHubFile(itemId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.apiFetch<{ ok: boolean }>(`/api/files/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
      });
      this.patch({
        inbox: this.state.inbox.filter((i) => i.id !== itemId),
        hubFiles: (this.state.hubFiles ?? []).filter((i) => i.id !== itemId),
      });
      void this.refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async getDownloadUrl(
    itemId: string,
  ): Promise<{ downloadUrl?: string; fileName?: string; error?: string }> {
    try {
      const res = await this.apiFetch<{
        ok: boolean;
        downloadUrl: string;
        item?: ShareItem;
      }>(`/api/files/${encodeURIComponent(itemId)}/download`);
      return { downloadUrl: res.downloadUrl, fileName: res.item?.fileName };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  async pushClipboard(content: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await this.apiFetch<{ ok: boolean; history: ClipboardEntry[] }>(
        '/api/clipboard',
        {
          method: 'POST',
          body: JSON.stringify({ content, contentType: 'text' }),
        },
      );
      this.patch({ clipboardHistory: res.history ?? this.state.clipboardHistory });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  setClipboardSync(enabled: boolean): void {
    this.patch({ clipboardSyncEnabled: enabled });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'clipboard.set_sync', enabled }));
    }
  }

  async uploadFile(
    file: File,
    targetDeviceIds: string[],
    onProgress: (pct: number, label: string) => void,
  ): Promise<{ ok: boolean; message?: string; error?: string }> {
    if (!this.config?.token) {
      return { ok: false, error: 'Este dispositivo no está vinculado al Share Hub' };
    }

    try {
      onProgress(0, `Preparando ${file.name}...`);
      const init = await this.apiFetch<{
        ok: boolean;
        item: ShareItem;
        uploadUrl: string;
      }>('/api/files/init', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || 'application/octet-stream',
          targetDeviceIds,
        }),
      });

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', init.uploadUrl, true);
        xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
            onProgress(pct, `Subiendo ${file.name}...`);
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error(`Error S3 HTTP ${xhr.status}`));
        };
        xhr.onerror = () => reject(new Error('Error de red al subir a RustFS'));
        xhr.send(file);
      });

      await this.apiFetch<{ ok: boolean }>(`/api/files/${encodeURIComponent(init.item.id)}/complete`, {
        method: 'POST',
      });

      await this.refresh();
      return { ok: true, message: `Enviado: ${file.name}` };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  dispose(): void {
    this.disposed = true;
    this.closeWs();
  }

  private connectWs(): void {
    if (this.disposed || !this.config?.token) return;
    if (this.ws) return;

    const wsBase = this.config.hubUrl
      .replace(/^https:\/\//i, 'wss://')
      .replace(/^http:\/\//i, 'ws://');
    const url = `${wsBase}/ws?token=${encodeURIComponent(this.config.token)}`;

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;

    ws.onopen = () => {
      this.patch({ hubConnected: true, lastError: null });
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ShareHubServerMessage;
        this.handleWsMessage(msg);
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.patch({ hubConnected: false });
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose will handle cleanup and reconnect
    };
  }

  private handleWsMessage(msg: ShareHubServerMessage): void {
    if (msg.type === 'welcome') {
      this.patch({
        hubConnected: true,
        selfDeviceId: msg.device.id,
        devices: msg.devices,
        clipboardSyncEnabled: Boolean(msg.device.clipboardSyncEnabled),
      });
      return;
    }
    if (msg.type === 'devices.updated') {
      this.patch({ devices: msg.devices });
      return;
    }
    if (msg.type === 'item.new') {
      const exists = this.state.inbox.some((i) => i.id === msg.item.id);
      const nextInbox = exists ? this.state.inbox : [msg.item, ...this.state.inbox].slice(0, 100);
      let nextFiles = this.state.hubFiles ?? [];
      if (msg.item.kind === 'file' && !nextFiles.some((i) => i.id === msg.item.id)) {
        nextFiles = [msg.item, ...nextFiles].slice(0, 100);
      }
      if (!exists || msg.item.kind === 'file') {
        this.patch({ inbox: nextInbox, hubFiles: nextFiles, unreadCount: nextInbox.length });
      }
      return;
    }
    if (msg.type === 'clipboard.updated') {
      this.patch({ clipboardHistory: msg.history });
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.config?.token || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWs();
    }, 3500);
  }

  private closeWs(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private async apiFetch<T>(pathname: string, init?: RequestInit): Promise<T> {
    if (!this.config?.token) {
      throw new Error('No vinculado al Share Hub');
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.token}`,
      ...((init?.headers as Record<string, string> | undefined) || {}),
    };
    if (init?.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${this.config.hubUrl}${pathname}`, {
      ...init,
      headers,
    });
    const text = await res.text();
    let json: unknown = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      // non-json
    }
    if (!res.ok) {
      const errMsg = (json as { error?: string })?.error || `HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    return json as T;
  }

  private patch(partial: Partial<ShareState>): void {
    this.state = { ...this.state, ...partial };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private loadConfig(): DirectShareConfig | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<DirectShareConfig>;
      if (parsed.hubUrl && parsed.token && parsed.deviceId) {
        return {
          hubUrl: parsed.hubUrl.replace(/\/+$/, ''),
          token: parsed.token,
          deviceId: parsed.deviceId,
          deviceName: parsed.deviceName || guessAndroidDeviceName(),
        };
      }
    } catch {
      // ignore invalid JSON
    }
    return null;
  }

  private saveConfig(cfg: DirectShareConfig): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      // ignore quota errors
    }
  }
}
