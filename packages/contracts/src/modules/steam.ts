export type SteamActionType =
  | 'focus'
  | 'refresh_library'
  | 'launch_game'
  | 'install_game'
  | 'close_game'
  | 'open_library'
  | 'open_big_picture'
  | 'open_store'
  | 'open_downloads'
  | 'open_friends'
  | 'open_screenshots'
  | 'shutdown_steam';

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

export interface SteamState {
  steamRunning: boolean;
  games: SteamGame[];
  runningGames: RunningSteamGame[];
  updatedAt: number;
}

export const INITIAL_STEAM_STATE: SteamState = {
  steamRunning: false,
  games: [],
  runningGames: [],
  updatedAt: 0,
};
