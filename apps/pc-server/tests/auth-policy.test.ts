import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADMIN_ONLY_ACTIONS,
  VIEWER_ALLOWED_ACTIONS,
  hasRequiredRole,
  normalizeDeviceRole,
  requiredRoleForAction,
} from '../src/infrastructure/utils/authPolicy.js';

test('authPolicy: role hierarchy and normalization', () => {
  assert.equal(normalizeDeviceRole('viewer'), 'viewer');
  assert.equal(normalizeDeviceRole('control'), 'control');
  assert.equal(normalizeDeviceRole('admin'), 'admin');
  assert.equal(normalizeDeviceRole('unknown', 'viewer'), 'viewer');
  assert.equal(normalizeDeviceRole(undefined), 'control');

  assert.equal(hasRequiredRole('admin', 'viewer'), true);
  assert.equal(hasRequiredRole('admin', 'control'), true);
  assert.equal(hasRequiredRole('admin', 'admin'), true);
  assert.equal(hasRequiredRole('control', 'viewer'), true);
  assert.equal(hasRequiredRole('control', 'control'), true);
  assert.equal(hasRequiredRole('control', 'admin'), false);
  assert.equal(hasRequiredRole('viewer', 'viewer'), true);
  assert.equal(hasRequiredRole('viewer', 'control'), false);
  assert.equal(hasRequiredRole('viewer', 'admin'), false);
});

test('authPolicy: real action names map to expected roles', () => {
  const mustBeAdmin = [
    ['system', 'shutdown_pc'],
    ['system', 'restart_pc'],
    ['system', 'sleep_pc'],
    ['system', 'lock_pc'],
    ['system', 'open_terminal'],
    ['system', 'fs_delete'],
    ['system', 'fs_move'],
    ['system', 'fs_copy'],
    ['system', 'fs_mkdir'],
    ['agents', 'update_harness_config'],
    ['agents', 'respond_pending_request'],
    ['agents', 'respond_pending_prompt'],
    ['devices', 'remove_host'],
    ['devices', 'disconnect_device'],
    ['devices', 'set_device_override'],
    ['macros', 'run_macro'],
    ['steam', 'install_mods'],
    ['recomp', 'uninstall_mod'],
    ['share', 'delete_file'],
    ['share', 'open_item'],
    ['cameras', 'configure_relay'],
  ] as const;
  for (const [mod, act] of mustBeAdmin) {
    assert.equal(requiredRoleForAction(mod, act), 'admin', `${mod}:${act} must be admin`);
    assert.equal(ADMIN_ONLY_ACTIONS.has(`${mod}:${act}`), true);
  }

  assert.equal(requiredRoleForAction('system', 'fs_list'), 'control');
  assert.equal(requiredRoleForAction('system', 'screenshots_list'), 'control');
  assert.equal(requiredRoleForAction('youtube', 'play_pause'), 'control');
  assert.equal(requiredRoleForAction('youtube', 'refresh'), 'viewer');
  assert.equal(requiredRoleForAction('devices', 'refresh'), 'viewer');
  assert.equal(VIEWER_ALLOWED_ACTIONS.has('system:fs_list'), false);
});
