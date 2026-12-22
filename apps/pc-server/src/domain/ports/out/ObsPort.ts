import type { ObsState } from '@artag/contracts';

export type ObsStateListener = (state: ObsState) => void;

export interface ObsPort {
  isInstalled(): boolean;
  getSnapshot(): ObsState;
  subscribe(listener: ObsStateListener): () => void;
  start(): void;
  refresh(): Promise<ObsState>;
  launchObs(): Promise<void>;
  setCurrentScene(sceneName: string): Promise<void>;
  toggleStream(): Promise<boolean>;
  toggleRecord(): Promise<boolean>;
  togglePauseRecord(): Promise<boolean>;
  toggleVirtualCam(): Promise<boolean>;
  setTransition(transitionName: string): Promise<void>;
  setTransitionDuration(durationMs: number): Promise<void>;
  setInputMute(inputName: string, muted: boolean): Promise<void>;
  setInputVolume(inputName: string, volumeMul: number): Promise<void>;
  dispose(): void;
}
