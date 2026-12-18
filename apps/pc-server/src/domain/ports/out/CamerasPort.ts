import type { CameraItem, CamerasState, CameraStreamMode } from '@artag/contracts';

export interface UpsertCameraInput {
  id?: string;
  name: string;
  url: string;
  streamName?: string;
  rawStreamName?: string;
  preferredMode?: CameraStreamMode;
  motionArmed?: boolean;
  sensitivity?: number;
  cooldownSec?: number;
}

export interface CamerasPort {
  getSnapshot(): Promise<CamerasState>;
  upsertCamera(input: UpsertCameraInput): Promise<CameraItem>;
  deleteCamera(id: string): Promise<void>;
  setArmed(id: string, armed: boolean): Promise<void>;
  setAllArmed(armed: boolean): Promise<void>;
  clearEvents(): Promise<void>;
  configureRelay(url: string, token: string): Promise<boolean>;
  dispose(): void;
}
