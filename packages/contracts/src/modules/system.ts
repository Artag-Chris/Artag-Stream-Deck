export type SystemActionType =
  | 'volume_set'
  | 'volume_up'
  | 'volume_down'
  | 'mute_toggle'
  | 'mic_mute_toggle'
  | 'open_sound_settings'
  | 'open_display_settings'
  | 'monitors_off'
  | 'open_taskmgr'
  | 'open_explorer'
  | 'open_terminal'
  | 'screenshot'
  | 'screenshots_list'
  | 'open_screenshots_folder'
  | 'desktop_input'
  | 'minimize_all'
  | 'close_active_window'
  | 'privacy_mode'
  | 'focus_browser'
  | 'close_browser_tabs'
  | 'close_other_browser_tabs'
  | 'empty_recycle_bin'
  | 'lock_pc'
  | 'sleep_pc'
  | 'restart_pc'
  | 'shutdown_pc'
  | 'schedule_shutdown'
  | 'cancel_shutdown'
  | 'restart_sunshine'
  | 'refresh_hardware'
  | 'fs_roots'
  | 'fs_list'
  | 'fs_mkdir'
  | 'fs_rename'
  | 'fs_move'
  | 'fs_copy'
  | 'fs_delete'
  | 'fs_open_on_pc';

export interface FileRootEntry {
  label: string;
  path: string;
  kind: 'drive' | 'folder';
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modifiedAt: number;
}

export interface DiskInfo {
  drive: string;
  label: string;
  usedGb: number;
  freeGb: number;
  totalGb: number;
  usedPercent: number;
}

export interface PcSpecs {
  hostname: string;
  osVersion: string;
  cpuModel: string;
  cpuCores: number;
  gpuModel: string;
  gpuVramTotalMb: number;
  ramTotalGb: number;
  ip: string;
}

export interface HardwareMetrics {
  cpuPercent: number;
  cpuTempC: number | null;
  ramUsedGb: number;
  ramTotalGb: number;
  ramPercent: number;
  gpuPercent: number | null;
  gpuTempC: number | null;
  gpuVramUsedMb: number | null;
  gpuVramTotalMb: number | null;
  gpuPowerW: number | null;
  disks: DiskInfo[];
  uptimeMin: number;
}

export interface GamingHudState {
  activeGameName: string | null;
  activeSource: 'steam' | 'recomp' | 'window' | null;
  fps: number | null;
  frametimeMs: number | null;
  fpsAvailable: boolean;
  history: Array<{
    ts: number;
    cpu: number;
    gpu: number;
    gpuTemp: number;
    fps: number | null;
  }>;
}

export interface ScreenshotInfo {
  /** Nombre del archivo PNG original (también sirve como id para /api/screenshots/:id) */
  id: string;
  /** Nombre de la miniatura JPEG (normalmente el mismo id con .thumb.jpg) */
  thumbId: string;
  capturedAt: number;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Acciones de entrada del escritorio remoto. Las coordenadas `x`/`y` son
 * normalizadas (0..1) respecto a la pantalla del PC, de modo que el cliente
 * no necesita conocer la resolución real ni el escalado.
 */
export type DesktopInputType =
  | 'move'
  | 'down'
  | 'up'
  | 'click'
  | 'rightclick'
  | 'doubleclick'
  | 'scroll'
  | 'key'
  | 'text';

export interface DesktopInputPayload {
  type: DesktopInputType;
  x?: number;
  y?: number;
  button?: 'left' | 'right';
  /** Delta de rueda (120 = una muesca hacia arriba, -120 hacia abajo, etc.) */
  delta?: number;
  /** Tecla lógica soportada: enter, esc, tab, backspace, delete, f2, f5, ctrl_a... */
  key?: string;
  /** Texto a escribir en el PC */
  text?: string;
}

export interface SystemState {
  specs: PcSpecs;
  metrics: HardwareMetrics;
  audio: {
    volume: number;
    muted: boolean;
    micMuted: boolean;
  };
  shutdownScheduledAt: number | null;
  gamingHud: GamingHudState;
  /** Capturas recientes del PC, de la más nueva a la más antigua */
  screenshots: ScreenshotInfo[];
  updatedAt: number;
}

export const INITIAL_SYSTEM_STATE: SystemState = {
  specs: {
    hostname: 'PC',
    osVersion: 'Windows',
    cpuModel: 'Detectando...',
    cpuCores: 0,
    gpuModel: 'Detectando...',
    gpuVramTotalMb: 0,
    ramTotalGb: 0,
    ip: '',
  },
  metrics: {
    cpuPercent: 0,
    cpuTempC: null,
    ramUsedGb: 0,
    ramTotalGb: 0,
    ramPercent: 0,
    gpuPercent: null,
    gpuTempC: null,
    gpuVramUsedMb: null,
    gpuVramTotalMb: null,
    gpuPowerW: null,
    disks: [],
    uptimeMin: 0,
  },
  audio: {
    volume: 50,
    muted: false,
    micMuted: false,
  },
  shutdownScheduledAt: null,
  gamingHud: {
    activeGameName: null,
    activeSource: null,
    fps: null,
    frametimeMs: null,
    fpsAvailable: false,
    history: [],
  },
  screenshots: [],
  updatedAt: 0,
};
