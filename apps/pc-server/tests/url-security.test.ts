import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  isBlockedMetadataHost,
  isLoopbackUrl,
  isSafeLocalExecutablePath,
  validateExternalHttpUrl,
  validateLoopbackAddress,
} from '../src/infrastructure/utils/urlSecurity.js';

test('urlSecurity: isLoopbackUrl and validateLoopbackAddress', () => {
  assert.equal(isLoopbackUrl('http://127.0.0.1:4096/api/location'), true);
  assert.equal(isLoopbackUrl('http://localhost:3030'), true);
  assert.equal(isLoopbackUrl('http://[::1]:3030'), true);
  assert.equal(isLoopbackUrl('http://192.168.1.10:4096'), false);
  assert.equal(isLoopbackUrl('https://evil.example'), false);

  assert.equal(validateLoopbackAddress('127.0.0.1:5000'), true);
  assert.equal(validateLoopbackAddress('localhost:5000'), true);
  assert.equal(validateLoopbackAddress('10.0.0.5:5000'), false);
  assert.equal(validateLoopbackAddress('user:pass@127.0.0.1:5000'), false);
});

test('urlSecurity: validateExternalHttpUrl blocks unsafe schemes, metadata, credentials, and downgrade', () => {
  assert.equal(validateExternalHttpUrl('file:///C:/Windows/win.ini'), null);
  assert.equal(validateExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(validateExternalHttpUrl('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(validateExternalHttpUrl('http://metadata.google.internal/computeMetadata/v1/'), null);
  assert.equal(validateExternalHttpUrl('https://user:secret@example.com/file.bin'), null);
  assert.equal(
    validateExternalHttpUrl('http://files.example.com/a.bin', { requireHttps: true }),
    null
  );

  assert.ok(validateExternalHttpUrl('http://127.0.0.1:9000/bucket/a.bin', { requireHttps: true }));
  assert.ok(validateExternalHttpUrl('https://files.example.com/a.bin', { requireHttps: true }));
  assert.ok(validateExternalHttpUrl('http://192.168.1.50:9000/bucket/a.bin'));
  assert.equal(isBlockedMetadataHost('169.254.10.20'), true);
  assert.equal(isBlockedMetadataHost('192.168.1.20'), false);
});

test('urlSecurity: isSafeLocalExecutablePath rejects UNC and temp executables', () => {
  assert.equal(isSafeLocalExecutablePath('\\\\server\\share\\opencode.exe'), null);
  assert.equal(isSafeLocalExecutablePath('relative\\opencode.exe'), null);

  const tmpExe = path.join(os.tmpdir(), `artag-sec-test-${Date.now()}.exe`);
  fs.writeFileSync(tmpExe, 'fake');
  try {
    assert.equal(isSafeLocalExecutablePath(tmpExe), null);
  } finally {
    fs.rmSync(tmpExe, { force: true });
  }
});
