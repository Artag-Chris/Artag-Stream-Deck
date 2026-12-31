export type CamerasActionType =
  | 'refresh'
  | 'upsert_camera'
  | 'delete_camera'
  | 'set_armed'
  | 'set_all_armed'
  | 'clear_events'
  | 'open_in_pc_browser'
  | 'configure_relay'
  | 'register_remote_node'
  | 'set_remote_node'
  | 'rename_remote_node'
  | 'delete_remote_node'
  | 'report_remote_node_telemetry';

export type RemoteCameraResolution = '480p' | '720p' | '1080p' | '4k';

export type RemoteCameraFacing = 'environment' | 'user';

export type RemoteCameraEngine = 'jpeg' | 'h264';

export interface RemoteCameraNode {
  id: string;
  name: string;
  enabled: boolean;
  resolution: RemoteCameraResolution;
  facing: RemoteCameraFacing;
  fps: number;
  quality: number;
  engine: RemoteCameraEngine;
  torch: boolean;
  online: boolean;
  streaming: boolean;
  temperatureC: number | null;
  batteryPercent: number | null;
  lastSeenAt: number;
  warning: string;
}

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
  remoteNodes: RemoteCameraNode[];
  events: CameraMotionEvent[];
  lastMotionNotification: CameraMotionNotification | null;
  armedCount: number;
  relayConnected: boolean;
  relayUrl: string;
  updatedAt: number;
}

export const INITIAL_CAMERAS_STATE: CamerasState = {
  cameras: [],
  remoteNodes: [],
  events: [],
  lastMotionNotification: null,
  armedCount: 0,
  relayConnected: false,
  relayUrl: '',
  updatedAt: 0,
};
