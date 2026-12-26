import type { ModsState } from './mods.js';

export type PlayniteActionType =
  | 'refresh_library'
  | 'launch_game'
  | 'close_game'
  | 'focus_desktop'
  | 'focus_fullscreen'
  | 'search_mods'
  | 'install_mods'
  | 'uninstall_mod';

export interface PlayniteGame {
  id: string;
  name: string;
  source: string;
  platform: string;
  installed: boolean;
  installDir: string;
  playtimeMinutes: number;
  running: boolean;
  coverPath?: string;
}

export interface PlayniteState {
  installed: boolean;
  running: boolean;
  libraryExported: boolean;
  sources: string[];
  games: PlayniteGame[];
  runningGames: PlayniteGame[];
  mods: ModsState | null;
  updatedAt: number;
}

export const INITIAL_PLAYNITE_STATE: PlayniteState = {
  installed: false,
  running: false,
  libraryExported: false,
  sources: [],
  games: [],
  runningGames: [],
  mods: null,
  updatedAt: 0,
};
