import type {
  RunningSteamGame,
  SteamAccount,
  SteamFriend,
  SteamGame,
  SteamLibraryFolder,
} from '@artag/contracts';

export interface SteamLibraryPort {
  isSteamRunning(): Promise<boolean>;
  getAccounts(): Promise<SteamAccount[]>;
  getInstalledGames(steam3Id?: string): Promise<SteamGame[]>;
  getLibraryFoldersInfo?(): Promise<SteamLibraryFolder[]>;
  getFriends(steamId64: string): Promise<SteamFriend[]>;
  getRunningGames(games: SteamGame[]): Promise<RunningSteamGame[]>;
  switchAccount(accountName: string): Promise<void>;
  openFriendChat(steamId64: string): Promise<void>;
  sendFriendMessage(steamId64: string, message: string): Promise<void>;
  launchSteam(): Promise<void>;
  openSteamUri(uri: string): Promise<void>;
  launchGame(appId: string): Promise<void>;
  installGame(appId: string, libraryIndex?: number): Promise<void>;
  closeGame(appId: string, games: SteamGame[]): Promise<{ closed: boolean; count: number }>;
  shutdownSteam(): Promise<void>;
}
