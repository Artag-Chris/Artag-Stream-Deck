import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type {
  CameraItem,
  CameraMotionEvent,
  CameraMotionNotification,
  CamerasState,
} from '@artag/contracts';
import type {
  CamerasPort,
  UpsertCameraInput,
} from '../../../../domain/ports/out/CamerasPort.js';
import { validateExternalHttpUrl } from '../../../utils/urlSecurity.js';
import { writeSecretJsonAtomic } from '../../../utils/secureFile.js';

interface PersistedCamerasStore {
  cameras: CameraItem[];
  events: CameraMotionEvent[];
  lastMotionNotification: CameraMotionNotification | null;
  relayUrl: string;
  relayToken: string;
}

function normalizeRelayBaseUrl(rawUrl: string): string {
  let clean = rawUrl.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/^((\d{1,3}\.){3}\d{1,3}|localhost)$/i.test(clean)) {
    clean = `${clean}:3031`;
  }
  if (/^https?:\/\//i.test(clean)) return clean;
  const isIpOrPort =
    /^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?$/i.test(clean) || /:\d+$/.test(clean);
  return `${isIpOrPort ? 'http' : 'https'}://${clean}`;
}

function normalizeLocalCamera(
  input: UpsertCameraInput,
  existing?: CameraItem
): CameraItem {
  const id = (input.id || existing?.id || `cam_${crypto.randomBytes(4).toString('hex')}`).replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
  const name = (input.name || existing?.name || 'Cámara').trim().slice(0, 60) || 'Cámara';
  let url = (input.url || existing?.url || '').trim();
  let streamName = (input.streamName || existing?.streamName || '').trim();
  let rawStreamName = (input.rawStreamName || existing?.rawStreamName || '').trim();

  try {
    if (/^https?:\/\//i.test(url)) {
      const parsed = new URL(url);
      const srcParam = parsed.searchParams.get('src');
      if (srcParam && !streamName) {
        streamName = srcParam;
      }
      if (parsed.pathname.endsWith('/stream.html') || parsed.pathname.startsWith('/api/')) {
        url = `${parsed.protocol}//${parsed.host}`;
      } else {
        url = url.replace(/\/+$/, '');
      }
    }
  } catch {
    // Keep user URL as-is
  }

  if (!streamName) streamName = 'camara_usb';
  if (!rawStreamName) {
    rawStreamName = streamName === 'camara_usb' ? 'camara_raw' : streamName;
  }

  const sensitivity = Math.max(
    10,
    Math.min(95, Number(input.sensitivity ?? existing?.sensitivity ?? 60) || 60)
  );
  const cooldownSec = Math.max(
    5,
    Math.min(600, Number(input.cooldownSec ?? existing?.cooldownSec ?? 25) || 25)
  );
  const motionArmed =
    typeof input.motionArmed === 'boolean'
      ? input.motionArmed
      : Boolean(existing?.motionArmed ?? false);
  const preferredMode =
    input.preferredMode === 'mjpeg'
      ? 'mjpeg'
      : existing?.preferredMode === 'mjpeg'
        ? 'mjpeg'
        : 'webrtc';

  return {
    id,
    name,
    url,
    streamName,
    rawStreamName,
    preferredMode,
    motionArmed,
    sensitivity,
    cooldownSec,
    lastMotionAt: existing?.lastMotionAt || 0,
    status: existing?.status || (motionArmed ? 'watching' : 'idle'),
  };
}

export class LocalCamerasAdapter implements CamerasPort {
  private readonly storePath: string;
  private store: PersistedCamerasStore;
  private relayConnected = false;

  constructor(customStorePath?: string) {
    const baseDir =
      process.env.APPDATA ||
      path.join(os.homedir(), 'AppData', 'Roaming');
    const dir = customStorePath
      ? path.dirname(customStorePath)
      : path.join(baseDir, 'ArtagStreamDeck');
    fs.mkdirSync(dir, { recursive: true });
    this.storePath = customStorePath || path.join(dir, 'cameras.json');
    this.store = this.loadStore();
  }

  private loadStore(): PersistedCamerasStore {
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as Partial<PersistedCamerasStore>;
        return {
          cameras: Array.isArray(parsed.cameras) ? parsed.cameras : [],
          events: Array.isArray(parsed.events) ? parsed.events.slice(0, 25) : [],
          lastMotionNotification: parsed.lastMotionNotification || null,
          relayUrl: typeof parsed.relayUrl === 'string' ? parsed.relayUrl : '',
          relayToken: typeof parsed.relayToken === 'string' ? parsed.relayToken : '',
        };
      }
    } catch {
      // Fall back to empty store
    }
    return {
      cameras: [],
      events: [],
      lastMotionNotification: null,
      relayUrl: '',
      relayToken: '',
    };
  }

  private saveStore(): void {
    try {
      writeSecretJsonAtomic(this.storePath, this.store);
    } catch {
      // Ignore write failures
    }
  }

  private async relayFetch<T>(
    endpoint: string,
    method: 'GET' | 'POST' = 'GET',
    body?: Record<string, unknown>
  ): Promise<T | null> {
    const base = normalizeRelayBaseUrl(this.store.relayUrl);
    const token = this.store.relayToken.trim();
    if (!base || !token) return null;
    const validBase = validateExternalHttpUrl(base);
    if (!validBase) return null;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch(`${validBase.origin}${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async configureRelay(url: string, token: string): Promise<boolean> {
    const cleanUrl = url.trim();
    const cleanToken = token.trim();
    if (!cleanUrl && !cleanToken) {
      this.store.relayUrl = '';
      this.store.relayToken = '';
      this.relayConnected = false;
      this.saveStore();
      return false;
    }
    if (cleanUrl) this.store.relayUrl = cleanUrl;
    if (cleanToken) this.store.relayToken = cleanToken;
    this.saveStore();

    // Push any local-only cameras up to Proxmox if Proxmox is currently empty
    const remote = await this.relayFetch<{
      ok?: boolean;
      cameras?: CameraItem[];
    }>('/api/cameras/state');
    if (remote?.ok) {
      this.relayConnected = true;
      if ((!remote.cameras || remote.cameras.length === 0) && this.store.cameras.length > 0) {
        for (const cam of this.store.cameras) {
          await this.relayFetch('/api/cameras/upsert', 'POST', cam as unknown as Record<string, unknown>);
        }
      }
      return true;
    }
    this.relayConnected = false;
    return false;
  }

  async getSnapshot(): Promise<CamerasState> {
    const remote = await this.relayFetch<{
      ok?: boolean;
      cameras?: CameraItem[];
      events?: CameraMotionEvent[];
      lastMotionNotification?: CameraMotionNotification | null;
    }>('/api/cameras/state');

    if (remote?.ok && Array.isArray(remote.cameras)) {
      this.relayConnected = true;
      this.store.cameras = remote.cameras;
      this.store.events = Array.isArray(remote.events) ? remote.events : [];
      this.store.lastMotionNotification = remote.lastMotionNotification || null;
      this.saveStore();
    } else {
      this.relayConnected = false;
    }

    return {
      cameras: [...this.store.cameras],
      remoteNodes: [],
      events: [...this.store.events],
      lastMotionNotification: this.store.lastMotionNotification,
      armedCount: this.store.cameras.filter((c) => c.motionArmed).length,
      relayConnected: this.relayConnected,
      relayUrl: normalizeRelayBaseUrl(this.store.relayUrl),
      updatedAt: Date.now(),
    };
  }

  async upsertCamera(input: UpsertCameraInput): Promise<CameraItem> {
    const idx = input.id ? this.store.cameras.findIndex((c) => c.id === input.id) : -1;
    const existing = idx >= 0 ? this.store.cameras[idx] : undefined;
    const localCam = normalizeLocalCamera(input, existing);

    const remote = await this.relayFetch<{ ok?: boolean; camera?: CameraItem }>(
      '/api/cameras/upsert',
      'POST',
      localCam as unknown as Record<string, unknown>
    );
    const finalCam = remote?.ok && remote.camera ? remote.camera : localCam;

    if (idx >= 0) {
      this.store.cameras[idx] = finalCam;
    } else {
      this.store.cameras.push(finalCam);
    }
    this.saveStore();
    return finalCam;
  }

  async deleteCamera(id: string): Promise<void> {
    await this.relayFetch('/api/cameras/delete', 'POST', { id });
    this.store.cameras = this.store.cameras.filter((c) => c.id !== id);
    this.saveStore();
  }

  async setArmed(id: string, armed: boolean): Promise<void> {
    await this.relayFetch('/api/cameras/arm', 'POST', { id, armed });
    this.store.cameras = this.store.cameras.map((c) =>
      c.id === id ? { ...c, motionArmed: armed, status: armed ? 'watching' : 'idle' } : c
    );
    this.saveStore();
  }

  async setAllArmed(armed: boolean): Promise<void> {
    await this.relayFetch('/api/cameras/arm', 'POST', { all: true, armed });
    this.store.cameras = this.store.cameras.map((c) => ({
      ...c,
      motionArmed: armed,
      status: armed ? 'watching' : 'idle',
    }));
    this.saveStore();
  }

  async clearEvents(): Promise<void> {
    await this.relayFetch('/api/cameras/clear-events', 'POST', {});
    this.store.events = [];
    this.store.lastMotionNotification = null;
    this.saveStore();
  }

  dispose(): void {
    // Nothing persistent to tear down
  }
}
