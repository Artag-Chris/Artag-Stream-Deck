import {
  INITIAL_CAMERAS_STATE,
  type ActionResult,
  type CameraItem,
  type CamerasActionType,
  type CamerasState,
  type CameraStreamMode,
  type ModuleDescriptor,
  type RemoteCameraEngine,
  type RemoteCameraFacing,
  type RemoteCameraNode,
  type RemoteCameraResolution,
} from '@artag/contracts';
import type {
  DeckModulePort,
  StateChangeCallback,
} from '../../../domain/ports/out/DeckModulePort.js';
import type { CamerasPort } from '../../../domain/ports/out/CamerasPort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type { RemoteCameraNodesStorePort } from '../../../infrastructure/adapters/out/cameras/LocalRemoteCameraNodesStore.js';

const VALID_REMOTE_RES = new Set<RemoteCameraResolution>(['480p', '720p', '1080p', '4k']);
const VALID_REMOTE_FACING = new Set<RemoteCameraFacing>(['environment', 'user']);
const VALID_REMOTE_ENGINE = new Set<RemoteCameraEngine>(['jpeg', 'h264']);

function sanitizeNodeId(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function buildCameraViewerUrl(cam: CameraItem, modeOverride?: CameraStreamMode): string {
  const raw = cam.url.trim();
  if (!raw) return '';
  if (/\/stream\.html/i.test(raw) || /\.(mjpg|mjpeg|mp4|m3u8)(\?|$)/i.test(raw)) {
    return raw;
  }
  const base = raw.replace(/\/+$/, '');
  const mode = modeOverride || cam.preferredMode || 'webrtc';
  const src = mode === 'mjpeg' ? cam.rawStreamName || cam.streamName : cam.streamName;
  return `${base}/stream.html?src=${encodeURIComponent(src || 'camara_usb')}&mode=${mode}`;
}

export class CamerasModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'cameras',
    name: 'Cámaras & Sensor',
    subtitle: 'Cámaras IP/Proxmox en vivo y alertas de movimiento',
    icon: 'camera',
    accentColor: '#10b981',
    category: 'streaming',
    capabilities: [
      'refresh',
      'upsert_camera',
      'delete_camera',
      'set_armed',
      'set_all_armed',
      'clear_events',
      'open_in_pc_browser',
      'configure_relay',
      'register_remote_node',
      'set_remote_node',
      'rename_remote_node',
      'delete_remote_node',
      'report_remote_node_telemetry',
    ],
    available: true,
  };

  private state: CamerasState = { ...INITIAL_CAMERAS_STATE };
  private readonly remoteNodes = new Map<string, RemoteCameraNode>();
  private readonly listeners = new Set<StateChangeCallback>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(
    private readonly camerasPort: CamerasPort,
    private readonly windowControl: WindowControlPort,
    enableAutoPoll = true,
    private readonly remoteNodesStore?: RemoteCameraNodesStorePort
  ) {
    if (this.remoteNodesStore) {
      for (const node of this.remoteNodesStore.load()) {
        this.remoteNodes.set(node.id, {
          ...node,
          engine: node.engine === 'h264' ? 'h264' : 'jpeg',
          torch: Boolean(node.torch),
          online: false,
          streaming: false,
        });
      }
      this.state = { ...this.state, remoteNodes: this.listRemoteNodes() };
    }
    if (enableAutoPoll) {
      setTimeout(() => {
        void this.refresh();
      }, 150).unref?.();
      this.ensurePolling();
    }
  }

  private listRemoteNodes(): RemoteCameraNode[] {
    const now = Date.now();
    return Array.from(this.remoteNodes.values()).map((n) => ({
      ...n,
      online: n.lastSeenAt > 0 && now - n.lastSeenAt < 45_000,
    }));
  }

  private emitRemoteNodes(): void {
    const nodes = this.listRemoteNodes();
    this.remoteNodesStore?.save(nodes);
    this.state = {
      ...this.state,
      remoteNodes: nodes,
      updatedAt: Date.now(),
    };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  async onOpen(): Promise<ActionResult> {
    await this.refresh();
    return { ok: true, message: 'Cámaras listas' };
  }

  async executeAction(
    action: string,
    payload?: Record<string, unknown>
  ): Promise<ActionResult> {
    const typed = action as CamerasActionType;
    try {
      switch (typed) {
        case 'refresh': {
          await this.refresh();
          return { ok: true };
        }
        case 'upsert_camera': {
          const name = String(payload?.name ?? '').trim();
          const url = String(payload?.url ?? '').trim();
          if (!url) {
            return { ok: false, error: 'Debes ingresar la URL de la cámara' };
          }
          const cam = await this.camerasPort.upsertCamera({
            id: payload?.id ? String(payload.id) : undefined,
            name: name || 'Cámara',
            url,
            streamName: payload?.streamName ? String(payload.streamName) : undefined,
            rawStreamName: payload?.rawStreamName ? String(payload.rawStreamName) : undefined,
            preferredMode: payload?.preferredMode === 'mjpeg' ? 'mjpeg' : 'webrtc',
            motionArmed:
              typeof payload?.motionArmed === 'boolean' ? payload.motionArmed : undefined,
            sensitivity:
              payload?.sensitivity !== undefined ? Number(payload.sensitivity) : undefined,
            cooldownSec:
              payload?.cooldownSec !== undefined ? Number(payload.cooldownSec) : undefined,
          });
          await this.refresh();
          return { ok: true, message: `Cámara "${cam.name}" guardada`, data: cam };
        }
        case 'delete_camera': {
          const id = String(payload?.id ?? '').trim();
          if (!id) return { ok: false, error: 'ID de cámara requerido' };
          await this.camerasPort.deleteCamera(id);
          await this.refresh();
          return { ok: true, message: 'Cámara eliminada' };
        }
        case 'set_armed': {
          const id = String(payload?.id ?? '').trim();
          if (!id) return { ok: false, error: 'ID de cámara requerido' };
          const armed = Boolean(payload?.armed);
          await this.camerasPort.setArmed(id, armed);
          await this.refresh();
          return {
            ok: true,
            message: armed ? '🛡️ Sensor de movimiento armado' : 'Sensor desarmado',
          };
        }
        case 'set_all_armed': {
          const armed = Boolean(payload?.armed);
          await this.camerasPort.setAllArmed(armed);
          await this.refresh();
          return {
            ok: true,
            message: armed
              ? '🛡️ Todas las cámaras armadas'
              : 'Todas las cámaras desarmadas',
          };
        }
        case 'clear_events': {
          await this.camerasPort.clearEvents();
          await this.refresh();
          return { ok: true, message: 'Historial de movimiento limpiado' };
        }
        case 'open_in_pc_browser': {
          const id = String(payload?.id ?? '').trim();
          const cam =
            this.state.cameras.find((c) => c.id === id) || this.state.cameras[0];
          if (!cam) {
            return { ok: false, error: 'No hay cámaras configuradas para abrir' };
          }
          const viewerUrl = buildCameraViewerUrl(cam);
          await this.windowControl.openUrl(viewerUrl);
          return { ok: true, message: `Abriendo "${cam.name}" en el PC` };
        }
        case 'configure_relay': {
          const url = String(payload?.url ?? '').trim();
          const token = String(payload?.token ?? '').trim();
          const ok = await this.camerasPort.configureRelay(url, token);
          await this.refresh();
          return {
            ok: true,
            data: { relayConnected: ok },
            message: ok
              ? 'Puente de cámaras Proxmox sincronizado'
              : 'Configuración local actualizada',
          };
        }
        case 'register_remote_node': {
          const id = sanitizeNodeId(payload?.id);
          if (!id) return { ok: false, error: 'ID de cámara remota requerido' };
          const rawName = String(payload?.name ?? '').trim().slice(0, 64);
          const existing = this.remoteNodes.get(id);
          const node: RemoteCameraNode = existing
            ? {
                ...existing,
                name: existing.name || rawName || `Cámara ${id}`,
                online: true,
                lastSeenAt: Date.now(),
              }
            : {
                id,
                name: rawName || `Cámara ${id}`,
                enabled: false,
                resolution: '720p',
                facing: 'environment',
                fps: 24,
                quality: 66,
                engine: 'jpeg',
                torch: false,
                online: true,
                streaming: false,
                temperatureC: null,
                batteryPercent: null,
                lastSeenAt: Date.now(),
                warning: '',
              };
          this.remoteNodes.set(id, node);
          this.emitRemoteNodes();
          return { ok: true, data: node };
        }
        case 'set_remote_node': {
          const id = sanitizeNodeId(payload?.id);
          const existing = this.remoteNodes.get(id);
          if (!existing) return { ok: false, error: 'Cámara remota no encontrada' };
          const next: RemoteCameraNode = {
            ...existing,
            enabled: typeof payload?.enabled === 'boolean' ? payload.enabled : existing.enabled,
            resolution: VALID_REMOTE_RES.has(payload?.resolution as RemoteCameraResolution)
              ? (payload!.resolution as RemoteCameraResolution)
              : existing.resolution,
            facing: VALID_REMOTE_FACING.has(payload?.facing as RemoteCameraFacing)
              ? (payload!.facing as RemoteCameraFacing)
              : existing.facing,
            fps: clampNum(payload?.fps, 10, 30, existing.fps),
            quality: clampNum(payload?.quality, 40, 92, existing.quality),
            engine: VALID_REMOTE_ENGINE.has(payload?.engine as RemoteCameraEngine)
              ? (payload!.engine as RemoteCameraEngine)
              : existing.engine || 'jpeg',
            torch: typeof payload?.torch === 'boolean' ? payload.torch : Boolean(existing.torch),
            warning: payload?.enabled ? '' : existing.warning,
          };
          this.remoteNodes.set(id, next);
          this.emitRemoteNodes();
          return {
            ok: true,
            message: next.enabled
              ? `Cámara "${next.name}" encendida (${next.resolution} • ${next.fps} fps)`
              : `Cámara "${next.name}" apagada`,
            data: next,
          };
        }
        case 'rename_remote_node': {
          const id = sanitizeNodeId(payload?.id);
          const name = String(payload?.name ?? '').trim().slice(0, 64);
          const existing = this.remoteNodes.get(id);
          if (!existing || !name) return { ok: false, error: 'ID y nombre requeridos' };
          this.remoteNodes.set(id, { ...existing, name });
          this.emitRemoteNodes();
          return { ok: true, message: `Cámara renombrada a "${name}"` };
        }
        case 'delete_remote_node': {
          const id = sanitizeNodeId(payload?.id);
          if (!this.remoteNodes.has(id)) return { ok: false, error: 'Cámara remota no encontrada' };
          this.remoteNodes.delete(id);
          this.emitRemoteNodes();
          return { ok: true, message: 'Cámara remota eliminada' };
        }
        case 'report_remote_node_telemetry': {
          const id = sanitizeNodeId(payload?.id);
          const existing = this.remoteNodes.get(id);
          if (!existing) return { ok: false, error: 'Cámara remota no encontrada' };
          const temp =
            typeof payload?.temperatureC === 'number' && Number.isFinite(payload.temperatureC)
              ? Math.round(payload.temperatureC * 10) / 10
              : existing.temperatureC;
          const battery =
            typeof payload?.batteryPercent === 'number' && Number.isFinite(payload.batteryPercent)
              ? Math.max(0, Math.min(100, Math.round(payload.batteryPercent)))
              : existing.batteryPercent;
          const streaming =
            typeof payload?.streaming === 'boolean' ? payload.streaming : existing.streaming;
          let enabled = existing.enabled;
          let warning = existing.warning;
          if (temp !== null && temp >= 44 && enabled) {
            enabled = false;
            warning = `Apagada automáticamente por temperatura (${temp}°C)`;
          } else if (temp !== null && temp < 42 && warning.includes('temperatura')) {
            warning = '';
          }
          this.remoteNodes.set(id, {
            ...existing,
            enabled,
            streaming: enabled ? streaming : false,
            temperatureC: temp,
            batteryPercent: battery,
            lastSeenAt: Date.now(),
            online: true,
            warning,
          });
          this.emitRemoteNodes();
          return { ok: true };
        }
        default:
          return { ok: false, error: `Acción desconocida: ${action}` };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error en módulo de cámaras';
      return { ok: false, error: msg };
    }
  }

  getState(): CamerasState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.camerasPort.dispose();
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.refresh();
    }, 4000);
  }

  async refresh(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const next = await this.camerasPort.getSnapshot();
      const merged: CamerasState = {
        ...next,
        remoteNodes: this.listRemoteNodes(),
      };
      const changed =
        merged.lastMotionNotification?.id !== this.state.lastMotionNotification?.id ||
        merged.armedCount !== this.state.armedCount ||
        merged.relayConnected !== this.state.relayConnected ||
        merged.cameras.length !== this.state.cameras.length ||
        merged.events.length !== this.state.events.length ||
        JSON.stringify(merged.cameras) !== JSON.stringify(this.state.cameras) ||
        JSON.stringify(merged.remoteNodes) !== JSON.stringify(this.state.remoteNodes);

      this.state = merged;
      if (changed) {
        for (const listener of this.listeners) {
          listener(this.state);
        }
      }
    } catch {
      // Keep last known state on transient failure
    } finally {
      this.polling = false;
    }
  }
}
