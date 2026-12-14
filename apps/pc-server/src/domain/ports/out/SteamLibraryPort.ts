import type { RunningSteamGame, SteamGame } from '@artag/contracts';

export interface SteamLibraryPort {
  isSteamRunning(): Promise<boolean>;
  getInstalledGames(): Promise<SteamGame[]>;
  getRunningGames(games: SteamGame[]): Promise<RunningSteamGame[]>;
  launchSteam(): Promise<void>;
  openSteamUri(uri: string): Promise<void>;
  launchGame(appId: string): Promise<void>;
  installGame(appId: string): Promise<void>;
  closeGame(appId: string, games: SteamGame[]): Promise<{ closed: boolean; count: number }>;
  shutdownSteam(): Promise<void>;
}
