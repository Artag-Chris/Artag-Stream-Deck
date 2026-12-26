import type {
  ActionResult,
  InstalledMod,
  ModInstallJob,
  ModSearchState,
  ModSource,
  ModsState,
} from '@artag/contracts';
import type {
  ModGameContext,
  ModInstallOptions,
} from '../../domain/ports/out/ModsPort.js';
import {
  GameModsService,
  MAX_DIRECT_URL_LENGTH,
  normalizeInstallOptions,
  normalizeModId,
  normalizeModSource,
  sanitizeSearchQuery,
} from './GameModsService.js';

const MAX_INSTALLS_KEPT = 16;
const MAX_BATCH_MODS = 25;

interface QueuedModInstall {
  jobId: string;
  source: ModSource;
  modId: string;
  name: string;
  options: ModInstallOptions;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Coordinador compartido por los módulos Steam y RecompLauncher para la gestión
 * de mods (búsqueda, instalación en cola con progreso y desinstalación).
 * Mantiene el estado `mods` que cada módulo publica en su propio estado.
 */
export class ModuleModsCoordinator {
  private current: ModsState | null = null;
  private searchSeq = 0;
  private readonly installsByGame = new Map<string, ModInstallJob[]>();
  private readonly installedByGame = new Map<string, InstalledMod[]>();
  private readonly queuesByGame = new Map<string, QueuedModInstall[]>();
  private readonly runningGames = new Set<string>();
  private readonly activeKeys = new Set<string>();

  constructor(
    private readonly service: GameModsService,
    private readonly resolveGame: (gameKey: string) => ModGameContext | null,
    private readonly emitState: (mods: ModsState | null) => void
  ) {}

  getCurrentState(): ModsState | null {
    return this.current;
  }

  private buildSnapshot(
    gameKey: string,
    gameName: string,
    source: ModSource,
    search: ModSearchState | null
  ): ModsState {
    return {
      gameKey,
      gameName,
      source,
      search,
      installs: (this.installsByGame.get(gameKey) || []).map((j) => ({ ...j })),
      installed: (this.installedByGame.get(gameKey) || []).slice(),
      updatedAt: Date.now(),
    };
  }

  private emitCurrent(gameKey: string): void {
    const cur = this.current;
    if (!cur || cur.gameKey !== gameKey) return;
    this.current = this.buildSnapshot(cur.gameKey, cur.gameName, cur.source, cur.search);
    this.emitState(this.current);
  }

  private setCurrent(
    gameKey: string,
    gameName: string,
    source: ModSource,
    search: ModSearchState | null
  ): void {
    this.current = this.buildSnapshot(gameKey, gameName, source, search);
    this.emitState(this.current);
  }

  async search(payload: Record<string, unknown>): Promise<ActionResult> {
    const gameKey = typeof payload.gameKey === 'string' ? payload.gameKey.trim() : '';
    const game = gameKey ? this.resolveGame(gameKey) : null;
    if (!game) {
      return { ok: false, error: 'Juego no encontrado para buscar mods' };
    }
    const source = normalizeModSource(payload.source) ?? 'gamebanana';
    const query = sanitizeSearchQuery(payload.query, source === 'direct' ? MAX_DIRECT_URL_LENGTH : undefined);
    const seq = ++this.searchSeq;
    const requestId = `${Date.now()}_${seq}`;

    const searching: ModSearchState = {
      requestId,
      gameKey,
      gameName: game.gameName,
      source,
      query,
      status: 'searching',
      results: [],
      updatedAt: Date.now(),
    };
    this.setCurrent(gameKey, game.gameName, source, searching);

    try {
      if (!this.installedByGame.has(gameKey)) {
        const installed = await this.service.listInstalled(gameKey).catch(() => [] as InstalledMod[]);
        if (!this.installedByGame.has(gameKey)) {
          this.installedByGame.set(gameKey, installed);
        }
      }
      if (seq !== this.searchSeq || this.current?.search?.requestId !== requestId) {
        return { ok: true, message: 'Búsqueda actualizada' };
      }

      const outcome = await this.service.search(game, source, query);
      if (seq !== this.searchSeq || this.current?.search?.requestId !== requestId) {
        return { ok: true, message: 'Búsqueda actualizada' };
      }

      const done: ModSearchState = {
        requestId,
        gameKey,
        gameName: game.gameName,
        source,
        query,
        status: 'done',
        results: outcome.results,
        resolvedGameId: outcome.resolvedGameId,
        resolvedGameName: outcome.resolvedGameName,
        globalSearch: outcome.globalSearch,
        gameUnmatched: outcome.gameUnmatched,
        updatedAt: Date.now(),
      };
      // Recargar instalados: puede haber cambiado desde fuera (p. ej. carpeta del juego)
      if (query === '' && !this.installedByGame.has(gameKey)) {
        this.installedByGame.set(gameKey, await this.service.listInstalled(gameKey).catch(() => []));
      }
      this.setCurrent(gameKey, game.gameName, source, done);
      return {
        ok: true,
        message:
          outcome.results.length > 0
            ? `${outcome.results.length} mods encontrados`
            : 'No se encontraron mods para este juego',
        data: { requestId, count: outcome.results.length },
      };
    } catch (err) {
      if (seq === this.searchSeq && this.current?.search?.requestId === requestId) {
        const failed: ModSearchState = {
          ...searching,
          status: 'error',
          error: errorMessage(err),
          updatedAt: Date.now(),
        };
        this.setCurrent(gameKey, game.gameName, source, failed);
      }
      return { ok: false, error: errorMessage(err) };
    }
  }

  install(payload: Record<string, unknown>): ActionResult {
    const gameKey = typeof payload.gameKey === 'string' ? payload.gameKey.trim() : '';
    const game = gameKey ? this.resolveGame(gameKey) : null;
    if (!game) {
      return { ok: false, error: 'Juego no encontrado para instalar mods' };
    }
    if (!game.gameDir || !game.gameDir.trim()) {
      return { ok: false, error: 'Instala el juego para aplicar mods' };
    }

    let options: ModInstallOptions;
    try {
      options = normalizeInstallOptions({
        targetMode: payload.targetMode,
        customSubdir: payload.customSubdir,
      });
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }

    let rawItems: unknown[] = [];
    if (Array.isArray(payload.mods) && payload.mods.length > 0) {
      rawItems = payload.mods;
    } else if (Array.isArray(payload.selection) && payload.selection.length > 0) {
      rawItems = payload.selection;
    } else if (Array.isArray(payload.items) && payload.items.length > 0) {
      rawItems = payload.items;
    } else if (Array.isArray(payload.modIds)) {
      rawItems = payload.modIds.map((id) => ({ source: 'gamebanana', modId: id }));
    }

    const selection: Array<{ source: ModSource; modId: string; name?: string }> = [];
    const seen = new Set<string>();
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      const source = normalizeModSource(rec.source) ?? 'gamebanana';
      const modId = normalizeModId(rec.modId, source);
      if (!modId) continue;
      const key = `${source}:${modId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const name =
        typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, 120) : undefined;
      selection.push({ source, modId, name });
      if (selection.length >= MAX_BATCH_MODS) break;
    }
    if (selection.length === 0) {
      return { ok: false, error: 'Selecciona al menos un mod para instalar' };
    }

    const installs = this.installsByGame.get(gameKey) || [];
    const queue = this.queuesByGame.get(gameKey) || [];
    let queued = 0;
    for (const item of selection) {
      const jobId = `${item.source}:${item.modId}`;
      const activeKey = `${gameKey}|${jobId}`;
      if (this.activeKeys.has(activeKey)) continue;
      this.activeKeys.add(activeKey);
      const job: ModInstallJob = {
        id: jobId,
        source: item.source,
        modId: item.modId,
        name: item.name || `Mod ${item.modId}`,
        status: 'queued',
        progress: 0,
        message: 'En cola...',
      };
      // Reinstalar reemplaza el trabajo anterior del mismo mod en la lista
      const previousIdx = installs.findIndex((j) => j.id === jobId);
      if (previousIdx >= 0) installs.splice(previousIdx, 1);
      installs.push(job);
      queue.push({
        jobId,
        source: item.source,
        modId: item.modId,
        name: job.name,
        options,
      });
      queued++;
    }

    if (queued === 0) {
      return { ok: false, error: 'Los mods seleccionados ya se están instalando' };
    }

    if (installs.length > MAX_INSTALLS_KEPT) {
      const active = new Set(
        Array.from(this.activeKeys)
          .filter((k) => k.startsWith(`${gameKey}|`))
          .map((k) => k.slice(gameKey.length + 1))
      );
      const trimmed: ModInstallJob[] = [];
      for (let i = installs.length - 1; i >= 0; i--) {
        const job = installs[i];
        if (trimmed.length < MAX_INSTALLS_KEPT || active.has(job.id)) {
          trimmed.unshift(job);
        }
      }
      installs.splice(0, installs.length, ...trimmed);
    }

    this.installsByGame.set(gameKey, installs);
    this.queuesByGame.set(gameKey, queue);

    const source = (this.current?.source ?? selection[0].source) as ModSource;
    if (this.current?.gameKey === gameKey) {
      this.emitCurrent(gameKey);
    } else {
      this.setCurrent(gameKey, game.gameName, source, null);
    }

    void this.processQueue(gameKey);
    return {
      ok: true,
      message: `Instalando ${queued} ${queued === 1 ? 'mod' : 'mods'} en ${game.gameName}...`,
      data: { queued },
    };
  }

  private async processQueue(gameKey: string): Promise<void> {
    if (this.runningGames.has(gameKey)) return;
    this.runningGames.add(gameKey);
    try {
      for (;;) {
        const queue = this.queuesByGame.get(gameKey);
        const task = queue?.shift();
        if (!task) break;
        const activeKey = `${gameKey}|${task.jobId}`;
        try {
          const game = this.resolveGame(gameKey);
          if (!game) {
            this.updateJob(gameKey, task.jobId, {
              status: 'error',
              message: 'La carpeta del juego ya no existe',
            });
            continue;
          }
          this.updateJob(gameKey, task.jobId, {
            status: 'resolving',
            progress: 0,
            message: 'Resolviendo descarga...',
          });
          const installed = await this.service.install(
            game,
            task.source,
            task.modId,
            task.options,
            (progress) => {
              this.updateJob(gameKey, task.jobId, {
                status: progress.status,
                progress: progress.progress,
                message: progress.message,
                fileName: progress.fileName,
                targetDir: progress.targetDir,
                name: progress.name || task.name,
              });
            }
          );
          const list = this.installedByGame.get(gameKey) || [];
          this.installedByGame.set(gameKey, [
            installed,
            ...list.filter((m) => m.id !== installed.id),
          ]);
          this.updateJob(gameKey, task.jobId, {
            status: 'installed',
            progress: 100,
            name: installed.name,
            fileName: installed.fileName,
            targetDir: installed.targetDir,
            message: `Instalado en ${installed.targetDir}`,
          });
        } catch (err) {
          this.updateJob(gameKey, task.jobId, {
            status: 'error',
            message: errorMessage(err),
          });
        } finally {
          this.activeKeys.delete(activeKey);
        }
      }
    } finally {
      this.runningGames.delete(gameKey);
    }
  }

  private updateJob(gameKey: string, jobId: string, patch: Partial<ModInstallJob>): void {
    const installs = this.installsByGame.get(gameKey);
    if (installs) {
      const idx = installs.findIndex((j) => j.id === jobId);
      if (idx >= 0) {
        const next: ModInstallJob = { ...installs[idx], ...patch };
        for (const key of Object.keys(next) as Array<keyof ModInstallJob>) {
          if (next[key] === undefined) delete next[key];
        }
        installs[idx] = next;
      }
    }
    if (this.current?.gameKey === gameKey) {
      this.emitCurrent(gameKey);
    }
  }

  async uninstall(payload: Record<string, unknown>): Promise<ActionResult> {
    const gameKey = typeof payload.gameKey === 'string' ? payload.gameKey.trim() : '';
    const game = gameKey ? this.resolveGame(gameKey) : null;
    if (!game) {
      return { ok: false, error: 'Juego no encontrado' };
    }
    let installedId = typeof payload.installedId === 'string' ? payload.installedId.trim() : '';
    if (!installedId) {
      const source = normalizeModSource(payload.source);
      const modId = source ? normalizeModId(payload.modId, source) : null;
      if (source && modId) installedId = `${source}:${modId}`;
    }
    if (!installedId) {
      return { ok: false, error: 'Falta el mod a desinstalar' };
    }
    if (this.activeKeys.has(`${gameKey}|${installedId}`)) {
      return { ok: false, error: 'Espera a que termine la instalación de este mod' };
    }
    try {
      const removed = await this.service.uninstall(gameKey, installedId);
      if (!removed) {
        return { ok: false, error: 'El mod no está instalado en este juego' };
      }
      const refreshed = await this.service.listInstalled(gameKey).catch(() => null);
      this.installedByGame.set(
        gameKey,
        refreshed ?? (this.installedByGame.get(gameKey) || []).filter((m) => m.id !== installedId)
      );
      this.installsByGame.set(
        gameKey,
        (this.installsByGame.get(gameKey) || []).filter((j) => j.id !== installedId)
      );
      if (this.current?.gameKey === gameKey) {
        this.emitCurrent(gameKey);
      }
      return { ok: true, message: 'Mod desinstalado' };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  }
}
