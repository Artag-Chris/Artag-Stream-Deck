export type MediaKeyName = 'play_pause' | 'next' | 'prev' | 'vol_up' | 'vol_down' | 'vol_mute';

export interface WindowControlPort {
  focusWindowByTitle(titleSubstrings: string[]): Promise<boolean>;
  focusWindowByProcess(processNames: string[]): Promise<boolean>;
  openUrl(url: string): Promise<void>;
  sendMediaKey(key: MediaKeyName): Promise<void>;
  dispose(): void;
}
