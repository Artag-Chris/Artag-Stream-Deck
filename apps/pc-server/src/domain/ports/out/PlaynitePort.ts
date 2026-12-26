import type { PlayniteGame } from '@artag/contracts';

export interface PlayniteLibrarySnapshot {
  installed: boolean;
  running: boolean;
  libraryExported: boolean;
  sources: string[];
  games: PlayniteGame[];
}

export interface PlaynitePort {
  isInstalled(): boolean;
  getLibrarySnapshot(): Promise<PlayniteLibrarySnapshot>;
  launchGame(gameId: string): Promise<void>;
  openPlaynite(mode: 'desktop' | 'fullscreen'): Promise<void>;
  closeGame(gameId: string): Promise<void>;
}
