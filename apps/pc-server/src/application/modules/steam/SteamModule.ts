import {
  INITIAL_STEAM_STATE,
  type ActionResult,
  type ModuleDescriptor,
  type SteamActionType,
  type SteamState,
} from '@artag/contracts';
import type { DeckModulePort, StateChangeCallback } from '../../../domain/ports/out/DeckModulePort.js';
import type { WindowControlPort } from '../../../domain/ports/out/WindowControlPort.js';
import type { SteamLibraryPort } from '../../../domain/ports/out/SteamLibraryPort.js';
import type { ModGameContext } from '../../../domain/ports/out/ModsPort.js';
import { joinWindowsPath, type GameModsService } from '../../services/GameModsService.js';
import { ModuleModsCoordinator } from '../../services/ModuleModsCoordinator.js';

export class SteamModule implements DeckModulePort {
  readonly descriptor: ModuleDescriptor = {
    id: 'steam',
    name: 'Steam',
    subtitle: 'Biblioteca, lanzar y cerrar juegos',
    icon: 'steam',
    accentColor: '#1b9fff',
    category: 'streaming',
    capabilities: [
      'focus',
      'refresh_library',
      'launch_game',
      'install_game',
      'close_game',
      'switch_account',
      'refresh_friends',
      'open_friend_chat',
      'send_friend_message',
      'open_library',
      'open_big_picture',
      'open_store',
      'open_downloads',
      'open_friends',
      'open_screenshots',
      'shutdown_steam',
      'dismiss_download_notification',
      'search_mods',
      'install_mods',
      'uninstall_mod',
    ],
    available: true,
  };

  private state: SteamState = { ...INITIAL_STEAM_STATE };
  private readonly listeners = new Set<StateChangeCallback>();
  private readonly trackedDownloads = new Set<string>();
  private initialScanDone = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private refreshing = false;
  private readonly mods: ModuleModsCoordinator | null = null;

  constructor(
    private readonly windowControl: WindowControlPort,
    private readonly steamLibrary: SteamLibraryPort,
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
      // Defer initial library scan until after HTTP/WS gateway starts listening
      setTimeout(() => {
        this.refreshState(true).catch(() => {});
      }, 150).unref?.();
      this.pollTimer = setInterval(() => {
        this.refreshState(false).catch(() => {});
      }, 6000);
    }
  }

  getState(): SteamState {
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

  private patchState(partial: Partial<SteamState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private async refreshState(reloadLibrary: boolean): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const [steamRunning, accounts] = await Promise.all([
        this.steamLibrary.isSteamRunning(),
        reloadLibrary || this.state.accounts.length === 0
          ? this.steamLibrary.getAccounts()
          : Promise.resolve(this.state.accounts),
      ]);

      const activeAccount = accounts.find((a) => a.isActive) || accounts[0] || null;

      const baseGames = await this.steamLibrary.getInstalledGames(activeAccount?.steam3Id);

      const friends =
        (reloadLibrary || this.state.friends.length === 0) && activeAccount?.steamId64
          ? await this.steamLibrary.getFriends(activeAccount.steamId64)
          : this.state.friends;

      const runningGames = await this.steamLibrary.getRunningGames(baseGames);
      const runningSet = new Set(runningGames.map((r) => r.appId));
      const libraryFolders =
        this.steamLibrary.getLibraryFoldersInfo &&
        (reloadLibrary || !this.state.libraryFolders || this.state.libraryFolders.length === 0)
          ? await this.steamLibrary.getLibraryFoldersInfo()
          : this.state.libraryFolders || [];

      let nextDownloadNotif = this.state.lastDownloadNotification ?? null;

      const games = baseGames.map((g) => {
        if (g.downloading) {
          this.trackedDownloads.add(g.appId);
        } else if (g.installed && this.trackedDownloads.has(g.appId)) {
          this.trackedDownloads.delete(g.appId);
          if (this.initialScanDone) {
            nextDownloadNotif = {
              id: `steam_dl_${Date.now()}_${g.appId}`,
              appId: g.appId,
              gameName: g.name,
              finishedAt: Date.now(),
            };
          }
        }
        return {
          ...g,
          isRunning: runningSet.has(g.appId),
        };
      });

      this.initialScanDone = true;

      this.patchState({
        steamRunning,
        accounts,
        activeAccountName: activeAccount?.accountName ?? null,
        games,
        friends,
        runningGames,
        libraryFolders,
        lastDownloadNotification: nextDownloadNotif,
        updatedAt: Date.now(),
      });
    } finally {
      this.refreshing = false;
    }
  }

  async onOpen(): Promise<ActionResult> {
    const res = await this.ensureSteamFocused();
    await this.refreshState(true);
    return res;
  }

  private async ensureSteamFocused(): Promise<ActionResult> {
    const running = await this.steamLibrary.isSteamRunning();
    if (!running) {
      await this.steamLibrary.launchSteam();
      return { ok: true, message: 'Abriendo Steam...' };
    }

    // steam://open/main restaura Steam incluso si está oculto en la bandeja del sistema
    const focused = await this.windowControl.focusWindowByTitle(['Steam']);
    if (!focused) {
      await this.steamLibrary.openSteamUri('steam://open/main');
      await this.windowControl.focusWindowByProcess(['steamwebhelper', 'steam']);
    }
    return { ok: true, message: 'Steam enfocado' };
  }

  async executeAction(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<ActionResult> {
    const steamAction = action as SteamActionType;

    switch (steamAction) {
      case 'focus':
        return this.ensureSteamFocused();

      case 'refresh_library':
        await this.refreshState(true);
        return {
          ok: true,
          message: `${this.state.games.length} juegos encontrados en tu biblioteca`,
        };

      case 'launch_game': {
        const appId = typeof payload.appId === 'string' ? payload.appId.trim() : '';
        if (!appId) {
          return { ok: false, error: 'Falta appId del juego' };
        }
        const game = this.state.games.find((g) => g.appId === appId);
        await this.steamLibrary.launchGame(appId);
        setTimeout(() => {
          this.refreshState(false).catch(() => {});
        }, 3500);
        return {
          ok: true,
          message: `Iniciando ${game ? game.name : `juego #${appId}`}...`,
        };
      }

      case 'install_game': {
        const appId = typeof payload.appId === 'string' ? payload.appId.trim() : '';
        const libraryIndex =
          typeof payload.libraryIndex === 'number' && Number.isFinite(payload.libraryIndex)
            ? payload.libraryIndex
            : undefined;
        if (!appId) {
          return { ok: false, error: 'Falta appId del juego para descargar' };
        }
        const game = this.state.games.find((g) => g.appId === appId);
        this.trackedDownloads.add(appId);
        await this.steamLibrary.installGame(appId, libraryIndex);
        if (libraryIndex === undefined) {
          await this.windowControl.focusWindowByTitle(['Steam']);
        }
        const folder =
          libraryIndex !== undefined
            ? (this.state.libraryFolders || []).find((f) => f.index === libraryIndex)
            : undefined;
        return {
          ok: true,
          message: `Descargando ${game ? game.name : `juego #${appId}`}${folder ? ` en ${folder.label}` : ''} en Steam`,
        };
      }

      case 'switch_account': {
        const accountName =
          typeof payload.accountName === 'string' ? payload.accountName.trim() : '';
        if (!accountName) {
          return { ok: false, error: 'Falta el perfil de Steam a seleccionar' };
        }
        const target = this.state.accounts.find(
          (a) => a.accountName.toLowerCase() === accountName.toLowerCase()
        );
        await this.steamLibrary.switchAccount(accountName);
        await this.refreshState(true);
        return {
          ok: true,
          message: `Cambiando Steam a ${target?.personaName || accountName}...`,
        };
      }

      case 'refresh_friends': {
        const active =
          this.state.accounts.find((a) => a.isActive) || this.state.accounts[0] || null;
        if (!active?.steamId64) {
          return { ok: false, error: 'No hay perfil de Steam activo' };
        }
        const friends = await this.steamLibrary.getFriends(active.steamId64);
        this.patchState({ friends, updatedAt: Date.now() });
        const onlineCount = friends.filter((f) => f.status !== 'offline').length;
        return {
          ok: true,
          message: `${friends.length} amigos (${onlineCount} en línea)`,
        };
      }

      case 'open_friend_chat': {
        const steamId64 = typeof payload.steamId64 === 'string' ? payload.steamId64.trim() : '';
        if (!steamId64) return { ok: false, error: 'Falta steamId64 del amigo' };
        await this.steamLibrary.openFriendChat(steamId64);
        return { ok: true, message: 'Chat abierto en Steam' };
      }

      case 'send_friend_message': {
        const steamId64 = typeof payload.steamId64 === 'string' ? payload.steamId64.trim() : '';
        const message = typeof payload.message === 'string' ? payload.message.trim() : '';
        if (!steamId64 || !message) {
          return { ok: false, error: 'Selecciona un amigo y escribe un mensaje' };
        }
        const friend = this.state.friends.find((f) => f.steamId64 === steamId64);
        await this.steamLibrary.sendFriendMessage(steamId64, message);
        return {
          ok: true,
          message: `Mensaje enviado a ${friend?.name || 'tu amigo'}`,
        };
      }

      case 'close_game': {
        let appId = typeof payload.appId === 'string' ? payload.appId.trim() : '';
        if (!appId) {
          // Si no se envía appId, cerrar el primer juego activo
          await this.refreshState(false);
          appId = this.state.runningGames[0]?.appId ?? '';
        }
        if (!appId) {
          return { ok: false, error: 'No hay ningún juego de Steam en ejecución' };
        }

        const game = this.state.games.find((g) => g.appId === appId);
        const res = await this.steamLibrary.closeGame(appId, this.state.games);
        await this.refreshState(false);

        if (!res.closed) {
          return {
            ok: false,
            error: `No se encontró el proceso activo de ${game ? game.name : `juego #${appId}`}`,
          };
        }

        return {
          ok: true,
          message: `${game ? game.name : 'Juego'} cerrado`,
        };
      }

      case 'open_library':
        await this.refreshState(true);
        await this.steamLibrary.openSteamUri('steam://open/games');
        await this.windowControl.focusWindowByTitle(['Steam']);
        return {
          ok: true,
          message: `Biblioteca actualizada (${this.state.games.length} juegos)`,
        };

      case 'open_big_picture':
        await this.steamLibrary.openSteamUri('steam://open/bigpicture');
        return { ok: true, message: 'Modo Big Picture activado' };

      case 'open_store':
        await this.steamLibrary.openSteamUri('steam://store');
        await this.windowControl.focusWindowByTitle(['Steam']);
        return { ok: true, message: 'Tienda de Steam' };

      case 'open_downloads':
        await this.steamLibrary.openSteamUri('steam://open/downloads');
        await this.windowControl.focusWindowByTitle(['Steam']);
        return { ok: true, message: 'Descargas de Steam' };

      case 'open_friends':
        await this.steamLibrary.openSteamUri('steam://open/friends');
        return { ok: true, message: 'Amigos y Chat de Steam' };

      case 'open_screenshots':
        await this.steamLibrary.openSteamUri('steam://open/screenshots');
        return { ok: true, message: 'Capturas de Steam' };

      case 'shutdown_steam':
        await this.steamLibrary.shutdownSteam();
        setTimeout(() => {
          this.refreshState(false).catch(() => {});
        }, 2500);
        return { ok: true, message: 'Cerrando Steam...' };

      case 'dismiss_download_notification':
        this.patchState({ lastDownloadNotification: null, updatedAt: Date.now() });
        return { ok: true, message: 'Notificación de descarga cerrada' };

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
        if (steamAction === 'search_mods') return this.mods.search(modsPayload);
        if (steamAction === 'install_mods') return this.mods.install(modsPayload);
        return this.mods.uninstall(modsPayload);
      }

      default:
        return { ok: false, error: `Acción no soportada en Steam: ${action}` };
    }
  }

  private resolveModsGameKey(payload: Record<string, unknown>): string {
    const rawKey = typeof payload.gameKey === 'string' ? payload.gameKey.trim() : '';
    let appId = '';
    if (rawKey.startsWith('steam:')) {
      appId = rawKey.slice('steam:'.length).trim();
    } else if (/^\d+$/.test(rawKey)) {
      appId = rawKey;
    }
    if (!appId && typeof payload.appId === 'string') {
      appId = payload.appId.trim();
    }
    return appId ? `steam:${appId}` : '';
  }

  private resolveModsGame(gameKey: string): ModGameContext | null {
    if (!gameKey.startsWith('steam:')) return null;
    const appId = gameKey.slice('steam:'.length);
    const game = this.state.games.find((g) => g.appId === appId);
    if (!game || !game.installed || !game.installDir || !game.libraryPath) return null;
    const gameDir = joinWindowsPath(game.libraryPath, 'steamapps', 'common', game.installDir);
    return {
      gameKey,
      gameId: game.appId,
      gameName: game.name,
      gameDir,
      modsDir: joinWindowsPath(gameDir, 'mods'),
      platform: 'steam',
    };
  }
}
