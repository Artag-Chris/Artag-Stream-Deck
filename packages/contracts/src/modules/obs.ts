export interface ObsScene {
  name: string;
  index: number;
}

export interface ObsAudioInput {
  name: string;
  kind: string;
  muted: boolean;
  volumeMul: number; // 0..1 linear multiplier
  volumeDb: number;  // dB value from OBS
}

export interface ObsTransition {
  name: string;
  configurable: boolean;
}

export interface ObsStats {
  activeFps: number;
  cpuUsage: number;
  memoryUsageMb: number;
  availableDiskSpaceMb: number;
  renderSkippedFrames: number;
  outputSkippedFrames: number;
}

export interface ObsState {
  installed: boolean;
  running: boolean;
  connected: boolean;
  wsEnabled: boolean;
  obsVersion: string | null;
  lastError: string | null;
  currentScene: string | null;
  scenes: ObsScene[];
  streaming: boolean;
  streamTimecode: string;
  recording: boolean;
  recordPaused: boolean;
  recordTimecode: string;
  virtualCamActive: boolean;
  currentTransition: string | null;
  transitionDurationMs: number;
  transitions: ObsTransition[];
  audioInputs: ObsAudioInput[];
  stats: ObsStats | null;
}

export const INITIAL_OBS_STATE: ObsState = {
  installed: false,
  running: false,
  connected: false,
  wsEnabled: false,
  obsVersion: null,
  lastError: null,
  currentScene: null,
  scenes: [],
  streaming: false,
  streamTimecode: '00:00:00',
  recording: false,
  recordPaused: false,
  recordTimecode: '00:00:00',
  virtualCamActive: false,
  currentTransition: null,
  transitionDurationMs: 300,
  transitions: [],
  audioInputs: [],
  stats: null,
};
