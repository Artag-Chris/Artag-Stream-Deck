import type { ModsState } from './mods.js';

export interface LauncherProfile {
  loggedIn: boolean;
  username: string;
  avatarUrl?: string;
  subtitle?: string;
}

export type RecompActionType =
  | 'focus'
  | 'refresh_library'
  | 'launch_game'
  | 'close_game'
  | 'open_mods'
  | 'open_saves'
  | 'open_games_folder'
  | 'open_catalog_game'
  | 'shutdown_launcher'
  | 'search_mods'
  | 'install_mods'
  | 'uninstall_mod';

export interface RecompGame {
  id: string;
  name: string;
  gameTitle: string;
  origin: string;
  version: string;
  coverImage: string;
  installPath: string;
  exePath: string;
  launchArgs: string[];
  sizeMb: number;
  playedMins: number;
  lastPlayed: number;
  installed: boolean;
  isRunning: boolean;
  hasModsFolder: boolean;
  hasSavesFolder: boolean;
}

export interface RunningRecompGame {
  id: string;
  name: string;
  pid: number;
  processName: string;
}

export interface RecompState {
  launcherRunning: boolean;
  profile: LauncherProfile;
  installedGames: RecompGame[];
  catalogGames: RecompGame[];
  runningGames: RunningRecompGame[];
  mods?: ModsState | null;
  updatedAt: number;
}

export const INITIAL_RECOMP_STATE: RecompState = {
  launcherRunning: false,
  profile: {
    loggedIn: false,
    username: 'Invitado',
  },
  installedGames: [],
  catalogGames: [],
  runningGames: [],
  mods: null,
  updatedAt: 0,
};
