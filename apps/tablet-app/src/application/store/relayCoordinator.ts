import type {
  ActionResult,
  CameraItem,
  CameraMotionEvent,
  CameraMotionNotification,
  CamerasState,
} from '@artag/contracts';
import { STORAGE_WOL_RELAY_KEY } from './storage';
import { buildWolRelayBaseUrl, getNativeBridge } from './urlUtils';
import type { WolNeighbor, WolRelayConfig } from './types';

export function loadWolRelayConfig(): WolRelayConfig {
  try {
    const raw = localStorage.getItem(STORAGE_WOL_RELAY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WolRelayConfig>;
      return {
        url: typeof parsed?.url === 'string' ? parsed.url : '',
        token: typeof parsed?.token === 'string' ? parsed.token : '',
      };
    }
  } catch {
    // ignore invalid localStorage data
  }
  return { url: '', token: '' };
}

export function persistWolRelayConfig(config: WolRelayConfig): void {
  localStorage.setItem(STORAGE_WOL_RELAY_KEY, JSON.stringify(config));
}

export function syncNativeRelayService(config: WolRelayConfig): void {
  const relayBase = buildWolRelayBaseUrl(config.url);
  const relayTok = config.token.trim();
  getNativeBridge()?.syncRelayBackgroundService?.(
    relayBase,
    relayTok,
    Boolean(relayBase && relayTok)
  );
}

export async function fetchDirectRelayCameras(config: WolRelayConfig): Promise<CamerasState | null> {
  const base = buildWolRelayBaseUrl(config.url);
  const token = config.token.trim();
  if (!base || !token) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(`${base}/api/cameras/state`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      cameras?: CameraItem[];
      events?: CameraMotionEvent[];
      lastMotionNotification?: CameraMotionNotification | null;
    };
    if (!data.ok || !Array.isArray(data.cameras)) return null;

    return {
      cameras: data.cameras,
      remoteNodes: [],
      events: Array.isArray(data.events) ? data.events : [],
      lastMotionNotification: data.lastMotionNotification || null,
      armedCount: data.cameras.filter((c) => c.motionArmed).length,
      relayConnected: true,
      relayUrl: base,
      updatedAt: Date.now(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function executeDirectRelayCameraAction(
  config: WolRelayConfig,
  action: string,
  payload: Record<string, unknown> | undefined,
  onSuccess: () => Promise<void>
): Promise<ActionResult | null> {
  const base = buildWolRelayBaseUrl(config.url);
  const token = config.token.trim();
  if (!base || !token) return null;

  const endpointMap: Record<
    string,
    { path: string; method: 'GET' | 'POST'; body?: unknown; msg?: string }
  > = {
    refresh: { path: '/api/cameras/state', method: 'GET' },
    upsert_camera: {
      path: '/api/cameras/upsert',
      method: 'POST',
      body: payload || {},
      msg: `Cámara "${String(payload?.name || 'Cámara')}" guardada en Proxmox 24/7`,
    },
    delete_camera: {
      path: '/api/cameras/delete',
      method: 'POST',
      body: { id: payload?.id },
      msg: 'Cámara eliminada',
    },
    set_armed: {
      path: '/api/cameras/arm',
      method: 'POST',
      body: { id: payload?.id, armed: Boolean(payload?.armed) },
      msg: payload?.armed ? 'Sensor 24/7 armado en Proxmox' : 'Sensor desarmado',
    },
    set_all_armed: {
      path: '/api/cameras/arm',
      method: 'POST',
      body: { all: true, armed: Boolean(payload?.armed) },
      msg: payload?.armed ? 'Todas las cámaras armadas 24/7' : 'Cámaras desarmadas',
    },
    clear_events: {
      path: '/api/cameras/clear-events',
      method: 'POST',
      body: {},
      msg: 'Historial de movimiento limpiado',
    },
  };

  const spec = endpointMap[action];
  if (!spec) return null;

  try {
    const res = await fetch(`${base}${spec.path}`, {
      method: spec.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(spec.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(spec.body ? { body: JSON.stringify(spec.body) } : {}),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    await onSuccess();
    return { ok: true, message: spec.msg };
  } catch {
    return { ok: false, error: 'No se pudo conectar con el servidor Proxmox 24/7' };
  }
}

export async function testWolRelay(config: WolRelayConfig): Promise<{ message: string; isError: boolean }> {
  const base = buildWolRelayBaseUrl(config.url);
  const token = config.token.trim();
  if (!base) {
    return {
      message: 'Ingresa primero la IP/URL del puente Proxmox (ej: 100.x.y.z:3031)',
      isError: true,
    };
  }
  try {
    const pingRes = await fetch(`${base}/api/ping`);
    const pingData = (await pingRes.json()) as { ok?: boolean };
    if (!pingRes.ok || !pingData.ok) {
      return {
        message: 'El servidor respondió, pero no parece ser artag-wol-relay',
        isError: true,
      };
    }
    if (!token) {
      return {
        message: 'Puente alcanzable, pero falta configurar el Token WoL',
        isError: true,
      };
    }
    const arpRes = await fetch(`${base}/api/arp`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (arpRes.status === 401) {
      return { message: 'Token WoL inválido (401 Unauthorized)', isError: true };
    }
    const arpData = (await arpRes.json()) as { ok?: boolean; neighbors?: WolNeighbor[] };
    const count = arpData.neighbors?.length ?? 0;
    return {
      message: `Puente Proxmox listo (${count} equipos vistos en red local)`,
      isError: false,
    };
  } catch {
    return {
      message: 'No se pudo conectar al puente Proxmox. Verifica Tailscale/IP.',
      isError: true,
    };
  }
}

export async function fetchRelayNeighbors(config: WolRelayConfig): Promise<WolNeighbor[]> {
  const base = buildWolRelayBaseUrl(config.url);
  const token = config.token.trim();
  if (!base || !token) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(`${base}/api/arp`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; neighbors?: WolNeighbor[] };
    return Array.isArray(data.neighbors) ? data.neighbors : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
