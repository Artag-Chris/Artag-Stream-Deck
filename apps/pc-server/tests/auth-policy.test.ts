import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasRequiredRole,
  normalizeDeviceRole,
  requiredRoleForAction,
} from '../src/infrastructure/utils/authPolicy.js';

test('authPolicy: role hierarchy and normalization', () => {
  assert.equal(normalizeDeviceRole('viewer'), 'viewer');
  assert.equal(normalizeDeviceRole('control'), 'control');
  assert.equal(normalizeDeviceRole('admin'), 'admin');
  assert.equal(normalizeDeviceRole('unknown', 'viewer'), 'viewer');
  assert.equal(normalizeDeviceRole(undefined), 'admin');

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

test('authPolicy: action role mapping', () => {
  assert.equal(requiredRoleForAction('system', 'shutdown'), 'admin');
  assert.equal(requiredRoleForAction('agents', 'update_config'), 'admin');
  assert.equal(requiredRoleForAction('devices', 'remove_host'), 'admin');
  assert.equal(requiredRoleForAction('youtube', 'play_pause'), 'control');
  assert.equal(requiredRoleForAction('youtube', 'refresh'), 'viewer');
  assert.equal(requiredRoleForAction('devices', 'scan'), 'viewer');
});
