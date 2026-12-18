export type CamerasActionType =
  | 'refresh'
  | 'upsert_camera'
  | 'delete_camera'
  | 'set_armed'
  | 'set_all_armed'
  | 'clear_events'
  | 'open_in_pc_browser'
  | 'configure_relay';

export type CameraStreamMode = 'webrtc' | 'mjpeg';

export type CameraWatchStatus = 'idle' | 'watching' | 'reconnecting';

export interface CameraItem {
  id: string;
  name: string;
  url: string;
  streamName: string;
  rawStreamName: string;
  preferredMode: CameraStreamMode;
  motionArmed: boolean;
  sensitivity: number;
  cooldownSec: number;
  lastMotionAt: number;
  status: CameraWatchStatus;
}

export interface CameraMotionEvent {
  id: string;
  cameraId: string;
  cameraName: string;
  score: number;
  detectedAt: number;
  snapshotId: string;
}

export interface CameraMotionNotification {
  id: string;
  cameraId: string;
  cameraName: string;
  score: number;
  detectedAt: number;
  snapshotId: string;
}

export interface CamerasState {
  cameras: CameraItem[];
  events: CameraMotionEvent[];
  lastMotionNotification: CameraMotionNotification | null;
  armedCount: number;
  relayConnected: boolean;
  relayUrl: string;
  updatedAt: number;
}

export const INITIAL_CAMERAS_STATE: CamerasState = {
  cameras: [],
  events: [],
  lastMotionNotification: null,
  armedCount: 0,
  relayConnected: false,
  relayUrl: '',
  updatedAt: 0,
};
