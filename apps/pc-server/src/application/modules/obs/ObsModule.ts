import {
  INITIAL_OBS_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type ObsState,
} from '@artag/contracts';
import type {
  DeckModulePort,
  StateChangeCallback,
} from '../../../domain/ports/out/DeckModulePort.js';
import type { ObsPort } from '../../../domain/ports/out/ObsPort.js';

export class ObsModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'obs',
    name: 'OBS Studio',
    subtitle: 'Escenas, stream, audio y transiciones',
    icon: 'obs',
    accentColor: '#7c3aed',
    category: 'streaming',
    capabilities: [
      'scenes',
      'stream',
      'record',
      'virtual_cam',
      'transitions',
      'audio_mixer',
      'launch',
    ],
    available: true,
  };

  private state: ObsState = { ...INITIAL_OBS_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly unsubscribeAdapter: () => void;

  constructor(private readonly obs: ObsPort) {
    this.state = obs.getSnapshot();
    this.unsubscribeAdapter = obs.subscribe((next) => {
      this.state = next;
      this.emit();
    });
    this.obs.start();
  }

  async onOpen(): Promise<ActionResult> {
    this.state = await this.obs.refresh();
    this.emit();
    return {
      ok: true,
      message: this.state.connected
        ? 'Conectado a OBS Studio'
        : this.state.wsEnabled
          ? 'Esperando a OBS Studio...'
          : 'Activa WebSocket en OBS (Herramientas)',
    };
  }

  async executeAction(
    action: string,
    payload?: Record<string, unknown>,
  ): Promise<ActionResult> {
    try {
      switch (action) {
        case 'refresh': {
          this.state = await this.obs.refresh();
          this.emit();
          return { ok: true };
        }
        case 'launch': {
          await this.obs.launchObs();
          return { ok: true, message: 'Abriendo OBS Studio...' };
        }
        case 'set_scene': {
          const sceneName = String(payload?.sceneName ?? '').trim();
          if (!sceneName) return { ok: false, error: 'Escena no especificada' };
          await this.obs.setCurrentScene(sceneName);
          return { ok: true, message: `Escena: ${sceneName}` };
        }
        case 'toggle_stream': {
          const active = await this.obs.toggleStream();
          return { ok: true, message: active ? 'Iniciando stream' : 'Deteniendo stream' };
        }
        case 'toggle_record': {
          const active = await this.obs.toggleRecord();
          return { ok: true, message: active ? 'Grabación iniciada' : 'Grabación detenida' };
        }
        case 'toggle_pause_record': {
          const paused = await this.obs.togglePauseRecord();
          return { ok: true, message: paused ? 'Grabación en pausa' : 'Grabación reanudada' };
        }
        case 'toggle_virtual_cam': {
          const active = await this.obs.toggleVirtualCam();
          return {
            ok: true,
            message: active ? 'Cámara virtual activada' : 'Cámara virtual desactivada',
          };
        }
        case 'set_transition': {
          const transitionName = String(payload?.transitionName ?? '').trim();
          if (!transitionName) return { ok: false, error: 'Transición no especificada' };
          await this.obs.setTransition(transitionName);
          return { ok: true, message: `Transición: ${transitionName}` };
        }
        case 'set_transition_duration': {
          const durationMs = Math.max(0, Math.min(20000, Number(payload?.durationMs ?? 300)));
          await this.obs.setTransitionDuration(durationMs);
          return { ok: true, message: `Duración: ${durationMs} ms` };
        }
        case 'set_input_mute': {
          const inputName = String(payload?.inputName ?? '').trim();
          if (!inputName) return { ok: false, error: 'Fuente de audio no especificada' };
          const muted = Boolean(payload?.muted);
          await this.obs.setInputMute(inputName, muted);
          return { ok: true };
        }
        case 'set_input_volume': {
          const inputName = String(payload?.inputName ?? '').trim();
          if (!inputName) return { ok: false, error: 'Fuente de audio no especificada' };
          const volumeMul = Math.max(0, Math.min(1, Number(payload?.volumeMul ?? 1)));
          await this.obs.setInputVolume(inputName, volumeMul);
          return { ok: true };
        }
        default:
          return { ok: false, error: `Acción desconocida en OBS: ${action}` };
      }
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  getState(): ObsState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.unsubscribeAdapter();
    this.obs.dispose();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
