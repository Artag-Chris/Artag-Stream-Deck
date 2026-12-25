export type YouTubeActionType =
  | 'focus'
  | 'play_pause'
  | 'next'
  | 'previous'
  | 'seek_forward'
  | 'seek_backward'
  | 'volume_up'
  | 'volume_down'
  | 'volume_set'
  | 'mute_toggle'
  | 'fullscreen_toggle'
  | 'theater_toggle'
  | 'captions_toggle'
  | 'go_home'
  | 'search'
  | 'play_video'
  | 'switch_tab'
  | 'close_tab';

export interface YouTubeActionPayloadMap {
  focus: Record<string, never>;
  play_pause: Record<string, never>;
  next: Record<string, never>;
  previous: Record<string, never>;
  seek_forward: { seconds?: number };
  seek_backward: { seconds?: number };
  volume_up: { step?: number };
  volume_down: { step?: number };
  volume_set: { volume: number };
  mute_toggle: Record<string, never>;
  fullscreen_toggle: Record<string, never>;
  theater_toggle: Record<string, never>;
  captions_toggle: Record<string, never>;
  go_home: Record<string, never>;
  search: { query: string };
  play_video: { videoId?: string; url?: string };
  switch_tab: { tabId: number };
  close_tab: { tabId?: number };
}

export interface YouTubeTabInfo {
  tabId: number;
  windowId: number;
  title: string;
  active: boolean;
  audible: boolean;
}

export interface YouTubeVideoResult {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
  url: string;
}

export interface YouTubeState {
  connected: boolean;
  tabOpen: boolean;
  playing: boolean;
  title: string;
  channel: string;
  thumbnail: string;
  videoId: string | null;
  url: string | null;
  volume: number;
  muted: boolean;
  currentTime: number;
  duration: number;
  isFullscreen: boolean;
  isTheater: boolean;
  captionsEnabled: boolean;
  searchQuery: string;
  searchResults: YouTubeVideoResult[];
  tabs?: YouTubeTabInfo[];
  activeTabId?: number | null;
  updatedAt: number;
}

export const INITIAL_YOUTUBE_STATE: YouTubeState = {
  connected: false,
  tabOpen: false,
  playing: false,
  title: 'Sin reproducción activa',
  channel: 'YouTube',
  thumbnail: '',
  videoId: null,
  url: null,
  volume: 100,
  muted: false,
  currentTime: 0,
  duration: 0,
  isFullscreen: false,
  isTheater: false,
  captionsEnabled: false,
  searchQuery: '',
  searchResults: [],
  tabs: [],
  activeTabId: null,
  updatedAt: 0,
};
