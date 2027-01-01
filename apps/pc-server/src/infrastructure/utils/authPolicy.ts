import type { DeviceRole } from '../../domain/ports/out/AuthPort.js';

const ROLE_LEVEL: Record<DeviceRole, number> = {
  viewer: 1,
  control: 2,
  admin: 3,
};

export function normalizeDeviceRole(value: unknown, fallback: DeviceRole = 'control'): DeviceRole {
  if (value === 'admin' || value === 'control' || value === 'viewer') return value;
  return fallback;
}

export function hasRequiredRole(role: DeviceRole, required: DeviceRole): boolean {
  return (ROLE_LEVEL[role] ?? 0) >= (ROLE_LEVEL[required] ?? 99);
}

export const ADMIN_ONLY_ACTIONS = new Set([
  'system:shutdown_pc',
  'system:restart_pc',
  'system:sleep_pc',
  'system:lock_pc',
  'system:schedule_shutdown',
  'system:cancel_shutdown',
  'system:open_terminal',
  'system:empty_recycle_bin',
  'system:restart_sunshine',
  'system:fs_delete',
  'system:fs_copy',
  'system:fs_move',
  'system:fs_mkdir',
  'system:fs_rename',
  'system:fs_open_on_pc',
  'agents:update_harness_config',
  'agents:close_harness',
  'agents:respond_pending_request',
  'agents:respond_pending_prompt',
  'antigravity:update_harness_config',
  'antigravity:close_harness',
  'antigravity:respond_pending_request',
  'antigravity:respond_pending_prompt',
  'devices:remove_host',
  'devices:set_thresholds',
  'devices:disconnect_device',
  'devices:set_device_override',
  'devices:delete_profile',
  'share:delete_file',
  'share:delete_item',
  'share:pair',
  'share:create_pair_code',
  'share:open_item',
  'cameras:configure_relay',
  'cameras:delete_camera',
  'cameras:upsert_camera',
  'macros:run_macro',
  'macros:save_macro',
  'macros:delete_macro',
  'macros:reorder_macros',
  'steam:install_mods',
  'steam:uninstall_mod',
  'recomp:install_mods',
  'recomp:uninstall_mod',
  'playnite:install_mods',
  'playnite:uninstall_mod',
  'personal:configure',
  'personal:login',
  'personal:logout',
]);

export const VIEWER_ALLOWED_ACTIONS = new Set([
  'youtube:refresh',
  'youtube:select_tab',
  'steam:refresh_library',
  'steam:refresh_friends',
  'recomp:refresh_library',
  'playnite:refresh_library',
  'system:refresh_hardware',
  'agents:refresh',
  'agents:select_conversation',
  'agents:select_harness',
  'agents:get_harness_config',
  'antigravity:refresh',
  'antigravity:select_conversation',
  'antigravity:select_harness',
  'antigravity:get_harness_config',
  'devices:refresh',
  'share:refresh',
  'cameras:refresh',
  'macros:refresh',
  'obs:refresh',
  'standby:refresh',
  'alerts:refresh',
  'davinci:refresh',
]);

export function requiredRoleForAction(moduleId: string, action: string): DeviceRole {
  const key = `${moduleId}:${action}`;
  if (ADMIN_ONLY_ACTIONS.has(key)) return 'admin';
  if (VIEWER_ALLOWED_ACTIONS.has(key)) return 'viewer';
  return 'control';
}
