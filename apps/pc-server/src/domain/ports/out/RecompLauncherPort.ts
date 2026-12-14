import type { LauncherProfile, RecompGame, RunningRecompGame } from '@artag/contracts';

export interface RecompLauncherPort {
  isLauncherRunning(): Promise<boolean>;
  getProfile(): Promise<LauncherProfile>;
  getLibraryAndCatalog(): Promise<{ installed: RecompGame[]; catalog: RecompGame[] }>;
  getRunningGames(installedGames: RecompGame[]): Promise<RunningRecompGame[]>;
  launchLauncher(): Promise<void>;
  shutdownLauncher(): Promise<void>;
  launchGame(game: RecompGame): Promise<void>;
  closeGame(game: RecompGame): Promise<{ closed: boolean; count: number }>;
  openFolder(folderPath: string): Promise<void>;
  getDefaultGamesFolder(): string;
  getSavesRootFolder(): string;
}
