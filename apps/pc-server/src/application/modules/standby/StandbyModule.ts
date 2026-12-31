import {
  INITIAL_STANDBY_CONFIG,
  INITIAL_STANDBY_STATE,
  STANDBY_AMBIENT_PRESETS,
  type ActionResult,
  type ModuleDescriptor,
  type StandbyActionType,
  type StandbyAmbientEffect,
  type StandbyAmbientPreset,
  type StandbyCameraFacing,
  type StandbyCameraResolution,
  type StandbyClockStyle,
  type StandbyConfig,
  type StandbyMode,
  type StandbyState,
  type StandbyTelemetry,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { StandbyConfigPort } from '../../../domain/ports/out/StandbyConfigPort.js';

const VALID_MODES = new Set<StandbyMode>(['clock', 'wallpaper', 'ambient']);
const VALID_CLOCKS = new Set<StandbyClockStyle>(['minimal', 'flip', 'analog']);
const VALID_PRESETS = new Set<StandbyAmbientPreset>(['warm', 'cyber', 'night_red', 'rainbow', 'custom']);
const VALID_EFFECTS = new Set<StandbyAmbientEffect>(['solid', 'breathe', 'cycle']);
const VALID_CAM_RES = new Set<StandbyCameraResolution>(['480p', '720p', '1080p', '4k']);
const VALID_CAM_FACING = new Set<StandbyCameraFacing>(['environment', 'user']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function sanitizeWallpaperUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
    return trimmed;
  } catch {
    return fallback;
  }
}

export class StandbyModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'standby',
    name: 'Reloj & Luz RGB',
    subtitle: 'Modo StandBy, wallpapers y luz ambiental',
    icon: 'standby',
    accentColor: '#f59e0b',
    category: 'system',
    capabilities: [
      'refresh',
      'update_config',
      'set_mode',
      'set_ambient',
      'set_camera',
      'trigger_alert_pulse',
      'clear_alert_pulse',
      'report_telemetry',
      'wake',
    ],
    available: true,
  };

  private state: StandbyState;
  private readonly listeners = new Set<StateChangeCallback>();

  constructor(private readonly configStore: StandbyConfigPort) {
    const saved = configStore.load();
    this.state = {
      ...INITIAL_STANDBY_STATE,
      config: { ...INITIAL_STANDBY_CONFIG, ...saved },
      updatedAt: Date.now(),
    };
  }

  getState(): StandbyState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patchState(partial: Partial<StandbyState>): void {
    this.state = { ...this.state, ...partial, updatedAt: Date.now() };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private saveConfig(next: StandbyConfig): void {
    this.configStore.save(next);
    this.patchState({ config: next });
  }

  private computeBatteryWarning(telemetry: StandbyTelemetry | null, cfg: StandbyConfig): string {
    if (!telemetry) return '';
    if (telemetry.temperatureC !== null && telemetry.temperatureC >= 42) {
      return `Temperatura alta (${telemetry.temperatureC}°C): reduce brillo o apaga la cámara`;
    }
    if (
      telemetry.charging &&
      telemetry.batteryPercent !== null &&
      telemetry.batteryPercent >= cfg.batteryAlertPercent
    ) {
      return `Batería al ${telemetry.batteryPercent}% cargando (límite sugerido ${cfg.batteryAlertPercent}%)`;
    }
    return '';
  }

  async onOpen(): Promise<ActionResult> {
    this.patchState({ updatedAt: Date.now() });
    return { ok: true, message: 'StandBy listo' };
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const act = action as StandbyActionType;
    const cur = this.state.config;

    switch (act) {
      case 'refresh':
        this.patchState({ updatedAt: Date.now() });
        return { ok: true };

      case 'set_mode': {
        const mode = payload.mode as StandbyMode;
        if (!VALID_MODES.has(mode)) return { ok: false, error: 'Modo inválido' };
        this.saveConfig({ ...cur, mode });
        return { ok: true, message: `Modo cambiado a ${mode}` };
      }

      case 'set_ambient': {
        const presetRaw = payload.preset as StandbyAmbientPreset | undefined;
        let ambientPreset: StandbyAmbientPreset = cur.ambientPreset;
        let ambientColor = cur.ambientColor;
        let ambientEffect = cur.ambientEffect;

        if (presetRaw && VALID_PRESETS.has(presetRaw)) {
          ambientPreset = presetRaw;
          if (presetRaw !== 'custom') {
            ambientColor = STANDBY_AMBIENT_PRESETS[presetRaw].color;
            ambientEffect = STANDBY_AMBIENT_PRESETS[presetRaw].effect;
          }
        }
        if (typeof payload.color === 'string' && HEX_COLOR_RE.test(payload.color.trim())) {
          ambientColor = payload.color.trim();
        }
        if (typeof payload.effect === 'string' && VALID_EFFECTS.has(payload.effect as StandbyAmbientEffect)) {
          ambientEffect = payload.effect as StandbyAmbientEffect;
        }
        const brightness = clampNum(payload.brightness, 5, 100, cur.brightness);
        this.saveConfig({
          ...cur,
          mode: 'ambient',
          ambientPreset,
          ambientColor,
          ambientEffect,
          brightness,
        });
        return { ok: true, message: 'Luz ambiental actualizada' };
      }

      case 'update_config': {
        const next: StandbyConfig = {
          mode: VALID_MODES.has(payload.mode as StandbyMode) ? (payload.mode as StandbyMode) : cur.mode,
          clockStyle: VALID_CLOCKS.has(payload.clockStyle as StandbyClockStyle)
            ? (payload.clockStyle as StandbyClockStyle)
            : cur.clockStyle,
          wallpaperUrl:
            payload.wallpaperUrl !== undefined
              ? sanitizeWallpaperUrl(payload.wallpaperUrl, cur.wallpaperUrl)
              : cur.wallpaperUrl,
          ambientPreset: VALID_PRESETS.has(payload.ambientPreset as StandbyAmbientPreset)
            ? (payload.ambientPreset as StandbyAmbientPreset)
            : cur.ambientPreset,
          ambientColor:
            typeof payload.ambientColor === 'string' && HEX_COLOR_RE.test(payload.ambientColor.trim())
              ? payload.ambientColor.trim()
              : cur.ambientColor,
          ambientEffect: VALID_EFFECTS.has(payload.ambientEffect as StandbyAmbientEffect)
            ? (payload.ambientEffect as StandbyAmbientEffect)
            : cur.ambientEffect,
          brightness: clampNum(payload.brightness, 5, 100, cur.brightness),
          nightModeEnabled:
            typeof payload.nightModeEnabled === 'boolean' ? payload.nightModeEnabled : cur.nightModeEnabled,
          nightStart:
            typeof payload.nightStart === 'string' && HHMM_RE.test(payload.nightStart)
              ? payload.nightStart
              : cur.nightStart,
          nightEnd:
            typeof payload.nightEnd === 'string' && HHMM_RE.test(payload.nightEnd)
              ? payload.nightEnd
              : cur.nightEnd,
          nightBrightness: clampNum(payload.nightBrightness, 5, 80, cur.nightBrightness),
          pixelShiftEnabled:
            typeof payload.pixelShiftEnabled === 'boolean'
              ? payload.pixelShiftEnabled
              : cur.pixelShiftEnabled,
          autoOffMinutes: clampNum(payload.autoOffMinutes, 0, 480, cur.autoOffMinutes),
          reactToDeckAlerts:
            typeof payload.reactToDeckAlerts === 'boolean'
              ? payload.reactToDeckAlerts
              : cur.reactToDeckAlerts,
          batteryAlertPercent: clampNum(payload.batteryAlertPercent, 60, 95, cur.batteryAlertPercent),
          cameraEnabled:
            typeof payload.cameraEnabled === 'boolean' ? payload.cameraEnabled : cur.cameraEnabled,
          cameraResolution: VALID_CAM_RES.has(payload.cameraResolution as StandbyCameraResolution)
            ? (payload.cameraResolution as StandbyCameraResolution)
            : cur.cameraResolution,
          cameraFacing: VALID_CAM_FACING.has(payload.cameraFacing as StandbyCameraFacing)
            ? (payload.cameraFacing as StandbyCameraFacing)
            : cur.cameraFacing,
          cameraFps: clampNum(payload.cameraFps, 10, 30, cur.cameraFps),
          cameraQuality: clampNum(payload.cameraQuality, 40, 92, cur.cameraQuality),
        };
        const warning = this.computeBatteryWarning(this.state.telemetry, next);
        this.configStore.save(next);
        this.patchState({ config: next, batteryWarning: warning });
        return { ok: true, message: 'Configuración de StandBy guardada' };
      }

      case 'set_camera': {
        const next: StandbyConfig = {
          ...cur,
          cameraEnabled:
            typeof payload.enabled === 'boolean' ? payload.enabled : cur.cameraEnabled,
          cameraResolution: VALID_CAM_RES.has(payload.resolution as StandbyCameraResolution)
            ? (payload.resolution as StandbyCameraResolution)
            : cur.cameraResolution,
          cameraFacing: VALID_CAM_FACING.has(payload.facing as StandbyCameraFacing)
            ? (payload.facing as StandbyCameraFacing)
            : cur.cameraFacing,
          cameraFps: clampNum(payload.fps, 10, 30, cur.cameraFps),
          cameraQuality: clampNum(payload.quality, 40, 92, cur.cameraQuality),
        };
        this.configStore.save(next);
        this.patchState({
          config: next,
          batteryWarning: this.computeBatteryWarning(this.state.telemetry, next),
        });
        return {
          ok: true,
          message: next.cameraEnabled
            ? `Cámara OBS remota activada (${next.cameraResolution} • ${next.cameraFps} fps)`
            : 'Cámara OBS remota detenida',
        };
      }

      case 'trigger_alert_pulse': {
        const color =
          typeof payload.color === 'string' && HEX_COLOR_RE.test(payload.color.trim())
            ? payload.color.trim()
            : '#22c55e';
        const label = typeof payload.label === 'string' && payload.label.trim()
          ? payload.label.trim().slice(0, 60)
          : 'Alerta del Deck';
        const durationMs = clampNum(payload.durationMs, 1500, 60000, 6000);
        this.patchState({
          activeAlertPulse: {
            color,
            label,
            expiresAt: Date.now() + durationMs,
          },
        });
        return { ok: true, message: `Pulso enviado: ${label}` };
      }

      case 'clear_alert_pulse':
        this.patchState({ activeAlertPulse: null });
        return { ok: true };

      case 'report_telemetry': {
        const telemetry: StandbyTelemetry = {
          deviceId: typeof payload.deviceId === 'string' ? payload.deviceId.slice(0, 80) : 'standby',
          deviceName: typeof payload.deviceName === 'string' ? payload.deviceName.slice(0, 80) : 'Celular Reloj',
          batteryPercent:
            typeof payload.batteryPercent === 'number' && Number.isFinite(payload.batteryPercent)
              ? Math.max(0, Math.min(100, Math.round(payload.batteryPercent)))
              : null,
          charging: Boolean(payload.charging),
          temperatureC:
            typeof payload.temperatureC === 'number' && Number.isFinite(payload.temperatureC)
              ? Math.round(payload.temperatureC * 10) / 10
              : null,
          lastSeenAt: Date.now(),
        };
        if (telemetry.temperatureC !== null && telemetry.temperatureC >= 44 && cur.cameraEnabled) {
          const cooled: StandbyConfig = { ...cur, cameraEnabled: false };
          this.configStore.save(cooled);
          this.patchState({
            config: cooled,
            telemetry,
            batteryWarning: `Cámara apagada automáticamente por temperatura (${telemetry.temperatureC}°C)`,
          });
          return { ok: true, message: 'Cámara apagada por protección térmica' };
        }
        const warning = this.computeBatteryWarning(telemetry, cur);
        this.patchState({ telemetry, batteryWarning: warning });
        return { ok: true };
      }

      case 'wake':
        this.patchState({ wakeNonce: this.state.wakeNonce + 1 });
        return { ok: true, message: 'Señal de despertar enviada' };

      default:
        return { ok: false, error: `Acción desconocida en standby: ${action}` };
    }
  }
}
