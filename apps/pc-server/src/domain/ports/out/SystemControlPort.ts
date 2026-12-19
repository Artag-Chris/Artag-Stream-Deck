export interface AudioStateSnapshot {
  volume: number;
  muted: boolean;
  micMuted: boolean;
}

export interface SystemControlPort {
  getAudioState(): Promise<AudioStateSnapshot>;
  setMasterVolume(volume: number): Promise<AudioStateSnapshot>;
  adjustMasterVolume(delta: number): Promise<AudioStateSnapshot>;
  toggleMasterMute(): Promise<AudioStateSnapshot>;
  toggleMicMute(): Promise<AudioStateSnapshot>;
  openTarget(target: string): Promise<void>;
  /** Apaga las pantallas del PC (se encienden al mover/teclear). */
  monitorsOff(): Promise<void>;
  minimizeAll(): Promise<void>;
  closeActiveWindow(): Promise<void>;
  emptyRecycleBin(): Promise<void>;
  lockPc(): Promise<void>;
  sleepPc(): Promise<void>;
  restartPc(): Promise<void>;
  shutdownPc(): Promise<void>;
  scheduleShutdown(minutes: number): Promise<void>;
  cancelShutdown(): Promise<void>;
  restartSunshine(): Promise<void>;
}
