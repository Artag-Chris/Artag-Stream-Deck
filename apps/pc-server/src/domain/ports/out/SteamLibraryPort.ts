import type { RunningSteamGame, SteamAccount, SteamGame } from '@artag/contracts';

export interface SteamLibraryPort {
  isSteamRunning(): Promise<boolean>;
  getAccounts(): Promise<SteamAccount[]>;
  getInstalledGames(steam3Id?: string): Promise<SteamGame[]>;
  getRunningGames(games: SteamGame[]): Promise<RunningSteamGame[]>;
  switchAccount(accountName: string): Promise<void>;
  launchSteam(): Promise<void>;
  openSteamUri(uri: string): Promise<void>;
  launchGame(appId: string): Promise<void>;
  installGame(appId: string): Promise<void>;
  closeGame(appId: string, games: SteamGame[]): Promise<{ closed: boolean; count: number }>;
  shutdownSteam(): Promise<void>;
}
