import type { DeviceRole } from '../../domain/ports/out/AuthPort.js';

const ROLE_LEVEL: Record<DeviceRole, number> = {
  viewer: 1,
  control: 2,
  admin: 3,
};

export function normalizeDeviceRole(value: unknown, fallback: DeviceRole = 'admin'): DeviceRole {
  if (value === 'admin' || value === 'control' || value === 'viewer') return value;
  return fallback;
}

export function hasRequiredRole(role: DeviceRole, required: DeviceRole): boolean {
  return (ROLE_LEVEL[role] ?? 0) >= (ROLE_LEVEL[required] ?? 99);
}

const ADMIN_ONLY_ACTIONS = new Set([
  'system:shutdown',
  'system:restart',
  'system:sleep',
  'system:hibernate',
  'system:sign_out',
  'devices:remove_host',
  'devices:set_thresholds',
  'agents:update_config',
  'cameras:configure_relay',
  'share:delete_file',
  'share:pair',
  'share:create_pair_code',
]);

const VIEWER_ALLOWED_ACTION_NAMES = new Set([
  'refresh',
  'scan',
  'list',
  'get_state',
  'select_conversation',
  'select_tab',
  'select_host',
  'select_profile',
  'fs_list',
]);

export function requiredRoleForAction(moduleId: string, action: string): DeviceRole {
  const key = `${moduleId}:${action}`;
  if (ADMIN_ONLY_ACTIONS.has(key)) return 'admin';
  if (VIEWER_ALLOWED_ACTION_NAMES.has(action)) return 'viewer';
  return 'control';
}
