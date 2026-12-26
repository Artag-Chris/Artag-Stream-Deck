import type {
  InstalledMod,
  ModInstallJob,
  ModSearchResult,
  ModSource,
  ModTargetMode,
} from '@artag/contracts';

export interface ModGameContext {
  gameKey: string;
  gameId: string;
  gameName: string;
  gameDir: string;
  modsDir: string;
  platform: 'steam' | 'recomp' | 'playnite';
  /** Nombres alternativos (p. ej. nombre del port vs. título del juego) para resolver la ficha en la fuente. */
  searchAliases?: string[];
}

export interface ModSearchQuery {
  gameName: string;
  query: string;
  page?: number;
  perPage?: number;
  /** Nombres candidatos adicionales; se prueban en orden antes de usar gameName. */
  aliases?: string[];
}

export interface ModSearchOutcome {
  results: ModSearchResult[];
  resolvedGameId?: string;
  resolvedGameName?: string;
  globalSearch?: boolean;
  /** true cuando el juego no tiene ficha exacta en la fuente (no se buscan mods globales) */
  gameUnmatched?: boolean;
}

export type { ModTargetMode };

export interface ModInstallOptions {
  targetMode: ModTargetMode;
  customSubdir?: string;
}

export interface ModInstallProgress {
  status: ModInstallJob['status'];
  progress?: number;
  message?: string;
  fileName?: string;
  targetDir?: string;
  name?: string;
}

export interface ModDownloadInfo {
  source: ModSource;
  modId: string;
  name: string;
  author?: string;
  version?: string;
  fileName: string;
  downloadUrl: string;
  pageUrl?: string;
}

export interface ModsPort {
  search(source: ModSource, params: ModSearchQuery): Promise<ModSearchOutcome>;
  resolveDownload(source: ModSource, modId: string): Promise<ModDownloadInfo>;
  installMod(
    game: ModGameContext,
    download: ModDownloadInfo,
    options: ModInstallOptions,
    onProgress?: (progress: ModInstallProgress) => void
  ): Promise<InstalledMod>;
  listInstalled(gameKey: string): Promise<InstalledMod[]>;
  uninstallMod(gameKey: string, installedId: string): Promise<boolean>;
}
