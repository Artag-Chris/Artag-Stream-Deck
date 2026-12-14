export type SteamActionType =
  | 'focus'
  | 'refresh_library'
  | 'launch_game'
  | 'install_game'
  | 'close_game'
  | 'switch_account'
  | 'refresh_friends'
  | 'open_friend_chat'
  | 'send_friend_message'
  | 'open_library'
  | 'open_big_picture'
  | 'open_store'
  | 'open_downloads'
  | 'open_friends'
  | 'open_screenshots'
  | 'shutdown_steam';

export interface SteamAccount {
  steamId64: string;
  steam3Id: string;
  accountName: string;
  personaName: string;
  isActive: boolean;
}

export type SteamFriendStatus = 'in-game' | 'online' | 'offline';

export interface SteamFriend {
  steamId64: string;
  name: string;
  avatar: string;
  status: SteamFriendStatus;
  statusText: string;
}

export interface SteamGame {
  appId: string;
  name: string;
  installDir: string;
  libraryPath: string;
  sizeGb: string;
  lastPlayed: number;
  playtimeMin: number;
  headerImage: string;
  installed: boolean;
  isRunning: boolean;
}

export interface RunningSteamGame {
  appId: string;
  name: string;
  pid: number;
  processName: string;
}

export interface SteamLibraryFolder {
  index: number;
  path: string;
  drive: string;
  label: string;
  freeGb: number;
  totalGb: number;
}

export interface SteamState {
  steamRunning: boolean;
  accounts: SteamAccount[];
  activeAccountName: string | null;
  games: SteamGame[];
  friends: SteamFriend[];
  runningGames: RunningSteamGame[];
  libraryFolders?: SteamLibraryFolder[];
  updatedAt: number;
}

export const INITIAL_STEAM_STATE: SteamState = {
  steamRunning: false,
  accounts: [],
  activeAccountName: null,
  games: [],
  friends: [],
  runningGames: [],
  libraryFolders: [],
  updatedAt: 0,
};
