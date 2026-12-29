import {
  INITIAL_SYSTEM_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type ScreenshotInfo,
  type SystemActionType,
  type SystemState,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { SystemControlPort } from '../../../domain/ports/out/SystemControlPort.js';
import type { HardwareMonitorPort } from '../../../domain/ports/out/HardwareMonitorPort.js';
import type { BrowserBridgePort } from '../../../domain/ports/out/BrowserBridgePort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type { FileSystemPort } from '../../../domain/ports/out/FileSystemPort.js';
import type { ScreenshotPort } from '../../../domain/ports/out/ScreenshotPort.js';
import type { RemoteDesktopPort } from '../../../domain/ports/out/RemoteDesktopPort.js';

export type ActiveGameResolver = () => { name: string; source: 'steam' | 'recomp' } | null;

export class SystemModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'system',
    name: 'Utilidades PC',
    subtitle: 'Control Windows, Capturas, Archivos y Gaming HUD',
    icon: 'system',
    accentColor: '#10b981',
    category: 'system',
    capabilities: [
      'volume_set',
      'volume_up',
      'volume_down',
      'mute_toggle',
      'mic_mute_toggle',
      'open_sound_settings',
      'open_display_settings',
      'monitors_off',
      'open_taskmgr',
      'open_explorer',
      'open_terminal',
      'screenshot',
      'screenshots_list',
      'open_screenshots_folder',
      'desktop_input',
      'minimize_all',
      'close_active_window',
      'privacy_mode',
      'focus_browser',
      'close_browser_tabs',
      'close_other_browser_tabs',
      'empty_recycle_bin',
      'lock_pc',
      'sleep_pc',
      'restart_pc',
      'shutdown_pc',
      'schedule_shutdown',
      'cancel_shutdown',
      'restart_sunshine',
      'refresh_hardware',
      'fs_roots',
      'fs_list',
      'fs_mkdir',
      'fs_rename',
      'fs_move',
      'fs_copy',
      'fs_delete',
      'fs_open_on_pc',
    ],
    available: true,
  };

  private state: SystemState = {
    ...INITIAL_SYSTEM_STATE,
    gamingHud: { ...INITIAL_SYSTEM_STATE.gamingHud, history: [] },
  };
  private readonly listeners = new Set<StateChangeCallback>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private sampling = false;
  private specsLoaded = false;

  constructor(
    private readonly systemControl: SystemControlPort,
    private readonly hardwareMonitor: HardwareMonitorPort,
    private readonly browserBridge: BrowserBridgePort,
    private readonly getActiveGame: ActiveGameResolver = () => null,
    enableAutoPoll = true,
    private readonly windowControl?: WindowControlPort,
    private readonly fileSystem?: FileSystemPort,
    private readonly screenshotPort?: ScreenshotPort,
    private readonly remoteDesktop?: RemoteDesktopPort,
    private readonly shouldAutoPoll: () => boolean = () => true
  ) {
    if (enableAutoPoll) {
      setTimeout(() => {
        this.refreshAll().catch(() => {});
      }, 150).unref?.();
      this.pollTimer = setInterval(() => {
        if (!this.shouldAutoPoll()) return;
        this.sampleLive().catch(() => {});
      }, 3000);
    }
  }

  getState(): SystemState {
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
    this.hardwareMonitor.dispose();
    this.remoteDesktop?.dispose();
  }

  private patchState(partial: Partial<SystemState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private async refreshAll(): Promise<void> {
    const [specs, audio, screenshots] = await Promise.all([
      this.hardwareMonitor.getSpecs(),
      this.systemControl.getAudioState().catch(() => this.state.audio),
      this.screenshotPort?.list().catch(() => this.state.screenshots) ??
        Promise.resolve(this.state.screenshots),
    ]);
    this.specsLoaded = true;
    this.patchState({ specs, audio, screenshots, updatedAt: Date.now() });
    await this.sampleLive();
  }

  private async sampleLive(): Promise<void> {
    if (this.sampling) return;
    this.sampling = true;
    try {
      if (!this.specsLoaded) {
        const specs = await this.hardwareMonitor.getSpecs();
        this.specsLoaded = true;
        this.state = { ...this.state, specs };
      }

      const [metrics, fpsSnap] = await Promise.all([
        this.hardwareMonitor.getMetrics(),
        this.hardwareMonitor.getFpsSnapshot(),
      ]);

      const activeGame = this.getActiveGame();
      const nextHistory = [
        ...this.state.gamingHud.history,
        {
          ts: Date.now(),
          cpu: metrics.cpuPercent,
          gpu: metrics.gpuPercent ?? 0,
          gpuTemp: metrics.gpuTempC ?? 0,
          fps: fpsSnap.fps,
        },
      ].slice(-30);

      this.patchState({
        metrics,
        gamingHud: {
          activeGameName: activeGame?.name ?? null,
          activeSource: activeGame?.source ?? null,
          fps: fpsSnap.fps,
          frametimeMs: fpsSnap.frametimeMs,
          fpsAvailable: fpsSnap.available,
          history: nextHistory,
        },
        updatedAt: Date.now(),
      });
    } finally {
      this.sampling = false;
    }
  }

  async onOpen(): Promise<ActionResult> {
    await this.refreshAll();
    return { ok: true, message: `Conectado a ${this.state.specs.hostname}` };
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const sysAction = action as SystemActionType;

    switch (sysAction) {
      case 'refresh_hardware':
        await this.refreshAll();
        return { ok: true, message: 'Estado del PC actualizado' };

      case 'volume_set': {
        const vol = Math.max(0, Math.min(100, Number(payload.volume ?? 50)));
        const audio = await this.systemControl.setMasterVolume(vol);
        this.patchState({ audio, updatedAt: Date.now() });
        return { ok: true, message: `Volumen PC: ${audio.volume}%` };
      }

      case 'volume_up': {
        const step = Number(payload.step ?? 8);
        const audio = await this.systemControl.adjustMasterVolume(step);
        this.patchState({ audio, updatedAt: Date.now() });
        return { ok: true, message: `Volumen PC: ${audio.volume}%` };
      }

      case 'volume_down': {
        const step = Number(payload.step ?? 8);
        const audio = await this.systemControl.adjustMasterVolume(-step);
        this.patchState({ audio, updatedAt: Date.now() });
        return { ok: true, message: `Volumen PC: ${audio.volume}%` };
      }

      case 'mute_toggle': {
        const audio = await this.systemControl.toggleMasterMute();
        this.patchState({ audio, updatedAt: Date.now() });
        return { ok: true, message: audio.muted ? 'PC silenciado' : 'Audio del PC activado' };
      }

      case 'mic_mute_toggle': {
        const audio = await this.systemControl.toggleMicMute();
        this.patchState({ audio, updatedAt: Date.now() });
        return {
          ok: true,
          message: audio.micMuted ? 'Micrófono silenciado' : 'Micrófono activado',
        };
      }

      case 'open_sound_settings':
        await this.systemControl.openTarget('ms-settings:sound');
        return { ok: true, message: 'Ajustes de sonido abiertos' };

      case 'open_display_settings':
        await this.systemControl.openTarget('ms-settings:display');
        return { ok: true, message: 'Configuración de pantallas abierta' };

      case 'monitors_off':
        await this.systemControl.monitorsOff();
        return { ok: true, message: 'Pantallas apagadas (mueve el ratón para encenderlas)' };

      case 'open_taskmgr':
        await this.systemControl.openTarget('taskmgr.exe');
        return { ok: true, message: 'Administrador de tareas abierto' };

      case 'open_explorer':
        await this.systemControl.openTarget('explorer.exe');
        return { ok: true, message: 'Explorador de archivos abierto' };

      case 'open_terminal':
        await this.systemControl.openTarget('powershell.exe');
        return { ok: true, message: 'Terminal abierta' };

      case 'screenshot': {
        if (!this.screenshotPort) {
          return { ok: false, error: 'La captura de pantalla no está disponible en este PC' };
        }
        try {
          const shot = await this.screenshotPort.capture();
          const screenshots = [shot, ...this.state.screenshots.filter((s) => s.id !== shot.id)].slice(
            0,
            24
          );
          this.patchState({ screenshots, updatedAt: Date.now() });
          return {
            ok: true,
            message: `Captura guardada (${shot.width}×${shot.height}) y disponible en el dispositivo`,
            data: { screenshot: shot },
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'No se pudo capturar la pantalla',
          };
        }
      }

      case 'screenshots_list': {
        if (!this.screenshotPort) {
          return { ok: false, error: 'La captura de pantalla no está disponible en este PC' };
        }
        const screenshots = await this.screenshotPort.list().catch(() => this.state.screenshots);
        this.patchState({ screenshots, updatedAt: Date.now() });
        return { ok: true, data: { screenshots } };
      }

      case 'open_screenshots_folder': {
        if (!this.screenshotPort) {
          return { ok: false, error: 'La captura de pantalla no está disponible en este PC' };
        }
        await this.screenshotPort.openFolder();
        return { ok: true, message: 'Carpeta de capturas abierta en el PC' };
      }

      case 'desktop_input': {
        if (!this.remoteDesktop) {
          return { ok: false, error: 'El control del escritorio no está disponible en este PC' };
        }
        const type = typeof payload.type === 'string' ? payload.type : '';
        const rawX = payload.x;
        const rawY = payload.y;
        const hasCoords =
          typeof rawX === 'number' &&
          typeof rawY === 'number' &&
          Number.isFinite(rawX) &&
          Number.isFinite(rawY);
        const nx = hasCoords ? Math.max(0, Math.min(1, rawX)) : 0;
        const ny = hasCoords ? Math.max(0, Math.min(1, rawY)) : 0;
        try {
          switch (type) {
            case 'move':
              if (!hasCoords) return { ok: false, error: 'Faltan coordenadas para mover el puntero' };
              await this.remoteDesktop.movePointer(nx, ny);
              return { ok: true };
            case 'down':
            case 'up': {
              if (!hasCoords) return { ok: false, error: 'Faltan coordenadas del puntero' };
              const button = payload.button === 'right' ? 'right' : 'left';
              await this.remoteDesktop.pointerButton(button, type === 'down', nx, ny);
              return { ok: true };
            }
            case 'click':
            case 'rightclick': {
              if (!hasCoords) return { ok: false, error: 'Faltan coordenadas para el clic' };
              const button =
                type === 'rightclick' || payload.button === 'right' ? 'right' : 'left';
              await this.remoteDesktop.click(button, nx, ny);
              return { ok: true };
            }
            case 'doubleclick':
              if (!hasCoords) return { ok: false, error: 'Faltan coordenadas para el doble clic' };
              await this.remoteDesktop.doubleClick(nx, ny);
              return { ok: true };
            case 'scroll': {
              if (!hasCoords) return { ok: false, error: 'Faltan coordenadas para la rueda' };
              const delta = Number(payload.delta);
              if (!Number.isFinite(delta) || delta === 0) {
                return { ok: false, error: 'Delta de rueda inválido' };
              }
              await this.remoteDesktop.scroll(nx, ny, delta);
              return { ok: true };
            }
            case 'key': {
              const key = typeof payload.key === 'string' ? payload.key : '';
              if (!key) return { ok: false, error: 'Falta la tecla a pulsar' };
              await this.remoteDesktop.pressKey(key);
              return { ok: true };
            }
            case 'text': {
              const text = typeof payload.text === 'string' ? payload.text : '';
              if (!text) return { ok: false, error: 'Falta el texto a escribir' };
              await this.remoteDesktop.typeText(text);
              return { ok: true };
            }
            default:
              return {
                ok: false,
                error: `Acción de escritorio no soportada: ${type || 'desconocida'}`,
              };
          }
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'No se pudo controlar el escritorio',
          };
        }
      }

      case 'minimize_all':
        await this.systemControl.minimizeAll();
        return { ok: true, message: 'Escritorio mostrado' };

      case 'close_active_window':
        await this.systemControl.closeActiveWindow();
        return { ok: true, message: 'Ventana activa cerrada' };

      case 'privacy_mode': {
        const curAudio = await this.systemControl.getAudioState().catch(() => this.state.audio);
        if (!curAudio.muted) {
          const mutedAudio = await this.systemControl.toggleMasterMute();
          this.patchState({ audio: mutedAudio, updatedAt: Date.now() });
        }
        await this.systemControl.minimizeAll();
        return { ok: true, message: 'Modo privacidad activado (silenciado + escritorio)' };
      }

      case 'focus_browser': {
        if (this.windowControl) {
          const byTitle = await this.windowControl.focusWindowByTitle([
            'Comet',
            'Google Chrome',
            'Microsoft Edge',
            'Brave',
          ]);
          if (byTitle) return { ok: true, message: 'Navegador al frente' };
          const byProc = await this.windowControl.focusWindowByProcess([
            'comet',
            'chrome',
            'msedge',
            'brave',
          ]);
          if (byProc) return { ok: true, message: 'Navegador al frente' };
          await this.windowControl.openUrl('https://www.google.com');
          return { ok: true, message: 'Abriendo Comet...' };
        }
        await this.systemControl.openTarget('https://www.google.com');
        return { ok: true, message: 'Abriendo navegador...' };
      }

      case 'close_browser_tabs': {
        if (!this.browserBridge.isConnected()) {
          return { ok: false, error: 'Extensión de Comet no conectada' };
        }
        const res = await this.browserBridge.sendCommand<{ closed?: number }>(
          'browser',
          'close_all_tabs'
        );
        return res.ok
          ? { ok: true, message: `${res.data?.closed ?? 0} pestañas cerradas en Comet` }
          : { ok: false, error: res.error || 'No se pudieron cerrar las pestañas' };
      }

      case 'close_other_browser_tabs': {
        if (!this.browserBridge.isConnected()) {
          return { ok: false, error: 'Extensión de Comet no conectada' };
        }
        const res = await this.browserBridge.sendCommand<{ closed?: number }>(
          'browser',
          'close_other_tabs'
        );
        return res.ok
          ? { ok: true, message: `${res.data?.closed ?? 0} pestañas secundarias cerradas` }
          : { ok: false, error: res.error || 'No se pudieron cerrar las pestañas' };
      }

      case 'empty_recycle_bin':
        await this.systemControl.emptyRecycleBin();
        return { ok: true, message: 'Papelera de reciclaje vaciada' };

      case 'lock_pc':
        await this.systemControl.lockPc();
        return { ok: true, message: 'PC bloqueado' };

      case 'sleep_pc':
        await this.systemControl.sleepPc();
        return { ok: true, message: 'Suspendiendo PC...' };

      case 'restart_pc':
        await this.systemControl.restartPc();
        return { ok: true, message: 'Reiniciando PC...' };

      case 'shutdown_pc':
        await this.systemControl.shutdownPc();
        return { ok: true, message: 'Apagando PC...' };

      case 'schedule_shutdown': {
        const minutes = Math.max(1, Number(payload.minutes ?? 30));
        await this.systemControl.scheduleShutdown(minutes);
        this.patchState({
          shutdownScheduledAt: Date.now() + minutes * 60_000,
          updatedAt: Date.now(),
        });
        return { ok: true, message: `Apagado programado en ${minutes} min` };
      }

      case 'cancel_shutdown':
        await this.systemControl.cancelShutdown();
        this.patchState({ shutdownScheduledAt: null, updatedAt: Date.now() });
        return { ok: true, message: 'Apagado programado cancelado' };

      case 'restart_sunshine':
        try {
          await this.systemControl.restartSunshine();
          return { ok: true, message: 'Servicio Sunshine reiniciado correctamente' };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'No se pudo reiniciar Sunshine (requiere permisos de servicio/admin)',
          };
        }

      case 'fs_roots': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const roots = await this.fileSystem.listRoots();
        return { ok: true, data: { roots } };
      }

      case 'fs_list': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const dirPath = typeof payload.path === 'string' ? payload.path : '';
        if (!dirPath) return { ok: false, error: 'Falta ruta de carpeta' };
        try {
          const res = await this.fileSystem.listDir(dirPath);
          return { ok: true, data: res };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'No se pudo leer la carpeta' };
        }
      }

      case 'fs_mkdir': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const parentPath = typeof payload.parentPath === 'string' ? payload.parentPath : '';
        const name = typeof payload.name === 'string' ? payload.name : '';
        try {
          const created = await this.fileSystem.mkdir(parentPath, name);
          return { ok: true, message: `Carpeta "${name}" creada`, data: { path: created } };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'Error creando carpeta' };
        }
      }

      case 'fs_rename': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const targetPath = typeof payload.path === 'string' ? payload.path : '';
        const newName = typeof payload.newName === 'string' ? payload.newName : '';
        try {
          const dest = await this.fileSystem.rename(targetPath, newName);
          return { ok: true, message: `Renombrado a "${newName}"`, data: { path: dest } };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'Error renombrando' };
        }
      }

      case 'fs_move': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const sourcePath = typeof payload.sourcePath === 'string' ? payload.sourcePath : '';
        const destDir = typeof payload.destDir === 'string' ? payload.destDir : '';
        try {
          const dest = await this.fileSystem.move(sourcePath, destDir);
          return { ok: true, message: 'Movido correctamente', data: { path: dest } };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'Error moviendo' };
        }
      }

      case 'fs_copy': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const sourcePath = typeof payload.sourcePath === 'string' ? payload.sourcePath : '';
        const destDir = typeof payload.destDir === 'string' ? payload.destDir : '';
        try {
          const dest = await this.fileSystem.copy(sourcePath, destDir);
          return { ok: true, message: 'Copiado correctamente', data: { path: dest } };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'Error copiando' };
        }
      }

      case 'fs_delete': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const targetPath = typeof payload.path === 'string' ? payload.path : '';
        try {
          await this.fileSystem.deleteToRecycleBin(targetPath);
          return { ok: true, message: 'Enviado a la Papelera de Reciclaje' };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'Error eliminando' };
        }
      }

      case 'fs_open_on_pc': {
        if (!this.fileSystem) return { ok: false, error: 'Explorador de archivos no disponible' };
        const targetPath = typeof payload.path === 'string' ? payload.path : '';
        try {
          await this.fileSystem.openOnPc(targetPath);
          return { ok: true, message: 'Abierto en tu PC' };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'Error abriendo en PC' };
        }
      }

      default:
        return { ok: false, error: `Acción no soportada en Utilidades PC: ${action}` };
    }
  }
}
