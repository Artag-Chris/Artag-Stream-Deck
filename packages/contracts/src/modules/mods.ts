export type ModSource = 'gamebanana' | 'direct';
export type ModTargetMode = 'auto' | 'mods' | 'root' | 'custom';

export interface ModSearchResult {
  id: string;
  source: ModSource;
  name: string;
  author: string;
  summary: string;
  imageUrl: string;
  pageUrl: string;
  downloads?: number;
  likes?: number;
  views?: number;
  version?: string;
  gameName?: string;
}

export interface ModSearchState {
  requestId: string;
  gameKey: string;
  gameName: string;
  source: ModSource;
  query: string;
  status: 'searching' | 'done' | 'error';
  results: ModSearchResult[];
  resolvedGameId?: string;
  resolvedGameName?: string;
  globalSearch?: boolean;
  /** true cuando no existe una ficha exacta del juego en la fuente y se evita buscar mods de otros juegos */
  gameUnmatched?: boolean;
  error?: string;
  updatedAt: number;
}

export type ModInstallStatus =
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'extracting'
  | 'installed'
  | 'error';

export interface ModInstallJob {
  id: string;
  source: ModSource;
  modId: string;
  name: string;
  status: ModInstallStatus;
  progress?: number;
  message?: string;
  fileName?: string;
  targetDir?: string;
}

export interface InstalledMod {
  id: string;
  source: ModSource;
  modId: string;
  name: string;
  author?: string;
  version?: string;
  fileName?: string;
  installedAt: number;
  targetDir: string;
  gameKey: string;
}

export interface ModsState {
  gameKey: string;
  gameName: string;
  source: ModSource;
  search: ModSearchState | null;
  installs: ModInstallJob[];
  installed: InstalledMod[];
  updatedAt: number;
}
