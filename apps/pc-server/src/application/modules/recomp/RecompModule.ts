import {
  INITIAL_RECOMP_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type RecompActionType,
  type RecompState,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type { RecompLauncherPort } from '../../../domain/ports/out/RecompLauncherPort.js';

export class RecompModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'recomp',
    name: 'RecompLauncher',
    subtitle: 'Recompilaciones, mods y catálogo',
    icon: 'recomp',
    accentColor: '#a855f7',
    category: 'streaming',
    capabilities: [
      'focus',
      'refresh_library',
      'launch_game',
      'close_game',
      'open_mods',
      'open_saves',
      'open_games_folder',
      'open_catalog_game',
      'shutdown_launcher',
    ],
    available: true,
  };

  private state: RecompState = { ...INITIAL_RECOMP_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private refreshing = false;

  constructor(
    private readonly windowControl: WindowControlPort,
    private readonly recompPort: RecompLauncherPort,
    enableAutoPoll = true
  ) {
    if (enableAutoPoll) {
      this.refreshState(true).catch(() => {});
      this.pollTimer = setInterval(() => {
        this.refreshState(false).catch(() => {});
      }, 6000);
    }
  }

  getState(): RecompState {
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
  }

  private patchState(partial: Partial<RecompState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private async refreshState(reloadCatalog: boolean): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const [launcherRunning, profile, lib] = await Promise.all([
        this.recompPort.isLauncherRunning(),
        reloadCatalog || !this.state.updatedAt
          ? this.recompPort.getProfile()
          : Promise.resolve(this.state.profile),
        reloadCatalog || this.state.installedGames.length === 0
          ? this.recompPort.getLibraryAndCatalog()
          : Promise.resolve({
              installed: this.state.installedGames,
              catalog: this.state.catalogGames,
            }),
      ]);

      const runningGames = await this.recompPort.getRunningGames(lib.installed);
      const runningSet = new Set(runningGames.map((r) => r.id));

      const installedGames = lib.installed.map((g) => ({
        ...g,
        isRunning: runningSet.has(g.id),
      }));

      this.patchState({
        launcherRunning,
        profile,
        installedGames,
        catalogGames: lib.catalog,
        runningGames,
        updatedAt: Date.now(),
      });
    } finally {
      this.refreshing = false;
    }
  }

  async onOpen(): Promise<ActionResult> {
    const res = await this.ensureLauncherFocused();
    await this.refreshState(true);
    return res;
  }

  private async ensureLauncherFocused(): Promise<ActionResult> {
    const running = await this.recompPort.isLauncherRunning();
    if (!running) {
      await this.recompPort.launchLauncher();
      return { ok: true, message: 'Abriendo RecompLauncher...' };
    }

    const focusedByTitle = await this.windowControl.focusWindowByTitle(['RecompLauncher']);
    if (!focusedByTitle) {
      await this.windowControl.focusWindowByProcess(['recomplauncher']);
    }
    return { ok: true, message: 'RecompLauncher enfocado' };
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const recompAction = action as RecompActionType;

    switch (recompAction) {
      case 'focus':
        return this.ensureLauncherFocused();

      case 'refresh_library':
        await this.refreshState(true);
        return {
          ok: true,
          message: `${this.state.installedGames.length} instalados • ${this.state.catalogGames.length} en catálogo`,
        };

      case 'launch_game': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        const game = this.state.installedGames.find((g) => g.id === id);
        if (!game) {
          return { ok: false, error: 'Juego no encontrado en RecompLauncher' };
        }
        if (!game.exePath) {
          await this.ensureLauncherFocused();
          return {
            ok: true,
            message: `Abriendo RecompLauncher para iniciar ${game.name}`,
          };
        }
        await this.recompPort.launchGame(game);
        setTimeout(() => {
          this.refreshState(false).catch(() => {});
        }, 3000);
        return { ok: true, message: `Iniciando ${game.name}...` };
      }

      case 'close_game': {
        let id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) {
          await this.refreshState(false);
          id = this.state.runningGames[0]?.id ?? '';
        }
        if (!id) {
          return { ok: false, error: 'No hay ningún juego de RecompLauncher activo' };
        }
        const game = this.state.installedGames.find((g) => g.id === id);
        if (!game) {
          return { ok: false, error: 'Juego no encontrado' };
        }
        const res = await this.recompPort.closeGame(game);
        await this.refreshState(false);
        if (!res.closed) {
          return { ok: false, error: `No se encontró el proceso activo de ${game.name}` };
        }
        return { ok: true, message: `${game.name} cerrado` };
      }

      case 'open_mods': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        const game = this.state.installedGames.find((g) => g.id === id);
        if (!game || !game.installPath) {
          return { ok: false, error: 'Carpeta de mods no encontrada' };
        }
        await this.recompPort.openFolder(`${game.installPath}\\mods`);
        return { ok: true, message: `Carpeta de mods de ${game.name}` };
      }

      case 'open_saves': {
        await this.recompPort.openFolder(this.recompPort.getSavesRootFolder());
        return { ok: true, message: 'Carpeta de partidas guardadas abierta' };
      }

      case 'open_games_folder': {
        await this.recompPort.openFolder(this.recompPort.getDefaultGamesFolder());
        return { ok: true, message: 'Carpeta de juegos abierta' };
      }

      case 'open_catalog_game': {
        const name = typeof payload.name === 'string' ? payload.name.trim() : 'juego';
        await this.ensureLauncherFocused();
        return {
          ok: true,
          message: `RecompLauncher enfocado para descargar ${name}`,
        };
      }

      case 'shutdown_launcher': {
        await this.recompPort.shutdownLauncher();
        setTimeout(() => {
          this.refreshState(false).catch(() => {});
        }, 2000);
        return { ok: true, message: 'Cerrando RecompLauncher...' };
      }

      default:
        return { ok: false, error: `Acción no soportada en RecompLauncher: ${action}` };
    }
  }
}
