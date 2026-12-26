import {
  INITIAL_PLAYNITE_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type PlayniteActionType,
  type PlayniteState,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { PlaynitePort } from '../../../domain/ports/out/PlaynitePort.js';
import type { ModGameContext } from '../../../domain/ports/out/ModsPort.js';
import { GameModsService } from '../../services/GameModsService.js';
import { ModuleModsCoordinator } from '../../services/ModuleModsCoordinator.js';

export class PlayniteModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'playnite',
    name: 'Playnite',
    subtitle: 'Biblioteca unificada y mods',
    icon: 'games',
    accentColor: '#f97316',
    category: 'media',
    capabilities: [
      'refresh_library',
      'launch_game',
      'close_game',
      'focus_desktop',
      'focus_fullscreen',
      'search_mods',
      'install_mods',
      'uninstall_mod',
    ],
    available: true,
  };

  private state: PlayniteState = { ...INITIAL_PLAYNITE_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly modsCoordinator: ModuleModsCoordinator | null;

  constructor(
    private readonly playnite: PlaynitePort,
    modsService?: GameModsService
  ) {
    this.modsCoordinator = modsService
      ? new ModuleModsCoordinator(
          modsService,
          (gameKey) => this.resolveModGame(gameKey),
          (mods) => this.patchState({ mods, updatedAt: Date.now() })
        )
      : null;
  }

  getState(): PlayniteState {
    return this.state;
  }

  subscribe(listener: StateChangeCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patchState(partial: Partial<PlayniteState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private resolveModGame(gameKey: string): ModGameContext | null {
    const id = gameKey.startsWith('playnite:') ? gameKey.slice('playnite:'.length) : gameKey;
    const game = this.state.games.find((g) => g.id === id);
    if (!game) return null;
    return {
      gameKey: `playnite:${game.id}`,
      gameId: game.id,
      gameName: game.name,
      gameDir: game.installed ? game.installDir : '',
      modsDir: game.installed && game.installDir ? `${game.installDir}\\mods` : '',
      platform: 'playnite',
    };
  }

  async onOpen(): Promise<ActionResult> {
    return this.refreshLibrary();
  }

  async refreshLibrary(): Promise<ActionResult> {
    const snap = await this.playnite.getLibrarySnapshot();
    this.patchState({
      installed: snap.installed,
      running: snap.running,
      libraryExported: snap.libraryExported,
      sources: snap.sources,
      games: snap.games,
      runningGames: snap.games.filter((g) => g.running),
      updatedAt: Date.now(),
    });
    if (!snap.libraryExported) {
      return {
        ok: true,
        message: 'Playnite detectado — activa la extensión ArtagDeckExport para cargar tu biblioteca',
      };
    }
    return { ok: true, message: `${snap.games.length} juegos cargados desde Playnite` };
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const act = action as PlayniteActionType;
    switch (act) {
      case 'refresh_library':
        return this.refreshLibrary();

      case 'focus_desktop':
        try {
          await this.playnite.openPlaynite('desktop');
          return { ok: true, message: 'Playnite Desktop abierto' };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'No se pudo abrir Playnite' };
        }

      case 'focus_fullscreen':
        try {
          await this.playnite.openPlaynite('fullscreen');
          return { ok: true, message: 'Playnite Fullscreen abierto' };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'No se pudo abrir Playnite Fullscreen' };
        }

      case 'launch_game': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        if (!id) return { ok: false, error: 'Falta id del juego' };
        try {
          await this.playnite.launchGame(id);
          const game = this.state.games.find((g) => g.id === id);
          return { ok: true, message: `Lanzando ${game?.name || 'juego'} vía Playnite` };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'No se pudo lanzar el juego' };
        }
      }

      case 'close_game': {
        const id = typeof payload.id === 'string' ? payload.id.trim() : '';
        try {
          await this.playnite.closeGame(id);
          return { ok: true, message: 'Juego cerrado' };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : 'No se pudo cerrar el juego' };
        }
      }

      case 'search_mods':
        if (!this.modsCoordinator) return { ok: false, error: 'Servicio de mods no disponible' };
        return this.modsCoordinator.search(payload);

      case 'install_mods':
        if (!this.modsCoordinator) return { ok: false, error: 'Servicio de mods no disponible' };
        return this.modsCoordinator.install(payload);

      case 'uninstall_mod':
        if (!this.modsCoordinator) return { ok: false, error: 'Servicio de mods no disponible' };
        return this.modsCoordinator.uninstall(payload);

      default:
        return { ok: false, error: `Acción no soportada en Playnite: ${action}` };
    }
  }
}
