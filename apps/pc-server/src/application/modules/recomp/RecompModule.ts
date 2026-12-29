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
import type { ModGameContext } from '../../../domain/ports/out/ModsPort.js';
import { joinWindowsPath, type GameModsService } from '../../services/GameModsService.js';
import { ModuleModsCoordinator } from '../../services/ModuleModsCoordinator.js';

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
      'search_mods',
      'install_mods',
      'uninstall_mod',
    ],
    available: true,
  };

  private state: RecompState = { ...INITIAL_RECOMP_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private refreshing = false;
  private readonly mods: ModuleModsCoordinator | null = null;

  constructor(
    private readonly windowControl: WindowControlPort,
    private readonly recompPort: RecompLauncherPort,
    enableAutoPoll = true,
    modsService?: GameModsService
  ) {
    if (modsService) {
      this.mods = new ModuleModsCoordinator(
        modsService,
        (gameKey) => this.resolveModsGame(gameKey),
        (mods) => this.patchState({ mods, updatedAt: Date.now() })
      );
    }
    if (enableAutoPoll) {
      // Defer heavy initial scan until after HTTP/WS gateway starts listening
      setTimeout(() => {
        this.refreshState(true).catch(() => {});
      }, 150).unref?.();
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

      case 'search_mods':
      case 'install_mods':
      case 'uninstall_mod': {
        if (!this.mods) {
          return { ok: false, error: 'Sistema de mods no disponible en este equipo' };
        }
        const gameKey = this.resolveModsGameKey(payload);
        if (!gameKey) {
          return { ok: false, error: 'Falta el juego para gestionar sus mods' };
        }
        const modsPayload = { ...payload, gameKey };
        if (recompAction === 'search_mods') return this.mods.search(modsPayload);
        if (recompAction === 'install_mods') return this.mods.install(modsPayload);
        return this.mods.uninstall(modsPayload);
      }

      default:
        return { ok: false, error: `Acción no soportada en RecompLauncher: ${action}` };
    }
  }

  private resolveModsGameKey(payload: Record<string, unknown>): string {
    const rawKey = typeof payload.gameKey === 'string' ? payload.gameKey.trim() : '';
    let id = '';
    if (rawKey.startsWith('recomp:')) {
      id = rawKey.slice('recomp:'.length).trim();
    } else if (rawKey && !rawKey.includes(':')) {
      id = rawKey;
    }
    if (!id && typeof payload.id === 'string') {
      id = payload.id.trim();
    }
    return id ? `recomp:${id}` : '';
  }

  private resolveModsGame(gameKey: string): ModGameContext | null {
    if (!gameKey.startsWith('recomp:')) return null;
    const id = gameKey.slice('recomp:'.length);
    const game = this.state.installedGames.find((g) => g.id === id);
    if (!game || !game.installed || !game.installPath) return null;
    const gameDir = game.installPath;
    return {
      gameKey,
      gameId: game.id,
      gameName: game.gameTitle || game.name,
      gameDir,
      modsDir: joinWindowsPath(gameDir, 'mods'),
      platform: 'recomp',
      // Primero el nombre del port (p. ej. "Dusklight"): suele existir como juego propio en GameBanana.
      // Después el título original, útil cuando el port no tiene ficha (XC3 Recomp, ZA Recomp...).
      searchAliases: Array.from(
        new Set([game.name, game.gameTitle].filter((n): n is string => Boolean(n && n.trim())))
      ),
    };
  }
}
