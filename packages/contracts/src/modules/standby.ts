export type StandbyMode = 'clock' | 'wallpaper' | 'ambient';

export type StandbyClockStyle = 'minimal' | 'flip' | 'analog';

export type StandbyAmbientPreset = 'warm' | 'cyber' | 'night_red' | 'rainbow' | 'custom';

export type StandbyAmbientEffect = 'solid' | 'breathe' | 'cycle';

export type StandbyCameraResolution = '480p' | '720p' | '1080p' | '4k';

export type StandbyCameraFacing = 'environment' | 'user';

export type StandbyActionType =
  | 'refresh'
  | 'update_config'
  | 'set_mode'
  | 'set_ambient'
  | 'set_camera'
  | 'search_wallpapers'
  | 'apply_wallpaper'
  | 'fetch_bing_daily'
  | 'random_wallpaper'
  | 'delete_wallpaper'
  | 'trigger_alert_pulse'
  | 'clear_alert_pulse'
  | 'report_telemetry'
  | 'wake';

export type StandbyWallpaperSource = 'wallhaven' | 'bing' | 'local';

export interface StandbyWallpaperItem {
  id: string;
  source: StandbyWallpaperSource;
  title: string;
  thumbUrl: string;
  imageUrl: string;
  localFile?: string;
}

export interface StandbyConfig {
  mode: StandbyMode;
  clockStyle: StandbyClockStyle;
  wallpaperUrl: string;
  wallpaperDim: number;
  wallpaperBlur: number;
  wallpaperRotateMinutes: number;
  ambientPreset: StandbyAmbientPreset;
  ambientColor: string;
  ambientEffect: StandbyAmbientEffect;
  brightness: number;
  nightModeEnabled: boolean;
  nightStart: string;
  nightEnd: string;
  nightBrightness: number;
  pixelShiftEnabled: boolean;
  autoOffMinutes: number;
  reactToDeckAlerts: boolean;
  batteryAlertPercent: number;
  cameraEnabled: boolean;
  cameraResolution: StandbyCameraResolution;
  cameraFacing: StandbyCameraFacing;
  cameraFps: number;
  cameraQuality: number;
}

export interface StandbyTelemetry {
  deviceId: string;
  deviceName: string;
  batteryPercent: number | null;
  charging: boolean;
  temperatureC: number | null;
  lastSeenAt: number;
}

export interface StandbyAlertPulse {
  color: string;
  label: string;
  expiresAt: number;
}

export interface StandbyState {
  config: StandbyConfig;
  telemetry: StandbyTelemetry | null;
  activeAlertPulse: StandbyAlertPulse | null;
  batteryWarning: string;
  wallpapers: StandbyWallpaperItem[];
  wallpaperSearchResults: StandbyWallpaperItem[];
  wallpaperLoading: boolean;
  wallpaperError: string;
  wakeNonce: number;
  updatedAt: number;
}

export const STANDBY_AMBIENT_PRESETS: Record<
  Exclude<StandbyAmbientPreset, 'custom'>,
  { label: string; color: string; effect: StandbyAmbientEffect }
> = {
  warm: { label: 'Cálida', color: '#ff9e44', effect: 'solid' },
  cyber: { label: 'Cyber', color: '#06b6d4', effect: 'breathe' },
  night_red: { label: 'Roja noche', color: '#dc2626', effect: 'solid' },
  rainbow: { label: 'Arcoíris suave', color: '#8b5cf6', effect: 'cycle' },
};

export const INITIAL_STANDBY_CONFIG: StandbyConfig = {
  mode: 'clock',
  clockStyle: 'minimal',
  wallpaperUrl: '',
  wallpaperDim: 40,
  wallpaperBlur: 0,
  wallpaperRotateMinutes: 0,
  ambientPreset: 'warm',
  ambientColor: '#ff9e44',
  ambientEffect: 'solid',
  brightness: 60,
  nightModeEnabled: true,
  nightStart: '23:00',
  nightEnd: '07:00',
  nightBrightness: 15,
  pixelShiftEnabled: true,
  autoOffMinutes: 0,
  reactToDeckAlerts: true,
  batteryAlertPercent: 80,
  cameraEnabled: false,
  cameraResolution: '720p',
  cameraFacing: 'environment',
  cameraFps: 24,
  cameraQuality: 66,
};

export const INITIAL_STANDBY_STATE: StandbyState = {
  config: { ...INITIAL_STANDBY_CONFIG },
  telemetry: null,
  activeAlertPulse: null,
  batteryWarning: '',
  wallpapers: [],
  wallpaperSearchResults: [],
  wallpaperLoading: false,
  wallpaperError: '',
  wakeNonce: 0,
  updatedAt: 0,
};
