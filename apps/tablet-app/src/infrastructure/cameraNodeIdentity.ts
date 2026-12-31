import { guessAndroidDeviceName } from './DirectShareHubClient';

const NODE_ID_KEY = 'artag_remote_cam_node_id';
const NODE_NAME_KEY = 'artag_remote_cam_node_name';
const NODE_ENABLED_KEY = 'artag_remote_cam_node_enabled';
const LEGACY_STANDBY_KEY = 'artag_standby_cam_node';

export function getLocalCameraNodeId(): string {
  try {
    const existing = localStorage.getItem(NODE_ID_KEY);
    if (existing && /^[a-z0-9_-]+$/.test(existing)) return existing;
    const slugBase = (guessAndroidDeviceName() || 'android')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, 14) || 'cam';
    const rand = Math.random().toString(36).slice(2, 6);
    const id = `${slugBase}-${rand}`;
    localStorage.setItem(NODE_ID_KEY, id);
    return id;
  } catch {
    return 'android-cam';
  }
}

export function getLocalCameraNodeName(): string {
  try {
    const saved = localStorage.getItem(NODE_NAME_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore
  }
  return guessAndroidDeviceName() || 'Cámara Android';
}

export function setLocalCameraNodeName(name: string): void {
  try {
    const trimmed = name.trim().slice(0, 64);
    if (trimmed) localStorage.setItem(NODE_NAME_KEY, trimmed);
  } catch {
    // ignore
  }
}

export function isLocalCameraNodeEnabled(): boolean {
  try {
    const val = localStorage.getItem(NODE_ENABLED_KEY);
    if (val === '1') return true;
    if (val === '0') return false;
    // Migrate seamlessly from the old Standby toggle
    if (localStorage.getItem(LEGACY_STANDBY_KEY) === '1') {
      localStorage.setItem(NODE_ENABLED_KEY, '1');
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function setLocalCameraNodeEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(NODE_ENABLED_KEY, enabled ? '1' : '0');
    if (!enabled) localStorage.removeItem(LEGACY_STANDBY_KEY);
  } catch {
    // ignore
  }
}
