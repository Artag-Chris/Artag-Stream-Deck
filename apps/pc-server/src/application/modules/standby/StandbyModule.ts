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
import type { WallpaperBankPort } from '../../../infrastructure/adapters/out/standby/WallpaperBankService.js';

const VALID_MODES = new Set<StandbyMode>(['clock', 'wallpaper', 'ambient']);
const VALID_CLOCKS = new Set<StandbyClockStyle>(['minimal', 'flip', 'analog']);
const VALID_PRESETS = new Set<StandbyAmbientPreset>(['warm', 'cyber', 'night_red', 'rainbow', 'custom']);
const VALID_EFFECTS = new Set<StandbyAmbientEffect>(['solid', 'breathe', 'cycle']);
const VALID_CAM_RES = new Set<StandbyCameraResolution>(['480p', '720p', '1080p', '4k']);
const VALID_CAM_FACING = new Set<StandbyCameraFacing>(['environment', 'user']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ALLOWED_ROTATE_MINS = new Set([0, 15, 60, 360, 1440]);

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
    if (trimmed.startsWith('/api/standby/wallpapers/')) return trimmed;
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
      'search_wallpapers',
      'apply_wallpaper',
      'fetch_bing_daily',
      'random_wallpaper',
      'delete_wallpaper',
      'trigger_alert_pulse',
      'clear_alert_pulse',
      'report_telemetry',
      'wake',
    ],
    available: true,
  };

  private state: StandbyState;
  private readonly listeners = new Set<StateChangeCallback>();
  private rotateTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly configStore: StandbyConfigPort,
    private readonly wallpaperBank?: WallpaperBankPort
  ) {
    const saved = configStore.load();
    this.state = {
      ...INITIAL_STANDBY_STATE,
      config: { ...INITIAL_STANDBY_CONFIG, ...saved },
      wallpapers: wallpaperBank ? wallpaperBank.listLocal() : [],
      updatedAt: Date.now(),
    };
    this.syncRotationTimer();
  }

  private syncRotationTimer(): void {
    if (this.rotateTimer) {
      clearInterval(this.rotateTimer);
      this.rotateTimer = null;
    }
    const mins = this.state.config.wallpaperRotateMinutes;
    if (!mins || mins <= 0 || !this.wallpaperBank) return;
    this.rotateTimer = setInterval(() => {
      const list = this.wallpaperBank!.listLocal();
      if (list.length < 2) return;
      const idx = list.findIndex((w) => w.imageUrl === this.state.config.wallpaperUrl);
      const next = list[(idx + 1) % list.length];
      this.saveConfig({ ...this.state.config, mode: 'wallpaper', wallpaperUrl: next.imageUrl });
    }, mins * 60_000);
    this.rotateTimer.unref?.();
  }

  dispose(): void {
    if (this.rotateTimer) {
      clearInterval(this.rotateTimer);
      this.rotateTimer = null;
    }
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
          wallpaperDim: clampNum(payload.wallpaperDim, 0, 85, cur.wallpaperDim),
          wallpaperBlur: clampNum(payload.wallpaperBlur, 0, 16, cur.wallpaperBlur),
          wallpaperRotateMinutes:
            typeof payload.wallpaperRotateMinutes === 'number' &&
            ALLOWED_ROTATE_MINS.has(payload.wallpaperRotateMinutes)
              ? payload.wallpaperRotateMinutes
              : cur.wallpaperRotateMinutes,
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
        this.syncRotationTimer();
        return { ok: true, message: 'Configuración de StandBy guardada' };
      }

      case 'search_wallpapers': {
        if (!this.wallpaperBank) {
          return { ok: false, error: 'Banco de wallpapers no disponible' };
        }
        const query = typeof payload.query === 'string' ? payload.query.trim() : 'minimal dark';
        const darkOnly = typeof payload.darkOnly === 'boolean' ? payload.darkOnly : true;
        this.patchState({ wallpaperLoading: true, wallpaperError: '' });
        try {
          const results = await this.wallpaperBank.searchWallhaven(query, darkOnly);
          this.patchState({ wallpaperSearchResults: results, wallpaperLoading: false });
          return { ok: true, message: `${results.length} wallpapers encontrados` };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Error buscando wallpapers';
          this.patchState({ wallpaperLoading: false, wallpaperError: msg });
          return { ok: false, error: msg };
        }
      }

      case 'fetch_bing_daily': {
        if (!this.wallpaperBank) {
          return { ok: false, error: 'Banco de wallpapers no disponible' };
        }
        this.patchState({ wallpaperLoading: true, wallpaperError: '' });
        try {
          const item = await this.wallpaperBank.fetchBingDaily();
          const saved = await this.wallpaperBank.downloadToCache({
            id: item.id,
            source: 'bing',
            title: item.title,
            imageUrl: item.imageUrl,
          });
          const nextCfg: StandbyConfig = { ...cur, mode: 'wallpaper', wallpaperUrl: saved.imageUrl };
          this.configStore.save(nextCfg);
          this.patchState({
            config: nextCfg,
            wallpapers: this.wallpaperBank.listLocal(),
            wallpaperLoading: false,
          });
          return { ok: true, message: `Bing del día aplicado: ${saved.title}` };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Error obteniendo Bing del día';
          this.patchState({ wallpaperLoading: false, wallpaperError: msg });
          return { ok: false, error: msg };
        }
      }

      case 'apply_wallpaper': {
        const directUrl = typeof payload.imageUrl === 'string' ? payload.imageUrl.trim() : '';
        if (!directUrl) return { ok: false, error: 'URL de wallpaper requerida' };
        if (directUrl.startsWith('/api/standby/wallpapers/')) {
          const nextCfg: StandbyConfig = { ...cur, mode: 'wallpaper', wallpaperUrl: directUrl };
          this.configStore.save(nextCfg);
          this.patchState({ config: nextCfg });
          return { ok: true, message: 'Wallpaper aplicado' };
        }
        if (!this.wallpaperBank) {
          const safe = sanitizeWallpaperUrl(directUrl, '');
          if (!safe) return { ok: false, error: 'URL inválida' };
          const nextCfg: StandbyConfig = { ...cur, mode: 'wallpaper', wallpaperUrl: safe };
          this.configStore.save(nextCfg);
          this.patchState({ config: nextCfg });
          return { ok: true, message: 'Wallpaper aplicado' };
        }
        this.patchState({ wallpaperLoading: true, wallpaperError: '' });
        try {
          const source = payload.source === 'bing' ? 'bing' : 'wallhaven';
          const id = typeof payload.id === 'string' && payload.id ? payload.id : `wp-${Date.now()}`;
          const title = typeof payload.title === 'string' ? payload.title : 'Wallpaper';
          const saved = await this.wallpaperBank.downloadToCache({ id, source, title, imageUrl: directUrl });
          const nextCfg: StandbyConfig = { ...cur, mode: 'wallpaper', wallpaperUrl: saved.imageUrl };
          this.configStore.save(nextCfg);
          this.patchState({
            config: nextCfg,
            wallpapers: this.wallpaperBank.listLocal(),
            wallpaperLoading: false,
          });
          return { ok: true, message: `Wallpaper aplicado: ${saved.title}` };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'No se pudo descargar el wallpaper';
          this.patchState({ wallpaperLoading: false, wallpaperError: msg });
          return { ok: false, error: msg };
        }
      }

      case 'random_wallpaper': {
        if (!this.wallpaperBank) {
          return { ok: false, error: 'Banco de wallpapers no disponible' };
        }
        const pool =
          this.state.wallpaperSearchResults.length > 0
            ? this.state.wallpaperSearchResults
            : this.wallpaperBank.listLocal();
        if (pool.length === 0) {
          return { ok: false, error: 'Busca un tema o descarga Bing primero' };
        }
        const pick = pool[Math.floor(Math.random() * pool.length)];
        return this.executeAction('apply_wallpaper', {
          id: pick.id,
          source: pick.source === 'bing' ? 'bing' : 'wallhaven',
          title: pick.title,
          imageUrl: pick.imageUrl,
        });
      }

      case 'delete_wallpaper': {
        if (!this.wallpaperBank) {
          return { ok: false, error: 'Banco de wallpapers no disponible' };
        }
        const fileName = typeof payload.localFile === 'string' ? payload.localFile : '';
        if (!this.wallpaperBank.deleteLocal(fileName)) {
          return { ok: false, error: 'No se encontró el wallpaper local' };
        }
        const remaining = this.wallpaperBank.listLocal();
        const removedUrl = `/api/standby/wallpapers/${encodeURIComponent(fileName)}`;
        const nextCfg =
          cur.wallpaperUrl === removedUrl
            ? { ...cur, wallpaperUrl: remaining[0]?.imageUrl || '', mode: remaining[0] ? cur.mode : 'clock' }
            : cur;
        if (nextCfg !== cur) this.configStore.save(nextCfg);
        this.patchState({ config: nextCfg, wallpapers: remaining });
        return { ok: true, message: 'Wallpaper eliminado' };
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
