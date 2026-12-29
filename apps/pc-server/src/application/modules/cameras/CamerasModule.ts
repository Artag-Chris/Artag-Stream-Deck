import {
  INITIAL_CAMERAS_STATE,
  type ActionResult,
  type CameraItem,
  type CamerasActionType,
  type CamerasState,
  type CameraStreamMode,
  type ModuleDescriptor,
} from '@artag/contracts';
import type {
  DeckModulePort,
  StateChangeCallback,
} from '../../../domain/ports/out/DeckModulePort.js';
import type { CamerasPort } from '../../../domain/ports/out/CamerasPort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';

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
    ],
    available: true,
  };

  private state: CamerasState = { ...INITIAL_CAMERAS_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(
    private readonly camerasPort: CamerasPort,
    private readonly windowControl: WindowControlPort,
    enableAutoPoll = true
  ) {
    if (enableAutoPoll) {
      setTimeout(() => {
        void this.refresh();
      }, 150).unref?.();
      this.ensurePolling();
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
      const changed =
        next.lastMotionNotification?.id !== this.state.lastMotionNotification?.id ||
        next.armedCount !== this.state.armedCount ||
        next.relayConnected !== this.state.relayConnected ||
        next.cameras.length !== this.state.cameras.length ||
        next.events.length !== this.state.events.length ||
        JSON.stringify(next.cameras) !== JSON.stringify(this.state.cameras);

      this.state = next;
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
